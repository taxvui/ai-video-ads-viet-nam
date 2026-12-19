import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { del, get as blobGet, put as blobPut } from "@vercel/blob";
import { IS_VERCEL, STORAGE_DIR } from "./paths";

export type StorageDriverKind = "local" | "vercel-blob" | "supabase-storage";

export interface StorageDriverInfo {
  driver: StorageDriverKind;
  configured: boolean;
  persistent: boolean;
  rootDir: string;
  detail: string;
}

export interface StorageObjectResult {
  buffer: Buffer;
  contentType: string;
  size: number;
  source: StorageDriverKind;
}

const MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

let supabaseClient: SupabaseClient | null = null;
let supabaseClientKey = "";
let supabaseBucketEnsured = false;

export function guessContentType(filePathOrKey: string): string {
  const ext = path.extname(filePathOrKey.split("?")[0] || "").toLowerCase();
  return MIME_MAP[ext] || "application/octet-stream";
}

function getSupabaseStorageConfig(): { url: string; key: string; bucket: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ""
  ).trim();
  if (!url || !key) return null;
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || "adv-storage").trim() || "adv-storage";
  return { url, key, bucket };
}

function getSupabaseClient(): { client: SupabaseClient; bucket: string } | null {
  const cfg = getSupabaseStorageConfig();
  if (!cfg) return null;
  const cacheKey = `${cfg.url}|${cfg.key.slice(0, 12)}|${cfg.bucket}`;
  if (!supabaseClient || supabaseClientKey !== cacheKey) {
    supabaseClient = createClient(cfg.url, cfg.key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClientKey = cacheKey;
    supabaseBucketEnsured = false;
  }
  return { client: supabaseClient, bucket: cfg.bucket };
}

async function ensureSupabaseBucket(client: SupabaseClient, bucket: string): Promise<void> {
  if (supabaseBucketEnsured) return;
  try {
    const { data } = await client.storage.getBucket(bucket);
    if (!data) {
      const { error } = await client.storage.createBucket(bucket, {
        public: false,
        fileSizeLimit: 100 * 1024 * 1024,
      });
      if (error && !/already exists|duplicate/i.test(error.message)) {
        throw error;
      }
    }
    supabaseBucketEnsured = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already exists|duplicate/i.test(msg)) {
      supabaseBucketEnsured = true;
      return;
    }
    // Non-fatal if bucket already exists or role lacks list/createBucket permission
    console.warn("[Supabase Storage] Không thể kiểm tra/tạo bucket tự động:", msg);
  }
}

export function isSupabaseStorageEnabled(): boolean {
  return Boolean(getSupabaseStorageConfig());
}

export function isBlobStorageEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export function isRemoteStorageEnabled(): boolean {
  return isSupabaseStorageEnabled() || isBlobStorageEnabled();
}

export function getStorageDriverInfo(): StorageDriverInfo {
  if (isSupabaseStorageEnabled()) {
    const bucket = (process.env.SUPABASE_STORAGE_BUCKET || "adv-storage").trim() || "adv-storage";
    return {
      driver: "supabase-storage",
      configured: true,
      persistent: true,
      rootDir: STORAGE_DIR,
      detail: `Supabase Storage (bucket private "${bucket}") kết hợp bộ đệm cục bộ tạm thời`,
    };
  }
  if (isBlobStorageEnabled()) {
    return {
      driver: "vercel-blob",
      configured: true,
      persistent: true,
      rootDir: STORAGE_DIR,
      detail: "Vercel Blob (private) kết hợp bộ đệm cục bộ tạm thời",
    };
  }
  return {
    driver: "local",
    configured: !IS_VERCEL,
    persistent: !IS_VERCEL,
    rootDir: STORAGE_DIR,
    detail: IS_VERCEL
      ? "Chưa cấu hình SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY hoặc BLOB_READ_WRITE_TOKEN — đang dùng /tmp."
      : "Ổ đĩa cục bộ (storage/).",
  };
}

export function normalizeStorageKey(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, "/");
  const withoutPrefix = cleaned.replace(/^\/+/, "").replace(/^storage\//, "");
  const parts = withoutPrefix.split("/").filter((seg) => seg && seg !== "." && seg !== "..");
  return parts.join("/");
}

export function toStorageKeyFromPath(absPath: string): string {
  const rel = path.relative(STORAGE_DIR, absPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Đường dẫn nằm ngoài STORAGE_DIR: ${path.basename(absPath)}`);
  }
  return normalizeStorageKey(rel);
}

export function toLocalPathFromStorageKey(storageKey: string): string {
  const safeKey = normalizeStorageKey(storageKey);
  const resolved = path.resolve(STORAGE_DIR, safeKey);
  const rootResolved = path.resolve(STORAGE_DIR);
  if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
    throw new Error("Khóa lưu trữ không hợp lệ (nguy cơ path traversal).");
  }
  return resolved;
}

async function uploadRemote(safeKey: string, buffer: Buffer, contentType: string): Promise<void> {
  const supa = getSupabaseClient();
  if (supa) {
    await ensureSupabaseBucket(supa.client, supa.bucket);
    const { error } = await supa.client.storage.from(supa.bucket).upload(safeKey, buffer, {
      contentType,
      upsert: true,
    });
    if (error) {
      throw new Error(`Lỗi tải tệp lên Supabase Storage: ${error.message}`);
    }
    return;
  }

  if (isBlobStorageEnabled()) {
    await blobPut(safeKey, buffer, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType,
    });
  }
}

export async function putStorageBuffer(
  storageKey: string,
  buffer: Buffer,
  contentType?: string
): Promise<{ storageKey: string; localPath: string; publicUrl: string }> {
  const safeKey = normalizeStorageKey(storageKey);
  const localPath = toLocalPathFromStorageKey(safeKey);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, buffer);

  if (isRemoteStorageEnabled()) {
    await uploadRemote(safeKey, buffer, contentType || guessContentType(safeKey));
  }

  return {
    storageKey: safeKey,
    localPath,
    publicUrl: `/storage/${safeKey}`,
  };
}

export async function persistLocalFileToStorage(
  absPath: string,
  contentType?: string
): Promise<string> {
  const safeKey = toStorageKeyFromPath(absPath);
  if (!isRemoteStorageEnabled()) {
    return safeKey;
  }
  const buffer = fs.readFileSync(absPath);
  await uploadRemote(safeKey, buffer, contentType || guessContentType(safeKey));
  return safeKey;
}

async function readableStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export async function readStorageObject(storageKey: string): Promise<StorageObjectResult | null> {
  const safeKey = normalizeStorageKey(storageKey);
  if (!safeKey) return null;

  const localPath = toLocalPathFromStorageKey(safeKey);
  if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    const buffer = fs.readFileSync(localPath);
    return {
      buffer,
      contentType: guessContentType(safeKey),
      size: buffer.length,
      source: "local",
    };
  }

  const supa = getSupabaseClient();
  if (supa) {
    const { data, error } = await supa.client.storage.from(supa.bucket).download(safeKey);
    if (error) {
      if (/not found|404|does not exist/i.test(error.message)) {
        return null;
      }
      throw new Error(`Lỗi đọc tệp từ Supabase Storage: ${error.message}`);
    }
    if (!data) return null;
    const buffer = Buffer.from(await data.arrayBuffer());
    const contentType = data.type || guessContentType(safeKey);
    try {
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, buffer);
    } catch {
      // Cache write failure in /tmp is non-fatal
    }
    return {
      buffer,
      contentType,
      size: buffer.length,
      source: "supabase-storage",
    };
  }

  if (!isBlobStorageEnabled()) {
    return null;
  }

  try {
    const result = await blobGet(safeKey, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    const buffer = await readableStreamToBuffer(result.stream);
    const contentType = result.blob.contentType || guessContentType(safeKey);
    try {
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, buffer);
    } catch {
      // Cache write failure in /tmp is non-fatal
    }
    return {
      buffer,
      contentType,
      size: buffer.length,
      source: "vercel-blob",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("not found") || msg.includes("404")) {
      return null;
    }
    throw err;
  }
}

export async function ensureLocalFile(
  storageKeyOrAbsPath: string
): Promise<string | null> {
  if (!storageKeyOrAbsPath) return null;
  if (path.isAbsolute(storageKeyOrAbsPath) && fs.existsSync(storageKeyOrAbsPath)) {
    return storageKeyOrAbsPath;
  }

  let safeKey: string;
  if (path.isAbsolute(storageKeyOrAbsPath)) {
    try {
      safeKey = toStorageKeyFromPath(storageKeyOrAbsPath);
    } catch {
      return null;
    }
  } else {
    safeKey = normalizeStorageKey(storageKeyOrAbsPath);
  }

  const obj = await readStorageObject(safeKey);
  if (!obj) return null;
  return toLocalPathFromStorageKey(safeKey);
}

export async function deleteStorageObject(storageKeyOrAbsPath: string): Promise<void> {
  if (!storageKeyOrAbsPath) return;
  let safeKey: string | null = null;
  let localPath: string | null = null;

  if (path.isAbsolute(storageKeyOrAbsPath)) {
    localPath = storageKeyOrAbsPath;
    try {
      safeKey = toStorageKeyFromPath(storageKeyOrAbsPath);
    } catch {
      safeKey = null;
    }
  } else {
    safeKey = normalizeStorageKey(storageKeyOrAbsPath);
    localPath = toLocalPathFromStorageKey(safeKey);
  }

  if (localPath && fs.existsSync(localPath)) {
    try {
      fs.unlinkSync(localPath);
    } catch {
      // Ignore unlink errors
    }
  }

  if (!safeKey) return;

  const supa = getSupabaseClient();
  if (supa) {
    try {
      await supa.client.storage.from(supa.bucket).remove([safeKey]);
    } catch {
      // Ignore missing object errors
    }
    return;
  }

  if (isBlobStorageEnabled()) {
    try {
      await del(safeKey);
    } catch {
      // Ignore missing blob delete errors
    }
  }
}
