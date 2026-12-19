import type { VoicePauseStyle } from "../../shared/types";

const DIGITS_VI = [
  "không",
  "một",
  "hai",
  "ba",
  "bốn",
  "năm",
  "sáu",
  "bảy",
  "tám",
  "chín",
];

function readThreeDigits(num: number, fullZeroHundred: boolean): string {
  const hundred = Math.floor(num / 100);
  const ten = Math.floor((num % 100) / 10);
  const unit = num % 10;
  const parts: string[] = [];

  if (hundred > 0 || fullZeroHundred) {
    parts.push(`${DIGITS_VI[hundred]} trăm`);
  }

  if (ten === 0) {
    if (unit > 0) {
      if (hundred > 0 || fullZeroHundred) {
        parts.push("linh");
      }
      parts.push(DIGITS_VI[unit]);
    }
  } else if (ten === 1) {
    parts.push("mười");
    if (unit === 5) {
      parts.push("lăm");
    } else if (unit > 0) {
      parts.push(DIGITS_VI[unit]);
    }
  } else {
    parts.push(`${DIGITS_VI[ten]} mươi`);
    if (unit === 1) {
      parts.push("mốt");
    } else if (unit === 4) {
      parts.push("tư");
    } else if (unit === 5) {
      parts.push("lăm");
    } else if (unit > 0) {
      parts.push(DIGITS_VI[unit]);
    }
  }

  return parts.join(" ").trim();
}

export function numberToVietnameseWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  const intVal = Math.floor(n);
  if (intVal === 0) return "không";

  const groups: number[] = [];
  let rem = intVal;
  while (rem > 0) {
    groups.unshift(rem % 1000);
    rem = Math.floor(rem / 1000);
  }

  const unitNames = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ"];
  const totalGroups = groups.length;
  const out: string[] = [];

  for (let i = 0; i < totalGroups; i++) {
    const grp = groups[i];
    if (grp === 0) continue;
    const unitIdx = totalGroups - 1 - i;
    const needFullHundred = i > 0;
    const text = readThreeDigits(grp, needFullHundred);
    const unitLabel = unitNames[unitIdx] || "";
    out.push(unitLabel ? `${text} ${unitLabel}` : text);
  }

  return out.join(" ").replace(/\s+/g, " ").trim();
}

function formatDecimalToVi(raw: string): string {
  const normalized = raw.replace(",", ".");
  const [intPart, decPart] = normalized.split(".");
  const intNum = parseInt(intPart, 10);
  if (Number.isNaN(intNum)) return raw;
  if (!decPart) return numberToVietnameseWords(intNum);
  const decNum = parseInt(decPart, 10);
  if (Number.isNaN(decNum)) return numberToVietnameseWords(intNum);
  return `${numberToVietnameseWords(intNum)} phẩy ${numberToVietnameseWords(decNum)}`;
}

export interface NormalizeTtsOptions {
  brandName?: string;
  brandPronunciation?: string;
  pauseStyle?: VoicePauseStyle;
  forGeminiInlineTags?: boolean;
}

/**
 * Chuẩn hóa văn bản tiếng Việt trước khi đưa vào bộ tổng hợp giọng nói:
 * - Đọc chuẩn giá tiền (199k, 1.250.000đ, VNĐ, triệu, nghìn)
 * - Đọc chuẩn đơn vị đo lường (ml, l, g, kg, cm, mm, %, giờ)
 * - Thay thế gợi ý phát âm chuẩn cho tên thương hiệu
 * - Tối ưu ngắt nghỉ tự nhiên, tránh nuốt chữ
 */
export function normalizeVietnameseForTts(
  input: string,
  options: NormalizeTtsOptions = {}
): string {
  if (!input) return "";
  let text = input.trim();

  // 1. Áp dụng phát âm tên thương hiệu nếu người dùng cung cấp
  if (options.brandName && options.brandPronunciation) {
    const cleanBrand = options.brandName.trim();
    const cleanPron = options.brandPronunciation.trim();
    if (cleanBrand && cleanPron && cleanBrand.toLowerCase() !== cleanPron.toLowerCase()) {
      const escaped = cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(escaped, "gi"), cleanPron);
    }
  }

  // 2. Chuẩn hóa kiểu viết giá tiền tắt phổ biến tại Việt Nam: "199k", "250K", "1tr5", "2tr"
  text = text.replace(/\b(\d{1,4})\s*[kK]\b/g, (_m, numStr: string) => {
    const val = parseInt(numStr, 10);
    return `${numberToVietnameseWords(val)} nghìn đồng`;
  });

  text = text.replace(/\b(\d{1,3})\s*tr\s*(\d{1,2})\b/gi, (_m, trStr: string, subStr: string) => {
    const tr = parseInt(trStr, 10);
    if (subStr === "5") {
      return `${numberToVietnameseWords(tr)} triệu rưỡi`;
    }
    const subVal = parseInt(subStr.padEnd(2, "0"), 10) * 10;
    return `${numberToVietnameseWords(tr)} triệu ${numberToVietnameseWords(subVal)} nghìn đồng`;
  });

  // 3. Chuẩn hóa giá tiền đầy đủ có dấu chấm/phẩy phân cách hàng nghìn: 1.250.000đ, 299.000 VNĐ, 150,000vnd
  text = text.replace(
    /\b(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|₫|vnđ|vnd|đồng)(?![\p{L}\p{N}])/giu,
    (_m, formattedNum: string) => {
      const rawDigits = formattedNum.replace(/[.,]/g, "");
      const num = parseInt(rawDigits, 10);
      if (Number.isNaN(num)) return formattedNum;
      return `${numberToVietnameseWords(num)} đồng`;
    }
  );

  // Giá tiền viết liền không dấu chấm: 199000đ, 45000vnd
  text = text.replace(
    /\b(\d{4,9})\s*(?:đ|₫|vnđ|vnd|đồng)(?![\p{L}\p{N}])/giu,
    (_m, rawDigits: string) => {
      const num = parseInt(rawDigits, 10);
      if (Number.isNaN(num)) return rawDigits;
      return `${numberToVietnameseWords(num)} đồng`;
    }
  );

  // 4. Chuẩn hóa phần trăm: 50%, 35.5%
  text = text.replace(/\b(\d+(?:[.,]\d+)?)\s*%/g, (_m, numStr: string) => {
    return `${formatDecimalToVi(numStr)} phần trăm`;
  });

  // 5. Chuẩn hóa đơn vị đo lường phổ biến trong mỹ phẩm, đồ uống, thời trang, thực phẩm
  const unitMap: [RegExp, string][] = [
    [/\b(\d+(?:[.,]\d+)?)\s*ml(?![\p{L}\p{N}])/giu, "mi-li-lít"],
    [/\b(\d+(?:[.,]\d+)?)\s*lít(?![\p{L}\p{N}])/giu, "lít"],
    [/\b(\d+(?:[.,]\d+)?)\s*kg(?![\p{L}\p{N}])/giu, "ki-lô-gam"],
    [/\b(\d+(?:[.,]\d+)?)\s*(?:g|gam|gr)(?![\p{L}\p{N}])/giu, "gam"],
    [/\b(\d+(?:[.,]\d+)?)\s*mg(?![\p{L}\p{N}])/giu, "mi-li-gam"],
    [/\b(\d+(?:[.,]\d+)?)\s*cm(?![\p{L}\p{N}])/giu, "xăng-ti-mét"],
    [/\b(\d+(?:[.,]\d+)?)\s*mm(?![\p{L}\p{N}])/giu, "mi-li-mét"],
    [/\b(\d{1,2})\s*h(?![\p{L}\p{N}])/giu, "giờ"],
  ];

  for (const [regex, spokenUnit] of unitMap) {
    text = text.replace(regex, (_m, numStr: string) => {
      return `${formatDecimalToVi(numStr)} ${spokenUnit}`;
    });
  }

  // 6. Số điện thoại đường dây nóng (ví dụ: 0901 234 567 hoặc 0901234567 -> đọc từng chữ số rõ ràng)
  text = text.replace(/\b(0\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4})\b/g, (phoneMatch: string) => {
    const digitsOnly = phoneMatch.replace(/\D/g, "");
    if (digitsOnly.length >= 9 && digitsOnly.length <= 11) {
      return digitsOnly
        .split("")
        .map((d) => DIGITS_VI[parseInt(d, 10)] ?? d)
        .join(" ");
    }
    return phoneMatch;
  });

  // 7. Làm sạch ký tự thừa và điều chỉnh nhịp nghỉ tự nhiên
  text = text.replace(/\s+/g, " ").trim();

  if (options.pauseStyle === "nhan-nha") {
    if (options.forGeminiInlineTags) {
      text = text.replace(/([.!?])\s+/g, "$1 <short pause> ");
    } else {
      text = text.replace(/([,;:])\s+/g, "$1 ... ");
    }
  } else if (options.pauseStyle === "ngan") {
    text = text.replace(/\.\.\./g, ",");
  }

  return text;
}
