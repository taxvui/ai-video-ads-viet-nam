import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { DIRS, ensureStorageDirs, toStoragePublicUrl } from "./paths";
import {
  listCharacters,
  listLogos,
  listOutfits,
  listProducts,
  upsertCharacter,
  upsertOutfit,
  upsertProduct,
} from "./db";
import { VIDEO_TEMPLATES } from "../shared/catalogs";
import { registerOriginalLogo } from "./services/logoVaultService";
import { ensureMusicLibrary } from "./services/musicLibraryService";
import type { AICharacter, AIOutfit, ProductItem } from "../shared/types";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function renderCharacterPortraitPng(
  filePath: string,
  opts: {
    name: string;
    role: string;
    gender: "nu" | "nam";
    bgStart: string;
    bgEnd: string;
    outfitColor: string;
    hairStyle: "long" | "short" | "bun" | "toon";
  }
): Promise<void> {
  if (fs.existsSync(filePath)) return;

  const hairPath =
    opts.hairStyle === "long"
      ? `<path d="M225 180 C215 110 385 110 375 180 L395 360 C365 350 355 290 355 245 L245 245 C245 290 235 350 205 360 Z" fill="#1e1b24"/>`
      : opts.hairStyle === "bun"
      ? `<circle cx="300" cy="112" r="34" fill="#1f1a24"/><path d="M232 188 C230 124 370 124 368 188 Z" fill="#1f1a24"/>`
      : opts.hairStyle === "toon"
      ? `<path d="M220 195 C210 105 390 105 380 195 Q345 155 300 165 Q255 155 220 195 Z" fill="#3b2314"/>`
      : `<path d="M235 190 C230 122 370 122 365 190 Q330 160 298 164 Q262 162 235 190 Z" fill="#1a191e"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750" viewBox="0 0 600 750">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${opts.bgStart}"/>
        <stop offset="100%" stop-color="${opts.bgEnd}"/>
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="35%" r="55%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="600" height="750" fill="url(#bg)"/>
    <rect width="600" height="750" fill="url(#glow)"/>
    <circle cx="300" cy="250" r="195" fill="#ffffff" fill-opacity="0.07"/>
    <!-- Vai và trang phục nhân vật -->
    <path d="M135 615 C148 455 218 415 300 415 C382 415 452 455 465 615 Z" fill="${opts.outfitColor}"/>
    <path d="M262 415 L300 485 L338 415 Z" fill="#fde4cf"/>
    <!-- Cổ & khuôn mặt -->
    <rect x="276" y="335" width="48" height="88" rx="20" fill="#f8d5be"/>
    ${hairPath}
    <ellipse cx="300" cy="242" rx="68" ry="82" fill="#fbdcc6"/>
    <!-- Đôi mắt & nụ cười thân thiện -->
    <path d="M266 226 Q277 219 288 226" stroke="#231f20" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M312 226 Q323 219 334 226" stroke="#231f20" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <circle cx="277" cy="236" r="5.5" fill="#231f20"/>
    <circle cx="323" cy="236" r="5.5" fill="#231f20"/>
    <path d="M282 278 Q300 293 318 278" stroke="#c95b5b" stroke-width="4" fill="none" stroke-linecap="round"/>
    <!-- Nhãn thông tin tiếng Việt -->
    <rect x="28" y="622" width="544" height="100" rx="20" fill="#090d16" fill-opacity="0.78"/>
    <text x="54" y="666" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="27" font-weight="700">${escapeXml(opts.name)}</text>
    <text x="54" y="700" fill="#fbbf24" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="500">${escapeXml(opts.role)}</text>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

async function renderOutfitCardPng(
  filePath: string,
  opts: {
    name: string;
    collection: string;
    primaryHex: string;
    accentHex: string;
    bgHex: string;
  }
): Promise<void> {
  if (fs.existsSync(filePath)) return;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750" viewBox="0 0 600 750">
    <defs>
      <linearGradient id="obg" x1="0" y1="0" x2="0.8" y2="1">
        <stop offset="0%" stop-color="${opts.bgHex}"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
    </defs>
    <rect width="600" height="750" fill="url(#obg)"/>
    <circle cx="300" cy="295" r="185" fill="${opts.accentHex}" fill-opacity="0.14"/>
    <!-- Phác họa trang phục thời trang trên ma-nơ-canh studio -->
    <rect x="294" y="110" width="12" height="55" rx="6" fill="#cbd5e1"/>
    <path d="M210 175 L265 155 L300 198 L335 155 L390 175 L420 285 L372 298 L358 235 L368 535 L232 535 L242 235 L228 298 L180 285 Z"
          fill="${opts.primaryHex}" stroke="${opts.accentHex}" stroke-width="4"/>
    <line x1="300" y1="198" x2="300" y2="535" stroke="${opts.accentHex}" stroke-width="3" stroke-opacity="0.65"/>
    <rect x="28" y="615" width="544" height="106" rx="20" fill="#090d16" fill-opacity="0.82"/>
    <text x="52" y="660" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="700">${escapeXml(opts.name)}</text>
    <text x="52" y="696" fill="#38bdf8" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="500">Bộ sưu tập: ${escapeXml(opts.collection)}</text>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

async function renderTemplatePreviewPng(
  filePath: string,
  opts: {
    title: string;
    groupLabel: string;
    subCategory: string;
    durationSec: number;
    c1: string;
    c2: string;
  }
): Promise<void> {
  if (fs.existsSync(filePath)) return;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="450" viewBox="0 0 720 450">
    <defs>
      <linearGradient id="tbg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${opts.c1}"/>
        <stop offset="100%" stop-color="${opts.c2}"/>
      </linearGradient>
    </defs>
    <rect width="720" height="450" fill="url(#tbg)"/>
    <circle cx="585" cy="120" r="160" fill="#ffffff" fill-opacity="0.1"/>
    <circle cx="130" cy="360" r="140" fill="#000000" fill-opacity="0.16"/>
    <rect x="36" y="32" width="210" height="38" rx="19" fill="#090d16" fill-opacity="0.68"/>
    <text x="56" y="57" fill="#fbbf24" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700">${escapeXml(opts.groupLabel)}</text>
    <rect x="590" y="32" width="94" height="38" rx="19" fill="#090d16" fill-opacity="0.68"/>
    <text x="614" y="57" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700">${opts.durationSec} giây</text>
    <!-- Biểu tượng nút phát trung tâm -->
    <circle cx="360" cy="195" r="44" fill="#ffffff" fill-opacity="0.22"/>
    <polygon points="348,173 348,217 386,195" fill="#ffffff"/>
    <rect x="36" y="305" width="648" height="112" rx="20" fill="#090d16" fill-opacity="0.78"/>
    <text x="60" y="348" fill="#38bdf8" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="600">${escapeXml(opts.subCategory)}</text>
    <text x="60" y="388" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="700">${escapeXml(opts.title)}</text>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

async function renderSampleProductPng(
  filePath: string,
  opts: { title: string; brand: string; c1: string; c2: string; shape: "cup" | "serum" | "aodai" }
): Promise<void> {
  if (fs.existsSync(filePath)) return;

  const illustration =
    opts.shape === "cup"
      ? `<path d="M235 215 L365 215 L348 485 C346 505 254 505 252 485 Z" fill="#f59e0b" fill-opacity="0.9" stroke="#ffffff" stroke-width="5"/>
         <path d="M222 215 Q300 155 378 215 Z" fill="#ffffff" fill-opacity="0.85"/>
         <line x1="312" y1="125" x2="295" y2="260" stroke="#fef3c7" stroke-width="10" stroke-linecap="round"/>`
      : opts.shape === "serum"
      ? `<rect x="268" y="155" width="64" height="44" rx="10" fill="#fde68a"/>
         <rect x="284" y="120" width="32" height="38" rx="12" fill="#ffffff"/>
         <rect x="242" y="199" width="116" height="285" rx="28" fill="#fdf2f8" stroke="#f9a8d4" stroke-width="4"/>
         <rect x="256" y="275" width="88" height="130" rx="12" fill="#be185d" fill-opacity="0.16"/>`
      : `<path d="M225 165 L272 145 L300 185 L328 145 L375 165 L402 265 L358 275 L346 225 L368 515 L308 515 L300 355 L292 515 L232 515 L254 225 L242 275 L198 265 Z" fill="#f43f5e" stroke="#fecdd3" stroke-width="4"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="650" viewBox="0 0 600 650">
    <defs>
      <linearGradient id="pbg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${opts.c1}"/>
        <stop offset="100%" stop-color="${opts.c2}"/>
      </linearGradient>
    </defs>
    <rect width="600" height="650" fill="url(#pbg)"/>
    <ellipse cx="300" cy="510" rx="145" ry="26" fill="#000000" fill-opacity="0.25"/>
    ${illustration}
    <rect x="40" y="540" width="520" height="82" rx="18" fill="#090d16" fill-opacity="0.78"/>
    <text x="64" y="576" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="700">${escapeXml(opts.title)}</text>
    <text x="64" y="604" fill="#fbbf24" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600">${escapeXml(opts.brand)}</text>
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

export async function initializeSeedData(): Promise<void> {
  ensureStorageDirs();
  ensureMusicLibrary();

  // 1. Tạo ảnh xem trước cho toàn bộ 23+ mẫu video quảng cáo
  const groupPalettes: Record<string, [string, string]> = {
    "do-uong": ["#0f766e", "#f59e0b"],
    "my-pham": ["#9d174d", "#ec4899"],
    "thoi-trang": ["#312e81", "#8b5cf6"],
    "nha-hang-dich-vu": ["#9a3412", "#ea580c"],
    "tong-hop": ["#1e3a8a", "#0284c7"],
  };

  for (const tpl of VIDEO_TEMPLATES) {
    const [c1, c2] = groupPalettes[tpl.group] || ["#1e293b", "#334155"];
    const outPath = path.join(DIRS.seedsTemplates, `${tpl.id}.png`);
    await renderTemplatePreviewPng(outPath, {
      title: tpl.name,
      groupLabel: tpl.groupLabel,
      subCategory: tpl.subCategory,
      durationSec: tpl.suggestedDurationSec,
      c1,
      c2,
    });
  }

  // 2. Khởi tạo Thư viện Nhân vật AI Việt Nam (đủ 8 nhóm)
  if ((await listCharacters()).length === 0) {
    const seedChars: Array<{
      id: string;
      name: string;
      category: AICharacter["category"];
      gender: "nu" | "nam";
      ageRange: string;
      description: string;
      defaultExpression: AICharacter["defaultExpression"];
      defaultStyle: AICharacter["defaultStyle"];
      identityLockPrompt: string;
      bgStart: string;
      bgEnd: string;
      outfitColor: string;
      hairStyle: "long" | "short" | "bun" | "toon";
      isFavorite?: boolean;
    }> = [
      {
        id: "char-ngoc-anh",
        name: "Ngọc Anh",
        category: "nu-nguoi-mau-vn",
        gender: "nu",
        ageRange: "22–26 tuổi",
        description: "Người mẫu nữ Hà Nội gương mặt thanh tú, làn da sáng mịn, nụ cười rạng rỡ tự nhiên",
        defaultExpression: "tu-tin-rang-ro",
        defaultStyle: "gioi-thieu-tu-nhien",
        identityLockPrompt:
          "Original fictional young Vietnamese female commercial presenter age 24 (NOT a public figure) with delicate harmonious oval face contours, fair glowing skin tone, shoulder-length silky dark hair, and bright warm demeanor consistent across shots",
        bgStart: "#831843",
        bgEnd: "#db2777",
        outfitColor: "#fdf2f8",
        hairStyle: "long",
        isFavorite: true,
      },
      {
        id: "char-khanh-linh",
        name: "Khánh Linh",
        category: "nu-nguoi-mau-vn",
        gender: "nu",
        ageRange: "24–28 tuổi",
        description: "Người mẫu nữ nét đẹp dịu dàng, thanh lịch, rất hợp quảng cáo mỹ phẩm và đồ uống",
        defaultExpression: "diu-dang-truyen-cam",
        defaultStyle: "trai-nghiem-chan-thuc",
        identityLockPrompt:
          "Original fictional graceful Vietnamese female presenter age 26 (NOT a public figure) with soft oval facial contours, expressive dark eyes, neat low bun hairstyle, fair warm complexion, and gentle refined demeanor consistent across scenes",
        bgStart: "#1e3a8a",
        bgEnd: "#3b82f6",
        outfitColor: "#e0f2fe",
        hairStyle: "bun",
        isFavorite: true,
      },
      {
        id: "char-minh-quan",
        name: "Minh Quân",
        category: "nam-nguoi-mau-vn",
        gender: "nam",
        ageRange: "25–30 tuổi",
        description: "Người mẫu nam Việt Nam lịch lãm, gương mặt sáng, phong thái đĩnh đạc tin cậy",
        defaultExpression: "chuyen-nghiep-diem-tinh",
        defaultStyle: "gioi-thieu-tu-nhien",
        identityLockPrompt:
          "Original fictional adult Vietnamese male commercial presenter age 27 (NOT a public figure) with clean-cut short dark hair, warm confident demeanor, balanced masculine facial contours, and natural warm skin tone consistent across scenes",
        bgStart: "#0f172a",
        bgEnd: "#334155",
        outfitColor: "#1e293b",
        hairStyle: "short",
      },
      {
        id: "char-hoang-nam",
        name: "Hoàng Nam",
        category: "nam-nguoi-mau-vn",
        gender: "nam",
        ageRange: "23–27 tuổi",
        description: "Người mẫu nam trẻ trung năng động, phù hợp thể thao, cà phê và ẩm thực",
        defaultExpression: "nang-dong-hao-hung",
        defaultStyle: "trai-nghiem-chan-thuc",
        identityLockPrompt:
          "Original fictional energetic young Vietnamese male presenter age 25 (NOT a public figure) with sporty styled short black hair, friendly approachable smile, healthy warm tan skin tone, and consistent appearance throughout",
        bgStart: "#065f46",
        bgEnd: "#10b981",
        outfitColor: "#ecfdf5",
        hairStyle: "short",
      },
      {
        id: "char-thu-ha-tuvan",
        name: "Thu Hà – Chuyên viên tư vấn",
        category: "nhan-vien-tu-van",
        gender: "nu",
        ageRange: "25–30 tuổi",
        description: "Nhân viên tư vấn bán hàng tận tâm, tác phong chỉn chu tạo niềm tin chốt đơn cao",
        defaultExpression: "than-thien-gan-gui",
        defaultStyle: "tu-van-chuyen-gia",
        identityLockPrompt:
          "Original fictional professional Vietnamese female sales consultant age 27 (NOT a public figure) with neat dark hair in a bun, trustworthy friendly smile, natural light-warm complexion, and attentive demeanor consistent across shots",
        bgStart: "#7c2d12",
        bgEnd: "#ea580c",
        outfitColor: "#fff7ed",
        hairStyle: "bun",
      },
      {
        id: "char-quoc-bao-mc",
        name: "MC Quốc Bảo",
        category: "nguoi-dan-chuong-trinh",
        gender: "nam",
        ageRange: "28–34 tuổi",
        description: "Người dẫn chương trình chuyên nghiệp cho phim doanh nghiệp, khai trương và sự kiện",
        defaultExpression: "chuyen-nghiep-diem-tinh",
        defaultStyle: "dan-dat-nang-luong",
        identityLockPrompt:
          "Original fictional poised Vietnamese male studio presenter age 31 (NOT a public figure) with neat side-parted dark hair, confident professional demeanor, harmonious facial contours, and natural warm complexion consistent across scenes",
        bgStart: "#1e1b4b",
        bgEnd: "#4338ca",
        outfitColor: "#312e81",
        hairStyle: "short",
      },
      {
        id: "char-thanh-mai-mc",
        name: "MC Thanh Mai",
        category: "nguoi-dan-chuong-trinh",
        gender: "nu",
        ageRange: "26–32 tuổi",
        description: "Nữ MC duyên dáng, truyền tải thông điệp thương hiệu rõ ràng và cuốn hút",
        defaultExpression: "sang-trong-tinh-te",
        defaultStyle: "dan-dat-nang-luong",
        identityLockPrompt:
          "Original fictional elegant Vietnamese female studio presenter age 29 (NOT a public figure) with poised smile, soft wavy dark hair, fair natural complexion, and refined studio demeanor consistent across scenes",
        bgStart: "#581c87",
        bgEnd: "#9333ea",
        outfitColor: "#faf5ff",
        hairStyle: "long",
      },
      {
        id: "char-lan-khue-fashion",
        name: "Phương Thảo – Thời trang",
        category: "nguoi-mau-thoi-trang",
        gender: "nu",
        ageRange: "22–27 tuổi",
        description: "Người mẫu trình diễn thời trang vóc dáng cân đối, thần thái sang trọng hiện đại",
        defaultExpression: "sang-trong-tinh-te",
        defaultStyle: "trinh-dien-thoi-trang",
        identityLockPrompt:
          "Original fictional Vietnamese fashion model age 24 (NOT a public figure) with graceful posture, sleek tied-back dark hair, balanced editorial facial contours, and luminous natural skin tone consistent across shots",
        bgStart: "#3f3f46",
        bgEnd: "#71717a",
        outfitColor: "#18181b",
        hairStyle: "bun",
      },
      {
        id: "char-bao-chau-koc",
        name: "Bảo Châu – Sáng tạo nội dung",
        category: "nguoi-anh-huong",
        gender: "nu",
        ageRange: "20–25 tuổi",
        description: "Nhà sáng tạo trẻ chuyên đánh giá mỹ phẩm, trà sữa, quán ăn bắt xu hướng TikTok",
        defaultExpression: "nang-dong-hao-hung",
        defaultStyle: "trai-nghiem-chan-thuc",
        identityLockPrompt:
          "Original fictional youthful Vietnamese female lifestyle presenter age 22 (NOT a public figure) with lively expressive dark eyes, fresh natural makeup, long straight dark hair, fair-warm skin tone, and cheerful demeanor consistent across shots",
        bgStart: "#9d174d",
        bgEnd: "#f43f5e",
        outfitColor: "#ffe4e6",
        hairStyle: "long",
        isFavorite: true,
      },
      {
        id: "char-be-lac-hoat-hinh",
        name: "Bé Lạc Việt – Hoạt hình 3D",
        category: "nhan-vat-hoat-hinh",
        gender: "nu",
        ageRange: "Hoạt hình 3D",
        description: "Nhân vật hoạt hình 3D thân thiện, đáng yêu dành cho đồ uống, tiệm bánh và gia đình",
        defaultExpression: "nang-dong-hao-hung",
        defaultStyle: "dan-dat-nang-luong",
        identityLockPrompt:
          "Cute stylized 3D animated Vietnamese mascot girl character with cheerful big dark eyes, neat bob hair, consistent 3D Pixar-grade character design across shots",
        bgStart: "#0369a1",
        bgEnd: "#38bdf8",
        outfitColor: "#f59e0b",
        hairStyle: "toon",
      },
    ];

    for (const c of seedChars) {
      const pngPath = path.join(DIRS.seedsCharacters, `${c.id}.png`);
      const catLabel =
        c.category === "nu-nguoi-mau-vn"
          ? "Người mẫu nữ Việt Nam"
          : c.category === "nam-nguoi-mau-vn"
          ? "Người mẫu nam Việt Nam"
          : c.category === "nhan-vien-tu-van"
          ? "Nhân viên tư vấn bán hàng"
          : c.category === "nguoi-dan-chuong-trinh"
          ? "Người dẫn chương trình"
          : c.category === "nguoi-mau-thoi-trang"
          ? "Người mẫu thời trang"
          : c.category === "nguoi-anh-huong"
          ? "Nhà sáng tạo nội dung"
          : "Nhân vật hoạt hình";

      await renderCharacterPortraitPng(pngPath, {
        name: c.name,
        role: catLabel,
        gender: c.gender,
        bgStart: c.bgStart,
        bgEnd: c.bgEnd,
        outfitColor: c.outfitColor,
        hairStyle: c.hairStyle,
      });

      await upsertCharacter({
        id: c.id,
        name: c.name,
        category: c.category,
        gender: c.gender,
        ageRange: c.ageRange,
        description: c.description,
        imageUrl: toStoragePublicUrl(pngPath),
        localFilePath: pngPath,
        isFavorite: Boolean(c.isFavorite),
        isCustom: false,
        defaultExpression: c.defaultExpression,
        defaultStyle: c.defaultStyle,
        identityLockPrompt: c.identityLockPrompt,
        createdAt: new Date().toISOString(),
      });
    }
  }

  // 3. Khởi tạo Thư viện Trang phục (đủ 10 nhóm)
  if ((await listOutfits()).length === 0) {
    const seedOutfits: Array<{
      id: string;
      name: string;
      category: AIOutfit["category"];
      collectionName: string;
      description: string;
      colorPalette: string;
      consistencyPrompt: string;
      primaryHex: string;
      accentHex: string;
      bgHex: string;
      isFavorite?: boolean;
    }> = [
      {
        id: "out-vay-nu-thanh-lich",
        name: "Váy Lụa Chiết Eo Thanh Lịch",
        category: "vay-nu-thoi-trang",
        collectionName: "Xuân Hè Tỏa Sáng",
        description: "Đầm nữ màu kem hồng tôn dáng nhẹ nhàng, phù hợp mỹ phẩm và thời trang nữ",
        colorPalette: "Kem hồng phấn",
        consistencyPrompt: "pastel blush-cream silk midi dress with subtle waist pleats, kept strictly identical in every shot",
        primaryHex: "#fbcfe8",
        accentHex: "#f472b6",
        bgHex: "#500724",
        isFavorite: true,
      },
      {
        id: "out-cong-so- vest-kem",
        name: "Áo Khoác Công Sở Hiện Đại",
        category: "trang-phuc-cong-so",
        collectionName: "Thanh Lịch Công Sở",
        description: "Bộ vest công sở phom chuẩn màu trắng kem chuyên nghiệp, lịch sự",
        colorPalette: "Trắng ngà & Vàng đồng",
        consistencyPrompt: "tailored ivory-white modern business blazer over a silk camisole, consistent across all scenes",
        primaryHex: "#f8fafc",
        accentHex: "#fbbf24",
        bgHex: "#1e293b",
        isFavorite: true,
      },
      {
        id: "out-dong-phuc-nhan-vien",
        name: "Đồng Phục Áo Cổ Bẻ Thương Hiệu",
        category: "dong-phuc-nhan-vien",
        collectionName: "Chuẩn Mực Điểm Bán",
        description: "Áo đồng phục xanh ngọc cổ bẻ gọn gàng dành cho đội ngũ quán cà phê, cửa hàng",
        colorPalette: "Xanh ngọc lục bảo",
        consistencyPrompt: "clean emerald-teal collared staff polo uniform with neat trim, plain without text logos, identical in all shots",
        primaryHex: "#0d9488",
        accentHex: "#5eead4",
        bgHex: "#042f2e",
      },
      {
        id: "out-ban-hang-tap-de",
        name: "Trang Phục Tư Vấn & Pha Chế Chuyên Nghiệp",
        category: "trang-phuc-ban-hang",
        collectionName: "Chuẩn Mực Điểm Bán",
        description: "Áo sơ mi sáng màu phối tạp dề nâu cà phê thân thiện, ấm cúng",
        colorPalette: "Nâu cà phê & Kem sáng",
        consistencyPrompt: "crisp cream shirt paired with a clean espresso-brown barista apron, plain fabric without printed logos",
        primaryHex: "#78350f",
        accentHex: "#fcd34d",
        bgHex: "#291509",
      },
      {
        id: "out-ao-dai-truyen-thong",
        name: "Áo Dài Lụa Hà Đông Truyền Thống",
        category: "trang-phuc-truyen-thong",
        collectionName: "Tinh Hoa Sắc Việt",
        description: "Áo dài lụa truyền thống Việt Nam đỏ sen duyên dáng, tôn vinh bản sắc dân tộc",
        colorPalette: "Đỏ hồng sen & Lụa trắng",
        consistencyPrompt: "traditional Vietnamese crimson-lotus silk Ao Dai with graceful high collar and flowing silk trousers, kept identical throughout",
        primaryHex: "#e11d48",
        accentHex: "#fda4af",
        bgHex: "#4c0519",
        isFavorite: true,
      },
      {
        id: "out-the-thao-nang-dong",
        name: "Bộ Thể Thao Thoáng Khí Năng Động",
        category: "trang-phuc-the-thao",
        collectionName: "Năng Lượng Ngày Mới",
        description: "Trang phục thể thao khỏe khoắn cho quảng cáo nước ép, giải khát và sức khỏe",
        colorPalette: "Xanh dương & Trắng",
        consistencyPrompt: "sleek sky-blue and white athletic sportswear set, clean unbranded fabric, consistent across shots",
        primaryHex: "#0284c7",
        accentHex: "#bae6fd",
        bgHex: "#082f49",
      },
      {
        id: "out-dao-pho-tre-trung",
        name: "Trang Phục Dạo Phố Cuối Tuần",
        category: "trang-phuc-dao-pho",
        collectionName: "Nhịp Sống Trẻ",
        description: "Áo len mỏng phối chân váy trẻ trung gần gũi cho video đánh giá, trải nghiệm",
        colorPalette: "Vàng bơ nhạt",
        consistencyPrompt: "casual chic butter-yellow knit cardigan over white top, fresh street-style look kept consistent",
        primaryHex: "#fde047",
        accentHex: "#fef08a",
        bgHex: "#422006",
      },
      {
        id: "out-du-lich-bien",
        name: "Trang Phục Du Lịch Nghỉ Dưỡng",
        category: "trang-phuc-du-lich",
        collectionName: "Hè Rực Rỡ",
        description: "Trang phục vải lanh thoáng mát phóng khoáng cho video du lịch, ẩm thực, nước mát",
        colorPalette: "Xanh biển nhạt & Trắng",
        consistencyPrompt: "breezy coastal linen resort shirt in soft aqua-white, relaxed summer aesthetic kept identical",
        primaryHex: "#38bdf8",
        accentHex: "#e0f2fe",
        bgHex: "#0c4a6e",
      },
      {
        id: "out-sang-trong-da-tiec",
        name: "Trang Phục Dạ Tiệc Sang Trọng",
        category: "trang-phuc-sang-trong",
        collectionName: "Đẳng Cấp Thượng Lưu",
        description: "Đầm nhung đen ánh kim tinh tế dành cho quảng cáo nước hoa, nhà hàng cao cấp",
        colorPalette: "Đen huyền & Ánh vàng",
        consistencyPrompt: "luxurious midnight-black evening attire with subtle golden satin sheen, strictly consistent across scenes",
        primaryHex: "#18181b",
        accentHex: "#f59e0b",
        bgHex: "#27272a",
      },
      {
        id: "out-theo-yeu-cau-toi-gian",
        name: "Trang Phục Tối Giản Tôn Sản Phẩm",
        category: "trang-phuc-theo-yeu-cau",
        collectionName: "Tùy Biến Thương Hiệu",
        description: "Gam màu trung tính tối giản giúp tập trung 100% ánh nhìn vào sản phẩm trên tay",
        colorPalette: "Xám be trung tính",
        consistencyPrompt: "minimalist warm-beige clean studio outfit without patterns so the product stands out clearly",
        primaryHex: "#d6d3d1",
        accentHex: "#a8a29e",
        bgHex: "#292524",
      },
    ];

    for (const o of seedOutfits) {
      const pngPath = path.join(DIRS.seedsOutfits, `${o.id}.png`);
      await renderOutfitCardPng(pngPath, {
        name: o.name,
        collection: o.collectionName,
        primaryHex: o.primaryHex,
        accentHex: o.accentHex,
        bgHex: o.bgHex,
      });

      await upsertOutfit({
        id: o.id,
        name: o.name,
        category: o.category,
        collectionName: o.collectionName,
        description: o.description,
        colorPalette: o.colorPalette,
        imageUrl: toStoragePublicUrl(pngPath),
        localFilePath: pngPath,
        consistencyPrompt: o.consistencyPrompt,
        isFavorite: Boolean(o.isFavorite),
        isCustom: false,
        createdAt: new Date().toISOString(),
      });
    }
  }

  // 4. Khởi tạo Logo mẫu nguyên bản nền trong suốt (PNG/SVG) vào Kho Bảo Toàn Logo Gốc
  if ((await listLogos()).length === 0) {
    const svgPhucAn = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="140" viewBox="0 0 420 140">
      <rect x="6" y="10" width="408" height="120" rx="28" fill="#064e3b" fill-opacity="0.92" stroke="#fbbf24" stroke-width="5"/>
      <circle cx="68" cy="70" r="36" fill="#f59e0b"/>
      <path d="M52 76 C52 52 84 52 84 76 C84 90 68 96 68 96 C68 96 52 90 52 76 Z" fill="#ffffff"/>
      <text x="122" y="66" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="800">PHÚC AN TEA</text>
      <text x="124" y="100" fill="#fde68a" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="600">TRÀ TƯƠI VIỆT NAM</text>
    </svg>`;

    await registerOriginalLogo({
      fixedId: "logo-phuc-an",
      fileBuffer: Buffer.from(svgPhucAn, "utf8"),
      originalFilename: "logo-phuc-an-tea.svg",
      mimeType: "image/svg+xml",
      name: "Logo Phúc An Tea (Bản gốc SVG trong suốt)",
      brandName: "Phúc An Tea",
      defaultPosition: "tren-phai",
      defaultScalePercent: 18,
    });

    const svgSenViet = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="140" viewBox="0 0 420 140">
      <rect x="6" y="10" width="408" height="120" rx="28" fill="#831843" fill-opacity="0.92" stroke="#fbcfe8" stroke-width="5"/>
      <circle cx="68" cy="70" r="34" fill="#f472b6"/>
      <circle cx="68" cy="70" r="16" fill="#fdf2f8"/>
      <text x="122" y="66" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="800">SEN VIỆT</text>
      <text x="124" y="100" fill="#fbcfe8" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="600">MỸ PHẨM THIÊN NHIÊN</text>
    </svg>`;

    await registerOriginalLogo({
      fixedId: "logo-sen-viet",
      fileBuffer: Buffer.from(svgSenViet, "utf8"),
      originalFilename: "logo-sen-viet.svg",
      mimeType: "image/svg+xml",
      name: "Logo Mỹ Phẩm Sen Việt (Bản gốc SVG trong suốt)",
      brandName: "Sen Việt",
      defaultPosition: "tren-phai",
      defaultScalePercent: 18,
    });
  }

  // 5. Khởi tạo Sản phẩm mẫu Việt Nam để sẵn sàng trải nghiệm hoặc thay bằng ảnh tải lên
  if ((await listProducts()).length === 0) {
    const prod1Img = path.join(DIRS.seedsProducts, "prod-tra-dao-phuc-an.png");
    await renderSampleProductPng(prod1Img, {
      title: "Trà Đào Cam Sả Tươi Phúc An",
      brand: "Phúc An Tea",
      c1: "#064e3b",
      c2: "#d97706",
      shape: "cup",
    });

    const prod2Img = path.join(DIRS.seedsProducts, "prod-serum-sen-viet.png");
    await renderSampleProductPng(prod2Img, {
      title: "Tinh Chất Dưỡng Ẩm Hoa Sen 50ml",
      brand: "Sen Việt",
      c1: "#831843",
      c2: "#db2777",
      shape: "serum",
    });

    const prod3Img = path.join(DIRS.seedsProducts, "prod-ao-dai-thanh-van.png");
    await renderSampleProductPng(prod3Img, {
      title: "Áo Dài Lụa Hà Đông Thanh Vân",
      brand: "Lụa Thanh Vân",
      c1: "#4c0519",
      c2: "#be123c",
      shape: "aodai",
    });

    const now = new Date().toISOString();
    const sampleProducts: ProductItem[] = [
      {
        id: "prod-tra-dao-phuc-an",
        name: "Trà Đào Cam Sả Tươi 500ml",
        brandName: "Phúc An Tea",
        brandPronunciation: "Phúc An Ti",
        industryGroup: "do-uong",
        price: "45.000đ",
        promotion: "Mua 2 tặng 1 trong khung giờ vàng chiều nay",
        benefits: "Giải nhiệt sảng khoái, vị trà ô long thanh mát hòa quyện miếng đào giòn ngọt và cam vàng tươi",
        highlights: "Ủ trà tươi mỗi 4h, dùng cam tươi và sả cây tự nhiên",
        adContent: "Thưởng thức ly trà đào cam sả mát lạnh chuẩn vị quán ngay tại văn phòng",
        contactInfo: "0901 234 567 • 128 Phố Huế, Hai Bà Trưng, Hà Nội",
        callToAction: "Đặt đơn ngay để nhận ưu đãi mua 2 tặng 1!",
        productImageUrl: toStoragePublicUrl(prod1Img),
        productImagePath: prod1Img,
        packagingImageUrl: "",
        packagingImagePath: "",
        storeImageUrl: "",
        storeImagePath: "",
        businessSpaceImageUrl: "",
        businessSpaceImagePath: "",
        adReferenceImageUrl: "",
        adReferenceImagePath: "",
        logoId: "logo-phuc-an",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-serum-sen-viet",
        name: "Tinh Chất Dưỡng Ẩm Hoa Sen 50ml",
        brandName: "Sen Việt",
        brandPronunciation: "Sen Việt",
        industryGroup: "my-pham",
        price: "299.000đ",
        promotion: "Ưu đãi 20% kèm miễn phí giao hàng toàn quốc",
        benefits: "Cấp ẩm dịu nhẹ, hỗ trợ làn da mềm mịn và tươi tắn rạng rỡ mỗi sáng",
        highlights: "Chiết xuất cánh sen hồng kết hợp kết cấu mỏng nhẹ thấm nhanh, không nhờn rít",
        adContent: "Nâng niu vẻ đẹp làn da phụ nữ Việt với tinh chất hoa sen dịu lành",
        contactInfo: "0909 888 668 • senviet.vn",
        callToAction: "Nhấn đặt mua ngay để nhận ưu đãi hai mươi phần trăm!",
        productImageUrl: toStoragePublicUrl(prod2Img),
        productImagePath: prod2Img,
        packagingImageUrl: "",
        packagingImagePath: "",
        storeImageUrl: "",
        storeImagePath: "",
        businessSpaceImageUrl: "",
        businessSpaceImagePath: "",
        adReferenceImageUrl: "",
        adReferenceImagePath: "",
        logoId: "logo-sen-viet",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prod-ao-dai-thanh-van",
        name: "Áo Dài Lụa Tơ Tằm Hồng Sen",
        brandName: "Lụa Thanh Vân",
        brandPronunciation: "Lụa Thanh Vân",
        industryGroup: "thoi-trang",
        price: "1.250.000đ",
        promotion: "Tặng kèm mấn đội đầu đồng màu khi đặt trước tuần này",
        benefits: "Tôn vóc dáng thướt tha, chất lụa mềm mát thoải mái diện cả ngày lễ hội và sự kiện",
        highlights: "Đường may thủ công tỉ mỉ, phom chiết eo chuẩn dáng phụ nữ Việt",
        adContent: "Duyên dáng sắc Việt trong tà áo dài lụa mềm mại thanh cao",
        contactInfo: "0912 345 889 • 56 Hàng Gai, Hoàn Kiếm, Hà Nội",
        callToAction: "Nhắn tin ngay để được tư vấn số đo chuẩn nhất!",
        productImageUrl: toStoragePublicUrl(prod3Img),
        productImagePath: prod3Img,
        packagingImageUrl: "",
        packagingImagePath: "",
        storeImageUrl: "",
        storeImagePath: "",
        businessSpaceImageUrl: "",
        businessSpaceImagePath: "",
        adReferenceImageUrl: "",
        adReferenceImagePath: "",
        logoId: "",
        createdAt: now,
        updatedAt: now,
      },
    ];

    for (const p of sampleProducts) {
      await upsertProduct(p);
    }
  }
}
