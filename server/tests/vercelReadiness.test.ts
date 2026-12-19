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
  deleteProject,
  releaseProjectLease,
  tryAcquireProjectLease,
  upsertProject,
} from "../db";
import type { VideoProject } from "../../shared/types";

async function runVercelReadinessTests() {
  console.log("=== KIỂM THỬ SẴN SÀNG TRIỂN KHAI VERCEL ===");

  // 1. Xác minh cấu hình vercel.json
  console.log("1. Kiểm tra vercel.json & bản dựng dist/client/index.html...");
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
  assert.ok((vercelCfg.functions?.["api/index.ts"]?.maxDuration ?? 0) >= 60, "Phải cấu hình maxDuration cho api/index.ts");

  const builtIndex = path.join(ROOT_DIR, "dist", "client", "index.html");
  assert.ok(fs.existsSync(builtIndex), "Phải tồn tại dist/client/index.html sau npm run build");
  console.log("   -> vercel.json & dist/client/index.html: PASS");

  // 2. Kiểm tra storageAdapter (chuẩn hóa khóa, chặn path traversal, put/read/delete)
  console.log("2. Kiểm tra storageAdapter (cục bộ & chống path traversal)...");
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

  // 3. Kiểm tra khóa lease dự án trong DB (chống chạy trùng giữa các serverless invocation)
  console.log("3. Kiểm tra khóa lease dự án (chống chạy trùng đa instance)...");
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

  // 4. Chạy thử handler api/index.ts trong tiến trình con với VERCEL=1
  console.log("4. Kiểm tra api/index.ts ở chế độ VERCEL=1 (isolated subprocess)...");
  const tmpStorage = path.join(os.tmpdir(), `adv-vercel-test-${Date.now()}`);
  const probeScript = `
    import http from "node:http";
    import assert from "node:assert/strict";
    import handler from "./api/index.ts";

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
      assert.equal(h.vercelReady, false, "Thiếu Turso/Blob/APP_ENCRYPTION_KEY thì vercelReady phải false (trung thực)");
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

      console.log("VERCEL_HANDLER_OK");
    } finally {
      server.close();
      process.exit(0);
    }
  `;
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", probeScript],
    {
      cwd: ROOT_DIR,
      encoding: "utf8",
      env: {
        ...process.env,
        VERCEL: "1",
        VERCEL_ENV: "production",
        NODE_ENV: "production",
        STORAGE_DIR: tmpStorage,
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
    `Kiểm thử handler Vercel thất bại (exit=${run.status}):\nSTDOUT: ${run.stdout}\nSTDERR: ${run.stderr}`
  );
  assert.ok(run.stdout.includes("VERCEL_HANDLER_OK"), `Thiếu xác nhận VERCEL_HANDLER_OK:\n${run.stdout}`);
  console.log("   -> api/index.ts (VERCEL=1, health, security allowlist, internal queue auth): PASS");

  console.log("\nTẤT CẢ KIỂM THỬ SẴN SÀNG VERCEL ĐÃ ĐẠT (PASS)!");
}

runVercelReadinessTests().catch((err) => {
  console.error("VERCEL READINESS TEST FAILED:", err);
  process.exit(1);
});
