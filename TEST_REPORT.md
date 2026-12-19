# BÁO CÁO KIỂM THỬ TOÀN DIỆN – TEST REPORT
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày cập nhật:** 2026-12-19T04:10Z  
**Môi trường thực thi:** Windows / PowerShell 5.1 / Node.js `v26.15.0` / npm `11.21.3` / SQLite WAL  
**Nguyên tắc:** Chỉ ghi nhận **PASS** cho các bài kiểm thử đã thực sự chạy và đạt `exit code 0`. Phân biệt rõ kiểm thử pipeline FFmpeg thật với kiểm thử sinh video AI trả phí.

---

## 1. Bảng kết quả thực thi lệnh & bộ kiểm thử tự động

| Lệnh / Hạng mục | Kết quả | Bằng chứng đo thực tế |
|---|---|---|
| `npm ci` | **PASS** | Exit `0`, `added 230 packages, and audited 237 packages in 23s`. *(Kèm 2 cảnh báo `npm audit` mức `high` — xem mục 4.)* |
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | Exit `0`, 0 lỗi TypeScript trên `src`, `server`, `shared`, `vite.config.ts`. |
| `npm run build` (`vite build`) | **PASS** | Exit `0`, `1.646` modules, `dist/client/assets/index-CqkrrS6q.css` (`68.87 kB`), `index-LhmVulFQ.js` (`482.28 kB`), `3.38s`. |
| `npm run test:integrity` (`server/tests/verifySystem.ts`) | **PASS** | Exit `0`. `10/10` giọng VieNeu v4 khớp `707` giọng trực tuyến tại `api.vieneu.io`; chuẩn hóa phát âm VN; nhận dạng thời trang; chuẩn hóa Risk Control Kling; không giả lập khi thiếu API; FFmpeg 2 giai đoạn + kiểm định Logo 3 khung hình đạt **`97.04%`**; tự động **chặn & xóa** MP4 bị biến dạng logo. |
| `npm run test:security` (`server/tests/securityAndApi.test.ts`) | **PASS** | Exit `0`. AES-256-GCM roundtrip/idempotent, `scrypt` password hash, `redactSecrets`, allowlist `/storage` & path traversal, magic bytes + SVG sanitizer, tách ngôn ngữ VI/EN + giữ `MOUTH RULE:`/`NO LOGOS:`, SQLite integrity, HTTP `401`/`403`/cookie `HttpOnly; SameSite=Lax`, chặn HTML giả danh PNG. |
| `npm run test:integration` (`server/tests/productionIntegration.test.ts`) | **PASS** | Exit `0` (chi tiết từng phần tại mục 2 & 3 bên dưới). |

---

## 2. Kết quả kiểm thử chuyên sâu theo 7 nhóm nhiệm vụ

### 2.1. `package.json` & Khởi động Production thực tế
- **`cross-env` đã gỡ bỏ:** `"start": "node server/scripts/startProd.mjs"`, `tsx` nằm trong `dependencies` (`^4.19.4`). → **PASS**
- **Khởi động Production (`startProd.mjs`, `PORT=3997`, `NODE_ENV=production`, `ADMIN_PASSWORD=...`):**
  - `GET /api/health` → `200`, `status="ok"`, `nodeEnv="production"`, `authRequired=true`, `db.ok=true`.
  - `GET /` → `200` phục vụ `dist/client/index.html`.
  - `GET /storage/db/ai_video_ads_vn.sqlite` → `403`.
  - Gửi `SIGTERM` → dừng an toàn, không treo tiến trình. → **PASS**
- **Cài đặt sạch trên môi trường Linux / Docker:** **NOT TESTED** *(máy hiện tại là Windows, không cài Docker và không có bản phân phối WSL Linux)*.

### 2.2. Kiểm toán bảo mật & Sửa lỗi phát hiện mới
- **Tự động nạp cipher AES-256-GCM trong `server/db.ts`:** Đã sửa dứt điểm lỗi `PARTIAL` ở lượt audit trước — standalone CLI script gọi `getServerConfig()` không cần qua `createAppServer()` vẫn tự giải mã `enc:v1:...` chính xác. → **PASS**
- **Phát hiện & vá ngay trong lượt kiểm thử này (`//api/settings`):** Trước khi vá, `GET //api/settings` đi qua SPA fallback trả `200 text/html` (không lộ JSON nhưng gây lệch chuẩn hóa URL trước reverse proxy). Đã bổ sung middleware chặn `req.url.startsWith("//")` trả **`400`** ngay đầu pipeline trong `server/index.ts`. → **PASS** (đã xác nhận lại qua `test:integration` + `test:security`).
- **Auth bypass & CSRF:**
  - `/api/settings`, `/API/settings`, `//api/settings`, `/api/settings/`, `/api/health/../settings`, `/api/bootstrap`, `/api/projects` khi chưa đăng nhập → không đường dẫn nào trả `200`. → **PASS**
  - Cookie giả mạo, Bearer token giả mạo → `401`. → **PASS**
  - `PUT /api/settings` có cookie hợp lệ nhưng `Origin: https://evil.example` hoặc `Origin: null` → `403`. → **PASS**
  - `NODE_ENV=production` không có `ADMIN_PASSWORD` + `TRUST_PROXY=1` + `X-Forwarded-For: 203.0.113.10` → fail-closed **`403`**. → **PASS**
- **Không lộ secrets:** Quét phản hồi `/api/health`, `/api/bootstrap`, `/api/settings` không chứa plaintext key của Gemini/VieNeu/Kling. → **PASS**

### 2.3. Phục hồi Queue sau restart
- Tạo dự án tạm `prj-int-recovery-test` ở trạng thái `dang-tao-canh-video` (`Cảnh 1: hoan-thanh` có file clip thật, `Cảnh 2: dang-tao`), gọi `jobQueueManager.recoverStalledProjectsOnStartup()`:
  - Dự án chuyển sang `loi` kèm thông điệp hướng dẫn thử lại.
  - `Cảnh 1` **giữ nguyên `hoan-thanh`** và đường dẫn clip gốc không mất.
  - `Cảnh 2` chuyển về `cho-xu-ly` sẵn sàng retry.
  - Hàm `isProjectQueuedOrActive` và guard chặn enqueue trùng hoạt động đúng; dự án tạm đã dọn sạch sau kiểm thử. → **PASS**

### 2.4. Kiểm tra API AI thực tế & Prompt
- **VieNeu TTS v4 (`api.vieneu.io`):** Live check không tốn credit → **PASS** (`707` giọng v4).
- **Kling AI Singapore (`api-singapore.klingai.com`):** Live check không tốn credit → **PASS**.
- **Google Gemini 4 (`gemini-4-hydrogen`):** Live ping 2 từ `"Sẵn sàng"` (chi phí cực nhỏ) → **PASS** (phản hồi thực: `"Sẵn sàng"`).
- **Kiểm tra ngôn ngữ prompt trên 6 cảnh thực tế trong SQLite:** Toàn bộ `<= 2.400` ký tự; `resolveEnglishSceneAction` không trả tiếng Việt có dấu. → **PASS**
- **Tạo clip video AI trả phí thật (Kling Video O1 / Gemini Omni) & TTS lồng tiếng thực tế:** **NOT TESTED** *(không tự động gọi sinh video/audio tốn credit của người dùng)*.

### 2.5. Kiểm tra Logo PNG nền trong suốt (RGBA)
- Tạo logo PNG `400×160` (`2.5:1`) nền trong suốt thực tế, đăng ký qua `registerOriginalLogo`:
  - `SHA-256` file gốc trùng khớp byte-for-byte (`1c1a65be656bc4fd...`).
  - `hasAlpha = true`.
  - Kiểm tra sau FFmpeg overlay trên cả **3 tỷ lệ khung hình** qua **3 frame** (`start`, `middle`, `end`) và chỉ số `opaqueScore`:
    - `9:16` (`1080×1920`): `logoFidelity = 98.52%`, `aspectRatioDeviation = 0.513%`, `withinFrameBounds = true`.
    - `16:9` (`1920×1080`): `logoFidelity = 98.51%`, `aspectRatioDeviation = 0.513%`, `withinFrameBounds = true`.
    - `1:1` (`1080×1080`): `logoFidelity = 98.52%`, `aspectRatioDeviation = 0.513%`, `withinFrameBounds = true`.
  - → **PASS**

### 2.6. Kiểm tra Pipeline Video Quảng Cáo hoàn chỉnh 3 cảnh (9s)
*(Lưu ý minh bạch: sử dụng 3 clip kiểm thử FFmpeg có sẵn hình + âm tần số thật, không phải video sinh từ AI trả phí, để kiểm định thực tế toàn bộ pipeline hậu kỳ, phụ đề, nhạc nền, chuyển cảnh, banner liên hệ, nút CTA và logo overlay.)*
- **`tiktok-9-16` (`1080×1920`):** `dur=9.02s`, `h264/yuv420p`, `aac`, `logoFidelity=98.52%` → **PASS**
- **`youtube-16-9` (`1920×1080`):** `dur=9.02s`, `h264/yuv420p`, `aac`, `logoFidelity=98.51%` → **PASS**
- **`facebook-feed-1-1` (`1080×1080`):** `dur=9.02s`, `h264/yuv420p`, `aac`, `logoFidelity=98.52%` → **PASS**

---

## 3. Các hạng mục `NOT TESTED`
1. Cài đặt sạch & chạy `docker compose up --build` trên máy chủ **Linux** thực tế (không có Docker/WSL trên máy hiện tại).
2. Sinh clip video quảng cáo thật bằng **Kling Video O1 / Gemini Omni** (tránh tốn credit).
3. Kiểm thử trình duyệt E2E màn hình `LoginGate` khi bật `ADMIN_PASSWORD` trên máy chủ HTTPS thật.

---

## 4. Cảnh báo bảo mật thư viện (`npm audit`)
- `sharp <= 0.35.5-rc.1` (**high** — kế thừa từ `libvips`/`libheif`/`librsvg`; fix đề xuất `sharp@0.35.6`, **breaking change**).
- `zod < 4.6.6` (**high** — nguy cơ tiêu thụ bộ nhớ với collection cực lớn; fix đề xuất `zod@4.6.7`, **breaking change**).
- *Chưa tự nâng cấp major theo quy tắc bảo vệ dự án; cần lập kế hoạch nâng cấp riêng kèm kiểm thử hồi quy.*
