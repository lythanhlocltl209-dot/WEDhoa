# Living Spec — Web Tĩnh Ôn Thi Hóa Học 12 (`WEDhoa`)

Tài liệu đặc tả sống (**Living Spec** theo chuẩn **Spec-Driven Pro**), phản ánh chính xác kiến trúc, hợp đồng dữ liệu và bộ kiểm thử của phiên bản đang chạy.

---

## 1. Kiến trúc & Phạm vi Hệ thống

- **Loại ứng dụng:** Web tĩnh thuần (`HTML5` + `Vanilla CSS` + `ES Module JS`), không backend, không đăng nhập, không bước build JS/CSS.
- **Bộ nhận diện:** Tông xanh dương học thuật (`--blue-primary: #1557AD`, `--blue-ink: #0D2544`), tiêu đề sử dụng phông **Noto Serif**, văn bản giao diện sử dụng **Be Vietnam Pro**.
- **Nguồn dữ liệu duy nhất:** Đọc trực tiếp từ `./hoa12.json` (tự động fallback sang `./data/hoa12.json`), phân giải theo `import.meta.url` (tương thích cả root domain Vercel lẫn subpath) với chế độ `cache: "no-cache"` kết hợp header `must-revalidate` để luôn nhận nội dung mới ngay sau khi chạy `build_data.py`.

### Cấu trúc thư mục
```text
WEDhoa/
├── index.html          # Khung giao diện ngữ nghĩa HTML5, thanh 4 tab, <search>, <dialog>
├── styles.css          # Design tokens xanh dương, Noto Serif, responsive Mobile & Desktop
├── app.js              # Tải hoa12.json (import.meta.url), tìm kiếm không dấu, lọc, modal
├── vercel.json         # Cấu hình Vercel zero-build, Cache-Control ETag & clean fallback
├── README.md           # Hướng dẫn deploy Vercel zero-build & quy trình cập nhật dữ liệu
├── build_data.py       # Script gộp 2 file Excel gốc thành ./hoa12.json & ./unmatched.txt
├── hoa12.json          # Dữ liệu học liệu (hiện có 506 bài/đề, 29 chuyên đề, 4 tab)
├── unmatched.txt       # Báo cáo đối soát dữ liệu tự động từ build_data.py
├── SPEC.md             # Tài liệu Living Spec này
└── tests/
    └── verify_spec.py  # Bộ kiểm thử tự động khóa chặt Test Lock (TL-01 -> TL-08)
```

---

## 2. Hợp đồng Dữ liệu (`hoa12.json`)

Web tự động dựng giao diện từ cấu trúc JSON do `build_data.py` xuất ra (không hardcode số bài hay danh sách mục):

- `generated_at` (`string`): Thời điểm sinh dữ liệu ISO-8601 (hiển thị tại chân trang).
- `stats` (`object`): `total_sections`, `total_lessons`, `total_with_youtube`, `total_with_exam_pdf`, `total_with_answer_pdf`, `total_priority`.
- `tabs[]` (`array`): Danh sách phân mục (`id`, `label`, `description`).
- `sections[]` (`array`): Danh sách chuyên đề (`id`, `tab`, `title`, `order`, `chapter_doc`, `stats`, `lessons[]`).
  - Mỗi phần tử trong `lessons[]` gồm: `id`, `section`, `stt`, `title`, `priority`, `is_relearn`, `note` (tùy chọn), `youtube_id`, `youtube_url`, `youtube_embed`, `exam_pdf`, `answer_pdf`, `chapter_doc`.
  - Nếu bài học chưa có bất kỳ liên kết tài liệu nào, giao diện tự động hiển thị nhãn `"Đang cập nhật"`.

---

## 3. Quy trình Cập nhật Nội dung Mới

Khi có file Excel bài giảng hoặc đề thi mới:

```bash
# Cách 1: Đặt 2 file Excel vào thư mục mặc định raw_excel/ rồi chạy:
python3 build_data.py

# Cách 2: Chỉ định đường dẫn file Excel bất kỳ (mặc định xuất ra ./hoa12.json):
python3 build_data.py --pdf "duong_dan/hoa12_pdf.xlsx" --video "duong_dan/hoa12_video.xlsx"
```

Sau khi lệnh chạy xong và ghi đè `hoa12.json`, chỉ cần tải lại trang web (hoặc `git commit && git push` lên GitHub Pages / hosting tĩnh) là toàn bộ bài mới, thống kê và chuyên đề được cập nhật tự động.

---

## 4. Kiểm thử Nghiệm thu (Test Lock)

Mọi chỉnh sửa sau này phải vượt qua bộ kiểm thử khóa đặc tả:

```bash
python3 tests/verify_spec.py
```

Các chốt kiểm tra đã khóa (`TL-01` → `TL-08`):
- **TL-01:** Tính toàn vẹn `hoa12.json` (khớp số lượng tab, chuyên đề, tổng bài học và bài ưu tiên).
- **TL-02:** Không nhúng sẵn `src` trên `<iframe>` khi khởi tải trang; đảm bảo cấu hình `Noto Serif` và biến màu xanh dương.
- **TL-03:** Điều hướng đủ 4 tab (`huu_co`, `vo_co`, `lay_goc`, `de_thi`) và mục lục 29 chuyên đề.
- **TL-04:** Tìm kiếm tiếng Việt không dấu/có dấu và bộ lọc nhanh (`Ưu tiên học lại`, `Có Video`, `Đề PDF`, `Đáp án`, gộp kết quả trên cả 4 tab).
- **TL-05:** Hộp thoại `<dialog closedby="any">` xem trực tiếp Video/PDF, chuyển đổi nhanh giữa Video ↔ Đề ↔ Đáp án trong cùng bài, tự xóa `iframe.src` ngay khi đóng.
- **TL-06:** Hiển thị trạng thái `"Đang cập nhật"` an toàn cho các bài chưa có link; `--out-dir` mặc định của `build_data.py` trỏ về `"."`.
- **TL-07:** Chuẩn responsive không tràn ngang (`minmax(0, 1fr)` + `min-width: 0`) trên cả màn hình điện thoại (`375x812`) và máy tính (`1280x800`).
- **TL-08:** Chuẩn bị deploy Vercel zero-build (`vercel.json` không cần `package.json`, `Cache-Control: max-age=0, must-revalidate` cho `hoa12.json`, `Referrer-Policy` cho trình nhúng, rewrite fallback sạch không đè tệp tĩnh, và phân giải URL tương đối an toàn trên cả root domain lẫn subpath).
