# HƯỚNG DẪN TRIỂN KHAI PRODUCTION – DEPLOYMENT GUIDE
## Dự án: AI VIDEO ADS VIỆT NAM

---

## 1. Yêu cầu hệ thống

- **Node.js:** `>= 22.13` (khuyến nghị **Node 24 LTS** hoặc Node 22 LTS có `node:sqlite` không cần cờ experimental).
- **Hệ điều hành:** Linux (Ubuntu 22.04/24.04 hoặc Debian Bookworm) hoặc Docker.
- **Bộ nhớ RAM:** Tối thiểu `2 GB` (khuyến nghị `4 GB` khi chạy dựng FFmpeg song song).
- **Ổ đĩa:** Tối thiểu `10 GB` trống cho `storage/generated/exports`, `storage/uploads`, `storage/backups`.
- **Phông chữ tiếng Việt (Linux):** `fonts-dejavu-core` và `fonts-noto-core` (đã cài sẵn trong `Dockerfile`).

---

## 2. Triển khai bằng Docker Compose (Khuyến nghị)

1. Sao chép tệp cấu hình môi trường:
   ```bash
   cp .env.example .env
   ```
2. Chỉnh sửa `.env` — **BẮT BUỘC** đặt:
   - `ADMIN_PASSWORD`: mật khẩu quản trị mạnh (`>= 12` ký tự).
   - `APP_ENCRYPTION_KEY`: chuỗi ngẫu nhiên `>= 32` ký tự (tạo bằng `openssl rand -hex 32`).
   - `TRUST_PROXY=1` (nếu đứng sau Nginx / Cloudflare / Caddy).
   - `ALLOWED_ORIGINS=https://ten-mien-cua-ban.vn` (nếu frontend/API khác origin).
3. Đồng bộ `package-lock.json` (nếu có thay đổi `tsx`):
   ```bash
   npm install --package-lock-only
   ```
4. Đảm bảo quyền thư mục dữ liệu trên Linux cho user `node` (UID/GID `1000`):
   ```bash
   mkdir -p storage/db storage/backups
   sudo chown -R 1000:1000 storage
   ```
5. Build và khởi chạy:
   ```bash
   docker compose up -d --build
   ```
6. Kiểm tra sức khỏe:
   ```bash
   curl -fsS http://127.0.0.1:3000/api/health
   ```
   Phản hồi hợp lệ: `"status":"ok"`, `"db":{"ok":true,"journalMode":"wal"}`, `"authRequired":true`.

---

## 3. Triển khai trực tiếp trên Linux (Không dùng Docker)

```bash
# 1. Cài phông tiếng Việt (nếu chưa có)
sudo apt-get update && sudo apt-get install -y ca-certificates fonts-dejavu-core fonts-noto-core

# 2. Tạo tệp .env và điền ADMIN_PASSWORD, APP_ENCRYPTION_KEY
cp .env.example .env

# 3. Cài dependencies và đóng gói giao diện
npm install --package-lock-only
npm ci
npm run build

# 4. Chạy kiểm định trước khi mở dịch vụ
npm run typecheck
npm run test:integrity
npm run test:security

# 5. Khởi chạy Production (hoặc quản lý bằng systemd / pm2)
npm start
```

---

## 4. Cấu hình Reverse Proxy HTTPS (Nginx mẫu)

```nginx
server {
    listen 443 ssl http2;
    server_name ads.example.com;

    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;
        proxy_send_timeout 180s;
    }

    # Chặn dự phòng thêm ở tầng proxy
    location ~* ^/storage/(db|\.secrets|backups|temp|logos/verification|generated/composited_no_logo) {
        deny all;
        return 403;
    }
}
```

---

## 5. Vận hành & Sao lưu định kỳ

- Chạy sao lưu CSDL trực tuyến bất cứ lúc nào:
  ```bash
  npm run backup:db
  ```
- Khuyến nghị thêm cron mỗi ngày lúc 03:00 sáng:
  ```cron
  0 3 * * * cd /path/to/adv && npm run backup:db >> /var/log/ai-ads-backup.log 2>&1
  ```
- **Lưu ý quan trọng:** Luôn sao lưu song song **CSDL (`storage/backups/`)** VÀ **khóa mã hóa (`APP_ENCRYPTION_KEY` hoặc `storage/.secrets/master.key`)**.

---

## 6. Triển khai lên Vercel (Supabase hoặc Turso + Vercel Blob)

Dự án đã có sẵn `vercel.json`, entrypoint đóng gói sẵn `api/index.mjs` (được tạo từ `server/vercelEntry.ts` qua `npm run build` để tránh lỗi ESM `ERR_MODULE_NOT_FOUND`), driver DB kép/ba (`postgres` / `turso` / `sqlite`) và driver lưu trữ (`supabase-storage` / `vercel-blob` / `local`).

### Biến môi trường trên Vercel Project Settings

**Phương án A — Supabase (tự động điền khi gắn Supabase Integration trên Vercel):**
- `POSTGRES_URL` (hoặc `POSTGRES_PRISMA_URL` / `POSTGRES_URL_NON_POOLING` / `DATABASE_URL`)
- `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` (hoặc `SUPABASE_SECRET_KEY`)
- `SUPABASE_STORAGE_BUCKET` (tùy chọn, mặc định `adv-storage`, chế độ Private)

**Phương án B — Turso + Vercel Blob:**
- `TURSO_DATABASE_URL` và `TURSO_AUTH_TOKEN`
- `BLOB_READ_WRITE_TOKEN` (Blob store chế độ Private)

**Biến bảo mật bắt buộc dùng chung:**
- `APP_ENCRYPTION_KEY`: chuỗi ngẫu nhiên >= 32 ký tự để mã hóa AES-256-GCM khóa API.
- `ADMIN_PASSWORD`: mật khẩu quản trị đơn (Single Admin) để bảo vệ `/api/*` công khai.
- `CRON_SECRET`: khuyến nghị >= 16 ký tự để bảo vệ `POST /api/internal/queue/step`.

### Di trú dữ liệu từ máy cục bộ lên Turso + Blob (không xóa dữ liệu gốc)

```bash
# Chạy thử (dry-run)
npm run migrate:vercel

# Thực thi thật sau khi đặt biến môi trường Turso & Blob
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... BLOB_READ_WRITE_TOKEN=... npm run migrate:vercel -- --apply
```

### Kiểm tra sau khi deploy

Mở `https://<ten-mien-vercel>/api/health` — khi cấu hình đúng với Supabase: `"runtime": "vercel-serverless"`, `"vercelReady": true`, `"db": { "driver": "postgres", "persistent": true }`, `"storage": { "driver": "supabase-storage", "persistent": true }`.

> **Lưu ý bảo mật:** Không bao giờ dán hoặc commit `POSTGRES_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY` hay `SUPABASE_JWT_SECRET` vào mã nguồn/chat. Nếu từng lộ, hãy xoay (rotate) ngay trong bảng điều khiển Supabase.
> **Lưu ý giới hạn Vercel:** Mỗi lần gọi hàm chạy tối đa `300s` (Fluid Compute Hobby/Pro). Ghép video dài 60 giây hoặc tác vụ chờ AI kéo dài nhiều phút vẫn phù hợp nhất với máy chủ Docker/VPS (Mục 2–3).
