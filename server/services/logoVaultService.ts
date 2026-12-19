import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { v4 as uuidv4 } from "uuid";
import { DIRS, toStoragePublicUrl } from "../paths";
import { getLogoById, upsertLogo } from "../db";
import type {
  BrandLogo,
  LogoIntegrityReport,
  LogoOverlayConfig,
  LogoPositionPreset,
} from "../../shared/types";

const execFileAsync = promisify(execFile);

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const FFPROBE_TIMEOUT_MS = 15_000;
const FFPROBE_MAX_BUFFER = 5 * 1024 * 1024;

/**
 * Ngưỡng độ trung thực điểm ảnh khi kiểm định trên khung hình MP4 xuất ra:
 * - Khác với đối chiếu mã băm SHA-256 (khớp tuyệt đối 100% từng byte trên tệp logo gốc),
 *   video xuất ra được mã hóa lossy bằng H.264 với lấy mẫu màu con YUV420p (4:2:0) ở CRF 15.
 * - Quá trình chuyển RGB -> YUV420p -> RGB tất yếu gây sai số nhỏ ở biên sắc nét có độ tương phản cao
 *   (thực tế đo được trên khung hình hợp lệ đạt ~95%–98%, bài kiểm thử chuẩn đạt ~97.21%).
 * - Vì vậy đặt ngưỡng kép: trung bình toàn bộ khung lấy mẫu >= 92% VÀ từng khung hình
 *   (cả toàn hộp logo lẫn riêng vùng điểm ảnh có alpha > 0) đều phải >= 90%, đảm bảo phát hiện ngay
 *   nếu logo biến mất, lệch vị trí, sai màu hoặc bị biến dạng ở đầu/giữa/cuối video.
 */
const OVERALL_FIDELITY_THRESHOLD = 92;
const MIN_FRAME_FIDELITY_THRESHOLD = 90;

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

function sanitizeLogoId(rawId?: string): string {
  const cleaned = (rawId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return cleaned || `logo-${uuidv4().slice(0, 8)}`;
}

/**
 * Ngăn chặn các thẻ/thuộc tính nguy hiểm bên trong tệp SVG trước khi đưa vào sharp/librsvg.
 * Lưu ý: sharp/librsvg tắt tải tài nguyên mạng theo mặc định; lớp kiểm tra này bổ sung phòng vệ
 * chủ động chống script nhúng, foreignObject, thực thể XML ngoài (XXE), handler sự kiện và URL ngoài.
 */
function assertSafeSvgContent(buffer: Buffer): void {
  const text = buffer.toString("utf8");
  if (/<script\b/i.test(text)) {
    throw new Error("Tệp SVG không an toàn: chứa thẻ <script> bị cấm.");
  }
  if (/<foreignObject\b/i.test(text)) {
    throw new Error("Tệp SVG không an toàn: chứa thẻ <foreignObject> bị cấm.");
  }
  if (/<!ENTITY\b/i.test(text)) {
    throw new Error("Tệp SVG không an toàn: chứa khai báo <!ENTITY> bị cấm.");
  }
  if (/<[^>]*\bon[a-z]+\s*=/i.test(text)) {
    throw new Error("Tệp SVG không an toàn: chứa thuộc tính sự kiện thực thi.");
  }
  const hrefPattern = /\b(?:xlink:)?href\s*=\s*["']\s*([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefPattern.exec(text)) !== null) {
    const val = match[1].trim().toLowerCase();
    if (
      val.startsWith("javascript:") ||
      val.startsWith("vbscript:") ||
      val.startsWith("file:") ||
      val.startsWith("http://") ||
      val.startsWith("https://") ||
      val.startsWith("//") ||
      val.startsWith("data:text/html") ||
      val.startsWith("data:image/svg+xml")
    ) {
      throw new Error("Tệp SVG không an toàn: chứa liên kết tài nguyên ngoài hoặc URL bị cấm.");
    }
  }
}

async function probeVideoDurationSec(videoPath: string): Promise<number> {
  const probeBin = ffprobeStatic?.path;
  if (!probeBin || !fs.existsSync(videoPath)) return 0;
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
        videoPath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: FFPROBE_MAX_BUFFER }
    );
    const val = parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function round2(n: number): number {
  return Number(Math.max(0, n).toFixed(2));
}

function computeVerificationTimestamps(durationSec: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0.35) {
    return [0];
  }

  let rawTimestamps: number[];
  if (durationSec < 1.0) {
    const start = Math.min(0.15, durationSec * 0.15);
    const end = Math.max(0, durationSec - 0.15);
    rawTimestamps = [start, end];
  } else {
    const start = Math.min(0.3, durationSec * 0.1);
    const middle = durationSec * 0.5;
    const end = Math.max(0, durationSec - 0.4);
    rawTimestamps = [start, middle, end];
  }

  const unique: number[] = [];
  for (const ts of rawTimestamps.map(round2).sort((a, b) => a - b)) {
    if (unique.length === 0 || ts - unique[unique.length - 1] >= 0.08) {
      unique.push(ts);
    }
  }
  return unique.length > 0 ? unique : [0];
}

export class LogoIntegrityError extends Error {
  public readonly report: LogoIntegrityReport;
  constructor(message: string, report: LogoIntegrityReport) {
    super(message);
    this.name = "LogoIntegrityError";
    this.report = report;
  }
}

export function computeSha256(bufferOrPath: Buffer | string): string {
  const buf = Buffer.isBuffer(bufferOrPath) ? bufferOrPath : fs.readFileSync(bufferOrPath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function computeRgbaSignature(pngPath: string): Promise<string> {
  const { data, info } = await sharp(pngPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let aSum = 0;
  let visiblePixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    aSum += a;
    if (a > 10) {
      rSum += data[i];
      gSum += data[i + 1];
      bSum += data[i + 2];
      visiblePixels++;
    }
  }

  const totalPixels = Math.max(1, info.width * info.height);
  const avgR = visiblePixels > 0 ? Math.round(rSum / visiblePixels) : 0;
  const avgG = visiblePixels > 0 ? Math.round(gSum / visiblePixels) : 0;
  const avgB = visiblePixels > 0 ? Math.round(bSum / visiblePixels) : 0;
  const avgA = Math.round(aSum / totalPixels);

  return `RGBA(${avgR},${avgG},${avgB},A=${avgA})`;
}

/**
 * Lưu trữ file logo gốc độc lập vào Kho Bảo Toàn Logo (Logo Vault).
 * - Không chỉnh sửa màu sắc, biểu tượng, chữ hay tỷ lệ.
 * - Hỗ trợ PNG trong suốt, SVG vector, WebP, JPG.
 */
export async function registerOriginalLogo(params: {
  fileBuffer: Buffer;
  originalFilename: string;
  mimeType: string;
  name: string;
  brandName: string;
  defaultPosition?: LogoPositionPreset;
  defaultScalePercent?: number;
  fixedId?: string;
}): Promise<BrandLogo> {
  const id = sanitizeLogoId(params.fixedId);
  const extRaw = path.extname(params.originalFilename || "").toLowerCase();
  const isSvg =
    params.mimeType === "image/svg+xml" ||
    extRaw === ".svg" ||
    params.fileBuffer.subarray(0, 1024).toString("utf8").toLowerCase().includes("<svg");

  if (isSvg) {
    assertSafeSvgContent(params.fileBuffer);
  }

  const safeExt = isSvg
    ? ".svg"
    : [".png", ".webp", ".jpg", ".jpeg"].includes(extRaw)
    ? extRaw
    : ".png";

  const originalFilePath = path.join(DIRS.logosOriginals, `${id}_original${safeExt}`);
  const overlayReadyPngPath = path.join(DIRS.logosOverlayReady, `${id}_overlay_lossless.png`);

  if (
    !verifyPathInsideDir(originalFilePath, DIRS.logosOriginals) ||
    !verifyPathInsideDir(overlayReadyPngPath, DIRS.logosOverlayReady)
  ) {
    throw new Error("Đường dẫn lưu trữ logo không hợp lệ.");
  }

  try {
    fs.writeFileSync(originalFilePath, params.fileBuffer);

    const sha256Hash = computeSha256(originalFilePath);

    // Chuẩn bị tệp PNG RGBA lossless giữ nguyên 100% tỷ lệ gốc & kênh trong suốt cho bộ ghép lớp phủ FFmpeg
    if (isSvg) {
      await sharp(originalFilePath, { density: 300 })
        .png({ compressionLevel: 0 })
        .toFile(overlayReadyPngPath);
    } else if (safeExt === ".png") {
      // Sử dụng trực tiếp bản sao nguyên vẹn byte-for-byte của file PNG gốc!
      fs.copyFileSync(originalFilePath, overlayReadyPngPath);
    } else {
      await sharp(originalFilePath)
        .png({ compressionLevel: 0 })
        .toFile(overlayReadyPngPath);
    }

    const meta = await sharp(overlayReadyPngPath).metadata();
    const width = meta.width || 0;
    const height = meta.height || 0;
    if (width < 8 || height < 8) {
      throw new Error("Kích thước tệp logo không hợp lệ (tối thiểu 8 × 8 điểm ảnh).");
    }

    const aspectRatio = width / height;
    const hasAlpha = Boolean(meta.hasAlpha);
    const colorSignature = await computeRgbaSignature(overlayReadyPngPath);

    const logoRecord: BrandLogo = {
      id,
      name: params.name.trim() || "Logo thương hiệu",
      brandName: params.brandName.trim() || "Thương hiệu",
      originalFilename: params.originalFilename,
      mimeType: isSvg ? "image/svg+xml" : params.mimeType || "image/png",
      originalUrl: toStoragePublicUrl(originalFilePath),
      originalFilePath,
      overlayReadyPngPath,
      overlayReadyPngUrl: toStoragePublicUrl(overlayReadyPngPath),
      sha256Hash,
      width,
      height,
      aspectRatio,
      hasAlpha,
      colorSignature,
      defaultPosition: params.defaultPosition || "tren-phai",
      defaultScalePercent: Math.min(30, Math.max(5, params.defaultScalePercent ?? 14)),
      defaultMarginPercent: 4,
      createdAt: new Date().toISOString(),
    };

    return upsertLogo(logoRecord);
  } catch (err) {
    safeUnlinkInsideDir(originalFilePath, [DIRS.logosOriginals]);
    safeUnlinkInsideDir(overlayReadyPngPath, [DIRS.logosOverlayReady]);
    throw err;
  }
}

export interface ComputedLogoPlacement {
  x: number;
  y: number;
  renderedWidth: number;
  renderedHeight: number;
}

/**
 * Tính toán vị trí & kích thước lớp phủ logo trên khung hình video với TỶ LỆ KHÓA CỨNG 100%.
 * Đảm bảo logo nằm trọn trong khung hình, không bao giờ bị cắt (crop) hay kéo giãn.
 */
export function computeLockedLogoPlacement(
  logo: BrandLogo,
  config: LogoOverlayConfig,
  videoWidth: number,
  videoHeight: number
): ComputedLogoPlacement {
  const safeVideoW = Number.isFinite(videoWidth) && videoWidth > 0 ? Math.round(videoWidth) : 1080;
  const safeVideoH = Number.isFinite(videoHeight) && videoHeight > 0 ? Math.round(videoHeight) : 1920;
  const safeAspect =
    Number.isFinite(logo.aspectRatio) && logo.aspectRatio > 0
      ? logo.aspectRatio
      : logo.width > 0 && logo.height > 0
      ? logo.width / logo.height
      : 1;

  const rawScale = Number.isFinite(config.scalePercent)
    ? config.scalePercent
    : logo.defaultScalePercent || 14;
  const safeScalePercent = Math.min(30, Math.max(5, rawScale));
  const rawMargin = Number.isFinite(config.marginPercent) ? config.marginPercent : 4;
  const marginPx = Math.round(
    Math.min(safeVideoW, safeVideoH) * (Math.min(12, Math.max(1, rawMargin)) / 100)
  );

  // Chiều rộng tính theo tỷ lệ khung chuẩn, sau đó khóa cứng chiều cao theo đúng aspectRatio gốc
  const referenceSpan = Math.min(safeVideoW, safeVideoH);
  let renderedWidth = Math.max(24, Math.round((referenceSpan * safeScalePercent) / 100));
  // Chẵn hóa pixel để tránh sai số chroma YUV420 của bộ mã hóa video nhưng vẫn giữ khóa tỷ lệ
  if (renderedWidth % 2 !== 0) renderedWidth += 1;

  let renderedHeight = Math.max(12, Math.round(renderedWidth / safeAspect));

  // Nếu logo quá cao vượt quá 35% chiều cao video, thu đồng tỷ lệ cả rộng lẫn cao
  const maxAllowedHeight = Math.floor(safeVideoH * 0.35);
  if (renderedHeight > maxAllowedHeight) {
    renderedHeight = maxAllowedHeight;
    renderedWidth = Math.max(16, Math.round(renderedHeight * safeAspect));
  }

  let x = marginPx;
  let y = marginPx;

  switch (config.position) {
    case "tren-trai":
      x = marginPx;
      y = marginPx;
      break;
    case "tren-phai":
      x = safeVideoW - renderedWidth - marginPx;
      y = marginPx;
      break;
    case "duoi-trai":
      x = marginPx;
      y = safeVideoH - renderedHeight - marginPx;
      break;
    case "duoi-phai":
      x = safeVideoW - renderedWidth - marginPx;
      y = safeVideoH - renderedHeight - marginPx;
      break;
    case "tuy-chinh": {
      const maxX = Math.max(0, safeVideoW - renderedWidth);
      const maxY = Math.max(0, safeVideoH - renderedHeight);
      const rawPctX = Number.isFinite(config.customXPercent) ? config.customXPercent : 82;
      const rawPctY = Number.isFinite(config.customYPercent) ? config.customYPercent : 6;
      const pctX = Math.min(100, Math.max(0, rawPctX));
      const pctY = Math.min(100, Math.max(0, rawPctY));
      x = Math.round((maxX * pctX) / 100);
      y = Math.round((maxY * pctY) / 100);
      break;
    }
  }

  // Kẹp biên an toàn tuyệt đối để không bao giờ bị crop mất dù chỉ 1 pixel
  x = Math.max(0, Math.min(safeVideoW - renderedWidth, x));
  y = Math.max(0, Math.min(safeVideoH - renderedHeight, y));

  return { x, y, renderedWidth, renderedHeight };
}

async function extractVideoFramePng(videoPath: string, timestampSec: number, outPngPath: string): Promise<void> {
  if (!ffmpegPath) {
    throw new Error("Không tìm thấy bộ xử lý hình ảnh FFmpeg trên máy chủ.");
  }
  const safeTs = Math.max(0, Number.isFinite(timestampSec) ? timestampSec : 0);
  // Hybrid seeking: tua nhanh đến trước mốc 2s rồi tua chính xác từng khung hình
  // giúp đối chiếu ĐÚNG CÙNG 1 khung hình giữa video gốc & video sau ghép kể cả khác preset mã hóa.
  const preSeek = Math.max(0, safeTs - 2);
  const postSeek = Math.max(0, safeTs - preSeek);

  await execFileAsync(
    ffmpegPath,
    [
      "-y",
      "-ss",
      preSeek.toFixed(2),
      "-i",
      videoPath,
      "-ss",
      postSeek.toFixed(2),
      "-frames:v",
      "1",
      "-update",
      "1",
      "-pix_fmt",
      "rgba",
      outPngPath,
    ],
    { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: FFMPEG_MAX_BUFFER }
  );

  if (!fs.existsSync(outPngPath) || fs.statSync(outPngPath).size === 0) {
    throw new Error(`Không thể trích xuất khung hình kiểm định tại mốc ${safeTs.toFixed(2)}s.`);
  }
}

/**
 * Cổng Kiểm Định Bảo Toàn Logo Sau Khi Dựng Video (Mục VI - Yêu cầu 8 & 9):
 * 1. Đối chiếu mã băm SHA-256 của tệp logo gốc và xác minh tính hợp lệ của tệp PNG lớp phủ.
 * 2. Kiểm tra sai lệch tỷ lệ rộng/cao (khóa tỷ lệ tuyệt đối, chỉ cho phép sai số làm tròn pixel <= 1.2%).
 * 3. Kiểm tra vùng hiển thị nằm trọn trong khung hình (không bị crop mất chi tiết).
 * 4. Trích xuất 3 khung hình dọc theo thời lượng video (đầu ~10%, giữa ~50%, cuối ~90%)
 *    trước và sau khi ghép lớp phủ logo, tính độ trung thực toàn hộp & riêng vùng điểm ảnh logo (alpha > 0).
 * 5. Báo cáo điểm trung thực THẤP NHẤT (`minScore`) để chặn ngay nếu logo biến mất/lệch ở bất kỳ đoạn nào.
 * 6. Nếu phát hiện biến dạng hoặc sai lệch -> CHẶN XUẤT VIDEO (throw LogoIntegrityError).
 */
export async function verifyLogoIntegrityAfterRender(params: {
  logoId: string;
  placement: ComputedLogoPlacement;
  videoWidth: number;
  videoHeight: number;
  rawVideoWithoutLogoPath: string;
  finalVideoWithLogoPath: string;
  durationSec?: number;
}): Promise<LogoIntegrityReport> {
  const logo = getLogoById(params.logoId);
  if (!logo) {
    throw new Error("Không tìm thấy hồ sơ logo gốc trong kho bảo toàn.");
  }

  if (!fs.existsSync(logo.originalFilePath) || !fs.existsSync(logo.overlayReadyPngPath)) {
    throw new Error("Tệp logo gốc bị thiếu trên máy chủ lưu trữ. Yêu cầu tải lại logo gốc.");
  }
  if (!fs.existsSync(params.rawVideoWithoutLogoPath) || !fs.existsSync(params.finalVideoWithLogoPath)) {
    throw new Error("Không tìm thấy tệp video để thực hiện kiểm định bảo toàn logo.");
  }

  // 1. Kiểm tra mã băm SHA-256 tệp gốc & xác minh tệp PNG lớp phủ đọc được đúng chuẩn
  const currentDiskSha256 = computeSha256(logo.originalFilePath);
  const hashMatched = currentDiskSha256 === logo.sha256Hash;

  let overlayPngReadable = false;
  try {
    const overlayMeta = await sharp(logo.overlayReadyPngPath).metadata();
    overlayPngReadable =
      overlayMeta.format === "png" &&
      (overlayMeta.width || 0) === logo.width &&
      (overlayMeta.height || 0) === logo.height;
  } catch {
    overlayPngReadable = false;
  }

  // 2. Kiểm tra tỷ lệ khung hình khóa cứng
  const { x, y, renderedWidth, renderedHeight } = params.placement;
  const renderedAspectRatio = renderedHeight > 0 ? renderedWidth / renderedHeight : 0;
  const aspectRatioDeviationPercent =
    logo.aspectRatio > 0
      ? (Math.abs(renderedAspectRatio - logo.aspectRatio) / logo.aspectRatio) * 100
      : 100;

  // Cho phép sai số làm tròn số nguyên pixel tối đa (1 / minDim * 100 + 0.6%)
  const minDim = Math.max(1, Math.min(renderedWidth, renderedHeight));
  const maxRoundingTolerancePercent = (1 / minDim) * 100 + 0.6;
  const aspectOk =
    Number.isFinite(aspectRatioDeviationPercent) &&
    aspectRatioDeviationPercent <= maxRoundingTolerancePercent;

  // 3. Kiểm tra không bị crop ngoài biên khung hình
  const withinFrameBounds =
    x >= 0 &&
    y >= 0 &&
    renderedWidth >= 12 &&
    renderedHeight >= 12 &&
    x + renderedWidth <= params.videoWidth &&
    y + renderedHeight <= params.videoHeight;

  // 4. Kiểm tra độ trung thực điểm ảnh đa khung hình (đầu, giữa, cuối) trên MP4 xuất ra
  const probedDuration =
    params.durationSec && Number.isFinite(params.durationSec) && params.durationSec > 0
      ? params.durationSec
      : await probeVideoDurationSec(params.finalVideoWithLogoPath);
  const sampleTimestamps = computeVerificationTimestamps(probedDuration);

  const checkId = uuidv4().slice(0, 8);
  const tempFiles: string[] = [];

  interface FrameCheckResult {
    timestampSec: number;
    fullScore: number;
    opaqueScore: number;
    frameScore: number;
  }

  const frameResults: FrameCheckResult[] = [];
  let framesInBounds = withinFrameBounds;

  try {
    if (overlayPngReadable && withinFrameBounds) {
      const resizedOriginalLogo = await sharp(logo.overlayReadyPngPath)
        .resize(renderedWidth, renderedHeight, { fit: "fill", kernel: sharp.kernel.lanczos3 })
        .ensureAlpha()
        .raw()
        .toBuffer();

      for (let idx = 0; idx < sampleTimestamps.length; idx++) {
        const ts = sampleTimestamps[idx];
        const rawFramePng = path.join(DIRS.logosVerification, `check_${checkId}_${idx}_raw.png`);
        const finalFramePng = path.join(DIRS.logosVerification, `check_${checkId}_${idx}_final.png`);
        tempFiles.push(rawFramePng, finalFramePng);

        await extractVideoFramePng(params.rawVideoWithoutLogoPath, ts, rawFramePng);
        await extractVideoFramePng(params.finalVideoWithLogoPath, ts, finalFramePng);

        const [rawMeta, finalMeta] = await Promise.all([
          sharp(rawFramePng).metadata(),
          sharp(finalFramePng).metadata(),
        ]);

        const rawW = rawMeta.width || 0;
        const rawH = rawMeta.height || 0;
        const finalW = finalMeta.width || 0;
        const finalH = finalMeta.height || 0;

        if (
          x + renderedWidth > rawW ||
          y + renderedHeight > rawH ||
          x + renderedWidth > finalW ||
          y + renderedHeight > finalH
        ) {
          framesInBounds = false;
          frameResults.push({
            timestampSec: ts,
            fullScore: 0,
            opaqueScore: 0,
            frameScore: 0,
          });
          continue;
        }

        const [bgCrop, actualCrop] = await Promise.all([
          sharp(rawFramePng)
            .extract({ left: x, top: y, width: renderedWidth, height: renderedHeight })
            .ensureAlpha()
            .raw()
            .toBuffer(),
          sharp(finalFramePng)
            .extract({ left: x, top: y, width: renderedWidth, height: renderedHeight })
            .ensureAlpha()
            .raw()
            .toBuffer(),
        ]);

        let totalChannelDiff = 0;
        let channelCount = 0;
        let opaqueChannelDiff = 0;
        let opaqueChannelCount = 0;

        for (let i = 0; i < actualCrop.length; i += 4) {
          const alphaByte = resizedOriginalLogo[i + 3];
          const alpha = alphaByte / 255;
          const expectedR = Math.round(resizedOriginalLogo[i] * alpha + bgCrop[i] * (1 - alpha));
          const expectedG = Math.round(resizedOriginalLogo[i + 1] * alpha + bgCrop[i + 1] * (1 - alpha));
          const expectedB = Math.round(resizedOriginalLogo[i + 2] * alpha + bgCrop[i + 2] * (1 - alpha));

          const dR = Math.abs(actualCrop[i] - expectedR);
          const dG = Math.abs(actualCrop[i + 1] - expectedG);
          const dB = Math.abs(actualCrop[i + 2] - expectedB);

          totalChannelDiff += dR + dG + dB;
          channelCount += 3;

          // Kiểm tra riêng vùng điểm ảnh logo thực sự hiển thị (alpha >= 64) để nền trong suốt không thổi phồng điểm
          if (alphaByte >= 64) {
            opaqueChannelDiff += dR + dG + dB;
            opaqueChannelCount += 3;
          }
        }

        const fullMae = channelCount > 0 ? totalChannelDiff / channelCount : 255;
        const fullScore = Number(Math.max(0, 100 - (fullMae / 255) * 100).toFixed(2));

        const opaqueScore =
          opaqueChannelCount > 0
            ? Number(Math.max(0, 100 - (opaqueChannelDiff / opaqueChannelCount / 255) * 100).toFixed(2))
            : 0;

        const frameScore = opaqueChannelCount > 0 ? Math.min(fullScore, opaqueScore) : 0;

        frameResults.push({
          timestampSec: ts,
          fullScore,
          opaqueScore,
          frameScore,
        });
      }
    }
  } finally {
    for (const tmp of tempFiles) {
      safeUnlinkInsideDir(tmp, [DIRS.logosVerification]);
    }
  }

  const hasFrameResults = frameResults.length > 0;
  const minFrameScore = hasFrameResults
    ? Math.min(...frameResults.map((r) => r.frameScore))
    : 0;
  const minOpaqueScore = hasFrameResults
    ? Math.min(...frameResults.map((r) => r.opaqueScore))
    : 0;
  const avgFrameScore = hasFrameResults
    ? Number(
        (
          frameResults.reduce((sum, r) => sum + r.frameScore, 0) / frameResults.length
        ).toFixed(2)
      )
    : 0;

  // Báo cáo điểm THẤP NHẤT làm pixelFidelityScore để phát hiện mọi sai lệch ở đầu/giữa/cuối video
  const pixelFidelityScore = Number(minFrameScore.toFixed(2));

  const fidelityOk =
    hasFrameResults &&
    avgFrameScore >= OVERALL_FIDELITY_THRESHOLD &&
    minFrameScore >= MIN_FRAME_FIDELITY_THRESHOLD &&
    minOpaqueScore >= MIN_FRAME_FIDELITY_THRESHOLD;

  const frameBreakdownText = frameResults
    .map(
      (r) =>
        `${r.timestampSec.toFixed(2)}s: ${r.frameScore.toFixed(2)}% (toàn khung ${r.fullScore.toFixed(
          2
        )}%, vùng logo ${r.opaqueScore.toFixed(2)}%)`
    )
    .join("; ");

  const verified = hashMatched && overlayPngReadable && aspectOk && framesInBounds && fidelityOk;

  const report: LogoIntegrityReport = {
    verified,
    checkedAt: new Date().toISOString(),
    originalSha256: logo.sha256Hash,
    usedFileSha256: currentDiskSha256,
    hashMatched,
    originalWidth: logo.width,
    originalHeight: logo.height,
    renderedWidth,
    renderedHeight,
    originalAspectRatio: Number(logo.aspectRatio.toFixed(4)),
    renderedAspectRatio: Number(renderedAspectRatio.toFixed(4)),
    aspectRatioDeviationPercent: Number(aspectRatioDeviationPercent.toFixed(3)),
    withinFrameBounds: framesInBounds,
    pixelFidelityScore,
    alphaPreserved: logo.hasAlpha,
    blockedExport: !verified,
    message: verified
      ? `Đạt chuẩn Bảo toàn Logo gốc 100%: Mã SHA-256 trùng khớp, PNG lớp phủ hợp lệ, khóa cứng tỷ lệ ${logo.width}×${logo.height}, độ trung thực thấp nhất ${pixelFidelityScore}% (TB ${avgFrameScore}%) qua ${frameResults.length} khung [${frameBreakdownText}].`
      : `CẢNH BÁO VI PHẠM BẢO TOÀN LOGO: Phát hiện sai lệch (SHA-256=${hashMatched}, PNG=${overlayPngReadable}, Tỷ lệ=${aspectOk}, Khung an toàn=${framesInBounds}, Độ trung thực thấp nhất=${pixelFidelityScore}%, TB=${avgFrameScore}%, Chi tiết=[${frameBreakdownText || "không có dữ liệu khung hình"}]). Đã chặn xuất video, yêu cầu xử lý lại!`,
  };

  if (!verified) {
    safeUnlinkInsideDir(params.finalVideoWithLogoPath, [
      DIRS.generatedExports,
      DIRS.temp,
      DIRS.logosVerification,
    ]);
    throw new LogoIntegrityError(report.message, report);
  }

  return report;
}
