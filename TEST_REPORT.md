# BÁO CÁO KIỂM THỬ – TEST REPORT
## Dự án: AI VIDEO ADS VIỆT NAM — Vòng Production Fix cuối

**Thời điểm chạy:** 2026-12-19T04:32–04:34Z  
**Môi trường:** Windows / PowerShell 5.1 / Node.js `v26.15.0` / npm `11.21.3` / SQLite WAL  
**Mốc mã nguồn:** `origin/main` = `5988bb0` + các thay đổi cục bộ của vòng này (chưa commit, chưa push).  
**Nguyên tắc:** Chỉ ghi PASS cho bước đã chạy và trả `exit 0`. Bước gọi API thật được bắt buộc chạy bằng `REQUIRE_LIVE_API=1` (không được tự bỏ qua).

---

## 1. Kết quả chạy tuần tự (một lệnh, dừng ngay khi có lỗi)

| Bước | Kết quả | Bằng chứng |
|---|---|---|
| `npm ci` | **PASS** (`EXIT_0`) | `added 230 packages, audited 237 packages in 19s`. `package-lock.json` không thay đổi sau `npm ci` → lockfile đồng bộ với `package.json`. |
| `npm run typecheck` | **PASS** (`EXIT_0`) | `tsc --noEmit`, 0 lỗi. |
| `npm run build` | **PASS** (`EXIT_0`) | 1.646 modules, `index-xzxNwn-r.js` 482.40 kB, 2.52s. |
| `npm run test:integrity` | **PASS** (`EXIT_0`) | 10/10 giọng VieNeu khớp 707 giọng trực tuyến; pipeline FFmpeg 2 giai đoạn; logo đạt 97.04%; MP4 có logo bị biến dạng bị chặn & xóa. |
| `npm run test:security` | **PASS** (`EXIT_0`) | AES-256-GCM, scrypt, path traversal, allowlist `/storage`, magic bytes, khử độc SVG, tách VI/EN, SQLite integrity, HTTP 401/403, cookie HttpOnly. |
| `npm run test:logo-queue` *(mới)* | **PASS** (`EXIT_0`) | Xem mục 2 và 3. |
| `npm run test:integration` | **PASS** (`EXIT_0`) | Khởi động production thật, bảo mật, live API, video 9:16/16:9/1:1 (mục 4). |

---

## 2. Kiểm định logo nhiều khung hình (`server/tests/logoAndQueue.test.ts`)

Nền video động & nhiều chi tiết (`testsrc2`, 720×1280, 4s), logo PNG RGBA 400×160. Hệ thống lấy **5 khung đại diện** (đầu, 25%, giữa, 75%, cuối).

**Phân biệt hai loại kiểm tra:**
- **Tệp nguồn:** SHA-256 phải khớp tuyệt đối từng byte → **PASS**.
- **Logo trên video:** video nén H.264 YUV420p (lossy) nên đánh giá theo dung sai, **không tuyên bố bảo toàn pixel 100%**.

| Ca kiểm thử | Kỳ vọng | Kết quả thực đo |
|---|---|---|
| Ghép đúng tệp gốc, đúng vị trí | Đạt | **PASS** — 5 khung, độ trung thực thấp nhất 97.37% (TB 97.38%), vùng trong suốt 99.13%, lệch màu 3.3/255, tương quan hình dạng 0.9939, lệch vị trí ±0px, lệch tỷ lệ 0.465% |
| Lệch vị trí 6px | Chặn | **BỊ CHẶN ĐÚNG** — trung thực 78.61%, vị trí ±3px (giới hạn dò), hình dạng 0.2644 |
| Đổi màu (xoay sắc độ 120°) | Chặn | **BỊ CHẶN ĐÚNG** — lệch màu 186.6/255 (hình dạng vẫn 0.9872, chứng tỏ chỉ số màu bắt được lỗi mà chỉ số hình dạng không bắt) |
| Mất vùng trong suốt (phủ nền trắng) | Chặn | **BỊ CHẶN ĐÚNG** — vùng trong suốt 62.6%. *Lưu ý: độ trung thực tổng vẫn 91.75%; với cách đo cũ (chỉ trung thực) ca này nằm sát ngưỡng — kiểm tra vùng trong suốt mới là chỉ số bắt lỗi rõ ràng.* |
| Bóp méo hình dạng (ép ngang 65%) | Chặn | **BỊ CHẶN ĐÚNG** — hình dạng 0.4766, trung thực 65.69% |
| Logo biến mất đoạn 1.5–2.6s | Chặn | **BỊ CHẶN ĐÚNG** — khung giữa trung thực 37.69% |

Ngưỡng áp dụng (thống nhất giữa mã nguồn và test): trung bình ≥ 92%, từng khung ≥ 90%, vùng trong suốt ≥ 90%, lệch màu ≤ 12/255, tương quan hình dạng ≥ 0.90, lệch vị trí ≤ 1px, lệch tỷ lệ ≤ sai số làm tròn pixel.

---

## 3. Hàng đợi (`server/tests/logoAndQueue.test.ts`)

*Dùng bộ chạy tác vụ kiểm thử thay cho lời gọi AI để kiểm tra logic hàng đợi mà không tiêu tốn hạn mức. Kết quả này **không** dùng để xác nhận API AI thật.*

| Hạng mục | Kết quả |
|---|---|
| Chống chạy trùng (full / tạo lại 1 cảnh / dựng lại) | **PASS** — cả 3 lời gọi thứ hai đều bị từ chối |
| Timeout tác vụ (`QUEUE_TASK_TIMEOUT_MS=1500`) | **PASS** — tác vụ bị dừng, dự án chuyển `loi` với thông báo "vượt quá thời gian tối đa", cảnh đã xong giữ nguyên, khóa dự án được giải phóng |
| Chính sách tự chạy tiếp | **PASS** — đúng cho: còn lượt/đủ mới, hết lượt, gián đoạn quá lâu, thiếu mốc gián đoạn, tắt công tắc |
| Phục hồi sau restart + tự chạy tiếp thật qua hàng đợi | **PASS** — cảnh xong giữ `hoan-thanh`, cảnh dở về `cho-xu-ly`, tự chạy tiếp đúng 1 lần (`autoResumeCount=1`), lần gián đoạn thứ hai bị bỏ qua do vượt giới hạn |

---

## 4. Kiểm thử tích hợp Production (`server/tests/productionIntegration.test.ts`)

| Hạng mục | Kết quả |
|---|---|
| `npm start` (`startProd.mjs`, `NODE_ENV=production`, `ADMIN_PASSWORD`) → `/api/health` 200, SPA 200, SQLite 403, tắt SIGTERM sạch | **PASS** |
| Tự giải mã khóa API khi import `db.ts` độc lập | **PASS** |
| Bypass xác thực (`/API/`, `//api/`, `/api/settings/`, `..`), cookie/Bearer giả, CSRF (Origin lạ & `null`), fail-closed từ xa | **PASS** |
| Live API: VieNeu (707 giọng), Kling AI Singapore, Gemini 4 (phản hồi thật) | **PASS** *(kiểm tra xác thực/ping, không sinh video)* |
| Ngôn ngữ & độ dài prompt trên 6 cảnh thực tế | **PASS** |
| Video 3 cảnh (clip FFmpeg + âm thanh + phụ đề + chuyển cảnh + banner + CTA + logo) 9:16 / 16:9 / 1:1 | **PASS** — 9.02s, h264/yuv420p + aac, trung thực logo 98.51–98.52%, ≥ 5 khung, không có "100%" trong thông điệp |

---

## 5. Chưa kiểm thử (NOT TESTED)

1. **GitHub Actions CI trên Ubuntu:** đã tạo `.github/workflows/ci.yml` nhưng chưa chạy vì chưa push (theo yêu cầu chờ bạn đồng ý). Đây cũng là bằng chứng Linux duy nhất khả thi — máy hiện tại không có Docker/WSL.
2. **Docker build / `docker compose up` trên Linux.**
3. **Sinh 1 video quảng cáo thật từ Kling Video O1 / Gemini Omni** (tốn hạn mức, chưa được bạn cho phép).
4. **E2E trình duyệt màn hình đăng nhập** trên HTTPS thật.

## 6. Cảnh báo phụ thuộc (`npm audit`)
- `sharp <= 0.35.5-rc.1` (high) — bản sửa `0.35.6` là breaking change.
- `zod < 4.6.6` (high) — bản sửa `4.6.7` là breaking change.
Chưa nâng cấp major theo quy tắc dự án.
