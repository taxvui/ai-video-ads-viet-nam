# BÁO CÁO BẢO MẬT – SECURITY AUDIT
## Dự án: AI VIDEO ADS VIỆT NAM

**Ngày đánh giá:** 2026-12-19  
**Phụ trách:** Agent 1 (Security Engineer) & Agent 0 (Orchestrator)

---

## 1. Kiểm tra lịch sử Git & rò rỉ khóa API

- **Kiểm tra:** `git log --all --full-history --stat -- "storage/*" ".env"`
- **Kết quả:** **Không có tệp `storage/` hoặc `.env` nào từng bị commit lên Git/GitHub.**
- **Khuyến nghị thêm:** Vì trước đợt vá này cổng cục bộ `http://localhost:3000/storage/db/ai_video_ads_vn.sqlite` từng phục vụ công khai (`HTTP 200`), **nếu máy chủ này từng được mở ra mạng LAN hoặc Internet trước ngày 2026-12-19**, hãy xoay vòng (rotate) lại 3 khóa API Gemini, Kling AI và VieNeu. Nếu chỉ chạy nội bộ trên máy cá nhân, rủi ro lộ ra ngoài là thấp nhưng xoay khóa định kỳ vẫn là thực hành tốt nhất.

---

## 2. Bảng đối chiếu hạng mục bảo mật

| Hạng mục | Trước khi sửa | Sau khi sửa | Trạng thái |
|---|---|---|---|
| **Truy cập `STORAGE_DIR`** | Công khai toàn bộ (`HTTP 200` tải được SQLite DB) | Allowlist 7 thư mục media an toàn; chặn cứng `db`, `.secrets`, `backups`, `temp`, `logos/verification`, `generated/composited_no_logo`, `*.sqlite*`, `*.db*`, `*.key`, `*.env`, `*.pem` (`HTTP 403`) | **ĐÃ VÁ & TEST PASS** |
| **Lưu trữ API Key** | Plaintext trong SQLite | Mã hóa **AES-256-GCM** (`enc:v1:...`), khóa từ `APP_ENCRYPTION_KEY` hoặc `storage/.secrets/master.key` (`0o600`) | **ĐÃ VÁ & TEST PASS** |
| **Xác thực (Auth)** | Không có | Single Admin (`ADMIN_PASSWORD`, `scrypt` + `timingSafeEqual`), phiên `HttpOnly; SameSite=Lax` (+ `Secure` HTTPS), hỗ trợ `ADMIN_API_TOKEN`, fail-closed `403` từ xa khi production thiếu mật khẩu | **ĐÃ VÁ & TEST PASS** |
| **Phân quyền (AuthZ)** | Không có | Toàn bộ `/api/*` (trừ `/api/health`, `/api/auth/*`) được bảo vệ bởi `requireAuthMiddleware` | **ĐÃ VÁ & TEST PASS** |
| **Chống CSRF** | Không có | Kiểm tra `Origin` / `Referer` / `Sec-Fetch-Site` cho các yêu cầu ghi xác thực bằng cookie; chặn `Origin: null` | **ĐÃ VÁ** |
| **Security Headers** | Mặc định Express (`X-Powered-By: Express`) | Tắt `X-Powered-By`; thêm `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `COOP`, `Permissions-Policy`, `CSP`, `HSTS` (production HTTPS) | **ĐÃ VÁ & TEST PASS** |
| **CORS** | Không cấu hình | Chỉ cho phép same-origin hoặc danh sách trong `ALLOWED_ORIGINS` (không dùng `*` với credentials) | **ĐÃ VÁ** |
| **Rate Limiting** | Không có | Sliding-window in-memory có `.unref()`: General API (`180/p`), AI (`30/p`), Test Key (`15/p`), Login brute-force (`10 lỗi/15p`) | **ĐÃ VÁ** |
| **Path Traversal** | Phụ thuộc `express.static` | `resolveSafeStoragePath`: chặn `..`, null byte, multi-pass URL encoding (`%2e%2e`, `%252e`), đường dẫn tuyệt đối/UNC/ổ đĩa Windows, và thoát symlink qua `realpathSync` | **ĐÃ VÁ & TEST PASS** |
| **Upload File độc hại** | `multer` không filter | `createSafeImageFileFilter` + kiểm tra **magic bytes** thực tế (từ chối HTML/script/EXE giả danh ảnh) + `sanitizeSvgBuffer` + `assertSafeSvgContent` + cô lập CSP `sandbox` khi phục vụ SVG | **ĐÃ VÁ & TEST PASS** |
| **SQL Injection** | Dùng prepared statements | Tiếp tục giữ 100% prepared statements; `backupDatabase` thoát ký tự `'` và làm sạch label | **AN TOÀN** |
| **XSS / SVG Injection** | `escapeXml` chưa lọc control chars | `stripInvalidXmlChars` + `escapeXml` + React escape mặc định + CSP | **ĐÃ VÁ** |
| **SSRF** | Chưa khóa domain khi tải video fallback | Chỉ cho phép HTTPS `*.googleapis.com` cho Gemini Files download; bắt buộc HTTPS cho Kling CDN; host API cố định (`api.vieneu.io`, `api-singapore.klingai.com`) | **ĐÃ VÁ** |
| **Command Injection / FFmpeg** | `execFile` (tốt, không qua shell), nhưng thiếu sanitize filter & timeout | Tiếp tục dùng 100% `execFile` + `clampFinite`/`clampEvenInt`/`sanitizeHexColor`/`sanitizeFileToken` + `timeout` & `maxBuffer` | **ĐÃ VÁ** |
| **Rò rỉ khóa trong Log/Error** | Một số lỗi trả thẳng text từ upstream | `redactSecrets` / `sanitizeProviderErrorMessage` / `sanitizeApiErrorText` che `AIza...`, `vn_sk_...`, `Bearer ...`, JWT trên lỗi trả về & log | **ĐÃ VÁ & TEST PASS** |

---

## 3. Lưu ý triển khai bảo mật bắt buộc

1. **Đặt `ADMIN_PASSWORD` mạnh** (tối thiểu 12 ký tự) trước khi mở cổng ứng dụng ra ngoài `localhost`. Có thể dùng dạng băm `scrypt:v1:...`.
2. **Đặt `APP_ENCRYPTION_KEY`** ngẫu nhiên (`>= 32` ký tự) và **lưu trữ bản sao ngoại tuyến** — nếu mất cả `APP_ENCRYPTION_KEY` lẫn `storage/.secrets/master.key`, các khóa API đã mã hóa trong SQLite sẽ không giải mã được (phải nhập lại).
3. **Bật HTTPS** qua Reverse Proxy (Nginx / Cloudflare / Caddy) và đặt `TRUST_PROXY=1`.
4. **Giới hạn cổng Docker**: `docker-compose.yml` mặc định chỉ bind `127.0.0.1:3000:3000`.
5. **Chế độ Multi-Tenant:** Hệ thống hiện thiết kế theo mô hình **Single Admin** đúng phạm vi dự án (chưa tách dữ liệu nhiều khách hàng độc lập).
