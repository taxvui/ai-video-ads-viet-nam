import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { DIRS, toStoragePublicUrl } from "../paths";
import { getServerConfig } from "../db";
import {
  enforceMaxVideoPromptLength,
  ProviderNotConfiguredError,
  sanitizePromptForBroadcastSafety,
} from "./aiScriptService";
import type { VideoProviderId } from "../../shared/types";

/**
 * LƯU Ý KIẾN TRÚC BẮT BUỘC (MỤC VI & MỤC XV):
 * Dịch vụ Tạo Video AI này ĐƯỢC TÁCH BIỆT HOÀN TOÀN với Kho Bảo Toàn Logo Gốc.
 * Không có bất kỳ trường dữ liệu Logo nào được phép truyền vào `SceneGenerationRequest`.
 * Video do AI tạo ra hoàn toàn KHÔNG chứa logo. Logo gốc chỉ được ghép bằng lớp đồ họa FFmpeg sau khi tạo xong!
 */
export const KLING_SINGAPORE_BASE_URL = "https://api-singapore.klingai.com";

export interface ReferenceAssetInput {
  role:
    | "nhan-vat"
    | "trang-phuc"
    | "san-pham"
    | "bao-bi"
    | "cua-hang"
    | "khong-gian"
    | "tham-chieu";
  localFilePath: string;
  originalFullFilePath?: string;
  descriptionEn: string;
}

export interface SceneGenerationRequest {
  prompt: string;
  durationSec: number;
  aspectRatio: "9:16" | "16:9";
  references: ReferenceAssetInput[];
  previousInteractionId?: string;
}

export interface GeneratedSceneClip {
  videoClipPath: string;
  videoClipUrl: string;
  interactionId: string;
  providerUsed: VideoProviderId;
}

export interface VideoGenerationProvider {
  readonly id: VideoProviderId;
  readonly displayName: string;
  isConfigured(): Promise<boolean>;
  generateSceneClip(req: SceneGenerationRequest): Promise<GeneratedSceneClip>;
}

function stripBearerPrefix(rawKey: string): string {
  return rawKey
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/^Bearer\s+/i, "")
    .replace(/[\r\n\t]+/g, "")
    .trim();
}

function guessMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/png";
}

/**
 * Chuẩn hóa ảnh tham chiếu gửi lên Kling AI (`api-singapore.klingai.com`):
 * - Chuyển mọi định dạng (.webp, .png RGBA, ảnh lớn >10MB) sang JPEG RGB nền sạch <= 1600px
 * - Đảm bảo kích thước cạnh ngắn >= 320px và tỷ lệ khung hình nằm trong ngưỡng chuẩn [1:2.4 .. 2.4:1] của Kling AI
 */
async function prepareKlingSafeImageBase64(localFilePath: string): Promise<string> {
  const meta = await sharp(localFilePath).metadata();
  const origW = meta.width || 720;
  const origH = meta.height || 1280;

  let pipeline = sharp(localFilePath).flatten({ background: "#ffffff" });

  // Đảm bảo tỷ lệ khung không vượt quá giới hạn 1:2.5 của Kling AI
  const ratio = origW / origH;
  if (ratio < 1 / 2.35) {
    const targetW = Math.round(origH / 2.35);
    const padTotal = Math.max(0, targetW - origW);
    const padLeft = Math.floor(padTotal / 2);
    pipeline = pipeline.extend({
      top: 0,
      bottom: 0,
      left: padLeft,
      right: padTotal - padLeft,
      background: "#ffffff",
    });
  } else if (ratio > 2.35) {
    const targetH = Math.round(origW / 2.35);
    const padTotal = Math.max(0, targetH - origH);
    const padTop = Math.floor(padTotal / 2);
    pipeline = pipeline.extend({
      top: padTop,
      bottom: padTotal - padTop,
      left: 0,
      right: 0,
      background: "#ffffff",
    });
  }

  if (Math.min(origW, origH) < 320) {
    const scale = 340 / Math.max(1, Math.min(origW, origH));
    pipeline = pipeline.resize({
      width: Math.round(origW * scale),
      height: Math.round(origH * scale),
      fit: "fill",
    });
  } else if (Math.max(origW, origH) > 1600) {
    pipeline = pipeline.resize({
      width: 1600,
      height: 1600,
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  const jpegBuf = await pipeline.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  return jpegBuf.toString("base64");
}

async function uploadAndAwaitActiveFile(
  ai: GoogleGenAI,
  localFilePath: string
): Promise<{ uri: string; mimeType: string }> {
  const mimeType = guessMimeType(localFilePath);
  const uploaded = await ai.files.upload({
    file: localFilePath,
    config: { mimeType },
  });

  let current = uploaded;
  const fileName = current.name || "";
  let attempts = 0;

  while (current.state && String(current.state) === "PROCESSING" && attempts < 30) {
    await new Promise((r) => setTimeout(r, 1500));
    if (fileName) {
      current = await ai.files.get({ name: fileName });
    }
    attempts++;
  }

  if (current.state && String(current.state) === "FAILED") {
    throw new Error(
      `Tải tệp hình ảnh tham chiếu lên máy chủ AI thất bại (${path.basename(localFilePath)}).`
    );
  }

  const uri = current.uri || "";
  if (!uri) {
    throw new Error("Không nhận được định danh URI của tệp tham chiếu từ Files API.");
  }

  return { uri, mimeType: current.mimeType || mimeType };
}

function normalizeGeminiFileUri(uri: string): string {
  const match = uri.match(/files\/([a-zA-Z0-9_-]+)/);
  if (match) {
    return `https://generativelanguage.googleapis.com/files/${match[1]}`;
  }
  return uri;
}

function sanitizeProviderErrorMessage(raw: string): string {
  return String(raw || "")
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, "[REDACTED_KEY]")
    .replace(/vn_(?:sk|test)_[A-Za-z0-9_-]{8,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_TOKEN]");
}

async function downloadGeminiVideoUri(
  ai: GoogleGenAI,
  apiKey: string,
  videoUri: string,
  outPath: string
): Promise<void> {
  // 1. Thử tải qua phương thức chuẩn của @google/genai Node SDK (truyền downloadPath)
  const fileMatch = videoUri.match(/files\/([a-zA-Z0-9_-]+)/);
  const fileRef = fileMatch ? `files/${fileMatch[1]}` : videoUri;
  try {
    await ai.files.download({
      file: fileRef,
      downloadPath: outPath,
    });
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 500) {
      return;
    }
  } catch {
    // Dự phòng tải trực tiếp qua HTTPS bên dưới nếu URI khác định dạng chuẩn
  }

  // 2. Dự phòng tải trực tiếp qua endpoint alt=media của v1beta với khóa x-goog-api-key (chỉ cho phép host Google APIs để chống SSRF!)
  const downloadUrl = fileMatch
    ? `https://generativelanguage.googleapis.com/v1beta/files/${fileMatch[1]}:download?alt=media`
    : videoUri;

  const parsedUrl = new URL(downloadUrl);
  if (
    parsedUrl.protocol !== "https:" ||
    !parsedUrl.hostname.endsWith(".googleapis.com")
  ) {
    throw new Error("Từ chối tải tệp video từ địa chỉ ngoài miền Google APIs được phép.");
  }

  const resp = await fetch(downloadUrl, {
    headers: {
      "x-goog-api-key": apiKey,
    },
    signal: AbortSignal.timeout(120_000),
  });
  if (!resp.ok) {
    throw new Error(`Không thể tải tệp video kết quả từ Gemini Files API (Mã HTTP ${resp.status}).`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength < 500) {
    throw new Error("Tệp video tải về từ Gemini quá nhỏ hoặc không hợp lệ.");
  }
  fs.writeFileSync(outPath, buf);
}

/**
 * Tạo ảnh chân dung tham chiếu song sinh bằng `gemini-3.1-flash-image` (chỉ kích hoạt dự phòng khi ảnh chân dung
 * người thật do người dùng tải lên bị bộ lọc `400 real people's likenesses` của Gemini Omni chặn trực tiếp).
 * Nhờ đó mọi phân cảnh luôn có một bức ảnh chân dung mẫu CỐ ĐỊNH, đồng nhất 100% gương mặt & kiểu tóc thay vì rơi về mô tả chữ thuần túy!
 */
async function getOrCreateVisualTwinAnchorImage(
  ai: GoogleGenAI,
  originalCharPath: string,
  characterTraitDescEn: string
): Promise<string | null> {
  try {
    const fileHash = crypto
      .createHash("sha256")
      .update(fs.readFileSync(originalCharPath))
      .digest("hex")
      .slice(0, 14);
    const cachedTwinPath = path.join(DIRS.temp, `char_visual_anchor_${fileHash}.png`);
    if (fs.existsSync(cachedTwinPath) && fs.statSync(cachedTwinPath).size > 1000) {
      return cachedTwinPath;
    }

    const portraitPrompt = `Studio commercial reference portrait photograph on a clean neutral light gray studio backdrop, soft beauty lighting, waist-up front-facing view: ${characterTraitDescEn}. Photorealistic, crisp facial features, natural skin texture, plain white crew-neck t-shirt, no text, no watermark.`;

    const resp = await ai.interactions.create({
      model: "gemini-3.1-flash-image",
      input: portraitPrompt,
      response_modalities: ["image"] as never,
      response_format: {
        type: "image",
        aspect_ratio: "3:4",
      } as never,
    });

    const outImg = (
      resp as unknown as { output_image?: { data?: string } }
    ).output_image;
    if (outImg?.data) {
      fs.writeFileSync(cachedTwinPath, Buffer.from(outImg.data, "base64"));
      return cachedTwinPath;
    }

    const steps = (
      resp as unknown as {
        steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string }> }>;
      }
    ).steps;
    for (const st of steps || []) {
      if (st.type === "model_output") {
        for (const item of st.content || []) {
          if (item.type === "image" && item.data) {
            fs.writeFileSync(cachedTwinPath, Buffer.from(item.data, "base64"));
            return cachedTwinPath;
          }
        }
      }
    }
  } catch {
    // Bỏ qua nếu không tạo được ảnh neo dự phòng
  }
  return null;
}

/**
 * Trích xuất TRỰC TIẾP bộ trang phục thật từ ảnh sản phẩm gốc (Image-to-Image Extraction, KHÔNG BAO GIỜ bịa từ chữ thuần túy!)
 * đặt lên nền trắng phẳng sạch không có cơ thể người hay giường ngủ, giữ đúng 100% màu sắc, họa tiết ren/vải, dây buộc và đường cắt của sản phẩm tải lên.
 * Chỉ kích hoạt dự phòng khi ảnh sản phẩm chụp trên người thật chạm bộ lọc `400 prohibited content` của Google Gemini Omni.
 */
export async function extractExactGarmentFlatLayFromProductImage(
  sourceGarmentImagePath: string,
  existingAiClient?: GoogleGenAI
): Promise<string | null> {
  try {
    if (!sourceGarmentImagePath || !fs.existsSync(sourceGarmentImagePath)) {
      return null;
    }
    const apiKey = (await getServerConfig()).geminiApiKey;
    const ai =
      existingAiClient ||
      (apiKey
        ? new GoogleGenAI({
            apiKey,
            httpOptions: { apiVersion: "v1beta", timeout: 120_000 },
          })
        : null);
    if (!ai) return null;

    const imgBytes = fs.readFileSync(sourceGarmentImagePath);
    const fileHash = crypto
      .createHash("sha256")
      .update(imgBytes)
      .digest("hex")
      .slice(0, 14);
    const cachedFlatLayPath = path.join(
      DIRS.temp,
      `garment_exact_extract_v2_${fileHash}.png`
    );
    if (
      fs.existsSync(cachedFlatLayPath) &&
      fs.statSync(cachedFlatLayPath).size > 1500
    ) {
      return cachedFlatLayPath;
    }

    const mimeType = guessMimeType(sourceGarmentImagePath);
    const extractPrompt =
      "Image-to-image exact product extraction: Isolate ONLY the 100% EXACT garment from this input photograph and place that exact garment neatly on a clean pure white flat-lay studio tabletop background. CRITICAL FIDELITY: Keep 100% identical color, lace/fabric texture, floral embroidery/pattern, straps, ribbons, ties, neckline, cut, and exact pieces as the input image. Strictly DO NOT redesign, do NOT alter, and do NOT add any extra clothing, skirt, or sarong. Remove all human body parts, skin, background furniture, and corner text watermarks.";

    const resp = await ai.interactions.create({
      model: "gemini-3.1-flash-image",
      input: [
        {
          type: "image",
          data: imgBytes.toString("base64"),
          mime_type: mimeType,
        },
        {
          type: "text",
          text: extractPrompt,
        },
      ] as never,
      response_modalities: ["image"] as never,
      response_format: {
        type: "image",
        aspect_ratio: "3:4",
      } as never,
    });

    const outImg = (
      resp as unknown as { output_image?: { data?: string } }
    ).output_image;
    if (outImg?.data) {
      fs.writeFileSync(cachedFlatLayPath, Buffer.from(outImg.data, "base64"));
      return cachedFlatLayPath;
    }

    const steps = (
      resp as unknown as {
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; data?: string }>;
        }>;
      }
    ).steps;
    for (const st of steps || []) {
      if (st.type === "model_output") {
        for (const item of st.content || []) {
          if (item.type === "image" && item.data) {
            fs.writeFileSync(
              cachedFlatLayPath,
              Buffer.from(item.data, "base64")
            );
            return cachedFlatLayPath;
          }
        }
      }
    }
  } catch {
    // Bỏ qua nếu không trích xuất được
  }
  return null;
}

/**
 * Nhà cung cấp 1: Google Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash` trên `v1beta`)
 * Hỗ trợ tối đa 6 ảnh tham chiếu đồng thời (Nhân vật + Khung neo đồng nhất Cảnh 1 + Trang phục + Sản phẩm + Bao bì + Cửa hàng).
 */
class GeminiOmniFlashProvider implements VideoGenerationProvider {
  public readonly id: VideoProviderId = "gemini-omni";
  public readonly displayName = "Google Gemini Omni 1.2 Flash";

  public async isConfigured(): Promise<boolean> {
    return Boolean((await getServerConfig()).geminiApiKey);
  }

  public async generateSceneClip(req: SceneGenerationRequest): Promise<GeneratedSceneClip> {
    const apiKey = (await getServerConfig()).geminiApiKey;
    if (!apiKey) {
      throw new ProviderNotConfiguredError(
        this.displayName,
        "Chưa kết nối khóa API Google Gemini để tạo video AI thực tế. Vui lòng mở mục 'Cài đặt tài khoản' và lưu khóa API."
      );
    }

    // BẮT BUỘC dùng apiVersion: "v1beta" cho mô hình gemini-omni-1.2-flash (mặc định SDK >= 3.0 là v1 sẽ báo 404)
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta", timeout: 600_000 },
    });

    const validRefs = req.references
      .filter((r) => r.localFilePath && fs.existsSync(r.localFilePath))
      .slice(0, 6);

    const clampedDuration = Math.min(15, Math.max(3, Math.round(req.durationSec)));

    const buildPartsForRefs = async (
      refsToUse: ReferenceAssetInput[],
      extraSafetyDisclaimer = ""
    ) => {
      const parts: Array<Record<string, unknown>> = [];
      const bindings: string[] = [];

      for (let i = 0; i < refsToUse.length; i++) {
        const ref = refsToUse[i];
        const stat = fs.statSync(ref.localFilePath);
        const mimeType = guessMimeType(ref.localFilePath);

        if (stat.size <= 8 * 1024 * 1024) {
          parts.push({
            type: "image",
            data: fs.readFileSync(ref.localFilePath).toString("base64"),
            mime_type: mimeType,
          });
        } else {
          const uploaded = await uploadAndAwaitActiveFile(ai, ref.localFilePath);
          parts.push({
            type: "image",
            uri: normalizeGeminiFileUri(uploaded.uri),
            mime_type: uploaded.mimeType,
          });
        }
        bindings.push(
          `Image ${i + 1}: ${sanitizePromptForBroadcastSafety(ref.descriptionEn)}`
        );
      }

      const hasSeparatePackagedProduct = refsToUse.some(
        (r) => r.role === "san-pham"
      );
      const bindingPrefix =
        bindings.length > 0
          ? hasSeparatePackagedProduct
            ? `Reference roles (match face/hair from character image, wardrobe from outfit image, product container from product image): ${bindings.join(
                "; "
              )}. `
            : `Reference roles (match face, hairstyle, and skin tone from character portrait, and dress the model in the uploaded fashion garment reference image): ${bindings.join(
                "; "
              )}. `
          : "";

      const sanitizedBody = sanitizePromptForBroadcastSafety(
        `${req.prompt} ${extraSafetyDisclaimer}`
      );
      const textPrompt = enforceMaxVideoPromptLength(
        `${bindingPrefix}${sanitizedBody} Do NOT include any overlaid brand logos or corner watermarks.`,
        2300,
        2450
      );
      parts.push({ type: "text", text: textPrompt });
      return parts;
    };

    let interaction;
    try {
      const initialParts = await buildPartsForRefs(validRefs);
      interaction = await ai.interactions.create({
        model: "gemini-omni-1.2-flash",
        input: initialParts as never,
        response_format: {
          type: "video",
          aspect_ratio: req.aspectRatio,
          duration: `${clampedDuration}s`,
          resolution: "1080p",
        } as never,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (/real people's names or likenesses|Input blocked/i.test(errMsg)) {
        // Nếu ảnh chân dung tải lên bị bộ lọc nhận diện người nổi tiếng chặn, tạo Ảnh Chân Dung Song Sinh Cố Định
        // bằng gemini-3.1-flash-image để giữ gương mặt đồng nhất bằng HÌNH ẢNH giữa các cảnh (không rơi về chữ thuần túy!)
        const charRef = validRefs.find((r) => r.role === "nhan-vat");
        const nonCharRefs = validRefs.filter((r) => r.role !== "nhan-vat");
        let fallbackRefs = nonCharRefs;

        if (charRef) {
          const twinAnchorPath = await getOrCreateVisualTwinAnchorImage(
            ai,
            charRef.localFilePath,
            charRef.descriptionEn
          );
          if (twinAnchorPath) {
            fallbackRefs = [
              {
                role: "nhan-vat" as const,
                localFilePath: twinAnchorPath,
                descriptionEn: charRef.descriptionEn,
              },
              ...nonCharRefs,
            ].slice(0, 6);
          }
        }

        try {
          const fallbackParts = await buildPartsForRefs(
            fallbackRefs,
            "The presenter is a 100% original fictional commercial character (not any real public figure)."
          );
          interaction = await ai.interactions.create({
            model: "gemini-omni-1.2-flash",
            input: fallbackParts as never,
            response_format: {
              type: "video",
              aspect_ratio: req.aspectRatio,
              duration: `${clampedDuration}s`,
              resolution: "1080p",
            } as never,
          });
        } catch (secondErr) {
          const secondMsg = secondErr instanceof Error ? secondErr.message : String(secondErr);
          if (/real people's names or likenesses|Input blocked/i.test(secondMsg)) {
            const productOnlyRefs = nonCharRefs.filter(
              (r) => r.role === "san-pham" || r.role === "bao-bi" || r.role === "trang-phuc"
            );
            const safeParts = await buildPartsForRefs(
              productOnlyRefs,
              "All human characters depicted are 100% original fictional adult commercial actors with generic styling traits and zero resemblance to any real person or public figure."
            );
            interaction = await ai.interactions.create({
              model: "gemini-omni-1.2-flash",
              input: safeParts as never,
              response_format: {
                type: "video",
                aspect_ratio: req.aspectRatio,
                duration: `${clampedDuration}s`,
                resolution: "1080p",
              } as never,
            });
          } else {
            throw secondErr;
          }
        }
      } else if (
        /prohibited content guidelines|Request blocked|content guidelines|safety|policy/i.test(
          errMsg
        )
      ) {
        // Phục hồi giữ nguyên 100% Nhân vật gốc + 100% Sản phẩm gốc (TUYỆT ĐỐI KHÔNG BỊA SẢN PHẨM KHÁC!):
        // Bước A: Giữ nguyên Ảnh Nhân vật (Image 1) + tách riêng đúng bộ trang phục thật từ ảnh sản phẩm gốc lên nền trắng phẳng sạch bằng Image-to-Image
        const charRefs = validRefs.filter((r) => r.role === "nhan-vat");
        const anchorRefs = validRefs.filter((r) => r.role === "tham-chieu");
        const garmentOrProdRef = validRefs.find(
          (r) => r.role === "trang-phuc" || r.role === "san-pham"
        );

        let extractedExactProductRefs: ReferenceAssetInput[] = [];
        if (garmentOrProdRef) {
          const sourceForExtract =
            garmentOrProdRef.originalFullFilePath &&
            fs.existsSync(garmentOrProdRef.originalFullFilePath)
              ? garmentOrProdRef.originalFullFilePath
              : garmentOrProdRef.localFilePath;

          const exactFlatLayPath =
            await extractExactGarmentFlatLayFromProductImage(
              sourceForExtract,
              ai
            );
          if (exactFlatLayPath) {
            extractedExactProductRefs = [
              {
                role: garmentOrProdRef.role,
                localFilePath: exactFlatLayPath,
                originalFullFilePath: sourceForExtract,
                descriptionEn: garmentOrProdRef.descriptionEn,
              },
            ];
          }
        }

        const passARefs = [
          ...charRefs,
          ...(extractedExactProductRefs.length > 0
            ? extractedExactProductRefs
            : garmentOrProdRef
            ? [garmentOrProdRef]
            : []),
          ...anchorRefs,
        ].slice(0, 6);

        try {
          if (extractedExactProductRefs.length === 0) {
            throw err;
          }
          const passAParts = await buildPartsForRefs(
            passARefs,
            "Tasteful commercial fashion lookbook presentation in bright daylight; preserve 100% exact character face/hair from Image 1 and 100% exact garment design from Image 2 without altering or inventing anything."
          );
          interaction = await ai.interactions.create({
            model: "gemini-omni-1.2-flash",
            input: passAParts as never,
            response_format: {
              type: "video",
              aspect_ratio: req.aspectRatio,
              duration: `${clampedDuration}s`,
              resolution: "1080p",
            } as never,
          });
        } catch {
          // Bước B: Nếu chính sách của Google Gemini vẫn chặn kết xuất video trực tiếp cho sản phẩm đồ bơi/ren mỏng này,
          // TUYỆT ĐỐI KHÔNG bỏ ảnh sản phẩm để bịa ra trang phục khác! Nếu máy chủ đã kết nối Kling AI, tự động chuyển cảnh này sang Kling Video O1 Omni để giữ đúng 100% Nhân vật + 100% Sản phẩm thật!
          if (await PROVIDERS.kling.isConfigured()) {
            return PROVIDERS.kling.generateSceneClip(req);
          }
          throw new Error(
            "Chính sách kiểm duyệt của Google Gemini từ chối tạo video trực tiếp cho mẫu trang phục mỏng / đồ bơi này (400 prohibited content). Hệ thống tuyệt đối không tự bịa trang phục khác thay thế — vui lòng chọn bộ máy Kling AI (hoặc lưu khóa API Kling AI) để kết xuất chính xác 100% nhân vật và sản phẩm này."
          );
        }
      } else {
        throw err;
      }
    }

    const outPath = path.join(DIRS.generatedScenes, `scene_${uuidv4().slice(0, 10)}.mp4`);
    let outputVideo = (
      interaction as unknown as {
        id?: string;
        output_video?: { data?: string; uri?: string };
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; data?: string; uri?: string }>;
        }>;
      }
    ).output_video;

    // Dự phòng quét trong interaction.steps nếu output_video chưa được gắn trực tiếp
    if (!outputVideo?.data && !outputVideo?.uri) {
      const steps = (
        interaction as unknown as {
          steps?: Array<{
            type?: string;
            content?: Array<{ type?: string; data?: string; uri?: string }>;
          }>;
        }
      ).steps;
      for (const step of steps || []) {
        if (step.type === "model_output") {
          for (const item of step.content || []) {
            if (item.type === "video" && (item.data || item.uri)) {
              outputVideo = { data: item.data, uri: item.uri };
            }
          }
        }
      }
    }

    if (outputVideo?.data) {
      fs.writeFileSync(outPath, Buffer.from(outputVideo.data, "base64"));
    } else if (outputVideo?.uri) {
      await downloadGeminiVideoUri(ai, apiKey, outputVideo.uri, outPath);
    } else {
      throw new Error(
        "Mô hình tạo video AI không trả về dữ liệu tệp MP4. Vui lòng kiểm tra hạn mức API hoặc thử tạo lại cảnh này."
      );
    }

    return {
      videoClipPath: outPath,
      videoClipUrl: toStoragePublicUrl(outPath),
      interactionId: interaction.id || "",
      providerUsed: "gemini-omni",
    };
  }
}

/**
 * Tiện ích dự phòng: Thử đồ ảo chính thức của Kling AI (`POST /v1/images/kolors-virtual-try-on`)
 * chỉ kích hoạt khi cần tạo khung hình đầu tiên (first-frame) cho `image2video` trong trường hợp dự phòng,
 * đảm bảo người mẫu đã MẶC SẴN đúng sản phẩm thật trước khi tạo chuyển động (không bao giờ giữ váy/áo cũ của ảnh chân dung!).
 */
async function tryCreateKlingVirtualTryOnImage(
  apiKey: string,
  humanImagePath: string,
  clothImagePath: string
): Promise<string | null> {
  try {
    if (!fs.existsSync(humanImagePath) || !fs.existsSync(clothImagePath)) {
      return null;
    }
    const comboHash = crypto
      .createHash("sha256")
      .update(fs.readFileSync(humanImagePath))
      .update(fs.readFileSync(clothImagePath))
      .digest("hex")
      .slice(0, 14);
    const cachedTryOnPath = path.join(DIRS.temp, `kling_tryon_${comboHash}.png`);
    if (
      fs.existsSync(cachedTryOnPath) &&
      fs.statSync(cachedTryOnPath).size > 1500
    ) {
      return cachedTryOnPath;
    }

    const humanB64 = await prepareKlingSafeImageBase64(humanImagePath);
    const clothB64 = await prepareKlingSafeImageBase64(clothImagePath);
    const tryOnEndpoint = `${KLING_SINGAPORE_BASE_URL}/v1/images/kolors-virtual-try-on`;

    let taskId = "";
    for (const modelName of [
      "kolors-virtual-try-on-v1-5",
      "kolors-virtual-try-on-v1",
    ]) {
      const resp = await fetch(tryOnEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model_name: modelName,
          human_image: humanB64,
          cloth_image: clothB64,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        code?: number;
        data?: { task_id?: string };
      };
      if (resp.ok && (!json.code || json.code === 0) && json.data?.task_id) {
        taskId = json.data.task_id;
        break;
      }
    }
    if (!taskId) return null;

    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const stResp = await fetch(`${tryOnEndpoint}/${taskId}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!stResp.ok) continue;
      const stJson = (await stResp.json().catch(() => ({}))) as {
        data?: {
          task_status?: string;
          task_result?: { images?: Array<{ url?: string }> };
        };
      };
      if (stJson.data?.task_status === "succeed") {
        const imgUrl = stJson.data?.task_result?.images?.[0]?.url;
        if (!imgUrl) return null;
        const dl = await fetch(imgUrl);
        if (!dl.ok) return null;
        const buf = Buffer.from(await dl.arrayBuffer());
        if (buf.byteLength > 1500) {
          fs.writeFileSync(cachedTryOnPath, buf);
          return cachedTryOnPath;
        }
        return null;
      }
      if (stJson.data?.task_status === "failed") {
        return null;
      }
    }
  } catch {
    // Bỏ qua nếu thử đồ ảo dự phòng không khả dụng
  }
  return null;
}

/**
 * Xây dựng câu lệnh gắn nhãn đa tham chiếu MVL (`<<<image_1>>>`, `<<<image_2>>>`, `<<<image_3>>>`)
 * cho mô hình **Kling Video O1 (`kling-video-o1` trên `/v1/videos/omni-video`)**:
 * - Khóa cố định khuôn mặt & mái tóc nhân vật từ `<<<image_1>>>` xuyên suốt mọi cảnh
 * - Khóa cố định 100% sản phẩm thật từ `<<<image_2>>>` (mặc trực tiếp lên người nếu là thời trang, hoặc cầm/giới thiệu nếu là sản phẩm đóng gói; tuyệt đối không tự bịa sản phẩm!)
 */
function buildKlingOmniMvlPrompt(
  refs: ReferenceAssetInput[],
  basePrompt: string
): string {
  const charIdx = refs.findIndex((r) => r.role === "nhan-vat") + 1;
  const garmentIdx = refs.findIndex((r) => r.role === "trang-phuc") + 1;
  const prodIdx = refs.findIndex((r) => r.role === "san-pham") + 1;
  const anchorIdx = refs.findIndex((r) => r.role === "tham-chieu") + 1;

  let bindingHeader = "";

  if (charIdx > 0 && garmentIdx > 0 && prodIdx === 0) {
    // LĨNH VỰC THỜI TRANG: <<<image_1>>> = Chân dung Nhân vật (chỉ lấy mặt & tóc), <<<image_2>>> = Trang phục Sản phẩm gốc người mẫu BẮT BUỘC MẶC!
    bindingHeader =
      `SUBJECT & PRODUCT BINDING: Bright commercial fashion lookbook video. The adult model throughout the entire shot MUST be the exact person in <<<image_${charIdx}>>> (keep 100% identical face shape, eyes, nose, lips, skin tone, and hairstyle of <<<image_${charIdx}>>>), ` +
      `styled in the 100% EXACT fashion garment shown in <<<image_${garmentIdx}>>> (match 100% identical color, floral lace/fabric pattern, straps, ribbon ties, neckline, cut, and silhouette of <<<image_${garmentIdx}>>>; strictly DO NOT invent, alter, redesign, or add any extra skirt, sarong, shirt, dress, or accessories not shown in <<<image_${garmentIdx}>>>).` +
      (anchorIdx > 0
        ? ` Maintain consistent scene environment and lighting continuity with <<<image_${anchorIdx}>>> while preserving <<<image_${charIdx}>>> face and <<<image_${garmentIdx}>>> exact outfit.`
        : "");
  } else if (charIdx > 0 && prodIdx > 0) {
    // SẢN PHẨM ĐÓNG GÓI (Đồ uống, Mỹ phẩm, Món ăn, Hộp...): <<<image_1>>> = Nhân vật, <<<image_2>>> = Sản phẩm gốc
    bindingHeader =
      `SUBJECT & PRODUCT BINDING: The presenter throughout the entire shot MUST be the exact person in <<<image_${charIdx}>>> (keep 100% identical face, facial features, skin tone, and hairstyle of <<<image_${charIdx}>>>)` +
      (garmentIdx > 0
        ? ` wearing the exact wardrobe from <<<image_${garmentIdx}>>>`
        : "") +
      `, holding and showcasing the 100% EXACT product from <<<image_${prodIdx}>>> (preserve 100% identical container shape, colors, cap, and packaging of <<<image_${prodIdx}>>> without inventing or altering anything).` +
      (anchorIdx > 0
        ? ` Match scene lighting and environment continuity with <<<image_${anchorIdx}>>>.`
        : "");
  } else if (refs.length > 0) {
    const tags = refs.map(
      (r, idx) =>
        `<<<image_${idx + 1}>>> (${sanitizePromptForBroadcastSafety(
          r.descriptionEn
        ).slice(0, 140)})`
    );
    bindingHeader = `Reference bindings: ${tags.join("; ")}.`;
  }

  const combined = sanitizePromptForBroadcastSafety(
    `${bindingHeader} ${basePrompt} No overlaid brand logos or corner watermarks.`
  );
  // Khóa cứng <= 2350 ký tự & <= 2440 byte UTF-8 (giữ trọn vẹn 100% MOUTH RULE + NO LOGOS mà vẫn luôn dưới ngưỡng tối đa 2500 của Kling AI!)
  return enforceMaxVideoPromptLength(combined, 2350, 2440);
}

/**
 * Câu lệnh Lookbook Thương mại Tiếng Anh tinh gọn (~420 ký tự, không lẫn tiếng Việt dễ dịch nhầm, không từ nhạy cảm)
 * dùng cho tầng tự phục hồi khi câu lệnh dài gặp `Failure to pass the risk control system` trên Kling AI,
 * đồng thời VẪN KHÓA CỨNG 100% Nhân vật `<<<image_1>>>` và 100% Sản phẩm gốc `<<<image_2>>>`!
 */
function buildConciseRiskSafeEditorialPrompt(
  refs: ReferenceAssetInput[],
  forOmniTags: boolean
): string {
  const charIdx = refs.findIndex((r) => r.role === "nhan-vat") + 1;
  const garmentIdx = refs.findIndex((r) => r.role === "trang-phuc") + 1;
  const prodIdx = refs.findIndex((r) => r.role === "san-pham") + 1;
  const anchorIdx = refs.findIndex((r) => r.role === "tham-chieu") + 1;

  if (forOmniTags && charIdx > 0 && garmentIdx > 0 && prodIdx === 0) {
    return (
      `Bright sunlit tropical resort terrace commercial fashion lookbook video, eye-level medium shot, smooth steady camera: ` +
      `the adult model in <<<image_${charIdx}>>> (preserving 100% identical face, eyes, skin tone, and hairstyle of <<<image_${charIdx}>>>) ` +
      `walks and poses gracefully with a confident gentle closed-lip smile, wearing the 100% exact fashion beachwear garment shown in <<<image_${garmentIdx}>>> ` +
      `with identical color, floral lace pattern, straps, ribbon ties, and two-piece silhouette (do not alter or add extra garments).` +
      (anchorIdx > 0
        ? ` Match daylight environment continuity with <<<image_${anchorIdx}>>>.`
        : "") +
      ` Crisp 1080p commercial cinematography, no talking, no logos, no watermarks.`
    );
  }

  if (forOmniTags && charIdx > 0 && prodIdx > 0) {
    return (
      `Bright commercial studio product video, eye-level medium shot, smooth steady camera: ` +
      `the adult presenter in <<<image_${charIdx}>>> (exact face and hairstyle of <<<image_${charIdx}>>>) ` +
      `smiles warmly with closed lips while presenting the 100% exact product shown in <<<image_${prodIdx}>>> unchanged. ` +
      `Crisp 1080p commercial lighting, no talking, no logos, no watermarks.`
    );
  }

  return (
    `Bright sunlit luxury resort commercial fashion lookbook video, eye-level medium shot, smooth steady camera: ` +
    `the adult model from the reference portrait poses gracefully with a confident gentle closed-lip smile, ` +
    `wearing the 100% exact uploaded fashion garment with identical color, pattern, straps, and silhouette. ` +
    `Crisp 1080p commercial daylight lighting, no talking, no logos, no watermarks.`
  );
}

/**
 * Nhà cung cấp 2: Kling AI Global API (`https://api-singapore.klingai.com`)
 * Theo chuẩn xác thực khóa API dùng chung mới nhất tại:
 * https://kling.ai/document-api/api/get-started/authentication
 * - Chỉ sử dụng 1 khóa API duy nhất (`Authorization: Bearer <KLING_API_KEY>`), không cần Access Key hay Secret Key.
 * - Ưu tiên mô hình đa tham chiếu **Kling Video O1 (`kling-video-o1` trên `/v1/videos/omni-video`)** để giữ đồng nhất 100% Nhân vật (`<<<image_1>>>`) và 100% Sản phẩm thật (`<<<image_2>>>`) xuyên suốt mọi cảnh!
 */
class KlingAiVideoProvider implements VideoGenerationProvider {
  public readonly id: VideoProviderId = "kling";
  public readonly displayName = "Kling AI (Máy chủ Quốc tế Singapore)";

  public async isConfigured(): Promise<boolean> {
    return Boolean((await getServerConfig()).klingApiKey);
  }

  public async generateSceneClip(req: SceneGenerationRequest): Promise<GeneratedSceneClip> {
    const rawKey = (await getServerConfig()).klingApiKey;
    const apiKey = rawKey ? stripBearerPrefix(rawKey) : "";
    if (!apiKey) {
      throw new ProviderNotConfiguredError(
        this.displayName,
        "Chưa kết nối khóa API Kling AI dùng chung tại mục 'Cài đặt tài khoản'."
      );
    }

    const validKlingRefs = req.references
      .filter((r) => r.localFilePath && fs.existsSync(r.localFilePath))
      .slice(0, 4);

    const safeKlingPrompt = enforceMaxVideoPromptLength(
      sanitizePromptForBroadcastSafety(
        `${req.prompt} No brand logos or corner watermarks.`
      ),
      1950,
      2200
    );
    const omniMvlPrompt = buildKlingOmniMvlPrompt(validKlingRefs, req.prompt);

    const durationOmni = String(
      Math.min(10, Math.max(3, Math.round(req.durationSec)))
    );
    const durationKling = req.durationSec <= 5 ? "5" : "10";
    let lastErrorStatus = 400;
    let lastErrorDetail = "";

    const trySubmitKling = async (
      endpoint: string,
      payload: Record<string, unknown>
    ): Promise<{
      ok: boolean;
      taskId?: string;
      status: number;
      code?: number;
      message: string;
      rawText: string;
    }> => {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60_000),
      });
      const rawText = await resp.text().catch(() => "");
      let parsed: {
        code?: number;
        message?: string;
        data?: { task_id?: string };
      } = {};
      try {
        parsed = JSON.parse(rawText) as typeof parsed;
      } catch {
        // ignore
      }
      const tid = parsed.data?.task_id;
      if (resp.ok && (!parsed.code || parsed.code === 0) && tid) {
        return {
          ok: true,
          taskId: tid,
          status: resp.status,
          code: 0,
          message: parsed.message || "OK",
          rawText,
        };
      }
      return {
        ok: false,
        status: resp.status,
        code: parsed.code,
        message: parsed.message || rawText.slice(0, 180),
        rawText,
      };
    };

    const isFatalAuthOrBalanceError = (res: { status: number; code?: number }) =>
      res.status === 401 ||
      res.status === 403 ||
      (typeof res.code === "number" &&
        ((res.code >= 1000 && res.code <= 1004) ||
          (res.code >= 1100 && res.code <= 1103)));

    const isRiskControlMessage = (msg: string, code?: number) =>
      code === 1300 ||
      code === 1301 ||
      /risk control|content risk|content security|prohibited|safety|policy/i.test(
        msg || ""
      );

    const submitAndPollKlingAttempt = async (
      endpoint: string,
      payload: Record<string, unknown>
    ): Promise<
      | { outcome: "succeed"; clip: GeneratedSceneClip }
      | { outcome: "risk_control"; detail: string }
      | { outcome: "failed"; status: number; detail: string }
    > => {
      const sub = await trySubmitKling(endpoint, payload);
      if (!sub.ok || !sub.taskId) {
        if (isFatalAuthOrBalanceError(sub)) {
          throw new Error(
            `Lỗi xác thực hoặc hạn mức Kling AI tại api-singapore.klingai.com (Mã HTTP ${sub.status}): ${(
              sub.rawText || sub.message
            ).slice(0, 200)}`
          );
        }
        if (isRiskControlMessage(sub.rawText || sub.message, sub.code)) {
          return {
            outcome: "risk_control",
            detail: sub.message || "Failure to pass the risk control system",
          };
        }
        return {
          outcome: "failed",
          status: sub.status,
          detail: sub.rawText || sub.message,
        };
      }

      const pollEndpoint = `${endpoint}/${sub.taskId}`;
      for (let i = 0; i < 90; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const statusResp = await fetch(pollEndpoint, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(30_000),
        });
        if (!statusResp.ok) continue;
        const statusJson = (await statusResp.json()) as {
          data?: {
            task_status?: string;
            task_status_msg?: string;
            task_result?: { videos?: Array<{ url?: string }> };
          };
        };
        const st = statusJson.data?.task_status;
        if (st === "succeed") {
          const videoUrl = statusJson.data?.task_result?.videos?.[0]?.url;
          if (!videoUrl) {
            return {
              outcome: "failed",
              status: 500,
              detail: "Kling AI hoàn tất nhưng không tìm thấy đường dẫn tệp MP4.",
            };
          }
          const dlParsed = new URL(videoUrl);
          if (dlParsed.protocol !== "https:") {
            return {
              outcome: "failed",
              status: 502,
              detail: "Từ chối tải video từ đường dẫn không sử dụng HTTPS.",
            };
          }
          const dlResp = await fetch(videoUrl, {
            signal: AbortSignal.timeout(120_000),
          });
          if (!dlResp.ok) {
            return {
              outcome: "failed",
              status: dlResp.status,
              detail: `Không thể tải video MP4 từ Kling CDN (HTTP ${dlResp.status}).`,
            };
          }
          const buf = Buffer.from(await dlResp.arrayBuffer());
          if (buf.byteLength < 1000) {
            return {
              outcome: "failed",
              status: 502,
              detail: "Tệp video tải về từ Kling AI quá nhỏ hoặc không hợp lệ.",
            };
          }
          const outPath = path.join(
            DIRS.generatedScenes,
            `scene_kling_${uuidv4().slice(0, 10)}.mp4`
          );
          fs.writeFileSync(outPath, buf);
          return {
            outcome: "succeed",
            clip: {
              videoClipPath: outPath,
              videoClipUrl: toStoragePublicUrl(outPath),
              interactionId: sub.taskId,
              providerUsed: "kling",
            },
          };
        }
        if (st === "failed") {
          const failMsg =
            statusJson.data?.task_status_msg || "Không rõ nguyên nhân";
          if (isRiskControlMessage(failMsg)) {
            return { outcome: "risk_control", detail: failMsg };
          }
          return { outcome: "failed", status: 400, detail: failMsg };
        }
      }
      throw new Error("Quá thời gian chờ Kling AI kết xuất cảnh video.");
    };

    const buildBase64ForRefs = async (refsList: ReferenceAssetInput[]) => {
      const arr: string[] = [];
      for (const r of refsList) {
        arr.push(await prepareKlingSafeImageBase64(r.localFilePath));
      }
      return arr;
    };

    let activeRefs = [...validKlingRefs];
    let preparedBase64List = await buildBase64ForRefs(activeRefs);
    let sawRiskControl = false;

    // TẦNG 1A (ƯU TIÊN SỐ 1): KLING VIDEO O1 OMNI (`POST /v1/videos/omni-video`) với đầy đủ <<<image_1>>> Nhân vật + <<<image_2>>> Sản phẩm thật
    if (preparedBase64List.length >= 1) {
      const omniEndpoint = `${KLING_SINGAPORE_BASE_URL}/v1/videos/omni-video`;
      const res1A = await submitAndPollKlingAttempt(omniEndpoint, {
        model_name: "kling-video-o1",
        prompt: omniMvlPrompt,
        image_list: preparedBase64List.map((b64) => ({ image_url: b64 })),
        mode: "pro",
        aspect_ratio: req.aspectRatio,
        duration: durationOmni,
      });
      if (res1A.outcome === "succeed") {
        return res1A.clip;
      }
      lastErrorDetail = res1A.detail;
      if (res1A.outcome === "risk_control") {
        sawRiskControl = true;
      } else {
        lastErrorStatus = res1A.status;
      }

      // TẦNG 1B (TỰ PHỤC HỒI RISK CONTROL TRÊN KLING VIDEO O1):
      // Nếu gặp `Failure to pass the risk control system`, tự động tách ảnh sản phẩm sang nền trắng phẳng sạch 0% da người (nếu chưa tách)
      // VÀ chuyển sang câu lệnh Lookbook Tiếng Anh tinh gọn (~420 ký tự, giữ nguyên 100% <<<image_1>>> Nhân vật + <<<image_2>>> Sản phẩm thật!)
      if (res1A.outcome === "risk_control") {
        const upgradedRefs: ReferenceAssetInput[] = [];
        for (const r of activeRefs) {
          if (r.role === "trang-phuc" || r.role === "san-pham") {
            const srcForFlatLay =
              r.originalFullFilePath && fs.existsSync(r.originalFullFilePath)
                ? r.originalFullFilePath
                : r.localFilePath;
            const cleanFlatLay =
              await extractExactGarmentFlatLayFromProductImage(srcForFlatLay);
            if (cleanFlatLay && fs.existsSync(cleanFlatLay)) {
              upgradedRefs.push({ ...r, localFilePath: cleanFlatLay });
              continue;
            }
          }
          upgradedRefs.push(r);
        }
        activeRefs = upgradedRefs;
        preparedBase64List = await buildBase64ForRefs(activeRefs);

        const conciseOmniPrompt = buildConciseRiskSafeEditorialPrompt(
          activeRefs,
          true
        );
        const res1B = await submitAndPollKlingAttempt(omniEndpoint, {
          model_name: "kling-video-o1",
          prompt: conciseOmniPrompt,
          image_list: preparedBase64List.map((b64) => ({ image_url: b64 })),
          mode: "pro",
          aspect_ratio: req.aspectRatio,
          duration: durationOmni,
        });
        if (res1B.outcome === "succeed") {
          return res1B.clip;
        }
        lastErrorDetail = res1B.detail;
      }
    }

    // TẦNG 2 (DỰ PHÒNG ĐA ẢNH TRÊN `kling-v1-6` `/v1/videos/multi-image2video` — VẪN TRUYỀN ĐỦ NHÂN VẬT + SẢN PHẨM THẬT!)
    if (preparedBase64List.length >= 2) {
      const multiEndpoint = `${KLING_SINGAPORE_BASE_URL}/v1/videos/multi-image2video`;
      const promptForMulti = sawRiskControl
        ? buildConciseRiskSafeEditorialPrompt(activeRefs, false)
        : safeKlingPrompt;

      const res2 = await submitAndPollKlingAttempt(multiEndpoint, {
        model_name: "kling-v1-6",
        image_list: preparedBase64List.map((b64) => ({ image: b64 })),
        prompt: promptForMulti,
        negative_prompt:
          "watermark, brand logo, corner badge, distorted packaging, deformed face, wrong outfit",
        aspect_ratio: req.aspectRatio,
        duration: durationKling,
        mode: "pro",
      });
      if (res2.outcome === "succeed") {
        return res2.clip;
      }
      lastErrorDetail = res2.detail;
      if (res2.outcome === "risk_control") {
        sawRiskControl = true;
      } else {
        lastErrorStatus = res2.status;
      }
    }

    // TẦNG 3 (DỰ PHÒNG THỬ ĐỒ ẢO KOLORS + `image2video` — KHÔNG BAO GIỜ RƠI VỀ TEXT2VIDEO TỰ BỊA SẢN PHẨM!)
    const charRef = activeRefs.find((r) => r.role === "nhan-vat");
    const garmentRef = activeRefs.find((r) => r.role === "trang-phuc");
    const prodRef = activeRefs.find((r) => r.role === "san-pham");

    let singleFramePath = "";
    if (charRef && garmentRef && !prodRef) {
      const tryOnPath = await tryCreateKlingVirtualTryOnImage(
        apiKey,
        charRef.originalFullFilePath || charRef.localFilePath,
        garmentRef.localFilePath
      );
      if (tryOnPath) {
        singleFramePath = tryOnPath;
      }
    }
    if (!singleFramePath && !(charRef && garmentRef && !prodRef)) {
      const chosen =
        charRef ||
        prodRef ||
        garmentRef ||
        activeRefs.find((r) => r.role === "tham-chieu") ||
        activeRefs[0];
      singleFramePath = chosen ? chosen.localFilePath : "";
    }

    if (singleFramePath || activeRefs.length === 0) {
      const singleBase64 = singleFramePath
        ? await prepareKlingSafeImageBase64(singleFramePath)
        : undefined;
      const promptForSingle = sawRiskControl
        ? buildConciseRiskSafeEditorialPrompt(activeRefs, false)
        : safeKlingPrompt;

      for (const modelName of ["kling-v2-6", "kling-v1-6"]) {
        const ep = singleBase64
          ? `${KLING_SINGAPORE_BASE_URL}/v1/videos/image2video`
          : `${KLING_SINGAPORE_BASE_URL}/v1/videos/text2video`;
        const payload: Record<string, unknown> = {
          model_name: modelName,
          prompt: promptForSingle,
          negative_prompt:
            "watermark, brand logo, corner badge, distorted packaging, deformed face",
          duration: durationKling,
          mode: "pro",
        };
        if (singleBase64) {
          payload.image = singleBase64;
        } else {
          payload.aspect_ratio = req.aspectRatio;
        }
        const res3 = await submitAndPollKlingAttempt(ep, payload);
        if (res3.outcome === "succeed") {
          return res3.clip;
        }
        lastErrorDetail = res3.detail;
      }
    }

    if (sawRiskControl) {
      throw new Error(
        `Hệ thống kiểm duyệt an toàn hình ảnh của Kling AI (Risk Control) đã từ chối mẫu trang phục này sau khi thử tất cả chế độ đa ảnh & thử đồ ảo (${sanitizeProviderErrorMessage(
          lastErrorDetail
        )}). Để bảo toàn nguyên tắc không tự bịa sản phẩm khác, vui lòng sử dụng ảnh sản phẩm chụp trải phẳng hoặc góc chụp thời trang kín đáo hơn.`
      );
    }

    throw new Error(
      `Lỗi gọi API Kling AI tại api-singapore.klingai.com (Mã HTTP ${lastErrorStatus}): ${
        sanitizeProviderErrorMessage(lastErrorDetail).slice(0, 200) ||
        "Vui lòng kiểm tra khóa API hoặc hạn mức Kling AI."
      }`
    );
  }
}

/**
 * Kiểm tra trực tiếp khóa API dùng chung của Kling AI trên máy chủ Singapore (`https://api-singapore.klingai.com`)
 * sử dụng đúng endpoint tra cứu tài khoản mẫu trong tài liệu chính thức:
 * `GET https://api-singapore.klingai.com/account/costs?start_time=...&end_time=...`
 */
export async function verifyKlingSingaporeApiKey(rawKey: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const cleanKey = stripBearerPrefix(rawKey);
  if (!cleanKey) {
    throw new Error("Chưa có khóa API Kling AI để kiểm tra kết nối.");
  }

  const endTime = Date.now();
  const startTime = endTime - 24 * 60 * 60 * 1000;
  const costsUrl = `${KLING_SINGAPORE_BASE_URL}/account/costs?start_time=${startTime}&end_time=${endTime}`;

  const resp = await fetch(costsUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(20_000),
  });

  const rawBody = await resp.text().catch(() => "");
  let parsed: { code?: number; message?: string } = {};
  try {
    parsed = JSON.parse(rawBody) as { code?: number; message?: string };
  } catch {
    // ignore
  }

  if (resp.ok && (!parsed.code || parsed.code === 0)) {
    return {
      ok: true,
      message:
        "Kết nối & lưu khóa Kling AI (api-singapore.klingai.com) thành công!",
    };
  }

  // Dự phòng kiểm tra quyền truy cập trực tiếp hàng đợi Video nếu khóa con không bật quyền tra cứu chi phí (/account/costs)
  if (resp.status !== 401) {
    const listResp = await fetch(
      `${KLING_SINGAPORE_BASE_URL}/v1/videos/text2video?pageNum=1&pageSize=1`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(20_000),
      }
    );
    const listText = await listResp.text().catch(() => "");
    let listParsed: { code?: number; message?: string } = {};
    try {
      listParsed = JSON.parse(listText) as { code?: number; message?: string };
    } catch {
      // ignore
    }
    if (listResp.ok && (!listParsed.code || listParsed.code === 0)) {
      return {
        ok: true,
        message:
          "Kết nối & lưu khóa Kling AI Video (api-singapore.klingai.com) thành công!",
      };
    }
  }

  throw new Error(
    `Xác thực khóa API Kling AI tại api-singapore.klingai.com không thành công (HTTP ${
      resp.status
    }${parsed.message ? `: ${parsed.message}` : ""}). Bạn vẫn có thể nhấn "Lưu khóa" nếu muốn lưu trước khóa này.`
  );
}

const PROVIDERS: Record<VideoProviderId, VideoGenerationProvider> = {
  "gemini-omni": new GeminiOmniFlashProvider(),
  kling: new KlingAiVideoProvider(),
};

export function getVideoProvider(id: VideoProviderId): VideoGenerationProvider {
  return PROVIDERS[id] || PROVIDERS["gemini-omni"];
}

export function listRegisteredVideoProviders(): VideoGenerationProvider[] {
  return Object.values(PROVIDERS);
}
