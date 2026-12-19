import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { GoogleGenAI } from "@google/genai";
import { v4 as uuidv4 } from "uuid";
import { DIRS, toStoragePublicUrl } from "../paths";
import {
  getCachedDesignedVoice,
  getServerConfig,
  setCachedDesignedVoice,
} from "../db";
import {
  DEFAULT_VOICE_ID,
  VIETNAMESE_VOICES,
  VOICE_AD_STYLES,
  VOICE_EMOTIONS,
} from "../../shared/catalogs";
import { normalizeVietnameseForTts } from "./vietnameseTtsNormalizer";
import { ProviderNotConfiguredError } from "./aiScriptService";
import type { VietnameseVoice, VoiceSettings } from "../../shared/types";

const execFileAsync = promisify(execFile);

export const VIENEU_API_BASE_URL = "https://api.vieneu.io/api/v1";

export interface SynthesizedSpeechResult {
  audioPath: string;
  audioUrl: string;
  normalizedText: string;
  providerUsed: string;
  voiceName: string;
}

export interface VieneuRemoteVoiceItem {
  id: string;
  name: string;
  description: string;
  gender: string;
  region: string;
  kind: string;
}

function stripBearerPrefix(rawKey: string): string {
  return rawKey.trim().replace(/^Bearer\s+/i, "").trim();
}

function sanitizeApiErrorText(
  raw: string,
  secrets: Array<string | undefined> = []
): string {
  let out = raw || "";
  for (const secret of secrets) {
    const clean = secret ? stripBearerPrefix(secret) : "";
    if (clean && clean.length >= 6) {
      out = out.split(clean).join("[REDACTED]");
    }
  }
  return out
    .replace(/\bBearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/\bvn_(?:sk|test)_[0-9A-Za-z_\-]{6,}\b/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_\-]{10,}\b/g, "[REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
}

function isLikelyAudioBuffer(buf: Buffer): boolean {
  if (buf.byteLength < 12) return false;
  // WAV: "RIFF....WAVE"
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WAVE"
  ) {
    return true;
  }
  // MP3: "ID3" or MPEG frame sync
  if (
    buf.toString("ascii", 0, 3) === "ID3" ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return true;
  }
  // OGG: "OggS"
  if (buf.toString("ascii", 0, 4) === "OggS") {
    return true;
  }
  // FLAC: "fLaC"
  if (buf.toString("ascii", 0, 4) === "fLaC") {
    return true;
  }
  // MP4/M4A: "ftyp"
  if (buf.toString("ascii", 4, 8) === "ftyp") {
    return true;
  }
  return false;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    /aborted|timed?\s*out/i.test(err.message)
  );
}

function resolveVoicePreset(voiceId: string): VietnameseVoice {
  return (
    VIETNAMESE_VOICES.find((v) => v.id === voiceId) ||
    VIETNAMESE_VOICES.find((v) => v.id === DEFAULT_VOICE_ID) ||
    VIETNAMESE_VOICES[0]
  );
}

/**
 * Hậu kỳ âm thanh giọng đọc bằng FFmpeg để áp dụng chính xác:
 * - Tốc độ đọc (nếu nhà cung cấp chưa xử lý tốc độ trực tiếp)
 * - Cao độ (-4 đến +4 bán âm mà không làm méo tốc độ)
 * - Âm lượng (50% - 150%)
 * Và chuẩn hóa đầu ra về WAV PCM 44.1kHz Stereo sạch nét.
 */
async function masterVoiceAudioWithFfmpeg(
  rawInputPath: string,
  finalWavPath: string,
  settings: VoiceSettings,
  speedAlreadyAppliedByEngine = false
): Promise<void> {
  if (!ffmpegPath) {
    throw new Error("Không tìm thấy bộ xử lý âm thanh FFmpeg trên máy chủ.");
  }

  const speed = speedAlreadyAppliedByEngine
    ? 1.0
    : Math.min(1.35, Math.max(0.75, settings.speed || 1.0));
  const pitchSemitones = Math.min(4, Math.max(-4, settings.pitch || 0));
  const volumeRatio = Math.min(1.5, Math.max(0.5, (settings.volume || 100) / 100));

  const pitchFactor = Math.pow(2, pitchSemitones / 12);
  const compensatedTempo = Math.min(2.0, Math.max(0.5, speed / pitchFactor));

  const filters: string[] = ["aresample=44100"];
  if (Math.abs(pitchSemitones) > 0.05) {
    filters.push(`asetrate=44100*${pitchFactor.toFixed(4)}`);
    filters.push("aresample=44100");
  }
  if (Math.abs(compensatedTempo - 1.0) > 0.01) {
    filters.push(`atempo=${compensatedTempo.toFixed(4)}`);
  }
  if (Math.abs(volumeRatio - 1.0) > 0.01) {
    filters.push(`volume=${volumeRatio.toFixed(3)}`);
  }

  await execFileAsync(
    ffmpegPath,
    [
      "-y",
      "-i",
      rawInputPath,
      "-af",
      filters.join(","),
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      finalWavPath,
    ],
    {
      timeout: 60_000,
      maxBuffer: 10 * 1024 * 1024,
    }
  );
}

/**
 * Nhà cung cấp chuyên giọng Việt: VieNeu Cloud API v4 (`https://api.vieneu.io/api/v1/audio/speech`)
 * - Xác thực bằng `Authorization: Bearer <VIENEU_API_KEY>` (`vn_sk_...` hoặc `vn_test_...`)
 * - Trả về trực tiếp luồng WAV 48kHz đồng bộ (không cần chờ hàng đợi trung gian).
 */
async function synthesizeWithVieneuTts(
  normalizedText: string,
  voice: VietnameseVoice,
  settings: VoiceSettings,
  vieneuApiKey: string
): Promise<Buffer> {
  const cleanKey = stripBearerPrefix(vieneuApiKey);
  const targetVoiceId =
    (settings.customVieneuVoiceId && settings.customVieneuVoiceId.trim()) ||
    voice.vieneuVoiceId;
  const clampedSpeed = Math.min(2.0, Math.max(0.5, settings.speed || 1.0));

  let resp: Response;
  try {
    resp = await fetch(`${VIENEU_API_BASE_URL}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "vieneu-v4",
        input: normalizedText,
        voice: targetVoiceId,
        response_format: "wav",
        speed: clampedSpeed,
      }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(
        "Yêu cầu tổng hợp giọng nói VieNeu vượt quá thời gian chờ (45 giây). Vui lòng thử lại."
      );
    }
    const safeMsg = sanitizeApiErrorText(
      err instanceof Error ? err.message : String(err),
      [vieneuApiKey, cleanKey]
    );
    throw new Error(`Không thể kết nối máy chủ VieNeu TTS: ${safeMsg || "Lỗi mạng tạm thời"}.`);
  }

  if (!resp.ok) {
    const rawErr = await resp.text().catch(() => "");
    let apiErrMessage = "";
    try {
      const parsed = JSON.parse(rawErr) as { error?: { message?: string; type?: string } };
      apiErrMessage = parsed.error?.message || "";
    } catch {
      apiErrMessage = rawErr.slice(0, 200);
    }
    apiErrMessage = sanitizeApiErrorText(apiErrMessage, [vieneuApiKey, cleanKey]);

    if (resp.status === 401) {
      throw new Error(
        `Khóa API VieNeu không hợp lệ hoặc đã bị thu hồi (${apiErrMessage || "Mã 401"}). Vui lòng kiểm tra lại khóa tại vieneu.io.`
      );
    }
    if (resp.status === 403) {
      throw new Error(
        `Tài khoản VieNeu chưa kích hoạt gói hạn mức hoặc đã hết hạn mức ký tự (${
          apiErrMessage || "Mã 403"
        }). Vui lòng kích hoạt gói dùng thử hoặc nạp hạn mức tại https://www.vieneu.io/#/developer.`
      );
    }
    if (resp.status === 429) {
      throw new Error(
        `Vượt giới hạn tốc độ gọi hoặc hạn mức ngày của VieNeu (${
          apiErrMessage || "Mã 429"
        }). Vui lòng thử lại sau giây lát.`
      );
    }
    throw new Error(
      `Lỗi tổng hợp giọng nói VieNeu (Mã HTTP ${resp.status}): ${
        apiErrMessage || "Không rõ nguyên nhân"
      }`
    );
  }

  const contentType = (resp.headers.get("content-type") || "").toLowerCase();
  if (
    contentType.includes("text/html") ||
    contentType.includes("text/plain") ||
    contentType.includes("application/json")
  ) {
    throw new Error(
      `Phản hồi từ VieNeu API không phải tệp âm thanh hợp lệ (Content-Type: ${contentType}).`
    );
  }

  const arr = await resp.arrayBuffer();
  const buf = Buffer.from(arr);
  if (buf.byteLength < 200) {
    throw new Error("Dữ liệu âm thanh trả về từ VieNeu API quá ngắn hoặc không hợp lệ.");
  }
  const hasAudioContentType =
    contentType.startsWith("audio/") ||
    contentType.includes("application/octet-stream");
  if (!isLikelyAudioBuffer(buf) && !hasAudioContentType) {
    throw new Error(
      "Dữ liệu trả về từ VieNeu API không khớp định dạng âm thanh (WAV/MP3/OGG/FLAC)."
    );
  }
  const headText = buf.subarray(0, 64).toString("utf8").trimStart();
  if (headText.startsWith("<") || headText.startsWith("{")) {
    throw new Error(
      "VieNeu API trả về nội dung lỗi dạng văn bản/HTML thay vì tệp âm thanh WAV."
    );
  }
  return buf;
}

/**
 * Lấy danh sách giọng đọc VieNeu v4 trực tiếp từ `GET https://api.vieneu.io/api/v1/voices?engine=v4`
 * (Nếu đính kèm khóa API của người dùng, trả về thêm cả các giọng nhân bản `clone_...` trên tài khoản đó).
 */
export async function fetchVieneuVoiceCatalog(
  apiKey?: string
): Promise<VieneuRemoteVoiceItem[]> {
  const headers: Record<string, string> = {};
  const cleanKey = apiKey ? stripBearerPrefix(apiKey) : "";
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  let resp: Response;
  try {
    resp = await fetch(`${VIENEU_API_BASE_URL}/voices?engine=v4`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(
        "Yêu cầu tải danh mục giọng đọc VieNeu vượt quá thời gian chờ (45 giây)."
      );
    }
    const safeMsg = sanitizeApiErrorText(
      err instanceof Error ? err.message : String(err),
      [apiKey, cleanKey]
    );
    throw new Error(`Không thể kết nối danh mục giọng đọc VieNeu: ${safeMsg || "Lỗi mạng tạm thời"}.`);
  }

  if (!resp.ok) {
    throw new Error(`Không thể tải danh mục giọng đọc VieNeu (Mã HTTP ${resp.status}).`);
  }

  let data: {
    voices?: Array<{
      id?: string;
      name?: string;
      description?: string;
      gender?: string;
      region?: string;
      kind?: string;
    }>;
  };
  try {
    data = (await resp.json()) as typeof data;
  } catch {
    throw new Error("Danh mục giọng đọc trả về từ VieNeu không đúng định dạng JSON.");
  }

  return (data.voices || [])
    .filter((v) => Boolean(v.id))
    .map((v) => ({
      id: String(v.id),
      name: String(v.name || v.id),
      description: String(v.description || ""),
      gender: String(v.gender || ""),
      region: String(v.region || ""),
      kind: String(v.kind || "catalog"),
    }));
}

/**
 * Kiểm tra khóa API VieNeu thực tế mà không tốn hạn mức ký tự:
 * Endpoint `GET /api/v1/audio/voices?engine=v4` yêu cầu khóa API hợp lệ (theo tài liệu chính thức docs.vieneu.io).
 */
export async function verifyVieneuApiKey(rawKey: string): Promise<{
  ok: boolean;
  voiceCount: number;
  message: string;
}> {
  const cleanKey = stripBearerPrefix(rawKey);
  if (!cleanKey) {
    throw new Error("Chưa có khóa API VieNeu để kiểm tra kết nối.");
  }

  let resp: Response;
  try {
    resp = await fetch(`${VIENEU_API_BASE_URL}/audio/voices?engine=v4`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cleanKey}`,
      },
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(
        "Yêu cầu kiểm tra khóa API VieNeu vượt quá thời gian chờ (45 giây)."
      );
    }
    const safeMsg = sanitizeApiErrorText(
      err instanceof Error ? err.message : String(err),
      [rawKey, cleanKey]
    );
    throw new Error(`Không thể kết nối máy chủ VieNeu để kiểm tra khóa API: ${safeMsg || "Lỗi mạng tạm thời"}.`);
  }

  if (!resp.ok) {
    const errText = sanitizeApiErrorText(
      (await resp.text().catch(() => "")).slice(0, 140),
      [rawKey, cleanKey]
    );
    if (resp.status === 401) {
      throw new Error("Khóa API VieNeu không chính xác hoặc đã bị thu hồi (Mã 401).");
    }
    if (resp.status === 403) {
      throw new Error(
        "Khóa API VieNeu chưa có gói hạn mức hoạt động (No active API token grant - Mã 403). Hãy bật gói dùng thử tại vieneu.io/#/developer."
      );
    }
    throw new Error(
      `Không thể xác thực khóa API VieNeu (Mã HTTP ${resp.status}): ${errText || "Không rõ nguyên nhân"}`
    );
  }

  let data: { voices?: unknown[] };
  try {
    data = (await resp.json()) as { voices?: unknown[] };
  } catch {
    throw new Error("Phản hồi xác thực khóa API từ VieNeu không đúng định dạng JSON.");
  }
  const count = Array.isArray(data.voices) ? data.voices.length : 0;
  return {
    ok: true,
    voiceCount: count,
    message: `Kết nối VieNeu TTS v4 thành công! Đã mở khóa ${count} giọng đọc tiếng Việt tự nhiên.`,
  };
}

async function resolveOrCreateGeminiRegionalVoice(
  ai: GoogleGenAI,
  apiKey: string,
  voice: VietnameseVoice
): Promise<string> {
  const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
  const cacheKey = `gemini_v38_${keyHash}_${voice.id}`;
  const cached = await getCachedDesignedVoice(cacheKey);
  if (cached) return cached;

  try {
    const created = await (
      ai as unknown as {
        voices: {
          create: (req: unknown) => Promise<{ id?: string }>;
        };
      }
    ).voices.create({
      store: true,
      voice: {
        model: "gemini-3.8-flash-tts",
        type: "prompted",
        display_name: `VI_${voice.id}`,
        gender: voice.gender === "nu" ? "female" : "male",
        language_code: "vi-VN",
        prompted: {
          input: voice.geminiVoiceDesignPrompt,
        },
      },
    });

    if (created?.id) {
      await setCachedDesignedVoice(cacheKey, created.id);
      return created.id;
    }
  } catch {
    // Dùng giọng dựng sẵn kèm chỉ dẫn vùng miền tiếng Việt nếu dự án chưa bật Voice Design lưu trữ
  }

  return voice.geminiPrebuiltVoice;
}

async function synthesizeWithGeminiTts(
  normalizedText: string,
  voice: VietnameseVoice,
  settings: VoiceSettings,
  apiKey: string
): Promise<Buffer> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: "v1beta", timeout: 120_000 },
  });

  const targetVoice = await resolveOrCreateGeminiRegionalVoice(ai, apiKey, voice);
  const emotionObj = VOICE_EMOTIONS.find((e) => e.id === settings.emotion);
  const adStyleObj = VOICE_AD_STYLES.find((a) => a.id === settings.adDeliveryStyle);

  const regionAccentDesc =
    voice.region === "mien-bac"
      ? "standard Northern Hanoi Vietnamese accent (giọng miền Bắc Hà Nội chuẩn, tự nhiên, tròn vành rõ chữ, không pha giọng miền khác)"
      : voice.region === "mien-nam"
      ? "authentic Southern Saigon Vietnamese accent (giọng miền Nam Sài Gòn tự nhiên, thân thiện, không pha giọng miền khác)"
      : "natural Central Hue-Da Nang Vietnamese accent (giọng miền Trung nhẹ nhàng, truyền cảm, rõ chữ)";

  const stylePrompt = `${regionAccentDesc}, ${
    emotionObj?.styleHint || "natural and clear"
  }, commercial delivery: ${adStyleObj?.label || "quảng cáo chuyên nghiệp"}`;

  let interaction: Awaited<ReturnType<typeof ai.interactions.create>>;
  try {
    interaction = await ai.interactions.create({
      model: "gemini-3.8-flash-tts",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: normalizedText,
              annotations: [
                {
                  type: "speech_metadata",
                  style: stylePrompt,
                },
              ],
            },
          ],
        },
      ] as never,
      response_format: { type: "audio" } as never,
      generation_config: {
        speech_config: [{ voice: targetVoice }],
      } as never,
    });
  } catch (err) {
    const safeMsg = sanitizeApiErrorText(
      err instanceof Error ? err.message : String(err),
      [apiKey]
    );
    throw new Error(
      `Lỗi tổng hợp giọng nói Google Gemini TTS: ${safeMsg || "Không thể kết nối máy chủ"}.`
    );
  }

  const directB64 = (
    interaction as unknown as { output_audio?: { data?: string } }
  ).output_audio?.data;
  if (directB64) {
    return Buffer.from(directB64, "base64");
  }

  const steps = (
    interaction as unknown as {
      steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string }> }>;
    }
  ).steps;
  for (const step of steps || []) {
    if (step.type === "model_output") {
      for (const part of step.content || []) {
        if (part.type === "audio" && part.data) {
          return Buffer.from(part.data, "base64");
        }
      }
    }
  }

  throw new Error("Hệ thống Gemini TTS không trả về dữ liệu âm thanh cho đoạn văn bản này.");
}

/**
 * Tổng hợp giọng đọc tiếng Việt tự nhiên (Mặc định ưu tiên Nữ miền Bắc).
 * Hỗ trợ VieNeu Cloud API v4 (`https://api.vieneu.io/api/v1`) và Google Gemini 3.8 TTS.
 */
export async function synthesizeVietnameseVoiceover(params: {
  text: string;
  settings: VoiceSettings;
  brandName?: string;
  brandPronunciation?: string;
}): Promise<SynthesizedSpeechResult> {
  const cfg = await getServerConfig();
  const voice = resolveVoicePreset(params.settings.voiceId);

  let providerToUse = params.settings.ttsProvider || cfg.defaultTtsProvider || "vieneu";
  if (providerToUse === "vieneu" && !cfg.vieneuApiKey && cfg.geminiApiKey) {
    providerToUse = "gemini";
  } else if (providerToUse === "gemini" && !cfg.geminiApiKey && cfg.vieneuApiKey) {
    providerToUse = "vieneu";
  }

  const normalizedText = normalizeVietnameseForTts(params.text, {
    brandName: params.brandName,
    brandPronunciation: params.brandPronunciation,
    pauseStyle: params.settings.pauseStyle,
    forGeminiInlineTags: providerToUse === "gemini",
  });

  if (!normalizedText) {
    throw new Error("Nội dung văn bản cần chuyển thành giọng nói đang để trống.");
  }

  let rawAudioBuffer: Buffer;
  let providerLabel = "";
  let speedHandledNatively = false;

  if (providerToUse === "vieneu") {
    if (!cfg.vieneuApiKey) {
      throw new ProviderNotConfiguredError(
        "VieNeu TTS Tiếng Việt",
        "Chưa kết nối API chuyển văn bản thành giọng nói (VieNeu AI tại vieneu.io hoặc Google Gemini TTS). Vui lòng nhập khóa API tại mục 'Cài đặt tài khoản'."
      );
    }
    rawAudioBuffer = await synthesizeWithVieneuTts(
      normalizedText,
      voice,
      params.settings,
      cfg.vieneuApiKey
    );
    providerLabel = `VieNeu TTS v4 (${
      params.settings.customVieneuVoiceId?.trim() || voice.vieneuVoiceId
    })`;
    speedHandledNatively = true;
  } else {
    if (!cfg.geminiApiKey) {
      throw new ProviderNotConfiguredError(
        "Giọng đọc AI Tiếng Việt",
        "Chưa kết nối API chuyển văn bản thành giọng nói (VieNeu AI hoặc Google Gemini TTS). Vui lòng nhập khóa API tại mục 'Cài đặt tài khoản'."
      );
    }
    rawAudioBuffer = await synthesizeWithGeminiTts(
      normalizedText,
      voice,
      params.settings,
      cfg.geminiApiKey
    );
    providerLabel = "Google Gemini 3.8 TTS Tiếng Việt";
  }

  const id = uuidv4().slice(0, 10);
  const tempRawPath = path.join(DIRS.temp, `tts_raw_${id}.wav`);
  const finalWavPath = path.join(DIRS.generatedVoices, `voice_${voice.id}_${id}.wav`);

  fs.writeFileSync(tempRawPath, rawAudioBuffer);
  try {
    await masterVoiceAudioWithFfmpeg(
      tempRawPath,
      finalWavPath,
      params.settings,
      speedHandledNatively
    );
  } finally {
    if (fs.existsSync(tempRawPath)) {
      try {
        fs.unlinkSync(tempRawPath);
      } catch {
        // Bỏ qua
      }
    }
  }

  return {
    audioPath: finalWavPath,
    audioUrl: toStoragePublicUrl(finalWavPath),
    normalizedText,
    providerUsed: providerLabel,
    voiceName: voice.name,
  };
}
