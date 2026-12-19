import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STORAGE_DIR } from "./paths";

const ENCRYPTED_PREFIX = "enc:v1:";
const ENCRYPTION_ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const ENV_KEY_DERIVATION_SALT = "ai-video-ads-vn:aes256gcm:v1";

const PASSWORD_PREFIX = "scrypt:v1:";
const PASSWORD_SCRYPT_N = 16384;
const PASSWORD_SCRYPT_R = 8;
const PASSWORD_SCRYPT_P = 1;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_KEY_BYTES = 64;

const MASTER_KEY_DIR = path.join(STORAGE_DIR, ".secrets");
const MASTER_KEY_FILE = path.join(MASTER_KEY_DIR, "master.key");

let cachedKeySource: string | null = null;
let cachedKeyBuffer: Buffer | null = null;

function parseKeyFileBuffer(raw: Buffer): Buffer | null {
  if (raw.length === KEY_LENGTH_BYTES) {
    return raw;
  }
  const text = raw.toString("utf8").trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) {
    return Buffer.from(text, "hex");
  }
  return null;
}

function loadOrCreateMasterKeyFile(): Buffer {
  fs.mkdirSync(MASTER_KEY_DIR, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(MASTER_KEY_DIR, 0o700);
  } catch {
    // Windows NTFS ignores POSIX chmod
  }

  if (fs.existsSync(MASTER_KEY_FILE)) {
    const existing = parseKeyFileBuffer(fs.readFileSync(MASTER_KEY_FILE));
    if (!existing) {
      throw new Error(
        `Tệp khóa mã hóa không hợp lệ hoặc bị hỏng: ${path.basename(MASTER_KEY_FILE)}.`,
      );
    }
    return existing;
  }

  const generated = crypto.randomBytes(KEY_LENGTH_BYTES);
  try {
    fs.writeFileSync(MASTER_KEY_FILE, generated, { mode: 0o600, flag: "wx" });
    try {
      fs.chmodSync(MASTER_KEY_FILE, 0o600);
    } catch {
      // Windows NTFS ignores POSIX chmod
    }
    return generated;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EEXIST") {
      const existing = parseKeyFileBuffer(fs.readFileSync(MASTER_KEY_FILE));
      if (!existing) {
        throw new Error(
          `Tệp khóa mã hóa không hợp lệ hoặc bị hỏng: ${path.basename(MASTER_KEY_FILE)}.`,
        );
      }
      return existing;
    }
    throw err;
  }
}

function getEncryptionKey(): Buffer {
  const envKey = process.env.APP_ENCRYPTION_KEY;
  if (typeof envKey === "string" && envKey.length > 0) {
    const sourceId = `env:${crypto.createHash("sha256").update(envKey).digest("hex")}`;
    if (cachedKeySource === sourceId && cachedKeyBuffer) {
      return cachedKeyBuffer;
    }
    const derived = crypto.scryptSync(envKey, ENV_KEY_DERIVATION_SALT, KEY_LENGTH_BYTES, {
      N: PASSWORD_SCRYPT_N,
      r: PASSWORD_SCRYPT_R,
      p: PASSWORD_SCRYPT_P,
    });
    cachedKeySource = sourceId;
    cachedKeyBuffer = derived;
    return derived;
  }

  const fileSourceId = `file:${MASTER_KEY_FILE}`;
  if (cachedKeySource === fileSourceId && cachedKeyBuffer && fs.existsSync(MASTER_KEY_FILE)) {
    return cachedKeyBuffer;
  }
  const keyFromFile = loadOrCreateMasterKeyFile();
  cachedKeySource = fileSourceId;
  cachedKeyBuffer = keyFromFile;
  return keyFromFile;
}

/**
 * Returns true if the given value uses the AES-256-GCM envelope format (`enc:v1:...`).
 */
export function isEncryptedSecret(value: string): boolean {
  return typeof value === "string" && value.startsWith(ENCRYPTED_PREFIX);
}

/**
 * Encrypts a secret string at rest with AES-256-GCM.
 * Empty strings are returned as `""`. Already-encrypted values are returned unchanged.
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  if (isEncryptedSecret(plaintext)) return plaintext;

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });

  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTED_PREFIX}${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

/**
 * Decrypts a secret encoded with `encryptSecret`.
 * Legacy plaintext values (not starting with `enc:v1:`) are returned as-is for backward compatibility.
 * Throws a clear error if decryption fails (e.g., wrong key or tampered data).
 */
export function decryptSecret(value: string): string {
  if (!value) return "";
  if (!isEncryptedSecret(value)) return value;

  const parts = value.split(":");
  if (parts.length !== 5 || parts[0] !== "enc" || parts[1] !== "v1") {
    throw new Error("Định dạng dữ liệu bí mật đã mã hóa không hợp lệ.");
  }

  const [, , ivB64, tagB64, cipherB64] = parts;
  let iv: Buffer;
  let authTag: Buffer;
  let ciphertext: Buffer;
  try {
    iv = Buffer.from(ivB64, "base64");
    authTag = Buffer.from(tagB64, "base64");
    ciphertext = Buffer.from(cipherB64, "base64");
  } catch {
    throw new Error("Không thể giải mã khóa bí mật: dữ liệu base64 không hợp lệ.");
  }

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error("Không thể giải mã khóa bí mật: IV hoặc thẻ xác thực không hợp lệ.");
  }

  const key = getEncryptionKey();
  try {
    const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    throw new Error(
      "Không thể giải mã khóa bí mật (sai khóa APP_ENCRYPTION_KEY/master.key hoặc dữ liệu đã bị thay đổi).",
    );
  }
}

/**
 * Hashes a password using scrypt with a random 16-byte salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(PASSWORD_SALT_BYTES);
  const derived = crypto.scryptSync(password, salt, PASSWORD_KEY_BYTES, {
    N: PASSWORD_SCRYPT_N,
    r: PASSWORD_SCRYPT_R,
    p: PASSWORD_SCRYPT_P,
  });
  return `${PASSWORD_PREFIX}${PASSWORD_SCRYPT_N}:${PASSWORD_SCRYPT_R}:${PASSWORD_SCRYPT_P}:${salt.toString("base64")}:${derived.toString("base64")}`;
}

/**
 * Verifies a password against a stored `scrypt:v1:...` hash using constant-time comparison.
 */
export function verifyPassword(password: string, stored: string): boolean {
  if (!password || !stored || !stored.startsWith(PASSWORD_PREFIX)) {
    return false;
  }

  const parts = stored.split(":");
  if (parts.length !== 7 || parts[0] !== "scrypt" || parts[1] !== "v1") {
    return false;
  }

  const n = Number(parts[2]);
  const r = Number(parts[3]);
  const p = Number(parts[4]);
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    n > 131072 ||
    (n & (n - 1)) !== 0 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 8
  ) {
    return false;
  }

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[5], "base64");
    expected = Buffer.from(parts[6], "base64");
  } catch {
    return false;
  }

  if (salt.length < 8 || expected.length < 16) {
    return false;
  }

  try {
    const actual = crypto.scryptSync(password, salt, expected.length, { N: n, r, p });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Scrubs known API keys, bearer tokens, and JWT-like tokens from logs and error messages.
 */
export function redactSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) return "";
  return text
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, "[REDACTED_GOOGLE_API_KEY]")
    .replace(/vn_(?:sk|test)_[A-Za-z0-9_-]{8,}/g, "[REDACTED_VIENEU_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]");
}
