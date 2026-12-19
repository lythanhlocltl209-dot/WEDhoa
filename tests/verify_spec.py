#!/usr/bin/env python3
"""
tests/verify_spec.py — Bộ kiểm thử tự động (Test Lock) cho Web Tĩnh Ôn Thi Hóa Học 12.

Cách chạy:
    python3 tests/verify_spec.py
"""

import json
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def normalize_vi(text: str) -> str:
    if not text:
        return ""
    s = str(text).lower().replace("đ", "d")
    s = unicodedata.normalize("NFD", s)
    s = re.sub(r"[\u0300-\u036f]", "", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(f"[TEST LOCK FAILED] {msg}")


def test_tl01_data_contract() -> dict:
    json_path = ROOT / "hoa12.json"
    assert_true(json_path.is_file(), "Thiếu tệp hoa12.json tại thư mục gốc.")

    with json_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    assert_true(isinstance(data.get("tabs"), list) and len(data["tabs"]) >= 1, "hoa12.json phải có mảng tabs.")
    assert_true(isinstance(data.get("sections"), list) and len(data["sections"]) >= 1, "hoa12.json phải có mảng sections.")

    tab_ids = {t["id"] for t in data["tabs"]}
    total_lessons = 0
    priority_count = 0
    pending_count = 0

    for sec in data["sections"]:
        assert_true(sec["tab"] in tab_ids, f"Section {sec['id']} trỏ tới tab không tồn tại: {sec['tab']}")
        lessons = sec.get("lessons", [])
        total_lessons += len(lessons)
        for lesson in lessons:
            assert_true(bool(lesson.get("id")), "Mỗi bài học phải có id duy nhất.")
            assert_true(bool(lesson.get("title")), f"Bài học {lesson.get('id')} thiếu tiêu đề.")
            if lesson.get("priority"):
                priority_count += 1
            if not (
                lesson.get("youtube_id")
                or lesson.get("exam_pdf")
                or lesson.get("answer_pdf")
                or lesson.get("chapter_doc")
            ):
                pending_count += 1

    stats = data.get("stats", {})
    assert_true(stats.get("total_sections") == len(data["sections"]), "stats.total_sections lệch với số section thực tế.")
    assert_true(stats.get("total_lessons") == total_lessons, "stats.total_lessons lệch với tổng số bài thực tế.")
    assert_true(stats.get("total_priority") == priority_count, "stats.total_priority lệch với số bài ưu tiên thực tế.")

    print(
        f"[PASS] TL-01 Data Integrity: {len(data['tabs'])} tabs, "
        f"{len(data['sections'])} sections, {total_lessons} lessons "
        f"({priority_count} priority, {pending_count} pending links)."
    )
    return data


def test_tl02_zero_eager_iframes_and_static_markup() -> None:
    html_path = ROOT / "index.html"
    css_path = ROOT / "styles.css"
    js_path = ROOT / "app.js"

    for p in (html_path, css_path, js_path):
        assert_true(p.is_file(), f"Thiếu tệp bắt buộc: {p.name}")

    html = html_path.read_text(encoding="utf-8")
    css = css_path.read_text(encoding="utf-8")
    js = js_path.read_text(encoding="utf-8")

    # Không nhúng sẵn src trên iframe trong HTML ban đầu
    iframes = re.findall(r"<iframe\b[^>]*>", html, flags=re.IGNORECASE)
    assert_true(len(iframes) == 1, "index.html chỉ được chứa duy nhất 1 thẻ <iframe> rỗng cho hộp thoại xem tài liệu.")
    assert_true("src=" not in iframes[0].lower(), "Thẻ <iframe> ban đầu không được nạp sẵn src bên thứ ba.")

    # Kiểm tra phông chữ Noto Serif & tông màu xanh dương
    assert_true("Noto+Serif" in html and '"Noto Serif"' in css, "Chưa cấu hình phông Noto Serif cho tiêu đề.")
    assert_true("--blue-primary" in css and "--blue-ink" in css, "Thiếu biến màu xanh dương chủ đạo trong styles.css.")

    # Kiểm tra tuân thủ Modern Web Guidance cho <dialog closedby="any"> & scroll containment
    assert_true('closedby="any"' in html, "Hộp thoại <dialog> cần có closedby=\"any\" để hỗ trợ light-dismiss.")
    assert_true("overscroll-behavior: contain" in css, "Thiếu overscroll-behavior: contain cho dialog:modal / ::backdrop.")
    assert_true("content-visibility: auto" in css and "contain-intrinsic-size" in css, "Thiếu tối ưu content-visibility: auto.")
    assert_true("grid-template-columns: minmax(0, 1fr)" in css, "Thiếu minmax(0, 1fr) chống tràn ngang cho lưới 1 cột trên điện thoại.")

    # Không hardcode số lượng 506 hay 29 trong HTML để đảm bảo tính động khi chạy lại build_data.py
    assert_true(">506<" not in html and ">29<" not in html, "Không được hardcode số thống kê 506 hoặc 29 trong index.html.")
    assert_true("./hoa12.json" in js and "./data/hoa12.json" in js, "app.js phải đọc ./hoa12.json và hỗ trợ fallback ./data/hoa12.json.")

    print("[PASS] TL-02 Static Markup, Noto Serif, Blue Theme & Zero Eager Iframes.")


def test_tl04_vietnamese_search_logic(data: dict) -> None:
    # Mô phỏng đúng thuật toán tìm kiếm không dấu trong app.js
    matched_dien_phan = []
    for sec in data["sections"]:
        for lesson in sec["lessons"]:
            haystack = normalize_vi(f"{lesson.get('stt', '')} {lesson.get('title', '')} {lesson.get('note', '')} {sec.get('title', '')}")
            if all(tok in haystack for tok in normalize_vi("dien phan").split()):
                matched_dien_phan.append(lesson["id"])

    assert_true(len(matched_dien_phan) >= 5, f"Tìm kiếm không dấu 'dien phan' phải khớp >= 5 bài, thực tế: {len(matched_dien_phan)}.")
    print(f"[PASS] TL-04 Vietnamese Accent-Insensitive Search ('dien phan' -> {len(matched_dien_phan)} bài).")


def test_tl06_build_data_cli_contract() -> None:
    res = subprocess.run(
        [sys.executable, str(ROOT / "build_data.py"), "--help"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert_true("--out-dir" in res.stdout, "build_data.py thiếu tham số --out-dir.")

    # Kiểm tra giá trị mặc định của --out-dir trong build_data.py là "."
    code = (ROOT / "build_data.py").read_text(encoding="utf-8")
    assert_true('"--out-dir", default="."' in code, "build_data.py --out-dir mặc định phải là '.' để cập nhật trực tiếp ./hoa12.json.")

    # Kiểm tra cú pháp JavaScript bằng node --check
    node_check = subprocess.run(
        ["node", "--check", str(ROOT / "app.js")],
        capture_output=True,
        text=True,
    )
    assert_true(node_check.returncode == 0, f"Lỗi cú pháp trong app.js: {node_check.stderr}")

    print("[PASS] TL-06 build_data.py CLI Contract & app.js Syntax Check.")


def test_tl08_vercel_and_relative_paths() -> None:
    vercel_path = ROOT / "vercel.json"
    readme_path = ROOT / "README.md"
    pkg_path = ROOT / "package.json"

    assert_true(vercel_path.is_file(), "Thiếu tệp cấu hình vercel.json.")
    assert_true(readme_path.is_file(), "Thiếu tệp README.md hướng dẫn deploy Vercel.")
    assert_true(not pkg_path.exists(), "Vi phạm ràng buộc zero-build: không được thêm package.json / npm bundler.")

    vercel_cfg = json.loads(vercel_path.read_text(encoding="utf-8"))
    assert_true(vercel_cfg.get("framework") is None, "vercel.json phải đặt 'framework': null cho static site.")
    assert_true(vercel_cfg.get("cleanUrls") is True, "vercel.json phải bật 'cleanUrls': true.")
    assert_true(vercel_cfg.get("trailingSlash") is False, "vercel.json phải đặt 'trailingSlash': false.")

    # Kiểm tra Cache-Control must-revalidate cho /hoa12.json
    headers_by_src = {
        entry["source"]: {h["key"].lower(): h["value"] for h in entry.get("headers", [])}
        for entry in vercel_cfg.get("headers", [])
    }
    assert_true("/hoa12.json" in headers_by_src, "vercel.json phải có cấu hình headers riêng cho /hoa12.json.")
    hoa_cc = headers_by_src["/hoa12.json"].get("cache-control", "")
    assert_true("must-revalidate" in hoa_cc and "max-age=0" in hoa_cc, "Cache-Control của /hoa12.json cần có max-age=0, must-revalidate.")

    global_hdrs = headers_by_src.get("/(.*)", {})
    assert_true(
        global_hdrs.get("referrer-policy") == "strict-origin-when-cross-origin",
        "Thiếu Referrer-Policy: strict-origin-when-cross-origin cho nhúng YouTube/Google Drive.",
    )

    # Kiểm tra rule fallback rewrite không chặn các tệp tĩnh (.json, .js, .css)
    rewrites = vercel_cfg.get("rewrites", [])
    assert_true(len(rewrites) == 1 and rewrites[0].get("destination") == "/index.html", "Cấu hình rewrites fallback chưa chuẩn.")
    rw_regex = re.compile("^" + rewrites[0]["source"] + "$")
    assert_true(bool(rw_regex.match("/huu-co")), "Rewrite fallback phải khớp đường dẫn sạch /huu-co.")
    for static_asset in ("/hoa12.json", "/data/hoa12.json", "/app.js", "/styles.css"):
        assert_true(not rw_regex.match(static_asset), f"Rewrite fallback không được ghi đè tệp tĩnh {static_asset}.")

    # Kiểm tra đường dẫn tương đối trong index.html & app.js (hoạt động trên cả root domain & subpath)
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    js = (ROOT / "app.js").read_text(encoding="utf-8")
    assert_true('href="./styles.css"' in html and 'src="./app.js"' in html, "index.html phải dùng ./styles.css và ./app.js.")
    assert_true("new URL(relUrl, import.meta.url)" in js, "app.js phải phân giải DATA_URLS theo import.meta.url để an toàn trên subpath.")

    # Xác minh thực tế bằng Node.js cho cả Vercel root domain, không dấu '/' cuối và subpath
    node_url_test = subprocess.run(
        [
            "node",
            "-e",
            """
            const cases = [
              ["https://onthihoa12.vercel.app/app.js", "https://onthihoa12.vercel.app/hoa12.json"],
              ["https://example.com/WEDhoa/app.js", "https://example.com/WEDhoa/hoa12.json"],
            ];
            for (const [moduleUrl, expected] of cases) {
              const actual = new URL("./hoa12.json", moduleUrl).href;
              if (actual !== expected) {
                console.error(`Mismatch: ${actual} !== ${expected}`);
                process.exit(1);
              }
            }
            """,
        ],
        capture_output=True,
        text=True,
    )
    assert_true(node_url_test.returncode == 0, f"Lỗi phân giải URL tương đối: {node_url_test.stderr}")

    readme = readme_path.read_text(encoding="utf-8")
    assert_true("vercel.app" in readme and "build_data.py" in readme, "README.md cần có hướng dẫn deploy Vercel và cập nhật dữ liệu.")

    print("[PASS] TL-08 Vercel Zero-Build Config, Cache Headers, Fallback & Subpath Resolution.")


def test_tl09_to_tl13_quiz_engine() -> None:
    quiz_js_path = ROOT / "quiz.js"
    quiz_css_path = ROOT / "quiz.css"
    idx_path = ROOT / "quizzes" / "index.json"
    demo_exam_path = ROOT / "quizzes" / "_demo.json"
    demo_prac_path = ROOT / "quizzes" / "_demo_practice.json"

    for p in (quiz_js_path, quiz_css_path, idx_path, demo_exam_path, demo_prac_path):
        assert_true(p.is_file(), f"Thiếu tệp Phòng thi bắt buộc: {p.relative_to(ROOT)}")

    # Kiểm tra cú pháp quiz.js
    node_check = subprocess.run(
        ["node", "--check", str(quiz_js_path)],
        capture_output=True,
        text=True,
    )
    assert_true(node_check.returncode == 0, f"Lỗi cú pháp trong quiz.js: {node_check.stderr}")

    # Kiểm tra tích hợp KaTeX + mhchem + auto-render trong index.html
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert_true("katex.min.css" in html and "katex.min.js" in html, "Thiếu KaTeX CSS/JS trong index.html.")
    assert_true("mhchem.min.js" in html and "auto-render.min.js" in html, "Thiếu extension mhchem / auto-render của KaTeX.")
    assert_true('id="quiz-dialog"' in html and 'id="quiz-confirm-dialog"' in html, "Thiếu khung dialog Phòng thi trong index.html.")

    # Kiểm tra danh mục quizzes/index.json & quy tắc khớp 1-1 với <lesson_id>.json và hoa12.json
    hoa12_data = json.loads((ROOT / "hoa12.json").read_text(encoding="utf-8"))
    valid_hoa12_ids = {
        lesson["id"]
        for sec in hoa12_data.get("sections", [])
        for lesson in sec.get("lessons", [])
    }
    for sample_id in ("c1_8", "c2_67", "c5_174"):
        assert_true(sample_id in valid_hoa12_ids, f"ID mẫu {sample_id} không tồn tại trong hoa12.json.")

    idx_json = json.loads(idx_path.read_text(encoding="utf-8"))
    quizzes_map = idx_json.get("quizzes", {})
    assert_true("_demo" in quizzes_map and "_demo_practice" in quizzes_map, "quizzes/index.json phải khai báo đủ _demo và _demo_practice.")

    expected_quiz_files = {
        (q_meta.get("file", f"{q_id}.json") if isinstance(q_meta, dict) else f"{q_id}.json")
        for q_id, q_meta in quizzes_map.items()
    }
    actual_quiz_files = {p.name for p in (ROOT / "quizzes").glob("*.json")} - {"index.json"}
    stray_files = sorted(actual_quiz_files - expected_quiz_files)
    assert_true(not stray_files, f"Phát hiện file *.json lạc ngoài quizzes/index.json: {stray_files}")

    for q_id, q_meta in quizzes_map.items():
        expected_filename = f"{q_id}.json"
        actual_filename = q_meta.get("file", expected_filename) if isinstance(q_meta, dict) else expected_filename
        assert_true(
            actual_filename == expected_filename,
            f"Tên file của '{q_id}' phải khớp 1-1 là '{expected_filename}', thực tế: '{actual_filename}'.",
        )
        quiz_file = ROOT / "quizzes" / expected_filename
        assert_true(quiz_file.is_file(), f"Thiếu tệp đề số hóa đã khai báo: quizzes/{expected_filename}")
        quiz_payload = json.loads(quiz_file.read_text(encoding="utf-8"))
        assert_true(
            quiz_payload.get("lesson_id") == q_id,
            f"Trường lesson_id trong quizzes/{expected_filename} phải khớp 1-1 với '{q_id}'.",
        )
        if not q_id.startswith("_demo"):
            exact_ok = q_id in valid_hoa12_ids
            prefix_ok = any(q_id.startswith(f"{lid}_") for lid in valid_hoa12_ids)
            assert_true(
                exact_ok or prefix_ok,
                f"lesson_id '{q_id}' trong quizzes/index.json không khớp với bất kỳ bài học nào trong hoa12.json.",
            )
        for lst in quiz_payload.get("parts", {}).values():
            if not isinstance(lst, list):
                continue
            for q in lst:
                img_rel = q.get("image")
                if img_rel:
                    assert_true((ROOT / img_rel).is_file(), f"Thiếu ảnh '{img_rel}' trong quizzes/{expected_filename}.")

    demo_exam = json.loads(demo_exam_path.read_text(encoding="utf-8"))
    assert_true(demo_exam.get("mode") == "exam" and demo_exam.get("scoring_mode") == "bgd", "_demo.json phải ở mode='exam', scoring_mode='bgd'.")
    assert_true(Number_gt_zero := (demo_exam.get("duration_minutes") or 0) > 0, "_demo.json phải có duration_minutes > 0.")

    demo_prac = json.loads(demo_prac_path.read_text(encoding="utf-8"))
    assert_true(demo_prac.get("mode") == "practice" and demo_prac.get("scoring_mode") == "scale_10", "_demo_practice.json phải ở mode='practice', scoring_mode='scale_10'.")
    assert_true(not demo_prac.get("duration_minutes"), "_demo_practice.json phải để duration_minutes là null hoặc 0 để đếm xuôi.")
    assert_true(len(demo_prac.get("parts", {}).get("single_tf", [])) >= 4, "_demo_practice.json phải có danh sách câu single_tf.")

    # Chạy Unit Test trực tiếp trên các hàm export của quiz.js bằng Node ES Module
    node_unit = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            f"""
            import fs from "node:fs";
            import assert from "node:assert/strict";
            import {{
              getActiveParts,
              isShortAnswerMatch,
              gradeQuizPayload,
            }} from {json.dumps(quiz_js_path.as_uri())};

            const demoExam = JSON.parse(fs.readFileSync({json.dumps(str(demo_exam_path))}, "utf8"));
            const demoPrac = JSON.parse(fs.readFileSync({json.dumps(str(demo_prac_path))}, "utf8"));

            // 1. Dynamic Part Rendering: ẩn phần rỗng
            const examParts = getActiveParts(demoExam).map((x) => x.def.key);
            assert.deepEqual(examParts, ["part1", "part2", "part3"]);

            const pracParts = getActiveParts(demoPrac).map((x) => x.def.key);
            assert.deepEqual(pracParts, ["single_tf"]);

            // 2. Chuẩn hóa đáp án trả lời ngắn Phần III (',' <-> '.', khoảng trắng)
            assert.equal(isShortAnswerMatch(" 12.5 ", "12,5"), true);
            assert.equal(isShortAnswerMatch("12,50", "12,5"), true);
            assert.equal(isShortAnswerMatch("62,5", "62.5"), true);
            assert.equal(isShortAnswerMatch("12,6", "12,5"), false);
            assert.equal(isShortAnswerMatch("", "12,5"), false);

            // 3. Chấm điểm lũy tiến Phần II chuẩn BGD (0.1 / 0.25 / 0.5 / 1.0)
            // Câu 1 P2 đáp án: a:true, b:false, c:true, d:true
            const mkP2Test = (picked) =>
              gradeQuizPayload(
                {{ scoring_mode: "bgd", parts: {{ part2: [demoExam.parts.part2[0]] }} }},
                {{ part2: {{ "1": picked }} }}
              ).rawScore;

            assert.equal(mkP2Test({{ a: false, b: true, c: false, d: false }}), 0);
            assert.equal(mkP2Test({{ a: true, b: true, c: false, d: false }}), 0.1);
            assert.equal(mkP2Test({{ a: true, b: false, c: false, d: false }}), 0.25);
            assert.equal(mkP2Test({{ a: true, b: false, c: true, d: false }}), 0.5);
            assert.equal(mkP2Test({{ a: true, b: false, c: true, d: true }}), 1.0);

            // 4. Chấm full điểm đề _demo (4 câu P1 = 1.0đ, 2 câu P2 = 2.0đ, 2 câu P3 = 0.5đ -> tổng 3.50đ)
            const fullExamReport = gradeQuizPayload(demoExam, {{
              part1: {{ "1": "B", "2": "C", "3": "C", "4": "A" }},
              part2: {{
                "1": {{ a: true, b: false, c: true, d: true }},
                "2": {{ a: true, b: false, c: true, d: true }},
              }},
              part3: {{ "1": " 62.5 ", "2": "12.5" }},
            }});
            assert.equal(fullExamReport.rawScore, 3.5);
            assert.equal(fullExamReport.maxRawScore, 3.5);
            assert.equal(fullExamReport.scale10Score, 10);
            assert.equal(fullExamReport.correctCount, 8);

            // 5. Chấm thang 10 (scale_10) cho bộ luyện single_tf (đúng 3/6 câu -> 5.00/10)
            const pracReport = gradeQuizPayload(demoPrac, {{
              single_tf: {{
                "1": true,   // đúng
                "2": false,  // đúng
                "3": false,  // đúng
                "4": false,  // sai
                "5": true,   // sai
              }},
            }});
            assert.equal(pracReport.scoringMode, "scale_10");
            assert.equal(pracReport.correctCount, 3);
            assert.equal(pracReport.wrongCount, 2);
            assert.equal(pracReport.skippedCount, 1);
            assert.equal(pracReport.scale10Score, 5);
            """,
        ],
        capture_output=True,
        text=True,
    )
    assert_true(node_unit.returncode == 0, f"Unit test logic quiz.js thất bại:\n{node_unit.stderr}")

    # Kiểm tra vercel.json có header cho /quizzes/(.*)
    vercel_cfg = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    sources = {entry["source"] for entry in vercel_cfg.get("headers", [])}
    assert_true("/quizzes/(.*)" in sources, "vercel.json phải có cấu hình cache headers cho /quizzes/(.*).")

    print("[PASS] TL-09..TL-13 Quiz Schemas, Dynamic Part Hiding, BGD Progressive & Scale-10 Grading.")


def main() -> None:
    data = test_tl01_data_contract()
    test_tl02_zero_eager_iframes_and_static_markup()
    test_tl04_vietnamese_search_logic(data)
    test_tl06_build_data_cli_contract()
    test_tl08_vercel_and_relative_paths()
    test_tl09_to_tl13_quiz_engine()
    print("\nALL STATIC & UNIT TEST LOCK CHECKS PASSED!")


if __name__ == "__main__":
    main()
