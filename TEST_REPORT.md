# BÁO CÁO KIỂM THỬ THỰC TẾ – TEST REPORT
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày thực hiện:** 2026-12-19  
**Môi trường kiểm thử:** Windows / PowerShell 5.1 / Node.js `v26.15.0` / SQLite WAL  
**Nguyên tắc:** Chỉ ghi nhận **PASS** cho các lệnh đã thực thi thực tế; không giả lập thành công cho các API trả phí chưa gọi.

---

## 1. Bảng kết quả kiểm thử đã chạy

| Bộ kiểm thử / Lệnh | Kết quả | Chi tiết thực tế |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | Exit code `0`, 0 lỗi TypeScript trên `src`, `server`, `shared`, `vite.config.ts`. |
| `npm run build` (`vite build`) | **PASS** | Exit code `0`, 1.646 modules, `dist/client/assets/index-CqkrrS6q.css` (`68.87 kB`), `index-LhmVulFQ.js` (`482.28 kB`), thời gian `2.42s`. |
| `npm run test:integrity` (`server/tests/verifySystem.ts`) | **PASS** | Exit code `0`. Xác nhận **10/10 giọng VieNeu v4** khớp danh mục trực tuyến (`707` giọng tại `api.vieneu.io`); chuẩn hóa phát âm VN; nhận dạng thời trang; chuẩn hóa Risk Control Kling; không giả lập khi thiếu API; FFmpeg 2 giai đoạn + kiểm định Logo **3 khung hình** đạt **97.04%**; tự động **chặn & xóa** MP4 bị biến dạng logo. |
| `npm run test:security` (`server/tests/securityAndApi.test.ts`) | **PASS** | Exit code `0`. Mã hóa AES-256-GCM (idempotent + roundtrip + tương thích plaintext cũ), `scrypt` password hash, che khóa `redactSecrets`, chặn path traversal & allowlist `/storage`, magic bytes + khử độc SVG, tách ngôn ngữ prompt VI/EN + giữ `MOUTH RULE:`/`NO LOGOS:`, SQLite `integrity_check=ok`, **tự động mã hóa 3 khóa API thực tế** trong SQLite; kiểm thử HTTP server thực tế với `ADMIN_PASSWORD`: `/api/health` (`200`), security headers, chặn `/storage/db/*`, `/.secrets/*`, `/backups/*`, `/temp/*`, `..%2fpackage.json`, chặn `/api/settings` chưa đăng nhập (`401`), login cookie `HttpOnly; SameSite=Lax`, không lộ plaintext key, từ chối HTML giả danh PNG, logout vô hiệu hóa cookie (`401`). |
| `npx tsx server/scripts/backupDb.ts` | **PASS** | Exit code `0`. Auto backup trước migration v1 (`139,264` B) + manual backup (`155,648` B), `integrity: ok`, `journalMode: wal`. |
| Kiểm thử biên Logo (Agent 6–7) | **PASS** | 5/5 SVG độc hại bị từ chối; video mất logo ở giữa (`2.0s`) bị **chặn & xóa** (`pixelFidelityScore = 80.23%`); video hợp lệ 4s đạt cả 3 mốc (`0.30s`, `2.00s`, `3.60s`: `97.10%`). |
| Live HTTP check (`http://localhost:3000`) | **PASS** | `GET /api/health` → `200` (`db.ok: true`); `GET /storage/db/ai_video_ads_vn.sqlite` → **`403`**; `GET /api/bootstrap` xác nhận đủ 3 khóa API (`gemini`, `vieneu`, `kling`) đã mã hóa & hoạt động bình thường. |
| Production launcher smoke test (`server/scripts/startProd.mjs` cổng `3999`) | **PASS** | `PROD_START_OK=ok env=production db=True` với `NODE_ENV=production`. |

---

## 2. Các hạng mục CHƯA thể kiểm thử trong đợt này

1. **Tạo video AI trả phí thực tế (Kling Video O1 / Gemini Omni):** Không tự động kích hoạt để tránh tiêu tốn hạn mức/credit của người dùng.
2. **Docker build & chạy container Linux thực tế (`docker compose up`):** Chưa thực thi trong môi trường Windows cục bộ này; cần chạy lại trên máy chủ Linux đích trước khi mở public.
3. **`npm ci` sạch từ đầu:** Không xóa `node_modules` cục bộ để giữ nguyên môi trường dev đang hoạt động; đã chuyển `tsx` sang `dependencies` trong `package.json` — **cần chạy `npm install --package-lock-only` hoặc `npm ci` khi deploy** để đồng bộ `package-lock.json` nếu CI yêu cầu strict lockfile!
4. **Kiểm thử trình duyệt E2E đầy đủ màn hình đăng nhập `LoginGate`:** Do máy chủ cục bộ chạy ở chế độ `local-loopback-only` (chưa đặt `ADMIN_PASSWORD`), `LoginGate` đã được kiểm thử ở cấp build + API integration (`401`/`200`/cookie), chưa chạy E2E UI trực tiếp với biến môi trường `ADMIN_PASSWORD`.

---

## 3. Phân loại lỗi còn tồn tại

- **Lỗi P0:** **0**
- **Lỗi P1 ảnh hưởng vận hành:** **0**
- **Cảnh báo nhỏ (cần lưu ý khi chạy CI/CD):** Sau khi chuyển `tsx` từ `devDependencies` sang `dependencies` trong `package.json`, hãy chạy `npm install --package-lock-only` trước khi chạy `npm ci` trong pipeline Docker/CI.
