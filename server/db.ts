import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { DIRS, STORAGE_DIR, ensureStorageDirs } from "./paths";
import { decryptSecret, encryptSecret, isEncryptedSecret } from "./crypto";
import type {
  AICharacter,
  AIOutfit,
  BrandLogo,
  ExportedVideoRecord,
  ExportPlatformPresetId,
  ProductItem,
  TtsProviderId,
  VideoProject,
  VideoProviderId,
} from "../shared/types";
import { DEFAULT_VOICE_ID } from "../shared/catalogs";

ensureStorageDirs();

const DB_PATH = path.join(DIRS.db, "ai_video_ads_vn.sqlite");
const BACKUPS_DIR = path.join(STORAGE_DIR, "backups");
const dbExistedBeforeOpen = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_custom INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS outfits (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    collection_name TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_custom INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS logos (
    id TEXT PRIMARY KEY,
    sha256_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS designed_voices_cache (
    cache_key TEXT PRIMARY KEY,
    remote_voice_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`);

let transactionDepth = 0;

export function withTransaction<T>(fn: () => T): T {
  const isOuter = transactionDepth === 0;
  const savepointName = `sp_${transactionDepth}`;
  transactionDepth += 1;

  db.exec(isOuter ? "BEGIN" : `SAVEPOINT ${savepointName}`);
  try {
    const result = fn();
    db.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepointName}`);
    return result;
  } catch (err) {
    try {
      if (isOuter) {
        db.exec("ROLLBACK");
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        db.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
    } catch {
      // Preserve the original error if rollback itself fails
    }
    throw err;
  } finally {
    transactionDepth -= 1;
  }
}

function escapeSqlStringLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function sanitizeBackupLabel(label: string): string {
  return (
    label
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "") || "backup"
  );
}

export function backupDatabase(label = "backup"): string {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const safeLabel = sanitizeBackupLabel(label);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  let backupPath = path.join(BACKUPS_DIR, `${safeLabel}_${timestamp}.sqlite`);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(BACKUPS_DIR, `${safeLabel}_${timestamp}_${suffix}.sqlite`);
    suffix += 1;
  }

  db.exec(`VACUUM INTO '${escapeSqlStringLiteral(backupPath)}'`);
  return backupPath;
}

export function checkDatabaseIntegrity(): {
  ok: boolean;
  result: string;
  dbSizeBytes: number;
  journalMode: string;
} {
  const dbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  try {
    const integrityRows = db.prepare("PRAGMA integrity_check").all() as Array<
      Record<string, unknown>
    >;
    const result =
      integrityRows
        .map((row) => String(Object.values(row)[0] ?? ""))
        .filter(Boolean)
        .join("; ") || "unknown";
    const journalRow = db.prepare("PRAGMA journal_mode").get() as
      | { journal_mode?: string }
      | undefined;
    const journalMode = journalRow?.journal_mode ?? "unknown";
    return {
      ok: result.toLowerCase() === "ok",
      result,
      dbSizeBytes,
      journalMode,
    };
  } catch (err) {
    return {
      ok: false,
      result: err instanceof Error ? err.message : String(err),
      dbSizeBytes,
      journalMode: "unknown",
    };
  }
}

export function closeDatabase(): void {
  try {
    db.close();
  } catch {
    // Ignore errors when database is already closed
  }
}

interface SchemaMigration {
  version: number;
  name: string;
  up: () => void;
}

const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: "add_performance_indexes",
    up: () => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_projects_status_updated ON projects(status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_exports_project_created ON exports(project_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_logos_sha256 ON logos(sha256_hash);
        CREATE INDEX IF NOT EXISTS idx_products_updated ON products(updated_at DESC);
      `);
    },
  },
];

function runSchemaMigrations(): void {
  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations")
    .all() as { version: number }[];
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  const pending = SCHEMA_MIGRATIONS.filter(
    (migration) => !appliedVersions.has(migration.version)
  ).sort((a, b) => a.version - b.version);

  for (const migration of pending) {
    if (dbExistedBeforeOpen) {
      backupDatabase(`pre_migration_v${migration.version}`);
    }
    withTransaction(() => {
      migration.up();
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
      ).run(migration.version, migration.name, new Date().toISOString());
    });
  }
}

runSchemaMigrations();

export interface ServerAccountConfig {
  businessName: string;
  defaultBrandName: string;
  defaultHotline: string;
  defaultAddress: string;
  defaultWebsite: string;
  defaultVoiceId: string;
  defaultPlatformId: ExportPlatformPresetId;
  defaultVideoProvider: VideoProviderId;
  defaultTtsProvider: TtsProviderId;
  maxQueueConcurrency: number;
  autoRetryLimit: number;
  geminiApiKey: string;
  vieneuApiKey: string;
  klingApiKey: string;
}

const DEFAULT_CONFIG: ServerAccountConfig = {
  businessName: "Doanh nghiệp Việt Nam",
  defaultBrandName: "Thương Hiệu Việt",
  defaultHotline: "0901 234 567",
  defaultAddress: "128 Phố Huế, Quận Hai Bà Trưng, Hà Nội",
  defaultWebsite: "thuonghieuviet.vn",
  defaultVoiceId: DEFAULT_VOICE_ID,
  defaultPlatformId: "tiktok-9-16",
  defaultVideoProvider: "gemini-omni",
  defaultTtsProvider: "vieneu",
  maxQueueConcurrency: 2,
  autoRetryLimit: 2,
  geminiApiKey: "",
  vieneuApiKey: "",
  klingApiKey: "",
};

export interface SecretCipher {
  encrypt(v: string): string;
  decrypt(v: string): string;
  isEncrypted(v: string): boolean;
}

const SECRET_CONFIG_KEYS = ["geminiApiKey", "vieneuApiKey", "klingApiKey"] as const;
type SecretConfigKey = (typeof SECRET_CONFIG_KEYS)[number];

let secretCipher: SecretCipher | null = {
  encrypt: encryptSecret,
  decrypt: decryptSecret,
  isEncrypted: isEncryptedSecret,
};

export function configureSecretCipher(cipher: SecretCipher): void {
  secretCipher = cipher;
}

function decryptSecretIfNeeded(value: string | undefined, key: SecretConfigKey): string {
  if (!value) return "";
  if (!secretCipher || !secretCipher.isEncrypted(value)) {
    return value;
  }
  try {
    return secretCipher.decrypt(value);
  } catch (err) {
    console.error(`[db] Không thể giải mã khóa bí mật "${key}":`, err);
    return "";
  }
}

function encryptSecretIfNeeded(value: string | undefined): string {
  if (!value) return "";
  if (!secretCipher || secretCipher.isEncrypted(value)) {
    return value;
  }
  return secretCipher.encrypt(value);
}

export function migratePlaintextSecretsToEncrypted(): number {
  if (!secretCipher) return 0;

  const row = db
    .prepare("SELECT value FROM kv_settings WHERE key = ?")
    .get("server_account_config") as { value: string } | undefined;
  if (!row) return 0;

  const saved = JSON.parse(row.value) as Partial<ServerAccountConfig>;
  let migratedCount = 0;

  for (const key of SECRET_CONFIG_KEYS) {
    const currentValue = saved[key];
    if (
      typeof currentValue === "string" &&
      currentValue.trim().length > 0 &&
      !secretCipher.isEncrypted(currentValue)
    ) {
      saved[key] = secretCipher.encrypt(currentValue);
      migratedCount += 1;
    }
  }

  if (migratedCount > 0) {
    withTransaction(() => {
      db.prepare(
        "INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run("server_account_config", JSON.stringify(saved));
    });
  }

  return migratedCount;
}

export function getServerConfig(): ServerAccountConfig {
  const row = db
    .prepare("SELECT value FROM kv_settings WHERE key = ?")
    .get("server_account_config") as { value: string } | undefined;
  const saved = row ? (JSON.parse(row.value) as Partial<ServerAccountConfig>) : {};
  const validTts: TtsProviderId =
    saved.defaultTtsProvider === "gemini" || saved.defaultTtsProvider === "vieneu"
      ? saved.defaultTtsProvider
      : DEFAULT_CONFIG.defaultTtsProvider;

  const geminiApiKey = decryptSecretIfNeeded(saved.geminiApiKey, "geminiApiKey");
  const vieneuApiKey = decryptSecretIfNeeded(saved.vieneuApiKey, "vieneuApiKey");
  const klingApiKey = decryptSecretIfNeeded(saved.klingApiKey, "klingApiKey");

  return {
    ...DEFAULT_CONFIG,
    ...saved,
    defaultTtsProvider: validTts,
    geminiApiKey: geminiApiKey || process.env.GEMINI_API_KEY || "",
    vieneuApiKey: vieneuApiKey || process.env.VIENEU_API_KEY || "",
    klingApiKey: klingApiKey || process.env.KLING_API_KEY || "",
  };
}

export function saveServerConfig(patch: Partial<ServerAccountConfig>): ServerAccountConfig {
  const row = db
    .prepare("SELECT value FROM kv_settings WHERE key = ?")
    .get("server_account_config") as { value: string } | undefined;
  const existing = row ? (JSON.parse(row.value) as Partial<ServerAccountConfig>) : {};
  const merged: ServerAccountConfig = {
    ...DEFAULT_CONFIG,
    ...existing,
    ...patch,
  };
  for (const key of SECRET_CONFIG_KEYS) {
    merged[key] = encryptSecretIfNeeded(merged[key]);
  }
  db.prepare(
    "INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run("server_account_config", JSON.stringify(merged));
  return getServerConfig();
}

export function maskSecret(secret: string): string {
  const clean = (secret || "").trim();
  if (!clean) return "";
  if (clean.length <= 8) return "••••••••";
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

// Characters CRUD
export function listCharacters(): AICharacter[] {
  const rows = db
    .prepare("SELECT data_json FROM characters ORDER BY is_favorite DESC, is_custom DESC, created_at ASC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as AICharacter);
}

export function getCharacterById(id: string): AICharacter | null {
  const row = db.prepare("SELECT data_json FROM characters WHERE id = ?").get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as AICharacter) : null;
}

export function upsertCharacter(item: AICharacter): AICharacter {
  db.prepare(
    `INSERT INTO characters (id, category, is_favorite, is_custom, created_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       is_favorite = excluded.is_favorite,
       is_custom = excluded.is_custom,
       data_json = excluded.data_json`
  ).run(
    item.id,
    item.category,
    item.isFavorite ? 1 : 0,
    item.isCustom ? 1 : 0,
    item.createdAt,
    JSON.stringify(item)
  );
  return item;
}

export function deleteCharacter(id: string): void {
  db.prepare("DELETE FROM characters WHERE id = ?").run(id);
}

// Outfits CRUD
export function listOutfits(): AIOutfit[] {
  const rows = db
    .prepare("SELECT data_json FROM outfits ORDER BY is_favorite DESC, is_custom DESC, created_at ASC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as AIOutfit);
}

export function getOutfitById(id: string): AIOutfit | null {
  const row = db.prepare("SELECT data_json FROM outfits WHERE id = ?").get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as AIOutfit) : null;
}

export function upsertOutfit(item: AIOutfit): AIOutfit {
  db.prepare(
    `INSERT INTO outfits (id, category, collection_name, is_favorite, is_custom, created_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       collection_name = excluded.collection_name,
       is_favorite = excluded.is_favorite,
       is_custom = excluded.is_custom,
       data_json = excluded.data_json`
  ).run(
    item.id,
    item.category,
    item.collectionName,
    item.isFavorite ? 1 : 0,
    item.isCustom ? 1 : 0,
    item.createdAt,
    JSON.stringify(item)
  );
  return item;
}

export function deleteOutfit(id: string): void {
  db.prepare("DELETE FROM outfits WHERE id = ?").run(id);
}

// Products CRUD
export function listProducts(): ProductItem[] {
  const rows = db
    .prepare("SELECT data_json FROM products ORDER BY updated_at DESC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as ProductItem);
}

export function getProductById(id: string): ProductItem | null {
  const row = db.prepare("SELECT data_json FROM products WHERE id = ?").get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as ProductItem) : null;
}

export function upsertProduct(item: ProductItem): ProductItem {
  db.prepare(
    `INSERT INTO products (id, name, brand_name, updated_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       brand_name = excluded.brand_name,
       updated_at = excluded.updated_at,
       data_json = excluded.data_json`
  ).run(item.id, item.name, item.brandName, item.updatedAt, JSON.stringify(item));
  return item;
}

export function deleteProduct(id: string): void {
  db.prepare("DELETE FROM products WHERE id = ?").run(id);
}

// Logos CRUD
export function listLogos(): BrandLogo[] {
  const rows = db
    .prepare("SELECT data_json FROM logos ORDER BY created_at DESC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as BrandLogo);
}

export function getLogoById(id: string): BrandLogo | null {
  const row = db.prepare("SELECT data_json FROM logos WHERE id = ?").get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as BrandLogo) : null;
}

export function upsertLogo(item: BrandLogo): BrandLogo {
  db.prepare(
    `INSERT INTO logos (id, sha256_hash, created_at, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       sha256_hash = excluded.sha256_hash,
       data_json = excluded.data_json`
  ).run(item.id, item.sha256Hash, item.createdAt, JSON.stringify(item));
  return item;
}

export function deleteLogo(id: string): void {
  db.prepare("DELETE FROM logos WHERE id = ?").run(id);
}

// Projects CRUD
export function listProjects(): VideoProject[] {
  const rows = db
    .prepare("SELECT data_json FROM projects ORDER BY updated_at DESC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as VideoProject);
}

export function getProjectById(id: string): VideoProject | null {
  const row = db.prepare("SELECT data_json FROM projects WHERE id = ?").get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as VideoProject) : null;
}

export function upsertProject(item: VideoProject): VideoProject {
  item.updatedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO projects (id, status, updated_at, created_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       updated_at = excluded.updated_at,
       data_json = excluded.data_json`
  ).run(item.id, item.status, item.updatedAt, item.createdAt, JSON.stringify(item));
  return item;
}

export function deleteProject(id: string): void {
  withTransaction(() => {
    db.prepare("DELETE FROM exports WHERE project_id = ?").run(id);
    db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  });
}

// Exports CRUD
export function listExports(): ExportedVideoRecord[] {
  const rows = db
    .prepare("SELECT data_json FROM exports ORDER BY created_at DESC")
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as ExportedVideoRecord);
}

export function insertExportRecord(item: ExportedVideoRecord): ExportedVideoRecord {
  db.prepare(
    `INSERT INTO exports (id, project_id, created_at, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`
  ).run(item.id, item.projectId, item.createdAt, JSON.stringify(item));
  return item;
}

// Designed Voices Cache
export function getCachedDesignedVoice(cacheKey: string): string | null {
  const row = db
    .prepare("SELECT remote_voice_id FROM designed_voices_cache WHERE cache_key = ?")
    .get(cacheKey) as { remote_voice_id: string } | undefined;
  return row ? row.remote_voice_id : null;
}

export function setCachedDesignedVoice(cacheKey: string, remoteVoiceId: string): void {
  db.prepare(
    `INSERT INTO designed_voices_cache (cache_key, remote_voice_id, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET remote_voice_id = excluded.remote_voice_id`
  ).run(cacheKey, remoteVoiceId, new Date().toISOString());
}
