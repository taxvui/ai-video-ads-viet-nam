import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { v4 as uuidv4 } from "uuid";
import { DIRS, toStoragePublicUrl } from "../paths";
import { getLogoById } from "../db";
import { EXPORT_PLATFORMS } from "../../shared/catalogs";
import {
  computeLockedLogoPlacement,
  verifyLogoIntegrityAfterRender,
} from "./logoVaultService";
import { getMusicTrackById } from "./musicLibraryService";
import type {
  ExportPlatformPresetId,
  ExportPlatformSpec,
  LogoIntegrityReport,
  LogoOverlayConfig,
  OverlayBannerConfig,
  SubtitleItem,
  VideoScene,
} from "../../shared/types";

const execFileAsync = promisify(execFile);

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function resolvePlatformSpec(id: ExportPlatformPresetId): ExportPlatformSpec {
  return EXPORT_PLATFORMS.find((p) => p.id === id) || EXPORT_PLATFORMS[0];
}

export async function probeMediaDurationSec(filePath: string): Promise<number> {
  const probeBin = ffprobeStatic?.path;
  if (!probeBin || !fs.existsSync(filePath)) return 0;
  try {
    const { stdout } = await execFileAsync(probeBin, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    const val = parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export async function probeHasAudioStream(filePath: string): Promise<boolean> {
  const probeBin = ffprobeStatic?.path;
  if (!probeBin || !fs.existsSync(filePath)) return false;
  try {
    const { stdout } = await execFileAsync(probeBin, [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=index",
      "-of",
      "csv=p=0",
      filePath,
    ]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Trích xuất khung hình neo đồng nhất từ Cảnh 1 để truyền vào Cảnh 2..N,
 * giữ cho gương mặt nhân vật, kiểu tóc, áo lót bên trong tạp dề và ánh sáng quán khớp nhau 100%.
 */
export async function extractSceneContinuityFramePng(
  videoPath: string,
  outPngPath: string
): Promise<boolean> {
  if (!ffmpegPath || !videoPath || !fs.existsSync(videoPath)) return false;
  try {
    await execFileAsync(ffmpegPath, [
      "-y",
      "-ss",
      "0.80",
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-update",
      "1",
      outPngPath,
    ]);
    return fs.existsSync(outPngPath) && fs.statSync(outPngPath).size > 500;
  } catch {
    return false;
  }
}

/**
 * Tự động co nhịp nhẹ nhàng (`atempo`) nếu câu thoại tiếng Việt của một cảnh dài hơn thời lượng cảnh đó,
 * đảm bảo lời đọc của Cảnh 1 kết thúc gọn trong Cảnh 1, không bao giờ tràn sang Cảnh 2.
 */
export async function fitSceneVoiceAudioToDuration(
  rawVoiceWavPath: string,
  targetSceneDurationSec: number
): Promise<string> {
  if (!ffmpegPath || !fs.existsSync(rawVoiceWavPath)) return rawVoiceWavPath;
  const actualDur = await probeMediaDurationSec(rawVoiceWavPath);
  const safeBudget = Math.max(1.2, targetSceneDurationSec - 0.14);
  if (actualDur <= 0 || actualDur <= safeBudget) {
    return rawVoiceWavPath;
  }

  const ratio = Math.min(1.38, Math.max(1.02, actualDur / safeBudget));
  const fittedPath = rawVoiceWavPath.replace(/\.wav$/i, "_fitted.wav");
  await execFileAsync(ffmpegPath, [
    "-y",
    "-i",
    rawVoiceWavPath,
    "-af",
    `atempo=${ratio.toFixed(4)},aresample=44100`,
    "-ar",
    "44100",
    "-ac",
    "2",
    "-c:a",
    "pcm_s16le",
    fittedPath,
  ]);
  return fittedPath;
}

/**
 * Ghép các tệp giọng đọc tiếng Việt của từng phân cảnh theo đúng mốc thời gian bắt đầu của cảnh đó
 * (Cảnh 1 bắt đầu đúng 0.00s, Cảnh 2 bắt đầu đúng 5.00s, Cảnh 3 bắt đầu đúng 10.00s...),
 * khớp tuyệt đối với phụ đề và điểm cắt cảnh!
 */
export async function assemblePerSceneAlignedVoiceTrack(params: {
  projectId: string;
  scenes: VideoScene[];
}): Promise<{ audioPath: string; audioUrl: string }> {
  if (!ffmpegPath) throw new Error("Không tìm thấy FFmpeg trên máy chủ.");

  const totalDur = params.scenes.reduce((acc, s) => {
    const start = Math.max(0, s.trimStartSec || 0);
    const end = s.trimEndSec > start ? s.trimEndSec : s.durationSec;
    return acc + Math.max(1, end - start);
  }, 0);

  const inputArgs: string[] = [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `anullsrc=r=44100:cl=stereo:d=${totalDur.toFixed(2)}`,
  ];
  const filterParts: string[] = [];
  const mixLabels: string[] = ["[0:a]"];

  let cursorSec = 0;
  let nextIdx = 1;

  for (const sc of params.scenes) {
    const start = Math.max(0, sc.trimStartSec || 0);
    const end = sc.trimEndSec > start ? sc.trimEndSec : sc.durationSec;
    const effDur = Math.max(1, end - start);

    if (sc.voiceClipPath && fs.existsSync(sc.voiceClipPath)) {
      inputArgs.push("-i", sc.voiceClipPath);
      const delayMs = Math.max(0, Math.round(cursorSec * 1000));
      const lbl = `sv${nextIdx}`;
      filterParts.push(
        `[${nextIdx}:a]aresample=44100,atrim=0:${effDur.toFixed(
          2
        )},adelay=${delayMs}|${delayMs}[${lbl}]`
      );
      mixLabels.push(`[${lbl}]`);
      nextIdx++;
    }
    cursorSec += effDur;
  }

  const outWavPath = path.join(
    DIRS.generatedVoices,
    `aligned_master_${params.projectId}_${uuidv4().slice(0, 8)}.wav`
  );

  if (mixLabels.length === 1) {
    await execFileAsync(ffmpegPath, [
      ...inputArgs,
      "-t",
      totalDur.toFixed(2),
      "-c:a",
      "pcm_s16le",
      outWavPath,
    ]);
  } else {
    filterParts.push(
      `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0[outa]`
    );
    await execFileAsync(ffmpegPath, [
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[outa]",
      "-t",
      totalDur.toFixed(2),
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      outWavPath,
    ]);
  }

  return {
    audioPath: outWavPath,
    audioUrl: `/storage/generated/voices/${path.basename(outWavPath)}`,
  };
}

function wrapVietnameseText(text: string, maxCharsPerLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + " " + w).length <= maxCharsPerLine) {
      current += " " + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

interface BannerLayoutMetrics {
  hasAnyBanner: boolean;
  showContact: boolean;
  showCta: boolean;
  contactLines: string[];
  contactFontPx: number;
  contactLineHeight: number;
  barW: number;
  barH: number;
  barX: number;
  barY: number;
  ctaFontPx: number;
  btnW: number;
  btnH: number;
  btnX: number;
  btnY: number;
  topOfBannerStackY: number;
}

function computeBannerLayoutMetrics(
  width: number,
  height: number,
  banner: OverlayBannerConfig
): BannerLayoutMetrics {
  const isPortrait = height >= width;
  const showContact =
    banner.showContactBanner && Boolean(banner.contactText && banner.contactText.trim());
  const showCta =
    banner.showCtaButton && Boolean(banner.ctaButtonText && banner.ctaButtonText.trim());

  const bottomMargin = isPortrait ? 52 : 36;
  const barW = Math.min(width - 64, isPortrait ? 996 : 1320);

  // Cỡ chữ thông tin liên hệ lớn, đậm, rõ nét chuẩn TVC (mặc định 44px khung dọc / 38px khung ngang)
  const requestedContactFont =
    Number(banner.contactFontSize) || (isPortrait ? 44 : 38);
  let contactFontPx = Math.max(28, Math.min(64, requestedContactFont));
  const rawContact = (banner.contactText || "").trim().slice(0, 96);

  const calcMaxChars = (fontPx: number) =>
    Math.max(16, Math.floor((barW - 64) / (fontPx * 0.56)));

  let contactLines = showContact
    ? wrapVietnameseText(rawContact, calcMaxChars(contactFontPx)).slice(0, 2)
    : [];

  // Nếu văn bản dài tràn 2 dòng thì giảm nhẹ 10% để hiển thị trọn vẹn 2 dòng sắc nét
  if (
    showContact &&
    rawContact.length > calcMaxChars(contactFontPx) &&
    contactFontPx > 36
  ) {
    contactFontPx = Math.max(34, Math.round(contactFontPx * 0.88));
    contactLines = wrapVietnameseText(rawContact, calcMaxChars(contactFontPx)).slice(
      0,
      2
    );
  }

  const contactLineHeight = Math.round(contactFontPx * 1.28);
  const barPadY = isPortrait ? 18 : 15;
  const barH = showContact
    ? contactLines.length * contactLineHeight + barPadY * 2
    : 0;
  const barX = Math.round((width - barW) / 2);
  const barY = showContact ? height - bottomMargin - barH : height;

  const ctaTextClean = (banner.ctaButtonText || "").trim().slice(0, 38);
  const ctaFontPx = isPortrait ? 36 : 32;
  const estimatedCtaW = Math.round(ctaTextClean.length * ctaFontPx * 0.58 + 96);
  const btnW = Math.min(
    width - 96,
    Math.max(isPortrait ? 480 : 440, estimatedCtaW)
  );
  const btnH = isPortrait ? 84 : 72;
  const btnX = Math.round((width - btnW) / 2);
  const gapBetween = isPortrait ? 18 : 14;
  const btnY = showCta
    ? showContact
      ? barY - gapBetween - btnH
      : height - bottomMargin - btnH
    : height;

  const topOfBannerStackY = showCta
    ? btnY
    : showContact
    ? barY
    : height;

  return {
    hasAnyBanner: showContact || showCta,
    showContact,
    showCta,
    contactLines,
    contactFontPx,
    contactLineHeight,
    barW,
    barH,
    barX,
    barY,
    ctaFontPx,
    btnW,
    btnH,
    btnX,
    btnY,
    topOfBannerStackY,
  };
}

/**
 * Kết xuất lớp phụ đề tiếng Việt chuẩn Unicode (PNG RGBA trong suốt)
 * Đảm bảo dễ đọc trên TikTok, Instagram, Facebook, YouTube mà không lỗi font dấu tiếng Việt
 * và tự động nhường khoảng cách an toàn phía trên thanh Thông tin liên hệ / Nút CTA.
 */
async function renderSubtitleOverlayPng(params: {
  width: number;
  height: number;
  text: string;
  fontSize: number;
  hasBottomBanner: boolean;
  bannerTopY?: number;
  outPngPath: string;
}): Promise<void> {
  const isPortrait = params.height >= params.width;
  const maxChars = isPortrait ? 30 : 52;
  const lines = wrapVietnameseText(params.text, maxChars);

  const fontPx = Math.max(24, Math.min(68, params.fontSize || (isPortrait ? 40 : 36)));
  const lineHeight = Math.round(fontPx * 1.38);
  const boxPadX = 36;
  const boxPadY = 20;
  const boxHeight = lines.length * lineHeight + boxPadY * 2;
  const boxWidth = Math.min(
    params.width - 88,
    Math.round(params.width * (isPortrait ? 0.9 : 0.78))
  );
  const boxX = Math.round((params.width - boxWidth) / 2);

  const defaultBottomY =
    params.height - Math.round(params.height * (isPortrait ? 0.12 : 0.1));
  const safeBannerBottomY =
    params.hasBottomBanner && params.bannerTopY !== undefined
      ? params.bannerTopY - (isPortrait ? 24 : 18)
      : params.hasBottomBanner
      ? params.height - Math.round(params.height * (isPortrait ? 0.24 : 0.23))
      : defaultBottomY;
  const boxBottomY = Math.min(defaultBottomY, safeBannerBottomY);
  const boxY = Math.max(36, boxBottomY - boxHeight);

  const textTspans = lines
    .map((line, idx) => {
      const y = boxY + boxPadY + Math.round(fontPx * 0.88) + idx * lineHeight;
      return `<text x="${Math.round(params.width / 2)}" y="${y}" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="${fontPx}" font-weight="700">${escapeXml(
        line
      )}</text>`;
    })
    .join("\n");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${params.width}" height="${params.height}" viewBox="0 0 ${params.width} ${params.height}">
    <rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="22" fill="#090d16" fill-opacity="0.78" stroke="#ffffff" stroke-opacity="0.24" stroke-width="2"/>
    ${textTspans}
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPngPath);
}

/**
 * Kết xuất thanh Thông tin liên hệ & Nút kêu gọi hành động (CTA) bằng tiếng Việt cỡ chữ lớn, đậm, rõ nét cao.
 */
async function renderContactAndCtaPng(params: {
  width: number;
  height: number;
  banner: OverlayBannerConfig;
  outPngPath: string;
}): Promise<boolean> {
  const layout = computeBannerLayoutMetrics(
    params.width,
    params.height,
    params.banner
  );
  if (!layout.hasAnyBanner) return false;

  const ctaColor = /^#[0-9a-fA-F]{6}$/.test(params.banner.ctaColorHex || "")
    ? params.banner.ctaColorHex
    : "#f59e0b";

  const elements: string[] = [];

  if (layout.showCta) {
    elements.push(`
      <rect x="${layout.btnX}" y="${layout.btnY}" width="${layout.btnW}" height="${layout.btnH}" rx="${Math.round(
      layout.btnH / 2
    )}" fill="${ctaColor}" stroke="#ffffff" stroke-width="3"/>
      <text x="${Math.round(params.width / 2)}" y="${
      layout.btnY + Math.round(layout.btnH * 0.64)
    }" text-anchor="middle" fill="#090d16" font-family="Segoe UI, Arial, sans-serif" font-size="${
      layout.ctaFontPx
    }" font-weight="800">${escapeXml(
      params.banner.ctaButtonText.trim().slice(0, 38)
    )}</text>
    `);
  }

  if (layout.showContact) {
    const padY = Math.round(
      (layout.barH - layout.contactLines.length * layout.contactLineHeight) / 2
    );
    const contactTextNodes = layout.contactLines
      .map((line, idx) => {
        const y =
          layout.barY +
          padY +
          Math.round(layout.contactFontPx * 0.86) +
          idx * layout.contactLineHeight;
        return `<text x="${Math.round(params.width / 2)}" y="${y}" text-anchor="middle" fill="#fef08a" font-family="Segoe UI, Arial, sans-serif" font-size="${
          layout.contactFontPx
        }" font-weight="800" letter-spacing="0.6">${escapeXml(line)}</text>`;
      })
      .join("\n");

    elements.push(`
      <rect x="${layout.barX}" y="${layout.barY}" width="${layout.barW}" height="${layout.barH}" rx="22" fill="#090d16" fill-opacity="0.93" stroke="#fbbf24" stroke-opacity="0.85" stroke-width="3"/>
      ${contactTextNodes}
    `);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${params.width}" height="${params.height}" viewBox="0 0 ${params.width} ${params.height}">
    ${elements.join("\n")}
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(params.outPngPath);
  return true;
}

/**
 * Chuẩn hóa từng cảnh video sang đúng độ phân giải nền tảng (9:16, 4:5, 1:1, 16:9)
 * MÀ KHÔNG BÓP MÉO SẢN PHẨM HOẶC KHUÔN MẶT NHÂN VẬT:
 * - Lớp nền mờ sang trọng phủ kín khung
 * - Lớp chủ thể giữ nguyên 100% tỷ lệ điểm ảnh gốc (force_original_aspect_ratio=decrease) đặt chính giữa
 */
async function normalizeSingleSceneClip(params: {
  scene: VideoScene;
  targetWidth: number;
  targetHeight: number;
  keepNativeAudio?: boolean;
  outClipPath: string;
}): Promise<void> {
  if (!ffmpegPath) throw new Error("Không tìm thấy FFmpeg trên máy chủ.");
  if (!params.scene.videoClipPath || !fs.existsSync(params.scene.videoClipPath)) {
    throw new Error(`Tệp video của ${params.scene.title} chưa tồn tại.`);
  }

  const startSec = Math.max(0, params.scene.trimStartSec || 0);
  const rawEnd = params.scene.trimEndSec > startSec ? params.scene.trimEndSec : params.scene.durationSec;
  const clipDuration = Math.max(1, rawEnd - startSec);
  const w = params.targetWidth;
  const h = params.targetHeight;

  const vf = [
    `[0:v]split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=24:4[bg]`,
    `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p[outv]`,
  ];

  if (params.keepNativeAudio) {
    const clipHasAudio = await probeHasAudioStream(params.scene.videoClipPath);
    if (clipHasAudio) {
      vf.push(
        `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=1.15,apad=whole_dur=${clipDuration.toFixed(
          2
        )},atrim=0:${clipDuration.toFixed(2)}[outa]`
      );
      await execFileAsync(ffmpegPath, [
        "-y",
        "-ss",
        startSec.toFixed(2),
        "-t",
        clipDuration.toFixed(2),
        "-i",
        params.scene.videoClipPath,
        "-filter_complex",
        vf.join(";"),
        "-map",
        "[outv]",
        "-map",
        "[outa]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        params.outClipPath,
      ]);
      return;
    } else {
      await execFileAsync(ffmpegPath, [
        "-y",
        "-ss",
        startSec.toFixed(2),
        "-t",
        clipDuration.toFixed(2),
        "-i",
        params.scene.videoClipPath,
        "-f",
        "lavfi",
        "-t",
        clipDuration.toFixed(2),
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-filter_complex",
        vf.join(";"),
        "-map",
        "[outv]",
        "-map",
        "1:a",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        params.outClipPath,
      ]);
      return;
    }
  }

  await execFileAsync(ffmpegPath, [
    "-y",
    "-ss",
    startSec.toFixed(2),
    "-t",
    clipDuration.toFixed(2),
    "-i",
    params.scene.videoClipPath,
    "-filter_complex",
    vf.join(";"),
    "-map",
    "[outv]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    params.outClipPath,
  ]);
}

/**
 * GIAI ĐOẠN 1 (TÁCH BIỆT VỚI HỆ THỐNG LOGO):
 * Dựng video thô từ các cảnh AI + giọng đọc tiếng Việt + nhạc nền + phụ đề + thông tin liên hệ.
 * Đầu ra của bước này TUYỆT ĐỐI CHƯA CHỨA LOGO.
 */
export async function composeRawVideoWithoutLogo(params: {
  projectId: string;
  scenes: VideoScene[];
  platformId: ExportPlatformPresetId;
  voiceAudioPath: string;
  keepNativeSceneAudio?: boolean;
  backgroundMusicId: string;
  backgroundMusicVolume: number;
  subtitles: SubtitleItem[];
  subtitlesEnabled?: boolean;
  alsoOutputCleanNoSubVideo?: boolean;
  subtitleFontSize: number;
  bannerOverlay: OverlayBannerConfig;
}): Promise<{
  rawVideoPath: string;
  cleanNoSubRawVideoPath?: string;
  durationSec: number;
  platform: ExportPlatformSpec;
}> {
  if (!ffmpegPath) throw new Error("Không tìm thấy bộ dựng phim FFmpeg trên máy chủ.");

  const completedScenes = params.scenes.filter(
    (s) => s.videoClipPath && fs.existsSync(s.videoClipPath)
  );
  if (completedScenes.length === 0) {
    throw new Error("Chưa có cảnh video AI nào hoàn thành để ghép dựng phim.");
  }

  const platform = resolvePlatformSpec(params.platformId);
  const sessionTag = `${params.projectId}_${uuidv4().slice(0, 6)}`;
  const tempFiles: string[] = [];

  try {
    // 1. Chuẩn hóa từng cảnh về đúng tỷ lệ khung hình nền tảng mà không méo hình
    const normalizedClips: string[] = [];
    for (let i = 0; i < completedScenes.length; i++) {
      const normPath = path.join(DIRS.temp, `norm_${sessionTag}_${i}.mp4`);
      tempFiles.push(normPath);
      await normalizeSingleSceneClip({
        scene: completedScenes[i],
        targetWidth: platform.width,
        targetHeight: platform.height,
        keepNativeAudio: Boolean(params.keepNativeSceneAudio),
        outClipPath: normPath,
      });
      normalizedClips.push(normPath);
    }

    // 2. Ghép nối liền mạch các cảnh
    const concatListPath = path.join(DIRS.temp, `concat_${sessionTag}.txt`);
    tempFiles.push(concatListPath);
    const concatContent = normalizedClips
      .map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
      .join("\n");
    fs.writeFileSync(concatListPath, concatContent, "utf8");

    const joinedVideoPath = path.join(DIRS.temp, `joined_${sessionTag}.mp4`);
    tempFiles.push(joinedVideoPath);

    await execFileAsync(ffmpegPath, [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatListPath,
      "-c",
      "copy",
      joinedVideoPath,
    ]);

    const totalVideoDur =
      (await probeMediaDurationSec(joinedVideoPath)) ||
      completedScenes.reduce((acc, s) => acc + s.durationSec, 0);

    // 3. Tạo lớp phủ đồ họa Phụ đề tiếng Việt & Thanh Liên hệ / Nút CTA (chưa chứa logo!)
    const inputArgs: string[] = ["-y", "-i", joinedVideoPath];
    const filterChains: string[] = [];
    let currentVideoLabel = "0:v";
    let nextInputIndex = 1;

    const bannerMetrics = computeBannerLayoutMetrics(
      platform.width,
      platform.height,
      params.bannerOverlay
    );
    const hasBannerCandidates = bannerMetrics.hasAnyBanner;

    if (hasBannerCandidates) {
      const bannerPng = path.join(DIRS.temp, `banner_${sessionTag}.png`);
      tempFiles.push(bannerPng);
      const created = await renderContactAndCtaPng({
        width: platform.width,
        height: platform.height,
        banner: params.bannerOverlay,
        outPngPath: bannerPng,
      });
      if (created) {
        inputArgs.push("-i", bannerPng);
        const outLbl = `vb_${nextInputIndex}`;
        filterChains.push(`[${currentVideoLabel}][${nextInputIndex}:v]overlay=0:0[${outLbl}]`);
        currentVideoLabel = outLbl;
        nextInputIndex++;
      }
    }

    const subsEnabled = params.subtitlesEnabled !== false;
    const activeSubs = subsEnabled
      ? params.subtitles.filter((s) => s.text && s.text.trim().length > 0)
      : [];
    const buildSeparateCleanPass =
      Boolean(params.alsoOutputCleanNoSubVideo) && activeSubs.length > 0;

    if (!buildSeparateCleanPass) {
      for (let i = 0; i < activeSubs.length; i++) {
        const sub = activeSubs[i];
        const subPng = path.join(DIRS.temp, `sub_${sessionTag}_${i}.png`);
        tempFiles.push(subPng);
        await renderSubtitleOverlayPng({
          width: platform.width,
          height: platform.height,
          text: sub.text,
          fontSize:
            params.subtitleFontSize || (platform.largeReadableSubtitles ? 40 : 34),
          hasBottomBanner: hasBannerCandidates,
          bannerTopY: bannerMetrics.topOfBannerStackY,
          outPngPath: subPng,
        });
        inputArgs.push("-i", subPng);
        const outLbl = `vsub_${i}`;
        const sStart = Math.max(0, sub.startSec).toFixed(2);
        const sEnd = Math.max(sub.startSec + 0.4, sub.endSec).toFixed(2);
        filterChains.push(
          `[${currentVideoLabel}][${nextInputIndex}:v]overlay=0:0:enable='between(t,${sStart},${sEnd})'[${outLbl}]`
        );
        currentVideoLabel = outLbl;
        nextInputIndex++;
      }
    }

    // 4. Hòa trộn âm thanh: (A) Âm thanh khẩu hình gốc trên cảnh video HOẶC (B) Giọng đọc tiếng Việt căn chuẩn từng cảnh + Nhạc nền
    const useNativeDialogue = Boolean(params.keepNativeSceneAudio);
    const hasVoice =
      !useNativeDialogue &&
      Boolean(params.voiceAudioPath && fs.existsSync(params.voiceAudioPath));
    const musicTrack = params.backgroundMusicId
      ? getMusicTrackById(params.backgroundMusicId)
      : null;
    const hasMusic = Boolean(musicTrack && fs.existsSync(musicTrack.localFilePath));

    let voiceInputIdx = -1;
    let musicInputIdx = -1;

    if (hasVoice) {
      inputArgs.push("-i", params.voiceAudioPath);
      voiceInputIdx = nextInputIndex++;
    }
    if (hasMusic && musicTrack) {
      inputArgs.push("-stream_loop", "-1", "-i", musicTrack.localFilePath);
      musicInputIdx = nextInputIndex++;
    }

    const bgmVol = Math.min(1.0, Math.max(0.0, (params.backgroundMusicVolume ?? 22) / 100));
    let audioMapArg = "";

    if (useNativeDialogue && musicInputIdx >= 0) {
      filterChains.push(
        `[0:a]aresample=44100,apad=whole_dur=${totalVideoDur.toFixed(2)}[va]`
      );
      filterChains.push(
        `[${musicInputIdx}:a]aresample=44100,volume=${bgmVol.toFixed(3)},atrim=0:${totalVideoDur.toFixed(
          2
        )}[ma]`
      );
      filterChains.push(`[va][ma]amix=inputs=2:duration=first:dropout_transition=2[outa]`);
      audioMapArg = "[outa]";
    } else if (useNativeDialogue) {
      filterChains.push(
        `[0:a]aresample=44100,atrim=0:${totalVideoDur.toFixed(2)}[outa]`
      );
      audioMapArg = "[outa]";
    } else if (voiceInputIdx >= 0 && musicInputIdx >= 0) {
      filterChains.push(
        `[${voiceInputIdx}:a]aresample=44100,apad=whole_dur=${totalVideoDur.toFixed(2)}[va]`
      );
      filterChains.push(
        `[${musicInputIdx}:a]aresample=44100,volume=${bgmVol.toFixed(3)},atrim=0:${totalVideoDur.toFixed(
          2
        )}[ma]`
      );
      filterChains.push(`[va][ma]amix=inputs=2:duration=first:dropout_transition=2[outa]`);
      audioMapArg = "[outa]";
    } else if (voiceInputIdx >= 0) {
      filterChains.push(
        `[${voiceInputIdx}:a]aresample=44100,apad=whole_dur=${totalVideoDur.toFixed(
          2
        )},atrim=0:${totalVideoDur.toFixed(2)}[outa]`
      );
      audioMapArg = "[outa]";
    } else if (musicInputIdx >= 0) {
      filterChains.push(
        `[${musicInputIdx}:a]aresample=44100,volume=${Math.max(0.2, bgmVol).toFixed(
          3
        )},atrim=0:${totalVideoDur.toFixed(2)}[outa]`
      );
      audioMapArg = "[outa]";
    }

    const rawVideoPath = path.join(
      DIRS.generatedCompositedRaw,
      `raw_nologo_${params.projectId}_${platform.id}_${uuidv4().slice(0, 6)}.mp4`
    );
    const baseOutputVideoPath = buildSeparateCleanPass
      ? path.join(
          DIRS.generatedCompositedRaw,
          `raw_nosub_nologo_${params.projectId}_${platform.id}_${uuidv4().slice(0, 6)}.mp4`
        )
      : rawVideoPath;

    const ffArgs = [...inputArgs];
    if (filterChains.length > 0) {
      ffArgs.push("-filter_complex", filterChains.join(";"));
    }
    ffArgs.push(
      "-map",
      currentVideoLabel === "0:v" ? "0:v" : `[${currentVideoLabel}]`
    );
    if (audioMapArg) {
      ffArgs.push("-map", audioMapArg, "-c:a", "aac", "-b:a", "192k");
    } else {
      ffArgs.push("-an");
    }
    ffArgs.push(
      "-t",
      totalVideoDur.toFixed(2),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      baseOutputVideoPath
    );

    await execFileAsync(ffmpegPath, ffArgs);

    if (buildSeparateCleanPass) {
      const subArgs: string[] = ["-y", "-i", baseOutputVideoPath];
      const subFilters: string[] = [];
      let subLabel = "0:v";
      for (let i = 0; i < activeSubs.length; i++) {
        const sub = activeSubs[i];
        const subPng = path.join(DIRS.temp, `sub_${sessionTag}_${i}.png`);
        tempFiles.push(subPng);
        await renderSubtitleOverlayPng({
          width: platform.width,
          height: platform.height,
          text: sub.text,
          fontSize:
            params.subtitleFontSize || (platform.largeReadableSubtitles ? 40 : 34),
          hasBottomBanner: hasBannerCandidates,
          bannerTopY: bannerMetrics.topOfBannerStackY,
          outPngPath: subPng,
        });
        subArgs.push("-i", subPng);
        const outLbl = `vsub_${i}`;
        const sStart = Math.max(0, sub.startSec).toFixed(2);
        const sEnd = Math.max(sub.startSec + 0.4, sub.endSec).toFixed(2);
        subFilters.push(
          `[${subLabel}][${i + 1}:v]overlay=0:0:enable='between(t,${sStart},${sEnd})'[${outLbl}]`
        );
        subLabel = outLbl;
      }
      subArgs.push(
        "-filter_complex",
        subFilters.join(";"),
        "-map",
        `[${subLabel}]`,
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        rawVideoPath
      );
      await execFileAsync(ffmpegPath, subArgs);
    }

    return {
      rawVideoPath,
      cleanNoSubRawVideoPath: buildSeparateCleanPass
        ? baseOutputVideoPath
        : activeSubs.length === 0
        ? rawVideoPath
        : undefined,
      durationSec: Number(totalVideoDur.toFixed(2)),
      platform,
    };
  } finally {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // Bỏ qua lỗi xóa file tạm
        }
      }
    }
  }
}

/**
 * GIAI ĐOẠN 2 (HỆ THỐNG GHÉP LOGO ĐỘC LẬP & KIỂM ĐỊNH BẢO TOÀN LOGO GỐC TUYỆT ĐỐI - MỤC VI):
 * - Lấy trực tiếp tệp Logo gốc từ Kho Bảo Toàn Logo (Logo Vault).
 * - Tính toán kích thước với tỷ lệ rộng/cao KHÓA CỨNG 100%.
 * - Ghép trực tiếp lên video bằng lớp đồ họa RGBA riêng biệt (Lanczos3).
 * - Chạy Cổng Kiểm Định Bảo Toàn Logo sau khi dựng (SHA-256 + tỷ lệ + biên an toàn + độ trung thực điểm ảnh).
 * - Nếu bị biến dạng -> CHẶN XUẤT VIDEO NGAY LẬP TỨC.
 */
export async function compositeOriginalLogoAndVerifyExport(params: {
  projectId: string;
  rawVideoWithoutLogoPath: string;
  platform: ExportPlatformSpec;
  logoOverlay: LogoOverlayConfig;
  outputPrefix?: string;
}): Promise<{
  finalVideoPath: string;
  finalVideoUrl: string;
  fileSizeBytes: number;
  logoIntegrityReport: LogoIntegrityReport;
}> {
  if (!ffmpegPath) throw new Error("Không tìm thấy FFmpeg trên máy chủ.");
  if (!fs.existsSync(params.rawVideoWithoutLogoPath)) {
    throw new Error("Không tìm thấy tệp video nền trước khi ghép logo.");
  }

  const prefix = params.outputPrefix || "video_ads";
  const finalVideoPath = path.join(
    DIRS.generatedExports,
    `${prefix}_${params.projectId}_${params.platform.id}_${uuidv4().slice(0, 6)}.mp4`
  );

  // Trường hợp người dùng không chọn ghép logo cho dự án này
  if (!params.logoOverlay.enabled || !params.logoOverlay.logoId) {
    fs.copyFileSync(params.rawVideoWithoutLogoPath, finalVideoPath);
    const stat = fs.statSync(finalVideoPath);
    const noLogoReport: LogoIntegrityReport = {
      verified: true,
      checkedAt: new Date().toISOString(),
      originalSha256: "",
      usedFileSha256: "",
      hashMatched: true,
      originalWidth: 0,
      originalHeight: 0,
      renderedWidth: 0,
      renderedHeight: 0,
      originalAspectRatio: 1,
      renderedAspectRatio: 1,
      aspectRatioDeviationPercent: 0,
      withinFrameBounds: true,
      pixelFidelityScore: 100,
      alphaPreserved: true,
      blockedExport: false,
      message: "Dự án xuất không đính kèm lớp phủ logo thương hiệu.",
    };
    return {
      finalVideoPath,
      finalVideoUrl: toStoragePublicUrl(finalVideoPath),
      fileSizeBytes: stat.size,
      logoIntegrityReport: noLogoReport,
    };
  }

  const logo = getLogoById(params.logoOverlay.logoId);
  if (!logo) {
    throw new Error("Logo đã chọn không tồn tại trong Kho Bảo Toàn Logo. Vui lòng chọn lại logo gốc.");
  }

  const placement = computeLockedLogoPlacement(
    logo,
    params.logoOverlay,
    params.platform.width,
    params.platform.height
  );

  // Lớp đồ họa riêng biệt: Giữ nguyên màu RGBA, độ trong suốt & tỷ lệ gốc bằng bộ lọc Lanczos chính xác cao
  const overlayFilter = `[1:v]format=rgba,scale=${placement.renderedWidth}:${placement.renderedHeight}:flags=lanczos[lg];[0:v][lg]overlay=${placement.x}:${placement.y}:format=auto[outv]`;

  await execFileAsync(ffmpegPath, [
    "-y",
    "-i",
    params.rawVideoWithoutLogoPath,
    "-i",
    logo.overlayReadyPngPath,
    "-filter_complex",
    overlayFilter,
    "-map",
    "[outv]",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "15",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "copy",
    "-movflags",
    "+faststart",
    finalVideoPath,
  ]);

  // Cổng kiểm định bắt buộc: Nếu logo bị sai lệch -> tự động xóa tệp lỗi và ném ngoại lệ chặn xuất!
  const logoIntegrityReport = await verifyLogoIntegrityAfterRender({
    logoId: logo.id,
    placement,
    videoWidth: params.platform.width,
    videoHeight: params.platform.height,
    rawVideoWithoutLogoPath: params.rawVideoWithoutLogoPath,
    finalVideoWithLogoPath: finalVideoPath,
  });

  const stat = fs.statSync(finalVideoPath);
  return {
    finalVideoPath,
    finalVideoUrl: toStoragePublicUrl(finalVideoPath),
    fileSizeBytes: stat.size,
    logoIntegrityReport,
  };
}
