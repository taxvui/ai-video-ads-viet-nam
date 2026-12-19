# AI VIDEO ADS VIỆT NAM

> **Slogan:** *Sáng tạo video quảng cáo chuyên nghiệp chỉ trong vài phút.*

Nền tảng AI chuyên tạo video quảng cáo sản phẩm, dịch vụ và thương hiệu dành riêng cho thị trường Việt Nam. Toàn bộ giao diện, điều hướng, hướng dẫn, kịch bản, phụ đề, giọng đọc và trình biên tập hậu kỳ đều sử dụng **100% tiếng Việt**.

---

## 1. Các Phân Hệ Chính

1. **Trang chủ**: Tổng quan hệ thống, trạng thái kết nối API thực tế, mẫu quảng cáo nổi bật và nút chính **TẠO VIDEO QUẢNG CÁO NGAY**.
2. **Tạo video mới**:
   - **Chế độ Tạo Video Nhanh (6 bước)**: Tải ảnh sản phẩm → Tải logo gốc (nếu có) → Chọn mẫu quảng cáo → Chọn giọng đọc tiếng Việt → Nhập mô tả ngắn → Nhấn **TẠO VIDEO QUẢNG CÁO NGAY**.
   - **Quy trình Chuyên Sâu (12 bước)**: Tùy chỉnh chi tiết nhân vật, biểu cảm, trang phục, sản phẩm, logo, kịch bản AI, giọng đọc, góc quay, hiệu ứng và phân cảnh.
3. **Thư viện nhân vật AI**: Đầy đủ 8 nhóm nhân vật Việt Nam, tải ảnh chân dung tham chiếu, lưu yêu thích và **khóa ổn định khuôn mặt** giữa các cảnh.
4. **Thư viện trang phục**: Đầy đủ 10 nhóm trang phục, lưu theo bộ sưu tập và khóa đồng nhất trang phục xuyên suốt video.
5. **Quản lý sản phẩm & thương hiệu**: Tải lên ảnh sản phẩm, bao bì, cửa hàng, không gian kinh doanh, tham chiếu quảng cáo cùng 9 trường thông tin sản phẩm thực tế.
6. **Quản lý logo – Chế độ Bảo Toàn Logo Tuyệt Đối**:
   - Tách biệt hoàn toàn khỏi hệ thống tạo video AI (AI không vẽ hoặc tái tạo logo).
   - Lưu tệp gốc độc lập (hỗ trợ PNG trong suốt, SVG, WebP, JPG), ghi nhận mã băm `SHA-256`, kênh trong suốt và khóa cứng tỷ lệ rộng × cao.
   - Chèn trực tiếp lên video sau khi AI tạo xong bằng lớp đồ họa riêng biệt (FFmpeg Lanczos RGBA).
   - Cổng kiểm định sau dựng đối chiếu `SHA-256`, tỷ lệ khung, biên hiển thị và độ trung thực điểm ảnh — **tự động chặn xuất nếu phát hiện sai lệch hoặc biến dạng**.
7. **Kho mẫu quảng cáo**: 23 mẫu video quảng cáo chuyên sâu chia thành 5 nhóm ngành (Đồ uống, Mỹ phẩm, Thời trang, Nhà hàng & dịch vụ, Quảng cáo tổng hợp).
8. **Hệ thống giọng đọc tiếng Việt**: 10 giọng đọc 3 miền (**mặc định Nữ miền Bắc**), tự động chuẩn hóa giá tiền (`199k`, `1.250.000đ`), đơn vị đo lường (`50ml`, `500g`, `%`), phiên âm tên thương hiệu và nghe thử trực tiếp.
9. **Lịch sử tạo video & Trình biên tập hậu kỳ**: Hàng đợi xử lý tác vụ, tự động thử lại khi lỗi, **tạo lại từng cảnh riêng biệt**, cắt ghép cảnh, sửa phụ đề, đổi nhạc nền, chỉnh vị trí/kích thước logo khóa tỷ lệ, thêm thông tin liên hệ & nút kêu gọi hành động.
10. **Video đã xuất**: Xuất đa nền tảng cho **TikTok (9:16)**, **Facebook (9:16, 4:5, 1:1)**, **Instagram (9:16)**, **YouTube (16:9, 9:16)** với thời lượng `5s, 10s, 15s, 30s, 60s` không bóp méo hình ảnh.
11. **Cài đặt tài khoản**: Lưu khóa API bảo mật tại máy chủ cho **VieNeu TTS v4** (`https://www.vieneu.io` / `https://api.vieneu.io/api/v1`), **Kling AI Video dùng chung 1 Khóa API** (`https://api-singapore.klingai.com`) và **Google Gemini AI** (`gemini-omni-1.2-flash`, `gemini-3.8-flash-tts`, `gemini-4-hydrogen`).

---

## 2. Hướng Dẫn Chạy Ứng Dụng

```powershell
# Cài đặt thư viện
npm install

# Khởi chạy máy chủ & giao diện tại http://localhost:3000
npm run dev

# Chạy kiểm định hệ thống & cổng bảo toàn Logo gốc
npm run test:integrity

# Đóng gói bản giao diện sản xuất
npm run build
```

Sau khi mở `http://localhost:3000`, truy cập phân hệ **Cài đặt tài khoản** để nhập khóa API máy chủ (`VIENEU_API_KEY`, `KLING_API_KEY`, hoặc `GEMINI_API_KEY`) và kiểm tra kết nối trực tiếp.
