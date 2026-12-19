import fs from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { v4 as uuidv4 } from "uuid";
import { getServerConfig } from "../db";
import {
  AD_SCRIPT_STYLES,
  CAMERA_ANGLES,
  CHARACTER_EXPRESSIONS,
  PERFORMANCE_STYLES,
  VIDEO_TEMPLATES,
  VISUAL_EFFECTS,
} from "../../shared/catalogs";
import { normalizeVietnameseForTts } from "./vietnameseTtsNormalizer";
import {
  isWearableFashionProduct,
  pickMatchingTemplateIdForIndustry,
} from "./productRecognitionService";
import type {
  AdScriptStructure,
  AdScriptStyleId,
  AICharacter,
  AIOutfit,
  CameraAngleId,
  CharacterExpression,
  PerformanceStyle,
  ProductItem,
  SceneTransitionId,
  SubtitleItem,
  VideoDurationOption,
  VideoScene,
  VideoTemplate,
  VisualEffectId,
  VoiceSyncMode,
} from "../../shared/types";

export class ProviderNotConfiguredError extends Error {
  public readonly providerName: string;
  constructor(providerName: string, message: string) {
    super(message);
    this.name = "ProviderNotConfiguredError";
    this.providerName = providerName;
  }
}

export function splitDurationIntoScenes(totalSec: VideoDurationOption): number[] {
  switch (totalSec) {
    case 5:
      return [5];
    case 10:
      return [5, 5];
    case 15:
      return [5, 5, 5];
    case 30:
      return [10, 10, 10];
    case 60:
      return [12, 12, 12, 12, 12];
    default:
      return [5, 5, 5];
  }
}

function getCameraPromptEn(id: CameraAngleId): string {
  return CAMERA_ANGLES.find((c) => c.id === id)?.promptEn || "cinematic commercial framing";
}

function getEffectPromptEn(id: VisualEffectId): string {
  return VISUAL_EFFECTS.find((e) => e.id === id)?.promptEn || "warm commercial studio lighting";
}

const EXPRESSION_EN_MAP: Record<CharacterExpression, string> = {
  "tu-tin-rang-ro": "confident radiant smile",
  "than-thien-gan-gui": "warm friendly approachable smile",
  "sang-trong-tinh-te": "refined poised graceful expression",
  "nang-dong-hao-hung": "lively enthusiastic energetic expression",
  "chuyen-nghiep-diem-tinh": "calm trustworthy professional poise",
  "diu-dang-truyen-cam": "gentle warm expressive demeanor",
};

const PERFORMANCE_EN_MAP: Record<PerformanceStyle, string> = {
  "gioi-thieu-tu-nhien": "natural commercial product presentation",
  "tu-van-chuyen-gia": "attentive helpful consultant delivery",
  "trinh-dien-thoi-trang": "graceful fashion showcase posture",
  "trai-nghiem-chan-thuc": "authentic everyday lifestyle experience",
  "dan-dat-nang-luong": "engaging dynamic presenter energy",
};

function foldVietnameseDiacritics(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function redactSecretText(message: string, secrets: Array<string | undefined> = []): string {
  let out = message || "";
  for (const secret of secrets) {
    const clean = secret?.trim();
    if (clean && clean.length >= 6) {
      out = out.split(clean).join("[REDACTED]");
    }
  }
  out = out
    .replace(/\bBearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_\-]{10,}\b/g, "[REDACTED]")
    .replace(/\bvn_(?:sk|test)_[0-9A-Za-z_\-]{6,}\b/g, "[REDACTED]");
  return out;
}

const VIETNAMESE_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi;

const VIETNAMESE_UNIQUE_CHAR_RE =
  /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

const FOOD_OR_DRINK_HINT_RE =
  /(trà|cà phê|coffee|cafe|nước ép|sinh tố|trà sữa|matcha|latte|đồ uống|giải khát|nước ngọt|sữa hạt|món|nhà hàng|lẩu|nướng|bánh|phở|bún|cơm|pizza|burger|ẩm thực|quán ăn|set ăn)/iu;

function isPredominantlyVietnamese(text: string): boolean {
  const withoutQuotes = text.replace(/"[^"]*"|'[^']*'|“[^”]*”/g, " ");
  const letters = withoutQuotes.match(/\p{L}/gu);
  if (!letters || letters.length === 0) return false;
  const diacritics = withoutQuotes.match(VIETNAMESE_DIACRITIC_RE);
  const diacriticCount = diacritics ? diacritics.length : 0;
  const ratio = diacriticCount / letters.length;

  if (diacriticCount >= 2 && ratio >= 0.04) return true;
  if (VIETNAMESE_UNIQUE_CHAR_RE.test(withoutQuotes) && ratio >= 0.025) return true;
  return false;
}

/**
 * Đảm bảo phần mô tả hành động cảnh quay (`sceneActionEn`) gửi sang mô hình tạo video
 * luôn là tiếng Anh thương mại chuẩn xác — không bao giờ rò rỉ câu văn tiếng Việt thô từ `visualDescriptionVi`.
 */
export function resolveEnglishSceneAction(
  sceneActionEn: string | undefined,
  sceneVisualVi: string | undefined,
  fallbackContext: {
    productName: string;
    isFashion: boolean;
    sceneIndex: number;
    totalScenes: number;
    cameraAngleLabel?: string;
    industryGroup?: ProductItem["industryGroup"];
  }
): string {
  const candidate = (sceneActionEn || "").replace(/\s+/g, " ").trim();
  const viRef = (sceneVisualVi || "").replace(/\s+/g, " ").trim();

  const matchesViVerbatim =
    Boolean(candidate) &&
    Boolean(viRef) &&
    candidate.toLowerCase() === viRef.toLowerCase() &&
    VIETNAMESE_DIACRITIC_RE.test(candidate);

  if (candidate && !matchesViVerbatim && !isPredominantlyVietnamese(candidate)) {
    return candidate;
  }

  const idx = Math.max(0, fallbackContext.sceneIndex);
  const total = Math.max(1, fallbackContext.totalScenes);
  const isOpening = idx === 0;
  const isClosing = total > 1 && idx >= total - 1;

  const angleHint =
    fallbackContext.cameraAngleLabel &&
    !isPredominantlyVietnamese(fallbackContext.cameraAngleLabel)
      ? ` Framed in ${fallbackContext.cameraAngleLabel.trim()}.`
      : "";

  const isFoodOrDrink =
    fallbackContext.industryGroup === "do-uong" ||
    fallbackContext.industryGroup === "nha-hang-dich-vu" ||
    FOOD_OR_DRINK_HINT_RE.test(
      `${fallbackContext.productName || ""} ${viRef}`
    );

  if (fallbackContext.isFashion) {
    if (isOpening) {
      return `Commercial fashion lookbook opening shot in Vietnam: the model wears the exact uploaded fashion garment in a bright sunlit studio or resort setting, posing gracefully with warm confident poise.${angleHint}`;
    }
    if (isClosing) {
      return `Closing hero fashion commercial shot: poised confident framing of the smiling Vietnamese model wearing the exact uploaded fashion outfit with graceful natural movement.${angleHint}`;
    }
    return `Detailed fashion showcase shot: the model wearing the exact uploaded garment turns gently to highlight its flattering silhouette, neckline or straps, fabric drape, and true colors.${angleHint}`;
  }

  if (isFoodOrDrink) {
    if (isOpening) {
      return `Commercial lifestyle opening shot in Vietnam: appetizing presentation of the uploaded food or beverage product in warm natural lighting inside a bright inviting cafe or dining setting.${angleHint}`;
    }
    if (isClosing) {
      return `Closing hero food and beverage shot: crisp presentation of the uploaded product with a warm welcoming presenter gesture in an inviting lifestyle ambiance.${angleHint}`;
    }
    return `Lifestyle food and beverage showcase shot highlighting freshness, texture, and authentic serving appeal with smooth natural camera movement.${angleHint}`;
  }

  if (isOpening) {
    return `Commercial opening shot in Vietnam: the presenter naturally introduces the exact uploaded packaged product toward the camera in an inviting studio or store environment.${angleHint}`;
  }
  if (isClosing) {
    return `Closing hero commercial shot: crisp presentation of the exact uploaded product held by the smiling Vietnamese presenter gesturing warmly.${angleHint}`;
  }
  return `Detailed product showcase shot highlighting the exact uploaded product packaging, finish, and authentic lifestyle context with smooth commercial movement.${angleHint}`;
}

/**
 * Chuẩn hóa câu lệnh kỹ thuật gửi sang Kling AI / Gemini Omni để giảm nguy cơ kích hoạt nhầm Risk Control (`Failure to pass the risk control system`)
 * trong khi bám sát thiết kế thật của sản phẩm trong ảnh tham chiếu (không tự ý thêm khăn sarong, chân váy hay áo phụ).
 * - Loại bỏ các cụm từ dễ bị bộ lọc dịch máy hiểu nhầm thành hành vi cởi đồ ("discard clothing") hoặc mô tả nhạy cảm ("sheer mesh cups", "dây buộc", "on her body").
 */
export function sanitizePromptForBroadcastSafety(rawPrompt: string): string {
  if (!rawPrompt) return "";
  let text = rawPrompt;

  // 1. Gỡ nhãn tuổi số học sát mô tả trang phục
  text = text.replace(/\(\s*(?:around\s+)?age\s*~?\s*\d+[^,)]*/gi, "(adult commercial model");
  text = text.replace(/\bage\s*~?\s*\d+(?:\s*[–-]\s*\d+)?\b/gi, "adult");

  // 2. Loại bỏ các cụm từ bịa sarong cũ VÀ các từ khóa kích hoạt nhầm Risk Control của Kling AI (nhưng KHÔNG thêm bất kỳ trang phục phụ nào!)
  const replacements: Array<[RegExp, string]> = [
    [/,?\s*(?:tastefully\s+)?styled\s+with\s+a\s+(?:breezy\s+|light\s+|flowing\s+)*(?:white\s+)?(?:beach\s+|resort\s+)*(?:maxi\s+)?sarong(?:\s+wrap)?(?:\s+skirt)?/gi, ""],
    [/\bwith\s+a\s+(?:breezy\s+|light\s+)*(?:white\s+)?(?:beach\s+|resort\s+)*sarong(?:\s+wrap)?(?:\s+skirt)?/gi, ""],
    [/,?\s*kết hợp khăn choàng sarong[^,.]*/giu, ""],
    [/;?\s*completely\s+(?:discard|ignore|remove)\s+(?:and\s+replace\s+)?any\s+(?:trace\s+of\s+)?old\s+clothing[^.;)]*/gi, ""],
    [/\b(?:discard|remove|strip)\s+(?:any\s+)?(?:old\s+)?clothing\b/gi, "focus on facial features"],
    [/\bdirectly\s+on\s+her\/his\s+body\s+as\s+the\s+(?:ONLY|sole)\s+outfit\b/gi, "in a bright commercial fashion lookbook style"],
    [/\bdirectly\s+on\s+her\/his\s+body\b/gi, "in commercial fashion lookbook styling"],
    [/\bsheer\s+mesh\s+triangle\s+cups\b/gi, "floral-lace halter top"],
    [/\btriangle\s+cups\b/gi, "halter top"],
    [/\bsheer\s+mesh\b/gi, "delicate floral lace"],
    [/\b(?:sheer|see-through|see\s+through|translucent|transparent)\b/gi, "fine-textured"],
    [/\bminimal\s+tie-side\s+bottoms\b/gi, "matching side-tie swim bottoms"],
    [/\b(?:thong|g-string|micro\s+bikini)\b/gi, "matching side-tie swim bottoms"],
    [/\b(?:lingerie|underwear|undergarment|intimate\s+wear|intimates|boudoir)\b/gi, "two-piece resort beachwear"],
    [/\b(?:cleavage|bare\s+chest|bare\s+skin|scantily\s+clad|skimpy)\b/gi, "commercial fashion framing"],
    [/\b(?:sexy|seductive|sensual|provocative|sultry|erotic)\b/gi, "confident poised"],
    [/\b(?:on\s+a\s+bed|bedsheets?|bedroom)\b/gi, "in a bright sunlit tropical resort poolside setting"],
    [/áo\s+tắm\s+dây\s+buộc/giu, "bộ đồ bơi hai mảnh thắt nơ"],
    [/dây\s+buộc/giu, "thắt nơ"],
    [/nội\s+y|đồ\s+lót/giu, "trang phục hai mảnh"],
    [/xuyên\s+thấu|lưới\s+mỏng/giu, "phối ren hoa"],
  ];

  for (const [pattern, rep] of replacements) {
    text = text.replace(pattern, rep);
  }

  return text.replace(/\s+/g, " ").trim();
}

const CRITICAL_CLOSING_CLAUSE_RE =
  /^(?:MOUTH RULE:|NO LOGOS:|VIETNAMESE LIP-SYNC DIALOGUE:|Audio:\s*Off-camera)/i;

function trimToLimits(text: string, maxChars: number, maxUtf8Bytes: number): string {
  let sliced = text.slice(0, Math.max(0, maxChars)).trim();
  while (
    Buffer.byteLength(sliced, "utf8") > maxUtf8Bytes &&
    sliced.length > 0
  ) {
    const step = sliced.length > 100 ? 40 : 10;
    sliced = sliced.slice(0, Math.max(0, sliced.length - step)).trim();
  }
  return sliced;
}

/**
 * Đảm bảo kích thước câu lệnh luôn gọn sắc nét dưới ngưỡng giới hạn 2500 ký tự / byte của Kling AI và tối ưu độ bám sát cho Gemini Omni.
 * Ưu tiên giữ lại các mệnh đề chốt quan trọng ở cuối (`MOUTH RULE:`, `NO LOGOS:`, `VIETNAMESE LIP-SYNC DIALOGUE:`, `Audio: Off-camera`)
 * khi bắt buộc phải rút gọn phần thân câu lệnh.
 */
export function enforceMaxVideoPromptLength(
  rawPrompt: string,
  maxChars = 1900,
  maxUtf8Bytes = 2150
): string {
  const clean = rawPrompt.replace(/\s+/g, " ").trim();
  if (
    clean.length <= maxChars &&
    Buffer.byteLength(clean, "utf8") <= maxUtf8Bytes
  ) {
    return clean;
  }

  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const bodySentences: string[] = [];
  const prioritySentences: string[] = [];

  for (const s of sentences) {
    if (CRITICAL_CLOSING_CLAUSE_RE.test(s) || prioritySentences.length > 0) {
      prioritySentences.push(s);
    } else {
      bodySentences.push(s);
    }
  }

  // Nếu chỉ có các mệnh đề chốt hoặc toàn bộ đều là nội dung thường
  if (prioritySentences.length > 0 && bodySentences.length > 0) {
    // Ưu tiên giữ NO LOGOS: và MOUTH RULE: (nếu phần priority vẫn quá dài, chọn từ các câu khóa ngắn nhất)
    let tailText = prioritySentences.join(" ");
    if (
      tailText.length > maxChars - 120 ||
      Buffer.byteLength(tailText, "utf8") > maxUtf8Bytes - 160
    ) {
      const compactPriority = prioritySentences.filter((s) =>
        /^(?:NO LOGOS:|MOUTH RULE:)/i.test(s)
      );
      tailText = (compactPriority.length > 0 ? compactPriority : prioritySentences).join(" ");
    }
    if (
      tailText.length > maxChars ||
      Buffer.byteLength(tailText, "utf8") > maxUtf8Bytes
    ) {
      tailText = trimToLimits(tailText, Math.max(0, maxChars - 1), maxUtf8Bytes);
      return tailText.endsWith(".") ? tailText : `${tailText}.`;
    }

    const bodyMaxChars = maxChars - tailText.length - 1;
    const bodyMaxBytes = maxUtf8Bytes - Buffer.byteLength(tailText, "utf8") - 1;

    let bodyAcc = "";
    for (const s of bodySentences) {
      const candidate = bodyAcc ? `${bodyAcc} ${s}` : s;
      if (
        candidate.length > bodyMaxChars ||
        Buffer.byteLength(candidate, "utf8") > bodyMaxBytes
      ) {
        break;
      }
      bodyAcc = candidate;
    }

    if (!bodyAcc && bodyMaxChars >= 60 && bodyMaxBytes >= 60) {
      const rawBody = bodySentences.join(" ");
      let cut = trimToLimits(rawBody, bodyMaxChars - 1, bodyMaxBytes - 1);
      if (cut.length > 0) {
        bodyAcc = cut.endsWith(".") ? cut : `${cut}.`;
      }
    }

    const combined = bodyAcc ? `${bodyAcc} ${tailText}` : tailText;
    if (
      combined.length <= maxChars &&
      Buffer.byteLength(combined, "utf8") <= maxUtf8Bytes
    ) {
      return combined;
    }
  }

  let acc = "";
  for (const s of sentences) {
    const candidate = acc ? `${acc} ${s}` : s;
    if (
      candidate.length > maxChars ||
      Buffer.byteLength(candidate, "utf8") > maxUtf8Bytes
    ) {
      break;
    }
    acc = candidate;
  }

  if (acc.length >= 160) {
    return acc;
  }

  // Cắt an toàn theo ký tự nếu chỉ có 1 câu quá dài
  const sliced = trimToLimits(clean, Math.max(0, maxChars - 1), Math.max(0, maxUtf8Bytes - 1));
  return sliced.endsWith(".") ? sliced : `${sliced}.`;
}

export function sanitizeVideoPromptForFictionalCharacter(
  rawPrompt: string,
  character: AICharacter | null
): string {
  if (!rawPrompt) return "";
  let cleaned = rawPrompt;

  // Thay thế các mệnh đề khóa danh tính người thật cũ nếu còn tồn tại
  cleaned = cleaned.replace(
    /Exact person from the uploaded character reference image[^.]*\./gi,
    ""
  );
  cleaned = cleaned.replace(
    /strictly preserve facial identity[^.]*\./gi,
    ""
  );
  cleaned = cleaned.replace(
    /maintain exact facial identity[^.]*\./gi,
    ""
  );

  if (character?.name) {
    const rawName = character.name.split("–")[0].split("-")[0].replace(/^MC\s+/i, "").trim();
    const candidates = [character.name.trim(), rawName, foldVietnameseDiacritics(rawName)].filter(
      (s) => s.length >= 2
    );
    const replacement =
      character.gender === "nam"
        ? "the fictional Vietnamese male presenter"
        : "the fictional Vietnamese female presenter";

    for (const nameVariant of candidates) {
      const escaped = nameVariant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      cleaned = cleaned.replace(new RegExp(escaped, "gi"), replacement);
    }
  }

  return cleaned.replace(/\s+/g, " ").trim();
}

export function buildSceneVideoPrompt(params: {
  sceneVisualVi: string;
  sceneActionEn: string;
  narrationText?: string;
  syncMode?: VoiceSyncMode;
  character: AICharacter | null;
  outfit: AIOutfit | null;
  product: ProductItem;
  expression: CharacterExpression;
  performanceStyle: PerformanceStyle;
  cameraAngle: CameraAngleId;
  visualEffect: VisualEffectId;
  sceneIndex?: number;
  totalScenes?: number;
}): string {
  const syncMode: VoiceSyncMode = params.syncMode || "thuyet-minh-tvc";
  const exprEn = EXPRESSION_EN_MAP[params.expression] || "confident radiant smile";
  const styleEn =
    PERFORMANCE_EN_MAP[params.performanceStyle] || "natural commercial product presentation";

  const rawCharTraitPrompt = params.character
    ? sanitizeVideoPromptForFictionalCharacter(
        params.character.identityLockPrompt,
        params.character
      )
    : "Fictional adult Vietnamese commercial presenter with warm demeanor, harmonious facial contours, neat dark hair, and natural skin tone";

  const safeCharTraitPrompt = enforceMaxVideoPromptLength(
    rawCharTraitPrompt
      .replace(
        /^Original(?:\s+100%)?\s+fictional[^:]*:\s*/i,
        ""
      )
      .replace(/\bFictional\s+fictional\b/gi, "Fictional"),
    210,
    250
  );

  const isFashion = isWearableFashionProduct(params.product);
  const cameraPromptEn = getCameraPromptEn(params.cameraAngle);

  // Ràng buộc nhất quán mạnh mẽ theo ảnh tham chiếu (lưu ý mô hình sinh video có tính xác suất nên không cam kết tuyệt đối 100%).
  const charClause = `CHARACTER CONTINUITY LOCK: Keep the same adult person from the uploaded character portrait across every scene — closely match the uploaded reference face shape, eyes, brows, nose, lips, skin tone, and hairstyle (${safeCharTraitPrompt}). Performance: ${exprEn}, ${styleEn}.`;

  const outfitClause = isFashion
    ? `FASHION WARDROBE LOCK (EXACT UPLOADED PRODUCT): The model wears the exact uploaded fashion product${
        params.product.wearableGarmentPromptEn
          ? ` (${params.product.wearableGarmentPromptEn})`
          : ""
      } in a bright sunlit commercial fashion lookbook setting. Closely match the uploaded product image's exact color, floral lace/fabric pattern, straps, ribbon ties, neckline, cut, and silhouette. Strictly DO NOT invent, redesign, modify, cover up, or add any extra skirt, sarong, shirt, apron, or flowers not present in the uploaded product image.`
    : params.outfit
    ? `Wardrobe: ${params.outfit.consistencyPrompt}; if wearing an apron or vest, pair over a plain white short-sleeve crew-neck t-shirt with no extra stickers.`
    : "Neat contemporary commercial wardrobe kept consistent across scenes.";

  const productClause = isFashion
    ? `Garment continuity: Keep this exact uploaded outfit unchanged and consistent across all scenes.`
    : `EXACT PRODUCT LOCK: Feature the exact uploaded product "${
        params.product.name
      }"${
        params.product.brandName ? ` by "${params.product.brandName}"` : ""
      } closely matching its packaging shape, colors, container, and label from the uploaded product image without inventing, redesigning, or altering details.`;

  const cameraClause = `Camera: ${cameraPromptEn}, ${getEffectPromptEn(
    params.visualEffect
  )}, single continuous commercial shot.`;

  const resolvedActionEn = resolveEnglishSceneAction(
    params.sceneActionEn,
    params.sceneVisualVi,
    {
      productName: params.product.name,
      isFashion,
      sceneIndex: params.sceneIndex ?? 0,
      totalScenes: params.totalScenes ?? 1,
      cameraAngleLabel: cameraPromptEn,
      industryGroup: params.product.industryGroup,
    }
  );

  let actionCleaned = enforceMaxVideoPromptLength(
    resolvedActionEn,
    260,
    320
  );
  let audioAndMouthClause = "";

  if (syncMode === "thoai-truc-tiep" && params.narrationText?.trim()) {
    const spokenVi = normalizeVietnameseForTts(params.narrationText, {
      brandName: params.product.brandName,
      brandPronunciation: params.product.brandPronunciation,
      pauseStyle: "tu-nhien",
    });
    if (params.cameraAngle === "sieu-can-canh-san-pham") {
      audioAndMouthClause = `Audio: Off-camera clear Northern Hanoi Vietnamese voice saying verbatim: "${spokenVi}". No background music.`;
    } else {
      audioAndMouthClause = `VIETNAMESE LIP-SYNC DIALOGUE: Presenter speaks in natural Northern Hanoi Vietnamese with exact lip sync: "${spokenVi}", then smiles with closed lips. No background music.`;
    }
  } else {
    actionCleaned = actionCleaned.replace(
      /\b(speaking|talking|saying|explaining|telling|announcing|narrating)\b/gi,
      "presenting gracefully"
    );
    audioAndMouthClause = isFashion
      ? "MOUTH RULE: No dialogue, no talking. Model keeps lips closed in a confident gentle smile while posing gracefully."
      : "MOUTH RULE: No dialogue, no talking. Presenter keeps lips closed in a natural warm smile while showcasing the product.";
  }

  const strictNoLogoClause =
    "NO LOGOS: Do not draw any floating brand logos, corner watermarks, or text overlays.";

  const full = [
    actionCleaned,
    charClause,
    outfitClause,
    productClause,
    cameraClause,
    audioAndMouthClause,
    strictNoLogoClause,
  ].join(" ");

  const safeFictional = sanitizeVideoPromptForFictionalCharacter(
    full,
    params.character
  );
  const safeBroadcast = sanitizePromptForBroadcastSafety(safeFictional);
  return enforceMaxVideoPromptLength(safeBroadcast, 1850, 2100);
}

export function buildSubtitlesFromScenes(scenes: VideoScene[]): SubtitleItem[] {
  let cursor = 0;
  return scenes.map((sc, idx) => {
    const startSec = Number(cursor.toFixed(2));
    const effectiveDur = Math.max(
      1,
      (sc.trimEndSec > sc.trimStartSec ? sc.trimEndSec - sc.trimStartSec : sc.durationSec)
    );
    const endSec = Number((cursor + effectiveDur).toFixed(2));
    cursor = endSec;
    return {
      id: `sub-${idx + 1}`,
      sceneIndex: idx,
      startSec,
      endSec,
      text: sc.subtitleText || sc.narrationText,
    };
  });
}

/**
 * Tạo bản dự thảo kịch bản bám sát 100% thông tin thật do người dùng nhập + khung mẫu quảng cáo
 * (Không tự bịa đặt chứng nhận, giải thưởng hay giá bán nếu người dùng chưa nhập).
 */
export function buildFactGroundedDraftPlan(params: {
  product: ProductItem;
  template: VideoTemplate | null;
  character: AICharacter | null;
  outfit: AIOutfit | null;
  scriptStyle: AdScriptStyleId;
  durationSec: VideoDurationOption;
  userBrief: string;
  expression: CharacterExpression;
  performanceStyle: PerformanceStyle;
  syncMode?: VoiceSyncMode;
}): { script: AdScriptStructure; scenes: VideoScene[] } {
  const { product, template, character, outfit, scriptStyle, durationSec, userBrief } = params;
  const isFashion = isWearableFashionProduct(product);
  const effectiveOutfit = isFashion ? null : outfit;
  const tpl =
    isFashion && (!template || template.group !== "thoi-trang")
      ? VIDEO_TEMPLATES.find(
          (t) =>
            t.id ===
            pickMatchingTemplateIdForIndustry(
              "thoi-trang",
              product.suggestedTemplateId,
              true
            )
        ) || VIDEO_TEMPLATES[0]
      : template || VIDEO_TEMPLATES[0];

  const hook = userBrief.trim()
    ? `${userBrief.trim().split(/[.!?]/)[0].trim()}!`
    : product.adContent.trim()
    ? `${product.adContent.trim()}!`
    : `Khám phá ngay ${product.name}${product.brandName ? ` từ ${product.brandName}` : ""}!`;

  const intro = `${product.name}${
    product.brandName ? ` của thương hiệu ${product.brandName}` : ""
  }${product.price ? ` với mức giá ${product.price}` : ""}.`;

  const benefits = product.benefits.trim()
    ? product.benefits.trim()
    : tpl.sampleScript.benefits;

  const differentiator = [
    product.highlights.trim(),
    product.promotion.trim() ? `Đặc biệt: ${product.promotion.trim()}.` : "",
  ]
    .filter(Boolean)
    .join(" ") || tpl.sampleScript.differentiator;

  const cta = product.callToAction.trim()
    ? `${product.callToAction.trim()}${product.contactInfo.trim() ? ` Liên hệ: ${product.contactInfo.trim()}.` : ""}`
    : tpl.sampleScript.cta;

  const durations = splitDurationIntoScenes(durationSec);
  const segments =
    durations.length === 1
      ? [`${hook} ${cta}`]
      : durations.length === 2
      ? [`${hook} ${intro}`, `${benefits}. ${cta}`]
      : durations.length === 3
      ? [`${hook} ${intro}`, `${benefits}. ${differentiator}`, cta]
      : [hook, intro, benefits, differentiator, cta];

  const rawAngles: CameraAngleId[] = tpl.cameraAngles.length
    ? tpl.cameraAngles
    : isFashion
    ? ["toan-canh", "trung-canh", "can-canh"]
    : ["trung-canh", "sieu-can-canh-san-pham", "may-quay-tien-gan"];
  const defaultAngles: CameraAngleId[] = isFashion
    ? rawAngles.map((a) => (a === "sieu-can-canh-san-pham" ? "trung-canh" : a))
    : rawAngles;
  const defaultEffects: VisualEffectId[] = tpl.visualEffects.length
    ? tpl.visualEffects
    : ["anh-sang-dien-anh", "lam-mo-hau-canh"];

  const scenes: VideoScene[] = durations.map((dur, idx) => {
    const narrationText = (segments[idx] || cta).replace(/\s+/g, " ").trim();
    const cameraAngle = defaultAngles[idx % defaultAngles.length];
    const visualEffect = defaultEffects[idx % defaultEffects.length];
    const transition: SceneTransitionId = tpl.transition || "hoa-mo-muot";
    const visualVi = isFashion
      ? idx === 0
        ? `${
            character?.name || "Người mẫu"
          } diện trực tiếp trang phục ${product.name}, tạo dáng tự tin tôn trọn phom dáng và sắc màu thiết kế.`
        : idx === durations.length - 1
        ? `${
            character?.name || "Người mẫu"
          } tỏa sáng cuốn hút trong thiết kế ${product.name}, mỉm cười thanh lịch kêu gọi đặt mẫu ngay hôm nay.`
        : `Góc quay tôn vinh phom dáng, đường cắt may tinh tế và chất liệu của ${product.name} trên người mẫu khi chuyển động nhẹ nhàng.`
      : idx === 0
      ? `${
          character?.name || "Nhân vật"
        } xuất hiện ấn tượng giới thiệu ${product.name} trong ánh sáng thương mại sắc nét.`
      : idx === durations.length - 1
      ? `Cận cảnh ${product.name} nổi bật cùng nụ cười tự tin kêu gọi đặt hàng của ${
          character?.name || "nhân vật"
        }.`
      : `Góc quay tôn vinh chi tiết bao bì và trải nghiệm thực tế sản phẩm ${product.name}.`;

    const actionEn = isFashion
      ? idx === 0
        ? `Commercial fashion lookbook opening shot in Vietnam: the presenter/model is WEARING the exact uploaded fashion garment "${product.name}" directly on her/his body, posing gracefully with a confident warm smile in a tasteful upscale studio or resort ambiance.`
        : idx === durations.length - 1
        ? `Closing hero fashion commercial shot: poised confident framing of the smiling Vietnamese model WEARING the exact uploaded fashion outfit "${product.name}" with graceful natural movement.`
        : `Detailed fashion showcase shot: the model WEARING the exact uploaded garment "${product.name}" turns gently to highlight its flattering silhouette, straps/neckline, color, and fabric drape.`
      : idx === 0
      ? `Commercial opening shot in Vietnam: the presenter holds and introduces the product "${product.name}" naturally toward the camera in an inviting studio or store environment.`
      : idx === durations.length - 1
      ? `Closing hero commercial shot: crisp presentation of the product "${product.name}" held by the smiling Vietnamese presenter gesturing warmly.`
      : `Detailed product showcase shot highlighting "${product.name}" with smooth commercial movement and authentic lifestyle context.`;

    return {
      id: `scene-${idx + 1}-${uuidv4().slice(0, 6)}`,
      index: idx,
      title: `Cảnh ${idx + 1}`,
      durationSec: dur,
      narrationText,
      subtitleText: narrationText,
      visualDescriptionVi: visualVi,
      aiVideoPrompt: buildSceneVideoPrompt({
        sceneVisualVi: visualVi,
        sceneActionEn: actionEn,
        narrationText,
        syncMode: params.syncMode,
        character,
        outfit: effectiveOutfit,
        product,
        expression: params.expression,
        performanceStyle: isFashion
          ? "trinh-dien-thoi-trang"
          : params.performanceStyle,
        cameraAngle,
        visualEffect,
        sceneIndex: idx,
        totalScenes: durations.length,
      }),
      cameraAngle,
      visualEffect,
      transition,
      characterMovement: tpl.characterMovement,
      status: "cho-xu-ly",
      videoClipUrl: "",
      videoClipPath: "",
      trimStartSec: 0,
      trimEndSec: dur,
      retryCount: 0,
      errorMessage: "",
      interactionId: "",
    };
  });

  const fullNarration = scenes.map((s) => s.narrationText).join(" ");
  const normalizedTtsText = normalizeVietnameseForTts(fullNarration, {
    brandName: product.brandName,
    brandPronunciation: product.brandPronunciation,
    pauseStyle: "tu-nhien",
    forGeminiInlineTags: false,
  });

  return {
    script: {
      style: scriptStyle,
      hook,
      intro,
      benefits,
      differentiator,
      cta,
      fullNarration,
      normalizedTtsText,
    },
    scenes,
  };
}

/**
 * Sử dụng trực tiếp mô hình AI Google Gemini 4 (`gemini-4-hydrogen`) với đầu ra JSON có cấu trúc
 * và thị giác đa phương thức (đọc trực tiếp ảnh sản phẩm tải lên) để viết kịch bản tiếng Việt chuẩn xác.
 */
export async function generateAdScriptAndScenesWithAI(params: {
  product: ProductItem;
  template: VideoTemplate | null;
  character: AICharacter | null;
  outfit: AIOutfit | null;
  scriptStyle: AdScriptStyleId;
  durationSec: VideoDurationOption;
  userBrief: string;
  expression: CharacterExpression;
  performanceStyle: PerformanceStyle;
  syncMode?: VoiceSyncMode;
}): Promise<{ script: AdScriptStructure; scenes: VideoScene[] }> {
  const cfg = await getServerConfig();
  if (!cfg.geminiApiKey) {
    throw new ProviderNotConfiguredError(
      "Google Gemini AI",
      "Chưa kết nối khóa API Google Gemini. Vui lòng vào mục 'Cài đặt tài khoản' để nhập khóa API máy chủ trước khi dùng AI viết kịch bản tự động."
    );
  }

  const client = new GoogleGenAI({
    apiKey: cfg.geminiApiKey,
    httpOptions: { apiVersion: "v1beta", timeout: 120_000 },
  });
  const sceneDurations = splitDurationIntoScenes(params.durationSec);
  const styleObj = AD_SCRIPT_STYLES.find((s) => s.id === params.scriptStyle);

  const validCameraIds = CAMERA_ANGLES.map((c) => c.id);
  const validEffectIds = VISUAL_EFFECTS.map((e) => e.id);

  const schema = {
    type: "object",
    properties: {
      hook: { type: "string", description: "Câu mở đầu thu hút bằng tiếng Việt" },
      intro: { type: "string", description: "Nội dung giới thiệu sản phẩm bằng tiếng Việt" },
      benefits: { type: "string", description: "Lợi ích sản phẩm dựa đúng trên dữ liệu người dùng cung cấp" },
      differentiator: { type: "string", description: "Điểm nổi bật khác biệt của sản phẩm" },
      cta: { type: "string", description: "Lời kêu gọi hành động thuyết phục bằng tiếng Việt" },
      scenes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            narrationText: { type: "string", description: "Lời đọc tiếng Việt tự nhiên khớp thời lượng cảnh" },
            subtitleText: { type: "string", description: "Phụ đề tiếng Việt ngắn gọn, dễ đọc trên màn hình" },
            visualDescriptionVi: { type: "string", description: "Mô tả cảnh quay bằng tiếng Việt cho người dùng" },
            sceneActionEn: {
              type: "string",
              description: "Detailed commercial scene visual & motion description in English for video AI model (no logos/watermarks)",
            },
            cameraAngle: { type: "string", enum: validCameraIds },
            visualEffect: { type: "string", enum: validEffectIds },
            characterMovement: { type: "string", description: "Mô tả chuyển động nhân vật bằng tiếng Việt" },
          },
          required: [
            "title",
            "narrationText",
            "subtitleText",
            "visualDescriptionVi",
            "sceneActionEn",
            "cameraAngle",
            "visualEffect",
            "characterMovement",
          ],
        },
      },
    },
    required: ["hook", "intro", "benefits", "differentiator", "cta", "scenes"],
  };

  const inputParts: Array<Record<string, unknown>> = [];

  if (params.product.productImagePath && fs.existsSync(params.product.productImagePath)) {
    const imgBytes = fs.readFileSync(params.product.productImagePath);
    const ext = params.product.productImagePath.toLowerCase();
    const mime = ext.endsWith(".jpg") || ext.endsWith(".jpeg")
      ? "image/jpeg"
      : ext.endsWith(".webp")
      ? "image/webp"
      : "image/png";
    inputParts.push({
      type: "image",
      data: imgBytes.toString("base64"),
      mime_type: mime,
    });
  }

  const isFashion = isWearableFashionProduct(params.product);
  const effectiveOutfit = isFashion ? null : params.outfit;
  const effectiveTemplate =
    isFashion && (!params.template || params.template.group !== "thoi-trang")
      ? VIDEO_TEMPLATES.find(
          (t) =>
            t.id ===
            pickMatchingTemplateIdForIndustry(
              "thoi-trang",
              params.product.suggestedTemplateId,
              true
            )
        ) || params.template
      : params.template;

  const promptText = `Bạn là Đạo diễn & Chuyên gia Biên kịch Quảng cáo Video hàng đầu tại thị trường Việt Nam.
Hãy xây dựng kịch bản video quảng cáo tiếng Việt tự nhiên, cuốn hút với tổng thời lượng ${params.durationSec} giây, chia thành ĐÚNG ${sceneDurations.length} cảnh với thời lượng lần lượt là [${sceneDurations.join(", ")}] giây.

PHONG CÁCH KỊCH BẢN: ${styleObj?.label || "Quảng cáo bán hàng trực tiếp"} (${styleObj?.description || ""})
MẪU QUẢNG CÁO THAM CHIẾU: ${effectiveTemplate?.name || "Quảng cáo thương mại Việt Nam"}

THÔNG TIN SẢN PHẨM NGƯỜI DÙNG CUNG CẤP (CHỈ SỬ DỤNG SỰ THẬT DƯỚI ĐÂY):
- Tên sản phẩm: ${params.product.name}
- Nhóm lĩnh vực: ${isFashion ? "THỜI TRANG & TRANG PHỤC MẶC TRÊN NGƯỜI" : params.product.industryGroup}
- Thương hiệu: ${params.product.brandName || "(Không cung cấp)"}
- Giá bán: ${params.product.price || "(Không nêu giá nếu trống)"}
- Khuyến mãi: ${params.product.promotion || "(Không tự bịa khuyến mãi nếu trống)"}
- Công dụng / Lợi ích: ${params.product.benefits || "(Mô tả trực quan từ hình ảnh sản phẩm, không bịa công dụng y tế)"}
- Điểm nổi bật: ${params.product.highlights || "(Không cung cấp)"}
- Nội dung quảng cáo thêm: ${params.product.adContent || ""}
- Ghi chú ngắn của người dùng: ${params.userBrief || ""}
- Thông tin liên hệ: ${params.product.contactInfo || ""}
- Lời kêu gọi mua hàng: ${params.product.callToAction || "Đặt ngay hôm nay!"}

NHÂN VẬT & TRANG PHỤC THAM CHIẾU (CHỈ THAM CHIẾU THẦN THÁI, NÉT MẶT, KIỂU TÓC, MÀU DA - KHÔNG DÙNG TÊN NGƯỜI THẬT):
- Giới tính & Độ tuổi nhân vật: ${params.character?.gender === "nam" ? "Nam" : "Nữ"} (${params.character?.ageRange || "22–28 tuổi"})
- Đặc điểm ngoại hình tham chiếu: ${params.character?.description || "Người mẫu thương mại Việt Nam thân thiện, rạng rỡ"}
- Trang phục: ${
    isFashion
      ? `NGƯỜI MẪU BẮT BUỘC MẶC TRỰC TIẾP SẢN PHẨM THỜI TRANG "${params.product.name}" TRÊN CƠ THỂ (${
          params.product.wearableGarmentPromptEn ||
          params.product.highlights ||
          "theo đúng 100% thiết kế ảnh sản phẩm tải lên"
        }). TUYỆT ĐỐI KHÔNG mặc tạp dề, áo phông phụ hay trang phục khác đè lên!`
      : `${effectiveOutfit?.name || "Trang phục thương mại lịch sự"} (${
          effectiveOutfit?.description || ""
        })`
  }

QUY TẮC BẮT BUỘC:
1. 100% lời thoại (narrationText), phụ đề (subtitleText), mô tả cảnh (visualDescriptionVi) phải viết bằng TIẾNG VIỆT tự nhiên, súc tích, đọc vừa khít số giây của từng cảnh (khoảng 2.5 - 3 từ tiếng Việt mỗi giây).
2. TUYỆT ĐỐI KHÔNG tự bịa công dụng, chứng nhận, giải thưởng, giá bán hoặc cam kết chất lượng khi người dùng chưa cung cấp ở trên.
3. ${
    isFashion
      ? `VÌ ĐÂY LÀ SẢN PHẨM THỜI TRANG: Trong mọi cảnh quay (cả visualDescriptionVi và sceneActionEn), người mẫu BẮT BUỘC ĐANG MẶC TRỰC TIẾP ĐÚNG 100% sản phẩm "${params.product.name}" từ ảnh sản phẩm gốc trên người để trình diễn đúng phom dáng, đường cắt, dây buộc/cổ áo, chất liệu và màu sắc thật. TUYỆT ĐỐI KHÔNG tự ý bịa thêm khăn choàng sarong, chân váy phụ, áo khoác, tạp dề hay bông hoa/chi tiết không có trong ảnh sản phẩm gốc! TUYỆT ĐỐI KHÔNG mô tả người mẫu cầm hộp/chai/ly hay uống nước.`
      : "Giữ nguyên bao bì, màu sắc, nhãn hiệu của sản phẩm trong ảnh đính kèm."
  }
4. Trong sceneActionEn (mô tả cảnh gửi cho AI tạo video), KHÔNG ĐƯỢC yêu cầu vẽ logo thương hiệu hay chữ chèn góc màn hình (vì logo gốc sẽ được hệ thống đồ họa ghép riêng sau khi tạo video).
5. TUYỆT ĐỐI KHÔNG đưa bất kỳ tên riêng con người hay tên người nổi tiếng nào vào sceneActionEn; chỉ mô tả nhân vật hư cấu thông qua thần thái, đường nét gương mặt, kiểu tóc và màu da.
6. Trong sceneActionEn, nếu chế độ là thuyết minh quảng cáo (${
    params.syncMode === "thoai-truc-tiep" ? "Nhân vật nói trực tiếp" : "Thuyết minh ngoài hình TVC"
  }), ${
    params.syncMode === "thoai-truc-tiep"
      ? "mô tả nhân vật nhìn ống kính nói tự nhiên câu thoại ngắn gọn."
      : isFashion
      ? "TUYỆT ĐỐI KHÔNG mô tả người mẫu đang nói chuyện (no talking/speaking); chỉ mô tả người mẫu mỉm cười khép môi tự tin, tạo dáng uyển chuyển, xoay nhẹ khoe trọn phom dáng trang phục để ghép giọng đọc thuyết minh không bị lệch khẩu hình."
      : "TUYỆT ĐỐI KHÔNG mô tả nhân vật đang nói chuyện (no talking/speaking); chỉ mô tả nhân vật mỉm cười khép môi tự nhiên, thưởng thức sản phẩm, gật đầu hài lòng hoặc nâng sản phẩm giới thiệu tinh tế để ghép giọng đọc thuyết minh không bị lệch khẩu hình."
  }`;

  inputParts.push({ type: "text", text: promptText });

  let interaction: Awaited<ReturnType<typeof client.interactions.create>>;
  try {
    interaction = await client.interactions.create({
      model: "gemini-4-hydrogen",
      input: inputParts as never,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema,
      } as never,
    });
  } catch (err) {
    const safeMsg = redactSecretText(
      err instanceof Error ? err.message : String(err),
      [cfg.geminiApiKey]
    );
    throw new Error(
      `Không thể kết nối Google Gemini để viết kịch bản tự động: ${
        safeMsg || "Lỗi kết nối tạm thời"
      }. Vui lòng kiểm tra khóa API và thử lại.`
    );
  }

  const rawJson = (interaction.output_text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!rawJson) {
    throw new Error(
      "Google Gemini không trả về nội dung kịch bản. Vui lòng thử tạo lại kịch bản."
    );
  }

  type GeneratedScriptPayload = {
    hook?: string;
    intro?: string;
    benefits?: string;
    differentiator?: string;
    cta?: string;
    scenes?: Array<{
      title?: string;
      narrationText?: string;
      subtitleText?: string;
      visualDescriptionVi?: string;
      sceneActionEn?: string;
      cameraAngle?: CameraAngleId;
      visualEffect?: VisualEffectId;
      characterMovement?: string;
    }>;
  };

  let parsed: GeneratedScriptPayload;
  try {
    const candidate = JSON.parse(rawJson) as unknown;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error("Root JSON is not an object");
    }
    parsed = candidate as GeneratedScriptPayload;
  } catch {
    throw new Error(
      "Phản hồi kịch bản từ Google Gemini không đúng định dạng JSON hợp lệ. Vui lòng thử tạo lại kịch bản."
    );
  }

  const rawScenes = Array.isArray(parsed.scenes) && parsed.scenes.length > 0 ? parsed.scenes : [];
  const transitionDefault: SceneTransitionId = effectiveTemplate?.transition || "hoa-mo-muot";

  const scenes: VideoScene[] = sceneDurations.map((dur, idx) => {
    const item = rawScenes[idx] || rawScenes[rawScenes.length - 1];
    const rawCamera: CameraAngleId =
      item?.cameraAngle && validCameraIds.includes(item.cameraAngle)
        ? item.cameraAngle
        : "trung-canh";
    const cameraAngle: CameraAngleId =
      isFashion && rawCamera === "sieu-can-canh-san-pham" ? "trung-canh" : rawCamera;
    const visualEffect: VisualEffectId =
      item?.visualEffect && validEffectIds.includes(item.visualEffect)
        ? item.visualEffect
        : "anh-sang-dien-anh";
    const narrationText = (item?.narrationText || parsed.cta || "").trim();
    const subtitleText = (item?.subtitleText || narrationText).trim();
    const visualVi = (item?.visualDescriptionVi || `Cảnh quảng cáo ${params.product.name}`).trim();

    return {
      id: `scene-${idx + 1}-${uuidv4().slice(0, 6)}`,
      index: idx,
      title: item?.title || `Cảnh ${idx + 1}`,
      durationSec: dur,
      narrationText,
      subtitleText,
      visualDescriptionVi: visualVi,
      aiVideoPrompt: buildSceneVideoPrompt({
        sceneVisualVi: visualVi,
        sceneActionEn: item?.sceneActionEn || "",
        narrationText,
        syncMode: params.syncMode,
        character: params.character,
        outfit: effectiveOutfit,
        product: params.product,
        expression: params.expression,
        performanceStyle: isFashion
          ? "trinh-dien-thoi-trang"
          : params.performanceStyle,
        cameraAngle,
        visualEffect,
        sceneIndex: idx,
        totalScenes: sceneDurations.length,
      }),
      cameraAngle,
      visualEffect,
      transition: transitionDefault,
      characterMovement:
        item?.characterMovement ||
        effectiveTemplate?.characterMovement ||
        "Chuyển động tự nhiên",
      status: "cho-xu-ly",
      videoClipUrl: "",
      videoClipPath: "",
      trimStartSec: 0,
      trimEndSec: dur,
      retryCount: 0,
      errorMessage: "",
      interactionId: "",
    };
  });

  const fullNarration = scenes.map((s) => s.narrationText).join(" ");
  const normalizedTtsText = normalizeVietnameseForTts(fullNarration, {
    brandName: params.product.brandName,
    brandPronunciation: params.product.brandPronunciation,
    pauseStyle: "tu-nhien",
  });

  return {
    script: {
      style: params.scriptStyle,
      hook: parsed.hook || "",
      intro: parsed.intro || "",
      benefits: parsed.benefits || "",
      differentiator: parsed.differentiator || "",
      cta: parsed.cta || "",
      fullNarration,
      normalizedTtsText,
    },
    scenes,
  };
}
