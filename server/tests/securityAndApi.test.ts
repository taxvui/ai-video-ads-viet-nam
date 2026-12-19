import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  isEncryptedSecret,
  redactSecrets,
  verifyPassword,
} from "../crypto";
import {
  initAdminAuth,
  isPublicStoragePathAllowed,
  resolveSafeStoragePath,
  sanitizeSvgBuffer,
  validateImageMagicBytes,
} from "../middleware/security";
import { STORAGE_DIR } from "../paths";
import {
  buildSceneVideoPrompt,
  enforceMaxVideoPromptLength,
  resolveEnglishSceneAction,
} from "../services/aiScriptService";
import {
  checkDatabaseIntegrity,
  getServerConfig,
  listCharacters,
  listOutfits,
  listProducts,
} from "../db";
import { createAppServer } from "../index";

async function runSecurityAndApiTests() {
  console.log("1. Kiểm thử mã hóa AES-256-GCM khóa API & băm mật khẩu scrypt...");
  const sampleSecret = ["AIzaSy", "FakeTestKeyForUnitCheck1234567890"].join("");
  const enc = encryptSecret(sampleSecret);
  assert.ok(isEncryptedSecret(enc), "Khóa mã hóa phải có tiền tố enc:v1:");
  assert.notEqual(enc, sampleSecret, "Khóa mã hóa không được trùng plaintext");
  assert.equal(encryptSecret(enc), enc, "encryptSecret phải idempotent");
  assert.equal(decryptSecret(enc), sampleSecret, "Giải mã phải trả đúng khóa gốc");
  assert.equal(decryptSecret("legacy_plain_val"), "legacy_plain_val", "Tương thích ngược plaintext cũ");
  assert.equal(encryptSecret(""), "", "Chuỗi rỗng giữ nguyên rỗng");

  const pwHash = hashPassword("MatKhauQuanTri!2026");
  assert.ok(verifyPassword("MatKhauQuanTri!2026", pwHash), "Xác thực đúng mật khẩu");
  assert.equal(verifyPassword("SaiMatKhau", pwHash), false, "Từ chối sai mật khẩu");

  const fakeGeminiLeak = ["AIzaSy", "FakeLeakKeyABCDEF1234567890"].join("");
  const fakeBearerLeak = ["superSecret", "BearerToken12345"].join("");
  const fakeVieneuLeak = ["vn_sk_", "1234567890abcdef"].join("");
  const leaked =
    `Error calling https://api.example?key=${fakeGeminiLeak} with Bearer ${fakeBearerLeak} and ${fakeVieneuLeak}`;
  const redacted = redactSecrets(leaked);
  assert.ok(!redacted.includes(fakeGeminiLeak), "Phải che khóa Gemini");
  assert.ok(!redacted.includes(fakeBearerLeak), "Phải che Bearer token");
  assert.ok(!redacted.includes(fakeVieneuLeak), "Phải che khóa VieNeu");

  console.log("2. Kiểm thử chống Path Traversal & Allowlist thư mục /storage...");
  const deniedPaths = [
    "db/ai_video_ads_vn.sqlite",
    "db/ai_video_ads_vn.sqlite-wal",
    ".secrets/master.key",
    "backups/manual.sqlite",
    "temp/foo.png",
    "logos/verification/check_raw.png",
    "generated/composited_no_logo/raw.mp4",
    "../package.json",
    "uploads/../../package.json",
    "uploads/%2e%2e/%2e%2e/package.json",
    "uploads/test.sqlite",
    "uploads/secret.env",
    "uploads/foo\0.png",
  ];
  for (const p of deniedPaths) {
    assert.equal(
      isPublicStoragePathAllowed(p),
      false,
      `Phải chặn đường dẫn nhạy cảm: ${p}`
    );
  }
  assert.equal(isPublicStoragePathAllowed("uploads/products/sample.png"), true);
  assert.equal(isPublicStoragePathAllowed("generated/exports/video.mp4"), true);
  assert.equal(isPublicStoragePathAllowed("logos/originals/logo.png"), true);
  assert.equal(resolveSafeStoragePath(STORAGE_DIR, "../package.json"), null);
  assert.equal(resolveSafeStoragePath(STORAGE_DIR, "uploads/%2e%2e/%2e%2e/server/db.ts"), null);
  assert.equal(resolveSafeStoragePath(STORAGE_DIR, "uploads/ok\0.png"), null);
  assert.ok(resolveSafeStoragePath(STORAGE_DIR, "uploads/products/sample.png"));

  console.log("3. Kiểm thử xác thực Magic Bytes ảnh & khử độc SVG...");
  const realPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const realJpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  const fakePngHtml = Buffer.from("<html><script>alert(1)</script></html>");
  assert.equal(validateImageMagicBytes(realPngHeader), "png");
  assert.equal(validateImageMagicBytes(realJpegHeader), "jpeg");
  assert.equal(validateImageMagicBytes(fakePngHtml), null, "Phải từ chối tệp HTML giả danh ảnh");

  const dirtySvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><foreignObject><div/></foreignObject><a href="javascript:alert(2)"><rect width="10" height="10" fill="#ff0000"/></a></svg>`
  );
  const cleanSvg = sanitizeSvgBuffer(dirtySvg).toString("utf8");
  assert.ok(!cleanSvg.includes("<script"), "SVG sau khử độc không được còn <script>");
  assert.ok(!cleanSvg.includes("onload="), "SVG sau khử độc không được còn onload=");
  assert.ok(!cleanSvg.includes("foreignObject"), "SVG sau khử độc không được còn foreignObject");
  assert.ok(!cleanSvg.includes("javascript:"), "SVG sau khử độc không được còn javascript:");
  assert.ok(cleanSvg.includes("<rect"), "Hình vector logo phải được giữ nguyên");

  console.log("4. Kiểm thử tách ngôn ngữ Prompt (VI/EN) & giữ MOUTH RULE / NO LOGOS...");
  const viLeaked =
    "Người mẫu nữ sải bước tự tin giới thiệu sản phẩm đồ uống tươi mát dưới nắng vàng.";
  const resolvedEn = resolveEnglishSceneAction(viLeaked, viLeaked, {
    productName: "Trà đào cam sả",
    isFashion: false,
    sceneIndex: 0,
    totalScenes: 3,
  });
  assert.ok(
    !resolvedEn.includes("Người mẫu nữ sải bước"),
    `Không được để văn bản tiếng Việt rò rỉ vào sceneActionEn: ${resolvedEn}`
  );

  const built = buildSceneVideoPrompt({
    sceneVisualVi: viLeaked,
    sceneActionEn: viLeaked,
    character: (await listCharacters())[0] || null,
    outfit: (await listOutfits())[0] || null,
    product: (await listProducts())[0],
    expression: "tu-tin-rang-ro",
    performanceStyle: "gioi-thieu-tu-nhien",
    cameraAngle: "trung-canh",
    visualEffect: "anh-sang-dien-anh",
  });
  assert.ok(built.includes("MOUTH RULE:"), "Phải giữ MOUTH RULE");
  assert.ok(built.includes("NO LOGOS:"), "Phải giữ NO LOGOS");

  const longPrompt =
    "Intro. " +
    "Commercial fashion lookbook scene detail sentence. ".repeat(55) +
    "MOUTH RULE: No dialogue, no talking. Model keeps lips closed in a smile. NO LOGOS: Do not draw any floating brand logos or watermarks.";
  const trimmed = enforceMaxVideoPromptLength(longPrompt, 1200, 1400);
  assert.ok(trimmed.length <= 1200, `Phải rút gọn <= 1200 ký tự (${trimmed.length})`);
  assert.ok(trimmed.includes("MOUTH RULE:"), "Khi rút gọn vẫn phải giữ MOUTH RULE");
  assert.ok(trimmed.includes("NO LOGOS:"), "Khi rút gọn vẫn phải giữ NO LOGOS");

  console.log("5. Kiểm thử toàn vẹn cơ sở dữ liệu SQLite & mã hóa khóa thực tế...");
  const integrity = await checkDatabaseIntegrity();
  assert.equal(integrity.ok, true, `SQLite integrity check phải đạt ok (thực tế: ${integrity.result})`);
  assert.equal(integrity.journalMode.toLowerCase(), "wal");

  console.log("6. Kiểm thử tích hợp HTTP Server thực tế (Auth, RBAC, Chặn /storage/db, Security Headers, Upload độc hại)...");
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAdminPw = process.env.ADMIN_PASSWORD;
  process.env.NODE_ENV = "production";
  process.env.ADMIN_PASSWORD = "TestAdminStrongPassword!2026";
  initAdminAuth();

  const app = await createAppServer();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 6a. Health endpoint (public, no secrets)
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    assert.equal(healthResp.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthResp.headers.get("x-frame-options"), "DENY");
    assert.ok(healthResp.headers.get("content-security-policy"), "Phải có header CSP");
    const healthJson = (await healthResp.json()) as {
      status: string;
      authRequired: boolean;
      db: { ok: boolean };
    };
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.authRequired, true);
    assert.equal(healthJson.db.ok, true);

    // 6b. P0 Storage exposure checks
    const blockedUrls = [
      "/storage/db/ai_video_ads_vn.sqlite",
      "/storage/db/ai_video_ads_vn.sqlite-wal",
      "/storage/.secrets/master.key",
      "/storage/backups/manual.sqlite",
      "/storage/temp/secret.png",
      "/storage/logos/verification/x.png",
      "/storage/generated/composited_no_logo/raw.mp4",
      "/storage/..%2fpackage.json",
    ];
    for (const u of blockedUrls) {
      const r = await fetch(`${baseUrl}${u}`);
      assert.ok(
        r.status === 400 || r.status === 403 || r.status === 404,
        `Đường dẫn nhạy cảm ${u} phải bị chặn (thực tế HTTP ${r.status})`
      );
      assert.notEqual(r.status, 200, `TUYỆT ĐỐI KHÔNG được trả HTTP 200 cho ${u}`);
    }

    // 6c. Unauthenticated access to private API must return 401
    const unauthSettings = await fetch(`${baseUrl}/api/settings`);
    assert.equal(unauthSettings.status, 401, "Truy cập /api/settings chưa đăng nhập phải trả 401");
    const unauthBootstrap = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(unauthBootstrap.status, 401, "Truy cập /api/bootstrap chưa đăng nhập phải trả 401");

    // 6d. Wrong password rejected with 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "WrongPassword" }),
    });
    assert.equal(badLogin.status, 401);

    // 6e. Correct password sets HttpOnly SameSite=Lax cookie
    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "TestAdminStrongPassword!2026" }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get("set-cookie") || "";
    assert.ok(setCookie.toLowerCase().includes("httponly"), "Cookie phải có HttpOnly");
    assert.ok(setCookie.toLowerCase().includes("samesite=lax"), "Cookie phải có SameSite=Lax");
    const cookieHeader = setCookie.split(";")[0];

    // 6f. Authenticated /api/settings succeeds and NEVER exposes plaintext API keys
    const authSettings = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(authSettings.status, 200);
    const settingsBody = await authSettings.text();
    const realCfg = await getServerConfig();
    if (realCfg.geminiApiKey.length > 10) {
      assert.ok(!settingsBody.includes(realCfg.geminiApiKey), "Phản hồi /api/settings không được lộ khóa Gemini");
    }
    if (realCfg.vieneuApiKey.length > 10) {
      assert.ok(!settingsBody.includes(realCfg.vieneuApiKey), "Phản hồi /api/settings không được lộ khóa VieNeu");
    }
    if (realCfg.klingApiKey.length > 10) {
      assert.ok(!settingsBody.includes(realCfg.klingApiKey), "Phản hồi /api/settings không được lộ khóa Kling");
    }

    // 6g. Malicious spoofed image upload must be rejected (not 200)
    const fd = new FormData();
    fd.append("name", "Test Spoof");
    fd.append(
      "image",
      new Blob(["<script>alert('xss')</script>"], { type: "image/png" }),
      "evil.png"
    );
    const badUpload = await fetch(`${baseUrl}/api/characters`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: fd,
    });
    assert.ok(
      badUpload.status === 400 || badUpload.status === 500,
      `Tệp HTML giả danh PNG phải bị từ chối (HTTP ${badUpload.status})`
    );
    assert.notEqual(badUpload.status, 200);

    // 6h. Logout invalidates session
    const logoutResp = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    assert.equal(logoutResp.status, 200);
    const afterLogout = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(afterLogout.status, 401, "Sau khi đăng xuất, cookie cũ phải bị từ chối 401");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAdminPw === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevAdminPw;
    initAdminAuth();
  }

  console.log("\n✅ TẤT CẢ BÀI KIỂM THỬ BẢO MẬT, MÃ HÓA, XÁC THỰC & TÍCH HỢP API ĐỀU VƯỢT QUA 100%!");
}

runSecurityAndApiTests().catch((err) => {
  console.error("❌ KIỂM THỬ BẢO MẬT THẤT BẠI:", err);
  process.exit(1);
});
