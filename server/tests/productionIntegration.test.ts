import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import sharp from "sharp";
import { GoogleGenAI } from "@google/genai";
import { DIRS, ROOT_DIR } from "../paths";
import {
  deleteLogo,
  deleteProject,
  getProjectById,
  getServerConfig,
  listProducts,
  listProjects,
  upsertProject,
} from "../db";
import {
  computeSha256,
  registerOriginalLogo,
} from "../services/logoVaultService";
import {
  composeRawVideoWithoutLogo,
  compositeOriginalLogoAndVerifyExport,
} from "../services/videoCompositorService";
import { jobQueueManager } from "../services/jobQueueManager";
import { verifyVieneuApiKey } from "../services/ttsService";
import { verifyKlingSingaporeApiKey } from "../services/videoProviderService";
import { resolveEnglishSceneAction } from "../services/aiScriptService";
import { initAdminAuth } from "../middleware/security";
import { createAppServer } from "../index";
import type {
  ExportPlatformPresetId,
  VideoProject,
  VideoScene,
} from "../../shared/types";

const execFileAsync = promisify(execFile);

async function probeMp4(filePath: string) {
  const probeBin = ffprobeStatic?.path;
  assert.ok(probeBin, "ffprobe-static phải khả dụng");
  const { stdout } = await execFileAsync(probeBin, [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  return JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
    }>;
  };
}

async function runProductionIntegrationTests() {
  const cleanupFiles: string[] = [];
  const cleanupProjectIds: string[] = [];
  const cleanupLogoIds: string[] = [];

  try {
    // ------------------------------------------------------------------
    // 1. KIỂM TRA package.json & KHỞI ĐỘNG PRODUCTION THỰC TẾ (startProd.mjs)
    // ------------------------------------------------------------------
    console.log("1. Kiểm tra package.json (không phụ thuộc cross-env thiếu, tsx trong dependencies)...");
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8")
    ) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    assert.ok(
      !String(pkg.scripts?.start || "").includes("cross-env"),
      "npm start không được phụ thuộc cross-env chưa khai báo"
    );
    assert.ok(
      Boolean(pkg.dependencies?.tsx),
      "tsx phải nằm trong dependencies để chạy production sau npm ci --omit=dev"
    );

    console.log("1b. Smoke test khởi động thực tế npm start (startProd.mjs) ở NODE_ENV=production...");
    const prodPort = 3997;
    const prodProc = spawn(
      process.execPath,
      [path.join(ROOT_DIR, "server", "scripts", "startProd.mjs")],
      {
        env: {
          ...process.env,
          PORT: String(prodPort),
          NODE_ENV: "production",
          ADMIN_PASSWORD: "ProdSmokeStrongPassword!2026",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    try {
      let ready = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const r = await fetch(`http://127.0.0.1:${prodPort}/api/health`);
          if (r.ok) {
            const j = (await r.json()) as {
              status: string;
              nodeEnv: string;
              authRequired: boolean;
              db: { ok: boolean };
            };
            assert.equal(j.status, "ok");
            assert.equal(j.nodeEnv, "production");
            assert.equal(j.authRequired, true);
            assert.equal(j.db.ok, true);
            ready = true;
            break;
          }
        } catch {
          // retry until ready
        }
      }
      assert.ok(ready, "Máy chủ Production phải khởi động & trả /api/health 200");

      const spaResp = await fetch(`http://127.0.0.1:${prodPort}/`);
      assert.equal(spaResp.status, 200, "Phải phục vụ được dist/client/index.html");
      const spaHtml = await spaResp.text();
      assert.ok(spaHtml.includes("AI VIDEO ADS"), "SPA HTML phải chứa tiêu đề ứng dụng");

      const dbBlocked = await fetch(
        `http://127.0.0.1:${prodPort}/storage/db/ai_video_ads_vn.sqlite`
      );
      assert.equal(dbBlocked.status, 403, "Production không được công khai SQLite DB");
    } finally {
      if (!prodProc.killed) {
        prodProc.kill("SIGTERM");
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            if (!prodProc.killed) prodProc.kill("SIGKILL");
            resolve();
          }, 5000);
          prodProc.once("exit", () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
    }
    console.log("   -> Khởi động Production thực tế, SPA, chặn SQLite & tắt an toàn: PASS");

    // ------------------------------------------------------------------
    // 2. KIỂM TOÁN BẢO MẬT CHUYÊN SÂU (DB Auto-Cipher, Auth Bypass, CSRF, Fail-Closed)
    // ------------------------------------------------------------------
    console.log("2. Kiểm tra tự động giải mã khóa API trực tiếp từ server/db.ts (không cần gọi createAppServer trước)...");
    const standaloneCfg = await getServerConfig();
    const hasLiveKeys = Boolean(
      standaloneCfg.geminiApiKey && standaloneCfg.vieneuApiKey && standaloneCfg.klingApiKey
    );
    if (!hasLiveKeys && process.env.REQUIRE_LIVE_API === "1") {
      throw new Error("REQUIRE_LIVE_API=1 nhưng chưa cấu hình đủ khóa Gemini, VieNeu, Kling.");
    }
    if (hasLiveKeys) {
    assert.ok(
      standaloneCfg.geminiApiKey && !standaloneCfg.geminiApiKey.startsWith("enc:v1:"),
      "getServerConfig() phải tự động giải mã geminiApiKey"
    );
    assert.ok(
      standaloneCfg.vieneuApiKey && !standaloneCfg.vieneuApiKey.startsWith("enc:v1:"),
      "getServerConfig() phải tự động giải mã vieneuApiKey"
    );
    assert.ok(
      standaloneCfg.klingApiKey && !standaloneCfg.klingApiKey.startsWith("enc:v1:"),
      "getServerConfig() phải tự động giải mã klingApiKey"
    );
    console.log("   -> Standalone DB cipher auto-decrypt: PASS");
    } else {
      console.log("   -> SKIPPED (môi trường không có khóa API thật, ví dụ CI) — KHÔNG tính là PASS");
    }

    console.log("2b. Kiểm tra bypass xác thực, CSRF, và fail-closed từ xa...");
    const prevEnv = process.env.NODE_ENV;
    const prevPw = process.env.ADMIN_PASSWORD;
    const prevTrust = process.env.TRUST_PROXY;

    // Subcase A: Production WITH ADMIN_PASSWORD
    process.env.NODE_ENV = "production";
    process.env.ADMIN_PASSWORD = "BypassTestPassword!2026";
    delete process.env.TRUST_PROXY;
    initAdminAuth();
    const appA = await createAppServer();
    const srvA = http.createServer(appA);
    await new Promise<void>((resolve) => srvA.listen(0, "127.0.0.1", resolve));
    const urlA = `http://127.0.0.1:${(srvA.address() as AddressInfo).port}`;

    try {
      const bypassPaths = [
        "/api/settings",
        "/API/settings",
        "//api/settings",
        "/api/settings/",
        "/api/health/../settings",
        "/api/bootstrap",
        "/api/projects",
      ];
      for (const p of bypassPaths) {
        const r = await fetch(`${urlA}${p}`);
        assert.notEqual(r.status, 200, `Không được bypass auth qua đường dẫn: ${p}`);
      }

      const forgedCookie = await fetch(`${urlA}/api/settings`, {
        headers: { Cookie: "ai_ads_session=forged_invalid_token_123456" },
      });
      assert.equal(forgedCookie.status, 401);

      const forgedBearer = await fetch(`${urlA}/api/settings`, {
        headers: { Authorization: "Bearer forged_token" },
      });
      assert.equal(forgedBearer.status, 401);

      // Login & test CSRF cross-origin rejection
      const loginResp = await fetch(`${urlA}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "BypassTestPassword!2026" }),
      });
      assert.equal(loginResp.status, 200);
      const cookie = (loginResp.headers.get("set-cookie") || "").split(";")[0];

      const csrfEvil = await fetch(`${urlA}/api/settings`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ businessName: "Hacked" }),
      });
      assert.equal(csrfEvil.status, 403, "CSRF Origin khác miền phải bị chặn 403");

      const csrfNull = await fetch(`${urlA}/api/settings`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: "null",
        },
        body: JSON.stringify({ businessName: "Hacked" }),
      });
      assert.equal(csrfNull.status, 403, "CSRF Origin: null phải bị chặn 403");

      // Double-check secret non-leakage on all public/auth JSON responses
      const authBoot = await (
        await fetch(`${urlA}/api/bootstrap`, { headers: { Cookie: cookie } })
      ).text();
      const authHealth = await (await fetch(`${urlA}/api/health`)).text();
      for (const secret of [
        standaloneCfg.geminiApiKey,
        standaloneCfg.vieneuApiKey,
        standaloneCfg.klingApiKey,
      ]) {
        if (secret.length > 8) {
          assert.ok(!authBoot.includes(secret), "/api/bootstrap không được lộ secret");
          assert.ok(!authHealth.includes(secret), "/api/health không được lộ secret");
        }
      }
    } finally {
      await new Promise<void>((resolve) => srvA.close(() => resolve()));
    }

    // Subcase B: Production WITHOUT ADMIN_PASSWORD + non-loopback X-Forwarded-For -> FAIL-CLOSED 403
    process.env.NODE_ENV = "production";
    delete process.env.ADMIN_PASSWORD;
    process.env.TRUST_PROXY = "1";
    initAdminAuth();
    const appB = await createAppServer();
    const srvB = http.createServer(appB);
    await new Promise<void>((resolve) => srvB.listen(0, "127.0.0.1", resolve));
    const urlB = `http://127.0.0.1:${(srvB.address() as AddressInfo).port}`;
    try {
      const remoteAttempt = await fetch(`${urlB}/api/settings`, {
        headers: { "X-Forwarded-For": "203.0.113.10" },
      });
      assert.equal(
        remoteAttempt.status,
        403,
        "Production thiếu ADMIN_PASSWORD phải chặn truy cập từ xa (fail-closed 403)"
      );
    } finally {
      await new Promise<void>((resolve) => srvB.close(() => resolve()));
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevPw === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevPw;
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
      initAdminAuth();
    }
    console.log("   -> Auth bypass, CSRF & fail-closed production: PASS");

    // ------------------------------------------------------------------
    // 3. KIỂM TRA PHỤC HỒI QUEUE & CHỐNG TRÙNG TÁC VỤ
    // ------------------------------------------------------------------
    console.log("3. Kiểm tra phục hồi queue sau restart & giữ nguyên cảnh đã hoàn thành...");
    assert.ok(ffmpegPath, "ffmpeg-static phải khả dụng");
    const dummyClip0 = path.join(DIRS.temp, "int_recovery_sc0.mp4");
    cleanupFiles.push(dummyClip0);
    await execFileAsync(ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x0f172a:s=360x640:d=2:r=24",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      dummyClip0,
    ]);

    const recProjectId = "prj-int-recovery-test";
    cleanupProjectIds.push(recProjectId);
    const nowIso = new Date().toISOString();
    const recProject: VideoProject = {
      id: recProjectId,
      title: "Kiểm thử phục hồi hàng đợi",
      creationMode: "nhanh",
      characterId: "",
      characterExpression: "tu-tin-rang-ro",
      performanceStyle: "gioi-thieu-tu-nhien",
      outfitId: "",
      productId: (await listProducts())[0]?.id || "",
      templateId: "tpl-do-uong-tra-trai-cay",
      scriptStyle: "ban-hang-truc-tiep",
      userBrief: "Test recovery",
      script: {
        style: "ban-hang-truc-tiep",
        hook: "H",
        intro: "I",
        benefits: "B",
        differentiator: "D",
        cta: "C",
        fullNarration: "H I B D C",
        normalizedTtsText: "H I B D C",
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
          id: "rec-sc-0",
          index: 0,
          title: "Cảnh 1",
          durationSec: 5,
          narrationText: "Cảnh 1",
          subtitleText: "Cảnh 1",
          visualDescriptionVi: "Cảnh đã xong",
          aiVideoPrompt: "Scene 1",
          cameraAngle: "trung-canh",
          visualEffect: "anh-sang-dien-anh",
          transition: "hoa-mo-muot",
          characterMovement: "Tự nhiên",
          status: "hoan-thanh",
          videoClipUrl: "/storage/temp/int_recovery_sc0.mp4",
          videoClipPath: dummyClip0,
          trimStartSec: 0,
          trimEndSec: 5,
          retryCount: 0,
          errorMessage: "",
          interactionId: "mock-id-0",
        },
        {
          id: "rec-sc-1",
          index: 1,
          title: "Cảnh 2",
          durationSec: 5,
          narrationText: "Cảnh 2",
          subtitleText: "Cảnh 2",
          visualDescriptionVi: "Cảnh đang chạy dở",
          aiVideoPrompt: "Scene 2",
          cameraAngle: "trung-canh",
          visualEffect: "anh-sang-dien-anh",
          transition: "hoa-mo-muot",
          characterMovement: "Tự nhiên",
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
      status: "dang-tao-canh-video",
      progressPercent: 55,
      currentStepMessage: "Đang xử lý cảnh 2",
      errorMessage: "",
      retryCount: 0,
      rawCompositedWithoutLogoPath: "",
      finalVideoUrl: "",
      finalVideoPath: "",
      logoIntegrityReport: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await upsertProject(recProject);
    const recoveredCount = await jobQueueManager.recoverStalledProjectsOnStartup();
    assert.ok(recoveredCount >= 1, "Phải phục hồi ít nhất 1 dự án treo");
    const afterRec = (await getProjectById(recProjectId))!;
    assert.equal(afterRec.status, "loi", "Dự án treo phải chuyển về loi để sẵn sàng retry");
    assert.equal(
      afterRec.scenes[0].status,
      "hoan-thanh",
      "Cảnh 1 đã hoàn thành phải được giữ nguyên 100%"
    );
    assert.equal(
      afterRec.scenes[0].videoClipPath,
      dummyClip0,
      "Đường dẫn clip của Cảnh 1 phải còn nguyên vẹn"
    );
    assert.equal(
      afterRec.scenes[1].status,
      "cho-xu-ly",
      "Cảnh 2 đang dang-tao phải reset về cho-xu-ly"
    );
    // Test duplicate task check helper
    assert.equal(jobQueueManager.isProjectQueuedOrActive(recProjectId), false);
    console.log("   -> Phục hồi queue & bảo toàn cảnh đã xong: PASS");

    // ------------------------------------------------------------------
    // 4. KIỂM TRA TRỰC TIẾP API AI (VieNeu, Kling, Gemini 4 tiny ping) & PROMPT DỰ ÁN THỰC TẾ
    // ------------------------------------------------------------------
    console.log("4. Kiểm tra kết nối trực tiếp VieNeu, Kling AI Singapore & Gemini 4...");
    if (hasLiveKeys) {
    const vieneuRes = await verifyVieneuApiKey(standaloneCfg.vieneuApiKey);
    assert.equal(vieneuRes.ok, true);
    console.log(`   -> VieNeu API LIVE PASS (${vieneuRes.voiceCount} giọng v4)`);

    const klingRes = await verifyKlingSingaporeApiKey(standaloneCfg.klingApiKey);
    assert.equal(klingRes.ok, true);
    console.log(`   -> Kling AI Singapore API LIVE PASS`);

    const ai = new GoogleGenAI({
      apiKey: standaloneCfg.geminiApiKey,
      httpOptions: { apiVersion: "v1beta", timeout: 30_000 },
    });
    const gemPing = await ai.interactions.create({
      model: "gemini-4-hydrogen",
      input: "Trả lời ngắn gọn đúng 2 từ tiếng Việt: Sẵn sàng",
    });
    assert.ok(Boolean(gemPing.output_text?.trim()), "Gemini 4 phải trả về văn bản");
    console.log(`   -> Gemini 4 API LIVE PASS ("${gemPing.output_text?.trim()}")`);
    } else {
      console.log("   -> SKIPPED live API (không có khóa thật) — KHÔNG tính là PASS");
    }

    const realProjects = (await listProjects()).filter((p) => p.id !== recProjectId);
    let checkedScenes = 0;
    for (const rp of realProjects) {
      for (const sc of rp.scenes) {
        assert.ok(
          sc.aiVideoPrompt.length <= 2400,
          `Prompt của ${rp.id}/${sc.id} không vượt quá 2400 ký tự (${sc.aiVideoPrompt.length})`
        );
        const testEn = resolveEnglishSceneAction(sc.visualDescriptionVi, sc.visualDescriptionVi, {
          productName: rp.title,
          isFashion: false,
          sceneIndex: sc.index,
          totalScenes: rp.scenes.length,
        });
        assert.ok(
          !/[ăâđêôơưĂÂĐÊÔƠƯ]/.test(testEn),
          `resolveEnglishSceneAction không được trả tiếng Việt có dấu: ${testEn}`
        );
        checkedScenes++;
      }
    }
    console.log(`   -> Kiểm tra ngôn ngữ prompt & giới hạn độ dài trên ${checkedScenes} cảnh thực tế: PASS`);

    // ------------------------------------------------------------------
    // 5 & 6. KIỂM THỬ LOGO PNG TRONG SUỐT & VIDEO HOÀN CHỈNH 3 CẢNH (9:16, 16:9, 1:1)
    // ------------------------------------------------------------------
    console.log("5. Tạo Logo PNG nền trong suốt (RGBA) & xác minh SHA-256 gốc...");
    const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160" viewBox="0 0 400 160">
      <rect x="10" y="10" width="380" height="140" rx="28" fill="#f59e0b" fill-opacity="0.96"/>
      <circle cx="80" cy="80" r="42" fill="#0f172a"/>
      <polygon points="68,58 106,80 68,102" fill="#facc15"/>
      <text x="142" y="92" font-family="Arial, sans-serif" font-size="40" font-weight="800" fill="#0f172a">TEST AD</text>
    </svg>`;
    const transparentPngBuf = await sharp(Buffer.from(logoSvg)).png().toBuffer();
    const expectedSha = computeSha256(transparentPngBuf);
    const testLogoId = "logo-int-test-rgba";
    cleanupLogoIds.push(testLogoId);

    const registeredLogo = await registerOriginalLogo({
      fileBuffer: transparentPngBuf,
      originalFilename: "brand_transparent_test.png",
      mimeType: "image/png",
      name: "Logo kiểm thử PNG trong suốt",
      brandName: "Thương hiệu kiểm thử",
      defaultPosition: "tren-phai",
      defaultScalePercent: 18,
      fixedId: testLogoId,
    });
    assert.equal(registeredLogo.sha256Hash, expectedSha, "SHA-256 phải khớp tuyệt đối byte-for-byte");
    assert.equal(registeredLogo.hasAlpha, true, "Logo PNG phải bảo toàn kênh trong suốt alpha");
    cleanupFiles.push(registeredLogo.originalFilePath, registeredLogo.overlayReadyPngPath);
    console.log(`   -> Logo PNG RGBA SHA-256=${expectedSha.slice(0, 16)}... hasAlpha=true: PASS`);

    console.log("6. Dựng video quảng cáo 3 cảnh hoàn chỉnh (âm thanh + phụ đề + chuyển cảnh + banner + logo) ở 9:16, 16:9, 1:1...");
    const sceneSpecs = [
      { idx: 0, color: "0x1e3a8a", freq: 440, text: "Khám phá ưu đãi đặc biệt hôm nay!" },
      { idx: 1, color: "0x065f46", freq: 523.25, text: "Chất lượng sắc nét từng khung hình." },
      { idx: 2, color: "0x7c2d12", freq: 659.25, text: "Liên hệ đặt hàng ngay để nhận quà." },
    ];
    const testScenes: VideoScene[] = [];
    for (const sp of sceneSpecs) {
      const clipPath = path.join(DIRS.temp, `int_full_sc_${sp.idx}.mp4`);
      cleanupFiles.push(clipPath);
      await execFileAsync(ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=${sp.color}:s=720x1280:d=3:r=30`,
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${sp.freq}:duration=3:sample_rate=44100`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        clipPath,
      ]);
      testScenes.push({
        id: `int-sc-${sp.idx}`,
        index: sp.idx,
        title: `Cảnh ${sp.idx + 1}`,
        durationSec: 3,
        narrationText: sp.text,
        subtitleText: sp.text,
        visualDescriptionVi: sp.text,
        aiVideoPrompt: "Commercial integration test scene",
        cameraAngle: "trung-canh",
        visualEffect: "anh-sang-dien-anh",
        transition: "hoa-mo-muot",
        characterMovement: "Chuyển cảnh mượt",
        status: "hoan-thanh",
        videoClipUrl: "",
        videoClipPath: clipPath,
        trimStartSec: 0,
        trimEndSec: 3,
        retryCount: 0,
        errorMessage: "",
        interactionId: "",
      });
    }

    const targets: Array<{ id: ExportPlatformPresetId; w: number; h: number }> = [
      { id: "tiktok-9-16", w: 1080, h: 1920 },
      { id: "youtube-16-9", w: 1920, h: 1080 },
      { id: "facebook-feed-1-1", w: 1080, h: 1080 },
    ];

    for (const tgt of targets) {
      const rawRes = await composeRawVideoWithoutLogo({
        projectId: `int-${tgt.id}`,
        scenes: testScenes,
        platformId: tgt.id,
        voiceAudioPath: "",
        keepNativeSceneAudio: true,
        backgroundMusicId: "bgm-tre-trung",
        backgroundMusicVolume: 20,
        subtitles: [
          { id: "s1", sceneIndex: 0, startSec: 0, endSec: 3, text: sceneSpecs[0].text },
          { id: "s2", sceneIndex: 1, startSec: 3, endSec: 6, text: sceneSpecs[1].text },
          { id: "s3", sceneIndex: 2, startSec: 6, endSec: 9, text: sceneSpecs[2].text },
        ],
        subtitlesEnabled: true,
        alsoOutputCleanNoSubVideo: true,
        subtitleFontSize: 40,
        bannerOverlay: {
          showContactBanner: true,
          contactText: "Hotline: 0901 234 567",
          contactFontSize: 44,
          showCtaButton: true,
          ctaButtonText: "Đặt mua ngay",
          ctaColorHex: "#f59e0b",
        },
      });
      cleanupFiles.push(rawRes.rawVideoPath);
      if (rawRes.cleanNoSubRawVideoPath) cleanupFiles.push(rawRes.cleanNoSubRawVideoPath);

      const finalRes = await compositeOriginalLogoAndVerifyExport({
        projectId: `int-${tgt.id}`,
        rawVideoWithoutLogoPath: rawRes.rawVideoPath,
        platform: rawRes.platform,
        logoOverlay: {
          logoId: testLogoId,
          enabled: true,
          position: "tren-phai",
          customXPercent: 84,
          customYPercent: 5,
          scalePercent: 18,
          marginPercent: 4,
        },
      });
      cleanupFiles.push(finalRes.finalVideoPath);

      assert.equal(finalRes.logoIntegrityReport.verified, true);
      assert.equal(finalRes.logoIntegrityReport.hashMatched, true);
      assert.equal(finalRes.logoIntegrityReport.alphaPreserved, true);
      assert.equal(finalRes.logoIntegrityReport.withinFrameBounds, true);
      assert.ok(finalRes.logoIntegrityReport.aspectRatioDeviationPercent <= 1.2);
      assert.ok(finalRes.logoIntegrityReport.pixelFidelityScore >= 92);
      assert.ok((finalRes.logoIntegrityReport.sampledFrameCount ?? 0) >= 5, "Phải lấy mẫu >= 5 khung");
      assert.ok((finalRes.logoIntegrityReport.minTransparentScore ?? 0) >= 90);
      assert.ok((finalRes.logoIntegrityReport.maxColorShift ?? 255) <= 12);
      assert.ok((finalRes.logoIntegrityReport.minShapeCorrelation ?? 0) >= 0.9);
      assert.ok((finalRes.logoIntegrityReport.maxPositionOffsetPx ?? 99) <= 1);
      assert.ok(
        !/100%/.test(finalRes.logoIntegrityReport.message),
        "Thông điệp kiểm định không được tuyên bố bảo toàn 100% trên video H.264"
      );

      const probed = await probeMp4(finalRes.finalVideoPath);
      const vStream = probed.streams?.find((s) => s.codec_type === "video");
      const aStream = probed.streams?.find((s) => s.codec_type === "audio");
      const dur = parseFloat(probed.format?.duration || "0");
      assert.equal(vStream?.width, tgt.w, `${tgt.id} sai chiều rộng`);
      assert.equal(vStream?.height, tgt.h, `${tgt.id} sai chiều cao`);
      assert.equal(vStream?.codec_name, "h264");
      assert.equal(vStream?.pix_fmt, "yuv420p");
      assert.ok(aStream && aStream.codec_name === "aac", `${tgt.id} phải giữ luồng âm thanh AAC`);
      assert.ok(dur >= 8.2 && dur <= 9.8, `${tgt.id} thời lượng bất thường: ${dur}s`);
      console.log(
        `   -> ${tgt.id} (${tgt.w}x${tgt.h}): dur=${dur.toFixed(2)}s, codec=h264/aac, logoFidelity=${finalRes.logoIntegrityReport.pixelFidelityScore}%, aspectDev=${finalRes.logoIntegrityReport.aspectRatioDeviationPercent}% PASS`
      );
    }

    console.log("\n✅ TẤT CẢ KIỂM THỬ TÍCH HỢP PRODUCTION (STARTUP, SECURITY, QUEUE, LIVE API, LOGO RGBA, VIDEO 9:16/16:9/1:1) ĐỀU PASS!");
  } finally {
    for (const pid of cleanupProjectIds) {
      try {
        await deleteProject(pid);
      } catch {
        // ignore
      }
    }
    for (const lid of cleanupLogoIds) {
      try {
        await deleteLogo(lid);
      } catch {
        // ignore
      }
    }
    for (const f of cleanupFiles) {
      try {
        if (f && fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  }
}

runProductionIntegrationTests().catch((err) => {
  console.error("❌ KIỂM THỬ TÍCH HỢP THẤT BẠI:", err);
  process.exit(1);
});
