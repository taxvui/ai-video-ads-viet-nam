# DANH SÁCH LỖI VÀ CÁCH KHẮC PHỤC – PRODUCTION FIXES
## Dự án: AI VIDEO ADS VIỆT NAM

Mỗi mục bao gồm: **Tệp liên quan**, **Nguyên nhân gốc**, **Cách khắc phục**, và **Kết quả kiểm thử**.

---

### 1. Công khai toàn bộ thư mục `storage/` bao gồm SQLite DB (P0 – SEC-01)
- **Tệp liên quan:** `server/index.ts`, `server/middleware/security.ts`
- **Nguyên nhân:** `app.use("/storage", express.static(STORAGE_DIR))` cho phép tải trực tiếp `GET /storage/db/ai_video_ads_vn.sqlite` (`HTTP 200`, `274432` bytes).
- **Cách khắc phục:** Gỡ bỏ hoàn toàn static middleware trên `STORAGE_DIR`; thay bằng route `/storage/{*relPath}` áp dụng `isPublicStoragePathAllowed` (allowlist chỉ `seeds`, `uploads`, `logos/originals`, `logos/overlay_ready`, `generated/voices`, `generated/scenes`, `generated/exports`; chặn cứng `db`, `.secrets`, `backups`, `temp`, `logos/verification`, `generated/composited_no_logo`, `*.sqlite*`, `*.db*`, `*.key`, `*.env`, `*.pem`) và `resolveSafeStoragePath` chống path traversal/symlink escape. SVG được gắn CSP `sandbox`.
- **Kết quả kiểm thử:** **PASS** — `test:security` và kiểm tra live HTTP xác nhận `/storage/db/ai_video_ads_vn.sqlite` trả `HTTP 403`.

### 2. Khóa API lưu plaintext trong SQLite (P0 – SEC-02)
- **Tệp liên quan:** `server/crypto.ts`, `server/db.ts`, `server/index.ts`
- **Nguyên nhân:** `geminiApiKey`, `vieneuApiKey`, `klingApiKey` được lưu dạng văn bản thuần trong bảng `kv_settings`.
- **Cách khắc phục:** Thêm module mã hóa AES-256-GCM (`enc:v1:<iv>:<tag>:<cipher>`) sử dụng `APP_ENCRYPTION_KEY` (hoặc tệp khóa ngẫu nhiên `storage/.secrets/master.key` quyền `0o600`). Tích hợp `configureSecretCipher` và tự động chạy `migratePlaintextSecretsToEncrypted()` khi khởi động. Tương thích ngược hoàn toàn với dữ liệu cũ.
- **Kết quả kiểm thử:** **PASS** — Đã tự động mã hóa thực tế **3/3 khóa API** trong CSDL cục bộ mà không mất dữ liệu; live `/api/bootstrap` xác nhận cả 3 khóa vẫn `configured: True`.

### 3. Thiếu xác thực/phân quyền cho API quản trị (P0 – SEC-03)
- **Tệp liên quan:** `server/middleware/security.ts`, `server/index.ts`, `src/api.ts`, `src/App.tsx`, `src/components/LoginGate.tsx`
- **Nguyên nhân:** Mọi tuyến `/api/*` mở công khai.
- **Cách khắc phục:** Triển khai Single Admin Auth: `POST /api/auth/login` (`scrypt` + `timingSafeEqual`, brute-force limiter 10 lần/15 phút), cookie phiên `HttpOnly; SameSite=Lax` (+ `Secure` khi production HTTPS), CSRF check cho phương thức ghi, hỗ trợ `Authorization: Bearer <ADMIN_API_TOKEN>`, và **fail-closed `403`** trên production khi truy cập từ xa mà chưa đặt `ADMIN_PASSWORD`.
- **Kết quả kiểm thử:** **PASS** — `test:security` xác nhận `401` khi chưa đăng nhập, `401` khi sai mật khẩu, `200` + cookie `HttpOnly; SameSite=Lax` khi đúng mật khẩu, `401` sau khi đăng xuất.

### 4. Lỗi script `npm start` gọi `cross-env` không tồn tại & `tsx` sai nhóm dependency (P0 – INF-01)
- **Tệp liên quan:** `package.json`, `server/scripts/startProd.mjs`, `Dockerfile`
- **Nguyên nhân:** `cross-env` không nằm trong `package.json`; `tsx` nằm trong `devDependencies` khiến `npm ci --omit=dev` không chạy được production.
- **Cách khắc phục:** Tạo trình khởi chạy đa nền tảng `server/scripts/startProd.mjs` (nạp `.env` tùy chọn, đặt `NODE_ENV=production`, chuyển tiếp tín hiệu `SIGINT`/`SIGTERM`), chuyển `tsx` sang `dependencies`, thêm script `typecheck`, `backup:db`, `test:security`, `test:all`.
- **Kết quả kiểm thử:** **PASS** — Smoke test `node server/scripts/startProd.mjs` trên cổng `3999` trả `PROD_START_OK=ok env=production db=True`.

### 5. Bug reset toàn bộ phân cảnh khi tạo lại 1 cảnh / dựng lại video (P1 – BUG-01)
- **Tệp liên quan:** `server/services/jobQueueManager.ts`
- **Nguyên nhân:** Thao tác thay thế hàng loạt trước đó vô tình chèn đoạn reset toàn bộ `scenes` sang `cho-xu-ly` bên trong `enqueueSingleScene` và `enqueueRecompose`.
- **Cách khắc phục:** Chỉ giữ logic reset khi người dùng chủ động chạy `enqueueFullProject` trên dự án đã hoàn thành; gỡ hoàn toàn khỏi `enqueueSingleScene` và `enqueueRecompose`. Bổ sung kiểm tra `isProjectQueuedOrActive` chống enqueue trùng.
- **Kết quả kiểm thử:** **PASS** (`typecheck` + `build` + `test:integrity`).

### 6. Rò rỉ văn bản tiếng Việt vào `sceneActionEn` (P1 – BUG-02)
- **Tệp liên quan:** `server/services/aiScriptService.ts`, `server/services/jobQueueManager.ts`, `server/index.ts`
- **Nguyên nhân:** Các caller truyền `sceneActionEn: sc.visualDescriptionVi` khiến mô tả tiếng Việt xuất hiện thẳng trong prompt tiếng Anh gửi AI video.
- **Cách khắc phục:** Viết `resolveEnglishSceneAction()` tự phát hiện tỷ lệ dấu tiếng Việt và sinh mô tả hành động tiếng Anh thương mại phù hợp ngành hàng (thời trang, đồ uống/ẩm thực, sản phẩm đóng gói) khi `sceneActionEn` thiếu hoặc là tiếng Việt. Cập nhật cả `jobQueueManager.ts` và 3 vị trí trong `server/index.ts` truyền `sceneActionEn: ""`.
- **Kết quả kiểm thử:** **PASS** — Unit check & `test:security` mục 4 xác nhận không rò rỉ tiếng Việt vào `sceneActionEn`.

### 7. `enforceMaxVideoPromptLength` làm rơi mệnh đề `MOUTH RULE:` và `NO LOGOS:` (P1 – BUG-03)
- **Tệp liên quan:** `server/services/aiScriptService.ts`
- **Nguyên nhân:** Thuật toán cắt câu từ đầu đến giới hạn ký tự nên luôn cắt mất phần cuối chứa quy tắc khẩu hình và cấm vẽ logo.
- **Cách khắc phục:** Tách và dành riêng ngân sách ký tự cho mệnh đề cuối quan trọng (`MOUTH RULE:`, `NO LOGOS:`, `VIETNAMESE LIP-SYNC DIALOGUE:`, `Audio: Off-camera`) trước khi rút gọn phần giữa.
- **Kết quả kiểm thử:** **PASS** — `test:security` xác nhận prompt dài bị cắt về `<= 1200` ký tự vẫn giữ đủ cả `MOUTH RULE:` và `NO LOGOS:`.

### 8. Kiểm định logo chỉ xem 1 khung hình ở `0.3s` (P1 – BUG-04)
- **Tệp liên quan:** `server/services/logoVaultService.ts`
- **Nguyên nhân:** Chỉ lấy 1 frame tại `0.3s`, không phát hiện logo mất/méo ở giữa hoặc cuối video; diện tích nền trong suốt lớn có thể làm điểm tương đồng trung bình bị thổi phồng.
- **Cách khắc phục:** Kiểm tra **3 mốc thời gian** (`start`, `middle`, `end`) với frame-accurate seek, đo song song `fullScore` và `opaqueScore` (chỉ pixel logo đục `alpha >= 64`), lấy giá trị **thấp nhất** làm `pixelFidelityScore`, ngưỡng kép (`avg >= 92%`, `minFrame >= 90%`, `minOpaque >= 90%`). Bổ sung `assertSafeSvgContent`, kiểm tra `overlayReadyPngPath`, `safeUnlinkInsideDir`, và timeout FFmpeg/ffprobe.
- **Kết quả kiểm thử:** **PASS** — `test:integrity` đạt `97.04%`; bài kiểm thử biên giả lập mất logo ở `2.0s` bị **chặn & xóa** (`80.23%`); 5/5 SVG độc hại bị từ chối.

### 9. Chưa có timeout, kiểm tra magic bytes âm thanh/ảnh, và xác minh MP4 sau render (P1 – BUG-06)
- **Tệp liên quan:** `server/services/videoCompositorService.ts`, `server/services/ttsService.ts`, `server/services/videoProviderService.ts`, `server/services/characterTraitAnalyzer.ts`, `server/services/productRecognitionService.ts`
- **Nguyên nhân:** Các lệnh `fetch` và `execFileAsync` thiếu timeout/giới hạn buffer; upload ảnh/SVG và phản hồi TTS chưa xác minh magic bytes; video xuất ra chưa probe tính phát được và bảo toàn âm thanh.
- **Cách khắc phục:** Thêm `AbortSignal.timeout` cho VieNeu/Kling/download, `timeout` + `maxBuffer` cho mọi lệnh FFmpeg/ffprobe, `sanitizeXml`/`sanitizeHexColor`/`clampFinite` cho filtergraph/SVG, `probeOutputVideoHealth` xác minh MP4 & luồng âm thanh sau render, `validateImageMagicBytes` + `sanitizeSvgBuffer`, xác thực magic bytes WAV/MP3/OGG/FLAC/M4A cho VieNeu, chuẩn hóa xoay EXIF và kiểm tra biên `cropBox` trước `sharp.extract`.
- **Kết quả kiểm thử:** **PASS** (`typecheck`, `test:integrity`, `test:security`).

### 10. Cơ sở dữ liệu thiếu `busy_timeout`, migration, index, backup tự động và graceful shutdown (P1 – BUG-05, BUG-07)
- **Tệp liên quan:** `server/db.ts`, `server/scripts/backupDb.ts`, `server/services/jobQueueManager.ts`, `server/index.ts`
- **Nguyên nhân:** Truy cập đồng thời dễ gây `SQLITE_BUSY`; không có lịch sử migration/index; tắt server không thu dọn hàng đợi/SQLite khiến dự án treo ở `dang-*`.
- **Cách khắc phục:** Thêm `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL`, bảng `schema_migrations`, tự động backup `VACUUM INTO` trước mỗi migration, tạo 4 index, `withTransaction`, `checkDatabaseIntegrity`, `closeDatabase`, `recoverStalledProjectsOnStartup`, `cleanupStaleTempFiles`, `beginShutdown`, và handler `SIGINT`/`SIGTERM`.
- **Kết quả kiểm thử:** **PASS** — `backupDb.ts` tạo backup thành công và `integrity: ok`; `/api/health` trả `db.ok = true`.

### 11. Các lỗi giao diện ưu tiên cao (P2 – FE-01)
- **Tệp liên quan:** `src/components/ErrorBoundary.tsx`, `src/components/LoginGate.tsx`, `src/main.tsx`, `src/App.tsx`, `src/api.ts`, `src/components/HomeView.tsx`, `src/components/HistoryAndEditorView.tsx`
- **Cách khắc phục:** Bọc `ErrorBoundary` chống màn hình trắng; tích hợp `LoginGate` + tự chuyển về màn hình đăng nhập khi gặp `401`; sửa banner `HomeView` nhận cả Kling AI; phân biệt màu thông báo lỗi/thành công trong `HistoryAndEditorView`; thêm xác nhận khi xóa dự án, `try/catch`, và nút `disabled` khi tác vụ đang chạy.
- **Kết quả kiểm thử:** **PASS** (`typecheck` + `vite build`).
