import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import sharp from "sharp";
import { DIRS } from "../paths";
import { deleteLogo, deleteProject, getLogoById, getProjectById, upsertProject } from "../db";
import {
  computeLockedLogoPlacement,
  computeSha256,
  LogoIntegrityError,
  registerOriginalLogo,
  verifyLogoIntegrityAfterRender,
} from "../services/logoVaultService";
import {
  getAutoResumePolicy,
  jobQueueManager,
  shouldAutoResumeProject,
} from "../services/jobQueueManager";
import type { LogoOverlayConfig, VideoProject } from "../../shared/types";

const execFileAsync = promisify(execFile);
const FF = ffmpegPath as string;

const VIDEO_W = 720;
const VIDEO_H = 1280;
const VIDEO_DUR = 4;

async function overlayPng(params: {
  rawPath: string;
  pngPath: string;
  x: number;
  y: number;
  w: number;
  h: number;
  outPath: string;
  enableExpr?: string;
}) {
  const enable = params.enableExpr ? `:enable='${params.enableExpr}'` : "";
  await execFileAsync(FF, [
    "-y",
    "-i",
    params.rawPath,
    "-i",
    params.pngPath,
    "-filter_complex",
    `[1:v]format=rgba,scale=${params.w}:${params.h}:flags=lanczos[lg];[0:v][lg]overlay=${params.x}:${params.y}:format=auto${enable}[outv]`,
    "-map",
    "[outv]",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "15",
    "-pix_fmt",
    "yuv420p",
    params.outPath,
  ]);
}

async function expectBlocked(
  label: string,
  run: () => Promise<unknown>,
  check: (msg: string) => boolean
) {
  let blocked = false;
  try {
    await run();
  } catch (err) {
    if (err instanceof LogoIntegrityError && err.report.blockedExport) {
      blocked = true;
      assert.ok(check(err.message), `${label}: thông điệp không nêu đúng hạng mục lỗi -> ${err.message}`);
      console.log(`   -> ${label}: BỊ CHẶN ĐÚNG (minFidelity=${err.report.pixelFidelityScore}%, transparent=${err.report.minTransparentScore}%, color=${err.report.maxColorShift}, shape=${err.report.minShapeCorrelation}, offset=±${err.report.maxPositionOffsetPx}px)`);
    } else {
      throw err;
    }
  }
  assert.ok(blocked, `${label}: video sai lệch logo PHẢI bị chặn xuất`);
}

async function runLogoTests(cleanup: string[], logoIds: string[]) {
  console.log("A. Kiểm định logo nhiều khung hình (dương tính + 5 ca âm tính)...");
  const rawPath = path.join(DIRS.temp, "lq_raw_bg.mp4");
  cleanup.push(rawPath);
  // Nền có chuyển động & chi tiết (testsrc2) để kiểm tra trong điều kiện thực tế, không phải nền phẳng
  await execFileAsync(FF, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `testsrc2=s=${VIDEO_W}x${VIDEO_H}:d=${VIDEO_DUR}:r=30`,
    "-c:v",
    "libx264",
    "-crf",
    "15",
    "-pix_fmt",
    "yuv420p",
    rawPath,
  ]);

  const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160" viewBox="0 0 400 160">
    <rect x="10" y="10" width="380" height="140" rx="28" fill="#f59e0b"/>
    <circle cx="80" cy="80" r="42" fill="#0f172a"/>
    <polygon points="68,58 106,80 68,102" fill="#facc15"/>
    <rect x="140" y="52" width="220" height="16" fill="#0f172a"/>
    <rect x="140" y="92" width="150" height="16" fill="#0f172a"/>
  </svg>`;
  const logoBuf = await sharp(Buffer.from(logoSvg)).png().toBuffer();
  const logoId = "logo-lq-test-rgba";
  logoIds.push(logoId);
  const logo = await registerOriginalLogo({
    fileBuffer: logoBuf,
    originalFilename: "lq_logo.png",
    mimeType: "image/png",
    name: "Logo kiểm thử nhiều khung",
    brandName: "Kiểm thử",
    fixedId: logoId,
  });
  cleanup.push(logo.originalFilePath, logo.overlayReadyPngPath);
  assert.equal(logo.sha256Hash, computeSha256(logoBuf), "SHA-256 tệp nguồn phải khớp tuyệt đối");
  assert.equal(logo.hasAlpha, true);

  const cfg: LogoOverlayConfig = {
    logoId,
    enabled: true,
    position: "tren-phai",
    customXPercent: 84,
    customYPercent: 5,
    scalePercent: 30,
    marginPercent: 4,
  };
  const pl = computeLockedLogoPlacement((await getLogoById(logoId))!, cfg, VIDEO_W, VIDEO_H);
  const verify = (finalPath: string) =>
    verifyLogoIntegrityAfterRender({
      logoId,
      placement: pl,
      videoWidth: VIDEO_W,
      videoHeight: VIDEO_H,
      rawVideoWithoutLogoPath: rawPath,
      finalVideoWithLogoPath: finalPath,
    });

  // Dương tính: overlay đúng tệp gốc, đúng vị trí
  const goodOut = path.join(DIRS.generatedExports, "lq_good.mp4");
  cleanup.push(goodOut);
  await overlayPng({ rawPath, pngPath: logo.overlayReadyPngPath, x: pl.x, y: pl.y, w: pl.renderedWidth, h: pl.renderedHeight, outPath: goodOut });
  const report = await verify(goodOut);
  assert.equal(report.verified, true);
  assert.equal(report.hashMatched, true);
  assert.ok((report.sampledFrameCount ?? 0) >= 5, `Phải lấy >= 5 khung đại diện (thực tế ${report.sampledFrameCount})`);
  assert.ok(!/100%/.test(report.message), "Không được tuyên bố bảo toàn 100% trên video H.264");
  console.log(
    `   -> Dương tính PASS: ${report.sampledFrameCount} khung, minFidelity=${report.pixelFidelityScore}%, avg=${report.avgFidelityScore}%, transparent=${report.minTransparentScore}%, color=${report.maxColorShift}, shape=${report.minShapeCorrelation}, offset=±${report.maxPositionOffsetPx}px, aspectDev=${report.aspectRatioDeviationPercent}%`
  );

  // Âm tính 1: lệch vị trí 6px
  const shiftOut = path.join(DIRS.generatedExports, "lq_shift.mp4");
  cleanup.push(shiftOut);
  await overlayPng({ rawPath, pngPath: logo.overlayReadyPngPath, x: Math.max(0, pl.x - 6), y: pl.y + 6, w: pl.renderedWidth, h: pl.renderedHeight, outPath: shiftOut });
  await expectBlocked("Lệch vị trí 6px", () => verify(shiftOut), (m) => /Vị trí=false|Trung thực=false/.test(m));

  // Âm tính 2: đổi màu (xoay sắc độ 120°)
  const huePng = path.join(DIRS.temp, "lq_hue.png");
  cleanup.push(huePng);
  await sharp(logo.overlayReadyPngPath).modulate({ hue: 120 }).png().toFile(huePng);
  const hueOut = path.join(DIRS.generatedExports, "lq_hue.mp4");
  cleanup.push(hueOut);
  await overlayPng({ rawPath, pngPath: huePng, x: pl.x, y: pl.y, w: pl.renderedWidth, h: pl.renderedHeight, outPath: hueOut });
  await expectBlocked("Đổi màu logo", () => verify(hueOut), (m) => /Màu=false/.test(m));

  // Âm tính 3: mất vùng trong suốt (logo bị phủ nền trắng đặc)
  const boxPng = path.join(DIRS.temp, "lq_box.png");
  cleanup.push(boxPng);
  await sharp(logo.overlayReadyPngPath).flatten({ background: "#ffffff" }).png().toFile(boxPng);
  const boxOut = path.join(DIRS.generatedExports, "lq_box.mp4");
  cleanup.push(boxOut);
  await overlayPng({ rawPath, pngPath: boxPng, x: pl.x, y: pl.y, w: pl.renderedWidth, h: pl.renderedHeight, outPath: boxOut });
  await expectBlocked("Mất vùng trong suốt", () => verify(boxOut), (m) => /Trong suốt=false/.test(m));

  // Âm tính 4: bóp méo hình dạng (ép ngang 65% rồi đặt vào cùng khung)
  const meta = await sharp(logo.overlayReadyPngPath).metadata();
  const squashW = Math.round((meta.width || 400) * 0.65);
  const squashed = await sharp(logo.overlayReadyPngPath)
    .resize(squashW, meta.height || 160, { fit: "fill" })
    .png()
    .toBuffer();
  const distortPng = path.join(DIRS.temp, "lq_distort.png");
  cleanup.push(distortPng);
  await sharp({
    create: { width: meta.width || 400, height: meta.height || 160, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: squashed, left: 0, top: 0 }])
    .png()
    .toFile(distortPng);
  const distortOut = path.join(DIRS.generatedExports, "lq_distort.mp4");
  cleanup.push(distortOut);
  await overlayPng({ rawPath, pngPath: distortPng, x: pl.x, y: pl.y, w: pl.renderedWidth, h: pl.renderedHeight, outPath: distortOut });
  await expectBlocked("Bóp méo hình dạng", () => verify(distortOut), (m) => /Hình dạng=false|Trung thực=false/.test(m));

  // Âm tính 5: logo biến mất ở đoạn giữa video (1.5s–2.6s)
  const dropOut = path.join(DIRS.generatedExports, "lq_drop.mp4");
  cleanup.push(dropOut);
  await overlayPng({ rawPath, pngPath: logo.overlayReadyPngPath, x: pl.x, y: pl.y, w: pl.renderedWidth, h: pl.renderedHeight, outPath: dropOut, enableExpr: "not(between(t,1.5,2.6))" });
  await expectBlocked("Mất logo giữa video", () => verify(dropOut), (m) => /Trung thực=false/.test(m));
}

function buildTestProject(id: string, status: VideoProject["status"]): VideoProject {
  const now = new Date().toISOString();
  return {
    id,
    title: "Kiểm thử hàng đợi",
    creationMode: "nhanh",
    characterId: "",
    characterExpression: "tu-tin-rang-ro",
    performanceStyle: "gioi-thieu-tu-nhien",
    outfitId: "",
    productId: "",
    templateId: "tpl-do-uong-tra-trai-cay",
    scriptStyle: "ban-hang-truc-tiep",
    userBrief: "",
    script: {
      style: "ban-hang-truc-tiep",
      hook: "",
      intro: "",
      benefits: "",
      differentiator: "",
      cta: "",
      fullNarration: "",
      normalizedTtsText: "",
    },
    voiceSettings: {
      voiceId: "nu-bac-tre-trung",
      speed: 1,
      pitch: 0,
      emotion: "tu-nhien",
      volume: 100,
      pauseStyle: "tu-nhien",
      adDeliveryStyle: "ban-hang",
      ttsProvider: "vieneu",
    },
    voiceAudioUrl: "",
    voiceAudioPath: "",
    backgroundMusicId: "bgm-tre-trung",
    backgroundMusicVolume: 20,
    durationSec: 10,
    platformId: "tiktok-9-16",
    videoProvider: "kling",
    scenes: [
      {
        id: `${id}-sc0`,
        index: 0,
        title: "Cảnh 1",
        durationSec: 5,
        narrationText: "",
        subtitleText: "",
        visualDescriptionVi: "",
        aiVideoPrompt: "",
        cameraAngle: "trung-canh",
        visualEffect: "anh-sang-dien-anh",
        transition: "hoa-mo-muot",
        characterMovement: "",
        status: "hoan-thanh",
        videoClipUrl: "",
        videoClipPath: "",
        trimStartSec: 0,
        trimEndSec: 5,
        retryCount: 0,
        errorMessage: "",
        interactionId: "done-0",
      },
      {
        id: `${id}-sc1`,
        index: 1,
        title: "Cảnh 2",
        durationSec: 5,
        narrationText: "",
        subtitleText: "",
        visualDescriptionVi: "",
        aiVideoPrompt: "",
        cameraAngle: "trung-canh",
        visualEffect: "anh-sang-dien-anh",
        transition: "hoa-mo-muot",
        characterMovement: "",
        status: "dang-tao",
        videoClipUrl: "",
        videoClipPath: "",
        trimStartSec: 0,
        trimEndSec: 5,
        retryCount: 0,
        errorMessage: "",
        interactionId: "",
      },
    ],
    subtitles: [],
    subtitleFontSize: 40,
    logoOverlay: {
      logoId: "",
      enabled: false,
      position: "tren-phai",
      customXPercent: 84,
      customYPercent: 5,
      scalePercent: 16,
      marginPercent: 4,
    },
    bannerOverlay: {
      showContactBanner: false,
      contactText: "",
      showCtaButton: false,
      ctaButtonText: "",
      ctaColorHex: "#f59e0b",
    },
    status,
    progressPercent: 50,
    currentStepMessage: "",
    errorMessage: "",
    retryCount: 0,
    rawCompositedWithoutLogoPath: "",
    finalVideoUrl: "",
    finalVideoPath: "",
    logoIntegrityReport: null,
    createdAt: now,
    updatedAt: now,
  };
}

async function waitFor(cond: () => boolean, timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return cond();
}

async function runQueueTests(projectIds: string[]) {
  console.log("B. Kiểm thử hàng đợi: chống trùng, timeout, phục hồi & tự chạy tiếp có giới hạn...");
  console.log("   (Dùng bộ chạy tác vụ kiểm thử thay cho gọi AI để KHÔNG tiêu tốn hạn mức; không dùng để xác nhận API thật)");

  const prevTimeout = process.env.QUEUE_TASK_TIMEOUT_MS;
  try {
    // B1. Chống chạy trùng + Timeout
    process.env.QUEUE_TASK_TIMEOUT_MS = "1500";
    jobQueueManager.__setSkipProviderCheckForTests(true);
    let runnerCalls = 0;
    jobQueueManager.__setTaskRunnerForTests(
      (_task, signal) =>
        new Promise<void>((resolve) => {
          runnerCalls++;
          if (signal.aborted) return resolve();
          signal.addEventListener("abort", () => resolve(), { once: true });
          setTimeout(resolve, 10_000).unref?.();
        })
    );

    const dupId = "prj-lq-dup-timeout";
    projectIds.push(dupId);
    await upsertProject(buildTestProject(dupId, "loi"));
    await jobQueueManager.enqueueFullProject(dupId);
    await assert.rejects(
      () => jobQueueManager.enqueueFullProject(dupId),
      /đang nằm trong hàng đợi hoặc đang xử lý/,
      "Không được tạo tác vụ trùng cho cùng dự án"
    );
    await assert.rejects(
      () => jobQueueManager.enqueueSingleScene(dupId, `${dupId}-sc1`),
      /đang xử lý một tác vụ khác/
    );
    await assert.rejects(
      () => jobQueueManager.enqueueRecompose(dupId),
      /đang xử lý một tác vụ khác/
    );
    console.log("   -> Chống chạy trùng (full / single-scene / recompose): PASS");

    const freed = await waitFor(() => !jobQueueManager.isProjectQueuedOrActive(dupId), 6000);
    assert.ok(freed, "Sau timeout, dự án phải được giải phóng khỏi hàng đợi");
    const afterTimeout = (await getProjectById(dupId))!;
    assert.equal(afterTimeout.status, "loi");
    assert.match(afterTimeout.errorMessage, /vượt quá thời gian tối đa/);
    assert.equal(afterTimeout.scenes[0].status, "hoan-thanh", "Cảnh đã hoàn thành phải giữ nguyên sau timeout");
    assert.equal(runnerCalls, 1);
    console.log(`   -> Timeout tác vụ (${process.env.QUEUE_TASK_TIMEOUT_MS}ms) dừng & báo lỗi rõ ràng, giữ cảnh đã xong: PASS`);

    // B2. Chính sách tự chạy tiếp (thuần logic)
    const policy = { enabled: true, maxAutoResume: 1, windowMs: 60 * 60 * 1000 };
    const nowMs = Date.now();
    assert.equal(shouldAutoResumeProject({ autoResumeCount: 0, interruptedAt: new Date(nowMs - 60_000).toISOString() }, policy, nowMs), true);
    assert.equal(shouldAutoResumeProject({ autoResumeCount: 1, interruptedAt: new Date(nowMs - 60_000).toISOString() }, policy, nowMs), false, "Vượt giới hạn số lần tự chạy tiếp");
    assert.equal(shouldAutoResumeProject({ autoResumeCount: 0, interruptedAt: new Date(nowMs - 3 * 60 * 60 * 1000).toISOString() }, policy, nowMs), false, "Gián đoạn quá lâu không tự chạy");
    assert.equal(shouldAutoResumeProject({ autoResumeCount: 0, interruptedAt: undefined }, policy, nowMs), false);
    assert.equal(shouldAutoResumeProject({ autoResumeCount: 0, interruptedAt: new Date(nowMs).toISOString() }, { ...policy, enabled: false }, nowMs), false, "Tắt bằng QUEUE_AUTO_RESUME_ON_RESTART=false");
    const envPolicy = getAutoResumePolicy();
    assert.ok(envPolicy.maxAutoResume >= 0 && envPolicy.windowMs > 0);
    console.log("   -> Chính sách tự chạy tiếp (giới hạn số lần, cửa sổ thời gian, công tắc tắt): PASS");

    // B3. Phục hồi sau restart + tự chạy tiếp thực tế qua hàng đợi (bộ chạy kiểm thử hoàn tất ngay)
    process.env.QUEUE_TASK_TIMEOUT_MS = "60000";
    let resumedRuns = 0;
    jobQueueManager.__setTaskRunnerForTests(async () => {
      resumedRuns++;
    });
    const resId = "prj-lq-resume";
    projectIds.push(resId);
    await upsertProject(buildTestProject(resId, "dang-tao-canh-video"));
    await jobQueueManager.recoverStalledProjectsOnStartup();
    const recovered = (await getProjectById(resId))!;
    assert.equal(recovered.status, "loi");
    assert.ok(recovered.interruptedAt, "Phải ghi nhận thời điểm gián đoạn");
    assert.equal(recovered.scenes[0].status, "hoan-thanh", "Cảnh đã xong giữ nguyên");
    assert.equal(recovered.scenes[1].status, "cho-xu-ly", "Cảnh đang tạo dở trở về chờ xử lý");

    const r1 = await jobQueueManager.autoResumeRecoveredProjects(policy);
    assert.ok(r1.resumed.includes(resId), "Dự án vừa gián đoạn phải được tự chạy tiếp");
    await waitFor(() => !jobQueueManager.isProjectQueuedOrActive(resId), 3000);
    assert.equal(resumedRuns, 1);
    const afterResume = (await getProjectById(resId))!;
    assert.equal(afterResume.autoResumeCount, 1);
    assert.equal(afterResume.scenes[0].status, "hoan-thanh", "Tự chạy tiếp không được reset cảnh đã hoàn thành");

    // Gián đoạn lần 2 -> vượt giới hạn, không tự chạy
    afterResume.status = "dang-tao-canh-video";
    afterResume.scenes[1].status = "dang-tao";
    await upsertProject(afterResume);
    await jobQueueManager.recoverStalledProjectsOnStartup();
    const r2 = await jobQueueManager.autoResumeRecoveredProjects(policy);
    assert.ok(r2.skipped.includes(resId) && !r2.resumed.includes(resId), "Lần 2 phải bị bỏ qua do vượt giới hạn");
    assert.equal(resumedRuns, 1);
    console.log("   -> Phục hồi sau restart, tự chạy tiếp 1 lần, giữ cảnh đã xong, dừng khi vượt giới hạn: PASS");
  } finally {
    jobQueueManager.__setTaskRunnerForTests(null);
    jobQueueManager.__setSkipProviderCheckForTests(false);
    if (prevTimeout === undefined) delete process.env.QUEUE_TASK_TIMEOUT_MS;
    else process.env.QUEUE_TASK_TIMEOUT_MS = prevTimeout;
  }
}

async function main() {
  assert.ok(ffmpegPath, "ffmpeg-static phải khả dụng");
  const cleanup: string[] = [];
  const logoIds: string[] = [];
  const projectIds: string[] = [];
  try {
    await runLogoTests(cleanup, logoIds);
    await runQueueTests(projectIds);
    console.log("\n✅ KIỂM THỬ LOGO NHIỀU KHUNG HÌNH & HÀNG ĐỢI ĐỀU ĐẠT.");
  } finally {
    for (const id of projectIds) {
      try {
        await deleteProject(id);
      } catch {
        // ignore
      }
    }
    for (const id of logoIds) {
      try {
        await deleteLogo(id);
      } catch {
        // ignore
      }
    }
    for (const f of cleanup) {
      try {
        if (f && fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  }
}

main().catch((err) => {
  console.error("❌ KIỂM THỬ LOGO/HÀNG ĐỢI THẤT BẠI:", err);
  process.exit(1);
});
