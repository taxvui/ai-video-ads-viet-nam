# ĐÁNH GIÁ SẴN SÀNG PRODUCTION – PRODUCTION READINESS
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày đánh giá:** 2026-12-19T04:35Z  
**Kết luận:** **CHƯA ĐẠT `READY FOR PRODUCTION`** — mã nguồn không còn lỗi nghiêm trọng đã biết và toàn bộ kiểm thử chạy được trên máy hiện tại đều PASS, nhưng còn các kiểm thử bắt buộc **chưa thể chạy** (Linux/CI, video AI thật) và cấu hình môi trường đích chưa có.

---

## 1. Đối chiếu các lỗi được báo trong vòng này

| Lỗi được báo | Trạng thái thực tế khi kiểm tra `origin/main` (`5988bb0`) | Hành động vòng này |
|---|---|---|
| `cross-env` chưa khai báo | **Đã sửa từ trước** — `start` = `node server/scripts/startProd.mjs`, không còn dùng `cross-env` | Xác minh lại: `npm ci` + production start PASS |
| Đồng bộ `package-lock.json` | **Đã đồng bộ** — `npm ci` không làm thay đổi lockfile | Xác minh lại |
| Script `typecheck` | **Đã có** (`tsc --noEmit`) | Xác minh lại |
| Logo chỉ kiểm tra frame 0.3s | Mã nguồn đã kiểm tra 3 khung, nhưng **thiếu** kiểm tra riêng vùng trong suốt, màu, hình dạng, vị trí; và UI/thông điệp vẫn ghi "bảo toàn 100%" | **Đã sửa:** 5 khung đại diện + 5 chỉ số; bỏ mọi tuyên bố "100%" về logo trên video |
| Queue chưa tự retry sau restart | Đã phục hồi trạng thái, nhưng **chưa tự chạy tiếp**, **chưa có timeout tác vụ** | **Đã sửa:** tự chạy tiếp có giới hạn + timeout + hủy tại điểm kiểm tra |
| GitHub Actions CI | **Chưa có** | **Đã thêm** `.github/workflows/ci.yml` (chưa chạy vì chưa push) |

---

## 2. Bảng tiêu chí bắt buộc

| # | Tiêu chí | Trạng thái | Bằng chứng |
|---|---|---|---|
| 1 | `npm ci`, `typecheck`, `build` | **PASS** | Exit 0 (Windows) |
| 2 | `npm ci` + production start trên **Linux** | **NOT TESTED** | Không có Docker/WSL. CI Ubuntu đã chuẩn bị, cần push để chạy |
| 3 | Production startup test | **PASS** | `startProd.mjs`, `NODE_ENV=production` |
| 4 | Security tests | **PASS** | `test:security` + phần bảo mật của `test:integration` |
| 5 | Logo nhiều khung hình (dương tính + âm tính) | **PASS** | 5 khung; 5/5 ca sai lệch bị chặn |
| 6 | Queue: phục hồi, giữ cảnh xong, tự chạy tiếp, chống trùng, giới hạn, timeout | **PASS** | `test:logo-queue` |
| 7 | API thật (VieNeu, Kling, Gemini) | **PASS (xác thực/ping)** | `REQUIRE_LIVE_API=1` |
| 8 | Video quảng cáo hoàn chỉnh **từ AI thật** | **NOT TESTED** | Cần bạn cho phép tiêu tốn hạn mức |
| 9 | Pipeline video 9:16 / 16:9 / 1:1 | **PASS** | Clip FFmpeg, ffprobe xác minh |
| 10 | CI tự động khi push/PR | **CHƯA CHẠY** | File workflow đã có |
| 11 | Cấu hình `.env` môi trường đích (`ADMIN_PASSWORD`, `APP_ENCRYPTION_KEY`, HTTPS, `TRUST_PROXY`) | **CHƯA CÓ** | Máy hiện chạy chế độ chỉ cục bộ |
| 12 | `npm audit` | **2 high** | `sharp`, `zod` cần nâng cấp major |

---

## 3. Cấu hình mới (thêm vào `.env` nếu cần)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `QUEUE_TASK_TIMEOUT_MS` | `5400000` (90 phút) | Thời gian tối đa 1 tác vụ; quá hạn sẽ dừng tại điểm kiểm tra kế tiếp, giữ cảnh đã xong |
| `QUEUE_AUTO_RESUME_ON_RESTART` | `true` | Tự chạy tiếp dự án vừa bị gián đoạn khi máy chủ khởi động lại. Đặt `false` nếu không muốn tự tiêu tốn hạn mức AI |
| `QUEUE_MAX_AUTO_RESUME` | `1` | Số lần tự chạy tiếp tối đa cho mỗi dự án (đặt lại về 0 khi dự án hoàn thành) |
| `QUEUE_AUTO_RESUME_WINDOW_MIN` | `120` | Chỉ tự chạy tiếp nếu bị gián đoạn trong vòng N phút |
| `REQUIRE_LIVE_API` | *(trống)* | Đặt `1` để test tích hợp **bắt buộc** gọi API thật (không cho bỏ qua) |

Lưu ý: tự chạy tiếp chỉ tạo các cảnh còn thiếu, nhưng **vẫn tốn hạn mức AI** cho phần còn lại.

---

## 4. Việc cần làm để đạt `READY FOR PRODUCTION`

1. **Cho phép push** để GitHub Actions chạy trên Ubuntu → bằng chứng `npm ci`/build/test trên Linux.
2. **Chạy 1 video thật ngắn (5s)** trên Kling hoặc Gemini để nghiệm thu khuôn mặt, sản phẩm, giọng đọc, phụ đề, logo.
3. **Cấu hình môi trường đích:** `ADMIN_PASSWORD`, `APP_ENCRYPTION_KEY`, reverse proxy HTTPS, `TRUST_PROXY=1`; kiểm tra màn hình đăng nhập trên trình duyệt.
4. **Lên kế hoạch nâng cấp `sharp` và `zod`** trên nhánh riêng, chạy lại `npm run test:all`.

---

## 5. Tệp thay đổi trong vòng này (chưa commit/push)

- `shared/types.ts` — thêm trường tùy chọn cho báo cáo logo và trạng thái tự chạy tiếp (tương thích ngược)
- `server/services/logoVaultService.ts` — 5 khung đại diện; kiểm tra vùng trong suốt, màu, hình dạng, vị trí; thông điệp tách SHA-256 nguồn và độ trung thực trên video H.264
- `server/services/jobQueueManager.ts` — timeout tác vụ, hủy tại điểm kiểm tra, tự chạy tiếp có giới hạn, giữ trạng thái chờ khi tắt máy chủ
- `server/index.ts` — gọi tự chạy tiếp chỉ khi máy chủ thật khởi động (không chạy trong test)
- `src/components/HomeView.tsx`, `CreateVideoView.tsx`, `LogosView.tsx`, `server/services/videoCompositorService.ts`, `server/tests/verifySystem.ts` — bỏ tuyên bố "100%" về logo
- `server/tests/logoAndQueue.test.ts` *(mới)*, `server/tests/productionIntegration.test.ts`, `package.json` (`test:logo-queue`, `test:all`)
- `.github/workflows/ci.yml` *(mới)*
- `TEST_REPORT.md`, `PRODUCTION_READINESS.md`
