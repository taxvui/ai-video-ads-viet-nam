# BÁO CÁO KIỂM TOÁN TOÀN DIỆN – PRODUCTION AUDIT
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày kiểm toán:** 2026-12-19  
**Điều phối viên:** Agent 0 (Principal Architect / Technical Lead)  
**Nhóm chuyên trách:** Agent 1 (Bảo mật), Agent 3 (Frontend), Agent 4–5 (AI, Prompt & TTS), Agent 6–7 (Logo & Video FFmpeg), Agent 8 (Cơ sở dữ liệu & Hạ tầng), Agent 9 (QA & Tự động hóa).  
**Mốc Git checkpoint trước khi sửa:** `5a58bcd` (nhánh `main`, chưa push lên GitHub theo yêu cầu).  
**Bản sao lưu CSDL trước kiểm toán:** `storage/backups/ai_video_ads_vn_pre_audit_20261219_032232.sqlite`

---

## 1. Kiến trúc tổng thể & Luồng dữ liệu

- **Frontend:** React 19 + TypeScript + Tailwind CSS v4 + Vite 6 (`dist/client`).
- **Backend:** Express 5 + Node.js (`v26.15.0` tại máy trạm; Docker dùng `node:22-bookworm-slim` / khuyến nghị Node 24 LTS) chạy bằng `tsx`.
- **Cơ sở dữ liệu:** `node:sqlite` (`DatabaseSync`, chế độ WAL) tại `storage/db/ai_video_ads_vn.sqlite`.
- **Media & Video Pipeline:** `ffmpeg-static`, `ffprobe-static`, `sharp`, `multer`.
- **Tích hợp AI thực tế:**
  - Google Gemini (`@google/genai`): `gemini-4-hydrogen` (kịch bản & vision), `gemini-3.8-flash-tts`, `gemini-omni-1.2-flash` (`v1beta`), `gemini-3.1-flash-image` (tách sản phẩm).
  - Kling AI Global (`https://api-singapore.klingai.com`): `kling-video-o1` (`/v1/videos/omni-video`), dự phòng `multi-image2video`, `kolors-virtual-try-on`, `image2video`.
  - VieNeu TTS v4 (`https://api.vieneu.io/api/v1`).

---

## 2. Tổng hợp phát hiện theo mức độ ưu tiên

| Mã | Mức độ | Phân hệ | Phát hiện gốc | Trạng thái |
|---|---|---|---|---|
| **SEC-01** | **P0** | Bảo mật / `server/index.ts` | `app.use("/storage", express.static(STORAGE_DIR))` công khai toàn bộ SQLite DB (`GET /storage/db/ai_video_ads_vn.sqlite` trả `HTTP 200`, `274432` bytes). | **ĐÃ SỬA** (`HTTP 403`) |
| **SEC-02** | **P0** | Bảo mật / `server/db.ts` | Khóa API Gemini, Kling, VieNeu lưu dạng plaintext trong bảng `kv_settings`. | **ĐÃ SỬA** (AES-256-GCM `enc:v1:...`) |
| **SEC-03** | **P0** | Bảo mật / `server/index.ts` | Toàn bộ tuyến `/api/*` quản trị, lưu khóa API, xóa dữ liệu, gọi AI không có xác thực/phân quyền. | **ĐÃ SỬA** (Single Admin HttpOnly + `ADMIN_API_TOKEN`, fail-closed khi production) |
| **INF-01** | **P0** | Hạ tầng / `package.json` | Lệnh `"start": " cross-env NODE_ENV=production tsx server/index.ts"` gọi `cross-env` không tồn tại trong dependencies; `tsx` nằm ở `devDependencies`. | **ĐÃ SỬA** (`server/scripts/startProd.mjs` + chuyển `tsx` sang `dependencies`) |
| **SEC-04** | **P1** | Bảo mật / Upload | `multer` không có `fileFilter`, không kiểm tra magic bytes, không khử độc SVG tải lên. | **ĐÃ SỬA** |
| **SEC-05** | **P1** | Bảo mật / HTTP | Thiếu security headers (CSP, `X-Frame-Options`, `nosniff`), thiếu CORS allowlist, thiếu rate limiting, thiếu CSRF check. | **ĐÃ SỬA** |
| **SEC-06** | **P1** | Bảo mật / SSRF & Log | Chưa xác minh HTTPS/host khi tải video từ Google Files URI/Kling CDN; lỗi trả về chưa lọc token/API key. | **ĐÃ SỬA** |
| **BUG-01** | **P1** | Backend / `jobQueueManager.ts` | Bản sửa trước đó vô tình chèn đoạn reset toàn bộ cảnh vào `enqueueSingleScene` và `enqueueRecompose`! | **ĐÃ SỬA** |
| **BUG-02** | **P1** | AI Prompt / `jobQueueManager.ts`, `server/index.ts` | Truyền `sceneActionEn: sc.visualDescriptionVi` gây rò rỉ văn bản tiếng Việt vào prompt tiếng Anh gửi AI video. | **ĐÃ SỬA** (`resolveEnglishSceneAction`) |
| **BUG-03** | **P1** | AI Prompt / `aiScriptService.ts` | `enforceMaxVideoPromptLength` cắt từ đầu xuống cuối có thể làm rơi mất `MOUTH RULE:` và `NO LOGOS:`. | **ĐÃ SỬA** (bảo toàn mệnh đề cuối) |
| **BUG-04** | **P1** | Logo / `logoVaultService.ts` | Kiểm định logo chỉ kiểm tra **1 khung hình duy nhất ở 0.3s** (bỏ lọt lỗi mất/méo logo ở giữa hoặc cuối video). | **ĐÃ SỬA** (3 khung hình + pixel đục) |
| **BUG-05** | **P1** | Backend / Queue & Shutdown | Chưa có phục hồi tác vụ treo sau restart, chưa chặn enqueue trùng dự án, chưa có graceful shutdown & dọn file tạm. | **ĐÃ SỬA** |
| **BUG-06** | **P1** | Video & TTS / Subprocess | Thiếu `timeout` và `maxBuffer` cho `execFileAsync` FFmpeg và `AbortSignal.timeout` cho các cuộc gọi `fetch` VieNeu/Kling; chưa xác thực MP4 đầu ra sau render. | **ĐÃ SỬA** |
| **BUG-07** | **P1** | Database / `server/db.ts` | Thiếu `PRAGMA busy_timeout`, thiếu `schema_migrations`, thiếu index, thiếu backup tự động trước migration. | **ĐÃ SỬA** |
| **FE-01** | **P2** | Frontend / `App.tsx`, `HomeView.tsx`, `HistoryAndEditorView.tsx` | Thiếu `ErrorBoundary`, thiếu `LoginGate`, `HomeView` báo "chưa kết nối" khi chỉ kết nối Kling, lỗi biên tập hiển thị màu xanh lá, thiếu confirm/try-catch khi xóa. | **ĐÃ SỬA** |
| **FE-02** | **P2** | Frontend / Component phụ | Một số lỗi UX nhỏ ở `CharactersView`, `OutfitsView`, `ProductsView`, `LogosView`, `SettingsView`, `VoicesView`, `CreateVideoView`, `TemplatesView` (xem chi tiết mục 3). | **Ghi nhận tồn đọng P2/P3** |

---

## 3. Hạng mục P2/P3 còn tồn đọng (Không chặn Production)

Từ rà soát chỉ đọc của Agent 3:
- `CharactersView.tsx`, `OutfitsView.tsx`, `ProductsView.tsx`, `LogosView.tsx`: bổ sung `try/catch`, hộp thoại xác nhận trước khi xóa và `aria-label` cho nút chỉ có biểu tượng.
- `SettingsView.tsx`: bổ sung input cho `defaultWebsite`, xác nhận trước khi xóa khóa API, tránh hiển thị thông báo thành công ở cả đầu và cuối trang.
- `CreateVideoView.tsx`: thêm cờ `cancelled` cho `useEffect` gọi `draftScriptFromFacts`, thêm `userBrief` vào deps, hiển thị thông báo nếu nhận dạng ảnh sản phẩm lỗi.
- `VoicesView.tsx`: debounce cho `normalizeVietnameseText`.
- `TemplatesView.tsx`: hỗ trợ đóng modal bằng phím `Escape` và bấm ra nền mờ.
- Tinh chỉnh khoảng cách responsive trên màn hình rất nhỏ `< 360px` (`SidebarNav`, `CharactersView`, `OutfitsView`, `ProductsView`, `VoicesView`).

---

## 4. Kết luận sẵn sàng triển khai (Agent 0)

- **Build & Test cục bộ:** **ĐẠT 100%** (`typecheck`, `vite build`, `test:integrity`, `test:security`).
- **Bảo mật P0/P1:** **Đã vá toàn bộ**.
- **Điều kiện vận hành công khai (Internet):** **BẮT BUỘC** đặt `ADMIN_PASSWORD` (và khuyến nghị `APP_ENCRYPTION_KEY`) trong `.env` và chạy sau Reverse Proxy HTTPS (`TRUST_PROXY=1`). Nếu chưa đặt `ADMIN_PASSWORD` ở `NODE_ENV=production`, hệ thống tự động **fail-closed** (`403`) với mọi truy cập từ bên ngoài loopback.
- **Trạng thái kiểm thử dịch vụ bên ngoài trả phí:** Chưa chạy kết xuất video AI trả phí trong đợt audit này để bảo toàn hạn mức tài khoản của bạn.

Xem chi tiết tại [SECURITY_AUDIT.md](SECURITY_AUDIT.md), [PRODUCTION_FIXES.md](PRODUCTION_FIXES.md), [TEST_REPORT.md](TEST_REPORT.md) và [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
