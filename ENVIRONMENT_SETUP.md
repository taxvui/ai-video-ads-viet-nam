# HƯỚNG DẪN CẤU HÌNH BIẾN MÔI TRƯỜNG – ENVIRONMENT SETUP
## Dự án: AI VIDEO ADS VIỆT NAM

Sao chép `.env.example` thành `.env` (tệp `.env` đã nằm trong `.gitignore`, **TUYỆT ĐỐI KHÔNG** commit lên Git).

---

## Bảng biến môi trường

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `PORT` | Không | `3000` | Cổng lắng nghe HTTP của máy chủ Express. |
| `NODE_ENV` | Khuyến nghị | `development` (`production` khi chạy `npm start` / Docker) | Chế độ vận hành. Khi `production`, kích hoạt CSP nghiêm ngặt, HSTS, cookie `Secure`, và **fail-closed `403`** với truy cập từ xa nếu thiếu `ADMIN_PASSWORD`. |
| `TRUST_PROXY` | Khi dùng proxy | `0` | Đặt `1` hoặc `true` nếu chạy sau Nginx / Cloudflare / Caddy để Express nhận đúng `req.ip` và `req.secure` (HTTPS). |
| `ADMIN_PASSWORD` | **Bắt buộc khi mở public** | *(trống)* | Mật khẩu đăng nhập chế độ Single Admin. Có thể nhập plaintext (máy chủ băm `scrypt` trong bộ nhớ khi khởi động) hoặc chuỗi băm sẵn `scrypt:v1:...`. Nếu để trống, chỉ cho phép truy cập từ `localhost` (loopback) hoặc bằng `ADMIN_API_TOKEN`. |
| `ADMIN_API_TOKEN` | Không | *(trống)* | Token Bearer dành cho tự động hóa/CI/giám sát gọi `/api/*` không cần cookie. So sánh bằng `timingSafeEqual`. |
| `APP_ENCRYPTION_KEY` | Khuyến nghị Production | Tự tạo tệp `storage/.secrets/master.key` | Khóa gốc dùng dẫn xuất AES-256-GCM để mã hóa các khóa API lưu trong SQLite. Nên dùng chuỗi ngẫu nhiên `>= 32` ký tự (`openssl rand -hex 32`). **Không thay đổi khóa này khi đang có dữ liệu mã hóa** nếu chưa có phương án giải mã/mã hóa lại. |
| `ALLOWED_ORIGINS` | Không | *(trống = same-origin)* | Danh sách origin CORS hợp lệ, phân tách bởi dấu phẩy (VD: `https://app.example.com,https://admin.example.com`). |
| `GEMINI_API_KEY` | Không *(có thể nhập trên UI)* | *(trống)* | Khóa dự phòng từ biến môi trường nếu chưa lưu trong SQLite (`Cài đặt tài khoản`). Dùng cho Gemini 4, Gemini 3.8 TTS, Gemini Omni 1.2 Flash. |
| `VIENEU_API_KEY` | Không *(có thể nhập trên UI)* | *(trống)* | Khóa API VieNeu TTS v4 (`https://www.vieneu.io` / `https://api.vieneu.io/api/v1`). |
| `KLING_API_KEY` | Không *(có thể nhập trên UI)* | *(trống)* | Khóa API dùng chung Kling AI (`https://api-singapore.klingai.com`, chỉ 1 khóa Bearer, không cần Access/Secret Key). |

---

## Thứ tự ưu tiên tải khóa API

1. Khóa đã lưu & mã hóa trong bảng `kv_settings` (nhập qua trang **Cài đặt tài khoản**).
2. Nếu trống, fallback sang biến môi trường (`GEMINI_API_KEY`, `VIENEU_API_KEY`, `KLING_API_KEY`).

## Quy tắc an toàn khi chuyển đổi khóa mã hóa

- Trong lần chạy đầu tiên với bản nâng cấp mới, máy chủ đã tự động mã hóa toàn bộ khóa plaintext cũ bằng khóa tại `storage/.secrets/master.key`.
- Nếu muốn chuyển sang đặt `APP_ENCRYPTION_KEY` mới trên máy chủ Production khác: nhập lại 3 khóa API trên giao diện **Cài đặt tài khoản** (hoặc dùng biến môi trường trực tiếp).
