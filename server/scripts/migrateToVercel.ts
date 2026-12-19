import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { put as blobPut } from "@vercel/blob";
import { DIRS, ROOT_DIR } from "../paths";
import { guessContentType } from "../storageAdapter";

const APPLY = process.argv.includes("--apply");
const LOCAL_SQLITE_PATH = path.join(ROOT_DIR, "storage", "db", "ai_video_ads_vn.sqlite");
const LOCAL_STORAGE_ROOT = path.join(ROOT_DIR, "storage");

const ALLOWED_MEDIA_PREFIXES = [
  "logos/originals/",
  "logos/overlay_ready/",
  "uploads/",
  "seeds/",
  "generated/voices/",
  "generated/scenes/",
  "generated/exports/",
];

const TABLES_TO_COPY = [
  { name: "characters", cols: ["id", "category", "is_favorite", "is_custom", "created_at", "data_json"] },
  { name: "outfits", cols: ["id", "category", "collection_name", "is_favorite", "is_custom", "created_at", "data_json"] },
  { name: "products", cols: ["id", "name", "brand_name", "updated_at", "data_json"] },
  { name: "logos", cols: ["id", "sha256_hash", "created_at", "data_json"] },
  { name: "projects", cols: ["id", "status", "updated_at", "created_at", "data_json"] },
  { name: "exports", cols: ["id", "project_id", "created_at", "data_json"] },
  { name: "kv_settings", cols: ["key", "value"] },
  { name: "designed_voices_cache", cols: ["cache_key", "remote_voice_id", "created_at"] },
];

function collectAllowedMediaFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectAllowedMediaFiles(abs, out);
      continue;
    }
    const rel = path.relative(LOCAL_STORAGE_ROOT, abs).split(path.sep).join("/");
    if (ALLOWED_MEDIA_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
      out.push(rel);
    }
  }
  return out;
}

async function main(): Promise<void> {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim() || "";
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim() || "";
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim() || "";

  console.log(`=== DI TRÚ DỮ LIỆU LÊN VERCEL (${APPLY ? "CHẾ ĐỘ THỰC THI --apply" : "CHẠY THỬ DRY-RUN"}) ===`);

  if (!fs.existsSync(LOCAL_SQLITE_PATH)) {
    throw new Error(`Không tìm thấy cơ sở dữ liệu cục bộ: ${LOCAL_SQLITE_PATH}`);
  }

  const mediaFiles = collectAllowedMediaFiles(LOCAL_STORAGE_ROOT);
  console.log(`- Tệp media hợp lệ tìm thấy trong storage/: ${mediaFiles.length}`);
  console.log(`- SQLite cục bộ: ${LOCAL_SQLITE_PATH} (chỉ đọc, không sửa/xóa dữ liệu gốc)`);
  console.log(`- TURSO_DATABASE_URL: ${tursoUrl ? "đã cấu hình" : "chưa cấu hình"}`);
  console.log(`- BLOB_READ_WRITE_TOKEN: ${blobToken ? "đã cấu hình" : "chưa cấu hình"}`);

  if (!APPLY) {
    console.log("\nChưa ghi dữ liệu. Thêm cờ --apply khi đã đặt đủ biến môi trường Turso & Vercel Blob.");
    return;
  }

  if (!tursoUrl || !blobToken) {
    throw new Error("Cần thiết lập cả TURSO_DATABASE_URL và BLOB_READ_WRITE_TOKEN khi chạy với --apply.");
  }

  // 1. Khởi tạo schema đích trên Turso trước
  const { ensureDbReady } = await import("../db");
  await ensureDbReady();

  // 2. Đọc SQLite cục bộ (readOnly)
  const sqliteMod = await import("node:sqlite");
  const localDb = new sqliteMod.DatabaseSync(LOCAL_SQLITE_PATH, { readOnly: true });
  const turso = createClient({ url: tursoUrl, authToken: tursoToken || undefined });

  try {
    for (const table of TABLES_TO_COPY) {
      const rows = localDb.prepare(`SELECT ${table.cols.join(", ")} FROM ${table.name}`).all() as Array<Record<string, unknown>>;
      const placeholders = table.cols.map(() => "?").join(", ");
      const updateSet = table.cols.slice(1).map((c) => `${c} = excluded.${c}`).join(", ");
      const sql = `INSERT INTO ${table.name} (${table.cols.join(", ")}) VALUES (${placeholders}) ON CONFLICT(${table.cols[0]}) DO UPDATE SET ${updateSet}`;
      for (const row of rows) {
        const args = table.cols.map((c) => (row[c] ?? null) as string | number | null);
        await turso.execute({ sql, args });
      }
      console.log(`  [DB] Đã đồng bộ ${rows.length} dòng bảng "${table.name}".`);
    }
  } finally {
    localDb.close();
    turso.close();
  }

  // 3. Tải media hợp lệ lên Vercel Blob (private)
  let uploaded = 0;
  for (const rel of mediaFiles) {
    const abs = path.join(LOCAL_STORAGE_ROOT, rel);
    const buffer = fs.readFileSync(abs);
    await blobPut(rel, buffer, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: guessContentType(rel),
    });
    uploaded++;
  }
  console.log(`  [Blob] Đã tải lên ${uploaded} tệp media (private).`);
  console.log(`\nHoàn tất! Hãy đảm bảo APP_ENCRYPTION_KEY trên Vercel trùng với khóa đã mã hóa các khóa API cục bộ (thư mục ${DIRS.db} gốc vẫn giữ nguyên).`);
}

main().catch((err) => {
  console.error("Lỗi di trú:", err instanceof Error ? err.message : err);
  process.exit(1);
});
