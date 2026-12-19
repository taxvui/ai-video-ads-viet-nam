import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { FileFilterCallback } from "multer";
import { z } from "zod";
import { hashPassword, verifyPassword } from "../crypto";

// ============================================================================
// 1. Storage allowlist / denylist & safe path resolution
// ============================================================================

export const PUBLIC_STORAGE_ALLOWLIST = [
  "seeds",
  "uploads",
  "logos/originals",
  "logos/overlay_ready",
  "generated/voices",
  "generated/scenes",
  "generated/exports",
] as const;

export const DENIED_STORAGE_PREFIXES = [
  "db",
  ".secrets",
  "backups",
  "temp",
  "logos/verification",
  "generated/composited_no_logo",
] as const;

export const DENIED_STORAGE_EXTENSIONS = [
  ".sqlite",
  ".sqlite3",
  ".sqlite-wal",
  ".sqlite-shm",
  ".sqlite-journal",
  ".db",
  ".db-wal",
  ".db-shm",
  ".db-journal",
  ".key",
  ".env",
  ".pem",
] as const;

function decodePathSafely(input: string): string | null {
  let current = input;
  for (let i = 0; i < 3; i++) {
    if (current.includes("\0")) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }
  if (current.includes("\0") || /%00/i.test(current)) return null;
  return current;
}

function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const normCandidate =
    process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  const normRoot = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
  const rel = path.relative(normRoot, normCandidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function resolveRealPathForExistingAncestor(targetPath: string): string | null {
  let current = targetPath;
  const tailSegments: string[] = [];

  while (true) {
    if (fs.existsSync(current)) {
      try {
        const realBase = fs.realpathSync(current);
        return tailSegments.length > 0
          ? path.resolve(realBase, ...tailSegments.reverse())
          : realBase;
      } catch {
        return null;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return targetPath;
    }
    tailSegments.push(path.basename(current));
    current = parent;
  }
}

/**
 * Resolves a requested relative path strictly inside `allowedRootDir`.
 * Rejects path traversal (`..`), null bytes, URL-encoded traversal, absolute/UNC paths,
 * and symlinks escaping `allowedRootDir`. Returns `null` if unsafe.
 */
export function resolveSafeStoragePath(
  allowedRootDir: string,
  requestedRelPath: string,
): string | null {
  if (
    typeof allowedRootDir !== "string" ||
    !allowedRootDir.trim() ||
    typeof requestedRelPath !== "string"
  ) {
    return null;
  }

  const decoded = decodePathSafely(requestedRelPath);
  if (decoded === null) return null;

  const trimmed = decoded.trim();
  if (!trimmed) return null;

  // Reject absolute POSIX paths, UNC paths, and Windows drive-letter paths.
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[A-Za-z]:/.test(trimmed)
  ) {
    return null;
  }

  const normalizedPosix = trimmed.replace(/\\/g, "/");
  const segments = normalizedPosix.split("/");
  if (segments.some((seg) => seg === ".." || seg.includes("\0"))) {
    return null;
  }

  const rootResolved = path.resolve(allowedRootDir);
  const candidate = path.resolve(rootResolved, normalizedPosix);

  if (!isPathInsideRoot(candidate, rootResolved)) {
    return null;
  }

  let rootReal = rootResolved;
  if (fs.existsSync(rootResolved)) {
    try {
      rootReal = fs.realpathSync(rootResolved);
    } catch {
      return null;
    }
  }

  const candidateReal = resolveRealPathForExistingAncestor(candidate);
  if (!candidateReal) return null;

  if (!isPathInsideRoot(candidateReal, rootReal)) {
    return null;
  }

  return candidateReal;
}

/**
 * Checks whether a relative path under `storage/` is allowed to be served publicly.
 * Strictly enforces `PUBLIC_STORAGE_ALLOWLIST` and denies sensitive folders, dotfiles, and extensions.
 */
export function isPublicStoragePathAllowed(requestedRelPath: string): boolean {
  const decoded = decodePathSafely(requestedRelPath);
  if (decoded === null) return false;

  const cleaned = decoded.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned) return false;

  const rawSegments = cleaned.split("/");
  if (rawSegments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    return false;
  }

  // Block hidden dotfiles/directories anywhere in path (e.g., `.secrets`, `.env`).
  if (rawSegments.some((seg) => seg.startsWith("."))) {
    return false;
  }

  const lowerPosix = cleaned.toLowerCase();
  const baseName = rawSegments[rawSegments.length - 1].toLowerCase();

  // Explicit sensitive file/extension checks (including `.sqlite-wal`, `.env.local`, etc.).
  if (
    DENIED_STORAGE_EXTENSIONS.some((ext) => baseName.endsWith(ext)) ||
    /\.sqlite\b/i.test(baseName) ||
    /(?:^|\.)env(?:\.|$)/i.test(baseName) ||
    baseName === "master.key"
  ) {
    return false;
  }

  // Explicit denied directory prefix check.
  if (
    DENIED_STORAGE_PREFIXES.some(
      (prefix) => lowerPosix === prefix || lowerPosix.startsWith(`${prefix}/`),
    )
  ) {
    return false;
  }

  // Must match one of the explicitly allowed public media subdirectories.
  return PUBLIC_STORAGE_ALLOWLIST.some((prefix) => lowerPosix.startsWith(`${prefix}/`));
}

// ============================================================================
// 2. Security headers & CORS middleware
// ============================================================================

function parseAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS ?? "";
  const origins = new Set<string>();
  for (const item of raw.split(",")) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (!trimmed || trimmed === "*") continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        origins.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return origins;
}

function getRequestHost(req: Request): string {
  const host = req.headers.host;
  return typeof host === "string" ? host.trim().toLowerCase() : "";
}

function isOriginAllowedForRequest(req: Request, originHeader: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const reqHost = getRequestHost(req);
  if (reqHost && parsed.host.toLowerCase() === reqHost) {
    return true;
  }

  const allowedOrigins = parseAllowedOrigins();
  return allowedOrigins.has(parsed.origin.toLowerCase());
}

function isProductionEnv(): boolean {
  return process.env.NODE_ENV === "production";
}

export const securityHeadersMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  res.removeHeader("X-Powered-By");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  const isProd = isProductionEnv();
  const scriptSrc = isProd
    ? "'self'"
    : "'self' 'unsafe-inline' 'unsafe-eval'";
  const connectSrc = isProd ? "'self'" : "'self' ws: wss:";

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    `connect-src ${connectSrc}`,
  ].join("; ");

  res.setHeader("Content-Security-Policy", csp);

  if (isProd && req.secure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  next();
};

export const corsMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !origin.trim()) {
    next();
    return;
  }

  const normalizedOrigin = origin.trim();
  const reqHost = getRequestHost(req);
  let isSameOrigin = false;
  let parsedOrigin: URL | null = null;
  try {
    parsedOrigin = new URL(normalizedOrigin);
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
      isSameOrigin = true;
    }
  } catch {
    parsedOrigin = null;
  }

  const explicitlyAllowed =
    parsedOrigin !== null &&
    (parsedOrigin.protocol === "http:" || parsedOrigin.protocol === "https:") &&
    parseAllowedOrigins().has(parsedOrigin.origin.toLowerCase());

  if (isSameOrigin) {
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  if (explicitlyAllowed && parsedOrigin) {
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Origin", parsedOrigin.origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-CSRF-Token",
    );
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  // Never emit wildcard ACAO with credentials; reject disallowed preflight.
  if (req.method === "OPTIONS") {
    res.status(403).json({
      error: "Nguồn truy cập (Origin) không được phép theo chính sách CORS.",
    });
    return;
  }

  next();
};

// ============================================================================
// 3. Sliding-window rate limiter
// ============================================================================

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix?: string;
  messageVi?: string;
}

const DEFAULT_RATE_LIMIT_MESSAGE =
  "Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau.";

function getClientIp(req: Request): string {
  const addr = req.ip || req.socket.remoteAddress || "unknown";
  return addr.trim();
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const windowMs = Math.max(1000, options.windowMs);
  const max = Math.max(1, options.max);
  const keyPrefix = options.keyPrefix ?? "rl";
  const messageVi = options.messageVi ?? DEFAULT_RATE_LIMIT_MESSAGE;

  const hits = new Map<string, number[]>();
  const cleanupIntervalMs = Math.min(Math.max(windowMs, 30_000), 5 * 60_000);

  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, recent);
      }
    }
  }, cleanupIntervalMs);
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const key = `${keyPrefix}:${getClientIp(req)}`;

    const existing = hits.get(key);
    const recent = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (recent.length >= max) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      hits.set(key, recent);
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        error: messageVi,
        retryAfterSeconds,
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

// ============================================================================
// 4. Single-admin authentication & session management
// ============================================================================

const SESSION_COOKIE_NAME = "ava_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const MAX_SESSIONS = 100;
const SESSION_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILED_ATTEMPTS = 10;

const PUBLIC_API_EXACT_PATHS = new Set([
  "/api/health",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/status",
]);

interface AdminSession {
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
  userAgent: string;
}

const sessions = new Map<string, AdminSession>();
const revokedSessionHashes = new Map<string, number>();
const loginFailures = new Map<string, number[]>();

let adminPasswordHash: string | null = null;
let initializedEnvPassword: string | null = null;
const processSessionFallbackKey = crypto.randomBytes(32).toString("hex");

function getSessionSigningKey(): Buffer {
  const envPw = process.env.ADMIN_PASSWORD ?? "";
  const envEnc = process.env.APP_ENCRYPTION_KEY ?? "";
  const material = envPw || envEnc ? `adv-session:v1:${envPw}:${envEnc}` : processSessionFallbackKey;
  return crypto.createHash("sha256").update(material, "utf8").digest();
}

function createSignedSessionToken(now: number, expiresAt: number): string {
  const payloadObj = {
    iat: now,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString("base64url"),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", getSessionSigningKey())
    .update(payloadB64, "utf8")
    .digest("base64url");
  return `sv1.${payloadB64}.${sigB64}`;
}

function verifySignedSessionToken(token: string): AdminSession | null {
  if (!token.startsWith("sv1.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSigningKey())
    .update(payloadB64, "utf8")
    .digest("base64url");
  const sigBuf = Buffer.from(sigB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  let parsed: { iat?: number; exp?: number } | null = null;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      iat?: number;
      exp?: number;
    };
  } catch {
    return null;
  }

  const now = Date.now();
  const iat = Number(parsed?.iat);
  const exp = Number(parsed?.exp);
  if (!Number.isFinite(iat) || !Number.isFinite(exp) || exp <= now) {
    return null;
  }

  const tokenHash = sha256Hex(token);
  const revokedAt = revokedSessionHashes.get(tokenHash);
  if (revokedAt && revokedAt > now) {
    return null;
  }

  return {
    createdAt: iat,
    expiresAt: exp,
    lastSeenAt: now,
    userAgent: "",
  };
}

const sessionCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [tokenHash, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(tokenHash);
    }
  }
  for (const [tokenHash, expiresAt] of revokedSessionHashes.entries()) {
    if (expiresAt <= now) {
      revokedSessionHashes.delete(tokenHash);
    }
  }
  const failCutoff = now - LOGIN_ATTEMPT_WINDOW_MS;
  for (const [ip, timestamps] of loginFailures.entries()) {
    const recent = timestamps.filter((ts) => ts > failCutoff);
    if (recent.length === 0) {
      loginFailures.delete(ip);
    } else {
      loginFailures.set(ip, recent);
    }
  }
}, SESSION_CLEANUP_INTERVAL_MS);
sessionCleanupTimer.unref();

const loginSchema = z.object({
  password: z.string().min(1, "Vui lòng nhập mật khẩu quản trị.").max(1024),
});

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function normalizeIpLiteral(ip: string): string {
  let clean = ip.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  return clean;
}

function isLoopbackIp(rawIp: string): boolean {
  const ip = normalizeIpLiteral(rawIp);
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

/**
 * Returns true if the request originated directly from the local loopback interface.
 * Behind a reverse proxy, non-loopback `X-Forwarded-For` entries are rejected as non-loopback.
 */
export function isLoopbackRequest(req: Request): boolean {
  const socketIp = req.socket?.remoteAddress;
  if (!socketIp || !isLoopbackIp(socketIp)) {
    return false;
  }

  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim().length > 0) {
    const hops = xff.split(",").map((part) => part.trim()).filter(Boolean);
    if (hops.length > 0 && !hops.every(isLoopbackIp)) {
      return false;
    }
  } else if (Array.isArray(xff) && xff.length > 0) {
    const hops = xff
      .flatMap((entry) => entry.split(","))
      .map((part) => part.trim())
      .filter(Boolean);
    if (hops.length > 0 && !hops.every(isLoopbackIp)) {
      return false;
    }
  }

  return true;
}

/**
 * Initializes or refreshes the single-admin authentication configuration from `process.env`.
 */
export function initAdminAuth(): void {
  const envPassword = process.env.ADMIN_PASSWORD ?? "";
  if (!envPassword) {
    adminPasswordHash = null;
    initializedEnvPassword = "";
    return;
  }

  if (initializedEnvPassword === envPassword && adminPasswordHash) {
    return;
  }

  adminPasswordHash = envPassword.startsWith("scrypt:v1:")
    ? envPassword
    : hashPassword(envPassword);
  initializedEnvPassword = envPassword;
  sessions.clear();
}

export function isAuthRequired(): boolean {
  const envPassword = process.env.ADMIN_PASSWORD ?? "";
  return envPassword.length > 0;
}

function getAuthMode(): "password" | "local-loopback-only" | "production-locked" {
  if (isAuthRequired()) return "password";
  if (isProductionEnv()) return "production-locked";
  return "local-loopback-only";
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function getSessionTokenFromCookie(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  return typeof token === "string" && token.length >= 32 ? token : null;
}

function getValidSession(token: string | null): AdminSession | null {
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const revokedUntil = revokedSessionHashes.get(tokenHash);
  const now = Date.now();
  if (revokedUntil && revokedUntil > now) {
    return null;
  }

  const session = sessions.get(tokenHash);
  if (session) {
    if (session.expiresAt <= now) {
      sessions.delete(tokenHash);
      return null;
    }
    session.lastSeenAt = now;
    return session;
  }

  // Hỗ trợ phiên không trạng thái HMAC-SHA256 để không bị đăng xuất ngẫu nhiên giữa các lambda Vercel
  return verifySignedSessionToken(token);
}

function hasValidAdminApiToken(req: Request): boolean {
  const expectedToken = process.env.ADMIN_API_TOKEN ?? "";
  if (!expectedToken) return false;
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== "string") return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const providedToken = match[1].trim();
  return constantTimeEquals(providedToken, expectedToken);
}

function pruneAndCapSessions(): void {
  const now = Date.now();
  for (const [key, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(key);
    }
  }
  while (sessions.size >= MAX_SESSIONS) {
    let oldestKey: string | null = null;
    let oldestSeen = Infinity;
    for (const [key, session] of sessions.entries()) {
      if (session.lastSeenAt < oldestSeen) {
        oldestSeen = session.lastSeenAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
}

function buildSessionCookieHeader(req: Request, token: string, maxAgeSec: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSec}`,
  ];
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (isProductionEnv() && (req.secure || forwardedProto === "https")) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function verifyCsrfForCookieAuth(req: Request): boolean {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    return true;
  }

  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim().length > 0) {
    if (origin.trim().toLowerCase() === "null") return false;
    return isOriginAllowedForRequest(req, origin.trim());
  }

  const referer = req.headers.referer;
  if (typeof referer === "string" && referer.trim().length > 0) {
    try {
      const refUrl = new URL(referer.trim());
      return isOriginAllowedForRequest(req, refUrl.origin);
    } catch {
      return false;
    }
  }

  const secFetchSite = req.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.toLowerCase() === "cross-site") {
    return false;
  }

  // Same-origin / non-browser requests that omit Origin & Referer pass.
  return true;
}

function getNormalizedPathname(req: Request): string {
  const rawUrl = req.originalUrl || req.url || "";
  const queryIdx = rawUrl.indexOf("?");
  const pathname = queryIdx === -1 ? rawUrl : rawUrl.slice(0, queryIdx);
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const cutoff = now - LOGIN_ATTEMPT_WINDOW_MS;
  const recent = (loginFailures.get(ip) ?? []).filter((ts) => ts > cutoff);
  recent.push(now);
  loginFailures.set(ip, recent);
}

function getLoginRetryAfterSeconds(ip: string): number {
  const now = Date.now();
  const cutoff = now - LOGIN_ATTEMPT_WINDOW_MS;
  const recent = (loginFailures.get(ip) ?? []).filter((ts) => ts > cutoff);
  loginFailures.set(ip, recent);
  if (recent.length < LOGIN_MAX_FAILED_ATTEMPTS) return 0;
  return Math.max(1, Math.ceil((recent[0] + LOGIN_ATTEMPT_WINDOW_MS - now) / 1000));
}

export const loginHandler: RequestHandler = (req: Request, res: Response) => {
  initAdminAuth();

  if (!isAuthRequired()) {
    if (isProductionEnv() && !isLoopbackRequest(req)) {
      res.status(403).json({
        error:
          "Chưa cấu hình ADMIN_PASSWORD. Hệ thống từ chối đăng nhập từ xa ở chế độ production.",
      });
      return;
    }
    res.json({
      authenticated: true,
      authRequired: false,
      authMode: getAuthMode(),
      message: "Đang chạy ở chế độ máy cục bộ (local-loopback-only), không cần mật khẩu.",
    });
    return;
  }

  const clientIp = getClientIp(req);
  const retryAfter = getLoginRetryAfterSeconds(clientIp);
  if (retryAfter > 0) {
    res.setHeader("Retry-After", String(retryAfter));
    res.status(429).json({
      error: "Bạn đã nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau.",
      retryAfterSeconds: retryAfter,
    });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? "Dữ liệu đăng nhập không hợp lệ.",
    });
    return;
  }

  if (!adminPasswordHash || !verifyPassword(parsed.data.password, adminPasswordHash)) {
    recordLoginFailure(clientIp);
    res.status(401).json({
      error: "Mật khẩu quản trị không đúng.",
    });
    return;
  }

  loginFailures.delete(clientIp);
  pruneAndCapSessions();

  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const token = createSignedSessionToken(now, expiresAt);
  sessions.set(sha256Hex(token), {
    createdAt: now,
    expiresAt,
    lastSeenAt: now,
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 200),
  });

  res.setHeader(
    "Set-Cookie",
    buildSessionCookieHeader(req, token, Math.floor(SESSION_TTL_MS / 1000)),
  );
  res.json({
    authenticated: true,
    authRequired: true,
    authMode: "password",
  });
};

export const logoutHandler: RequestHandler = (req: Request, res: Response) => {
  const token = getSessionTokenFromCookie(req);
  if (token) {
    const hash = sha256Hex(token);
    sessions.delete(hash);
    revokedSessionHashes.set(hash, Date.now() + SESSION_TTL_MS);
  }
  res.setHeader("Set-Cookie", buildSessionCookieHeader(req, "", 0));
  res.json({
    authenticated: false,
    authRequired: isAuthRequired(),
    authMode: getAuthMode(),
  });
};

export const authStatusHandler: RequestHandler = (req: Request, res: Response) => {
  initAdminAuth();

  const required = isAuthRequired();
  const hasToken = hasValidAdminApiToken(req);
  const session = getValidSession(getSessionTokenFromCookie(req));
  const loopback = isLoopbackRequest(req);

  if (required) {
    res.json({
      authenticated: Boolean(session || hasToken),
      authRequired: true,
      authMode: "password",
      via: hasToken ? "api-token" : session ? "session" : null,
      loopback,
    });
    return;
  }

  if (isProductionEnv() && !loopback && !hasToken) {
    res.json({
      authenticated: false,
      authRequired: true,
      authMode: "local-loopback-only",
      warning:
        "Chưa cấu hình ADMIN_PASSWORD. Truy cập từ xa ở chế độ production bị chặn.",
      loopback: false,
    });
    return;
  }

  res.json({
    authenticated: true,
    authRequired: false,
    authMode: "local-loopback-only",
    via: hasToken ? "api-token" : "loopback",
    loopback,
  });
};

export const requireAuthMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  initAdminAuth();

  const pathname = getNormalizedPathname(req);
  if (PUBLIC_API_EXACT_PATHS.has(pathname)) {
    next();
    return;
  }

  // Constant-time ADMIN_API_TOKEN bearer check works in every mode.
  if (hasValidAdminApiToken(req)) {
    next();
    return;
  }

  if (isAuthRequired()) {
    const session = getValidSession(getSessionTokenFromCookie(req));
    if (!session) {
      res.status(401).json({
        error: "Vui lòng đăng nhập quản trị để tiếp tục.",
        authRequired: true,
      });
      return;
    }

    if (!verifyCsrfForCookieAuth(req)) {
      res.status(403).json({
        error: "Yêu cầu bị từ chối do kiểm tra bảo vệ CSRF (Origin/Referer không khớp).",
      });
      return;
    }

    next();
    return;
  }

  // ADMIN_PASSWORD is NOT configured:
  // Fail closed for remote requests in production.
  if (isProductionEnv() && !isLoopbackRequest(req)) {
    res.status(403).json({
      error:
        "Chưa thiết lập ADMIN_PASSWORD. Vì lý do bảo mật, hệ thống production chỉ cho phép truy cập từ loopback (localhost) hoặc qua ADMIN_API_TOKEN.",
      authMode: "local-loopback-only",
    });
    return;
  }

  // Local workstation loopback mode.
  if (STATE_CHANGING_METHODS.has(req.method.toUpperCase()) && !verifyCsrfForCookieAuth(req)) {
    res.status(403).json({
      error: "Yêu cầu bị từ chối do kiểm tra bảo vệ CSRF (Origin/Referer không khớp).",
    });
    return;
  }

  next();
};

// ============================================================================
// 5. Image magic-byte validation, SVG sanitization & multer filter
// ============================================================================

export type DetectedImageFormat = "png" | "jpeg" | "webp" | "gif" | "svg";

function looksLikeSvgHeader(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (sample.length === 0 || sample.includes(0x00)) {
    return false;
  }

  let text = sample.toString("utf8");
  // Strip UTF-8 BOM and leading whitespace.
  text = text.replace(/^\uFEFF/, "").trimStart();

  // Strip leading XML declarations, comments, and DOCTYPE headers.
  let prev = "";
  while (text !== prev) {
    prev = text;
    if (text.startsWith("<?")) {
      const end = text.indexOf("?>");
      if (end === -1) return false;
      text = text.slice(end + 2).trimStart();
    } else if (text.startsWith("<!--")) {
      const end = text.indexOf("-->");
      if (end === -1) return false;
      text = text.slice(end + 3).trimStart();
    } else if (/^<!DOCTYPE\s+svg\b/i.test(text)) {
      const end = text.indexOf(">");
      if (end === -1) return false;
      text = text.slice(end + 1).trimStart();
    }
  }

  return /^<svg(?:\s|>|\/)/i.test(text);
}

/**
 * Validates image file contents by inspecting real magic bytes rather than filename or MIME header.
 */
export function validateImageMagicBytes(buffer: Buffer): DetectedImageFormat | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }

  // GIF: GIF87a or GIF89a
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") {
      return "gif";
    }
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  // SVG vector XML
  if (looksLikeSvgHeader(buffer)) {
    return "svg";
  }

  return null;
}

function decodeHtmlEntitiesForCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

function isDangerousUri(rawValue: string, allowExternal: boolean): boolean {
  const normalized = decodeHtmlEntitiesForCheck(rawValue)
    .replace(/[\u0000-\u0020]+/g, "")
    .toLowerCase();

  if (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:application/xhtml+xml") ||
    normalized.startsWith("data:image/svg+xml")
  ) {
    return true;
  }

  if (!allowExternal) {
    if (
      normalized.startsWith("http:") ||
      normalized.startsWith("https:") ||
      normalized.startsWith("//") ||
      normalized.startsWith("file:") ||
      normalized.startsWith("ftp:")
    ) {
      return true;
    }
  }

  return false;
}

function sanitizeStyleCss(css: string): string {
  // Strip @import rules and dangerous url()/expression() values while preserving colors and internal url(#id).
  let cleaned = css.replace(/@import\b[^;]*;?/gi, "");
  cleaned = cleaned.replace(/expression\s*\([^)]*\)/gi, "none");
  cleaned = cleaned.replace(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi, (full, _quote, target: string) => {
    const trimmed = target.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return full;
    }
    if (isDangerousUri(trimmed, false)) {
      return "none";
    }
    // Only keep safe raster data URIs or internal fragment references.
    if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(trimmed)) {
      return full;
    }
    return "none";
  });
  return cleaned;
}

/**
 * Sanitizes an uploaded SVG buffer against XSS, XXE, and external fetches
 * while preserving vector logo shapes, colors, gradients, and transparency intact.
 */
export function sanitizeSvgBuffer(buffer: Buffer): Buffer {
  let svg = buffer.toString("utf8");

  // 1. Strip dangerous XML processing instructions and DOCTYPE internal/external DTDs (XXE).
  svg = svg.replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, "");
  svg = svg.replace(/<!DOCTYPE\b[^[>]*\[[\s\S]*?\]\s*>/gi, "");
  svg = svg.replace(/<!DOCTYPE\b[^>]*\b(?:SYSTEM|PUBLIC)\b[^>]*>/gi, "");
  svg = svg.replace(/<!ENTITY[\s\S]*?>/gi, "");

  // 2. Strip executable or embedded active elements (paired & self-closing).
  const blockedTags = ["script", "foreignObject", "iframe", "object", "embed", "applet", "meta", "link"];
  for (const tag of blockedTags) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?\\s*>`, "gi");
    svg = svg.replace(pairedRe, "").replace(selfClosingRe, "");
  }

  // 3. Strip inline event handlers (`onload`, `onclick`, `onerror`, etc.).
  svg = svg.replace(
    /\s+on[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/g,
    "",
  );

  // 4. Strip dangerous or external URIs in href/xlink:href/src/action/formaction.
  svg = svg.replace(
    /\s+((?:xlink:)?href|src|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    (full, _attr, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      const value = dq ?? sq ?? bare ?? "";
      return isDangerousUri(value, false) ? "" : full;
    },
  );

  // 5. Sanitize inline `style="..."` attributes.
  svg = svg.replace(
    /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, dq: string | undefined, sq: string | undefined) => {
      const quote = dq !== undefined ? '"' : "'";
      const rawStyle = dq ?? sq ?? "";
      const sanitizedStyle = sanitizeStyleCss(rawStyle);
      if (isDangerousUri(sanitizedStyle, true)) {
        return `style=${quote}${quote}`;
      }
      return `style=${quote}${sanitizedStyle}${quote}`;
    },
  );

  // 6. Sanitize embedded `<style>...</style>` blocks.
  svg = svg.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
    (_full, open: string, cssBody: string, close: string) =>
      `${open}${sanitizeStyleCss(cssBody)}${close}`,
  );

  // 7. Catch any remaining inline `javascript:` or `data:text/html` literals inside attributes.
  svg = svg.replace(/javascript\s*:/gi, "").replace(/data\s*:\s*text\/html/gi, "");

  return Buffer.from(svg, "utf8");
}

export interface SafeImageFileFilterOptions {
  allowSvg?: boolean;
}

const RASTER_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

/**
 * Multer fileFilter helper that accepts only safe image extensions and MIME types.
 * Always pair with `validateImageMagicBytes(file.buffer)` after upload.
 */
export function createSafeImageFileFilter(options: SafeImageFileFilterOptions = {}) {
  const allowSvg = options.allowSvg ?? true;

  return (
    _req: Request,
    file: Express.Multer.File,
    callback: FileFilterCallback,
  ): void => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mime = (file.mimetype || "").toLowerCase().trim();

    const extAllowed =
      RASTER_EXTENSIONS.has(ext) || (allowSvg && ext === ".svg");
    const mimeAllowed =
      RASTER_MIME_TYPES.has(mime) || (allowSvg && mime === "image/svg+xml");

    if (!extAllowed || !mimeAllowed) {
      callback(
        new Error(
          allowSvg
            ? "Định dạng tệp không hợp lệ. Chỉ chấp nhận ảnh PNG, JPEG, WebP, GIF hoặc SVG."
            : "Định dạng tệp không hợp lệ. Chỉ chấp nhận ảnh PNG, JPEG, WebP hoặc GIF.",
        ),
      );
      return;
    }

    callback(null, true);
  };
}
