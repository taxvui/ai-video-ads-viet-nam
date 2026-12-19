import fs from "node:fs";
import path from "node:path";
import { Pool as PgPool } from "pg";
import { createClient, type Client as LibsqlClient, type InValue } from "@libsql/client";
import { DIRS, IS_VERCEL, STORAGE_DIR, ensureStorageDirs } from "./paths";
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

type SqlParam = string | number | bigint | Uint8Array | null;
type SqlRow = Record<string, unknown>;
export type DbDriverKind = "sqlite" | "turso" | "postgres";

interface SqliteSyncLike {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: SqlParam[]): SqlRow[];
    get(...params: SqlParam[]): SqlRow | undefined;
    run(...params: SqlParam[]): { changes: number | bigint };
  };
  close(): void;
}

export interface DbDriverInfo {
  driver: DbDriverKind;
  configured: boolean;
  persistent: boolean;
  detail: string;
}

const DB_PATH = path.join(DIRS.db, "ai_video_ads_vn.sqlite");
const BACKUPS_DIR = path.join(STORAGE_DIR, "backups");

let sqliteDb: SqliteSyncLike | null = null;
let tursoClient: LibsqlClient | null = null;
let pgPool: PgPool | null = null;
let activeDriver: DbDriverKind = resolveConfiguredDriver();
let initPromise: Promise<void> | null = null;
let dbExistedBeforeOpen = false;
let transactionDepth = 0;

function getPostgresConnectionString(): string {
  return (
    process.env.POSTGRES_URL?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim() ||
    process.env.POSTGRES_URL_NON_POOLING?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
}

function isPostgresConfigured(): boolean {
  return Boolean(getPostgresConnectionString());
}

function isTursoConfigured(): boolean {
  return Boolean(process.env.TURSO_DATABASE_URL?.trim());
}

function resolveConfiguredDriver(): DbDriverKind {
  if (isPostgresConfigured()) return "postgres";
  if (isTursoConfigured()) return "turso";
  return "sqlite";
}

/**
 * Chuẩn hóa chuỗi kết nối Postgres (Supabase Pooler) để tránh lỗi self-signed TLS trên node-postgres.
 */
export function buildPgPoolConfig(rawUrl: string): {
  connectionString: string;
  ssl?: { rejectUnauthorized: boolean };
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
} {
  let cleanUrl = rawUrl;
  let useSsl = false;
  try {
    const parsed = new URL(rawUrl);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
    if (
      sslMode === "require" ||
      sslMode === "verify-full" ||
      sslMode === "verify-ca" ||
      parsed.hostname.includes("supabase.") ||
      parsed.hostname.includes("neon.tech")
    ) {
      useSsl = true;
    }
    // Strip libpq-only parameters so node-postgres doesn't override our ssl option
    parsed.searchParams.delete("sslmode");
    parsed.searchParams.delete("supa");
    parsed.searchParams.delete("pgbouncer");
    cleanUrl = parsed.toString();
  } catch {
    useSsl = /sslmode=require|supabase\./i.test(rawUrl);
  }

  return {
    connectionString: cleanUrl,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    max: IS_VERCEL ? 3 : 8,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 12_000,
  };
}

/**
 * Chuyển placeholder `?` (kiểu SQLite) sang `$1, $2, ...` (kiểu PostgreSQL), bỏ qua dấu `?` trong chuỗi `'...'`.
 */
export function toPgSql(sql: string): string {
  let out = "";
  let index = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (ch === "?" && !inSingleQuote) {
      index += 1;
      out += `$${index}`;
      continue;
    }
    out += ch;
  }
  return out;
}

export function getDbDriverInfo(): DbDriverInfo {
  if (isPostgresConfigured()) {
    return {
      driver: "postgres",
      configured: true,
      persistent: true,
      detail: "PostgreSQL / Supabase (bền vững, tương thích Vercel Serverless).",
    };
  }
  if (isTursoConfigured()) {
    return {
      driver: "turso",
      configured: true,
      persistent: true,
      detail: "Turso / libSQL (bền vững, tương thích Vercel Serverless).",
    };
  }
  return {
    driver: "sqlite",
    configured: !IS_VERCEL,
    persistent: !IS_VERCEL,
    detail: IS_VERCEL
      ? "Chưa cấu hình POSTGRES_URL (Supabase) hoặc TURSO_DATABASE_URL — đang dùng SQLite tạm trên /tmp."
      : "SQLite cục bộ (WAL mode).",
  };
}

function getSchemaStatements(driver: DbDriverKind): string[] {
  const expiresColType = driver === "postgres" ? "BIGINT" : "INTEGER";
  return [
    `CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS outfits (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      collection_name TEXT NOT NULL,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand_name TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS logos (
      id TEXT PRIMARY KEY,
      sha256_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS exports (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS kv_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS designed_voices_cache (
      cache_key TEXT PRIMARY KEY,
      remote_voice_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS project_leases (
      project_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      expires_at ${expiresColType} NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  ];
}

async function execRaw(sql: string): Promise<void> {
  if (activeDriver === "postgres") {
    await pgPool!.query(sql);
    return;
  }
  if (activeDriver === "turso") {
    await tursoClient!.executeMultiple(sql);
    return;
  }
  sqliteDb!.exec(sql);
}

async function queryAll<T = SqlRow>(sql: string, params: SqlParam[] = []): Promise<T[]> {
  if (activeDriver === "postgres") {
    const result = await pgPool!.query(toPgSql(sql), params);
    return result.rows.map((row) => ({ ...row }) as T);
  }
  if (activeDriver === "turso") {
    const result = await tursoClient!.execute({
      sql,
      args: params as InValue[],
    });
    return result.rows.map((row) => ({ ...row }) as T);
  }
  return sqliteDb!.prepare(sql).all(...params) as T[];
}

async function queryGet<T = SqlRow>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
  if (activeDriver === "postgres") {
    const result = await pgPool!.query(toPgSql(sql), params);
    return result.rows[0] ? ({ ...result.rows[0] } as T) : undefined;
  }
  if (activeDriver === "turso") {
    const result = await tursoClient!.execute({
      sql,
      args: params as InValue[],
    });
    return result.rows[0] ? ({ ...result.rows[0] } as T) : undefined;
  }
  return sqliteDb!.prepare(sql).get(...params) as T | undefined;
}

async function executeRun(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
  if (activeDriver === "postgres") {
    const result = await pgPool!.query(toPgSql(sql), params);
    return { changes: Number(result.rowCount ?? 0) };
  }
  if (activeDriver === "turso") {
    const result = await tursoClient!.execute({
      sql,
      args: params as InValue[],
    });
    return { changes: Number(result.rowsAffected ?? 0) };
  }
  const info = sqliteDb!.prepare(sql).run(...params);
  return { changes: Number(info.changes ?? 0) };
}

interface SchemaMigration {
  version: number;
  name: string;
  up: () => Promise<void>;
}

const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: "add_performance_indexes",
    up: async () => {
      await execRaw(`
        CREATE INDEX IF NOT EXISTS idx_projects_status_updated ON projects(status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_exports_project_created ON exports(project_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_logos_sha256 ON logos(sha256_hash);
        CREATE INDEX IF NOT EXISTS idx_products_updated ON products(updated_at DESC);
      `);
    },
  },
  {
    version: 2,
    name: "add_project_leases_table",
    up: async () => {
      const expiresColType = activeDriver === "postgres" ? "BIGINT" : "INTEGER";
      await execRaw(`
        CREATE TABLE IF NOT EXISTS project_leases (
          project_id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          expires_at ${expiresColType} NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_leases_expires ON project_leases(expires_at);
      `);
    },
  },
];

async function runSchemaMigrations(): Promise<void> {
  const appliedRows = await queryAll<{ version: number | string }>(
    "SELECT version FROM schema_migrations"
  );
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));

  const pending = SCHEMA_MIGRATIONS.filter(
    (migration) => !appliedVersions.has(migration.version)
  ).sort((a, b) => a.version - b.version);

  for (const migration of pending) {
    if (activeDriver === "sqlite" && dbExistedBeforeOpen) {
      await backupDatabaseCore(`pre_migration_v${migration.version}`);
    }
    await withTransactionCore(async () => {
      await migration.up();
      await executeRun(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (version) DO NOTHING",
        [migration.version, migration.name, new Date().toISOString()]
      );
    });
  }
}

export async function ensureDbReady(): Promise<void> {
  if (initPromise) {
    return initPromise;
  }
  initPromise = (async () => {
    ensureStorageDirs();
    activeDriver = resolveConfiguredDriver();
    if (activeDriver === "postgres") {
      pgPool = new PgPool(buildPgPoolConfig(getPostgresConnectionString()));
      // Xác minh kết nối ngay khi khởi tạo để báo lỗi rõ ràng nếu sai URL/mật khẩu
      await pgPool.query("SELECT 1 AS ok");
    } else if (activeDriver === "turso") {
      tursoClient = createClient({
        url: process.env.TURSO_DATABASE_URL!.trim(),
        authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
      });
    } else {
      dbExistedBeforeOpen = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
      const sqliteSpec = "node:sqlite";
      const sqliteMod = (await import(/* @vite-ignore */ sqliteSpec)) as {
        DatabaseSync: new (filePath: string) => SqliteSyncLike;
      };
      const instance = new sqliteMod.DatabaseSync(DB_PATH);
      instance.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
      `);
      sqliteDb = instance;
    }

    for (const stmt of getSchemaStatements(activeDriver)) {
      await execRaw(stmt);
    }

    await runSchemaMigrations();
  })();

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    if (pgPool) {
      try {
        await pgPool.end();
      } catch {
        // ignore close errors
      }
      pgPool = null;
    }
    throw err;
  }
}

async function withTransactionCore<T>(fn: () => Promise<T>): Promise<T> {
  if (activeDriver === "turso" || activeDriver === "postgres") {
    // Cloud serverless drivers rely on idempotent UPSERT statements rather than interactive pool locks.
    return fn();
  }

  const isOuter = transactionDepth === 0;
  const savepointName = `sp_${transactionDepth}`;
  transactionDepth += 1;

  sqliteDb!.exec(isOuter ? "BEGIN" : `SAVEPOINT ${savepointName}`);
  try {
    const result = await fn();
    sqliteDb!.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepointName}`);
    return result;
  } catch (err) {
    try {
      if (isOuter) {
        sqliteDb!.exec("ROLLBACK");
      } else {
        sqliteDb!.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        sqliteDb!.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
    } catch {
      // Preserve the original error if rollback itself fails
    }
    throw err;
  } finally {
    transactionDepth -= 1;
  }
}

export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  await ensureDbReady();
  return withTransactionCore(fn);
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

async function backupDatabaseCore(label = "backup"): Promise<string> {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const safeLabel = sanitizeBackupLabel(label);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  if (activeDriver === "turso" || activeDriver === "postgres") {
    const snapshotPath = path.join(BACKUPS_DIR, `${safeLabel}_${timestamp}.json`);
    const snapshot = {
      driver: activeDriver,
      createdAt: new Date().toISOString(),
      characters: await listCharacters(),
      outfits: await listOutfits(),
      products: await listProducts(),
      logos: await listLogos(),
      projects: await listProjects(),
      exports: await listExports(),
    };
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), "utf8");
    return snapshotPath;
  }

  let backupPath = path.join(BACKUPS_DIR, `${safeLabel}_${timestamp}.sqlite`);
  let suffix = 1;
  while (fs.existsSync(backupPath)) {
    backupPath = path.join(BACKUPS_DIR, `${safeLabel}_${timestamp}_${suffix}.sqlite`);
    suffix += 1;
  }

  sqliteDb!.exec(`VACUUM INTO '${escapeSqlStringLiteral(backupPath)}'`);
  return backupPath;
}

export async function backupDatabase(label = "backup"): Promise<string> {
  await ensureDbReady();
  return backupDatabaseCore(label);
}

export async function checkDatabaseIntegrity(): Promise<{
  ok: boolean;
  result: string;
  dbSizeBytes: number;
  journalMode: string;
  driver: DbDriverKind;
}> {
  try {
    await ensureDbReady();
    if (activeDriver === "postgres") {
      await queryGet("SELECT 1 AS ok");
      return {
        ok: true,
        result: "ok",
        dbSizeBytes: 0,
        journalMode: "supabase-postgres",
        driver: "postgres",
      };
    }
    if (activeDriver === "turso") {
      await queryGet("SELECT 1 AS ok");
      return {
        ok: true,
        result: "ok",
        dbSizeBytes: 0,
        journalMode: "turso-libsql",
        driver: "turso",
      };
    }

    const dbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const integrityRows = await queryAll<Record<string, unknown>>("PRAGMA integrity_check");
    const result =
      integrityRows
        .map((row) => String(Object.values(row)[0] ?? ""))
        .filter(Boolean)
        .join("; ") || "unknown";
    const journalRow = await queryGet<{ journal_mode?: string }>("PRAGMA journal_mode");
    const journalMode = journalRow?.journal_mode ?? "unknown";
    return {
      ok: result.toLowerCase() === "ok",
      result,
      dbSizeBytes,
      journalMode,
      driver: "sqlite",
    };
  } catch (err) {
    return {
      ok: false,
      result: err instanceof Error ? err.message : String(err),
      dbSizeBytes: 0,
      journalMode: "unknown",
      driver: activeDriver,
    };
  }
}

export async function closeDatabase(): Promise<void> {
  try {
    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
    if (tursoClient) {
      tursoClient.close();
      tursoClient = null;
    }
    if (pgPool) {
      await pgPool.end();
      pgPool = null;
    }
  } catch {
    // Ignore errors when database is already closed
  } finally {
    initPromise = null;
  }
}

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

export async function migratePlaintextSecretsToEncrypted(): Promise<number> {
  await ensureDbReady();
  if (!secretCipher) return 0;

  const row = await queryGet<{ value: string }>(
    "SELECT value FROM kv_settings WHERE key = ?",
    ["server_account_config"]
  );
  if (!row) return 0;

  const saved = JSON.parse(String(row.value)) as Partial<ServerAccountConfig>;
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
    await executeRun(
      "INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ["server_account_config", JSON.stringify(saved)]
    );
  }

  return migratedCount;
}

export async function getServerConfig(): Promise<ServerAccountConfig> {
  await ensureDbReady();
  const row = await queryGet<{ value: string }>(
    "SELECT value FROM kv_settings WHERE key = ?",
    ["server_account_config"]
  );
  const saved = row ? (JSON.parse(String(row.value)) as Partial<ServerAccountConfig>) : {};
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

export async function saveServerConfig(
  patch: Partial<ServerAccountConfig>
): Promise<ServerAccountConfig> {
  await ensureDbReady();
  const row = await queryGet<{ value: string }>(
    "SELECT value FROM kv_settings WHERE key = ?",
    ["server_account_config"]
  );
  const existing = row ? (JSON.parse(String(row.value)) as Partial<ServerAccountConfig>) : {};
  const merged: ServerAccountConfig = {
    ...DEFAULT_CONFIG,
    ...existing,
    ...patch,
  };
  for (const key of SECRET_CONFIG_KEYS) {
    merged[key] = encryptSecretIfNeeded(merged[key]);
  }
  await executeRun(
    "INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ["server_account_config", JSON.stringify(merged)]
  );
  return getServerConfig();
}

export function maskSecret(secret: string): string {
  const clean = (secret || "").trim();
  if (!clean) return "";
  if (clean.length <= 8) return "••••••••";
  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`;
}

// Characters CRUD
export async function listCharacters(): Promise<AICharacter[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM characters ORDER BY is_favorite DESC, is_custom DESC, created_at ASC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as AICharacter);
}

export async function getCharacterById(id: string): Promise<AICharacter | null> {
  await ensureDbReady();
  const row = await queryGet<{ data_json: string }>(
    "SELECT data_json FROM characters WHERE id = ?",
    [id]
  );
  return row ? (JSON.parse(String(row.data_json)) as AICharacter) : null;
}

export async function upsertCharacter(item: AICharacter): Promise<AICharacter> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO characters (id, category, is_favorite, is_custom, created_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       is_favorite = excluded.is_favorite,
       is_custom = excluded.is_custom,
       data_json = excluded.data_json`,
    [
      item.id,
      item.category,
      item.isFavorite ? 1 : 0,
      item.isCustom ? 1 : 0,
      item.createdAt,
      JSON.stringify(item),
    ]
  );
  return item;
}

export async function deleteCharacter(id: string): Promise<void> {
  await ensureDbReady();
  await executeRun("DELETE FROM characters WHERE id = ?", [id]);
}

// Outfits CRUD
export async function listOutfits(): Promise<AIOutfit[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM outfits ORDER BY is_favorite DESC, is_custom DESC, created_at ASC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as AIOutfit);
}

export async function getOutfitById(id: string): Promise<AIOutfit | null> {
  await ensureDbReady();
  const row = await queryGet<{ data_json: string }>(
    "SELECT data_json FROM outfits WHERE id = ?",
    [id]
  );
  return row ? (JSON.parse(String(row.data_json)) as AIOutfit) : null;
}

export async function upsertOutfit(item: AIOutfit): Promise<AIOutfit> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO outfits (id, category, collection_name, is_favorite, is_custom, created_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       collection_name = excluded.collection_name,
       is_favorite = excluded.is_favorite,
       is_custom = excluded.is_custom,
       data_json = excluded.data_json`,
    [
      item.id,
      item.category,
      item.collectionName,
      item.isFavorite ? 1 : 0,
      item.isCustom ? 1 : 0,
      item.createdAt,
      JSON.stringify(item),
    ]
  );
  return item;
}

export async function deleteOutfit(id: string): Promise<void> {
  await ensureDbReady();
  await executeRun("DELETE FROM outfits WHERE id = ?", [id]);
}

// Products CRUD
export async function listProducts(): Promise<ProductItem[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM products ORDER BY updated_at DESC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as ProductItem);
}

export async function getProductById(id: string): Promise<ProductItem | null> {
  await ensureDbReady();
  const row = await queryGet<{ data_json: string }>(
    "SELECT data_json FROM products WHERE id = ?",
    [id]
  );
  return row ? (JSON.parse(String(row.data_json)) as ProductItem) : null;
}

export async function upsertProduct(item: ProductItem): Promise<ProductItem> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO products (id, name, brand_name, updated_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       brand_name = excluded.brand_name,
       updated_at = excluded.updated_at,
       data_json = excluded.data_json`,
    [item.id, item.name, item.brandName, item.updatedAt, JSON.stringify(item)]
  );
  return item;
}

export async function deleteProduct(id: string): Promise<void> {
  await ensureDbReady();
  await executeRun("DELETE FROM products WHERE id = ?", [id]);
}

// Logos CRUD
export async function listLogos(): Promise<BrandLogo[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM logos ORDER BY created_at DESC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as BrandLogo);
}

export async function getLogoById(id: string): Promise<BrandLogo | null> {
  await ensureDbReady();
  const row = await queryGet<{ data_json: string }>(
    "SELECT data_json FROM logos WHERE id = ?",
    [id]
  );
  return row ? (JSON.parse(String(row.data_json)) as BrandLogo) : null;
}

export async function upsertLogo(item: BrandLogo): Promise<BrandLogo> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO logos (id, sha256_hash, created_at, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       sha256_hash = excluded.sha256_hash,
       data_json = excluded.data_json`,
    [item.id, item.sha256Hash, item.createdAt, JSON.stringify(item)]
  );
  return item;
}

export async function deleteLogo(id: string): Promise<void> {
  await ensureDbReady();
  await executeRun("DELETE FROM logos WHERE id = ?", [id]);
}

// Projects CRUD
export async function listProjects(): Promise<VideoProject[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM projects ORDER BY updated_at DESC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as VideoProject);
}

export async function listQueuedProjects(): Promise<VideoProject[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM projects WHERE status = ? ORDER BY updated_at ASC",
    ["trong-hang-doi"]
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as VideoProject);
}

export async function getProjectById(id: string): Promise<VideoProject | null> {
  await ensureDbReady();
  const row = await queryGet<{ data_json: string }>(
    "SELECT data_json FROM projects WHERE id = ?",
    [id]
  );
  return row ? (JSON.parse(String(row.data_json)) as VideoProject) : null;
}

export async function upsertProject(item: VideoProject): Promise<VideoProject> {
  await ensureDbReady();
  item.updatedAt = new Date().toISOString();
  await executeRun(
    `INSERT INTO projects (id, status, updated_at, created_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       updated_at = excluded.updated_at,
       data_json = excluded.data_json`,
    [item.id, item.status, item.updatedAt, item.createdAt, JSON.stringify(item)]
  );
  return item;
}

export async function deleteProject(id: string): Promise<void> {
  await ensureDbReady();
  await withTransaction(async () => {
    await executeRun("DELETE FROM project_leases WHERE project_id = ?", [id]);
    await executeRun("DELETE FROM exports WHERE project_id = ?", [id]);
    await executeRun("DELETE FROM projects WHERE id = ?", [id]);
  });
}

// Project lease lock (prevents duplicate execution across serverless invocations)
export async function tryAcquireProjectLease(
  projectId: string,
  ownerId: string,
  ttlMs = 300_000
): Promise<boolean> {
  await ensureDbReady();
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const nowIso = new Date(now).toISOString();

  await executeRun(
    "DELETE FROM project_leases WHERE project_id = ? AND expires_at < ?",
    [projectId, now]
  );
  const res = await executeRun(
    `INSERT INTO project_leases (project_id, owner_id, expires_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id) DO NOTHING`,
    [projectId, ownerId, expiresAt, nowIso]
  );
  if (res.changes > 0) return true;

  const existing = await queryGet<{ owner_id: string }>(
    "SELECT owner_id FROM project_leases WHERE project_id = ?",
    [projectId]
  );
  if (existing && String(existing.owner_id) === ownerId) {
    await executeRun(
      "UPDATE project_leases SET expires_at = ?, updated_at = ? WHERE project_id = ? AND owner_id = ?",
      [expiresAt, nowIso, projectId, ownerId]
    );
    return true;
  }
  return false;
}

export async function releaseProjectLease(
  projectId: string,
  ownerId: string
): Promise<void> {
  await ensureDbReady();
  await executeRun(
    "DELETE FROM project_leases WHERE project_id = ? AND owner_id = ?",
    [projectId, ownerId]
  );
}

// Exports CRUD
export async function listExports(): Promise<ExportedVideoRecord[]> {
  await ensureDbReady();
  const rows = await queryAll<{ data_json: string }>(
    "SELECT data_json FROM exports ORDER BY created_at DESC"
  );
  return rows.map((r) => JSON.parse(String(r.data_json)) as ExportedVideoRecord);
}

export async function insertExportRecord(
  item: ExportedVideoRecord
): Promise<ExportedVideoRecord> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO exports (id, project_id, created_at, data_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json`,
    [item.id, item.projectId, item.createdAt, JSON.stringify(item)]
  );
  return item;
}

// Designed Voices Cache
export async function getCachedDesignedVoice(cacheKey: string): Promise<string | null> {
  await ensureDbReady();
  const row = await queryGet<{ remote_voice_id: string }>(
    "SELECT remote_voice_id FROM designed_voices_cache WHERE cache_key = ?",
    [cacheKey]
  );
  return row ? String(row.remote_voice_id) : null;
}

export async function setCachedDesignedVoice(
  cacheKey: string,
  remoteVoiceId: string
): Promise<void> {
  await ensureDbReady();
  await executeRun(
    `INSERT INTO designed_voices_cache (cache_key, remote_voice_id, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET remote_voice_id = excluded.remote_voice_id`,
    [cacheKey, remoteVoiceId, new Date().toISOString()]
  );
}
