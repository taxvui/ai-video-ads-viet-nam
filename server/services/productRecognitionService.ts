import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { GoogleGenAI } from "@google/genai";
import { getServerConfig, upsertProduct } from "../db";
import { DIRS, toStoragePublicUrl } from "../paths";
import { INDUSTRY_GROUPS, VIDEO_TEMPLATES } from "../../shared/catalogs";
import { extractExactGarmentFlatLayFromProductImage } from "./videoProviderService";
import type {
  IndustryGroupId,
  ProductItem,
  ProductRecognitionResult,
} from "../../shared/types";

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

function normalizeValidCropBox(
  box: unknown
): { ymin: number; xmin: number; ymax: number; xmax: number } | null {
  if (!box || typeof box !== "object") return null;
  const b = box as Record<string, unknown>;
  const { ymin, xmin, ymax, xmax } = b;
  if (
    typeof ymin !== "number" ||
    typeof xmin !== "number" ||
    typeof ymax !== "number" ||
    typeof xmax !== "number"
  ) {
    return null;
  }
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null;
  }
  if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) return null;
  if (!(ymin < ymax && xmin < xmax)) return null;
  return { ymin, xmin, ymax, xmax };
}

const SWIMWEAR_OR_SENSITIVE_FASHION_RE =
  /(áo tắm|bikini|đồ bơi|nội y|đồ lót|đồ ngủ|swimwear|swimsuit|lingerie|bralette|two-piece)/iu;

export function isSensitiveSwimwearOrIntimateProduct(
  textOrProduct:
    | string
    | Pick<
        ProductItem,
        "name" | "recognizedCategoryVi" | "highlights" | "wearableGarmentPromptEn"
      >
    | null
    | undefined
): boolean {
  if (!textOrProduct) return false;
  if (typeof textOrProduct === "string") {
    return SWIMWEAR_OR_SENSITIVE_FASHION_RE.test(textOrProduct);
  }
  const combined = [
    textOrProduct.name,
    textOrProduct.recognizedCategoryVi,
    textOrProduct.highlights,
    textOrProduct.wearableGarmentPromptEn,
  ]
    .filter(Boolean)
    .join(" ");
  return SWIMWEAR_OR_SENSITIVE_FASHION_RE.test(combined);
}

const FASHION_KEYWORDS_RE =
  /(\báo\b|\bváy\b|\bđầm\b|bikini|đồ bơi|áo tắm|trang phục|áo dài|sơ mi|quần|chân váy|vest|blazer|áo khoác|set đồ|bộ đồ|đồ ngủ|jumpsuit|cardigan|áo thun|áo phông|áo len|hoodie|thời trang|maxi|croptop|crop top|nội y)/iu;

const DRINK_KEYWORDS_RE =
  /(trà|cà phê|coffee|cafe|nước ép|sinh tố|trà sữa|matcha|latte|đồ uống|giải khát|nước ngọt|sữa hạt)/iu;

const COSMETIC_KEYWORDS_RE =
  /(serum|kem dưỡng|son|nước hoa|sữa rửa mặt|toner|mặt nạ|chống nắng|dầu gội|dưỡng tóc|mỹ phẩm|skincare|lotion|tinh chất)/iu;

const FOOD_KEYWORDS_RE =
  /(món|nhà hàng|lẩu|nướng|bánh|phở|bún|cơm|pizza|burger|ẩm thực|quán ăn|set ăn)/iu;

export function getIndustryLabelVi(group: IndustryGroupId): string {
  return (
    INDUSTRY_GROUPS.find((g) => g.id === group)?.label || "Quảng cáo tổng hợp"
  );
}

export function pickMatchingTemplateIdForIndustry(
  group: IndustryGroupId,
  preferredId?: string,
  isWearableFashion?: boolean
): string {
  if (preferredId) {
    const exact = VIDEO_TEMPLATES.find((t) => t.id === preferredId);
    if (exact && exact.group === group) return exact.id;
  }
  if (group === "thoi-trang" || isWearableFashion) {
    return "tpl-thoi-trang-gioi-thieu";
  }
  const byGroup = VIDEO_TEMPLATES.find((t) => t.group === group);
  return byGroup?.id || VIDEO_TEMPLATES[0].id;
}

/**
 * Kiểm tra xem sản phẩm có phải là trang phục / thời trang để người mẫu MẶC TRỰC TIẾP LÊN NGƯỜI hay không.
 */
export function isWearableFashionProduct(
  product:
    | Pick<
        ProductItem,
        "name" | "industryGroup" | "isWearableFashion" | "recognizedCategoryVi"
      >
    | null
    | undefined
): boolean {
  if (!product) return false;
  if (product.isWearableFashion === true) return true;
  if (product.industryGroup === "thoi-trang") return true;
  if (FASHION_KEYWORDS_RE.test(product.name || "")) return true;
  if (FASHION_KEYWORDS_RE.test(product.recognizedCategoryVi || "")) return true;
  return false;
}

export function heuristicRecognizeProduct(
  nameHint = ""
): ProductRecognitionResult {
  const cleanName = nameHint.trim();
  let industryGroup: IndustryGroupId = "tong-hop";
  let isWearableFashion = false;
  let detectedCategoryVi = "Sản phẩm thương mại";

  if (FASHION_KEYWORDS_RE.test(cleanName)) {
    industryGroup = "thoi-trang";
    isWearableFashion = true;
    detectedCategoryVi = "Trang phục thời trang";
  } else if (DRINK_KEYWORDS_RE.test(cleanName)) {
    industryGroup = "do-uong";
    detectedCategoryVi = "Đồ uống & Giải khát";
  } else if (COSMETIC_KEYWORDS_RE.test(cleanName)) {
    industryGroup = "my-pham";
    detectedCategoryVi = "Mỹ phẩm & Chăm sóc sắc đẹp";
  } else if (FOOD_KEYWORDS_RE.test(cleanName)) {
    industryGroup = "nha-hang-dich-vu";
    detectedCategoryVi = "Ẩm thực & Dịch vụ";
  }

  const suggestedTemplateId = pickMatchingTemplateIdForIndustry(
    industryGroup,
    undefined,
    isWearableFashion
  );

  return {
    industryGroup,
    industryLabelVi: getIndustryLabelVi(industryGroup),
    isWearableFashion,
    detectedCategoryVi,
    suggestedNameVi: cleanName || "Sản phẩm quảng cáo mới",
    visualHighlightsVi: isWearableFashion
      ? "Thiết kế tôn dáng hài hòa, đường cắt may tinh tế, màu sắc nổi bật chuẩn hình ảnh thực tế."
      : "Thiết kế chỉn chu, màu sắc và kiểu dáng nổi bật đúng theo hình ảnh thực tế.",
    suggestedBenefitsVi: isWearableFashion
      ? "Phom dáng tôn vẻ đẹp tự tin, chất liệu mềm mại thoải mái khi vận động và tạo dáng."
      : "Đáp ứng tốt nhu cầu sử dụng hằng ngày với trải nghiệm tiện lợi, đáng tin cậy.",
    wearableGarmentPromptEn: isWearableFashion
      ? `Exact uploaded fashion garment "${
          cleanName || "contemporary fashion outfit"
        }" worn directly on the model's body, preserving exact silhouette, neckline, straps/sleeves, fabric texture, and color palette in a tasteful commercial fashion lookbook studio.`
      : "",
    suggestedTemplateId,
    suggestedGender: "nu",
    hasHumanFaceOrWatermarkInPhoto: false,
    garmentCropBox: null,
  };
}

/**
 * Dùng Gemini 4 Vision (`gemini-4-hydrogen`) để TỰ ĐỘNG NHẬN DẠNG sản phẩm ngay khi người dùng tải ảnh lên:
 * - Phân loại đúng lĩnh vực ngành hàng (Thời trang, Đồ uống, Mỹ phẩm, Nhà hàng/Món ăn, Tổng hợp)
 * - Nhận diện chính xác nếu là Trang phục mặc trên người (`isWearableFashion = true`)
 * - Trích xuất mô tả kiểu dáng, chất liệu, màu sắc chuẩn xác để người mẫu AI mặc đúng bộ trang phục đó
 * - Phát hiện khuôn mặt mẫu ảnh cũ hoặc logo/chữ đóng dấu góc ảnh để tách riêng vùng trang phục sạch (`garmentCropBox`)
 */
export async function recognizeProductFromImageBuffer(
  imageBuffer: Buffer,
  mimeType = "image/png",
  nameHint = ""
): Promise<ProductRecognitionResult> {
  const cfg = await getServerConfig();
  if (!cfg.geminiApiKey || !imageBuffer || imageBuffer.length === 0) {
    return heuristicRecognizeProduct(nameHint);
  }

  try {
    const normalizedPng = await sharp(imageBuffer)
      .rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();

    const ai = new GoogleGenAI({
      apiKey: cfg.geminiApiKey,
      httpOptions: { apiVersion: "v1beta", timeout: 60_000 },
    });

    const validTemplateIds = VIDEO_TEMPLATES.map((t) => t.id);
    const validGroups: IndustryGroupId[] = [
      "do-uong",
      "my-pham",
      "thoi-trang",
      "nha-hang-dich-vu",
      "tong-hop",
    ];

    const schema = {
      type: "object",
      properties: {
        industryGroup: {
          type: "string",
          enum: validGroups,
          description:
            "Exact industry category of the uploaded product image: 'thoi-trang' for any clothing, dress, swimwear, bikini, shirt, pants, ao dai, jacket, uniform, outfit, footwear, or fashion wearable; 'do-uong' for beverages/tea/coffee/juice; 'my-pham' for cosmetics/skincare/perfume/lipstick; 'nha-hang-dich-vu' for food/dishes/restaurant; 'tong-hop' for other goods.",
        },
        isWearableFashion: {
          type: "boolean",
          description:
            "True if the product in the image is wearable clothing, apparel, dress, swimwear, bikini, top, shirt, trousers, skirt, suit, jacket, ao dai, or fashion outfit meant to be WORN on a model's body.",
        },
        detectedCategoryVi: {
          type: "string",
          description:
            "Tên phân loại sản phẩm ngắn gọn bằng tiếng Việt (VD: 'Áo tắm hai mảnh phối ren', 'Đầm dự tiệc dáng dài', 'Áo sơ mi công sở', 'Trà trái cây tươi', 'Tinh chất dưỡng ẩm').",
        },
        suggestedNameVi: {
          type: "string",
          description:
            "Tên sản phẩm thương mại gợi ý bằng tiếng Việt tự nhiên, sát thực tế hình ảnh (không lấy tên website đóng dấu watermark trên ảnh).",
        },
        visualHighlightsVi: {
          type: "string",
          description:
            "Điểm nổi bật trực quan về kiểu dáng, màu sắc, họa tiết, đường cắt may hoặc diện mạo bao bì nhìn thấy trực tiếp từ ảnh (viết bằng tiếng Việt, tuyệt đối không bịa chứng nhận hay giá bán).",
        },
        suggestedBenefitsVi: {
          type: "string",
          description:
            "Công dụng hoặc giá trị thẩm mỹ/trải nghiệm phù hợp với đúng loại sản phẩm trong ảnh bằng tiếng Việt (VD: tôn dáng, thoải mái cho thời trang; giải nhiệt tươi mát cho đồ uống). Không bịa công dụng y khoa.",
        },
        wearableGarmentPromptEn: {
          type: "string",
          description:
            "If isWearableFashion is true: a concise (max 38 words) 100% faithful e-commerce catalog visual description in English of the EXACT garment visible in the uploaded product image — specifying exact color shade, floral lace/fabric pattern, straps, ribbon ties, neckline, cut, and pieces (e.g. vibrant red two-piece halter beachwear set with delicate floral lace trim, double neck straps, front ribbon tie bow, and matching lace side-tie swim bottoms). CRITICAL RULES: (1) Describe ONLY the exact garment in the photo; NEVER invent or add extra skirts, sarongs, or shirts. (2) Use clean commercial apparel catalog terms and AVOID risk-filter trigger words like 'sheer', 'mesh', 'see-through', 'transparent', 'cups', 'minimal', 'thong', 'lingerie', or 'underwear'.",
        },
        suggestedTemplateId: {
          type: "string",
          enum: validTemplateIds,
          description:
            "Best matching video template ID from the catalog that belongs to the detected industryGroup.",
        },
        suggestedGender: {
          type: "string",
          enum: ["nu", "nam", "unisex"],
          description:
            "Target model gender best suited to wear or present this product.",
        },
        hasHumanFaceOrWatermarkInPhoto: {
          type: "boolean",
          description:
            "True if the product image shows a human model's face/head OR has a visible third-party shop logo/text watermark in the corners.",
        },
        garmentCropBox: {
          type: "object",
          properties: {
            ymin: {
              type: "number",
              description:
                "Top edge (0-1000 normalized) starting BELOW any human chin/face and below any top-corner watermark, while keeping 100% of shoulder straps/collar of the garment.",
            },
            xmin: {
              type: "number",
              description: "Left edge (0-1000 normalized) enclosing the full garment.",
            },
            ymax: {
              type: "number",
              description: "Bottom edge (0-1000 normalized) enclosing the full bottom/hem of the garment.",
            },
            xmax: {
              type: "number",
              description: "Right edge (0-1000 normalized) enclosing the full garment.",
            },
          },
          required: ["ymin", "xmin", "ymax", "xmax"],
        },
      },
      required: [
        "industryGroup",
        "isWearableFashion",
        "detectedCategoryVi",
        "suggestedNameVi",
        "visualHighlightsVi",
        "suggestedBenefitsVi",
        "wearableGarmentPromptEn",
        "suggestedTemplateId",
        "suggestedGender",
        "hasHumanFaceOrWatermarkInPhoto",
        "garmentCropBox",
      ],
    };

    const hintClause = nameHint.trim()
      ? `\nGợi ý tên sản phẩm người dùng đang nhập: "${nameHint.trim()}".`
      : "";

    const prompt = `Phân tích chính xác hình ảnh sản phẩm được tải lên cho nền tảng tạo video quảng cáo thương mại tại Việt Nam.${hintClause}
Yêu cầu quan trọng:
1. Nhận diện đúng nhóm ngành hàng (đặc biệt phân biệt rõ sản phẩm THỜI TRANG / TRANG PHỤC MẶC TRÊN NGƯỜI như váy, đầm, áo, quần, đồ bơi/áo tắm, áo dài, vest... với đồ uống, mỹ phẩm, món ăn).
2. Nếu là trang phục thời trang (isWearableFashion = true), mô tả thật chi tiết phom dáng, màu sắc, dây buộc/cổ áo/tay áo, họa tiết ren/vải trong wearableGarmentPromptEn để hệ thống AI mặc chính xác bộ trang phục này lên người mẫu được chọn (tuyệt đối không để người mẫu mặc tạp dề hay áo khác đè lên, và không mô tả cầm hộp/ly).
3. Nếu trong ảnh có khuôn mặt người mẫu gốc hoặc chữ watermark đóng dấu ở góc trên (ví dụ logo cửa hàng ở góc ảnh), đặt hasHumanFaceOrWatermarkInPhoto = true và khoanh vùng garmentCropBox (hệ tọa độ 0..1000) bao trọn 100% bộ trang phục từ dây vai/cổ áo xuống hết gấu trang phục nhưng loại bỏ phần khuôn mặt phía trên và watermark ở góc.`;

    const interaction = await ai.interactions.create({
      model: "gemini-4-hydrogen",
      input: [
        {
          type: "image",
          data: normalizedPng.toString("base64"),
          mime_type: "image/png",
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

    const parsed = safeParseJsonObject<Partial<ProductRecognitionResult>>(
      interaction.output_text
    );
    if (!parsed) {
      return heuristicRecognizeProduct(nameHint);
    }

    const industryGroup: IndustryGroupId = validGroups.includes(
      parsed.industryGroup as IndustryGroupId
    )
      ? (parsed.industryGroup as IndustryGroupId)
      : heuristicRecognizeProduct(nameHint).industryGroup;

    const isWearableFashion =
      Boolean(parsed.isWearableFashion) || industryGroup === "thoi-trang";

    const suggestedTemplateId = pickMatchingTemplateIdForIndustry(
      industryGroup,
      parsed.suggestedTemplateId,
      isWearableFashion
    );

    return {
      industryGroup,
      industryLabelVi: getIndustryLabelVi(industryGroup),
      isWearableFashion,
      detectedCategoryVi:
        (typeof parsed.detectedCategoryVi === "string"
          ? parsed.detectedCategoryVi.trim()
          : "") || getIndustryLabelVi(industryGroup),
      suggestedNameVi:
        (typeof parsed.suggestedNameVi === "string"
          ? parsed.suggestedNameVi.trim()
          : "") ||
        nameHint.trim() ||
        "Sản phẩm thời trang mới",
      visualHighlightsVi:
        typeof parsed.visualHighlightsVi === "string"
          ? parsed.visualHighlightsVi.trim()
          : "",
      suggestedBenefitsVi:
        typeof parsed.suggestedBenefitsVi === "string"
          ? parsed.suggestedBenefitsVi.trim()
          : "",
      wearableGarmentPromptEn:
        typeof parsed.wearableGarmentPromptEn === "string"
          ? parsed.wearableGarmentPromptEn.trim()
          : "",
      suggestedTemplateId,
      suggestedGender:
        parsed.suggestedGender === "nam" || parsed.suggestedGender === "unisex"
          ? parsed.suggestedGender
          : "nu",
      hasHumanFaceOrWatermarkInPhoto: Boolean(
        parsed.hasHumanFaceOrWatermarkInPhoto
      ),
      garmentCropBox: normalizeValidCropBox(parsed.garmentCropBox),
    };
  } catch {
    return heuristicRecognizeProduct(nameHint);
  }
}

/**
 * Tạo ảnh tham chiếu trang phục sạch (đã cắt bỏ khuôn mặt mẫu ảnh khác và watermark góc trên nếu có)
 * giúp mô hình tạo video kết hợp chuẩn xác: Khuôn mặt Nhân vật đã chọn (Image 1) + Bộ trang phục sản phẩm (Image 2).
 */
export async function createCleanGarmentReferenceCutout(
  sourceImagePath: string,
  cropBox: { ymin: number; xmin: number; ymax: number; xmax: number } | null
): Promise<{ filePath: string; publicUrl: string } | null> {
  const validBox = normalizeValidCropBox(cropBox);
  if (!validBox || !sourceImagePath || !fs.existsSync(sourceImagePath)) {
    return null;
  }

  try {
    const orientedBuf = await sharp(sourceImagePath).rotate().toBuffer();
    const meta = await sharp(orientedBuf).metadata();
    const imgW = meta.width || 0;
    const imgH = meta.height || 0;
    if (
      !Number.isFinite(imgW) ||
      !Number.isFinite(imgH) ||
      imgW < 120 ||
      imgH < 120
    ) {
      return null;
    }

    const clamp01 = (v: number) => Math.max(0, Math.min(1, v / 1000));
    const topRatio = clamp01(validBox.ymin);
    const leftRatio = Math.max(0, clamp01(validBox.xmin) - 0.03);
    const bottomRatio = Math.min(1, clamp01(validBox.ymax) + 0.03);
    const rightRatio = Math.min(1, clamp01(validBox.xmax) + 0.03);

    const left = Math.max(0, Math.min(imgW - 1, Math.round(leftRatio * imgW)));
    const top = Math.max(0, Math.min(imgH - 1, Math.round(topRatio * imgH)));
    const right = Math.max(left + 1, Math.min(imgW, Math.round(rightRatio * imgW)));
    const bottom = Math.max(top + 1, Math.min(imgH, Math.round(bottomRatio * imgH)));
    const width = right - left;
    const height = bottom - top;

    // Đảm bảo vùng cắt đủ lớn bao trọn trang phục (>= 30% kích thước ảnh) và nằm gọn trong khung ảnh
    if (
      width < imgW * 0.3 ||
      height < imgH * 0.3 ||
      left + width > imgW ||
      top + height > imgH
    ) {
      return null;
    }

    const hash = crypto
      .createHash("sha256")
      .update(`${sourceImagePath}:${left}:${top}:${width}:${height}`)
      .digest("hex")
      .slice(0, 10);

    const outPath = path.join(DIRS.uploadsProducts, `prod_garment_${hash}.png`);
    await sharp(orientedBuf)
      .extract({ left, top, width, height })
      .png()
      .toFile(outPath);

    return {
      filePath: outPath,
      publicUrl: toStoragePublicUrl(outPath),
    };
  } catch {
    return null;
  }
}

/**
 * Tự động làm giàu hồ sơ sản phẩm bằng nhận diện AI từ ảnh gốc (và lưu cache vào SQLite để không phải gọi lại nhiều lần).
 */
export async function enrichProductWithAutoRecognition(
  product: ProductItem,
  options?: { autoOverrideIndustry?: boolean }
): Promise<ProductItem> {
  if (!product.productImagePath || !fs.existsSync(product.productImagePath)) {
    return product;
  }

  let imgBuf: Buffer;
  try {
    imgBuf = fs.readFileSync(product.productImagePath);
  } catch {
    return product;
  }
  if (!imgBuf || imgBuf.length === 0) {
    return product;
  }
  const rec = await recognizeProductFromImageBuffer(
    imgBuf,
    "image/png",
    product.name
  );

  if (
    options?.autoOverrideIndustry ||
    product.industryGroup === "tong-hop" ||
    rec.isWearableFashion
  ) {
    product.industryGroup = rec.industryGroup;
  }

  product.isWearableFashion =
    rec.isWearableFashion || product.industryGroup === "thoi-trang";
  product.recognizedCategoryVi = rec.detectedCategoryVi;
  product.wearableGarmentPromptEn = rec.wearableGarmentPromptEn;
  product.suggestedTemplateId = rec.suggestedTemplateId;
  product.suggestedGender = rec.suggestedGender;

  if (!product.name.trim() || product.name === "Sản phẩm mới" || product.name === "Sản phẩm quảng cáo mới") {
    product.name = rec.suggestedNameVi;
  }
  if (!product.highlights.trim() && rec.visualHighlightsVi) {
    product.highlights = rec.visualHighlightsVi;
  }
  if (!product.benefits.trim() && rec.suggestedBenefitsVi) {
    product.benefits = rec.suggestedBenefitsVi;
  }

  const isSensitiveSwim = isSensitiveSwimwearOrIntimateProduct({
    name: product.name,
    recognizedCategoryVi: product.recognizedCategoryVi,
    highlights: product.highlights,
    wearableGarmentPromptEn: product.wearableGarmentPromptEn,
  });

  // Với nhóm đồ bơi / áo tắm / trang phục hai mảnh chụp trên cơ thể người thật:
  // Ảnh cắt thân người không đầu (nhiều vùng da/ngực/hông trên giường) sẽ bị hệ thống Risk Control của Kling AI & Gemini chặn ngay sau 5 giây.
  // Do đó tự động tách riêng ĐÚNG 100% bộ trang phục thật từ ảnh gốc lên nền trắng phẳng catalog (0% da người, 0% giường ngủ, 100% nguyên bản thiết kế!)
  if (product.isWearableFashion && isSensitiveSwim) {
    const exactFlatLayPath = await extractExactGarmentFlatLayFromProductImage(
      product.productImagePath
    );
    if (exactFlatLayPath && fs.existsSync(exactFlatLayPath)) {
      product.garmentOnlyImagePath = exactFlatLayPath;
      product.garmentOnlyImageUrl = toStoragePublicUrl(exactFlatLayPath);
    }
  } else if (
    product.isWearableFashion &&
    rec.hasHumanFaceOrWatermarkInPhoto &&
    rec.garmentCropBox
  ) {
    const cutout = await createCleanGarmentReferenceCutout(
      product.productImagePath,
      rec.garmentCropBox
    );
    if (cutout) {
      product.garmentOnlyImagePath = cutout.filePath;
      product.garmentOnlyImageUrl = cutout.publicUrl;
    }
  }

  await upsertProduct(product);
  return product;
}

/**
 * Đảm bảo sản phẩm đã được nhận diện đặc trưng chuẩn xác từ ảnh thật trước khi đưa vào hàng đợi tạo video AI.
 */
export async function ensureProductRecognizedForVideo(
  product: ProductItem
): Promise<ProductItem> {
  const hasInventedSarongText =
    typeof product.wearableGarmentPromptEn === "string" &&
    /\bsarong\b/i.test(product.wearableGarmentPromptEn) &&
    !/sarong/i.test(product.name || "");

  const swimNeedsSkinFreeFlatLay =
    isWearableFashionProduct(product) &&
    isSensitiveSwimwearOrIntimateProduct(product) &&
    (!product.garmentOnlyImagePath ||
      !fs.existsSync(product.garmentOnlyImagePath) ||
      product.garmentOnlyImagePath.includes("prod_garment_"));

  if (swimNeedsSkinFreeFlatLay && product.productImagePath && fs.existsSync(product.productImagePath)) {
    const exactFlatLayPath = await extractExactGarmentFlatLayFromProductImage(
      product.productImagePath
    );
    if (exactFlatLayPath && fs.existsSync(exactFlatLayPath)) {
      product.garmentOnlyImagePath = exactFlatLayPath;
      product.garmentOnlyImageUrl = toStoragePublicUrl(exactFlatLayPath);
      await upsertProduct(product);
    }
  }

  const needsRecognition =
    product.isWearableFashion === undefined ||
    (isWearableFashionProduct(product) && !product.wearableGarmentPromptEn) ||
    hasInventedSarongText;

  if (!needsRecognition) {
    return product;
  }
  return enrichProductWithAutoRecognition(product, {
    autoOverrideIndustry: false,
  });
}
