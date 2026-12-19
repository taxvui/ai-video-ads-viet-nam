import fs from "node:fs";
import path from "node:path";
import { v4 as uuidv4 } from "uuid";
import { DIRS, IS_VERCEL } from "../paths";
import {
  getCharacterById,
  getDbDriverInfo,
  getOutfitById,
  getProductById,
  getProjectById,
  getServerConfig,
  insertExportRecord,
  listProjects,
  releaseProjectLease,
  tryAcquireProjectLease,
  upsertProject,
} from "../db";
import { getStorageDriverInfo } from "../storageAdapter";
import { VIDEO_TEMPLATES } from "../../shared/catalogs";
import {
  buildFactGroundedDraftPlan,
  buildSceneVideoPrompt,
  buildSubtitlesFromScenes,
  enforceMaxVideoPromptLength,
  generateAdScriptAndScenesWithAI,
  ProviderNotConfiguredError,
  sanitizePromptForBroadcastSafety,
  sanitizeVideoPromptForFictionalCharacter,
} from "./aiScriptService";
import {
  ensureSafeCharacterVisualTraits,
  getOrCreateCharacterHeadIdentityCutout,
} from "./characterTraitAnalyzer";
import {
  ensureProductRecognizedForVideo,
  isSensitiveSwimwearOrIntimateProduct,
  isWearableFashionProduct,
  pickMatchingTemplateIdForIndustry,
} from "./productRecognitionService";
import { synthesizeVietnameseVoiceover } from "./ttsService";
import {
  getVideoProvider,
  type ReferenceAssetInput,
} from "./videoProviderService";
import {
  assemblePerSceneAlignedVoiceTrack,
  composeRawVideoWithoutLogo,
  compositeOriginalLogoAndVerifyExport,
  extractSceneContinuityFramePng,
  fitSceneVoiceAudioToDuration,
  resolvePlatformSpec,
} from "./videoCompositorService";
import { normalizeVietnameseForTts } from "./vietnameseTtsNormalizer";
import type {
  ExportedVideoRecord,
  ExportPlatformPresetId,
  ProductItem,
  VideoProject,
} from "../../shared/types";

interface QueueTask {
  id: string;
  projectId: string;
  kind: "full-pipeline" | "single-scene" | "recompose";
  targetSceneId?: string;
  regenerateVoice?: boolean;
}

export class TaskAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskAbortedError";
  }
}

function readPositiveIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

/** Thời gian tối đa cho 1 tác vụ (mặc định 90 phút). Vượt quá sẽ hủy tại điểm kiểm tra kế tiếp và báo lỗi rõ ràng. */
export function getQueueTaskTimeoutMs(): number {
  return readPositiveIntEnv("QUEUE_TASK_TIMEOUT_MS", 90 * 60 * 1000, 1000, 6 * 60 * 60 * 1000);
}

export interface AutoResumePolicy {
  enabled: boolean;
  maxAutoResume: number;
  windowMs: number;
}

export function getAutoResumePolicy(): AutoResumePolicy {
  return {
    enabled: (process.env.QUEUE_AUTO_RESUME_ON_RESTART || "true").toLowerCase() !== "false",
    maxAutoResume: readPositiveIntEnv("QUEUE_MAX_AUTO_RESUME", 1, 0, 5),
    windowMs: readPositiveIntEnv("QUEUE_AUTO_RESUME_WINDOW_MIN", 120, 1, 24 * 60) * 60 * 1000,
  };
}

/**
 * Quyết định có an toàn để tự động chạy tiếp một dự án bị gián đoạn hay không:
 * - Chính sách đang bật; chưa vượt số lần tự chạy tiếp tối đa;
 * - Bị gián đoạn gần đây (tránh tự động tiêu tốn hạn mức AI cho tác vụ đã cũ);
 * - Không phải lỗi do người dùng/nhà cung cấp (chỉ áp dụng cho gián đoạn do máy chủ).
 */
export function shouldAutoResumeProject(
  project: Pick<VideoProject, "autoResumeCount" | "interruptedAt">,
  policy: AutoResumePolicy,
  nowMs: number = Date.now()
): boolean {
  if (!policy.enabled) return false;
  if ((project.autoResumeCount ?? 0) >= policy.maxAutoResume) return false;
  if (!project.interruptedAt) return false;
  const interruptedMs = Date.parse(project.interruptedAt);
  if (!Number.isFinite(interruptedMs)) return false;
  return nowMs - interruptedMs <= policy.windowMs;
}

type TaskRunner = (task: QueueTask, signal: AbortSignal) => Promise<void>;

class VideoJobQueueManager {
  private queue: QueueTask[] = [];
  private activeCount = 0;
  private activeProjects = new Set<string>();
  private shuttingDown = false;
  private abortControllers = new Map<string, AbortController>();
  private lastRecoveredProjectIds: string[] = [];
  private taskRunner: TaskRunner = (task, signal) => this.executeTask(task, signal);

  /** Chỉ dùng trong kiểm thử logic hàng đợi (không dùng để giả lập kết quả AI). Truyền null để khôi phục. */
  public __setTaskRunnerForTests(runner: TaskRunner | null): void {
    this.taskRunner = runner ?? ((task, signal) => this.executeTask(task, signal));
  }

  /** Chỉ dùng trong kiểm thử: bỏ qua bước kiểm tra khóa API khi đưa vào hàng đợi. */
  private skipProviderCheckForTests = false;
  public __setSkipProviderCheckForTests(skip: boolean): void {
    this.skipProviderCheckForTests = skip;
  }

  public getQueueSnapshot(): { queuedCount: number; activeCount: number; activeProjectIds: string[] } {
    return {
      queuedCount: this.queue.length,
      activeCount: this.activeCount,
      activeProjectIds: Array.from(this.activeProjects),
    };
  }

  public isProjectQueuedOrActive(projectId: string): boolean {
    return (
      this.activeProjects.has(projectId) ||
      this.queue.some((t) => t.projectId === projectId)
    );
  }

  /**
   * Phục hồi các dự án bị gián đoạn khi máy chủ khởi động lại (tránh treo vô hạn ở trạng thái đang chạy).
   */
  public async recoverStalledProjectsOnStartup(): Promise<number> {
    const runningStatuses = new Set([
      "trong-hang-doi",
      "dang-viet-kich-ban",
      "dang-tao-giong-doc",
      "dang-tao-canh-video",
      "dang-ghep-logo-va-dung-phim",
      "dang-kiem-dinh-logo",
    ]);
    let recovered = 0;
    const recoveredIds: string[] = [];
    const nowIso = new Date().toISOString();
    for (const prj of await listProjects()) {
      let modified = false;
      if (runningStatuses.has(prj.status)) {
        prj.status = "loi";
        prj.interruptedAt = prj.updatedAt || nowIso;
        prj.errorMessage =
          "Máy chủ đã khởi động lại trong khi tác vụ đang xử lý. Các phân cảnh đã hoàn tất vẫn được giữ nguyên — hệ thống sẽ tự chạy tiếp nếu an toàn, hoặc bạn có thể nhấn 'Thử lại'.";
        prj.currentStepMessage = "Tạm dừng do máy chủ khởi động lại";
        modified = true;
        recoveredIds.push(prj.id);
      }
      for (const sc of prj.scenes) {
        if (sc.status === "dang-tao") {
          sc.status = "cho-xu-ly";
          sc.errorMessage = "Bị gián đoạn do máy chủ khởi động lại.";
          modified = true;
        }
      }
      if (modified) {
        await upsertProject(prj);
        recovered++;
      }
    }
    this.lastRecoveredProjectIds = recoveredIds;
    return recovered;
  }

  /**
   * Tự động đưa lại vào hàng đợi các dự án vừa bị gián đoạn khi an toàn (gọi sau recoverStalledProjectsOnStartup,
   * chỉ khi máy chủ thật khởi động). Các cảnh đã hoàn tất được bỏ qua nên chỉ tạo tiếp phần còn thiếu.
   */
  public async autoResumeRecoveredProjects(
    policy: AutoResumePolicy = getAutoResumePolicy()
  ): Promise<{
    resumed: string[];
    skipped: string[];
  }> {
    const resumed: string[] = [];
    const skipped: string[] = [];
    for (const id of this.lastRecoveredProjectIds) {
      const prj = await getProjectById(id);
      if (!prj || !shouldAutoResumeProject(prj, policy)) {
        skipped.push(id);
        continue;
      }
      prj.autoResumeCount = (prj.autoResumeCount ?? 0) + 1;
      await upsertProject(prj);
      try {
        const queued = await this.enqueueFullProject(id);
        if (queued.status === "trong-hang-doi") {
          queued.currentStepMessage = `Tự động chạy tiếp sau khi máy chủ khởi động lại (lần ${prj.autoResumeCount}/${policy.maxAutoResume})...`;
          await upsertProject(queued);
          resumed.push(id);
        } else {
          skipped.push(id);
        }
      } catch {
        skipped.push(id);
      }
    }
    this.lastRecoveredProjectIds = [];
    return { resumed, skipped };
  }

  /**
   * Dọn dẹp tệp tạm quá hạn trong storage/temp để tránh đầy ổ đĩa trên Production.
   */
  public cleanupStaleTempFiles(maxAgeHours = 24): number {
    const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
    let removed = 0;
    try {
      if (!fs.existsSync(DIRS.temp)) return 0;
      for (const name of fs.readdirSync(DIRS.temp)) {
        // Không xóa các tệp cache phẳng sản phẩm đang được sản phẩm tham chiếu trực tiếp
        if (name.startsWith("garment_exact_extract_")) continue;
        if (name.startsWith("char_head_id_")) continue;
        const fullPath = path.join(DIRS.temp, name);
        try {
          const st = fs.statSync(fullPath);
          if (st.isFile() && st.mtimeMs < cutoffMs) {
            fs.unlinkSync(fullPath);
            removed++;
          }
        } catch {
          // ignore per-file cleanup errors
        }
      }
    } catch {
      // ignore directory errors
    }
    return removed;
  }

  public beginShutdown(): void {
    this.shuttingDown = true;
    // Giữ nguyên trạng thái "trong-hang-doi" để lần khởi động sau phục hồi & tự chạy tiếp nếu an toàn
    const dropped = this.queue.splice(0, this.queue.length);
    for (const task of dropped) {
      void getProjectById(task.projectId).then(async (prj) => {
        if (prj && prj.status === "trong-hang-doi") {
          prj.currentStepMessage = "Máy chủ đang bảo trì — tác vụ sẽ được phục hồi khi máy chủ khởi động lại";
          await upsertProject(prj);
        }
      });
    }
    // Dừng các tác vụ đang chạy tại điểm kiểm tra kế tiếp
    for (const ctrl of this.abortControllers.values()) {
      ctrl.abort(new TaskAbortedError("Máy chủ đang tắt để bảo trì."));
    }
  }

  public async enqueueFullProject(projectId: string): Promise<VideoProject> {
    if (this.shuttingDown) {
      throw new Error("Máy chủ đang tạm dừng để khởi động lại. Vui lòng thử lại sau giây lát.");
    }
    const project = await getProjectById(projectId);
    if (!project) throw new Error("Không tìm thấy dự án video.");
    if (this.isProjectQueuedOrActive(projectId)) {
      throw new Error("Dự án này hiện đang nằm trong hàng đợi hoặc đang xử lý. Vui lòng chờ tác vụ hoàn tất.");
    }

    // Kiểm tra kết nối API thực tế ngay trước khi đưa vào hàng đợi (Mục XV: Không giả lập thành công khi chưa kết nối API!)
    const cfg = await getServerConfig();
    const videoProvider = getVideoProvider(project.videoProvider || cfg.defaultVideoProvider);
    const useNativeDialogue = project.voiceSettings.syncMode === "thoai-truc-tiep";
    const hasAnyTtsKey =
      useNativeDialogue || Boolean(cfg.vieneuApiKey || cfg.geminiApiKey);
    const providerConfigured = await videoProvider.isConfigured();

    if (!this.skipProviderCheckForTests && (!providerConfigured || !hasAnyTtsKey)) {
      const missingParts: string[] = [];
      if (!providerConfigured) {
        missingParts.push(`API Tạo Video AI (${videoProvider.displayName})`);
      }
      if (!hasAnyTtsKey) {
        missingParts.push("API Giọng đọc tiếng Việt (VieNeu AI tại vieneu.io hoặc Google Gemini TTS)");
      }
      project.status = "tam-dung-chua-ket-noi-api";
      project.errorMessage = `Hệ thống chưa thể tạo video vì chưa kết nối: ${missingParts.join(
        " và "
      )}. Đúng theo tiêu chuẩn vận hành thực tế, ứng dụng không giả lập video. Vui lòng vào mục 'Cài đặt tài khoản' để lưu khóa API máy chủ rồi nhấn 'Thử lại tác vụ'.`;
      project.currentStepMessage = "Chờ kết nối khóa API AI thực tế tại Cài đặt tài khoản";
      return upsertProject(project);
    }

    // Nếu người dùng bấm "Tạo lại toàn bộ video" trên một dự án đã hoàn thành trước đó, đặt lại trạng thái các cảnh để kết xuất mới đồng bộ 100%
    if (
      project.scenes.length > 0 &&
      project.scenes.every((s) => s.status === "hoan-thanh")
    ) {
      for (const s of project.scenes) {
        s.status = "cho-xu-ly";
        s.errorMessage = "";
      }
    }

    project.status = "trong-hang-doi";
    project.errorMessage = "";
    project.progressPercent = 4;
    project.currentStepMessage = "Dự án đã vào hàng đợi xử lý tự động...";
    await upsertProject(project);

    if (IS_VERCEL && !this.skipProviderCheckForTests) {
      const dbInfo = getDbDriverInfo();
      const storageInfo = getStorageDriverInfo();
      if (!dbInfo.persistent || !storageInfo.persistent) {
        project.status = "tam-dung-chua-ket-noi-api";
        project.errorMessage =
          "Môi trường Vercel Serverless cần cấu hình cơ sở dữ liệu bền vững (POSTGRES_URL của Supabase hoặc TURSO_DATABASE_URL) và kho lưu trữ tệp bền vững (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY hoặc BLOB_READ_WRITE_TOKEN) trước khi tạo video AI. Ứng dụng không giả lập thành công khi thiếu hạ tầng lưu trữ bền vững.";
        project.currentStepMessage = "Chờ cấu hình Supabase hoặc Turso/Blob trên Vercel";
        return upsertProject(project);
      }
      this.dispatchVercelQueueStep(projectId, "full-pipeline");
      return project;
    }

    this.queue.push({
      id: uuidv4(),
      projectId,
      kind: "full-pipeline",
    });
    void this.pump();
    return project;
  }

  public async enqueueSingleScene(projectId: string, sceneId: string): Promise<VideoProject> {
    if (this.shuttingDown) {
      throw new Error("Máy chủ đang tạm dừng để khởi động lại. Vui lòng thử lại sau giây lát.");
    }
    const project = await getProjectById(projectId);
    if (!project) throw new Error("Không tìm thấy dự án video.");
    if (this.isProjectQueuedOrActive(projectId)) {
      throw new Error("Dự án này đang xử lý một tác vụ khác. Vui lòng chờ hoàn tất trước khi tạo lại cảnh.");
    }

    const cfg = await getServerConfig();
    const videoProvider = getVideoProvider(project.videoProvider || cfg.defaultVideoProvider);
    if (!(await videoProvider.isConfigured())) {
      project.status = "tam-dung-chua-ket-noi-api";
      project.errorMessage = `Chưa kết nối khóa API ${videoProvider.displayName}. Vui lòng cấu hình trong 'Cài đặt tài khoản'.`;
      return upsertProject(project);
    }

    const target = project.scenes.find((s) => s.id === sceneId);
    if (!target) throw new Error("Không tìm thấy phân cảnh cần tạo lại.");

    target.status = "cho-xu-ly";
    target.errorMessage = "";
    project.status = "trong-hang-doi";
    project.errorMessage = "";
    project.currentStepMessage = `Đang xếp hàng tạo lại riêng ${target.title}...`;
    await upsertProject(project);

    this.queue.push({
      id: uuidv4(),
      projectId,
      kind: "single-scene",
      targetSceneId: sceneId,
    });
    void this.pump();
    return project;
  }

  public async enqueueRecompose(projectId: string, regenerateVoice = false): Promise<VideoProject> {
    if (this.shuttingDown) {
      throw new Error("Máy chủ đang tạm dừng để khởi động lại. Vui lòng thử lại sau giây lát.");
    }
    const project = await getProjectById(projectId);
    if (!project) throw new Error("Không tìm thấy dự án video.");
    if (this.isProjectQueuedOrActive(projectId)) {
      throw new Error("Dự án này đang xử lý một tác vụ khác. Vui lòng chờ hoàn tất trước khi dựng lại.");
    }

    project.status = "trong-hang-doi";
    project.errorMessage = "";
    project.currentStepMessage = "Đang xếp hàng cập nhật bản dựng hậu kỳ & kiểm định logo gốc...";
    await upsertProject(project);

    this.queue.push({
      id: uuidv4(),
      projectId,
      kind: "recompose",
      regenerateVoice,
    });
    void this.pump();
    return project;
  }

  private dispatchVercelQueueStep(
    projectId: string,
    kind: "full-pipeline" | "single-scene" | "recompose",
    options?: { targetSceneId?: string; regenerateVoice?: boolean }
  ): void {
    const cronSecret = process.env.CRON_SECRET?.trim() || "";
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || "";
    if (!cronSecret || !host) {
      return;
    }
    const baseUrl = host.startsWith("http") ? host : `https://${host}`;
    void fetch(`${baseUrl}/api/internal/queue/step`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cronSecret}`,
      },
      body: JSON.stringify({
        projectId,
        kind,
        targetSceneId: options?.targetSceneId,
        regenerateVoice: options?.regenerateVoice,
      }),
    }).catch((err) => {
      console.error("[Vercel Queue Dispatch] Lỗi kích hoạt bước hàng đợi:", err);
    });
  }

  /**
   * Thực thi 1 bước xử lý dự án có khóa lease trong DB (chống chạy trùng trên Vercel Serverless / đa instance).
   */
  public async runProjectStepWithLease(
    projectId: string,
    kind: "full-pipeline" | "single-scene" | "recompose" = "full-pipeline",
    options?: { targetSceneId?: string; regenerateVoice?: boolean; ttlMs?: number }
  ): Promise<{ executed: boolean; reason?: string }> {
    const ownerId = `worker-${uuidv4().slice(0, 8)}`;
    const acquired = await tryAcquireProjectLease(
      projectId,
      ownerId,
      options?.ttlMs ?? 300_000
    );
    if (!acquired) {
      return { executed: false, reason: "Dự án đang được worker khác giữ khóa xử lý (lease active)." };
    }
    const controller = new AbortController();
    this.abortControllers.set(projectId, controller);
    this.activeProjects.add(projectId);
    this.activeCount++;
    try {
      await this.taskRunner(
        {
          id: uuidv4(),
          projectId,
          kind,
          targetSceneId: options?.targetSceneId,
          regenerateVoice: options?.regenerateVoice,
        },
        controller.signal
      );
      return { executed: true };
    } finally {
      this.abortControllers.delete(projectId);
      this.activeProjects.delete(projectId);
      this.activeCount = Math.max(0, this.activeCount - 1);
      await releaseProjectLease(projectId, ownerId);
    }
  }

  private async pump(): Promise<void> {
    if (this.shuttingDown) return;
    const maxConcurrency = Math.max(1, (await getServerConfig()).maxQueueConcurrency || 2);
    while (this.activeCount < maxConcurrency && this.queue.length > 0) {
      const nextIdx = this.queue.findIndex((t) => !this.activeProjects.has(t.projectId));
      if (nextIdx === -1) break;

      const [task] = this.queue.splice(nextIdx, 1);
      this.activeCount++;
      this.activeProjects.add(task.projectId);

      const controller = new AbortController();
      this.abortControllers.set(task.projectId, controller);
      const timeoutMs = getQueueTaskTimeoutMs();
      const timeoutTimer = setTimeout(() => {
        const minutes = Math.round(timeoutMs / 60000);
        controller.abort(
          new TaskAbortedError(
            `Tác vụ vượt quá thời gian tối đa ${minutes >= 1 ? `${minutes} phút` : `${Math.round(timeoutMs / 1000)} giây`} và đã được dừng. Các cảnh đã hoàn tất vẫn được giữ nguyên — vui lòng nhấn 'Thử lại'.`
          )
        );
        void getProjectById(task.projectId).then(async (prj) => {
          if (prj && prj.status !== "hoan-thanh") {
            prj.status = "loi";
            prj.errorMessage = (controller.signal.reason as Error)?.message || "Tác vụ vượt quá thời gian tối đa.";
            prj.currentStepMessage = "Đã dừng do vượt quá thời gian tối đa";
            await upsertProject(prj);
          }
        });
      }, timeoutMs);
      timeoutTimer.unref?.();

      const ownerId = `local-${task.id.slice(0, 8)}`;
      void tryAcquireProjectLease(task.projectId, ownerId, Math.max(timeoutMs, 300_000))
        .then((acquired) => {
          if (!acquired) {
            return;
          }
          return this.taskRunner(task, controller.signal);
        })
        .catch((err) => {
          console.error(`[Hàng đợi tác vụ] Lỗi không mong muốn ở dự án ${task.projectId}:`, err);
        })
        .finally(() => {
          clearTimeout(timeoutTimer);
          void releaseProjectLease(task.projectId, ownerId);
          this.abortControllers.delete(task.projectId);
          this.activeCount--;
          this.activeProjects.delete(task.projectId);
          void this.pump();
        });
    }
  }

  private async runWithAutoRetry<T>(
    label: string,
    maxRetries: number,
    fn: (attempt: number) => Promise<T>,
    onRetryNotice?: (attempt: number, err: Error) => void
  ): Promise<T> {
    let lastError: Error = new Error(`Lỗi thực thi ${label}`);
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn(attempt);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (err instanceof ProviderNotConfiguredError) {
          throw err;
        }
        if (/risk control system|kiểm duyệt của Google Gemini/i.test(lastError.message)) {
          // Đã chạy hết toàn bộ các tầng tự phục hồi vượt kiểm soát rủi ro bên trong Provider, không lặp lại thừa ở vòng ngoài
          throw lastError;
        }
        if (attempt < maxRetries) {
          onRetryNotice?.(attempt + 1, lastError);
          const delayMs = 2000 * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
    throw lastError;
  }

  /**
   * Thu thập danh sách ảnh tham chiếu XUYÊN SUỐT MỌI PHÂN CẢNH (Cảnh 1 -> Cảnh N):
   * - TUYỆT ĐỐI KHÔNG BAO GỒM LOGO (Mục VI: AI tạo video không chứa logo!)
   * - Vị trí số 1 (Image 1 / <<<image_1>>>): LUÔN LUÔN là Ảnh Nhân Vật (với lĩnh vực Thời trang: đã tách khung đầu & tóc sạch trang phục cũ để không bao giờ bị lẫn váy/áo cũ của nhân vật vào video!)
   * - Vị trí số 2 (Image 2 / <<<image_2>>>): LUÔN LUÔN là Ảnh Sản Phẩm Thật đã tải lên (100% nguyên bản sản phẩm, tuyệt đối không lược bỏ và không tự bịa sản phẩm!)
   * - Vị trí số 3+ (Image 3 / <<<image_3>>>): Trang phục (nếu sản phẩm không phải thời trang) và Khung neo ánh sáng/bối cảnh Cảnh 1 cho Cảnh 2..N.
   */
  private async collectNonLogoReferenceAssets(
    project: VideoProject,
    scene1ContinuityFramePath?: string,
    recognizedProduct?: ProductItem | null
  ): Promise<ReferenceAssetInput[]> {
    const refs: ReferenceAssetInput[] = [];
    const character = await getCharacterById(project.characterId);
    const product = recognizedProduct || await getProductById(project.productId);
    const isFashion = isWearableFashionProduct(product);
    const outfit = isFashion ? null : await getOutfitById(project.outfitId);

    // SLOT 1 (CỐ ĐỊNH XUYÊN SUỐT MỌI CẢNH): Ảnh chân dung Nhân vật
    if (character?.localFilePath && fs.existsSync(character.localFilePath)) {
      const charRefPath =
        isFashion && character.category !== "nhan-vat-hoat-hinh"
          ? await getOrCreateCharacterHeadIdentityCutout(character.localFilePath)
          : character.localFilePath;

      refs.push({
        role: "nhan-vat",
        localFilePath: charRefPath,
        originalFullFilePath: character.localFilePath,
        descriptionEn:
          character.category === "nhan-vat-hoat-hinh"
            ? "3D stylized animated cartoon mascot character reference — keep stylized 3D cartoon design 100% consistent across all scenes"
            : isFashion
            ? `PRIMARY CHARACTER FACE & HAIR IDENTITY — every scene MUST depict this exact adult model's face shape, eyes, eyebrows, nose, lips, skin tone, hair color, and hairstyle (${character.identityLockPrompt})`
            : `PRIMARY CHARACTER PORTRAIT REFERENCE — every scene MUST closely match this exact person's facial structure, eyes, eyebrows, nose, lips, skin tone, hair color, and hairstyle (${character.identityLockPrompt})`,
      });
    }

    // SLOT 2 (CỐ ĐỊNH XUYÊN SUỐT MỌI CẢNH): Ảnh Sản phẩm gốc đã cung cấp (KHÔNG BAO GIỜ LƯỢC BỎ!)
    if (isFashion && product) {
      const cleanGarmentPath =
        product.garmentOnlyImagePath && fs.existsSync(product.garmentOnlyImagePath)
          ? product.garmentOnlyImagePath
          : product.productImagePath;

      if (cleanGarmentPath && fs.existsSync(cleanGarmentPath)) {
        refs.push({
          role: "trang-phuc",
          localFilePath: cleanGarmentPath,
          originalFullFilePath: product.productImagePath || cleanGarmentPath,
          descriptionEn: `EXACT UPLOADED FASHION PRODUCT TO WEAR — Style the model from Image 1 in this 100% exact garment (${
            product.wearableGarmentPromptEn || "exact garment shown in this catalog image"
          }). Match 100% identical color, floral lace/fabric pattern, straps, ribbon ties, neckline, cut, and silhouette without inventing, altering, or adding any extra skirt, sarong, shirt, or accessories.`,
        });
      }
    } else {
      if (product?.productImagePath && fs.existsSync(product.productImagePath)) {
        refs.push({
          role: "san-pham",
          localFilePath: product.productImagePath,
          originalFullFilePath: product.productImagePath,
          descriptionEn: `EXACT UPLOADED PRODUCT ("${product.name}") — preserve 100% exact product shape, container, colors, cap, and packaging details from this image without inventing or altering anything`,
        });
      }
      if (outfit?.localFilePath && fs.existsSync(outfit.localFilePath)) {
        refs.push({
          role: "trang-phuc",
          localFilePath: outfit.localFilePath,
          descriptionEn:
            "Exact wardrobe garment reference — dress the presenter in this exact clothing design and colors consistently across all scenes",
        });
      }
      if (product?.packagingImagePath && fs.existsSync(product.packagingImagePath)) {
        refs.push({
          role: "bao-bi",
          localFilePath: product.packagingImagePath,
          descriptionEn:
            "Product packaging box/container reference — keep packaging details authentic",
        });
      }
    }

    // SLOT 3+: Khung neo liên kết Cảnh 1 (giữ ánh sáng, bối cảnh & tỷ lệ cơ thể đồng nhất giữa Cảnh 1 và Cảnh 2..N, luôn đứng sau Nhân vật & Sản phẩm để giữ cố định chỉ mục Image 1 & Image 2!)
    if (scene1ContinuityFramePath && fs.existsSync(scene1ContinuityFramePath)) {
      refs.push({
        role: "tham-chieu",
        localFilePath: scene1ContinuityFramePath,
        descriptionEn: isFashion
          ? `SCENE 1 CONTINUITY ANCHOR — keep the exact character face/hair from Image 1 wearing the 100% exact garment from Image 2, matching the lighting, environment, and color grading established in Scene 1`
          : `SCENE 1 CONTINUITY ANCHOR — keep the exact presenter from Image 1 and exact product from Image 2 with consistent studio lighting and environment from Scene 1`,
      });
    }
    if (product?.storeImagePath && fs.existsSync(product.storeImagePath)) {
      refs.push({
        role: "cua-hang",
        localFilePath: product.storeImagePath,
        descriptionEn: "Storefront / shop interior background reference",
      });
    }
    if (
      refs.length < 6 &&
      product?.businessSpaceImagePath &&
      fs.existsSync(product.businessSpaceImagePath)
    ) {
      refs.push({
        role: "khong-gian",
        localFilePath: product.businessSpaceImagePath,
        descriptionEn: "Business space ambiance reference",
      });
    }
    if (
      refs.length < 6 &&
      product?.adReferenceImagePath &&
      fs.existsSync(product.adReferenceImagePath)
    ) {
      refs.push({
        role: "tham-chieu",
        localFilePath: product.adReferenceImagePath,
        descriptionEn: "Commercial lighting and framing mood reference",
      });
    }
    return refs.slice(0, 6);
  }

  private async executeTask(task: QueueTask, signal?: AbortSignal): Promise<void> {
    const throwIfAborted = () => {
      if (signal?.aborted) {
        const reason = signal.reason;
        throw reason instanceof Error ? reason : new TaskAbortedError("Tác vụ đã bị dừng.");
      }
    };
    const project = await getProjectById(task.projectId);
    if (!project) return;

    const cfg = await getServerConfig();
    const retryLimit = Math.max(0, Math.min(4, cfg.autoRetryLimit ?? 2));
    const rawProduct = await getProductById(project.productId);
    if (!rawProduct) {
      project.status = "loi";
      project.errorMessage = "Không tìm thấy hồ sơ sản phẩm được liên kết với dự án.";
 upsertProject(project);
      return;
    }

    const product = await ensureProductRecognizedForVideo(rawProduct);
    const isFashion = isWearableFashionProduct(product);

    const rawCharacter = await getCharacterById(project.characterId);
    const character = rawCharacter
      ? await ensureSafeCharacterVisualTraits(rawCharacter)
      : null;

    if (isFashion && project.outfitId) {
      // Sản phẩm thời trang chính là trang phục người mẫu mặc -> gỡ trang phục rời (như tạp dề) khỏi dự án
      project.outfitId = "";
    }
    const outfit = isFashion ? null : await getOutfitById(project.outfitId);
    const rawTemplate = VIDEO_TEMPLATES.find((t) => t.id === project.templateId) || null;
    const template =
      isFashion && (!rawTemplate || rawTemplate.group !== "thoi-trang")
        ? VIDEO_TEMPLATES.find(
            (t) =>
              t.id ===
              pickMatchingTemplateIdForIndustry(
                "thoi-trang",
                product.suggestedTemplateId,
                true
              )
          ) || rawTemplate
        : rawTemplate;
    if (isFashion && template && project.templateId !== template.id) {
      project.templateId = template.id;
    }

    const platform = resolvePlatformSpec(project.platformId);
    const syncMode = project.voiceSettings.syncMode || "thuyet-minh-tvc";

    // Đồng bộ quy tắc khẩu hình & quy tắc người mẫu mặc trực tiếp trang phục thời trang
    if (project.scenes.length > 0) {
      for (const sc of project.scenes) {
        const isSensitiveSwim = isSensitiveSwimwearOrIntimateProduct(product);
        if (isSensitiveSwim && sc.cameraAngle === "goc-thap") {
          sc.cameraAngle = "trung-canh";
        }
        if (
          isFashion &&
          (/Tạp dề|apron|refreshing sip|holds and introduces|packaging shape, colors, cap|sarong|trang phục nghỉ dưỡng biển mùa hè|completely discard|sheer mesh|directly on her\/his body|dây buộc|low-angle/i.test(
            sc.aiVideoPrompt
          ) ||
            !sc.aiVideoPrompt.includes("100% EXACT UPLOADED PRODUCT"))
        ) {
          if (
            sc.cameraAngle === "sieu-can-canh-san-pham" ||
            (isSensitiveSwim && sc.cameraAngle === "goc-thap")
          ) {
            sc.cameraAngle = "trung-canh";
          }
          sc.visualDescriptionVi = sanitizePromptForBroadcastSafety(sc.visualDescriptionVi);
          sc.aiVideoPrompt = buildSceneVideoPrompt({
            sceneVisualVi: sc.visualDescriptionVi,
            sceneActionEn: "", // Để buildSceneVideoPrompt sinh câu lệnh hành động tiếng Anh chuẩn theo đúng ngành hàng (tránh rò rỉ tiếng Việt vào prompt EN!)
            narrationText: sc.narrationText,
            syncMode,
            character,
            outfit: null,
            product,
            expression: project.characterExpression,
            performanceStyle: "trinh-dien-thoi-trang",
            cameraAngle: sc.cameraAngle,
            visualEffect: sc.visualEffect,
          });
          continue;
        }

        let cleaned = sanitizeVideoPromptForFictionalCharacter(
          sc.aiVideoPrompt,
          character
        );
        // Xóa các chỉ dẫn khẩu hình cũ để gắn đúng chế độ hiện hành
        cleaned = cleaned
          .replace(/STRICT MOUTH & AUDIO RULE FOR VOICEOVER:[^]*?(?=STRICT RULE:|$)/gi, "")
          .replace(/SYNCHRONIZED VIETNAMESE DIALOGUE & LIP-SYNC:[^]*?(?=STRICT RULE:|$)/gi, "")
          .trim();

        if (syncMode === "thoai-truc-tiep" && sc.narrationText.trim()) {
          const spokenVi = normalizeVietnameseForTts(sc.narrationText, {
            brandName: product.brandName,
            brandPronunciation: product.brandPronunciation,
            pauseStyle: "tu-nhien",
          });
          const lipRule =
            sc.cameraAngle === "sieu-can-canh-san-pham"
              ? `Audio & Voiceover: Off-camera clear Northern Hanoi Vietnamese voice saying verbatim: "${spokenVi}". No background music.`
              : `SYNCHRONIZED VIETNAMESE DIALOGUE & LIP-SYNC: The presenter faces the camera and speaks clearly in natural Northern Hanoi Vietnamese with exact syllable-accurate lip sync, saying verbatim: "${spokenVi}". Close lips into a gentle smile immediately when finished speaking. No background music.`;
          cleaned = `${cleaned} ${lipRule}`;
        } else {
          cleaned = cleaned.replace(
            /\b(speaking|talking|saying|explaining|telling|announcing|narrating)\b/gi,
            "presenting gracefully"
          );
          const silentRule = isFashion
            ? "STRICT MOUTH & AUDIO RULE FOR VOICEOVER: No dialogue. No talking. No speaking. The model MUST keep her/his lips closed in a natural confident radiant smile while gracefully modeling and showcasing the fit, silhouette, and movement of the outfit (posing elegantly, turning gently to display the garment design) WITHOUT mouthing words or flapping lips."
            : "STRICT MOUTH & AUDIO RULE FOR VOICEOVER: No dialogue. No talking. No speaking. The presenter MUST keep her lips closed in a natural warm gentle smile (or take a small refreshing sip, smell the aroma, nod warmly, and showcase the product with expressive eyes and graceful hand gestures) WITHOUT mouthing words or flapping lips.";
          cleaned = `${cleaned} ${silentRule}`;
        }
        sc.aiVideoPrompt = enforceMaxVideoPromptLength(
          sanitizePromptForBroadcastSafety(cleaned),
          1850,
          2100
        );
      }
 upsertProject(project);
    }

    const synthesizeScenesAlignedTts = async () => {
      const normalizedParts: string[] = [];
      for (let i = 0; i < project.scenes.length; i++) {
        const sc = project.scenes[i];
        const text = sc.narrationText.trim();
        if (!text) continue;
        throwIfAborted();

        project.currentStepMessage = `Đang tạo & căn khớp giọng đọc tiếng Việt cho ${sc.title}/${project.scenes.length}...`;
 upsertProject(project);

        const ttsRes = await this.runWithAutoRetry(
          `Giọng đọc ${sc.title}`,
          retryLimit,
          () =>
            synthesizeVietnameseVoiceover({
              text,
              settings: project.voiceSettings,
              brandName: product.brandName,
              brandPronunciation: product.brandPronunciation,
            }),
          (attempt) => {
            project.retryCount++;
            project.currentStepMessage = `Đang thử lại giọng đọc ${sc.title} (Lần ${attempt}/${retryLimit})...`;
 upsertProject(project);
          }
        );

        const start = Math.max(0, sc.trimStartSec || 0);
        const end = sc.trimEndSec > start ? sc.trimEndSec : sc.durationSec;
        const fittedPath = await fitSceneVoiceAudioToDuration(
          ttsRes.audioPath,
          Math.max(1.5, end - start)
        );
        sc.voiceClipPath = fittedPath;
        sc.voiceClipUrl = ttsRes.audioUrl;
        normalizedParts.push(ttsRes.normalizedText);
      }

      const aligned = await assemblePerSceneAlignedVoiceTrack({
        projectId: project.id,
        scenes: project.scenes,
      });
      project.voiceAudioPath = aligned.audioPath;
      project.voiceAudioUrl = aligned.audioUrl;
      project.script.normalizedTtsText = normalizedParts.join(" ");
 upsertProject(project);
    };

    try {
      if (task.kind === "full-pipeline") {
        // BƯỚC 1: AI chia cảnh & viết kịch bản tiếng Việt (nếu chưa có kịch bản tùy chỉnh hoặc cần AI hoàn thiện)
        if (project.scenes.length === 0 || !project.script.fullNarration.trim()) {
          project.status = "dang-viet-kich-ban";
          project.progressPercent = 12;
          project.currentStepMessage = "AI đang phân tích sản phẩm, viết kịch bản tiếng Việt & chia phân cảnh...";
 upsertProject(project);

          const aiPlan = cfg.geminiApiKey
            ? await this.runWithAutoRetry(
                "AI viết kịch bản",
                retryLimit,
                () =>
                  generateAdScriptAndScenesWithAI({
                    product,
                    template,
                    character,
                    outfit,
                    scriptStyle: project.scriptStyle,
                    durationSec: project.durationSec,
                    userBrief: project.userBrief,
                    expression: project.characterExpression,
                    performanceStyle: project.performanceStyle,
                    syncMode,
                  }),
                (attempt) => {
                  project.retryCount++;
                  project.currentStepMessage = `Đang tự động thử lại bước viết kịch bản (Lần ${attempt}/${retryLimit})...`;
 upsertProject(project);
                }
              )
            : buildFactGroundedDraftPlan({
                product,
                template,
                character,
                outfit,
                scriptStyle: project.scriptStyle,
                durationSec: project.durationSec,
                userBrief: project.userBrief,
                expression: project.characterExpression,
                performanceStyle: project.performanceStyle,
                syncMode,
              });

          project.script = aiPlan.script;
          project.scenes = aiPlan.scenes;
          project.subtitles = buildSubtitlesFromScenes(aiPlan.scenes);
 upsertProject(project);
        }

        // BƯỚC 2: Tổng hợp giọng đọc tiếng Việt căn khớp chính xác theo từng cảnh (Nếu dùng chế độ Thuyết minh TVC)
        if (syncMode !== "thoai-truc-tiep") {
          project.status = "dang-tao-giong-doc";
          project.progressPercent = 24;
          project.currentStepMessage =
            "Đang tổng hợp giọng đọc tiếng Việt & căn khớp thời lượng chính xác theo từng phân cảnh...";
 upsertProject(project);
          await synthesizeScenesAlignedTts();
        } else {
          project.progressPercent = 26;
          project.currentStepMessage =
            "Chế độ Nhân vật thoại trực tiếp: Sẵn sàng kết xuất khẩu hình & tiếng nói đồng bộ trên từng cảnh...";
 upsertProject(project);
        }

        // BƯỚC 3: Tạo từng cảnh video bằng AI với ảnh chân dung gốc + khung neo đồng nhất Cảnh 1 + trang phục + sản phẩm
        project.status = "dang-tao-canh-video";
 upsertProject(project);

        const provider = getVideoProvider(project.videoProvider || cfg.defaultVideoProvider);
        let scene1AnchorPngPath = "";

        for (let i = 0; i < project.scenes.length; i++) {
          throwIfAborted();
          const sc = project.scenes[i];

          // Nếu Cảnh 1 đã hoàn thành sẵn từ trước, trích xuất khung neo để giữ đồng nhất cho Cảnh 2..N
          if (
            i === 0 &&
            sc.status === "hoan-thanh" &&
            sc.videoClipPath &&
            fs.existsSync(sc.videoClipPath)
          ) {
            const candidateAnchor = path.join(
              DIRS.temp,
              `continuity_${project.id}_sc1.png`
            );
            const ok = await extractSceneContinuityFramePng(
              sc.videoClipPath,
              candidateAnchor
            );
            if (ok) scene1AnchorPngPath = candidateAnchor;
            continue;
          }

          if (sc.status === "hoan-thanh" && sc.videoClipPath && fs.existsSync(sc.videoClipPath)) {
            continue;
          }

          sc.status = "dang-tao";
          sc.errorMessage = "";
          project.progressPercent = Math.round(32 + ((i + 0.2) / project.scenes.length) * 46);
          project.currentStepMessage = `Đang tạo video AI cho ${sc.title}/${project.scenes.length} (${sc.durationSec} giây)...`;
 upsertProject(project);

          const refsForThisScene = await this.collectNonLogoReferenceAssets(
            project,
            i > 0 ? scene1AnchorPngPath : undefined,
            product
          );

          try {
            const clip = await this.runWithAutoRetry(
              `Tạo video ${sc.title}`,
              retryLimit,
              () =>
                provider.generateSceneClip({
                  prompt: sc.aiVideoPrompt,
                  durationSec: sc.durationSec,
                  aspectRatio: platform.aiGenerationRatio,
                  references: refsForThisScene,
                }),
              (attempt, err) => {
                sc.retryCount++;
                project.retryCount++;
                project.currentStepMessage = `Đang tự động thử lại ${sc.title} (Lần ${attempt}/${retryLimit}): ${err.message}`;
 upsertProject(project);
              }
            );

            sc.videoClipPath = clip.videoClipPath;
            sc.videoClipUrl = clip.videoClipUrl;
            sc.interactionId = clip.interactionId;
            sc.trimStartSec = 0;
            sc.trimEndSec = sc.durationSec;
            sc.status = "hoan-thanh";
            project.progressPercent = Math.round(32 + ((i + 1) / project.scenes.length) * 46);
 upsertProject(project);

            if (i === 0 && project.scenes.length > 1) {
              const candidateAnchor = path.join(
                DIRS.temp,
                `continuity_${project.id}_sc1.png`
              );
              const ok = await extractSceneContinuityFramePng(
                clip.videoClipPath,
                candidateAnchor
              );
              if (ok) scene1AnchorPngPath = candidateAnchor;
            }
          } catch (sceneErr) {
            sc.status = "loi";
            sc.errorMessage =
              sceneErr instanceof Error ? sceneErr.message : "Lỗi kết xuất phân cảnh";
 upsertProject(project);
            throw sceneErr;
          }
        }
      } else if (task.kind === "single-scene" && task.targetSceneId) {
        // Tạo lại đúng 1 cảnh riêng biệt mà không ảnh hưởng các cảnh khác (Mục XI & XIII)
        const sc = project.scenes.find((s) => s.id === task.targetSceneId);
        if (!sc) throw new Error("Không tìm thấy phân cảnh cần tạo lại.");

        project.status = "dang-tao-canh-video";
        project.progressPercent = 45;
        project.currentStepMessage = `Đang tạo lại riêng ${sc.title} bằng AI...`;
        sc.status = "dang-tao";
        sc.errorMessage = "";
 upsertProject(project);

        const provider = getVideoProvider(project.videoProvider || cfg.defaultVideoProvider);
        let anchorForSingle = "";
        const firstScene = project.scenes[0];
        if (
          sc.index > 0 &&
          firstScene?.videoClipPath &&
          fs.existsSync(firstScene.videoClipPath)
        ) {
          const candidateAnchor = path.join(
            DIRS.temp,
            `continuity_${project.id}_sc1.png`
          );
          if (
            await extractSceneContinuityFramePng(
              firstScene.videoClipPath,
              candidateAnchor
            )
          ) {
            anchorForSingle = candidateAnchor;
          }
        }
        const refs = await this.collectNonLogoReferenceAssets(
          project,
          anchorForSingle || undefined,
          product
        );

        const clip = await this.runWithAutoRetry(
          `Tạo lại ${sc.title}`,
          retryLimit,
          () =>
            provider.generateSceneClip({
              prompt: sc.aiVideoPrompt,
              durationSec: sc.durationSec,
              aspectRatio: platform.aiGenerationRatio,
              references: refs,
            }),
          (attempt) => {
            sc.retryCount++;
            project.retryCount++;
            project.currentStepMessage = `Đang thử lại ${sc.title} (Lần ${attempt}/${retryLimit})...`;
 upsertProject(project);
          }
        );

        sc.videoClipPath = clip.videoClipPath;
        sc.videoClipUrl = clip.videoClipUrl;
        sc.interactionId = clip.interactionId;
        sc.trimStartSec = 0;
        sc.trimEndSec = sc.durationSec;
        sc.status = "hoan-thanh";
 upsertProject(project);

        if (syncMode !== "thoai-truc-tiep") {
          await synthesizeScenesAlignedTts();
        }
      } else if (task.kind === "recompose" && task.regenerateVoice) {
        if (syncMode !== "thoai-truc-tiep") {
          project.status = "dang-tao-giong-doc";
          project.progressPercent = 55;
          project.currentStepMessage =
            "Đang tổng hợp lại giọng đọc tiếng Việt căn chuẩn theo từng phân cảnh...";
 upsertProject(project);
          await synthesizeScenesAlignedTts();
        }
      }

      // BƯỚC 4: Ghép các cảnh, âm thanh, phụ đề tiếng Việt (Tách biệt hoàn toàn khỏi Logo)
      throwIfAborted();
      const allCompleted = project.scenes.filter(
        (s) => s.videoClipPath && fs.existsSync(s.videoClipPath)
      );
      if (allCompleted.length === 0) {
        throw new Error(
          "Dự án chưa có tệp cảnh video AI nào hoàn tất nên chưa thể dựng video MP4."
        );
      }

      project.status = "dang-ghep-logo-va-dung-phim";
      project.progressPercent = 84;
      project.currentStepMessage = "Đang ghép cảnh, hòa âm giọng đọc, nhạc nền & phụ đề tiếng Việt...";
 upsertProject(project);

      const rawResult = await composeRawVideoWithoutLogo({
        projectId: project.id,
        scenes: project.scenes,
        platformId: project.platformId,
        voiceAudioPath: project.voiceAudioPath,
        keepNativeSceneAudio: syncMode === "thoai-truc-tiep",
        backgroundMusicId: project.backgroundMusicId,
        backgroundMusicVolume: project.backgroundMusicVolume,
        subtitles: project.subtitles,
        subtitlesEnabled: project.subtitlesEnabled !== false,
        alsoOutputCleanNoSubVideo: true,
        subtitleFontSize: project.subtitleFontSize,
        bannerOverlay: project.bannerOverlay,
      });

      project.rawCompositedWithoutLogoPath = rawResult.rawVideoPath;

      // BƯỚC 5: Chèn trực tiếp Logo gốc bằng lớp đồ họa riêng & kiểm định nhiều khung hình
      throwIfAborted();
      project.status = "dang-kiem-dinh-logo";
      project.progressPercent = 94;
      project.currentStepMessage =
        "Đang ghép lớp phủ Logo gốc độc lập & kiểm định độ nguyên vẹn SHA-256, tỷ lệ khung...";
 upsertProject(project);

      const finalExport = await compositeOriginalLogoAndVerifyExport({
        projectId: project.id,
        rawVideoWithoutLogoPath: rawResult.rawVideoPath,
        platform: rawResult.platform,
        logoOverlay: project.logoOverlay,
      });

      let cleanPreviewExport = finalExport;
      if (
        rawResult.cleanNoSubRawVideoPath &&
        rawResult.cleanNoSubRawVideoPath !== rawResult.rawVideoPath &&
        fs.existsSync(rawResult.cleanNoSubRawVideoPath)
      ) {
        cleanPreviewExport = await compositeOriginalLogoAndVerifyExport({
          projectId: project.id,
          rawVideoWithoutLogoPath: rawResult.cleanNoSubRawVideoPath,
          platform: rawResult.platform,
          logoOverlay: project.logoOverlay,
          outputPrefix: "preview_nosub",
        });
      }

      project.finalVideoPath = finalExport.finalVideoPath;
      project.finalVideoUrl = finalExport.finalVideoUrl;
      project.cleanPreviewVideoPath = cleanPreviewExport.finalVideoPath;
      project.cleanPreviewVideoUrl = cleanPreviewExport.finalVideoUrl;
      project.logoIntegrityReport = finalExport.logoIntegrityReport;
      project.status = "hoan-thanh";
      project.progressPercent = 100;
      project.errorMessage = "";
      project.autoResumeCount = 0;
      project.interruptedAt = undefined;
      project.currentStepMessage = project.logoOverlay.enabled
        ? "Đã hoàn tất video MP4: tệp logo nguồn khớp SHA-256 và logo trên video đạt kiểm định nhiều khung hình."
        : "Đã hoàn tất video MP4 (dự án không gắn logo).";
 upsertProject(project);

      const exportRecord: ExportedVideoRecord = {
        id: `exp-${uuidv4().slice(0, 8)}`,
        projectId: project.id,
        projectTitle: project.title,
        platformId: rawResult.platform.id,
        platformLabel: `${rawResult.platform.platformName} – ${rawResult.platform.formatLabel}`,
        width: rawResult.platform.width,
        height: rawResult.platform.height,
        durationSec: rawResult.durationSec,
        fileSizeBytes: finalExport.fileSizeBytes,
        videoUrl: finalExport.finalVideoUrl,
        cleanPreviewVideoUrl: cleanPreviewExport.finalVideoUrl,
        localFilePath: finalExport.finalVideoPath,
        subtitlesEnabled: project.subtitlesEnabled !== false,
        subtitles: project.subtitles,
        subtitleFontSize: project.subtitleFontSize,
        logoIntegrity: finalExport.logoIntegrityReport,
        createdAt: new Date().toISOString(),
      };
 insertExportRecord(exportRecord);
    } catch (err) {
      if (err instanceof ProviderNotConfiguredError) {
        project.status = "tam-dung-chua-ket-noi-api";
        project.errorMessage = err.message;
        project.currentStepMessage = "Tạm dừng: Chờ kết nối khóa API AI thực tế";
      } else if (err instanceof TaskAbortedError) {
        project.status = "loi";
        project.interruptedAt = new Date().toISOString();
        project.errorMessage = err.message;
        project.currentStepMessage = "Tác vụ đã dừng — các cảnh đã hoàn tất được giữ nguyên, nhấn 'Thử lại' để tiếp tục";
        for (const sc of project.scenes) {
          if (sc.status === "dang-tao") sc.status = "cho-xu-ly";
        }
      } else {
        project.status = "loi";
        project.errorMessage =
          err instanceof Error ? err.message : "Đã xảy ra lỗi trong quá trình xử lý video.";
        project.currentStepMessage = "Tác vụ gặp lỗi — Bạn có thể nhấn 'Thử lại' hoặc tạo lại từng cảnh";
      }
 upsertProject(project);
    }
  }
}

export const jobQueueManager = new VideoJobQueueManager();

/**
 * Xuất nhanh một dự án đã hoàn thành sang bất kỳ nền tảng nào khác (TikTok, Facebook 4:5, 1:1, Instagram, YouTube 16:9)
 * Tự động điều chỉnh bố cục không méo hình + ghép lại Logo gốc khóa cứng tỷ lệ + kiểm định SHA-256!
 */
export async function exportCompletedProjectToPlatform(
  projectId: string,
  targetPlatformId: ExportPlatformPresetId
): Promise<ExportedVideoRecord> {
  const project = await getProjectById(projectId);
  if (!project) throw new Error("Không tìm thấy dự án video.");

  const rawResult = await composeRawVideoWithoutLogo({
    projectId: project.id,
    scenes: project.scenes,
    platformId: targetPlatformId,
    voiceAudioPath: project.voiceAudioPath,
    keepNativeSceneAudio: project.voiceSettings.syncMode === "thoai-truc-tiep",
    backgroundMusicId: project.backgroundMusicId,
    backgroundMusicVolume: project.backgroundMusicVolume,
    subtitles: project.subtitles,
    subtitlesEnabled: project.subtitlesEnabled !== false,
    alsoOutputCleanNoSubVideo: true,
    subtitleFontSize: project.subtitleFontSize,
    bannerOverlay: project.bannerOverlay,
  });

  const finalExport = await compositeOriginalLogoAndVerifyExport({
    projectId: project.id,
    rawVideoWithoutLogoPath: rawResult.rawVideoPath,
    platform: rawResult.platform,
    logoOverlay: project.logoOverlay,
  });

  let cleanPreviewExport = finalExport;
  if (
    rawResult.cleanNoSubRawVideoPath &&
    rawResult.cleanNoSubRawVideoPath !== rawResult.rawVideoPath &&
    fs.existsSync(rawResult.cleanNoSubRawVideoPath)
  ) {
    cleanPreviewExport = await compositeOriginalLogoAndVerifyExport({
      projectId: project.id,
      rawVideoWithoutLogoPath: rawResult.cleanNoSubRawVideoPath,
      platform: rawResult.platform,
      logoOverlay: project.logoOverlay,
      outputPrefix: "preview_nosub",
    });
  }

  const record: ExportedVideoRecord = {
    id: `exp-${uuidv4().slice(0, 8)}`,
    projectId: project.id,
    projectTitle: project.title,
    platformId: rawResult.platform.id,
    platformLabel: `${rawResult.platform.platformName} – ${rawResult.platform.formatLabel}`,
    width: rawResult.platform.width,
    height: rawResult.platform.height,
    durationSec: rawResult.durationSec,
    fileSizeBytes: finalExport.fileSizeBytes,
    videoUrl: finalExport.finalVideoUrl,
    cleanPreviewVideoUrl: cleanPreviewExport.finalVideoUrl,
    localFilePath: finalExport.finalVideoPath,
    subtitlesEnabled: project.subtitlesEnabled !== false,
    subtitles: project.subtitles,
    subtitleFontSize: project.subtitleFontSize,
    logoIntegrity: finalExport.logoIntegrityReport,
    createdAt: new Date().toISOString(),
  };

  return await insertExportRecord(record);
}
