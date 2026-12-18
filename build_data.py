#!/usr/bin/env python3
"""
build_data.py — Hợp nhất 2 file Excel khóa Hóa 12 thành data/hoa12.json & data/unmatched.txt.

Cách chạy trong dự án Antigravity:
    python3 scripts/build_data.py
hoặc chỉ định đường dẫn tùy chỉnh:
    python3 build_data.py --pdf "path/to/hoa12_pdf.xlsx" --video "path/to/hoa12_video.xlsx" --out-dir data
"""

import argparse
import difflib
import json
import os
import re
import unicodedata
from datetime import datetime
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

import openpyxl

# ---------------------------------------------------------------------------
# 1. CẤU HÌNH PHÂN NHÓM SECTION -> TAB WEB
# ---------------------------------------------------------------------------
SECTION_META: Dict[str, Dict[str, str]] = {
    "c1": {"title": "Chương 1: Ester – Lipid – Chất giặt rửa", "tab": "huu_co", "order": "1"},
    "c2": {"title": "Chương 2: Carbohydrate", "tab": "huu_co", "order": "2"},
    "c3": {"title": "Chương 3: Hợp chất của Nitrogen", "tab": "huu_co", "order": "3"},
    "c4": {"title": "Chương 4: Polymer", "tab": "huu_co", "order": "4"},
    "s100_hc": {"title": "Series 100 câu hỏi chuyên biệt Hóa Hữu cơ", "tab": "huu_co", "order": "5"},
    "co_che": {"title": "Cơ chế phản ứng Hóa Hữu cơ", "tab": "huu_co", "order": "6"},
    "c5": {"title": "Chương 5: Pin điện và Điện phân", "tab": "vo_co", "order": "1"},
    "c6": {"title": "Chương 6: Đại cương Kim loại", "tab": "vo_co", "order": "2"},
    "c7": {"title": "Chương 7: Kim loại nhóm IA và IIA", "tab": "vo_co", "order": "3"},
    "c8": {"title": "Chương 8: Kim loại chuyển tiếp dãy thứ nhất & Phức chất", "tab": "vo_co", "order": "4"},
    "s100_vc": {"title": "Series 100 câu hỏi chuyên biệt Hóa Vô cơ", "tab": "vo_co", "order": "5"},
    "lg_hc_c3": {"title": "Lấy gốc 11 – Chương 3: Đại cương Hóa Hữu cơ & Phổ IR", "tab": "lay_goc", "order": "1"},
    "lg_hc_c4": {"title": "Lấy gốc 11 – Chương 4: Hydrocarbon", "tab": "lay_goc", "order": "2"},
    "lg_hc_c5": {"title": "Lấy gốc 11 – Chương 5: Dẫn xuất Halogen – Alcohol – Phenol", "tab": "lay_goc", "order": "3"},
    "lg_hc_c6": {"title": "Lấy gốc 11 – Chương 6: Aldehyde – Ketone – Carboxylic acid", "tab": "lay_goc", "order": "4"},
    "lg_hc_other": {"title": "Lấy gốc 11 – Các chủ đề tổng hợp khác", "tab": "lay_goc", "order": "5"},
    "lg_vc": {"title": "Lấy gốc Hóa Vô cơ quan trọng", "tab": "lay_goc", "order": "6"},
    "gk1": {"title": "Bộ đề ôn thi Giữa kỳ 1 – Hóa 12", "tab": "de_thi", "order": "1"},
    "hk1": {"title": "Bộ đề ôn thi Học kỳ 1 – Hóa 12", "tab": "de_thi", "order": "2"},
    "hk1_2526": {"title": "Bộ đề ôn thi Học kỳ 1 (2025–2026)", "tab": "de_thi", "order": "3"},
    "tsa": {"title": "Các dạng toán quan trọng (Hỗ trợ TSA)", "tab": "de_thi", "order": "4"},
    "thuc_chien": {"title": "Sách Thực chiến luyện đề 2026–2027 (40 đề)", "tab": "de_thi", "order": "5"},
    "de_7_8": {"title": "Bộ đề 7–8 điểm 2026–2027 (15 đề)", "tab": "de_thi", "order": "6"},
    "de_8_9": {"title": "Bộ đề 8–9 điểm 2026–2027 (15 đề)", "tab": "de_thi", "order": "7"},
    "tinh_hoa": {"title": "Bộ đề Tinh hoa 2026–2027 (30 đề)", "tab": "de_thi", "order": "8"},
    "hsg_2627": {"title": "Đề Học sinh giỏi môn Hóa 2026–2027", "tab": "de_thi", "order": "9"},
    "thi_thu_2627": {"title": "Đề thi thử môn Hóa mới nhất 2026–2027", "tab": "de_thi", "order": "10"},
    "gk2_11": {"title": "Bộ 18 đề ôn thi Giữa kỳ 2 – Hóa 11", "tab": "de_thi", "order": "11"},
    "hk2_11": {"title": "Bộ đề ôn thi Học kỳ 2 – Hóa 11", "tab": "de_thi", "order": "12"},
}

TAB_META = [
    {"id": "huu_co", "label": "Hóa Hữu cơ 12", "description": "Chương 1–4, Series 100 câu Hữu cơ và Cơ chế phản ứng"},
    {"id": "vo_co", "label": "Hóa Vô cơ 12", "description": "Chương 5–8 và Series 100 câu Vô cơ"},
    {"id": "lay_goc", "label": "Lấy gốc Hữu cơ & Vô cơ", "description": "Nền tảng Hóa 11 Hữu cơ (C3–C6) và Hóa Vô cơ cơ bản"},
    {"id": "de_thi", "label": "Ngân hàng Đề thi & HSG", "description": "Đề GK1, HK1, TSA, Thực chiến, Đề HSG và Đề thi thử 2026–2027"},
]


# ---------------------------------------------------------------------------
# 2. HÀM CHUẨN HÓA CHỮ, TÁCH LINK YOUTUBE & GOOGLE DRIVE
# ---------------------------------------------------------------------------
def nfc(text: Optional[str]) -> str:
    if text is None:
        return ""
    s = unicodedata.normalize("NFC", str(text))
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_match(text: str) -> str:
    """Chuẩn hóa sâu để so khớp tiêu đề giữa 2 file Excel."""
    s = nfc(text).lower()
    # Bỏ chú thích trong ngoặc dạng (Ưu tiên học lại), (Cập nhật)
    s = re.sub(r"\(ưu tiên học lại\)", "", s)
    s = re.sub(r"ưu tiên học lại", "", s)
    # Sửa lỗi gõ phổ biến trong file gốc
    s = s.replace("carbohydrtae", "carbohydrate")
    s = s.replace("htcphhc", "htcphc")
    s = s.replace("ý thuyết", "lý thuyết")
    s = s.replace("đềề", "đề")
    # Bỏ số thứ tự đầu dòng nếu bị dính
    s = re.sub(r"^\d+[\.\)\-:\s]+", "", s)
    # Chỉ giữ chữ/số/khoảng trắng
    s = re.sub(r"[^0-9a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def extract_youtube_id(url: Optional[str]) -> Optional[str]:
    if not url or "youtu" not in url.lower():
        return None
    u = url.strip()
    parsed = urlparse(u)
    host = (parsed.hostname or "").lower()
    if "youtu.be" in host:
        vid = parsed.path.strip("/").split("/")[0]
        return vid if re.match(r"^[A-Za-z0-9_-]{8,15}$", vid) else None
    if "youtube.com" in host:
        qs = parse_qs(parsed.query)
        if "v" in qs and qs["v"]:
            vid = qs["v"][0]
            return vid if re.match(r"^[A-Za-z0-9_-]{8,15}$", vid) else None
        for prefix in ("/embed/", "/shorts/", "/live/"):
            if parsed.path.startswith(prefix):
                vid = parsed.path[len(prefix):].split("/")[0]
                return vid if re.match(r"^[A-Za-z0-9_-]{8,15}$", vid) else None
    return None


def parse_drive_link(url: Optional[str]) -> Optional[Dict[str, str]]:
    if not url or "drive.google.com" not in url.lower():
        return None
    u = url.strip()
    m_folder = re.search(r"/folders/([A-Za-z0-9_-]+)", u)
    if m_folder:
        fid = m_folder.group(1)
        return {
            "type": "folder",
            "id": fid,
            "url": u,
            "preview_url": f"https://drive.google.com/embeddedfolderview?id={fid}#list",
        }
    m_file = re.search(r"/file/d/([A-Za-z0-9_-]+)", u)
    if m_file:
        fid = m_file.group(1)
        return {
            "type": "file",
            "id": fid,
            "url": u,
            "preview_url": f"https://drive.google.com/file/d/{fid}/preview",
        }
    m_id = re.search(r"[?&]id=([A-Za-z0-9_-]+)", u)
    if m_id:
        fid = m_id.group(1)
        return {
            "type": "file",
            "id": fid,
            "url": u,
            "preview_url": f"https://drive.google.com/file/d/{fid}/preview",
        }
    return {"type": "other", "id": "", "url": u, "preview_url": u}


def is_yellow_fill(cell) -> bool:
    fill = cell.fill
    if not fill or not fill.fill_type or fill.fill_type == "none":
        return False
    fg = fill.fgColor
    if fg is None or fg.type != "rgb" or not fg.rgb:
        return False
    rgb = fg.rgb.upper()
    if len(rgb) == 8:
        rgb = rgb[2:]
    if len(rgb) != 6 or rgb in ("FFFFFF", "000000"):
        return False
    try:
        r, g, b = int(rgb[0:2], 16), int(rgb[2:4], 16), int(rgb[4:6], 16)
        # Vàng nổi bật: R cao, G cao, B thấp
        return r >= 220 and g >= 200 and b <= 150
    except ValueError:
        return False


def get_hyperlink(cell) -> Optional[str]:
    if cell.hyperlink and cell.hyperlink.target:
        return cell.hyperlink.target.strip()
    # Phòng trường hợp formula =HYPERLINK("url","text")
    val = cell.value
    if isinstance(val, str) and val.upper().startswith("=HYPERLINK("):
        m = re.search(r'HYPERLINK\(\s*"([^"]+)"', val, flags=re.IGNORECASE)
        if m:
            return m.group(1).strip()
    return None


def detect_section(text: str, is_lay_goc_sheet: bool = False) -> Optional[str]:
    t = nfc(text).upper()
    if not t:
        return None
    if is_lay_goc_sheet:
        if "CHƯƠNG 3" in t and "ĐẠI CƯƠNG" in t:
            return "lg_hc_c3"
        if "CHƯƠNG 4" in t and "HYDROCARBON" in t:
            return "lg_hc_c4"
        if "CHƯƠNG 5" in t and ("HALOGEN" in t or "ALCOHOL" in t):
            return "lg_hc_c5"
        if "CHƯƠNG 6" in t and ("ALDEHYDE" in t or "CARBOXYLIC" in t):
            return "lg_hc_c6"
        if "CÁC CHỦ ĐỀ TỔNG HỢP" in t:
            return "lg_hc_other"
        if "GIỮA KỲ 2" in t and "HÓA 11" in t:
            return "gk2_11"
        if ("HỌC KỲ 2" in t or "KỲ 2" in t) and "HÓA 11" in t:
            return "hk2_11"
        if "VÔ CƠ QUAN TRỌNG" in t or "MẤT GỐC HÓA VÔ CƠ" in t:
            return "lg_vc"
        return None

    if t.startswith("CHƯƠNG 1"):
        return "c1"
    if t.startswith("CHƯƠNG 2"):
        return "c2"
    if t.startswith("CHƯƠNG 3"):
        return "c3"
    if t.startswith("CHƯƠNG 4"):
        return "c4"
    if t.startswith("CHƯƠNG 5"):
        return "c5"
    if t.startswith("CHƯƠNG 6"):
        return "c6"
    if t.startswith("CHƯƠNG 7"):
        return "c7"
    if t.startswith("CHƯƠNG 8"):
        return "c8"
    if "BỘ ĐỀ ÔN THI GIỮA KỲ 1" in t:
        return "gk1"
    if "TẶNG BỘ ĐỀ ÔN THI HỌC KỲ 1" in t:
        return "hk1_2526"
    if "BỘ ĐỀ ÔN THI HỌC KỲ 1" in t:
        return "hk1"
    if "SERIES 100 CÂU HỎI CHUYÊN BIỆT HÓA HỮU CƠ" in t:
        return "s100_hc"
    if "SERIES 100 CÂU HỎI CHUYÊN BIỆT HÓA VÔ CƠ" in t:
        return "s100_vc"
    if "CƠ CHẾ PHẢN ỨNG" in t:
        return "co_che"
    if "HỖ TRỢ TSA" in t or "DẠNG TOÁN QUAN TRỌNG" in t:
        return "tsa"
    if "THỰC CHIẾN LUYỆN ĐỀ" in t:
        return "thuc_chien"
    if "7-8 ĐIỂM" in t:
        return "de_7_8"
    if "8-9 ĐIỂM" in t:
        return "de_8_9"
    if "TINH HOA" in t:
        return "tinh_hoa"
    if "ĐỀ HỌC SINH GIỎI" in t:
        return "hsg_2627"
    if "ĐỀ THI THỬ MÔN HÓA" in t:
        return "thi_thu_2627"
    return None


def is_skip_header_row(c1: str, c2: str) -> bool:
    u1 = nfc(c1).upper()
    u2 = nfc(c2).upper()
    if u1 in ("STT", "NO"):
        return True
    if u1.startswith("THẦY DẠY LẠI TỪ ĐẦU"):
        return True
    if u1.startswith("THỐNG KÊ BÀI GIẢNG"):
        return True
    if u1.startswith("(TẶNG) BỘ VIDEO"):
        return True
    if u1.startswith("NHÓM FACEBOOK"):
        return True
    if u1.startswith("2009: KHÓA HỌC"):
        return True
    if not u2 and not u1:
        return True
    return False


# ---------------------------------------------------------------------------
# 3. ĐỌC SHEET TÀI LIỆU PDF & SHEET LẤY GỐC (FILE 1)
# ---------------------------------------------------------------------------
def parse_pdf_main_sheet(wb) -> Tuple[List[Dict], Dict[str, Dict]]:
    sheet_name = "THỐNG KÊ BÀI GIẢNG HÓA 12"
    ws = wb[sheet_name]
    items: List[Dict] = []
    chapter_docs: Dict[str, Dict] = {}
    current_sec: Optional[str] = None
    in_relearn_note = False

    for r in range(1, ws.max_row + 1):
        c1_raw = nfc(ws.cell(r, 1).value)
        c2_raw = nfc(ws.cell(r, 2).value)
        c3_link = get_hyperlink(ws.cell(r, 3))  # Tài liệu in cả chương / folder
        c4_link = get_hyperlink(ws.cell(r, 4))  # Video (chỉ lấy YouTube nếu có)
        c5_link = get_hyperlink(ws.cell(r, 5))  # File đáp án
        c6_link = get_hyperlink(ws.cell(r, 6))  # File đề
        c7_link = get_hyperlink(ws.cell(r, 7))  # Link web (có thể có YouTube)

        any_link = any([c3_link, c4_link, c5_link, c6_link, c7_link])
        sec_hit = detect_section(c1_raw, is_lay_goc_sheet=False) if not any_link else None
        if sec_hit:
            current_sec = sec_hit
            in_relearn_note = False
            continue

        if current_sec is None:
            continue
        if c1_raw.upper().startswith("THẦY DẠY LẠI"):
            in_relearn_note = True
            continue
        if is_skip_header_row(c1_raw, c2_raw):
            continue
        # Bỏ các dòng giữ chỗ trống chỉ có STT
        if not c2_raw and not any_link:
            continue
        # Nếu tiêu đề rỗng nhưng có link, dùng text cột 3/6 làm nhãn
        title = c2_raw or nfc(ws.cell(r, 6).value) or nfc(ws.cell(r, 3).value)
        if not title:
            continue

        # Tài liệu tổng hợp cả chương
        if c3_link:
            parsed_c3 = parse_drive_link(c3_link)
            if parsed_c3 and current_sec not in chapter_docs:
                chapter_docs[current_sec] = {
                    "label": nfc(ws.cell(r, 3).value) or "Tài liệu tổng hợp",
                    **parsed_c3,
                }

        yt_id = extract_youtube_id(c4_link) or extract_youtube_id(c7_link)
        ans_doc = parse_drive_link(c5_link)
        exam_doc = parse_drive_link(c6_link)
        row_doc = parse_drive_link(c3_link)

        priority = ("ưu tiên học lại" in title.lower()) or is_yellow_fill(ws.cell(r, 2))
        stt_val = c1_raw.rstrip(".0") if re.match(r"^\d+\.0$", c1_raw) else c1_raw

        items.append({
            "id": f"{current_sec}_{r}",
            "section": current_sec,
            "stt": stt_val,
            "title": title,
            "title_norm": norm_match(title),
            "priority": priority,
            "is_relearn": in_relearn_note,
            "youtube_id": yt_id,
            "youtube_url": f"https://www.youtube.com/watch?v={yt_id}" if yt_id else None,
            "youtube_embed": f"https://www.youtube.com/embed/{yt_id}" if yt_id else None,
            "video_source": "pdf_sheet" if yt_id else None,
            "exam_pdf": exam_doc,
            "answer_pdf": ans_doc,
            "chapter_doc": row_doc,
            "source_row_pdf": r,
            "source_row_video": None,
        })

    return items, chapter_docs


def parse_lay_goc_sheet(wb) -> Tuple[List[Dict], Dict[str, Dict]]:
    sheet_name = "BỘ BÀI GIẢNG LẤY GỐC HÓA HỮU CƠ"
    ws = wb[sheet_name]
    items: List[Dict] = []
    chapter_docs: Dict[str, Dict] = {}
    current_sec: Optional[str] = None

    for r in range(1, ws.max_row + 1):
        c1_raw = nfc(ws.cell(r, 1).value)
        c2_raw = nfc(ws.cell(r, 2).value)
        c3_link = get_hyperlink(ws.cell(r, 3))  # Video
        c4_link = get_hyperlink(ws.cell(r, 4))  # Lý thuyết / đáp án viết tay
        c5_link = get_hyperlink(ws.cell(r, 5))  # File đề
        c6_text = nfc(ws.cell(r, 6).value)      # Ghi chú

        any_link = any([c3_link, c4_link, c5_link])
        sec_hit = detect_section(c1_raw, is_lay_goc_sheet=True) if not any_link else None
        if sec_hit:
            current_sec = sec_hit
            continue

        if current_sec is None:
            continue
        if is_skip_header_row(c1_raw, c2_raw):
            continue
        if not c2_raw and not any_link:
            continue

        title = c2_raw or nfc(ws.cell(r, 4).value) or nfc(ws.cell(r, 5).value)
        if not title:
            continue

        yt_id = extract_youtube_id(c3_link) or extract_youtube_id(c4_link) or extract_youtube_id(c5_link)
        ans_doc = parse_drive_link(c4_link)
        exam_doc = parse_drive_link(c5_link)
        priority = ("ưu tiên" in title.lower()) or is_yellow_fill(ws.cell(r, 2))
        stt_val = c1_raw.rstrip(".0") if re.match(r"^\d+\.0$", c1_raw) else c1_raw

        # Riêng một số dòng đề HK2 lớp 11 có link đề ở cột 4
        if current_sec in ("gk2_11", "hk2_11") and not exam_doc and ans_doc:
            exam_doc = ans_doc
            ans_doc = None

        items.append({
            "id": f"{current_sec}_{r}",
            "section": current_sec,
            "stt": stt_val,
            "title": title,
            "title_norm": norm_match(title),
            "priority": priority,
            "is_relearn": False,
            "note": c6_text or None,
            "youtube_id": yt_id,
            "youtube_url": f"https://www.youtube.com/watch?v={yt_id}" if yt_id else None,
            "youtube_embed": f"https://www.youtube.com/embed/{yt_id}" if yt_id else None,
            "video_source": "lay_goc_sheet" if yt_id else None,
            "exam_pdf": exam_doc,
            "answer_pdf": ans_doc,
            "chapter_doc": None,
            "source_row_pdf": r,
            "source_row_video": None,
        })

    return items, chapter_docs


# ---------------------------------------------------------------------------
# 4. ĐỌC SHEET VIDEO YOUTUBE (FILE 2)
# ---------------------------------------------------------------------------
def parse_video_sheet(wb) -> Tuple[List[Dict], Dict[str, Dict]]:
    ws = wb[wb.sheetnames[0]]
    videos: List[Dict] = []
    chapter_docs: Dict[str, Dict] = {}
    current_sec: Optional[str] = None
    in_relearn_note = False

    for r in range(1, ws.max_row + 1):
        c1_raw = nfc(ws.cell(r, 1).value)
        c2_raw = nfc(ws.cell(r, 2).value)
        c3_link = get_hyperlink(ws.cell(r, 3))  # File tổng hợp
        c4_link = get_hyperlink(ws.cell(r, 4))  # Bài giảng (YouTube)
        c5_link = get_hyperlink(ws.cell(r, 5))  # Đáp án viết tay
        c6_link = get_hyperlink(ws.cell(r, 6))  # File đề lẻ

        any_link = any([c3_link, c4_link, c5_link, c6_link])
        sec_hit = detect_section(c1_raw, is_lay_goc_sheet=False) if not any_link else None
        if sec_hit:
            current_sec = sec_hit
            in_relearn_note = False
            continue

        if current_sec is None:
            continue
        if c1_raw.upper().startswith("THẦY DẠY LẠI"):
            in_relearn_note = True
            continue
        if is_skip_header_row(c1_raw, c2_raw):
            continue
        if not c2_raw and not any_link:
            continue

        if c3_link:
            parsed_c3 = parse_drive_link(c3_link)
            if parsed_c3 and current_sec not in chapter_docs:
                chapter_docs[current_sec] = {
                    "label": nfc(ws.cell(r, 3).value) or "Tài liệu tổng hợp",
                    **parsed_c3,
                }

        yt_id = extract_youtube_id(c4_link)
        ans_doc = parse_drive_link(c5_link)
        exam_doc = parse_drive_link(c6_link)
        title = c2_raw
        if not title:
            continue

        stt_val = c1_raw.rstrip(".0") if re.match(r"^\d+\.0$", c1_raw) else c1_raw
        videos.append({
            "section": current_sec,
            "stt": stt_val,
            "title": title,
            "title_norm": norm_match(title),
            "is_relearn": in_relearn_note,
            "priority": ("ưu tiên học lại" in title.lower()) or is_yellow_fill(ws.cell(r, 2)),
            "youtube_id": yt_id,
            "ans_doc": ans_doc,
            "exam_doc": exam_doc,
            "row": r,
        })

    return videos, chapter_docs


# ---------------------------------------------------------------------------
# 5. GHÉP BÀI THEO CHƯƠNG + ĐỘ TƯƠNG ĐỒNG TÊN BÀI (KHÔNG GHÉP MÙ THEO STT)
# ---------------------------------------------------------------------------
def merge_pdf_and_videos(
    pdf_items: List[Dict],
    video_items: List[Dict],
    threshold: float = 0.72,
) -> Tuple[List[Dict], List[Dict], List[Dict]]:
    by_sec_pdf: Dict[str, List[int]] = {}
    for idx, it in enumerate(pdf_items):
        by_sec_pdf.setdefault(it["section"], []).append(idx)

    used_pdf_idx = set()
    matched_count = 0
    video_only: List[Dict] = []

    for v in video_items:
        sec = v["section"]
        candidates = [i for i in by_sec_pdf.get(sec, []) if i not in used_pdf_idx]
        best_idx = None
        best_score = 0.0

        for i in candidates:
            p = pdf_items[i]
            if not v["title_norm"] or not p["title_norm"]:
                continue
            if v["title_norm"] == p["title_norm"]:
                score = 1.0
            else:
                score = difflib.SequenceMatcher(None, v["title_norm"], p["title_norm"]).ratio()
            # Ưu tiên nhẹ nếu cùng nhánh "dạy lại"
            if v["is_relearn"] == p["is_relearn"]:
                score += 0.02
            if score > best_score:
                best_score = score
                best_idx = i

        if best_idx is not None and best_score >= threshold:
            p = pdf_items[best_idx]
            used_pdf_idx.add(best_idx)
            matched_count += 1
            if v["youtube_id"] and not p["youtube_id"]:
                p["youtube_id"] = v["youtube_id"]
                p["youtube_url"] = f"https://www.youtube.com/watch?v={v['youtube_id']}"
                p["youtube_embed"] = f"https://www.youtube.com/embed/{v['youtube_id']}"
                p["video_source"] = "video_sheet"
            if not p["answer_pdf"] and v["ans_doc"]:
                p["answer_pdf"] = v["ans_doc"]
            if not p["exam_pdf"] and v["exam_doc"]:
                p["exam_pdf"] = v["exam_doc"]
            if v["priority"]:
                p["priority"] = True
            p["source_row_video"] = v["row"]
        else:
            # Không khớp được bài PDF nào -> giữ lại nếu có YouTube hoặc PDF riêng để không mất dữ liệu
            if v["youtube_id"] or v["ans_doc"] or v["exam_doc"]:
                video_only.append(v)

    # Bổ sung các bài chỉ có ở file video vào danh sách chính
    for v in video_only:
        pdf_items.append({
            "id": f"{v['section']}_v{v['row']}",
            "section": v["section"],
            "stt": v["stt"],
            "title": v["title"],
            "title_norm": v["title_norm"],
            "priority": v["priority"],
            "is_relearn": v["is_relearn"],
            "youtube_id": v["youtube_id"],
            "youtube_url": f"https://www.youtube.com/watch?v={v['youtube_id']}" if v["youtube_id"] else None,
            "youtube_embed": f"https://www.youtube.com/embed/{v['youtube_id']}" if v["youtube_id"] else None,
            "video_source": "video_sheet_only" if v["youtube_id"] else None,
            "exam_pdf": v["exam_doc"],
            "answer_pdf": v["ans_doc"],
            "chapter_doc": None,
            "source_row_pdf": None,
            "source_row_video": v["row"],
        })

    # Các bài PDF (thuộc nhóm chương có trong file video) nhưng chưa ghép được YouTube
    video_sections = set(v["section"] for v in video_items)
    pdf_without_video = [
        it for it in pdf_items
        if it["section"] in video_sections and not it["youtube_id"] and it["source_row_pdf"] is not None
    ]

    print(f"Matched PDF <-> Video pairs: {matched_count}")
    print(f"Added video-only lessons: {len(video_only)}")
    print(f"PDF lessons without YouTube in shared sections: {len(pdf_without_video)}")
    return pdf_items, video_only, pdf_without_video


# ---------------------------------------------------------------------------
# 6. XUẤT JSON & BÁO CÁO ĐỐI SOÁT
# ---------------------------------------------------------------------------
def build_output(pdf_path: str, video_path: str, out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    wb_pdf = openpyxl.load_workbook(pdf_path, data_only=False)
    wb_vid = openpyxl.load_workbook(video_path, data_only=False)

    main_items, ch_docs_pdf = parse_pdf_main_sheet(wb_pdf)
    lg_items, ch_docs_lg = parse_lay_goc_sheet(wb_pdf)
    vid_items, ch_docs_vid = parse_video_sheet(wb_vid)

    merged_main, video_only, pdf_no_yt = merge_pdf_and_videos(main_items, vid_items)

    # Hợp nhất tài liệu tổng hợp theo chương (ưu tiên file PDF, fallback file Video)
    all_ch_docs: Dict[str, Dict] = {}
    all_ch_docs.update(ch_docs_vid)
    all_ch_docs.update(ch_docs_lg)
    all_ch_docs.update(ch_docs_pdf)

    all_lessons = merged_main + lg_items

    # Gom theo section giữ đúng thứ tự TAB_META & SECTION_META
    sections_dict: Dict[str, List[Dict]] = {}
    for lesson in all_lessons:
        sec_id = lesson["section"]
        if sec_id not in SECTION_META:
            continue
        # Bỏ field nội bộ trước khi xuất JSON
        clean = {k: v for k, v in lesson.items() if k not in ("title_norm",)}
        sections_dict.setdefault(sec_id, []).append(clean)

    # Sắp xếp mỗi section theo vị trí dòng nguồn để giữ đúng trình tự học
    for sec_id, lst in sections_dict.items():
        lst.sort(key=lambda x: (
            x["source_row_pdf"] if x["source_row_pdf"] is not None else 9999,
            x["source_row_video"] if x["source_row_video"] is not None else 9999,
        ))

    sections_out = []
    tab_order = {t["id"]: i for i, t in enumerate(TAB_META)}
    for sec_id, meta in sorted(
        SECTION_META.items(),
        key=lambda kv: (tab_order.get(kv[1]["tab"], 99), int(kv[1]["order"])),
    ):
        lessons = sections_dict.get(sec_id, [])
        if not lessons:
            continue
        sections_out.append({
            "id": sec_id,
            "tab": meta["tab"],
            "title": meta["title"],
            "order": int(meta["order"]),
            "chapter_doc": all_ch_docs.get(sec_id),
            "stats": {
                "total": len(lessons),
                "with_youtube": sum(1 for x in lessons if x["youtube_id"]),
                "with_exam_pdf": sum(1 for x in lessons if x["exam_pdf"]),
                "with_answer_pdf": sum(1 for x in lessons if x["answer_pdf"]),
                "priority": sum(1 for x in lessons if x["priority"]),
            },
            "lessons": lessons,
        })

    total_lessons = sum(s["stats"]["total"] for s in sections_out)
    payload = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "stats": {
            "total_sections": len(sections_out),
            "total_lessons": total_lessons,
            "total_with_youtube": sum(s["stats"]["with_youtube"] for s in sections_out),
            "total_with_exam_pdf": sum(s["stats"]["with_exam_pdf"] for s in sections_out),
            "total_with_answer_pdf": sum(s["stats"]["with_answer_pdf"] for s in sections_out),
            "total_priority": sum(s["stats"]["priority"] for s in sections_out),
        },
        "tabs": TAB_META,
        "sections": sections_out,
    }

    json_path = os.path.join(out_dir, "hoa12.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    report_path = os.path.join(out_dir, "unmatched.txt")
    with open(report_path, "w", encoding="utf-8") as f:
        f.write("BÁO CÁO ĐỐI SOÁT DỮ LIỆU HÓA 12 (TỰ ĐỘNG SINH BỞI build_data.py)\n")
        f.write("=" * 72 + "\n")
        f.write(f"Tổng số section: {payload['stats']['total_sections']}\n")
        f.write(f"Tổng số bài học/đề: {payload['stats']['total_lessons']}\n")
        f.write(f"Số mục có YouTube nhúng: {payload['stats']['total_with_youtube']}\n")
        f.write(f"Số mục có PDF đề: {payload['stats']['total_with_exam_pdf']}\n")
        f.write(f"Số mục có PDF đáp án: {payload['stats']['total_with_answer_pdf']}\n")
        f.write(f"Số bài Ưu tiên học lại: {payload['stats']['total_priority']}\n\n")

        f.write(f"1. BÀI CHỈ CÓ Ở FILE VIDEO (đã tự thêm vào JSON để không mất link): {len(video_only)}\n")
        f.write("-" * 72 + "\n")
        for v in video_only:
            yt = f"youtu.be/{v['youtube_id']}" if v["youtube_id"] else "không có YT"
            f.write(f"  [{v['section']}] R{v['row']}: {v['title']} ({yt})\n")

        f.write(f"\n2. BÀI PDF CHƯA GHÉP ĐƯỢC YOUTUBE (trong các chương có ở file video): {len(pdf_no_yt)}\n")
        f.write("-" * 72 + "\n")
        for p in pdf_no_yt:
            f.write(f"  [{p['section']}] R{p['source_row_pdf']}: {p['title']}\n")

    print(f"Saved JSON -> {json_path}")
    print(f"Saved report -> {report_path}")
    print("Summary:", json.dumps(payload["stats"], ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description="Chuyển 2 file Excel Hóa 12 thành data/hoa12.json")
    parser.add_argument("--pdf", default="raw_excel/hoa12_pdf.xlsx", help="Đường dẫn file Excel PDF")
    parser.add_argument("--video", default="raw_excel/hoa12_video.xlsx", help="Đường dẫn file Excel Video")
    parser.add_argument("--out-dir", default=".", help="Thư mục xuất hoa12.json và unmatched.txt (mặc định: thư mục hiện tại)")
    args = parser.parse_args()
    build_output(args.pdf, args.video, args.out_dir)


if __name__ == "__main__":
    main()