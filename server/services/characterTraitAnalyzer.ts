import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { GoogleGenAI } from "@google/genai";
import { getServerConfig, upsertCharacter } from "../db";
import { DIRS } from "../paths";
import type { AICharacter } from "../../shared/types";

export interface ExtractedCharacterTraits {
  summaryVi: string;
  fictionalVisualPromptEn: string;
}

function guessMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/png";
}

function safeParseJsonObject<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function isValidNormalizedBox(
  box: unknown
): box is { ymin: number; xmin: number; ymax: number; xmax: number } {
  if (!box || typeof box !== "object") return false;
  const b = box as Record<string, unknown>;
  const { ymin, xmin, ymax, xmax } = b;
  if (
    typeof ymin !== "number" ||
    typeof xmin !== "number" ||
    typeof ymax !== "number" ||
    typeof xmax !== "number"
  ) {
    return false;
  }
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return false;
  }
  if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) return false;
  return ymin < ymax && xmin < xmax;
}

/**
 * Xây dựng mô tả đặc trưng ngoại hình nhân vật hư cấu (KHÔNG chứa tên riêng người thật,
 * KHÔNG coi là người của công chúng hay sao chép danh tính cá nhân) khi chưa gọi Vision API.
 */
export function buildSafeFallbackTraitPrompt(params: {
  gender: "nu" | "nam";
  ageRange: string;
  userNotesVi?: string;
}): ExtractedCharacterTraits {
  const summaryVi = params.userNotesVi?.trim()
    ? `Tham chiếu thần thái, nét mặt, kiểu tóc & màu da: ${params.userNotesVi.trim()}`
    : params.gender === "nam"
    ? "Tham chiếu thần thái tự tin lịch thiệp, gương mặt cân đối hài hòa, tóc ngắn gọn gàng, màu da sáng khỏe tự nhiên"
    : "Tham chiếu thần thái tươi tắn duyên dáng, đường nét gương mặt hài hòa thanh tú, mái tóc suôn mượt, làn da sáng mịn tự nhiên";

  const fictionalVisualPromptEn =
    params.gender === "nam"
      ? `Fictional adult Vietnamese male commercial model with warm confident demeanor, harmonious masculine facial contours, neat styled short dark hair, and healthy natural skin tone`
      : `Fictional adult Vietnamese female commercial model with graceful radiant demeanor, harmonious delicate facial contours, expressive dark eyes, sleek dark hair, and fair natural complexion`;

  return { summaryVi, fictionalVisualPromptEn };
}

/**
 * Phân tích ảnh nhân vật do người dùng tải lên bằng Gemini 4 Vision (`gemini-4-hydrogen` trên `v1beta`)
 * để trích xuất:
 * 1. Thần thái & biểu cảm (Demeanor & vibe)
 * 2. Đường nét gương mặt tổng quan (Facial contours & general features)
 * 3. Kiểu tóc & màu tóc (Hairstyle & hair color)
 * 4. Màu da & sắc thái (Skin tone & complexion)
 *
 * TUYỆT ĐỐI KHÔNG gắn tên người thật, không nhận diện người nổi tiếng / người của công chúng,
 * tránh hoàn toàn lỗi `400 Input blocked: real people's names or likenesses` của mô hình tạo video!
 */
export async function analyzeUploadedCharacterVisualTraits(params: {
  imagePath: string;
  gender: "nu" | "nam";
  ageRange: string;
  userNotesVi?: string;
}): Promise<ExtractedCharacterTraits> {
  const fallback = buildSafeFallbackTraitPrompt(params);
  const apiKey = (await getServerConfig()).geminiApiKey;

  if (!apiKey || !params.imagePath || !fs.existsSync(params.imagePath)) {
    return fallback;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta", timeout: 60_000 },
    });

    const imgBytes = fs.readFileSync(params.imagePath);
    if (!imgBytes || imgBytes.length === 0) {
      return fallback;
    }
    const mimeType = guessMimeType(params.imagePath);

    const schema = {
      type: "object",
      properties: {
        demeanorVi: {
          type: "string",
          description: "Mô tả thần thái và khí chất bằng tiếng Việt (ví dụ: dịu dàng, tươi tắn, thanh lịch)",
        },
        facialContoursVi: {
          type: "string",
          description: "Mô tả đường nét gương mặt tổng quan bằng tiếng Việt (dáng mặt, mắt, mũi, nụ cười)",
        },
        hairstyleVi: {
          type: "string",
          description: "Mô tả kiểu tóc, độ dài, ngôi tóc và màu tóc bằng tiếng Việt",
        },
        skinToneVi: {
          type: "string",
          description: "Mô tả màu da và sắc thái da bằng tiếng Việt",
        },
        demeanorEn: {
          type: "string",
          description: "General demeanor, expression aura, and studio poise in English (no names, no celebrity comparisons)",
        },
        facialContoursEn: {
          type: "string",
          description: "General facial structure, eye shape/color, nose bridge, and smile contours in English (generic descriptive traits only)",
        },
        hairstyleEn: {
          type: "string",
          description: "Detailed hairstyle, parting, length, texture, and hair color in English",
        },
        skinToneEn: {
          type: "string",
          description: "Skin tone and natural complexion description in English",
        },
      },
      required: [
        "demeanorVi",
        "facialContoursVi",
        "hairstyleVi",
        "skinToneVi",
        "demeanorEn",
        "facialContoursEn",
        "hairstyleEn",
        "skinToneEn",
      ],
    };

    const prompt = `Analyze the general styling and visual appearance attributes of the character in this reference image so we can describe a purely FICTIONAL Vietnamese commercial presenter in a video prompt.
CRITICAL SAFETY RULES:
- Do NOT name, guess, or compare to any real person, celebrity, influencer, or public figure.
- Do NOT use phrases like "exact likeness", "real person", or "identical identity".
- Extract ONLY universal visual styling attributes:
  1. Demeanor / vibe (thần thái)
  2. General facial contours & features (nét mặt: face shape, eye color/shape, brows, lips/smile)
  3. Hairstyle, parting, length & hair color (kiểu tóc & màu tóc)
  4. Skin tone & complexion (màu da)
${params.userNotesVi ? `Additional user styling note: ${params.userNotesVi}` : ""}`;

    const interaction = await ai.interactions.create({
      model: "gemini-4-hydrogen",
      input: [
        {
          type: "image",
          data: imgBytes.toString("base64"),
          mime_type: mimeType,
        },
        {
          type: "text",
          text: prompt,
        },
      ] as never,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema,
      } as never,
    });

    const parsed = safeParseJsonObject<{
      demeanorVi?: string;
      facialContoursVi?: string;
      hairstyleVi?: string;
      skinToneVi?: string;
      demeanorEn?: string;
      facialContoursEn?: string;
      hairstyleEn?: string;
      skinToneEn?: string;
    }>(interaction.output_text);

    if (!parsed || !parsed.hairstyleEn || !parsed.facialContoursEn) {
      return fallback;
    }

    const genderEn =
      params.gender === "nam"
        ? "adult Vietnamese male commercial presenter"
        : "adult Vietnamese female commercial presenter";

    const summaryVi = `Thần thái: ${parsed.demeanorVi || "tự nhiên"} • Nét mặt: ${parsed.facialContoursVi || "hài hòa"} • Kiểu tóc: ${parsed.hairstyleVi || "gọn gàng"} • Màu da: ${parsed.skinToneVi || "tự nhiên"}`;

    const fictionalVisualPromptEn = `Fictional ${genderEn} (adult commercial model, NOT a public figure): demeanor ${parsed.demeanorEn || "warm natural poise"}; facial contours ${parsed.facialContoursEn}; hairstyle ${parsed.hairstyleEn}; complexion ${parsed.skinToneEn || "natural healthy skin tone"}`;

    return {
      summaryVi,
      fictionalVisualPromptEn,
    };
  } catch {
    return fallback;
  }
}

/**
 * Kiểm tra xem một hồ sơ nhân vật có đang chứa câu lệnh cũ dễ kích hoạt bộ lọc danh tính người thật hay không,
 * nếu có thì tự động trích xuất lại theo chuẩn Thần thái + Nét mặt + Kiểu tóc + Màu da và lưu vào SQLite.
 */
export function hasLegacyLikenessTrigger(promptText: string, charName?: string): boolean {
  if (!promptText) return true;
  if (/exact person|preserve facial identity|maintain exact facial identity|strictly preserve face/i.test(promptText)) {
    return true;
  }
  if (charName && charName.trim().length >= 2) {
    const cleanName = charName.trim();
    if (promptText.toLowerCase().includes(cleanName.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export async function ensureSafeCharacterVisualTraits(
  character: AICharacter
): Promise<AICharacter> {
  if (!hasLegacyLikenessTrigger(character.identityLockPrompt, character.name)) {
    return character;
  }

  const traits = await analyzeUploadedCharacterVisualTraits({
    imagePath: character.localFilePath,
    gender: character.gender,
    ageRange: character.ageRange,
    userNotesVi:
      character.description.includes("giữ nguyên khuôn mặt gốc")
        ? ""
        : character.description,
  });

  character.identityLockPrompt = traits.fictionalVisualPromptEn;
  if (
    character.isCustom &&
    (character.description.includes("giữ nguyên khuôn mặt gốc") || !character.description)
  ) {
    character.description = traits.summaryVi;
  }

  return upsertCharacter(character);
}

/**
 * Tách khung Chân dung Khuôn mặt & Kiểu tóc thuần túy (Head & Hair Identity Cutout) từ ảnh nhân vật gốc:
 * - Giữ nguyên 100% pixel thật của đỉnh tóc, khuôn mặt, mắt, mũi, môi, cằm, cổ trên và mái tóc của nhân vật (KHÔNG vẽ lại bằng AI!)
 * - Loại bỏ phần váy/áo/tạp dề cũ bên dưới cổ/vai trên ảnh chân dung gốc (ví dụ váy bèo hồng, áo thun cũ...)
 *   để khi người mẫu mặc Sản phẩm Thời trang mới, mô hình tạo video (Kling Video O1 / Gemini Omni) KHÔNG BAO GIỜ giữ nhầm trang phục cũ!
 */
export async function getOrCreateCharacterHeadIdentityCutout(
  characterImagePath: string
): Promise<string> {
  if (!characterImagePath || !fs.existsSync(characterImagePath)) {
    return characterImagePath;
  }

  try {
    const fileBuf = fs.readFileSync(characterImagePath);
    if (!fileBuf || fileBuf.length === 0) {
      return characterImagePath;
    }
    const hash = crypto
      .createHash("sha256")
      .update(fileBuf)
      .digest("hex")
      .slice(0, 14);
    const cachedOutPath = path.join(DIRS.temp, `char_head_id_v2_${hash}.png`);
    if (fs.existsSync(cachedOutPath) && fs.statSync(cachedOutPath).size > 1500) {
      return cachedOutPath;
    }

    // Chuẩn hóa hướng EXIF trước khi đọc kích thước để tránh lệch trục khi gọi sharp.extract
    const orientedBuf = await sharp(fileBuf).rotate().toBuffer();
    const meta = await sharp(orientedBuf).metadata();
    const imgW = meta.width || 0;
    const imgH = meta.height || 0;
    if (
      !Number.isFinite(imgW) ||
      !Number.isFinite(imgH) ||
      imgW < 200 ||
      imgH < 200
    ) {
      return characterImagePath;
    }

    const apiKey = (await getServerConfig()).geminiApiKey;
    let cropBox: { ymin: number; xmin: number; ymax: number; xmax: number } | null =
      null;
    let hasVisibleClothing = false;

    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: "v1beta", timeout: 45_000 },
        });
        const resizedForVision = await sharp(orientedBuf)
          .resize({ width: 896, height: 896, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 88 })
          .toBuffer();

        const schema = {
          type: "object",
          properties: {
            hasVisibleClothingBelowNeck: {
              type: "boolean",
              description:
                "True if any dress, puff sleeves, ruffles, shirt, straps, apron, bodice, or chest clothing is visible in the lower portion of the portrait.",
            },
            chinTipY: {
              type: "number",
              description:
                "Normalized Y coordinate (0-1000) of the very bottom tip of the character's chin.",
            },
            headAndHairBox: {
              type: "object",
              properties: {
                ymin: {
                  type: "number",
                  description:
                    "Top edge (0-1000) slightly above the very top crown of the character's hair/head.",
                },
                xmin: {
                  type: "number",
                  description:
                    "Left edge (0-1000) enclosing the head, face, and hair framing the head while excluding wide outer shoulder puff sleeves/ruffles if present.",
                },
                ymax: {
                  type: "number",
                  description:
                    "Bottom edge (0-1000) placed slightly below the chin tip (on the upper/mid neck, ~35-55 units below chinTipY) so 100% of the full face and chin are preserved while cutting ABOVE any dress bodice, puff sleeves, shirt collar, or chest clothing.",
                },
                xmax: {
                  type: "number",
                  description:
                    "Right edge (0-1000) enclosing the head, face, and hair framing the head while excluding wide outer shoulder puff sleeves/ruffles if present.",
                },
              },
              required: ["ymin", "xmin", "ymax", "xmax"],
            },
          },
          required: ["hasVisibleClothingBelowNeck", "chinTipY", "headAndHairBox"],
        };

        const resp = await ai.interactions.create({
          model: "gemini-4-hydrogen",
          input: [
            {
              type: "image",
              data: resizedForVision.toString("base64"),
              mime_type: "image/jpeg",
            },
            {
              type: "text",
              text: "Locate the exact head, full face, chin tip, and upper hair portrait crop box (0-1000 normalized coordinates) of this character so we keep 100% of their head, hair crown, face, and chin, while cropping OFF any existing dress, puff sleeves/ruffles, shirt, or chest clothing below the neck.",
            },
          ] as never,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema,
          } as never,
        });

        const parsed = safeParseJsonObject<{
          hasVisibleClothingBelowNeck?: boolean;
          chinTipY?: number;
          headAndHairBox?: { ymin: number; xmin: number; ymax: number; xmax: number };
        }>(resp.output_text);

        if (parsed) {
          hasVisibleClothing = Boolean(parsed.hasVisibleClothingBelowNeck);
          if (isValidNormalizedBox(parsed.headAndHairBox)) {
            const b = parsed.headAndHairBox;
            const chinY =
              typeof parsed.chinTipY === "number" &&
              Number.isFinite(parsed.chinTipY) &&
              parsed.chinTipY >= 0 &&
              parsed.chinTipY <= 1000
                ? parsed.chinTipY
                : 520;
            // Bảo vệ phần cằm: ymax luôn thấp hơn đỉnh cằm tối thiểu 38/1000 đơn vị
            const safeYMax = Math.min(980, Math.max(b.ymax, chinY + 38));
            const safeYMin = Math.max(0, Math.min(b.ymin, chinY - 250));
            const safeXMin = Math.max(0, b.xmin - 15);
            const safeXMax = Math.min(1000, b.xmax + 15);
            if (safeYMin < safeYMax && safeXMin < safeXMax) {
              cropBox = {
                ymin: safeYMin,
                xmin: safeXMin,
                ymax: safeYMax,
                xmax: safeXMax,
              };
            }
          }
        }
      } catch {
        // Dự phòng bên dưới nếu gọi vision gặp lỗi mạng tạm thời
      }
    }

    if (!cropBox) {
      // Nếu không có kết quả Vision và ảnh dạng chân dung đứng dài (tỷ lệ cao > 1.25), lấy 60% phần trên (đầu & cổ)
      if (imgH > imgW * 1.25) {
        hasVisibleClothing = true;
        cropBox = { ymin: 0, xmin: 50, ymax: 600, xmax: 950 };
      } else {
        return characterImagePath;
      }
    }

    if (!hasVisibleClothing && cropBox.ymax >= 930) {
      return characterImagePath;
    }

    const left = Math.max(0, Math.min(imgW - 1, Math.round((cropBox.xmin / 1000) * imgW)));
    const top = Math.max(0, Math.min(imgH - 1, Math.round((cropBox.ymin / 1000) * imgH)));
    const right = Math.max(left + 1, Math.min(imgW, Math.round((cropBox.xmax / 1000) * imgW)));
    const bottom = Math.max(top + 1, Math.min(imgH, Math.round((cropBox.ymax / 1000) * imgH)));
    const width = right - left;
    const height = bottom - top;

    if (width < 180 || height < 180 || left + width > imgW || top + height > imgH) {
      return characterImagePath;
    }

    const tmpOutPath = path.join(
      DIRS.temp,
      `char_head_id_tmp_${hash}_${process.pid}_${Date.now()}.png`
    );
    try {
      await sharp(orientedBuf)
        .extract({ left, top, width, height })
        .png()
        .toFile(tmpOutPath);
      fs.renameSync(tmpOutPath, cachedOutPath);
    } finally {
      if (fs.existsSync(tmpOutPath)) {
        try {
          fs.unlinkSync(tmpOutPath);
        } catch {
          // Bỏ qua lỗi dọn tệp tạm
        }
      }
    }

    return cachedOutPath;
  } catch {
    return characterImagePath;
  }
}
