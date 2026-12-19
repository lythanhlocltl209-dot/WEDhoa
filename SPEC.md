# Living Spec — Web Tĩnh Ôn Thi Hóa Học 12 (`WEDhoa`)

Tài liệu đặc tả sống (**Living Spec** theo chuẩn **Spec-Driven Pro**), phản ánh chính xác kiến trúc, hợp đồng dữ liệu và bộ kiểm thử của phiên bản đang chạy.

---

## 1. Kiến trúc & Phạm vi Hệ thống

- **Loại ứng dụng:** Web tĩnh thuần (`HTML5` + `Vanilla CSS` + `ES Module JS` + **KaTeX CDN**), không backend, không đăng nhập, không bước build JS/CSS (Zero-Build).
- **Bộ nhận diện:** Tông xanh dương học thuật (`--blue-primary: #1557AD`, `--blue-ink: #0D2544`), tiêu đề sử dụng phông **Noto Serif**, văn bản giao diện sử dụng **Be Vietnam Pro**.
- **Hai nguồn dữ liệu tĩnh độc lập:**
  1. **Danh mục khóa học & đề PDF/Video:** `./hoa12.json` (fallback `./data/hoa12.json`), sinh tự động từ `python3 build_data.py`.
  2. **Kho câu hỏi số hóa Phòng thi & Luyện tập Native:** `./quizzes/index.json` + `./quizzes/<lesson_id>.json`, phân giải qua `import.meta.url` (tương thích cả root domain Vercel lẫn subpath GitHub Pages).

### Cấu trúc thư mục
```text
WEDhoa/
├── index.html              # Giao diện chính, KaTeX CDN, <search>, <dialog> Xem bài & Phòng thi
├── styles.css              # Design tokens xanh dương, Noto Serif, responsive trang chủ
├── quiz.css                # Giao diện Phòng thi Native 2 cột, thẻ câu hỏi 4 loại & Mobile Drawer
├── app.js                  # Tải hoa12.json, tìm kiếm tiếng Việt không dấu, lọc, modal bài học
├── quiz.js                 # Engine Phòng thi & Luyện tập, KaTeX, chấm điểm BGD/scale_10, lưu nháp
├── quizzes/
│   ├── index.json          # Danh mục 148 đề số hóa (146 đề thật C1–C8 & HK1 + 2 demo)
│   ├── images/             # 1.003 ảnh PNG minh họa (1.049 lượt tham chiếu, 0 ảnh thiếu)
│   ├── c1_*.json .. c8_*.json, hk1_*.json  # 146 đề thật (6.742 câu)
│   ├── _demo.json          # Đề thi mẫu 3 phần chuẩn BGD (exam, đếm ngược 50p, chấm bgd)
│   └── _demo_practice.json # Bộ luyện Đúng/Sai đơn (practice, đếm xuôi, hiện đáp án ngay, scale_10)
├── vercel.json             # Cấu hình Vercel zero-build, Cache-Control ETag & clean fallback
├── README.md               # Hướng dẫn deploy Vercel, cập nhật Excel & thêm đề JSON mới
├── build_data.py           # Script gộp 2 file Excel gốc thành ./hoa12.json & ./unmatched.txt
├── hoa12.json              # Dữ liệu học liệu (506 bài/đề, 29 chuyên đề, 4 tab)
├── unmatched.txt           # Báo cáo đối soát dữ liệu tự động từ build_data.py
├── SPEC.md                 # Tài liệu Living Spec này
└── tests/
    └── verify_spec.py      # Bộ kiểm thử tự động khóa chặt Test Lock (TL-01 -> TL-15)
```

---

## 2. Hợp đồng Dữ liệu

### 2.1. Danh mục bài giảng & đề (`hoa12.json`)
- Giữ nguyên 100% schema do `build_data.py` xuất ra (`generated_at`, `stats`, `tabs[]`, `sections[]` -> `lessons[]`).
- Nút **`Làm bài`** (hoặc **`Phòng thi`** với các mục thuộc tab `de_thi`) tự động bật sáng khi `lesson.id` xuất hiện trong `quizzes/index.json`; ngược lại hiển thị badge mờ `"Chưa số hóa"` kèm hướng dẫn không gây lỗi 404.

### 2.2. Đề thi & Bộ câu hỏi số hóa (`quizzes/<lesson_id>.json`)
```json
{
  "lesson_id": "c1_8",
  "title": "Tên đề thi hoặc bộ luyện tập",
  "mode": "exam | practice",
  "duration_minutes": 50,
  "scoring_mode": "bgd | scale_10",
  "parts": {
    "part1": [
      { "id": 1, "question": "...", "image": null, "table_html": null, "options": { "A": "...", "B": "...", "C": "...", "D": "..." }, "answer": "C", "explanation": "..." }
    ],
    "part2": [
      { "id": 1, "question": "...", "image": null, "table_html": null, "items": { "a": "...", "b": "...", "c": "...", "d": "..." }, "answer": { "a": true, "b": false, "c": true, "d": false }, "explanation": "..." }
    ],
    "single_tf": [
      { "id": 1, "question": "...", "image": null, "table_html": null, "answer": true, "explanation": "..." }
    ],
    "part3": [
      { "id": 1, "question": "...", "image": null, "table_html": null, "answer": "12,5", "explanation": "..." }
    ]
  }
}
```
- **Render động:** Chỉ những phần có câu hỏi (`length > 0`) mới được hiển thị trên cột câu hỏi và cột `Danh sách câu`.
- **Chế độ linh hoạt:**
  - `mode: "exam"` (ẩn đáp án tới khi nộp) hoặc `"practice"` (có công tắc *"Hiện đáp án ngay sau khi chọn"*).
  - `duration_minutes`: số dương → đếm ngược (cảnh báo `<= 5 phút`, hết giờ tự nộp); `null` hoặc `0` → đồng hồ đếm xuôi không tự nộp.
  - `scoring_mode`: `"bgd"` (P1 `0,25đ`, P2 lũy tiến `0,1 / 0,25 / 0,5 / 1,0đ`, `single_tf` `0,25đ`, P3 `0,25đ`) hoặc `"scale_10"` (quy đổi trực tiếp thang `10,00` cho bộ luyện 100 câu / 68 câu).

---

## 3. Kiểm thử Nghiệm thu (Test Lock `TL-01` → `TL-15`)

Chạy toàn bộ kiểm thử tĩnh & unit test bằng lệnh:

```bash
python3 tests/verify_spec.py
```

- **TL-01 → TL-08:** Toàn vẹn `hoa12.json`, không nhúng sẵn `<iframe>`, điều hướng 4 tab/29 mục, tìm kiếm tiếng Việt không dấu, modal Video/PDF, `build_data.py --out-dir="."`, responsive trang chủ và cấu hình Vercel zero-build.
- **TL-09:** Toàn vẹn schema `quizzes/index.json` và 2 bộ đề mẫu (`_demo.json` 3 phần `exam/bgd` + `_demo_practice.json` đơn phần `practice/scale_10`), không tạo `<img>` rỗng khi `image: null`.
- **TL-10:** Bài chưa có trong `quizzes/index.json` hiển thị `"Chưa số hóa"`, bấm vào hiện hướng dẫn, `0` lỗi 404.
- **TL-11:** Render động ẩn hoàn toàn các phần rỗng trên cột trái & cột `Danh sách câu`; hiển thị chuẩn công thức KaTeX (`.katex`).
- **TL-12:** Chế độ `practice` đếm xuôi từ `00:00`, công tắc *"Hiện đáp án ngay sau khi chọn"* bật/tắt phản hồi đúng/sai & lời giải tức thì.
- **TL-13:** Chấm chuẩn lũy tiến BGD (`0.1 / 0.25 / 0.5 / 1.0`) và thang `10,00` (`scale_10`), chuẩn hóa Phần III (`" 12.5 "` khớp `"12,5"`).
- **TL-14:** Lưu nháp tự động vào `localStorage`, bấm F5 khôi phục bài đang làm dở; hộp thoại xác nhận khi nộp bài thiếu câu hoặc thoát khi chưa nộp; lưu lịch sử điểm sau khi nộp.
- **TL-15:** Phòng thi responsive trên điện thoại `< 768px` (`375x812`) không tràn ngang, thu gọn cột `Danh sách câu` thành thanh đáy nổi & Bottom Drawer.
