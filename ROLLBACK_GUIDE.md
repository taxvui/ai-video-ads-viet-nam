# HƯỚNG DẪN KHÔI PHỤC (ROLLBACK) – ROLLBACK GUIDE
## Dự án: AI VIDEO ADS VIỆT NAM

---

## 1. Các mốc an toàn hiện có

- **Mốc Git trước toàn bộ đợt nâng cấp Production:** Commit `5a58bcd` (nhánh `main`).
- **Bản sao lưu SQLite trước kiểm toán:** `storage/backups/ai_video_ads_vn_pre_audit_20261219_032232.sqlite`.
- **Bản sao lưu tự động trước Migration v1:** `storage/backups/pre_migration_v1_*.sqlite`.
- **Bản sao lưu thủ công:** `storage/backups/manual_*.sqlite`.

---

## 2. Khôi phục mã nguồn về phiên bản trước

> **Lưu ý:** Không bao giờ chạy lệnh xóa thư mục `storage/`.

```bash
# 1. Dừng máy chủ đang chạy (Ctrl+C hoặc docker compose down)
docker compose down

# 2. Xem danh sách commit
git log --oneline -n 10

# 3. Quay về commit an toàn trên nhánh mới để kiểm tra (không làm mất lịch sử)
git checkout -b rollback-check 5a58bcd

# 4. Cài lại đúng dependencies và build lại giao diện
npm ci
npm run build
```

---

## 3. Khôi phục cơ sở dữ liệu SQLite từ bản sao lưu

```bash
# 1. BẮT BUỘC dừng ứng dụng trước khi ghi đè file SQLite!
# 2. Tạo bản sao tệp DB hiện tại phòng trường hợp cần đối chiếu
cp storage/db/ai_video_ads_vn.sqlite storage/backups/before_restore_$(date +%Y%m%d_%H%M%S).sqlite

# 3. Xóa tệp WAL/SHM cũ đi kèm file DB cũ
rm -f storage/db/ai_video_ads_vn.sqlite-wal storage/db/ai_video_ads_vn.sqlite-shm

# 4. Chép bản backup đã chọn đè lên file DB chính
cp storage/backups/ai_video_ads_vn_pre_audit_20261219_032232.sqlite storage/db/ai_video_ads_vn.sqlite

# 5. Đảm bảo quyền sở hữu đúng (Linux/Docker UID 1000)
chown -R 1000:1000 storage/db

# 6. Kiểm tra toàn vẹn sau khôi phục
npx tsx server/scripts/backupDb.ts
```

> **Lưu ý tương thích khóa API:** Nếu rollback về bản mã nguồn trước `enc:v1:...` (commit `5a58bcd`) mà không restore DB từ `ai_video_ads_vn_pre_audit_*.sqlite`, bản cũ sẽ không giải mã được chuỗi `enc:v1:...`. Vì vậy nếu rollback mã nguồn về `5a58bcd`, **hãy restore đồng thời bản backup DB `pre_audit`** hoặc nhập lại 3 khóa API trong giao diện **Cài đặt tài khoản**.

---

## 4. Khôi phục khi mất khóa mã hóa `APP_ENCRYPTION_KEY` / `master.key`

- Dữ liệu dự án, nhân vật, trang phục, sản phẩm, logo, lịch sử video và các tệp MP4 **KHÔNG bị ảnh hưởng**.
- Chỉ 3 trường khóa API (`geminiApiKey`, `vieneuApiKey`, `klingApiKey`) cần nhập lại tại **Cài đặt tài khoản** sau khi đặt khóa mã hóa mới.

---

## 5. Xử lý khi dự án bị kẹt ở trạng thái đang xử lý

Kể từ bản Production này, chỉ cần khởi động lại máy chủ — `jobQueueManager.recoverStalledProjectsOnStartup()` sẽ tự động chuyển mọi dự án treo (`trong-hang-doi` / `dang-*`) về trạng thái `loi` có nút **Thử lại** mà **không làm mất các phân cảnh đã hoàn tất**.
