# CHANGELOG – PRODUCTION HARDENING
## Dự án: AI VIDEO ADS VIỆT NAM

**Mốc so sánh:** từ commit `5a58bcd` → bản Production Hardening (2026-12-19)  
**Lưu ý:** Chưa commit / chưa tự ý push lên GitHub theo đúng quy tắc bảo vệ dự án.

---

### Bảo mật (Security)
- **[NEW]** `server/crypto.ts`: Mã hóa AES-256-GCM tại chỗ cho khóa API (`enc:v1:...`), băm mật khẩu `scrypt` (`timingSafeEqual`), hàm `redactSecrets()` che khóa trong log/error.
- **[NEW]** `server/middleware/security.ts`: Security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, `HSTS`, `COOP`, `Permissions-Policy`), CORS allowlist, rate limiting sliding-window, xác thực Single Admin (`HttpOnly; SameSite=Lax`, CSRF check, `ADMIN_API_TOKEN`, fail-closed `403` production), `resolveSafeStoragePath`, `isPublicStoragePathAllowed`, `validateImageMagicBytes`, `sanitizeSvgBuffer`, `createSafeImageFileFilter`.
- **[FIX]** `server/index.ts`: Xóa bỏ `app.use("/storage", express.static(STORAGE_DIR))`; thay bằng allowlist nghiêm ngặt chặn `db`, `.secrets`, `backups`, `temp`, `logos/verification`, `generated/composited_no_logo`, `*.sqlite*`, `*.db*`, `*.key`, `*.env`, `*.pem`. Áp dụng xác thực toàn tuyến `/api/*`, thêm `/api/health`, `/api/auth/{status,login,logout}`, và global error handler an toàn.
- **[FIX]** `server/services/videoProviderService.ts`: Kiểm tra HTTPS/domain chống SSRF khi tải video từ Google Files URI/Kling CDN, bổ sung `AbortSignal.timeout` và lọc khóa bí mật trong thông báo lỗi.
- **[FIX]** `server/services/ttsService.ts`: Thêm `AbortSignal.timeout(45s)`, kiểm tra `content-type` + magic bytes âm thanh (chống ghi trang HTML lỗi thành `.wav`), che khóa bí mật trong lỗi.

### Cơ sở dữ liệu & Hạ tầng (Database & Infrastructure)
- **[UPD]** `server/db.ts`: Thêm `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL`, bảng `schema_migrations`, tự động backup `VACUUM INTO` trước mỗi migration, Migration v1 thêm 4 index, `withTransaction`, `backupDatabase`, `checkDatabaseIntegrity`, `closeDatabase`, `configureSecretCipher`, `migratePlaintextSecretsToEncrypted`.
- **[NEW]** `server/scripts/backupDb.ts`: CLI sao lưu & kiểm tra toàn vẹn SQLite.
- **[NEW]** `server/scripts/startProd.mjs`: Trình khởi chạy Production đa nền tảng thay thế `cross-env` bị thiếu.
- **[NEW]** `Dockerfile`, `docker-compose.yml`, `.dockerignore`: Đóng gói Linux production chạy non-root, phông tiếng Việt đầy đủ, `HEALTHCHECK` `/api/health`, volume bền vững `./storage`, giới hạn RAM & xoay log.
- **[UPD]** `package.json`: Gỡ `cross-env` không tồn tại, chuyển `tsx` sang `dependencies`, thêm script `typecheck`, `backup:db`, `test:security`, `test:all`.
- **[UPD]** `.env.example`: Bổ sung đầy đủ biến môi trường bảo mật Production.

### Hàng đợi, AI Prompt, Toàn vẹn Logo & Hậu kỳ Video
- **[FIX]** `server/services/jobQueueManager.ts`: Sửa bug nghiêm trọng reset toàn bộ cảnh trong `enqueueSingleScene` và `enqueueRecompose`; chặn enqueue trùng dự án; thêm `recoverStalledProjectsOnStartup`, `cleanupStaleTempFiles`, `beginShutdown`; sửa lỗi truyền `sceneActionEn: sc.visualDescriptionVi`.
- **[FIX]** `server/services/aiScriptService.ts`: Thêm `resolveEnglishSceneAction` ngăn rò rỉ tiếng Việt vào prompt tiếng Anh; cập nhật `enforceMaxVideoPromptLength` luôn bảo toàn `MOUTH RULE:` và `NO LOGOS:`; kiểm soát chặt `JSON.parse` & che khóa bí mật; điều chỉnh mô tả trung thực về khả năng giữ tham chiếu của AI.
- **[FIX]** `server/services/characterTraitAnalyzer.ts` & `server/services/productRecognitionService.ts`: Chuẩn hóa xoay EXIF trước khi `sharp.extract`, xác thực `cropBox` (`0..1000`, finite, `min < max`), ghi file nguyên tử, parse JSON an toàn.
- **[FIX]** `server/services/logoVaultService.ts`: Nâng cấp kiểm định Logo từ 1 khung hình (`0.3s`) lên **3 khung hình** (`start`, `middle`, `end`) với frame-accurate seek, đo cả vùng đầy đủ lẫn vùng pixel đục (`alpha >= 64`), ngưỡng kép (`avg >= 92%`, `minFrame >= 90%`, `minOpaque >= 90%`), kiểm tra `overlayReadyPngPath`, `assertSafeSvgContent`, `safeUnlinkInsideDir`, timeout FFmpeg/ffprobe.
- **[FIX]** `server/services/videoCompositorService.ts`: Thêm `timeout` + `maxBuffer` cho mọi lệnh FFmpeg/ffprobe, `stripInvalidXmlChars`, sanitize tham số filtergraph/màu hex/tên file, dọn file tạm/tệp lỗi trong `finally`/`catch`, thêm `probeOutputVideoHealth` xác minh MP4 phát được & bảo toàn luồng âm thanh sau render.

### Giao diện người dùng (Frontend)
- **[NEW]** `src/components/ErrorBoundary.tsx`: Ngăn màn hình trắng khi lỗi runtime.
- **[NEW]** `src/components/LoginGate.tsx`: Màn hình đăng nhập Single Admin tiếng Việt bảo mật `HttpOnly`.
- **[UPD]** `src/api.ts`, `src/main.tsx`, `src/App.tsx`: Bọc `ErrorBoundary`, gửi `credentials: "same-origin"`, tự chuyển sang `LoginGate` khi `401`, thêm nút `Đăng xuất` khi bật `ADMIN_PASSWORD`, sửa lỗi polling nền khi mất kết nối/chưa đăng nhập.
- **[UPD]** `src/components/HomeView.tsx`: Sửa cảnh báo API để nhận diện cả Kling AI lẫn Gemini.
- **[UPD]** `src/components/HistoryAndEditorView.tsx`: Tô màu đỏ cho thông báo lỗi, thêm xác nhận khi xóa dự án, `try/catch` đầy đủ và vô hiệu hóa nút khi tác vụ đang chạy.

### Kiểm thử & Tài liệu bàn giao
- **[NEW]** `server/tests/securityAndApi.test.ts`: Bộ kiểm thử tự động bảo mật, mã hóa, xác thực, path traversal, upload độc hại, tách ngôn ngữ prompt và tích hợp HTTP server.
- **[NEW]** Bộ 8 tài liệu: `PRODUCTION_AUDIT.md`, `PRODUCTION_FIXES.md`, `SECURITY_AUDIT.md`, `TEST_REPORT.md`, `DEPLOYMENT_GUIDE.md`, `ENVIRONMENT_SETUP.md`, `ROLLBACK_GUIDE.md`, `CHANGELOG_PRODUCTION.md`.
