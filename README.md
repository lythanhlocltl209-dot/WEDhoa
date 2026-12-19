# Ôn Thi Hóa Học 12 (`WEDhoa`)

Thư viện web tĩnh tra cứu bài giảng video, đề PDF và đáp án chi tiết môn **Hóa học 12** (gồm 4 phân mục: *Hóa Hữu cơ 12*, *Hóa Vô cơ 12*, *Lấy gốc Hữu cơ & Vô cơ*, *Ngân hàng Đề thi & HSG*).

- **Không cần backend hay đăng nhập**, không dùng npm/bundler (Zero-Build Static Site).
- **Tốc độ tải tức thì:** Đọc trực tiếp từ `hoa12.json`, không tải sẵn bất kỳ `<iframe>` bên thứ ba nào cho tới khi bấm xem.
- **Tương thích linh hoạt:** Hoạt động đồng nhất trên root domain Vercel (`https://<project>.vercel.app`), GitHub Pages subpath (`/WEDhoa/`) và máy chủ tĩnh cục bộ.

---

## 1. Hướng dẫn Deploy lên Vercel (Zero-Build)

Dự án đã có sẵn [`vercel.json`](./vercel.json) tối ưu header bảo mật, `Referrer-Policy` cho trình nhúng YouTube/Google Drive và cơ chế kiểm tra mới (`must-revalidate` qua ETag) cho `hoa12.json`.

### Các bước triển khai
1. Đẩy toàn bộ mã nguồn lên GitHub repo `lythanhlocltl209-dot/WEDhoa`.
2. Đăng nhập [Vercel](https://vercel.com/new) → chọn **Add New... → Project** → bấm **Import** tại repo `lythanhlocltl209-dot/WEDhoa`.
3. Tại màn hình **Configure Project**:
   - **Project Name:** Đặt tên gọn dễ nhớ để tạo link `<project-name>.vercel.app` (xem gợi ý bên dưới).
   - **Framework Preset:** `Other` *(Vercel tự nhận qua `vercel.json`)*.
   - **Root Directory:** `./` *(mặc định)*.
   - **Build and Output Settings:** Để trống tất cả (*không cần Build Command, không cần Install Command*).
4. Bấm **Deploy** — quá trình xuất bản hoàn tất trong khoảng **5–10 giây**.

> **Đổi tên link Vercel sau khi deploy:** Vào **Project Settings → General → Project Name** để đổi tên mới (hoặc vào **Settings → Domains** để gán tên miền phụ `*.vercel.app` bất kỳ còn trống).

### Gợi ý tên Project / Link Vercel gọn đẹp
| Tên Project gợi ý | Đường dẫn sau khi deploy | Phong cách |
| :--- | :--- | :--- |
| `onthihoa12` | `https://onthihoa12.vercel.app` | Rõ mục đích, dễ gõ và dễ nhớ nhất cho học sinh |
| `hoahoc12` | `https://hoahoc12.vercel.app` | Ngắn gọn, chính xác tên môn học |
| `luyenthihoa12` | `https://luyenthihoa12.vercel.app` | Nhấn mạnh kho đề thực chiến & luyện thi |
| `thuvienhoa12` | `https://thuvienhoa12.vercel.app` | Mang sắc thái học thuật, lưu trữ tài liệu |
| `hocliethoa12` / `tai-lieu-hoa12` | `https://tai-lieu-hoa12.vercel.app` | Dự phòng đẹp nếu các tên không gạch nối đã có người đặt |

---

## 2. Cập nhật Nội dung Mới (`build_data.py`)

Mỗi khi cập nhật thêm bài giảng hoặc đề mới trong 2 file Excel gốc:

```bash
# Cài đặt thư viện đọc Excel (chỉ cần chạy 1 lần trên máy)
pip install openpyxl

# Sinh lại ./hoa12.json và báo cáo đối soát ./unmatched.txt
python3 build_data.py --pdf "raw_excel/hoa12_pdf.xlsx" --video "raw_excel/hoa12_video.xlsx"

# Kiểm tra tính toàn vẹn dữ liệu & giao diện trước khi đẩy lên GitHub
python3 tests/verify_spec.py

# Đẩy lên GitHub để Vercel tự động cập nhật trong ~5 giây
git add hoa12.json unmatched.txt
git commit -m "chore(data): cap nhat du lieu hoa12.json"
git push
```

Nhờ cấu hình `Cache-Control: public, max-age=0, must-revalidate` trong [`vercel.json`](./vercel.json) kết hợp `fetch(..., { cache: "no-cache" })` trong [`app.js`](./app.js), người học chỉ cần tải lại trang (F5) là nhận ngay bộ bài giảng/đề thi mới nhất mà không bị dính cache cũ.

---

## 3. Thêm Đề Thi / Bộ Luyện Tập Số Hóa (`quizzes/`)

Hệ thống **Làm bài / Phòng thi Native** hiện đã tích hợp **148 đề** (**6.756 câu**, **1.003 ảnh PNG** tại `quizzes/images/`): C1 (30), C2 (21), C3 (15), C4 (11), C5 (17), C6 (10), C7 (8), C8 (2), HK1 (32: 18 đề `hk1` + 14 đề `hk1_2526`), và 2 đề mẫu (`_demo`, `_demo_practice`).

1. Lấy `id` của bài học trong `hoa12.json` (ví dụ `c1_8`, `c2_67`, `c5_174`...).
2. Tạo tệp `quizzes/<lesson_id>.json` theo cấu trúc mẫu của [`quizzes/_demo.json`](./quizzes/_demo.json) (đề thi 3 phần `mode: "exam"`, `scoring_mode: "bgd"`) hoặc [`quizzes/_demo_practice.json`](./quizzes/_demo_practice.json) (bộ luyện chuyên đề `mode: "practice"`, `duration_minutes: null`, `scoring_mode: "scale_10"`). Các phần rỗng sẽ tự động ẩn trên giao diện.
3. Khai báo `<lesson_id>` vào [`quizzes/index.json`](./quizzes/index.json) để nút **`Làm bài` / `Phòng thi`** của bài học đó tự động bật sáng.

---

## 4. Chạy Thử Cục bộ (Local Preview)

```bash
python3 -m http.server 8000
```

Sau đó mở trình duyệt tại cổng `8000` trên máy của bạn để kiểm tra trực tiếp.
