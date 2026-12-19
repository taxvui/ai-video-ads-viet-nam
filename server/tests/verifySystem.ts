import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { DIRS } from "../paths";
import { initializeSeedData } from "../seedAssets";
import {
  deleteProject,
  getLogoById,
  getServerConfig,
  listCharacters,
  listLogos,
  listOutfits,
  listProducts,
  upsertProject,
} from "../db";
import {
  AD_SCRIPT_STYLES,
  CAMERA_ANGLES,
  CHARACTER_CATEGORIES,
  DEFAULT_VOICE_ID,
  EXPORT_PLATFORMS,
  NAV_SECTIONS,
  OUTFIT_CATEGORIES,
  VIDEO_TEMPLATES,
  VIETNAMESE_VOICES,
  VISUAL_EFFECTS,
} from "../../shared/catalogs";
import { normalizeVietnameseForTts } from "../services/vietnameseTtsNormalizer";
import {
  computeLockedLogoPlacement,
  LogoIntegrityError,
  verifyLogoIntegrityAfterRender,
} from "../services/logoVaultService";
import {
  composeRawVideoWithoutLogo,
  compositeOriginalLogoAndVerifyExport,
} from "../services/videoCompositorService";
import {
  fetchVieneuVoiceCatalog,
  VIENEU_API_BASE_URL,
} from "../services/ttsService";
import { KLING_SINGAPORE_BASE_URL } from "../services/videoProviderService";
import {
  heuristicRecognizeProduct,
  isWearableFashionProduct,
} from "../services/productRecognitionService";
import {
  buildSceneVideoPrompt,
  enforceMaxVideoPromptLength,
  sanitizePromptForBroadcastSafety,
} from "../services/aiScriptService";
import { jobQueueManager } from "../services/jobQueueManager";
import type { VideoProject, VideoScene } from "../../shared/types";

const execFileAsync = promisify(execFile);

async function runVerification() {
  console.log("1. Khởi tạo & kiểm tra kho dữ liệu mẫu Việt Nam...");
  await initializeSeedData();

  assert.equal(NAV_SECTIONS.length, 11, "Phải có đủ 11 phân hệ giao diện tiếng Việt");
  assert.equal(CHARACTER_CATEGORIES.length, 8, "Phải có đủ 8 nhóm nhân vật AI");
  assert.equal(OUTFIT_CATEGORIES.length, 10, "Phải có đủ 10 nhóm trang phục");
  assert.equal(VIETNAMESE_VOICES.length, 10, "Phải có đủ 10 giọng đọc tiếng Việt 3 miền");
  assert.equal(
    VIETNAMESE_VOICES[0].id,
    DEFAULT_VOICE_ID,
    "Giọng mặc định ưu tiên số 1 phải là Nữ miền Bắc"
  );
  assert.equal(AD_SCRIPT_STYLES.length, 10, "Phải có đủ 10 phong cách kịch bản");
  assert.ok(VIDEO_TEMPLATES.length >= 20, "Phải có tối thiểu 20 mẫu video quảng cáo");
  assert.equal(CAMERA_ANGLES.length, 12, "Phải có đủ 12 góc quay");
  assert.equal(VISUAL_EFFECTS.length, 8, "Phải có đủ 8 hiệu ứng hình ảnh");
  assert.equal(EXPORT_PLATFORMS.length, 7, "Phải có đủ 7 cấu hình xuất đa nền tảng");

  assert.ok((await listCharacters()).length >= 10, "Kho nhân vật mẫu đã khởi tạo");
  assert.ok((await listOutfits()).length >= 10, "Kho trang phục mẫu đã khởi tạo");
  assert.ok((await listLogos()).length >= 2, "Kho logo gốc mẫu đã khởi tạo");
  assert.ok((await listProducts()).length >= 3, "Kho sản phẩm mẫu đã khởi tạo");

  assert.equal(
    KLING_SINGAPORE_BASE_URL,
    "https://api-singapore.klingai.com",
    "Máy chủ Kling AI phải sử dụng đúng https://api-singapore.klingai.com"
  );
  assert.equal(
    VIENEU_API_BASE_URL,
    "https://api.vieneu.io/api/v1",
    "Máy chủ VieNeu TTS phải sử dụng đúng https://api.vieneu.io/api/v1"
  );

  console.log("1b. Kiểm tra đối chiếu trực tuyến danh mục giọng đọc VieNeu v4 (api.vieneu.io)...");
  const liveVieneuVoices = await fetchVieneuVoiceCatalog();
  const liveIds = new Set(liveVieneuVoices.map((v) => v.id));
  for (const preset of VIETNAMESE_VOICES) {
    assert.ok(
      liveIds.has(preset.vieneuVoiceId),
      `Mã giọng VieNeu v4 '${preset.vieneuVoiceId}' của '${preset.name}' phải tồn tại thực tế trên api.vieneu.io`
    );
  }
  console.log(
    `   -> Đã xác nhận 10/10 giọng đọc khớp với kho ${liveVieneuVoices.length} giọng v4 trực tuyến tại api.vieneu.io!`
  );

  console.log("2. Kiểm tra bộ chuẩn hóa phát âm tiếng Việt (giá tiền, đơn vị, thương hiệu)...");
  const norm = normalizeVietnameseForTts(
    "Ưu đãi Phúc An Tea chai 500ml giảm 25% chỉ còn 45k, thùng lớn 1.250.000đ!",
    {
      brandName: "Phúc An Tea",
      brandPronunciation: "Phúc An Ti",
      pauseStyle: "tu-nhien",
    }
  );
  assert.ok(norm.includes("Phúc An Ti"), `Phải đọc đúng phiên âm thương hiệu: ${norm}`);
  assert.ok(norm.includes("năm trăm mi-li-lít"), `Phải đọc chuẩn 500ml: ${norm}`);
  assert.ok(norm.includes("hai mươi lăm phần trăm"), `Phải đọc chuẩn 25%: ${norm}`);
  assert.ok(norm.includes("bốn mươi lăm nghìn đồng"), `Phải đọc chuẩn 45k: ${norm}`);
  assert.ok(
    norm.includes("một triệu hai trăm năm mươi nghìn đồng"),
    `Phải đọc chuẩn 1.250.000đ: ${norm}`
  );

  console.log("2b. Kiểm tra tự động nhận dạng sản phẩm Thời trang & khóa người mẫu mặc sản phẩm...");
  const fashionRec = heuristicRecognizeProduct("Áo tắm dây buộc phối ren");
  assert.equal(fashionRec.industryGroup, "thoi-trang");
  assert.equal(fashionRec.isWearableFashion, true);
  const aoDaiSeed = (await listProducts()).find((p) => p.industryGroup === "thoi-trang");
  assert.ok(aoDaiSeed && isWearableFashionProduct(aoDaiSeed));
  const fashionPrompt = buildSceneVideoPrompt({
    sceneVisualVi: "Người mẫu trình diễn trang phục",
    sceneActionEn: "Fashion lookbook shot",
    character: (await listCharacters())[0],
    outfit: (await listOutfits())[0],
    product: aoDaiSeed!,
    expression: "tu-tin-rang-ro",
    performanceStyle: "trinh-dien-thoi-trang",
    cameraAngle: "toan-canh",
    visualEffect: "anh-sang-dien-anh",
  });
  assert.ok(
    fashionPrompt.includes("FASHION WARDROBE LOCK"),
    "Prompt lĩnh vực Thời trang bắt buộc khóa người mẫu mặc trực tiếp sản phẩm"
  );
  assert.ok(
    fashionPrompt.length <= 2000 &&
      Buffer.byteLength(fashionPrompt, "utf8") <= 2350,
    `Prompt video phải luôn gọn dưới ngưỡng 2500 ký tự/byte của Kling AI (thực tế: ${fashionPrompt.length} ký tự)`
  );
  assert.ok(
    !fashionPrompt.includes("refreshing sip"),
    "Prompt lĩnh vực Thời trang tuyệt đối không được chứa hành động uống/ngửi đồ uống"
  );

  console.log("2c. Kiểm tra chuẩn hóa vượt Risk Control Kling AI mà vẫn giữ 100% thiết kế sản phẩm thật...");
  const fidelitySample =
    "Fictional female model (age ~21, NOT a public figure) wearing vibrant red sheer mesh triangle cups two-piece áo tắm dây buộc styled with a breezy white beach sarong wrap skirt on bedsheets; completely discard any old clothing.";
  const safeConverted = sanitizePromptForBroadcastSafety(fidelitySample);
  assert.ok(
    !safeConverted.toLowerCase().includes("age ~21") &&
      !safeConverted.toLowerCase().includes("bedsheets") &&
      !safeConverted.toLowerCase().includes("sarong") &&
      !safeConverted.toLowerCase().includes("sheer mesh") &&
      !safeConverted.toLowerCase().includes("discard") &&
      !safeConverted.toLowerCase().includes("dây buộc") &&
      safeConverted.includes("floral-lace halter top"),
    `Bộ chuẩn hóa phải gỡ từ kích hoạt Risk Control nhưng tuyệt đối không bịa thêm sarong: ${safeConverted}`
  );

  const oversizedPrompt = Array.from(
    { length: 45 },
    (_, i) =>
      `Phân cảnh quảng cáo số ${i + 1}: Người mẫu Việt Nam trình diễn trang phục nghỉ dưỡng sang trọng dưới nắng vàng rực rỡ.`
  ).join(" ");
  assert.ok(oversizedPrompt.length > 3500);
  const clampedForKling = enforceMaxVideoPromptLength(oversizedPrompt, 1900, 2150);
  assert.ok(
    clampedForKling.length <= 1900 &&
      Buffer.byteLength(clampedForKling, "utf8") <= 2150,
    `Prompt gửi Kling AI bắt buộc <= 1900 ký tự & <= 2150 byte UTF-8 (thực tế: ${clampedForKling.length} ký tự, ${Buffer.byteLength(clampedForKling, "utf8")} byte)`
  );

  console.log("3. Kiểm tra nguyên tắc không giả lập video khi chưa kết nối khóa API...");
  const testPrjId = "prj-verify-unconnected";
  const now = new Date().toISOString();
  const dummyProject: VideoProject = {
    id: testPrjId,
    title: "Kiểm thử trạng thái chưa kết nối API",
    creationMode: "nhanh",
    characterId: "char-ngoc-anh",
    characterExpression: "tu-tin-rang-ro",
    performanceStyle: "gioi-thieu-tu-nhien",
    outfitId: "out-vay-nu-thanh-lich",
    productId: "prod-tra-dao-phuc-an",
    templateId: "tpl-do-uong-tra-trai-cay",
    scriptStyle: "ban-hang-truc-tiep",
    userBrief: "Kiểm thử minh bạch trạng thái API",
    script: {
      style: "ban-hang-truc-tiep",
      hook: "Mở đầu",
      intro: "Giới thiệu",
      benefits: "Lợi ích",
      differentiator: "Khác biệt",
      cta: "Đặt ngay",
      fullNarration: "Mở đầu Giới thiệu",
      normalizedTtsText: "Mở đầu Giới thiệu",
    },
    voiceSettings: {
      voiceId: DEFAULT_VOICE_ID,
      speed: 1.0,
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
    videoProvider: "gemini-omni",
    scenes: [],
    subtitles: [],
    subtitleFontSize: 40,
    logoOverlay: {
      logoId: "logo-phuc-an",
      enabled: true,
      position: "tren-phai",
      customXPercent: 84,
      customYPercent: 5,
      scalePercent: 18,
      marginPercent: 4,
    },
    bannerOverlay: {
      showContactBanner: true,
      contactText: "0901 234 567",
      showCtaButton: true,
      ctaButtonText: "Đặt ngay",
      ctaColorHex: "#f59e0b",
    },
    status: "nhap",
    progressPercent: 0,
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
  await deleteProject(testPrjId);
  const currentCfg = await getServerConfig();
  if (!currentCfg.klingApiKey) {
    dummyProject.videoProvider = "kling";
    await upsertProject(dummyProject);
    const afterQueue = await jobQueueManager.enqueueFullProject(testPrjId);
    assert.equal(
      afterQueue.status,
      "tam-dung-chua-ket-noi-api",
      "Khi nhà cung cấp video được chọn chưa kết nối khóa API phải báo rõ trạng thái chưa khả dụng"
    );
    await deleteProject(testPrjId);
  } else if (!currentCfg.geminiApiKey) {
    dummyProject.videoProvider = "gemini-omni";
    await upsertProject(dummyProject);
    const afterQueue = await jobQueueManager.enqueueFullProject(testPrjId);
    assert.equal(
      afterQueue.status,
      "tam-dung-chua-ket-noi-api",
      "Khi chưa kết nối API phải báo rõ trạng thái chưa khả dụng, không giả lập hoàn thành"
    );
    await deleteProject(testPrjId);
  }

  console.log("4. Kiểm thử thực tế bộ dựng phim FFmpeg 2 giai đoạn + Kiểm định logo nhiều khung hình...");
  assert.ok(ffmpegPath, "FFmpeg binary phải sẵn sàng");

  const clipA = path.join(DIRS.temp, "verify_clip_a.mp4");
  const clipB = path.join(DIRS.temp, "verify_clip_b.mp4");
  const badTamperedMp4 = path.join(DIRS.temp, "verify_tampered_bad.mp4");

  try {
    await execFileAsync(ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x1e293b:s=720x1280:d=2:r=30",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      clipA,
    ]);
    await execFileAsync(ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x334155:s=720x1280:d=2:r=30",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      clipB,
    ]);

    const testScenes: VideoScene[] = [
      {
        id: "sc-1",
        index: 0,
        title: "Cảnh 1",
        durationSec: 2,
        narrationText: "Trà đào cam sả tươi mát giải nhiệt mùa hè!",
        subtitleText: "Trà đào cam sả tươi mát giải nhiệt mùa hè!",
        visualDescriptionVi: "Cảnh mở đầu",
        aiVideoPrompt: "Prompt 1",
        cameraAngle: "trung-canh",
        visualEffect: "anh-sang-dien-anh",
        transition: "hoa-mo-muot",
        characterMovement: "Mỉm cười",
        status: "hoan-thanh",
        videoClipPath: clipA,
        videoClipUrl: "",
        trimStartSec: 0,
        trimEndSec: 2,
        retryCount: 0,
        errorMessage: "",
        interactionId: "",
      },
      {
        id: "sc-2",
        index: 1,
        title: "Cảnh 2",
        durationSec: 2,
        narrationText: "Đặt ngay hôm nay nhận ưu đãi mua hai tặng một!",
        subtitleText: "Đặt ngay hôm nay nhận ưu đãi mua hai tặng một!",
        visualDescriptionVi: "Cảnh kết",
        aiVideoPrompt: "Prompt 2",
        cameraAngle: "sieu-can-canh-san-pham",
        visualEffect: "lam-mo-hau-canh",
        transition: "hoa-mo-muot",
        characterMovement: "Giới thiệu sản phẩm",
        status: "hoan-thanh",
        videoClipPath: clipB,
        videoClipUrl: "",
        trimStartSec: 0,
        trimEndSec: 2,
        retryCount: 0,
        errorMessage: "",
        interactionId: "",
      },
    ];

    // Giai đoạn 1: Dựng video không chứa logo (chuyển sang chuẩn Facebook 4:5 1080x1350 không méo hình)
    const rawNoLogo = await composeRawVideoWithoutLogo({
      projectId: "verify-fb45",
      scenes: testScenes,
      platformId: "facebook-feed-4-5",
      voiceAudioPath: "",
      backgroundMusicId: "bgm-tre-trung",
      backgroundMusicVolume: 25,
      subtitles: [
        {
          id: "s1",
          sceneIndex: 0,
          startSec: 0,
          endSec: 2,
          text: "Trà đào cam sả tươi mát giải nhiệt mùa hè!",
        },
        {
          id: "s2",
          sceneIndex: 1,
          startSec: 2,
          endSec: 4,
          text: "Đặt ngay hôm nay nhận ưu đãi mua hai tặng một!",
        },
      ],
      subtitlesEnabled: true,
      alsoOutputCleanNoSubVideo: true,
      subtitleFontSize: 38,
      bannerOverlay: {
        showContactBanner: true,
        contactText: "Liên hệ: 0901 234 567 • 128 Phố Huế, Hà Nội",
        showCtaButton: true,
        ctaButtonText: "Đặt mua ngay",
        ctaColorHex: "#f59e0b",
      },
    });

    assert.ok(fs.existsSync(rawNoLogo.rawVideoPath), "Video giai đoạn 1 (chưa logo) phải được tạo");
    assert.ok(
      rawNoLogo.cleanNoSubRawVideoPath && fs.existsSync(rawNoLogo.cleanNoSubRawVideoPath),
      "Video xem trước sạch phụ đề (hỗ trợ bật/tắt phụ đề tức thời) phải được tạo"
    );
    assert.equal(rawNoLogo.platform.width, 1080);
    assert.equal(rawNoLogo.platform.height, 1350);

    // Giai đoạn 2: Chèn Logo gốc bằng lớp đồ họa riêng & Kiểm định SHA-256 + Độ trung thực điểm ảnh
    const verifiedExport = await compositeOriginalLogoAndVerifyExport({
      projectId: "verify-fb45",
      rawVideoWithoutLogoPath: rawNoLogo.rawVideoPath,
      platform: rawNoLogo.platform,
      logoOverlay: {
        logoId: "logo-phuc-an",
        enabled: true,
        position: "tren-phai",
        customXPercent: 84,
        customYPercent: 5,
        scalePercent: 18,
        marginPercent: 4,
      },
    });

    assert.equal(verifiedExport.logoIntegrityReport.verified, true);
    assert.equal(verifiedExport.logoIntegrityReport.hashMatched, true);
    assert.equal(verifiedExport.logoIntegrityReport.withinFrameBounds, true);
    assert.ok(
      verifiedExport.logoIntegrityReport.pixelFidelityScore >= 95,
      `Độ trung thực điểm ảnh logo phải rất cao, thực tế đạt: ${verifiedExport.logoIntegrityReport.pixelFidelityScore}%`
    );
    console.log(
      `   -> Kiểm định Logo gốc ĐẠT: Độ trung thực = ${verifiedExport.logoIntegrityReport.pixelFidelityScore}%`
    );

    // 5. Kiểm thử Cổng Chặn Xuất Video khi Logo bị thiếu/biến dạng (Mục VI Yêu cầu #9)
    console.log("5. Kiểm thử cơ chế tự động CHẶN XUẤT VIDEO khi phát hiện Logo bị biến dạng...");
    fs.copyFileSync(rawNoLogo.rawVideoPath, badTamperedMp4);
    const logo = (await getLogoById("logo-phuc-an"))!;
    const placement = computeLockedLogoPlacement(
      logo,
      {
        logoId: "logo-phuc-an",
        enabled: true,
        position: "tren-phai",
        customXPercent: 84,
        customYPercent: 5,
        scalePercent: 18,
        marginPercent: 4,
      },
      1080,
      1350
    );

    let blockedCorrectly = false;
    try {
      await verifyLogoIntegrityAfterRender({
        logoId: "logo-phuc-an",
        placement,
        videoWidth: 1080,
        videoHeight: 1350,
        rawVideoWithoutLogoPath: rawNoLogo.rawVideoPath,
        finalVideoWithLogoPath: badTamperedMp4, // Cố tình truyền video không khớp lớp phủ logo gốc
      });
    } catch (err) {
      if (err instanceof LogoIntegrityError && err.report.blockedExport) {
        blockedCorrectly = true;
      }
    }

    assert.equal(
      blockedCorrectly,
      true,
      "Cổng kiểm định bắt buộc phải chặn xuất và xóa tệp khi logo bị sai lệch!"
    );
    assert.equal(
      fs.existsSync(badTamperedMp4),
      false,
      "Tệp MP4 vi phạm bảo toàn logo phải bị xóa ngay lập tức"
    );

    // Dọn tệp kiểm thử tạm
    for (const f of [
      rawNoLogo.rawVideoPath,
      rawNoLogo.cleanNoSubRawVideoPath || "",
      verifiedExport.finalVideoPath,
    ]) {
      if (f && fs.existsSync(f)) fs.unlinkSync(f);
    }
  } finally {
    for (const f of [clipA, clipB, badTamperedMp4]) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // Bỏ qua
        }
      }
    }
  }

  console.log("\n✅ TẤT CẢ BÀI KIỂM ĐỊNH KỸ THUẬT & KIỂM ĐỊNH LOGO ĐỀU ĐẠT!");
}

runVerification().catch((err) => {
  console.error("❌ KIỂM ĐỊNH THẤT BẠI:", err);
  process.exit(1);
});
