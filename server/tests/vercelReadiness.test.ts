import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { ROOT_DIR } from "../paths";
import {
  deleteStorageObject,
  normalizeStorageKey,
  putStorageBuffer,
  readStorageObject,
  toLocalPathFromStorageKey,
} from "../storageAdapter";
import {
  buildPgPoolConfig,
  deleteProject,
  releaseProjectLease,
  toPgSql,
  tryAcquireProjectLease,
  upsertProject,
} from "../db";
import type { VideoProject } from "../../shared/types";

async function runVercelReadinessTests() {
  console.log("=== KIỂM THỬ SẴN SÀNG TRIỂN KHAI VERCEL (SUPABASE / TURSO / BLOB) ===");

  // 1. Xác minh cấu hình vercel.json & bundle api/index.mjs
  console.log("1. Kiểm tra vercel.json, dist/client/index.html & api/index.mjs...");
  const vercelJsonPath = path.join(ROOT_DIR, "vercel.json");
  assert.ok(fs.existsSync(vercelJsonPath), "Phải tồn tại vercel.json");
  const vercelCfg = JSON.parse(fs.readFileSync(vercelJsonPath, "utf8")) as {
    outputDirectory?: string;
    rewrites?: Array<{ source: string; destination: string }>;
    functions?: Record<string, { maxDuration?: number }>;
  };
  assert.equal(vercelCfg.outputDirectory, "dist/client", "outputDirectory phải là dist/client");
  const rewrites = vercelCfg.rewrites || [];
  assert.ok(rewrites.some((r) => r.source.includes("/api/") && r.destination === "/api/index"), "Phải rewrite /api/* -> /api/index");
  assert.ok(rewrites.some((r) => r.source.includes("/storage/") && r.destination === "/api/index"), "Phải rewrite /storage/* -> /api/index");
  assert.ok(rewrites.some((r) => r.destination === "/index.html"), "Phải có SPA fallback rewrite về /index.html");
  assert.ok((vercelCfg.functions?.["api/index.mjs"]?.maxDuration ?? 0) >= 60, "Phải cấu hình maxDuration cho api/index.mjs");

  const builtIndex = path.join(ROOT_DIR, "dist", "client", "index.html");
  assert.ok(fs.existsSync(builtIndex), "Phải tồn tại dist/client/index.html sau npm run build");
  const bundledApi = path.join(ROOT_DIR, "api", "index.mjs");
  assert.ok(fs.existsSync(bundledApi), "Phải tồn tại api/index.mjs sau npm run build");
  console.log("   -> vercel.json, dist/client/index.html & api/index.mjs: PASS");

  // 2. Kiểm tra bộ chuyển đổi SQL PostgreSQL/Supabase
  console.log("2. Kiểm tra toPgSql & buildPgPoolConfig (Supabase Pooler TLS)...");
  assert.equal(
    toPgSql("SELECT * FROM projects WHERE id = ? AND status = ? AND note = 'is it ok?'"),
    "SELECT * FROM projects WHERE id = $1 AND status = $2 AND note = 'is it ok?'"
  );
  assert.equal(
    toPgSql("INSERT INTO kv_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"),
    "INSERT INTO kv_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  );
  const poolCfg = buildPgPoolConfig(
    "postgres://demo_user:demo_pass@pooler.supabase.com:6543/postgres?sslmode=require&supa=base-pooler.x&pgbouncer=true"
  );
  assert.equal(poolCfg.ssl?.rejectUnauthorized, false, "Supabase Pooler phải bật SSL tương thích");
  assert.ok(!poolCfg.connectionString.includes("sslmode="), "Phải tách sslmode libpq khỏi URL node-postgres");
  assert.ok(!poolCfg.connectionString.includes("pgbouncer="), "Phải tách pgbouncer libpq khỏi URL node-postgres");
  assert.ok(!poolCfg.connectionString.includes("supa="), "Phải tách supa param khỏi URL node-postgres");
  console.log("   -> toPgSql & buildPgPoolConfig: PASS");

  // 3. Kiểm tra storageAdapter (chuẩn hóa khóa, chặn path traversal, put/read/delete)
  console.log("3. Kiểm tra storageAdapter (cục bộ & chống path traversal)...");
  assert.equal(normalizeStorageKey("/storage/uploads/products/a.png"), "uploads/products/a.png");
  assert.equal(normalizeStorageKey("uploads/../db/secret.sqlite"), "uploads/db/secret.sqlite");
  const testKey = "temp/vercel_adapter_smoke.txt";
  const payload = Buffer.from("vercel-storage-smoke-ok", "utf8");
  const saved = await putStorageBuffer(testKey, payload, "text/plain");
  assert.ok(fs.existsSync(saved.localPath), "Phải ghi được tệp cục bộ");
  const readBack = await readStorageObject(testKey);
  assert.ok(readBack, "Phải đọc lại được tệp đã lưu");
  assert.equal(readBack.buffer.toString("utf8"), "vercel-storage-smoke-ok");
  assert.equal(toLocalPathFromStorageKey(testKey), saved.localPath);
  await deleteStorageObject(testKey);
  assert.equal(await readStorageObject(testKey), null, "Sau khi xóa không còn tệp");
  console.log("   -> storageAdapter roundtrip & an toàn đường dẫn: PASS");

  // 4. Kiểm tra khóa lease dự án trong DB (chống chạy trùng giữa các serverless invocation)
  console.log("4. Kiểm tra khóa lease dự án (chống chạy trùng đa instance)...");
  const leaseProjectId = "prj-vercel-lease-test";
  try {
    await upsertProject({
      id: leaseProjectId,
      title: "Lease Test",
      creationMode: "nhanh",
      characterId: "",
      characterExpression: "tu-tin-rang-ro",
      performanceStyle: "gioi-thieu-tu-nhien",
      outfitId: "",
      productId: "",
      templateId: "tpl-do-uong-tra-trai-cay",
      scriptStyle: "ban-hang-truc-tiep",
      userBrief: "",
      script: {
        style: "ban-hang-truc-tiep",
        hook: "",
        intro: "",
        benefits: "",
        differentiator: "",
        cta: "",
        fullNarration: "",
        normalizedTtsText: "",
      },
      voiceSettings: {
        voiceId: "nu-bac-tre-trung",
        speed: 1,
        pitch: 0,
        emotion: "tu-nhien",
        volume: 100,
        pauseStyle: "tu-nhien",
        adDeliveryStyle: "ban-hang",
        ttsProvider: "vieneu",
      },
      voiceAudioUrl: "",
      voiceAudioPath: "",
      backgroundMusicId: "bgm-tre-trung",
      backgroundMusicVolume: 20,
      durationSec: 10,
      platformId: "tiktok-9-16",
      videoProvider: "kling",
      scenes: [],
      subtitles: [],
      subtitleFontSize: 40,
      logoOverlay: {
        logoId: "",
        enabled: false,
        position: "tren-phai",
        customXPercent: 84,
        customYPercent: 5,
        scalePercent: 16,
        marginPercent: 4,
      },
      bannerOverlay: {
        showContactBanner: false,
        contactText: "",
        showCtaButton: false,
        ctaButtonText: "",
        ctaColorHex: "#f59e0b",
      },
      status: "trong-hang-doi",
      progressPercent: 0,
      currentStepMessage: "",
      errorMessage: "",
      retryCount: 0,
      rawCompositedWithoutLogoPath: "",
      finalVideoUrl: "",
      finalVideoPath: "",
      logoIntegrityReport: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } satisfies VideoProject);

    const w1 = await tryAcquireProjectLease(leaseProjectId, "worker-1", 30_000);
    const w2 = await tryAcquireProjectLease(leaseProjectId, "worker-2", 30_000);
    const w1Renew = await tryAcquireProjectLease(leaseProjectId, "worker-1", 30_000);
    assert.equal(w1, true, "worker-1 phải lấy được khóa");
    assert.equal(w2, false, "worker-2 không được chiếm khóa đang hoạt động");
    assert.equal(w1Renew, true, "worker-1 được gia hạn chính khóa của mình");
    await releaseProjectLease(leaseProjectId, "worker-2");
    assert.equal(await tryAcquireProjectLease(leaseProjectId, "worker-2", 30_000), false, "worker-2 không được mở khóa của worker-1");
    await releaseProjectLease(leaseProjectId, "worker-1");
    assert.equal(await tryAcquireProjectLease(leaseProjectId, "worker-2", 30_000), true, "Sau khi giải phóng, worker-2 lấy được khóa");
    await releaseProjectLease(leaseProjectId, "worker-2");
  } finally {
    await deleteProject(leaseProjectId);
  }
  console.log("   -> Khóa lease đa instance: PASS");

  // 5. Chạy trực tiếp bản đóng gói thuần Node ESM api/index.mjs (KHÔNG qua tsx) ở chế độ VERCEL=1
  console.log("5. Kiểm tra api/index.mjs thuần ESM (VERCEL=1, giống hệt runtime Vercel)...");
  const tmpStorage = path.join(os.tmpdir(), `adv-vercel-test-${Date.now()}`);
  const probeScript = `
    import http from "node:http";
    import assert from "node:assert/strict";
    import handler, { config } from "./api/index.mjs";

    assert.equal(config.maxDuration, 300);

    const server = http.createServer((req, res) => {
      handler(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    const base = "http://127.0.0.1:" + port;

    try {
      const hRes = await fetch(base + "/api/health");
      assert.equal(hRes.status, 200, "Health endpoint phải trả 200");
      const h = await hRes.json();
      assert.equal(h.runtime, "vercel-serverless");
      assert.equal(h.vercelReady, false, "Thiếu Supabase/Turso/Blob/APP_ENCRYPTION_KEY thì vercelReady phải false (trung thực)");
      assert.ok(Array.isArray(h.warnings) && h.warnings.length === 3, "Phải liệt kê đủ 3 cảnh báo thiếu biến môi trường Vercel");

      const dbRes = await fetch(base + "/storage/db/ai_video_ads_vn.sqlite");
      assert.equal(dbRes.status, 403, "Chặn tải SQLite trên Vercel");

      const keyRes = await fetch(base + "/storage/.secrets/master.key");
      assert.equal(keyRes.status, 403, "Chặn tải master.key trên Vercel");

      const stepRes = await fetch(base + "/api/internal/queue/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: "test" }),
      });
      assert.equal(stepRes.status, 401, "Chặn /api/internal/queue/step khi thiếu CRON_SECRET");

      console.log("VERCEL_BUNDLE_OK");
    } finally {
      server.close();
      process.exit(0);
    }
  `;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", probeScript],
    {
      cwd: ROOT_DIR,
      encoding: "utf8",
      env: {
        ...process.env,
        VERCEL: "1",
        VERCEL_ENV: "production",
        NODE_ENV: "production",
        STORAGE_DIR: tmpStorage,
        POSTGRES_URL: "",
        POSTGRES_PRISMA_URL: "",
        POSTGRES_URL_NON_POOLING: "",
        DATABASE_URL: "",
        SUPABASE_URL: "",
        NEXT_PUBLIC_SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SUPABASE_SECRET_KEY: "",
        TURSO_DATABASE_URL: "",
        TURSO_AUTH_TOKEN: "",
        BLOB_READ_WRITE_TOKEN: "",
        APP_ENCRYPTION_KEY: "",
        CRON_SECRET: "",
      },
      timeout: 30_000,
    }
  );
  try {
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
  assert.equal(
    run.status,
    0,
    `Kiểm thử bundle api/index.mjs thất bại (exit=${run.status}):\nSTDOUT: ${run.stdout}\nSTDERR: ${run.stderr}`
  );
  assert.ok(run.stdout.includes("VERCEL_BUNDLE_OK"), `Thiếu xác nhận VERCEL_BUNDLE_OK:\n${run.stdout}`);
  console.log("   -> api/index.mjs thuần ESM (VERCEL=1, health, security allowlist, internal queue auth): PASS");

  // 6. Kiểm tra api/index.mjs trả JSON 500 rõ ràng khi Postgres không kết nối được (không HTML crash)
  console.log("6. Kiểm tra xử lý lỗi kết nối Postgres trả JSON 500 có cấu trúc...");
  const pgFailScript = `
    import http from "node:http";
    import assert from "node:assert/strict";
    import handler from "./api/index.mjs";

    const server = http.createServer((req, res) => {
      handler(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/health");
      assert.equal(res.status, 500);
      assert.match(res.headers.get("content-type") || "", /application\\/json/);
      const body = await res.json();
      assert.equal(body.runtime, "vercel-serverless");
      assert.ok(typeof body.error === "string" && body.error.length > 0);
      console.log("PG_ERROR_JSON_OK");
    } finally {
      server.close();
      process.exit(0);
    }
  `;
  const pgFailRun = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", pgFailScript],
    {
      cwd: ROOT_DIR,
      encoding: "utf8",
      env: {
        ...process.env,
        VERCEL: "1",
        NODE_ENV: "production",
        POSTGRES_URL: "postgres://nobody:nopass@127.0.0.1:1/postgres",
      },
      timeout: 15_000,
    }
  );
  assert.equal(pgFailRun.status, 0, `Kiểm thử JSON 500 thất bại:\nSTDOUT: ${pgFailRun.stdout}\nSTDERR: ${pgFailRun.stderr}`);
  assert.ok(pgFailRun.stdout.includes("PG_ERROR_JSON_OK"));
  console.log("   -> Lỗi kết nối DB trả JSON 500 có cấu trúc: PASS");

  // 7. Kiểm tra phiên đăng nhập HMAC-SHA256 giữ nguyên giữa 2 lambda Vercel khác nhau (không bị đăng xuất ngẫu nhiên)
  console.log("7. Kiểm tra phiên đăng nhập HMAC không trạng thái giữa 2 tiến trình api/index.mjs...");
  const tmpS1 = path.join(os.tmpdir(), `adv-sess-1-${Date.now()}`);
  const tmpS2 = path.join(os.tmpdir(), `adv-sess-2-${Date.now()}`);
  const loginScript = `
    import http from "node:http";
    import assert from "node:assert/strict";
    import handler from "./api/index.mjs";
    const server = http.createServer((req, res) => handler(req, res));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port;
    try {
      const res = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
        body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get("set-cookie") || "";
      assert.ok(setCookie.includes("Secure"), "Cookie trên HTTPS proxy phải có cờ Secure");
      console.log("COOKIE=" + setCookie.split(";")[0]);
    } finally { server.close(); process.exit(0); }
  `;
  const envBase = {
    ...process.env,
    VERCEL: "1",
    NODE_ENV: "production",
    ADMIN_PASSWORD: "UnitTestVercelPassword!2026",
    APP_ENCRYPTION_KEY: "UnitTestEncryptionKeyAtLeast32CharsLong!",
  };
  const r1 = spawnSync(process.execPath, ["--input-type=module", "-e", loginScript], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: { ...envBase, STORAGE_DIR: tmpS1 },
    timeout: 20_000,
  });
  assert.equal(r1.status, 0, `Login lambda 1 thất bại:\n${r1.stderr}\n${r1.stdout}`);
  const cookieLine = r1.stdout.match(/COOKIE=([^\r\n]+)/)?.[1]?.trim() || "";
  assert.ok(cookieLine.length > 40, `Cookie không hợp lệ: ${cookieLine}`);

  const verifyScript = `
    import http from "node:http";
    import assert from "node:assert/strict";
    import handler from "./api/index.mjs";
    const server = http.createServer((req, res) => handler(req, res));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port;
    let code = 0;
    try {
      const okRes = await fetch(base + "/api/auth/status", { headers: { Cookie: process.env.TEST_COOKIE } });
      const okJson = await okRes.json();
      assert.equal(okJson.authenticated, true, "Lambda thứ 2 phải chấp nhận phiên HMAC hợp lệ");

      const badRes = await fetch(base + "/api/auth/status", { headers: { Cookie: process.env.TEST_COOKIE + "x" } });
      const badJson = await badRes.json();
      assert.equal(badJson.authenticated, false, "Cookie bị chỉnh sửa phải bị từ chối");
      console.log("CROSS_LAMBDA_SESSION_OK");
    } catch (err) {
      console.error(err);
      code = 1;
    } finally { server.close(); process.exit(code); }
  `;
  const r2 = spawnSync(process.execPath, ["--input-type=module", "-e", verifyScript], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: { ...envBase, STORAGE_DIR: tmpS2, TEST_COOKIE: cookieLine },
    timeout: 20_000,
  });
  const r3 = spawnSync(process.execPath, ["--input-type=module", "-e", verifyScript], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: { ...envBase, STORAGE_DIR: tmpS2, ADMIN_PASSWORD: "RotatedPassword!2026", TEST_COOKIE: cookieLine },
    timeout: 20_000,
  });
  try { fs.rmSync(tmpS1, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpS2, { recursive: true, force: true }); } catch {}
  assert.equal(r2.status, 0, `Verify lambda 2 thất bại:\n${r2.stderr}\n${r2.stdout}`);
  assert.ok(r2.stdout.includes("CROSS_LAMBDA_SESSION_OK"));
  assert.notEqual(r3.status, 0, "Đổi ADMIN_PASSWORD phải vô hiệu hóa cookie cũ");
  console.log("   -> Phiên HMAC đa lambda, chống sửa cookie & tự hủy khi đổi mật khẩu: PASS");

  console.log("\nTẤT CẢ KIỂM THỬ SẴN SÀNG VERCEL ĐÃ ĐẠT (PASS)!");
}

runVercelReadinessTests().catch((err) => {
  console.error("VERCEL READINESS TEST FAILED:", err);
  process.exit(1);
});
