import express, { type NextFunction, type Request, type Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import sharp from "sharp";
import { GoogleGenAI } from "@google/genai";
import { v4 as uuidv4 } from "uuid";
import { DIRS, IS_VERCEL, ROOT_DIR, STORAGE_DIR, ensureStorageDirs, toStoragePublicUrl } from "./paths";
import {
  deleteStorageObject,
  getStorageDriverInfo,
  isRemoteStorageEnabled,
  persistLocalFileToStorage,
  readStorageObject,
} from "./storageAdapter";
import {
  checkDatabaseIntegrity,
  closeDatabase,
  configureSecretCipher,
  deleteCharacter,
  deleteLogo,
  deleteOutfit,
  deleteProduct,
  deleteProject,
  ensureDbReady,
  getCharacterById,
  getDbDriverInfo,
  getLogoById,
  getOutfitById,
  getProductById,
  getProjectById,
  getServerConfig,
  listCharacters,
  listExports,
  listLogos,
  listOutfits,
  listProducts,
  listProjects,
  maskSecret,
  migratePlaintextSecretsToEncrypted,
  saveServerConfig,
  upsertCharacter,
  upsertLogo,
  upsertOutfit,
  upsertProduct,
  upsertProject,
} from "./db";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  redactSecrets,
} from "./crypto";
import {
  authStatusHandler,
  corsMiddleware,
  createRateLimiter,
  createSafeImageFileFilter,
  initAdminAuth,
  isAuthRequired,
  isPublicStoragePathAllowed,
  loginHandler,
  logoutHandler,
  requireAuthMiddleware,
  resolveSafeStoragePath,
  sanitizeSvgBuffer,
  securityHeadersMiddleware,
  validateImageMagicBytes,
} from "./middleware/security";
import { initializeSeedData } from "./seedAssets";
import {
  DEFAULT_VOICE_ID,
  VIDEO_TEMPLATES,
  VIETNAMESE_VOICES,
} from "../shared/catalogs";
import { registerOriginalLogo } from "./services/logoVaultService";
import { ensureMusicLibrary } from "./services/musicLibraryService";
import { normalizeVietnameseForTts } from "./services/vietnameseTtsNormalizer";
import {
  fetchVieneuVoiceCatalog,
  synthesizeVietnameseVoiceover,
  verifyVieneuApiKey,
} from "./services/ttsService";
import { verifyKlingSingaporeApiKey } from "./services/videoProviderService";
import {
  buildFactGroundedDraftPlan,
  buildSceneVideoPrompt,
  buildSubtitlesFromScenes,
  generateAdScriptAndScenesWithAI,
  ProviderNotConfiguredError,
} from "./services/aiScriptService";
import {
  analyzeUploadedCharacterVisualTraits,
  ensureSafeCharacterVisualTraits,
} from "./services/characterTraitAnalyzer";
import {
  enrichProductWithAutoRecognition,
  ensureProductRecognizedForVideo,
  isWearableFashionProduct,
  pickMatchingTemplateIdForIndustry,
  recognizeProductFromImageBuffer,
} from "./services/productRecognitionService";
import {
  exportCompletedProjectToPlatform,
  jobQueueManager,
} from "./services/jobQueueManager";
import type {
  AccountSettingsPublic,
  AdScriptStyleId,
  AICharacter,
  AIOutfit,
  CharacterCategory,
  CharacterExpression,
  ExportPlatformPresetId,
  IndustryGroupId,
  LogoPositionPreset,
  OutfitCategory,
  PerformanceStyle,
  ProductItem,
  ProviderStatusInfo,
  TtsProviderId,
  VideoDurationOption,
  VideoProject,
  VideoProviderId,
  VoiceSettings,
  VoiceSyncMode,
} from "../shared/types";

ensureStorageDirs();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB mỗi tệp ảnh hoặc logo
  },
  fileFilter: createSafeImageFileFilter({ allowSvg: false }),
});

const uploadWithSvg = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB mỗi tệp logo (cho phép SVG đã khử độc)
  },
  fileFilter: createSafeImageFileFilter({ allowSvg: true }),
});

function safeErrorText(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : fallback;
  return redactSecrets(msg || fallback);
}

function sanitizePastedSecretKey(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/^Bearer\s+/i, "")
    .replace(/[\r\n\t]+/g, "")
    .trim();
}

async function buildPublicSettings(): Promise<AccountSettingsPublic> {
  const cfg = await getServerConfig();
  const providers: ProviderStatusInfo[] = [
    {
      id: "gemini",
      name: "Google Gemini AI (Đa năng)",
      roleLabel: "Tạo Video Omni 1.2 Flash • Giọng đọc 3.8 TTS • Kịch bản Gemini 4",
      configured: Boolean(cfg.geminiApiKey),
      maskedKey: maskSecret(cfg.geminiApiKey),
      models: ["gemini-omni-1.2-flash", "gemini-3.8-flash-tts", "gemini-4-hydrogen"],
      statusLabel: cfg.geminiApiKey ? "Đã kết nối sẵn sàng" : "Chưa kết nối khóa API",
      note: "Nhà cung cấp xử lý trọn bộ biên kịch AI, giọng đọc tiếng Việt và tạo video đa tham chiếu.",
    },
    {
      id: "vieneu",
      name: "VieNeu TTS Tiếng Việt (vieneu.io)",
      roleLabel: "Chuyển văn bản thành giọng nói tiếng Việt v4 (48 kHz) & Giọng nhân bản",
      configured: Boolean(cfg.vieneuApiKey),
      maskedKey: maskSecret(cfg.vieneuApiKey),
      models: ["vieneu-v4 (https://api.vieneu.io/api/v1/audio/speech)"],
      statusLabel: cfg.vieneuApiKey ? "Đã kết nối sẵn sàng" : "Chưa kết nối khóa API",
      note: "Nền tảng giọng đọc AI chuyên biệt tiếng Việt Bắc - Trung - Nam tại https://www.vieneu.io.",
    },
    {
      id: "kling",
      name: "Kling AI Video (api-singapore.klingai.com)",
      roleLabel: "Tạo video quảng cáo bằng 1 Khóa API dùng chung (Không cần Access/Secret Key)",
      configured: Boolean(cfg.klingApiKey),
      maskedKey: maskSecret(cfg.klingApiKey),
      models: ["kling-v2-6 (https://api-singapore.klingai.com)"],
      statusLabel: cfg.klingApiKey ? "Đã kết nối sẵn sàng" : "Chưa kết nối khóa API",
      note: "Xác thực trực tiếp Authorization: Bearer <API_KEY> qua máy chủ quốc tế Singapore.",
    },
  ];

  return {
    businessName: cfg.businessName,
    defaultBrandName: cfg.defaultBrandName,
    defaultHotline: cfg.defaultHotline,
    defaultAddress: cfg.defaultAddress,
    defaultWebsite: cfg.defaultWebsite,
    defaultVoiceId: cfg.defaultVoiceId || DEFAULT_VOICE_ID,
    defaultPlatformId: cfg.defaultPlatformId || "tiktok-9-16",
    defaultVideoProvider: cfg.defaultVideoProvider || "gemini-omni",
    defaultTtsProvider: cfg.defaultTtsProvider || "vieneu",
    maxQueueConcurrency: cfg.maxQueueConcurrency || 2,
    autoRetryLimit: cfg.autoRetryLimit ?? 2,
    providers,
  };
}

async function saveUploadedImageNormalized(
  buffer: Buffer,
  destDir: string,
  prefix: string
): Promise<{ filePath: string; publicUrl: string }> {
  const detected = validateImageMagicBytes(buffer);
  if (!detected || detected === "svg") {
    throw new Error(
      "Tệp hình ảnh tải lên không hợp lệ hoặc không đúng định dạng (chỉ chấp nhận PNG, JPEG, WebP, GIF thực tế)."
    );
  }
  const filePath = path.join(destDir, `${prefix}_${uuidv4().slice(0, 8)}.png`);
  await sharp(buffer).rotate().png().toFile(filePath);
  if (isRemoteStorageEnabled()) {
    await persistLocalFileToStorage(filePath, "image/png");
  }
  return {
    filePath,
    publicUrl: toStoragePublicUrl(filePath),
  };
}

function validateAndSanitizeLogoBuffer(file: Express.Multer.File): Buffer {
  const detected = validateImageMagicBytes(file.buffer);
  if (!detected) {
    throw new Error(
      "Tệp logo không hợp lệ (chỉ chấp nhận PNG, SVG, WebP, JPG, GIF đúng nội dung thực tế)."
    );
  }
  return detected === "svg" ? sanitizeSvgBuffer(file.buffer) : file.buffer;
}

export async function createAppServer() {
  // Kích hoạt mã hóa AES-256-GCM cho khóa API lưu trong SQLite (tự động chuyển đổi khóa plaintext cũ mà không làm mất dữ liệu)
  configureSecretCipher({
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    isEncrypted: isEncryptedSecret,
  });
  await ensureDbReady();
  const migratedSecrets = await migratePlaintextSecretsToEncrypted();
  if (migratedSecrets > 0) {
    console.log(
      `[Bảo mật] Đã tự động mã hóa AES-256-GCM cho ${migratedSecrets} khóa API trong cơ sở dữ liệu.`
    );
  }

  initAdminAuth();
  try {
    await initializeSeedData();
  } catch (err) {
    if (IS_VERCEL) {
      console.warn(
        "[Vercel Seed] Bỏ qua lỗi khởi tạo ảnh/nhạc mẫu khi cold start:",
        safeErrorText(err, "unknown")
      );
    } else {
      throw err;
    }
  }

  const recoveredJobs = IS_VERCEL
    ? 0
    : await jobQueueManager.recoverStalledProjectsOnStartup();
  if (recoveredJobs > 0) {
    console.log(
      `[Hàng đợi] Đã phục hồi an toàn ${recoveredJobs} dự án bị gián đoạn từ phiên trước.`
    );
  }
  const cleanedTemp = jobQueueManager.cleanupStaleTempFiles(24);
  if (cleanedTemp > 0) {
    console.log(`[Hệ thống] Đã dọn dẹp ${cleanedTemp} tệp tạm quá hạn (>24h).`);
  }

  const app = express();
  app.disable("x-powered-by");
  if (IS_VERCEL || process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true") {
    app.set("trust proxy", 1);
  }

  app.use(securityHeadersMiddleware);
  app.use(corsMiddleware);
  // Chặn các đường dẫn có dấu gạch chéo kép ở đầu (VD: //api/..., //storage/...) để tránh lệch chuẩn hóa proxy / SPA fallback
  app.use((req, res, next) => {
    if (req.url.startsWith("//")) {
      res.status(400).json({ error: "Đường dẫn yêu cầu không hợp lệ." });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "15mb" }));

  // Giới hạn tốc độ yêu cầu theo từng nhóm endpoint
  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 180,
    keyPrefix: "api-general",
    messageVi: "Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
  });
  const aiGenerationLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyPrefix: "api-ai",
    messageVi: "Quá nhiều yêu cầu tạo AI liên tiếp. Vui lòng chờ một lát trước khi thử lại.",
  });
  const keyTestLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 15,
    keyPrefix: "api-keytest",
    messageVi: "Bạn đã kiểm tra khóa API quá nhiều lần trong 1 phút. Vui lòng chờ giây lát.",
  });

  // Tuyến kiểm tra sức khỏe hệ thống (không yêu cầu đăng nhập, không lộ bí mật)
  app.get("/api/health", async (_req, res) => {
    const dbCheck = await checkDatabaseIntegrity();
    const dbDriver = getDbDriverInfo();
    const storageDriver = getStorageDriverInfo();
    const queue = jobQueueManager.getQueueSnapshot();
    const authRequired = isAuthRequired();
    const authMode = authRequired
      ? "single-admin-password"
      : process.env.NODE_ENV === "production"
      ? "production-loopback-or-token"
      : "local-loopback-only";
    const encryptionKeyConfigured = Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
    const vercelReady =
      !IS_VERCEL ||
      (dbDriver.persistent && storageDriver.persistent && encryptionKeyConfigured);
    const warnings: string[] = [];
    if (IS_VERCEL) {
      if (!dbDriver.persistent) {
        warnings.push(
          "Thiếu POSTGRES_URL (Supabase) hoặc TURSO_DATABASE_URL (cơ sở dữ liệu đang chạy tạm trên /tmp)."
        );
      }
      if (!storageDriver.persistent) {
        warnings.push(
          "Thiếu SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY hoặc BLOB_READ_WRITE_TOKEN (tệp tải lên và video đang lưu tạm trên /tmp)."
        );
      }
      if (!encryptionKeyConfigured) {
        warnings.push("Thiếu APP_ENCRYPTION_KEY (khóa mã hóa API chưa cố định giữa các cold start).");
      }
    }
    const ok = dbCheck.ok;
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      uptimeSec: Math.round(process.uptime()),
      nodeEnv: process.env.NODE_ENV || "development",
      runtime: IS_VERCEL ? "vercel-serverless" : "node-server",
      vercelReady,
      warnings,
      authRequired,
      authMode,
      db: {
        ok: dbCheck.ok,
        driver: dbDriver.driver,
        persistent: dbDriver.persistent,
        journalMode: dbCheck.journalMode,
      },
      storage: {
        driver: storageDriver.driver,
        persistent: storageDriver.persistent,
      },
      queue,
      timestamp: new Date().toISOString(),
    });
  });

  // Tuyến xác thực Single Admin
  app.get("/api/auth/status", authStatusHandler);
  app.post("/api/auth/login", loginHandler);
  app.post("/api/auth/logout", logoutHandler);

  // Tuyến xử lý 1 bước hàng đợi bảo vệ bằng CRON_SECRET (cho Vercel Serverless / tác vụ bền vững)
  app.post("/api/internal/queue/step", async (req, res) => {
    const expectedSecret = process.env.CRON_SECRET?.trim() || "";
    const authHeader = String(req.headers.authorization || "");
    const presented = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const expectedBuf = Buffer.from(expectedSecret, "utf8");
    const presentedBuf = Buffer.from(presented, "utf8");
    const secretOk =
      expectedSecret.length >= 16 &&
      expectedBuf.length === presentedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, presentedBuf);

    if (!secretOk) {
      res.status(401).json({ error: "Không có quyền kích hoạt bước xử lý nội bộ." });
      return;
    }

    const body = (req.body || {}) as {
      projectId?: string;
      kind?: "full-pipeline" | "single-scene" | "recompose";
      targetSceneId?: string;
      regenerateVoice?: boolean;
    };
    const projectId = String(body.projectId || "").trim();
    if (!projectId) {
      res.status(400).json({ error: "Thiếu projectId." });
      return;
    }

    try {
      const outcome = await jobQueueManager.runProjectStepWithLease(
        projectId,
        body.kind || "full-pipeline",
        {
          targetSceneId: body.targetSceneId,
          regenerateVoice: Boolean(body.regenerateVoice),
        }
      );
      res.json({ ok: true, ...outcome });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: safeErrorText(err, "Lỗi xử lý bước hàng đợi."),
      });
    }
  });

  // Bảo vệ TOÀN BỘ tuyến /api còn lại bằng xác thực + giới hạn tốc độ
  app.use("/api", generalApiLimiter, requireAuthMiddleware);
  app.use("/api/settings/test-gemini", keyTestLimiter);
  app.use("/api/settings/test-vieneu", keyTestLimiter);
  app.use("/api/settings/test-kling", keyTestLimiter);
  app.use("/api/ai", aiGenerationLimiter);
  app.use("/api/tts/preview", aiGenerationLimiter);

  // Phục vụ tệp /storage THEO DANH SÁCH TRẮNG CHẶT CHẼ (CHẶN TUYỆT ĐỐI db, .secrets, backups, temp, *.sqlite*, *.key, *.env!)
  app.get("/storage/{*relPath}", async (req, res) => {
    const rawParam = (req.params as Record<string, string | string[]>).relPath;
    const relPath = Array.isArray(rawParam) ? rawParam.join("/") : String(rawParam || "");

    if (!isPublicStoragePathAllowed(relPath)) {
      res.status(403).json({ error: "Không có quyền truy cập tài nguyên này." });
      return;
    }

    const safeAbsPath = resolveSafeStoragePath(STORAGE_DIR, relPath);
    if (!safeAbsPath) {
      res.status(400).json({ error: "Đường dẫn tài nguyên không hợp lệ." });
      return;
    }

    const isSvg = safeAbsPath.toLowerCase().endsWith(".svg");
    if (isSvg) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"
      );
      res.setHeader("Content-Type", "image/svg+xml");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (fs.existsSync(safeAbsPath) && fs.statSync(safeAbsPath).isFile()) {
      res.sendFile(safeAbsPath);
      return;
    }

    try {
      const obj = await readStorageObject(relPath);
      if (!obj) {
        res.status(404).json({ error: "Không tìm thấy tệp tài nguyên." });
        return;
      }
      if (!isSvg) {
        res.setHeader("Content-Type", obj.contentType);
      }
      res.setHeader("Accept-Ranges", "bytes");
      const rangeHeader = req.headers.range;
      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        const [startStr, endStr] = rangeHeader.replace(/bytes=/, "").split("-");
        const start = parseInt(startStr, 10);
        const end = endStr ? parseInt(endStr, 10) : obj.size - 1;
        if (
          Number.isFinite(start) &&
          Number.isFinite(end) &&
          start >= 0 &&
          end >= start &&
          end < obj.size
        ) {
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${obj.size}`);
          res.setHeader("Content-Length", String(end - start + 1));
          res.end(obj.buffer.subarray(start, end + 1));
          return;
        }
      }
      res.setHeader("Content-Length", String(obj.size));
      res.end(obj.buffer);
    } catch (err) {
      res.status(502).json({
        error: safeErrorText(err, "Không thể đọc tài nguyên từ kho lưu trữ đám mây."),
      });
    }
  });

  // 1. Dữ liệu khởi tạo tổng hợp cho toàn bộ ứng dụng
  app.get("/api/bootstrap", async (_req, res) => {
    res.json({
      characters: await listCharacters(),
      outfits: await listOutfits(),
      products: await listProducts(),
      logos: await listLogos(),
      templates: VIDEO_TEMPLATES,
      voices: VIETNAMESE_VOICES,
      musicTracks: ensureMusicLibrary(),
      projects: await listProjects(),
      exports: await listExports(),
      settings: await buildPublicSettings(),
      queue: jobQueueManager.getQueueSnapshot(),
    });
  });

  // 2. Quản lý Nhân vật AI
  app.post("/api/characters", upload.single("image"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Vui lòng tải lên ảnh chân dung tham chiếu của nhân vật." });
        return;
      }
      const saved = await saveUploadedImageNormalized(
        req.file.buffer,
        DIRS.uploadsCharacters,
        "char"
      );
      const name = String(req.body.name || "Nhân vật tải lên").trim();
      const category = (req.body.category as CharacterCategory) || "nguoi-dung-tai-len";
      const gender = req.body.gender === "nam" ? "nam" : "nu";
      const ageRange = String(req.body.ageRange || "22–30 tuổi").trim();
      const userNotes = String(req.body.description || "").trim();
      const defaultExpression =
        (req.body.defaultExpression as CharacterExpression) || "tu-tin-rang-ro";
      const defaultStyle =
        (req.body.defaultStyle as PerformanceStyle) || "gioi-thieu-tu-nhien";

      // Trích xuất thần thái, đường nét gương mặt, kiểu tóc & màu da (KHÔNG coi là người nổi tiếng hay sao chép danh tính cá nhân)
      const extractedTraits = await analyzeUploadedCharacterVisualTraits({
        imagePath: saved.filePath,
        gender,
        ageRange,
        userNotesVi: userNotes,
      });

      const character: AICharacter = {
        id: `char-user-${uuidv4().slice(0, 8)}`,
        name,
        category,
        gender,
        ageRange,
        description: userNotes
          ? `${userNotes} (${extractedTraits.summaryVi})`
          : extractedTraits.summaryVi,
        imageUrl: saved.publicUrl,
        localFilePath: saved.filePath,
        isFavorite: req.body.isFavorite === "true" || req.body.isFavorite === true,
        isCustom: true,
        defaultExpression,
        defaultStyle,
        identityLockPrompt: extractedTraits.fictionalVisualPromptEn,
        createdAt: new Date().toISOString(),
      };

      await upsertCharacter(character);
      res.json({ character });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể lưu nhân vật mới.",
      });
    }
  });

  app.patch("/api/characters/:id/favorite", async (req, res) => {
    const existing = await getCharacterById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Không tìm thấy nhân vật." });
      return;
    }
    existing.isFavorite = !existing.isFavorite;
    await upsertCharacter(existing);
    res.json({ character: existing });
  });

  app.delete("/api/characters/:id", async (req, res) => {
    await deleteCharacter(req.params.id);
    res.json({ ok: true });
  });

  // 3. Quản lý Thư viện Trang phục & Bộ sưu tập
  app.post("/api/outfits", upload.single("image"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Vui lòng tải lên hình ảnh trang phục tham chiếu." });
        return;
      }
      const saved = await saveUploadedImageNormalized(
        req.file.buffer,
        DIRS.uploadsOutfits,
        "outfit"
      );
      const name = String(req.body.name || "Trang phục tham chiếu mới").trim();
      const category = (req.body.category as OutfitCategory) || "trang-phuc-theo-yeu-cau";
      const collectionName = String(req.body.collectionName || "Bộ sưu tập của tôi").trim();
      const colorPalette = String(req.body.colorPalette || "Theo ảnh tham chiếu").trim();
      const description = String(
        req.body.description || "Trang phục tham chiếu giữ đồng nhất xuyên suốt các cảnh video"
      ).trim();

      const outfit: AIOutfit = {
        id: `out-user-${uuidv4().slice(0, 8)}`,
        name,
        category,
        collectionName,
        description,
        colorPalette,
        imageUrl: saved.publicUrl,
        localFilePath: saved.filePath,
        consistencyPrompt: `Exact outfit from the uploaded wardrobe reference image (${name}, ${colorPalette}), kept 100% consistent across all scenes`,
        isFavorite: true,
        isCustom: true,
        createdAt: new Date().toISOString(),
      };

      await upsertOutfit(outfit);
      res.json({ outfit });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể lưu trang phục tham chiếu.",
      });
    }
  });

  app.patch("/api/outfits/:id/favorite", async (req, res) => {
    const existing = await getOutfitById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Không tìm thấy trang phục." });
      return;
    }
    existing.isFavorite = !existing.isFavorite;
    await upsertOutfit(existing);
    res.json({ outfit: existing });
  });

  app.delete("/api/outfits/:id", async (req, res) => {
    await deleteOutfit(req.params.id);
    res.json({ ok: true });
  });

  // 4. Kho Bảo Toàn Logo Tuyệt Đối (Mục VI)
  app.post("/api/logos", uploadWithSvg.single("logo"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Vui lòng chọn tệp logo gốc (PNG trong suốt, SVG, WebP, JPG)." });
        return;
      }
      const safeLogoBuffer = validateAndSanitizeLogoBuffer(req.file);
      const logo = await registerOriginalLogo({
        fileBuffer: safeLogoBuffer,
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        name: String(req.body.name || req.file.originalname),
        brandName: String(req.body.brandName || "Thương hiệu của tôi"),
        defaultPosition: (req.body.defaultPosition as LogoPositionPreset) || "tren-phai",
        defaultScalePercent: Number(req.body.defaultScalePercent) || 15,
      });
      res.json({ logo });
    } catch (err) {
      res.status(400).json({
        error: safeErrorText(err, "Tệp logo không hợp lệ."),
      });
    }
  });

  app.patch("/api/logos/:id", async (req, res) => {
    const logo = await getLogoById(req.params.id);
    if (!logo) {
      res.status(404).json({ error: "Không tìm thấy hồ sơ logo gốc." });
      return;
    }
    if (req.body.name) logo.name = String(req.body.name).trim();
    if (req.body.brandName) logo.brandName = String(req.body.brandName).trim();
    if (req.body.defaultPosition) {
      logo.defaultPosition = req.body.defaultPosition as LogoPositionPreset;
    }
    if (req.body.defaultScalePercent !== undefined) {
      logo.defaultScalePercent = Math.min(
        30,
        Math.max(5, Number(req.body.defaultScalePercent) || 15)
      );
    }
    await upsertLogo(logo);
    res.json({ logo });
  });

  app.delete("/api/logos/:id", async (req, res) => {
    await deleteLogo(req.params.id);
    res.json({ ok: true });
  });

  // 5. Quản lý Sản phẩm & Thương hiệu
  const productFieldsUpload = upload.fields([
    { name: "productImage", maxCount: 1 },
    { name: "packagingImage", maxCount: 1 },
    { name: "storeImage", maxCount: 1 },
    { name: "businessSpaceImage", maxCount: 1 },
    { name: "adReferenceImage", maxCount: 1 },
  ]);

  app.post("/api/products", productFieldsUpload, async (req, res) => {
    try {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const mainFile = files.productImage?.[0];
      if (!mainFile) {
        res.status(400).json({ error: "Vui lòng tải lên Ảnh sản phẩm chính." });
        return;
      }

      const mainSaved = await saveUploadedImageNormalized(
        mainFile.buffer,
        DIRS.uploadsProducts,
        "prod_main"
      );
      const packSaved = files.packagingImage?.[0]
        ? await saveUploadedImageNormalized(
            files.packagingImage[0].buffer,
            DIRS.uploadsProducts,
            "prod_pack"
          )
        : null;
      const storeSaved = files.storeImage?.[0]
        ? await saveUploadedImageNormalized(
            files.storeImage[0].buffer,
            DIRS.uploadsProducts,
            "prod_store"
          )
        : null;
      const spaceSaved = files.businessSpaceImage?.[0]
        ? await saveUploadedImageNormalized(
            files.businessSpaceImage[0].buffer,
            DIRS.uploadsProducts,
            "prod_space"
          )
        : null;
      const refSaved = files.adReferenceImage?.[0]
        ? await saveUploadedImageNormalized(
            files.adReferenceImage[0].buffer,
            DIRS.uploadsProducts,
            "prod_adref"
          )
        : null;

      const now = new Date().toISOString();
      const item: ProductItem = {
        id: `prod-${uuidv4().slice(0, 8)}`,
        name: String(req.body.name || "Sản phẩm mới").trim(),
        brandName: String(req.body.brandName || "").trim(),
        brandPronunciation: String(req.body.brandPronunciation || "").trim(),
        industryGroup: (req.body.industryGroup as IndustryGroupId) || "tong-hop",
        price: String(req.body.price || "").trim(),
        promotion: String(req.body.promotion || "").trim(),
        benefits: String(req.body.benefits || "").trim(),
        highlights: String(req.body.highlights || "").trim(),
        adContent: String(req.body.adContent || "").trim(),
        contactInfo: String(req.body.contactInfo || "").trim(),
        callToAction: String(req.body.callToAction || "Đặt mua ngay hôm nay!").trim(),
        productImageUrl: mainSaved.publicUrl,
        productImagePath: mainSaved.filePath,
        packagingImageUrl: packSaved?.publicUrl || "",
        packagingImagePath: packSaved?.filePath || "",
        storeImageUrl: storeSaved?.publicUrl || "",
        storeImagePath: storeSaved?.filePath || "",
        businessSpaceImageUrl: spaceSaved?.publicUrl || "",
        businessSpaceImagePath: spaceSaved?.filePath || "",
        adReferenceImageUrl: refSaved?.publicUrl || "",
        adReferenceImagePath: refSaved?.filePath || "",
        logoId: String(req.body.logoId || "").trim(),
        createdAt: now,
        updatedAt: now,
      };

      await upsertProduct(item);
      const enriched = await enrichProductWithAutoRecognition(item, {
        autoOverrideIndustry: req.body.autoDetectIndustry !== "false",
      });
      res.json({ product: enriched });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể lưu thông tin sản phẩm.",
      });
    }
  });

  // Tuyến AI tự động nhận dạng sản phẩm ngay khi người dùng vừa tải ảnh lên (trước cả khi nhấn Lưu)
  app.post("/api/ai/recognize-product", upload.single("image"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Vui lòng chọn tệp ảnh sản phẩm để nhận dạng." });
        return;
      }
      const detected = validateImageMagicBytes(req.file.buffer);
      if (!detected || detected === "svg") {
        res.status(400).json({ error: "Tệp ảnh sản phẩm không hợp lệ (chỉ hỗ trợ PNG, JPEG, WebP, GIF)." });
        return;
      }
      const recognition = await recognizeProductFromImageBuffer(
        req.file.buffer,
        req.file.mimetype,
        String(req.body?.nameHint || "")
      );
      res.json({ recognition });
    } catch (err) {
      res.status(500).json({
        error: safeErrorText(err, "Không thể nhận dạng ảnh sản phẩm."),
      });
    }
  });

  app.put("/api/products/:id", productFieldsUpload, async (req, res) => {
    try {
      const existing = await getProductById(String(req.params.id));
      if (!existing) {
        res.status(404).json({ error: "Không tìm thấy sản phẩm." });
        return;
      }
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;

      if (files.productImage?.[0]) {
        const s = await saveUploadedImageNormalized(
          files.productImage[0].buffer,
          DIRS.uploadsProducts,
          "prod_main"
        );
        existing.productImagePath = s.filePath;
        existing.productImageUrl = s.publicUrl;
      }
      if (files.packagingImage?.[0]) {
        const s = await saveUploadedImageNormalized(
          files.packagingImage[0].buffer,
          DIRS.uploadsProducts,
          "prod_pack"
        );
        existing.packagingImagePath = s.filePath;
        existing.packagingImageUrl = s.publicUrl;
      }
      if (files.storeImage?.[0]) {
        const s = await saveUploadedImageNormalized(
          files.storeImage[0].buffer,
          DIRS.uploadsProducts,
          "prod_store"
        );
        existing.storeImagePath = s.filePath;
        existing.storeImageUrl = s.publicUrl;
      }
      if (files.businessSpaceImage?.[0]) {
        const s = await saveUploadedImageNormalized(
          files.businessSpaceImage[0].buffer,
          DIRS.uploadsProducts,
          "prod_space"
        );
        existing.businessSpaceImagePath = s.filePath;
        existing.businessSpaceImageUrl = s.publicUrl;
      }
      if (files.adReferenceImage?.[0]) {
        const s = await saveUploadedImageNormalized(
          files.adReferenceImage[0].buffer,
          DIRS.uploadsProducts,
          "prod_adref"
        );
        existing.adReferenceImagePath = s.filePath;
        existing.adReferenceImageUrl = s.publicUrl;
      }

      const strFields: Array<keyof ProductItem> = [
        "name",
        "brandName",
        "brandPronunciation",
        "price",
        "promotion",
        "benefits",
        "highlights",
        "adContent",
        "contactInfo",
        "callToAction",
        "logoId",
      ];
      for (const f of strFields) {
        if (req.body[f] !== undefined) {
          (existing as unknown as Record<string, unknown>)[f] = String(req.body[f]).trim();
        }
      }
      if (req.body.industryGroup) {
        existing.industryGroup = req.body.industryGroup as IndustryGroupId;
      }
      existing.updatedAt = new Date().toISOString();

      await upsertProduct(existing);
      const shouldReAnalyze =
        Boolean(files.productImage?.[0]) ||
        (isWearableFashionProduct(existing) && !existing.wearableGarmentPromptEn);
      const finalProd = shouldReAnalyze
        ? await enrichProductWithAutoRecognition(existing, {
            autoOverrideIndustry: false,
          })
        : existing;
      res.json({ product: finalProd });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể cập nhật sản phẩm.",
      });
    }
  });

  app.delete("/api/products/:id", async (req, res) => {
    await deleteProduct(req.params.id);
    res.json({ ok: true });
  });

  // 6. Hệ thống Giọng đọc tiếng Việt & Nghe thử trực tiếp (Mục VII)
  app.post("/api/tts/normalize", async (req, res) => {
    const normalized = normalizeVietnameseForTts(String(req.body.text || ""), {
      brandName: req.body.brandName,
      brandPronunciation: req.body.brandPronunciation,
      pauseStyle: req.body.pauseStyle,
    });
    res.json({ normalizedText: normalized });
  });

  app.get("/api/vieneu/voices", async (_req, res) => {
    try {
      const voices = await fetchVieneuVoiceCatalog((await getServerConfig()).vieneuApiKey);
      res.json({ voices });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể tải danh mục giọng đọc trực tuyến từ VieNeu.",
      });
    }
  });

  app.post("/api/tts/preview", async (req, res) => {
    try {
      const settings: VoiceSettings = {
        voiceId: req.body.voiceId || DEFAULT_VOICE_ID,
        customVieneuVoiceId: req.body.customVieneuVoiceId
          ? String(req.body.customVieneuVoiceId).trim()
          : undefined,
        speed: Number(req.body.speed) || 1.0,
        pitch: Number(req.body.pitch) || 0,
        emotion: req.body.emotion || "tu-nhien",
        volume: Number(req.body.volume) || 100,
        pauseStyle: req.body.pauseStyle || "tu-nhien",
        adDeliveryStyle: req.body.adDeliveryStyle || "ban-hang",
        ttsProvider: (req.body.ttsProvider as TtsProviderId) || (await getServerConfig()).defaultTtsProvider,
      };
      const voiceObj =
        VIETNAMESE_VOICES.find((v) => v.id === settings.voiceId) || VIETNAMESE_VOICES[0];
      const text = String(req.body.text || voiceObj.sampleGreeting).trim();

      const result = await synthesizeVietnameseVoiceover({
        text,
        settings,
        brandName: req.body.brandName,
        brandPronunciation: req.body.brandPronunciation,
      });

      res.json(result);
    } catch (err) {
      const status = err instanceof ProviderNotConfiguredError ? 503 : 500;
      res.status(status).json({
        code: err instanceof ProviderNotConfiguredError ? "API_NOT_CONNECTED" : "TTS_FAILED",
        error:
          err instanceof Error
            ? err.message
            : "Không thể tổng hợp bản nghe thử giọng đọc tiếng Việt.",
      });
    }
  });

  // 7. AI Viết kịch bản quảng cáo tiếng Việt & Chia cảnh (Mục VIII)
  app.post("/api/ai/draft-script", async (req, res) => {
    const product = await getProductById(req.body.productId);
    if (!product) {
      res.status(400).json({ error: "Vui lòng chọn sản phẩm trước khi lập kịch bản." });
      return;
    }
    const template = VIDEO_TEMPLATES.find((t) => t.id === req.body.templateId) || null;
    const character = await getCharacterById(req.body.characterId);
    const outfit = await getOutfitById(req.body.outfitId);

    const plan = buildFactGroundedDraftPlan({
      product,
      template,
      character,
      outfit,
      scriptStyle: (req.body.scriptStyle as AdScriptStyleId) || "ban-hang-truc-tiep",
      durationSec: (Number(req.body.durationSec) as VideoDurationOption) || 15,
      userBrief: String(req.body.userBrief || ""),
      expression: (req.body.characterExpression as CharacterExpression) || "tu-tin-rang-ro",
      performanceStyle:
        (req.body.performanceStyle as PerformanceStyle) || "gioi-thieu-tu-nhien",
      syncMode:
        (req.body.syncMode as VoiceSyncMode) ||
        req.body.voiceSettings?.syncMode ||
        "thuyet-minh-tvc",
    });

    res.json(plan);
  });

  app.post("/api/ai/generate-script", async (req, res) => {
    try {
      const product = await getProductById(req.body.productId);
      if (!product) {
        res.status(400).json({ error: "Vui lòng chọn sản phẩm trước khi yêu cầu AI viết kịch bản." });
        return;
      }
      const template = VIDEO_TEMPLATES.find((t) => t.id === req.body.templateId) || null;
      const character = await getCharacterById(req.body.characterId);
      const outfit = await getOutfitById(req.body.outfitId);

      const plan = await generateAdScriptAndScenesWithAI({
        product,
        template,
        character,
        outfit,
        scriptStyle: (req.body.scriptStyle as AdScriptStyleId) || "ban-hang-truc-tiep",
        durationSec: (Number(req.body.durationSec) as VideoDurationOption) || 15,
        userBrief: String(req.body.userBrief || ""),
        expression: (req.body.characterExpression as CharacterExpression) || "tu-tin-rang-ro",
        performanceStyle:
          (req.body.performanceStyle as PerformanceStyle) || "gioi-thieu-tu-nhien",
        syncMode:
          (req.body.syncMode as VoiceSyncMode) ||
          req.body.voiceSettings?.syncMode ||
          "thuyet-minh-tvc",
      });

      res.json(plan);
    } catch (err) {
      const status = err instanceof ProviderNotConfiguredError ? 503 : 500;
      res.status(status).json({
        code: err instanceof ProviderNotConfiguredError ? "API_NOT_CONNECTED" : "AI_SCRIPT_FAILED",
        error: err instanceof Error ? err.message : "Lỗi gọi AI viết kịch bản quảng cáo.",
      });
    }
  });

  // 8. Quy trình Tạo Video Tự Động 12 Bước (Mục XI) & Tạo Video Nhanh 6 Bước (Mục XIV)
  app.post("/api/projects", async (req, res) => {
    try {
      const cfg = await getServerConfig();
      const product = await getProductById(req.body.productId);
      if (!product) {
        res.status(400).json({ error: "Vui lòng chọn hoặc tải ảnh sản phẩm trước khi tạo video." });
        return;
      }

      const isFashion = isWearableFashionProduct(product);
      const requestedTemplate =
        VIDEO_TEMPLATES.find((t) => t.id === req.body.templateId) || VIDEO_TEMPLATES[0];
      const template =
        isFashion && requestedTemplate.group !== "thoi-trang"
          ? VIDEO_TEMPLATES.find(
              (t) =>
                t.id ===
                pickMatchingTemplateIdForIndustry(
                  "thoi-trang",
                  product.suggestedTemplateId,
                  true
                )
            ) || requestedTemplate
          : requestedTemplate;
      const character =
        (await getCharacterById(req.body.characterId)) || (await listCharacters())[0] || null;
      // Nếu là sản phẩm Thời trang: người mẫu BẮT BUỘC mặc trực tiếp sản phẩm -> tuyệt đối không gán trang phục rời (như tạp dề)
      const outfit = isFashion
        ? null
        : (await getOutfitById(req.body.outfitId)) || (await listOutfits())[0] || null;
      const durationSec = (Number(req.body.durationSec) as VideoDurationOption) || 15;
      const scriptStyle =
        (req.body.scriptStyle as AdScriptStyleId) || template.suggestedScriptStyle;
      const expression =
        (req.body.characterExpression as CharacterExpression) ||
        character?.defaultExpression ||
        "tu-tin-rang-ro";
      const performanceStyle: PerformanceStyle = isFashion
        ? "trinh-dien-thoi-trang"
        : (req.body.performanceStyle as PerformanceStyle) ||
          character?.defaultStyle ||
          "gioi-thieu-tu-nhien";
      const requestedSyncMode: VoiceSyncMode =
        (req.body.syncMode as VoiceSyncMode) ||
        req.body.voiceSettings?.syncMode ||
        "thuyet-minh-tvc";

      const fallbackPlan = buildFactGroundedDraftPlan({
        product,
        template,
        character,
        outfit,
        scriptStyle,
        durationSec,
        userBrief: String(req.body.userBrief || ""),
        expression,
        performanceStyle,
        syncMode: requestedSyncMode,
      });

      const providedScenes =
        Array.isArray(req.body.scenes) && req.body.scenes.length > 0
          ? req.body.scenes
          : cfg.geminiApiKey && req.body.useAiAutoScript !== false
          ? [] // Để hàng đợi gọi AI Gemini 4 viết kịch bản thông minh tự động!
          : fallbackPlan.scenes;

      const selectedLogoId = String(req.body.logoId ?? product.logoId ?? "").trim();
      const logoObj = selectedLogoId ? await getLogoById(selectedLogoId) : null;

      const now = new Date().toISOString();
      const project: VideoProject = {
        id: `prj-${uuidv4().slice(0, 8)}`,
        title:
          String(req.body.title || "").trim() ||
          `Quảng cáo ${product.name} – ${template.subCategory}`,
        creationMode: req.body.creationMode === "nhanh" ? "nhanh" : "day-du",
        characterId: character?.id || "",
        characterExpression: expression,
        performanceStyle,
        outfitId: outfit?.id || "",
        productId: product.id,
        templateId: template.id,
        scriptStyle,
        userBrief: String(req.body.userBrief || "").trim(),
        script: req.body.script || fallbackPlan.script,
        voiceSettings: req.body.voiceSettings
          ? {
              ...req.body.voiceSettings,
              syncMode: requestedSyncMode,
            }
          : {
              voiceId: template.suggestedVoiceId || DEFAULT_VOICE_ID,
              speed: 1.0,
              pitch: 0,
              emotion: "tu-nhien",
              volume: 100,
              pauseStyle: "tu-nhien",
              adDeliveryStyle: "ban-hang",
              ttsProvider: cfg.defaultTtsProvider,
              syncMode: requestedSyncMode,
            },
        voiceAudioUrl: "",
        voiceAudioPath: "",
        backgroundMusicId: req.body.backgroundMusicId || "bgm-tre-trung",
        backgroundMusicVolume: Number(req.body.backgroundMusicVolume ?? 22),
        durationSec,
        platformId:
          (req.body.platformId as ExportPlatformPresetId) ||
          template.suggestedPlatform ||
          cfg.defaultPlatformId,
        videoProvider:
          (req.body.videoProvider as VideoProviderId) || cfg.defaultVideoProvider,
        scenes: providedScenes,
        subtitles:
          providedScenes.length > 0 ? buildSubtitlesFromScenes(providedScenes) : [],
        subtitlesEnabled: req.body.subtitlesEnabled !== false,
        subtitleFontSize: Number(req.body.subtitleFontSize) || 40,
        logoOverlay: {
          logoId: logoObj ? logoObj.id : "",
          enabled: Boolean(logoObj),
          position:
            (req.body.logoPosition as LogoPositionPreset) ||
            logoObj?.defaultPosition ||
            "tren-phai",
          customXPercent: 84,
          customYPercent: 5,
          scalePercent:
            Number(req.body.logoScalePercent) || logoObj?.defaultScalePercent || 16,
          marginPercent: 4,
        },
        bannerOverlay: {
          showContactBanner: Boolean(product.contactInfo),
          contactText: product.contactInfo || "",
          contactFontSize: Number(req.body.contactFontSize) || 44,
          showCtaButton: Boolean(product.callToAction),
          ctaButtonText: product.callToAction || "Đặt mua ngay",
          ctaColorHex: "#f59e0b",
        },
        status: "nhap",
        progressPercent: 0,
        currentStepMessage: "Đã khởi tạo dự án",
        errorMessage: "",
        retryCount: 0,
        rawCompositedWithoutLogoPath: "",
        finalVideoUrl: "",
        finalVideoPath: "",
        logoIntegrityReport: null,
        createdAt: now,
        updatedAt: now,
      };

      await upsertProject(project);
      const queued = await jobQueueManager.enqueueFullProject(project.id);
      res.json({ project: queued });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể khởi tạo dự án tạo video.",
      });
    }
  });

  // Nút chính Mục XIV: TẠO VIDEO QUẢNG CÁO NGAY (Chế độ nhanh 6 bước gọn lẹ)
  const quickUpload = uploadWithSvg.fields([
    { name: "productImage", maxCount: 1 },
    { name: "logoFile", maxCount: 1 },
  ]);

  app.post("/api/projects/quick", quickUpload, async (req, res) => {
    try {
      const cfg = await getServerConfig();
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;

      let logoId = String(req.body.logoId || "").trim();
      if (files.logoFile?.[0]) {
        const safeLogoBuf = validateAndSanitizeLogoBuffer(files.logoFile[0]);
        const registeredLogo = await registerOriginalLogo({
          fileBuffer: safeLogoBuf,
          originalFilename: files.logoFile[0].originalname,
          mimeType: files.logoFile[0].mimetype,
          name: `Logo ${req.body.brandName || files.logoFile[0].originalname}`,
          brandName: String(req.body.brandName || cfg.defaultBrandName),
        });
        logoId = registeredLogo.id;
      }

      let product: ProductItem | null = req.body.productId
        ? await getProductById(String(req.body.productId))
        : null;

      const uploadedFreshProductInQuick = Boolean(files.productImage?.[0]);
      if (files.productImage?.[0]) {
        const savedImg = await saveUploadedImageNormalized(
          files.productImage[0].buffer,
          DIRS.uploadsProducts,
          "quick_prod"
        );
        const now = new Date().toISOString();
        const draftProd = await upsertProduct({
          id: `prod-quick-${uuidv4().slice(0, 8)}`,
          name: String(req.body.productName || "Sản phẩm quảng cáo mới").trim(),
          brandName: String(req.body.brandName || cfg.defaultBrandName).trim(),
          brandPronunciation: "",
          industryGroup: "tong-hop",
          price: String(req.body.price || "").trim(),
          promotion: String(req.body.promotion || "").trim(),
          benefits: String(req.body.shortContent || "").trim(),
          highlights: "",
          adContent: String(req.body.shortContent || "").trim(),
          contactInfo: cfg.defaultHotline ? `Liên hệ: ${cfg.defaultHotline}` : "",
          callToAction: "Đặt hàng ngay hôm nay!",
          productImageUrl: savedImg.publicUrl,
          productImagePath: savedImg.filePath,
          packagingImageUrl: "",
          packagingImagePath: "",
          storeImageUrl: "",
          storeImagePath: "",
          businessSpaceImageUrl: "",
          businessSpaceImagePath: "",
          adReferenceImageUrl: "",
          adReferenceImagePath: "",
          logoId,
          createdAt: now,
          updatedAt: now,
        });
        product = await enrichProductWithAutoRecognition(draftProd, {
          autoOverrideIndustry: true,
        });
      } else if (product) {
        product = await ensureProductRecognizedForVideo(product);
      }

      if (!product) {
        res.status(400).json({
          error: "Vui lòng tải ảnh sản phẩm lên hoặc chọn một sản phẩm có sẵn.",
        });
        return;
      }

      if (logoId && !product.logoId) {
        product.logoId = logoId;
        await upsertProduct(product);
      }

      const isFashion = isWearableFashionProduct(product);
      const requestedQuickTpl =
        VIDEO_TEMPLATES.find((t) => t.id === req.body.templateId) || VIDEO_TEMPLATES[0];
      const shouldAutoMatchTemplate =
        (isFashion && requestedQuickTpl.group !== "thoi-trang") ||
        (uploadedFreshProductInQuick &&
          requestedQuickTpl.id === VIDEO_TEMPLATES[0].id &&
          product.industryGroup !== requestedQuickTpl.group);

      const template = shouldAutoMatchTemplate
        ? VIDEO_TEMPLATES.find(
            (t) =>
              t.id ===
              pickMatchingTemplateIdForIndustry(
                product.industryGroup,
                product.suggestedTemplateId,
                isFashion
              )
          ) || requestedQuickTpl
        : requestedQuickTpl;

      // AI tự động chọn nhân vật phù hợp giới tính sản phẩm & nếu là Thời trang thì người mẫu mặc trực tiếp sản phẩm!
      const chars = await listCharacters();
      const targetGender = product.suggestedGender;
      const genderMatchedChars =
        targetGender === "nam" || targetGender === "nu"
          ? chars.filter((c) => c.gender === targetGender)
          : chars;
      const autoChar =
        genderMatchedChars.find((c) => c.isFavorite) ||
        chars.find((c) => c.isFavorite) ||
        genderMatchedChars[0] ||
        chars[0] ||
        null;

      const outfits = await listOutfits();
      const autoOutfit = isFashion
        ? null
        : template.group === "nha-hang-dich-vu"
        ? outfits.find((o) => o.category === "trang-phuc-ban-hang") || outfits[0]
        : outfits.find((o) => o.isFavorite) || outfits[0];

      const durationSec: VideoDurationOption =
        (Number(req.body.durationSec) as VideoDurationOption) ||
        template.suggestedDurationSec ||
        15;
      const voiceId = String(req.body.voiceId || DEFAULT_VOICE_ID);
      const shortContent = String(req.body.shortContent || "").trim();
      const quickSyncMode: VoiceSyncMode =
        req.body.syncMode === "thoai-truc-tiep"
          ? "thoai-truc-tiep"
          : "thuyet-minh-tvc";

      const fallbackPlan = buildFactGroundedDraftPlan({
        product,
        template,
        character: autoChar,
        outfit: autoOutfit || null,
        scriptStyle: template.suggestedScriptStyle,
        durationSec,
        userBrief: shortContent,
        expression: autoChar?.defaultExpression || "tu-tin-rang-ro",
        performanceStyle: autoChar?.defaultStyle || "gioi-thieu-tu-nhien",
        syncMode: quickSyncMode,
      });

      const finalLogoObj = (logoId || product.logoId)
        ? await getLogoById(logoId || product.logoId)
        : null;

      const now = new Date().toISOString();
      const project: VideoProject = {
        id: `prj-nhanh-${uuidv4().slice(0, 8)}`,
        title: `Tạo nhanh: ${product.name}`,
        creationMode: "nhanh",
        characterId: autoChar?.id || "",
        characterExpression: autoChar?.defaultExpression || "tu-tin-rang-ro",
        performanceStyle: isFashion
          ? "trinh-dien-thoi-trang"
          : autoChar?.defaultStyle || "gioi-thieu-tu-nhien",
        outfitId: autoOutfit?.id || "",
        productId: product.id,
        templateId: template.id,
        scriptStyle: template.suggestedScriptStyle,
        userBrief: shortContent,
        script: fallbackPlan.script,
        voiceSettings: {
          voiceId,
          speed: 1.0,
          pitch: 0,
          emotion: "hao-hung",
          volume: 100,
          pauseStyle: "tu-nhien",
          adDeliveryStyle: "ban-hang",
          ttsProvider: cfg.defaultTtsProvider,
          syncMode: quickSyncMode,
        },
        voiceAudioUrl: "",
        voiceAudioPath: "",
        backgroundMusicId: "bgm-tre-trung",
        backgroundMusicVolume: 22,
        durationSec,
        platformId:
          (req.body.platformId as ExportPlatformPresetId) || template.suggestedPlatform,
        videoProvider:
          req.body.videoProvider === "kling" || req.body.videoProvider === "gemini-omni"
            ? (req.body.videoProvider as VideoProviderId)
            : cfg.defaultVideoProvider,
        scenes: cfg.geminiApiKey ? [] : fallbackPlan.scenes,
        subtitles: cfg.geminiApiKey ? [] : buildSubtitlesFromScenes(fallbackPlan.scenes),
        subtitlesEnabled:
          req.body.subtitlesEnabled !== "false" &&
          req.body.subtitlesEnabled !== false,
        subtitleFontSize: 40,
        logoOverlay: {
          logoId: finalLogoObj ? finalLogoObj.id : "",
          enabled: Boolean(finalLogoObj),
          position: finalLogoObj?.defaultPosition || "tren-phai",
          customXPercent: 84,
          customYPercent: 5,
          scalePercent: finalLogoObj?.defaultScalePercent || 16,
          marginPercent: 4,
        },
        bannerOverlay: {
          showContactBanner: Boolean(product.contactInfo),
          contactText: product.contactInfo || "",
          contactFontSize: 44,
          showCtaButton: true,
          ctaButtonText: product.callToAction || "Đặt mua ngay",
          ctaColorHex: "#f59e0b",
        },
        status: "nhap",
        progressPercent: 0,
        currentStepMessage: "Khởi tạo chế độ Tạo Video Nhanh",
        errorMessage: "",
        retryCount: 0,
        rawCompositedWithoutLogoPath: "",
        finalVideoUrl: "",
        finalVideoPath: "",
        logoIntegrityReport: null,
        createdAt: now,
        updatedAt: now,
      };

      await upsertProject(project);
      const queued = await jobQueueManager.enqueueFullProject(project.id);
      res.json({ project: queued, product });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể khởi chạy tạo video nhanh.",
      });
    }
  });

  app.get("/api/projects", async (_req, res) => {
    res.json({
      projects: await listProjects(),
      queue: jobQueueManager.getQueueSnapshot(),
    });
  });

  app.get("/api/projects/:id", async (req, res) => {
    const project = await getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Không tìm thấy dự án." });
      return;
    }
    res.json({ project });
  });

  app.post("/api/projects/:id/retry", async (req, res) => {
    try {
      const projectId = String(req.params.id);
      const existing = await getProjectById(projectId);
      if (
        existing &&
        (req.body?.videoProvider === "kling" ||
          req.body?.videoProvider === "gemini-omni")
      ) {
        existing.videoProvider = req.body.videoProvider as VideoProviderId;
        await upsertProject(existing);
      }
      if (
        existing &&
        (existing.status === "hoan-thanh" || req.body?.forceRegenerate === true)
      ) {
        const product = await getProductById(existing.productId);
        const isFashion = isWearableFashionProduct(product);
        if (isFashion) {
          existing.outfitId = "";
          existing.performanceStyle = "trinh-dien-thoi-trang";
        }
        const character = await getCharacterById(existing.characterId);
        const outfit = isFashion ? null : await getOutfitById(existing.outfitId);
        const syncMode: VoiceSyncMode =
          existing.voiceSettings.syncMode || "thuyet-minh-tvc";

        for (const sc of existing.scenes) {
          sc.status = "cho-xu-ly";
          sc.videoClipPath = "";
          sc.videoClipUrl = "";
          sc.voiceClipPath = "";
          sc.voiceClipUrl = "";
          sc.errorMessage = "";
          if (product) {
            sc.aiVideoPrompt = buildSceneVideoPrompt({
              sceneVisualVi: sc.visualDescriptionVi,
              sceneActionEn: "",
              narrationText: sc.narrationText,
              character,
              outfit,
              product,
              expression: existing.characterExpression,
              performanceStyle: existing.performanceStyle,
              cameraAngle: sc.cameraAngle,
              visualEffect: sc.visualEffect,
              syncMode,
            });
          }
        }
        existing.voiceAudioPath = "";
        existing.voiceAudioUrl = "";
        await upsertProject(existing);
      }

      const queued = await jobQueueManager.enqueueFullProject(projectId);
      res.json({ project: queued });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Không thể thử lại dự án.",
      });
    }
  });

  app.post("/api/projects/:id/scenes/:sceneId/regenerate", async (req, res) => {
    try {
      const project = await getProjectById(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Không tìm thấy dự án." });
        return;
      }
      const sc = project.scenes.find((s) => s.id === String(req.params.sceneId));
      if (!sc) {
        res.status(404).json({ error: "Không tìm thấy phân cảnh." });
        return;
      }
      if (req.body.narrationText !== undefined) {
        sc.narrationText = String(req.body.narrationText).trim();
      }
      if (req.body.visualDescriptionVi !== undefined) {
        sc.visualDescriptionVi = String(req.body.visualDescriptionVi).trim();
      }
      if (req.body.cameraAngle) sc.cameraAngle = req.body.cameraAngle;
      if (req.body.visualEffect) sc.visualEffect = req.body.visualEffect;

      const product = await getProductById(project.productId);
      if (product) {
        const isFashion = isWearableFashionProduct(product);
        sc.aiVideoPrompt = buildSceneVideoPrompt({
          sceneVisualVi: sc.visualDescriptionVi,
          sceneActionEn: "",
          narrationText: sc.narrationText,
          character: await getCharacterById(project.characterId),
          outfit: isFashion ? null : await getOutfitById(project.outfitId),
          product,
          expression: project.characterExpression,
          performanceStyle: isFashion
            ? "trinh-dien-thoi-trang"
            : project.performanceStyle,
          cameraAngle: sc.cameraAngle,
          visualEffect: sc.visualEffect,
          syncMode: project.voiceSettings.syncMode || "thuyet-minh-tvc",
        });
      }
      await upsertProject(project);

      const queued = await jobQueueManager.enqueueSingleScene(project.id, sc.id);
      res.json({ project: queued });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Không thể tạo lại phân cảnh.",
      });
    }
  });

  // 9. Trình Biên Tập Video Hậu Kỳ (Mục XIII)
  app.put("/api/projects/:id/editor", async (req, res) => {
    try {
      const project = await getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Không tìm thấy dự án video." });
        return;
      }

      let voiceChanged = false;
      let syncModeChanged = false;
      if (req.body.voiceSettings) {
        if (
          (req.body.voiceSettings.syncMode || "thuyet-minh-tvc") !==
          (project.voiceSettings.syncMode || "thuyet-minh-tvc")
        ) {
          syncModeChanged = true;
        }
        if (JSON.stringify(req.body.voiceSettings) !== JSON.stringify(project.voiceSettings)) {
          voiceChanged = true;
        }
        project.voiceSettings = req.body.voiceSettings;
      }
      if (req.body.scenes && Array.isArray(req.body.scenes)) {
        const oldText = project.scenes.map((s) => s.narrationText).join(" ");
        project.scenes = req.body.scenes;
        const newText = project.scenes.map((s) => s.narrationText).join(" ");
        if (oldText !== newText) {
          voiceChanged = true;
          project.script.fullNarration = newText;
        }
      }
      if (syncModeChanged || req.body.scenes) {
        const product = await getProductById(project.productId);
        if (product) {
          const isFashion = isWearableFashionProduct(product);
          const character = await getCharacterById(project.characterId);
          const outfit = isFashion ? null : await getOutfitById(project.outfitId);
          const syncMode: VoiceSyncMode =
            project.voiceSettings.syncMode || "thuyet-minh-tvc";
          for (const sc of project.scenes) {
            sc.aiVideoPrompt = buildSceneVideoPrompt({
              sceneVisualVi: sc.visualDescriptionVi,
              sceneActionEn: "",
              narrationText: sc.narrationText,
              character,
              outfit,
              product,
              expression: project.characterExpression,
              performanceStyle: isFashion
                ? "trinh-dien-thoi-trang"
                : project.performanceStyle,
              cameraAngle: sc.cameraAngle,
              visualEffect: sc.visualEffect,
              syncMode,
            });
          }
        }
      }
      if (req.body.subtitles && Array.isArray(req.body.subtitles)) {
        project.subtitles = req.body.subtitles;
      }
      if (req.body.subtitlesEnabled !== undefined) {
        project.subtitlesEnabled = Boolean(req.body.subtitlesEnabled);
      }
      if (req.body.subtitleFontSize !== undefined) {
        project.subtitleFontSize = Number(req.body.subtitleFontSize) || 40;
      }
      if (req.body.backgroundMusicId !== undefined) {
        project.backgroundMusicId = String(req.body.backgroundMusicId);
      }
      if (req.body.backgroundMusicVolume !== undefined) {
        project.backgroundMusicVolume = Number(req.body.backgroundMusicVolume);
      }
      if (req.body.logoOverlay) {
        project.logoOverlay = {
          ...project.logoOverlay,
          ...req.body.logoOverlay,
          // Khóa biên tỷ lệ an toàn 5% - 30% (chiều cao tự động tính khóa tỷ lệ gốc)
          scalePercent: Math.min(
            30,
            Math.max(5, Number(req.body.logoOverlay.scalePercent) || 16)
          ),
        };
      }
      if (req.body.bannerOverlay) {
        project.bannerOverlay = {
          ...project.bannerOverlay,
          ...req.body.bannerOverlay,
        };
      }
      if (req.body.platformId) {
        project.platformId = req.body.platformId as ExportPlatformPresetId;
      }
      if (
        req.body.videoProvider === "kling" ||
        req.body.videoProvider === "gemini-omni"
      ) {
        project.videoProvider = req.body.videoProvider as VideoProviderId;
      }

      await upsertProject(project);

      if (req.body.recomposeNow) {
        const hasRenderedClips = project.scenes.some(
          (s) => s.videoClipPath && fs.existsSync(s.videoClipPath)
        );
        if (hasRenderedClips) {
          const queued = await jobQueueManager.enqueueRecompose(
            project.id,
            Boolean(req.body.regenerateVoice || voiceChanged)
          );
          res.json({ project: queued });
          return;
        }
      }

      res.json({ project });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Không thể cập nhật chỉnh sửa video.",
      });
    }
  });

  // 10. Xuất Video Đa Nền Tảng (Mục XII)
  app.post("/api/projects/:id/export-platform", async (req, res) => {
    try {
      const targetPlatformId = req.body.platformId as ExportPlatformPresetId;
      const record = await exportCompletedProjectToPlatform(req.params.id, targetPlatformId);
      res.json({ exportRecord: record });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể xuất video sang định dạng nền tảng này.",
      });
    }
  });

  app.delete("/api/projects/:id", async (req, res) => {
    await deleteProject(req.params.id);
    res.json({ ok: true });
  });

  // 11. Cài đặt Tài khoản & Bảo mật Khóa API ở Máy chủ (Mục XV)
  app.get("/api/settings", async (_req, res) => {
    res.json({ settings: await buildPublicSettings() });
  });

  app.put("/api/settings", async (req, res) => {
    try {
      const currentCfg = await getServerConfig();
      const patch: Record<string, unknown> = {};
      const editableFields = [
        "businessName",
        "defaultBrandName",
        "defaultHotline",
        "defaultAddress",
        "defaultWebsite",
        "defaultVoiceId",
        "defaultPlatformId",
        "defaultVideoProvider",
        "defaultTtsProvider",
        "maxQueueConcurrency",
        "autoRetryLimit",
      ];
      for (const f of editableFields) {
        if (req.body?.[f] !== undefined) {
          patch[f] = req.body[f];
        }
      }

      // Cập nhật khóa API bí mật an toàn trên máy chủ (tự động lọc bỏ khoảng trắng thừa, dấu nháy hoặc tiền tố Bearer)
      const secretFields = ["geminiApiKey", "vieneuApiKey", "klingApiKey"] as const;
      for (const sf of secretFields) {
        if (typeof req.body?.[sf] === "string") {
          const rawTrimmed = req.body[sf].trim();
          if (rawTrimmed === "__CLEAR__") {
            patch[sf] = "";
          } else {
            const cleaned = sanitizePastedSecretKey(rawTrimmed);
            if (cleaned && !cleaned.includes("••••")) {
              patch[sf] = cleaned;
            }
          }
        }
      }

      // Nếu người dùng vừa lưu khóa Kling AI mà chưa có khóa Gemini (hoặc yêu cầu chuyển sang Kling), tự động đặt Kling làm mặc định
      if (
        patch.klingApiKey &&
        !currentCfg.geminiApiKey &&
        !patch.geminiApiKey &&
        req.body?.defaultVideoProvider === undefined
      ) {
        patch.defaultVideoProvider = "kling";
      }

      await saveServerConfig(patch);
      res.json({ settings: await buildPublicSettings() });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể lưu cài đặt tài khoản trên máy chủ.",
      });
    }
  });

  app.post("/api/settings/test-gemini", async (req, res) => {
    try {
      const freshKey = sanitizePastedSecretKey(req.body?.geminiApiKey);
      const isNewPastedKey = Boolean(freshKey && !freshKey.includes("••••"));
      const candidateKey = isNewPastedKey
        ? freshKey
        : (await getServerConfig()).geminiApiKey;

      if (!candidateKey) {
        res.status(400).json({
          ok: false,
          error: "Chưa có khóa API Google Gemini để kiểm tra kết nối.",
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: candidateKey,
        httpOptions: { apiVersion: "v1beta" },
      });
      const ping = await ai.interactions.create({
        model: "gemini-4-hydrogen",
        input: "Trả lời ngắn gọn đúng 2 từ tiếng Việt: Sẵn sàng",
      });

      if (isNewPastedKey) {
        await saveServerConfig({ geminiApiKey: candidateKey });
      }

      res.json({
        ok: true,
        settings: await buildPublicSettings(),
        message: `Kết nối & lưu khóa Google Gemini AI thành công! Phản hồi máy chủ: "${(
          ping.output_text || "Sẵn sàng"
        ).trim()}"`,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: `Không thể xác thực khóa API: ${
          err instanceof Error ? err.message : "Lỗi kết nối máy chủ"
        }`,
      });
    }
  });

  app.post("/api/settings/test-vieneu", async (req, res) => {
    try {
      const freshKey = sanitizePastedSecretKey(req.body?.vieneuApiKey);
      const isNewPastedKey = Boolean(freshKey && !freshKey.includes("••••"));
      const candidateKey = isNewPastedKey
        ? freshKey
        : (await getServerConfig()).vieneuApiKey;

      const result = await verifyVieneuApiKey(candidateKey);
      if (isNewPastedKey && result.ok) {
        await saveServerConfig({ vieneuApiKey: candidateKey });
      }
      res.json({
        ...result,
        settings: await buildPublicSettings(),
        message: isNewPastedKey
          ? `${result.message} (Đã tự động lưu khóa lên máy chủ!)`
          : result.message,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error:
          err instanceof Error ? err.message : "Không thể kiểm tra khóa API VieNeu.",
      });
    }
  });

  app.post("/api/settings/test-kling", async (req, res) => {
    try {
      const freshKey = sanitizePastedSecretKey(req.body?.klingApiKey);
      const isNewPastedKey = Boolean(freshKey && !freshKey.includes("••••"));
      const candidateKey = isNewPastedKey
        ? freshKey
        : (await getServerConfig()).klingApiKey;

      const result = await verifyKlingSingaporeApiKey(candidateKey);
      if (isNewPastedKey && result.ok) {
        await saveServerConfig({ klingApiKey: candidateKey });
      }
      res.json({
        ...result,
        settings: await buildPublicSettings(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Không thể kiểm tra khóa API Kling AI.",
      });
    }
  });

  // Bộ xử lý lỗi toàn cục cho API (tránh lộ stack trace / khóa API, xử lý lỗi multer rõ ràng)
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "Dung lượng tệp tải lên vượt quá giới hạn tối đa 25MB." });
      return;
    }
    res.status(400).json({
      error: safeErrorText(err, "Yêu cầu không hợp lệ hoặc xảy ra lỗi xử lý máy chủ."),
    });
  });

  // Tích hợp giao diện người dùng (Vite trong chế độ phát triển hoặc tệp tĩnh đã đóng gói; bỏ qua trên Vercel)
  let viteCloseFn: (() => Promise<void>) | null = null;
  const distClientDir = path.join(ROOT_DIR, "dist", "client");
  if (IS_VERCEL) {
    // Trên Vercel, CDN phục vụ dist/client trực tiếp; chỉ API & /storage đi qua Serverless Function.
  } else if (process.env.NODE_ENV === "production" && fs.existsSync(distClientDir)) {
    app.use(express.static(distClientDir));
    app.get("/{*splat}", async (_req, res) => {
      res.sendFile(path.join(distClientDir, "index.html"));
    });
  } else {
    const vitePkg = "vite";
    const { createServer: createViteServer } = (await import(
      /* @vite-ignore */ vitePkg
    )) as typeof import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    viteCloseFn = () => vite.close();
    app.use(vite.middlewares);
  }

  // Gắn hook đóng Vite gọn gàng khi shutdown
  app.locals.closeVite = viteCloseFn;
  return app;
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` ||
    process.argv[1].endsWith("server\\index.ts") ||
    process.argv[1].endsWith("server/index.ts"));

if (isEntrypoint && !IS_VERCEL) {
  const port = Number(process.env.PORT) || 3000;
  createAppServer()
    .then((app) => {
      const server = app.listen(port, () => {
        console.log(`\n========================================================`);
        console.log(`  AI VIDEO ADS VIỆT NAM đang hoạt động tại:`);
        console.log(`  http://localhost:${port}`);
        console.log(`  Bảo mật: /storage allowlist • Mã hóa khóa AES-256-GCM`);
        console.log(`  Chế độ xác thực: ${isAuthRequired() ? "Single Admin (ADMIN_PASSWORD)" : "Chỉ cục bộ (Loopback) / ADMIN_API_TOKEN"}`);
        console.log(`========================================================\n`);

        // Tự động chạy tiếp các dự án vừa bị gián đoạn (chỉ khi máy chủ thật khởi động, có giới hạn số lần & cửa sổ thời gian)
        void jobQueueManager.autoResumeRecoveredProjects().then((resumeResult) => {
          if (resumeResult.resumed.length > 0 || resumeResult.skipped.length > 0) {
            console.log(
              `[Hàng đợi] Tự chạy tiếp ${resumeResult.resumed.length} dự án; bỏ qua ${resumeResult.skipped.length} dự án (vượt giới hạn, quá hạn hoặc tắt QUEUE_AUTO_RESUME_ON_RESTART).`
            );
          }
        });
      });

      let shuttingDown = false;
      const gracefulShutdown = async (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\n[Shutdown] Nhận tín hiệu ${signal}, đang dừng máy chủ an toàn...`);
        jobQueueManager.beginShutdown();

        const forceExitTimer = setTimeout(() => {
          console.error("[Shutdown] Quá thời gian chờ đóng kết nối, thoát cưỡng bức.");
          void closeDatabase().finally(() => process.exit(1));
        }, 12_000);
        forceExitTimer.unref();

        server.close(async () => {
          try {
            if (typeof app.locals.closeVite === "function") {
              await app.locals.closeVite();
            }
          } catch {
            // ignore vite close errors
          }
          await closeDatabase();
          clearTimeout(forceExitTimer);
          console.log("[Shutdown] Đã đóng HTTP server và cơ sở dữ liệu an toàn.");
          process.exit(0);
        });
      };

      process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
      process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
      process.on("unhandledRejection", (reason) => {
        console.error("[Lỗi bất đồng bộ chưa xử lý]", safeErrorText(reason, "unknown"));
      });
      process.on("uncaughtException", (err) => {
        console.error("[Ngoại lệ nghiêm trọng]", safeErrorText(err, "unknown"));
      });
    })
    .catch((err) => {
      console.error(
        "Lỗi khởi động máy chủ AI VIDEO ADS VIỆT NAM:",
        safeErrorText(err, "unknown")
      );
      process.exit(1);
    });
}
