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

const FFMPEG_RENDER_TIMEOUT_MS = 180_000;
const FFMPEG_RENDER_MAX_BUFFER = 15 * 1024 * 1024;
const FFPROBE_TIMEOUT_MS = 15_000;
const FFPROBE_MAX_BUFFER = 5 * 1024 * 1024;

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampEvenInt(val: unknown, min: number, max: number, fallback: number): number {
  let n = Math.round(clampFinite(val, min, max, fallback));
  if (n % 2 !== 0) {
    n = n + 1 <= max ? n + 1 : n - 1;
  }
  return Math.min(max, Math.max(min, n));
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  return typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())
    ? val.trim()
    : fallback;
}

function sanitizeFileToken(val: unknown, fallback: string): string {
  if (typeof val !== "string") return fallback;
  const cleaned = val.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return cleaned || fallback;
}

function verifyPathInsideDir(targetPath: string, allowedDir: string): boolean {
  if (!targetPath || !allowedDir) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedDir = path.resolve(allowedDir);
  const rel = path.relative(resolvedDir, resolvedTarget);
  return rel.length > 0 && !/^\.\.(?:[\\/]|$)/.test(rel) && !path.isAbsolute(rel);
}

function safeUnlinkInsideDir(targetPath: string, allowedDirs: string[]): boolean {
  if (!targetPath) return false;
  const allowed = allowedDirs.some((dir) => verifyPathInsideDir(targetPath, dir));
  if (!allowed) return false;
  try {
    if (!fs.existsSync(targetPath)) return false;
    const stat = fs.lstatSync(targetPath);
    if (stat.isDirectory()) return false;
    fs.unlinkSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function stripInvalidXmlChars(str: string): string {
  // Loại bỏ ký tự điều khiển không hợp lệ trong XML 1.0 (ngăn lỗi parser librsvg/libxml2)
  // eslint-disable-next-line no-control-regex
  return String(str ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function escapeXml(str: string): string {
  return stripInvalidXmlChars(str)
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
    const { stdout } = await execFileAsync(
      probeBin,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: FFPROBE_MAX_BUFFER }
    );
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
    const { stdout } = await execFileAsync(
      probeBin,
      [
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: FFPROBE_MAX_BUFFER }
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

interface OutputVideoHealth {
  valid: boolean;
  sizeBytes: number;
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  error?: string;
}

async function probeOutputVideoHealth(filePath: string): Promise<OutputVideoHealth> {
  const empty: OutputVideoHealth = {
    valid: false,
    sizeBytes: 0,
    durationSec: 0,
    hasVideo: false,
    hasAudio: false,
    width: 0,
    height: 0,
  };
  if (!filePath || !fs.existsSync(filePath)) {
    return { ...empty, error: "Tệp video xuất ra không tồn tại." };
  }
  const sizeBytes = fs.statSync(filePath).size;
  if (sizeBytes <= 0) {
    return { ...empty, error: "Tệp video xuất ra rỗng (0 byte)." };
  }
  const probeBin = ffprobeStatic?.path;
  if (!probeBin) {
    return { ...empty, sizeBytes, error: "Không tìm thấy công cụ kiểm tra ffprobe trên máy chủ." };
  }
  try {
    const { stdout } = await execFileAsync(
      probeBin,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: FFPROBE_MAX_BUFFER }
    );
    const parsed = JSON.parse(stdout || "{}") as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        duration?: string;
      }>;
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === "video");
    const hasAudio = streams.some((s) => s.codec_type === "audio");
    const hasVideo = Boolean(videoStream);
    const width = Number(videoStream?.width || 0);
    const height = Number(videoStream?.height || 0);
    const formatDur = parseFloat(parsed.format?.duration || "0");
    const streamDur = parseFloat(videoStream?.duration || "0");
    const durationSec = Math.max(
      Number.isFinite(formatDur) ? formatDur : 0,
      Number.isFinite(streamDur) ? streamDur : 0
    );
    const valid = hasVideo && width > 0 && height > 0 && durationSec > 0.3;
    return {
      valid,
      sizeBytes,
      durationSec,
      hasVideo,
      hasAudio,
      width,
      height,
      error: valid
        ? undefined
        : `Video đầu ra không hợp lệ (hasVideo=${hasVideo}, kích thước=${width}×${height}, thời lượng=${durationSec.toFixed(
            2
          )}s).`,
    };
  } catch (err) {
    return {
      ...empty,
      sizeBytes,
      error: `Không thể đọc cấu trúc MP4 đầu ra bằng ffprobe: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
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
    await execFileAsync(
      ffmpegPath,
      [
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
      ],
      { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
    );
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
  const safeTargetDur = clampFinite(targetSceneDurationSec, 1, 300, 5);
  const safeBudget = Math.max(1.2, safeTargetDur - 0.14);
  if (actualDur <= 0 || actualDur <= safeBudget) {
    return rawVoiceWavPath;
  }

  const ratio = clampFinite(actualDur / safeBudget, 1.02, 1.38, 1.02);
  const fittedPath = rawVoiceWavPath.replace(/\.wav$/i, "_fitted.wav");
  await execFileAsync(
    ffmpegPath,
    [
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
    ],
    { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
  );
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

  const safeProjectId = sanitizeFileToken(params.projectId, "prj");
  const totalDur = clampFinite(
    params.scenes.reduce((acc, s) => {
      const start = clampFinite(s.trimStartSec, 0, 600, 0);
      const dur = clampFinite(s.durationSec, 1, 300, 5);
      const rawEnd = Number(s.trimEndSec);
      const end = Number.isFinite(rawEnd) && rawEnd > start ? Math.min(rawEnd, 600) : start + dur;
      return acc + Math.max(1, end - start);
    }, 0),
    1,
    600,
    5
  );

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
    const start = clampFinite(sc.trimStartSec, 0, 600, 0);
    const dur = clampFinite(sc.durationSec, 1, 300, 5);
    const rawEnd = Number(sc.trimEndSec);
    const end = Number.isFinite(rawEnd) && rawEnd > start ? Math.min(rawEnd, 600) : start + dur;
    const effDur = clampFinite(end - start, 1, 300, 5);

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
    `aligned_master_${safeProjectId}_${uuidv4().slice(0, 8)}.wav`
  );

  if (mixLabels.length === 1) {
    await execFileAsync(
      ffmpegPath,
      [
        ...inputArgs,
        "-t",
        totalDur.toFixed(2),
        "-c:a",
        "pcm_s16le",
        outWavPath,
      ],
      { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
    );
  } else {
    filterParts.push(
      `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0[outa]`
    );
    await execFileAsync(
      ffmpegPath,
      [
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
      ],
      { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
    );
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
  const defaultContactFont = isPortrait ? 44 : 38;
  let contactFontPx = Math.round(clampFinite(banner.contactFontSize, 28, 64, defaultContactFont));
  const rawContact = stripInvalidXmlChars(banner.contactText || "").trim().slice(0, 96);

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

  const ctaTextClean = stripInvalidXmlChars(banner.ctaButtonText || "").trim().slice(0, 38);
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
  const safeWidth = clampEvenInt(params.width, 128, 3840, 1080);
  const safeHeight = clampEvenInt(params.height, 128, 3840, 1920);
  const isPortrait = safeHeight >= safeWidth;
  const maxChars = isPortrait ? 30 : 52;
  const lines = wrapVietnameseText(stripInvalidXmlChars(params.text), maxChars);

  const fontPx = Math.round(
    clampFinite(params.fontSize, 24, 68, isPortrait ? 40 : 36)
  );
  const lineHeight = Math.round(fontPx * 1.38);
  const boxPadX = 36;
  const boxPadY = 20;
  const boxHeight = lines.length * lineHeight + boxPadY * 2;
  const boxWidth = Math.min(
    safeWidth - 88,
    Math.round(safeWidth * (isPortrait ? 0.9 : 0.78))
  );
  const boxX = Math.round((safeWidth - boxWidth) / 2);

  const defaultBottomY =
    safeHeight - Math.round(safeHeight * (isPortrait ? 0.12 : 0.1));
  const safeBannerBottomY =
    params.hasBottomBanner && params.bannerTopY !== undefined
      ? clampFinite(params.bannerTopY, 0, safeHeight, defaultBottomY) - (isPortrait ? 24 : 18)
      : params.hasBottomBanner
      ? safeHeight - Math.round(safeHeight * (isPortrait ? 0.24 : 0.23))
      : defaultBottomY;
  const boxBottomY = Math.min(defaultBottomY, safeBannerBottomY);
  const boxY = Math.max(36, Math.round(boxBottomY - boxHeight));

  const textTspans = lines
    .map((line, idx) => {
      const y = boxY + boxPadY + Math.round(fontPx * 0.88) + idx * lineHeight;
      return `<text x="${Math.round(safeWidth / 2)}" y="${y}" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="${fontPx}" font-weight="700">${escapeXml(
        line
      )}</text>`;
    })
    .join("\n");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}">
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
  const safeWidth = clampEvenInt(params.width, 128, 3840, 1080);
  const safeHeight = clampEvenInt(params.height, 128, 3840, 1920);
  const layout = computeBannerLayoutMetrics(
    safeWidth,
    safeHeight,
    params.banner
  );
  if (!layout.hasAnyBanner) return false;

  const ctaColor = sanitizeHexColor(params.banner.ctaColorHex, "#f59e0b");

  const elements: string[] = [];

  if (layout.showCta) {
    elements.push(`
      <rect x="${layout.btnX}" y="${layout.btnY}" width="${layout.btnW}" height="${layout.btnH}" rx="${Math.round(
      layout.btnH / 2
    )}" fill="${ctaColor}" stroke="#ffffff" stroke-width="3"/>
      <text x="${Math.round(safeWidth / 2)}" y="${
      layout.btnY + Math.round(layout.btnH * 0.64)
    }" text-anchor="middle" fill="#090d16" font-family="Segoe UI, Arial, sans-serif" font-size="${
      layout.ctaFontPx
    }" font-weight="800">${escapeXml(
      stripInvalidXmlChars(params.banner.ctaButtonText || "").trim().slice(0, 38)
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
        return `<text x="${Math.round(safeWidth / 2)}" y="${y}" text-anchor="middle" fill="#fef08a" font-family="Segoe UI, Arial, sans-serif" font-size="${
          layout.contactFontPx
        }" font-weight="800" letter-spacing="0.6">${escapeXml(line)}</text>`;
      })
      .join("\n");

    elements.push(`
      <rect x="${layout.barX}" y="${layout.barY}" width="${layout.barW}" height="${layout.barH}" rx="22" fill="#090d16" fill-opacity="0.93" stroke="#fbbf24" stroke-opacity="0.85" stroke-width="3"/>
      ${contactTextNodes}
    `);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}">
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

  const startSec = clampFinite(params.scene.trimStartSec, 0, 600, 0);
  const sceneDur = clampFinite(params.scene.durationSec, 1, 300, 5);
  const rawEnd = Number(params.scene.trimEndSec);
  const safeEnd = Number.isFinite(rawEnd) && rawEnd > startSec ? Math.min(rawEnd, 600) : startSec + sceneDur;
  const clipDuration = clampFinite(safeEnd - startSec, 1, 300, sceneDur);
  const w = clampEvenInt(params.targetWidth, 128, 3840, 1080);
  const h = clampEvenInt(params.targetHeight, 128, 3840, 1920);
  const safeFps = Math.round(clampFinite(30, 15, 60, 30));
  const nativeAudioVolume = clampFinite(1.15, 0, 4, 1.15);

  const vf = [
    `[0:v]split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=24:4[bg]`,
    `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=${safeFps},format=yuv420p[outv]`,
  ];

  if (params.keepNativeAudio) {
    const clipHasAudio = await probeHasAudioStream(params.scene.videoClipPath);
    if (clipHasAudio) {
      vf.push(
        `[0:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${nativeAudioVolume.toFixed(
          2
        )},apad=whole_dur=${clipDuration.toFixed(2)},atrim=0:${clipDuration.toFixed(2)}[outa]`
      );
      await execFileAsync(
        ffmpegPath,
        [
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
        ],
        { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
      );
      return;
    } else {
      await execFileAsync(
        ffmpegPath,
        [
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
        ],
        { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
      );
      return;
    }
  }

  await execFileAsync(
    ffmpegPath,
    [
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
    ],
    { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
  );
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
  const safeWidth = clampEvenInt(platform.width, 128, 3840, 1080);
  const safeHeight = clampEvenInt(platform.height, 128, 3840, 1920);
  const safeProjectId = sanitizeFileToken(params.projectId, "prj");
  const sessionTag = `${safeProjectId}_${uuidv4().slice(0, 6)}`;
  const tempFiles: string[] = [];
  let rawVideoPath = "";
  let baseOutputVideoPath = "";

  try {
    // 1. Chuẩn hóa từng cảnh về đúng tỷ lệ khung hình nền tảng mà không méo hình
    const normalizedClips: string[] = [];
    for (let i = 0; i < completedScenes.length; i++) {
      const normPath = path.join(DIRS.temp, `norm_${sessionTag}_${i}.mp4`);
      tempFiles.push(normPath);
      await normalizeSingleSceneClip({
        scene: completedScenes[i],
        targetWidth: safeWidth,
        targetHeight: safeHeight,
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

    await execFileAsync(
      ffmpegPath,
      [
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
      ],
      { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
    );

    const probedDur = await probeMediaDurationSec(joinedVideoPath);
    const fallbackDur = completedScenes.reduce(
      (acc, s) => acc + clampFinite(s.durationSec, 1, 300, 5),
      0
    );
    const totalVideoDur = clampFinite(
      probedDur > 0 ? probedDur : fallbackDur,
      0.5,
      600,
      5
    );

    // 3. Tạo lớp phủ đồ họa Phụ đề tiếng Việt & Thanh Liên hệ / Nút CTA (chưa chứa logo!)
    const inputArgs: string[] = ["-y", "-i", joinedVideoPath];
    const filterChains: string[] = [];
    let currentVideoLabel = "0:v";
    let nextInputIndex = 1;

    const bannerMetrics = computeBannerLayoutMetrics(
      safeWidth,
      safeHeight,
      params.bannerOverlay
    );
    const hasBannerCandidates = bannerMetrics.hasAnyBanner;

    if (hasBannerCandidates) {
      const bannerPng = path.join(DIRS.temp, `banner_${sessionTag}.png`);
      tempFiles.push(bannerPng);
      const created = await renderContactAndCtaPng({
        width: safeWidth,
        height: safeHeight,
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
      ? params.subtitles.filter((s) => {
          const clean = stripInvalidXmlChars(s.text || "").trim();
          const st = Number(s.startSec);
          const en = Number(s.endSec);
          return clean.length > 0 && Number.isFinite(st) && Number.isFinite(en);
        })
      : [];
    const safeSubFontSize = Math.round(
      clampFinite(params.subtitleFontSize, 24, 68, platform.largeReadableSubtitles ? 40 : 34)
    );
    const buildSeparateCleanPass =
      Boolean(params.alsoOutputCleanNoSubVideo) && activeSubs.length > 0;

    if (!buildSeparateCleanPass) {
      for (let i = 0; i < activeSubs.length; i++) {
        const sub = activeSubs[i];
        const sStartVal = clampFinite(sub.startSec, 0, totalVideoDur, 0);
        const sEndVal = clampFinite(Math.max(sStartVal + 0.4, sub.endSec), sStartVal, totalVideoDur, totalVideoDur);
        if (sEndVal <= sStartVal) continue;

        const subPng = path.join(DIRS.temp, `sub_${sessionTag}_${i}.png`);
        tempFiles.push(subPng);
        await renderSubtitleOverlayPng({
          width: safeWidth,
          height: safeHeight,
          text: sub.text,
          fontSize: safeSubFontSize,
          hasBottomBanner: hasBannerCandidates,
          bannerTopY: bannerMetrics.topOfBannerStackY,
          outPngPath: subPng,
        });
        inputArgs.push("-i", subPng);
        const outLbl = `vsub_${i}`;
        filterChains.push(
          `[${currentVideoLabel}][${nextInputIndex}:v]overlay=0:0:enable='between(t,${sStartVal.toFixed(
            2
          )},${sEndVal.toFixed(2)})'[${outLbl}]`
        );
        currentVideoLabel = outLbl;
        nextInputIndex++;
      }
    }

    // 4. Hòa trộn âm thanh: (A) Âm thanh khẩu hình gốc trên cảnh video HOẶC (B) Giọng đọc tiếng Việt căn chuẩn từng cảnh + Nhạc nền
    const useNativeDialogue = Boolean(params.keepNativeSceneAudio);
    const joinedHasAudio = useNativeDialogue ? await probeHasAudioStream(joinedVideoPath) : false;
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

    const bgmVol = clampFinite((params.backgroundMusicVolume ?? 22) / 100, 0, 1, 0.22);
    let audioMapArg = "";

    if (useNativeDialogue && joinedHasAudio && musicInputIdx >= 0) {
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
    } else if (useNativeDialogue && joinedHasAudio) {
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

    rawVideoPath = path.join(
      DIRS.generatedCompositedRaw,
      `raw_nologo_${safeProjectId}_${platform.id}_${uuidv4().slice(0, 6)}.mp4`
    );
    baseOutputVideoPath = buildSeparateCleanPass
      ? path.join(
          DIRS.generatedCompositedRaw,
          `raw_nosub_nologo_${safeProjectId}_${platform.id}_${uuidv4().slice(0, 6)}.mp4`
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

    await execFileAsync(ffmpegPath, ffArgs, {
      timeout: FFMPEG_RENDER_TIMEOUT_MS,
      maxBuffer: FFMPEG_RENDER_MAX_BUFFER,
    });

    if (buildSeparateCleanPass) {
      const subArgs: string[] = ["-y", "-i", baseOutputVideoPath];
      const subFilters: string[] = [];
      let subLabel = "0:v";
      let subIdx = 1;
      for (let i = 0; i < activeSubs.length; i++) {
        const sub = activeSubs[i];
        const sStartVal = clampFinite(sub.startSec, 0, totalVideoDur, 0);
        const sEndVal = clampFinite(Math.max(sStartVal + 0.4, sub.endSec), sStartVal, totalVideoDur, totalVideoDur);
        if (sEndVal <= sStartVal) continue;

        const subPng = path.join(DIRS.temp, `sub_${sessionTag}_${i}.png`);
        tempFiles.push(subPng);
        await renderSubtitleOverlayPng({
          width: safeWidth,
          height: safeHeight,
          text: sub.text,
          fontSize: safeSubFontSize,
          hasBottomBanner: hasBannerCandidates,
          bannerTopY: bannerMetrics.topOfBannerStackY,
          outPngPath: subPng,
        });
        subArgs.push("-i", subPng);
        const outLbl = `vsub_${i}`;
        subFilters.push(
          `[${subLabel}][${subIdx}:v]overlay=0:0:enable='between(t,${sStartVal.toFixed(
            2
          )},${sEndVal.toFixed(2)})'[${outLbl}]`
        );
        subLabel = outLbl;
        subIdx++;
      }
      if (subFilters.length > 0) {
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
        await execFileAsync(ffmpegPath, subArgs, {
          timeout: FFMPEG_RENDER_TIMEOUT_MS,
          maxBuffer: FFMPEG_RENDER_MAX_BUFFER,
        });
      } else {
        fs.copyFileSync(baseOutputVideoPath, rawVideoPath);
      }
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
  } catch (err) {
    if (rawVideoPath) safeUnlinkInsideDir(rawVideoPath, [DIRS.generatedCompositedRaw]);
    if (baseOutputVideoPath && baseOutputVideoPath !== rawVideoPath) {
      safeUnlinkInsideDir(baseOutputVideoPath, [DIRS.generatedCompositedRaw]);
    }
    throw err;
  } finally {
    for (const f of tempFiles) {
      safeUnlinkInsideDir(f, [DIRS.temp]);
    }
  }
}

/**
 * GIAI ĐOẠN 2 (HỆ THỐNG GHÉP LOGO ĐỘC LẬP & KIỂM ĐỊNH BẢO TOÀN LOGO GỐC TUYỆT ĐỐI - MỤC VI):
 * - Lấy trực tiếp tệp Logo gốc từ Kho Bảo Toàn Logo (Logo Vault).
 * - Tính toán kích thước với tỷ lệ rộng/cao KHÓA CỨNG (chỉ sai số làm tròn pixel).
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

  const prefix = sanitizeFileToken(params.outputPrefix, "video_ads");
  const safeProjectId = sanitizeFileToken(params.projectId, "prj");
  const finalVideoPath = path.join(
    DIRS.generatedExports,
    `${prefix}_${safeProjectId}_${params.platform.id}_${uuidv4().slice(0, 6)}.mp4`
  );

  const inputHadAudio = await probeHasAudioStream(params.rawVideoWithoutLogoPath);

  const assertPlayableOutput = async (): Promise<number> => {
    const health = await probeOutputVideoHealth(finalVideoPath);
    if (!health.valid) {
      safeUnlinkInsideDir(finalVideoPath, [DIRS.generatedExports]);
      throw new Error(health.error || "Video MP4 xuất ra bị lỗi, không thể phát.");
    }
    if (inputHadAudio && !health.hasAudio) {
      safeUnlinkInsideDir(finalVideoPath, [DIRS.generatedExports]);
      throw new Error("Video MP4 xuất ra bị mất luồng âm thanh so với bản dựng gốc.");
    }
    return health.sizeBytes;
  };

  // Trường hợp người dùng không chọn ghép logo cho dự án này
  if (!params.logoOverlay.enabled || !params.logoOverlay.logoId) {
    fs.copyFileSync(params.rawVideoWithoutLogoPath, finalVideoPath);
    const fileSizeBytes = await assertPlayableOutput();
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
      fileSizeBytes,
      logoIntegrityReport: noLogoReport,
    };
  }

  const logo = await getLogoById(params.logoOverlay.logoId);
  if (!logo) {
    throw new Error("Logo đã chọn không tồn tại trong Kho Bảo Toàn Logo. Vui lòng chọn lại logo gốc.");
  }

  const safeWidth = clampEvenInt(params.platform.width, 128, 3840, 1080);
  const safeHeight = clampEvenInt(params.platform.height, 128, 3840, 1920);
  const placement = computeLockedLogoPlacement(
    logo,
    params.logoOverlay,
    safeWidth,
    safeHeight
  );

  const rw = Math.max(12, Math.round(clampFinite(placement.renderedWidth, 12, safeWidth, 120)));
  const rh = Math.max(12, Math.round(clampFinite(placement.renderedHeight, 12, safeHeight, 40)));
  const ox = Math.max(0, Math.round(clampFinite(placement.x, 0, Math.max(0, safeWidth - rw), 0)));
  const oy = Math.max(0, Math.round(clampFinite(placement.y, 0, Math.max(0, safeHeight - rh), 0)));
  const safePlacement = { x: ox, y: oy, renderedWidth: rw, renderedHeight: rh };

  // Lớp đồ họa riêng biệt: Giữ nguyên màu RGBA, độ trong suốt & tỷ lệ gốc bằng bộ lọc Lanczos chính xác cao
  const overlayFilter = `[1:v]format=rgba,scale=${rw}:${rh}:flags=lanczos[lg];[0:v][lg]overlay=${ox}:${oy}:format=auto[outv]`;

  try {
    await execFileAsync(
      ffmpegPath,
      [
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
      ],
      { timeout: FFMPEG_RENDER_TIMEOUT_MS, maxBuffer: FFMPEG_RENDER_MAX_BUFFER }
    );
  } catch (err) {
    safeUnlinkInsideDir(finalVideoPath, [DIRS.generatedExports]);
    throw err;
  }

  // Cổng kiểm định bắt buộc (đa khung hình đầu/giữa/cuối): Nếu logo bị sai lệch -> tự động xóa tệp lỗi và ném ngoại lệ chặn xuất!
  const logoIntegrityReport = await verifyLogoIntegrityAfterRender({
    logoId: logo.id,
    placement: safePlacement,
    videoWidth: safeWidth,
    videoHeight: safeHeight,
    rawVideoWithoutLogoPath: params.rawVideoWithoutLogoPath,
    finalVideoWithLogoPath: finalVideoPath,
  });

  // Kiểm tra sức khỏe tệp MP4 xuất ra (phát được, thời lượng > 0.3s, không mất âm thanh)
  const fileSizeBytes = await assertPlayableOutput();
  return {
    finalVideoPath,
    finalVideoUrl: toStoragePublicUrl(finalVideoPath),
    fileSizeBytes,
    logoIntegrityReport,
  };
}
