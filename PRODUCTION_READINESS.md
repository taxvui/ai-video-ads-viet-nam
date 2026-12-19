# ĐÁNH GIÁ MỨC ĐỘ SẴN SÀNG PRODUCTION – PRODUCTION READINESS
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày đánh giá:** 2026-12-19T04:10Z  
**Trạng thái hiện tại:** **CHƯA ĐẠT `READY FOR PRODUCTION` (Đang ở mức: `STAGING / CONDITIONAL READY`)**

> Đúng theo nguyên tắc trung thực kỹ thuật: **KHÔNG** kết luận `READY FOR PRODUCTION` khi vẫn còn điều kiện hạ tầng và kiểm thử thực tế chưa hoàn tất.

---

## 1. Bảng chấm điểm từng tiêu chí bắt buộc

| # | Tiêu chí bắt buộc | Trạng thái | Ghi chú bằng chứng |
|---|---|---|---|
| 1 | `package.json` & `npm start` hoạt động không lỗi | **PASS** | Đã gỡ `cross-env`, chuyển `tsx` vào `dependencies`, `startProd.mjs` khởi động `NODE_ENV=production` trả `/api/health` `200`, phục vụ `dist/client`, tắt `SIGTERM` sạch. |
| 2 | Cài đặt sạch trên môi trường **Linux / Docker** | **NOT TESTED** *(Chặn)* | Máy hiện tại là Windows, không có Docker hoặc WSL Linux distro. Đã chuẩn bị sẵn `Dockerfile`, `docker-compose.yml`, `.dockerignore`. |
| 3 | Bảo vệ `STORAGE_DIR` & SQLite DB | **PASS** | `GET /storage/db/ai_video_ads_vn.sqlite` trả `403`; allowlist 7 thư mục media; chặn path traversal & symlink; chặn `//api` / `//storage` (`400`). |
| 4 | Mã hóa AES-256-GCM khóa API (cả server & CLI) | **PASS** | Đã tự động nạp cipher mặc định trong `server/db.ts`; 3/3 khóa API lưu dạng `enc:v1:...` trong SQLite và giải mã chính xác cả từ server lẫn CLI độc lập. |
| 5 | Single Admin Auth, chống bypass & CSRF | **PASS** | `401` khi thiếu/giả mạo cookie hoặc token; chặn `/API/`, `//api/`, `/api/settings/`, `..`; chặn CSRF (`Origin` khác miền & `null`); fail-closed `403` từ xa khi production thiếu `ADMIN_PASSWORD`. |
| 6 | Phục hồi queue sau restart & giữ cảnh hoàn tất | **PASS** | Đã kiểm chứng thực tế: dự án treo chuyển sang `loi`, cảnh `hoan-thanh` giữ nguyên file clip, cảnh `dang-tao` chuyển về `cho-xu-ly` sẵn sàng retry; chặn enqueue trùng. |
| 7 | Kết nối AI thực tế (VieNeu, Kling, Gemini 4) | **PASS** *(auth & ping)* | Live check: VieNeu (`707` giọng v4), Kling AI Singapore (`ok`), Gemini 4 (`"Sẵn sàng"`). |
| 8 | Tạo video quảng cáo hoàn chỉnh từ **AI thật** (E2E) | **NOT TESTED** *(Chặn nghiệm thu)* | Chưa kích hoạt sinh clip video trả phí từ Kling Video O1 / Gemini Omni sau bản vá để bảo toàn hạn mức của bạn. |
| 9 | Bảo toàn Logo PNG trong suốt đa khung hình | **PASS** | SHA-256 byte-for-byte khớp; `hasAlpha=true`; 3 khung hình (`start`/`middle`/`end`) đạt **`98.51–98.52%`**, `aspectDev=0.513%` trên cả `9:16`, `16:9`, `1:1`; tự động chặn & xóa MP4 lỗi. |
| 10 | Pipeline Video FFmpeg hoàn chỉnh (`9:16`, `16:9`, `1:1`) | **PASS** | Video 3 cảnh (`9.02s`), codec `h264/yuv420p` + âm thanh `aac`, phụ đề, chuyển cảnh, banner liên hệ `44px`, CTA & logo đều qua kiểm định `ffprobe`. |
| 11 | `npm ci`, `typecheck`, `build`, `test:integrity`, `test:security`, `test:integration` | **PASS** | Toàn bộ 6 bộ kiểm tra đạt `exit code 0`. |
| 12 | Lỗ hổng phụ thuộc (`npm audit`) | **PARTIAL** *(Cần theo dõi)* | 2 cảnh báo `high` cần nâng cấp major (`sharp@0.35.6`, `zod@4.6.7`). |
| 13 | Cấu hình bí mật Production (`.env` máy chủ đích) | **NOT READY** *(Chặn mở public)* | Máy chủ hiện chạy chế độ `local-loopback-only` (chưa đặt `ADMIN_PASSWORD`, `APP_ENCRYPTION_KEY`, HTTPS Reverse Proxy `TRUST_PROXY=1`). |

---

## 2. Điều kiện tối thiểu để chuyển sang `READY FOR PRODUCTION`

Thực hiện nốt **4 bước** sau trước khi mở ứng dụng cho người dùng trên Internet:

1. **Cấu hình môi trường đích (`.env`):** Đặt `ADMIN_PASSWORD` mạnh (`>= 12` ký tự), `APP_ENCRYPTION_KEY` ngẫu nhiên (`openssl rand -hex 32`), `TRUST_PROXY=1`, và đặt sau Reverse Proxy HTTPS (Nginx / Caddy / Cloudflare).
2. **Kiểm chứng Linux / Docker:** Trên máy chủ Linux đích, chạy `npm ci` + `docker compose up -d --build`, kiểm tra `curl http://127.0.0.1:3000/api/health`, xác nhận `LoginGate` trên trình duyệt thật và chặn `403` cho `/storage/db/*`.
3. **Nghiệm thu 1 video AI thật (E2E):** Chủ động chạy 1 dự án ngắn `5s` trên Kling AI hoặc Gemini Omni để xác nhận chất lượng khuôn mặt, sản phẩm, giọng đọc tiếng Việt, phụ đề và logo trên video thực tế.
4. **Lập lịch xử lý `npm audit`:** Đánh giá và nâng cấp `sharp` và `zod` trong nhánh riêng có chạy đầy đủ `npm run test:all` để kiểm tra hồi quy.

---

## 3. Tóm tắt thay đổi mới trong lượt này (chưa push lên GitHub)
- Sửa `server/db.ts`: tự động nạp cipher AES-256-GCM từ `server/crypto.ts` làm mặc định.
- Sửa `server/index.ts`: bổ sung guard trả `400` cho đường dẫn `//` ở đầu (vá triệt để ca `//api/settings` đi vào SPA fallback).
- Thêm `server/tests/productionIntegration.test.ts` và script `npm run test:integration` / cập nhật `test:all` trong `package.json`.
- Cập nhật `TEST_REPORT.md` và tạo `PRODUCTION_READINESS.md`.
