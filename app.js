/**
 * app.js — Logic hiển thị & tra cứu cho Web Tĩnh Ôn Thi Hóa Học 12
 *
 * Nguyên tắc thiết kế:
 * - Đọc trực tiếp dữ liệu từ ./hoa12.json (fallback ./data/hoa12.json).
 * - Không hardcode số lượng bài, tên tab hay tên chuyên đề: sau này chỉ cần
 *   chạy lại `python3 build_data.py` là web tự cập nhật toàn bộ nội dung mới.
 * - Không nạp sẵn bất kỳ <iframe> YouTube/Google Drive nào khi mở trang.
 */

import { loadQuizRegistry, hasDigitizedQuiz, getExtraQuizzesForSection, initQuizEngine } from "./quiz.js";

const DATA_URLS = ["./hoa12.json", "./data/hoa12.json"];

const state = {
  data: null,
  activeTabId: "",
  activeSectionId: "",
  searchQuery: "",
  searchNorm: "",
  resourceFilter: "all", // 'all' | 'priority' | 'youtube' | 'exam' | 'answer'
  searchAllTabs: false,
  lessonMap: new Map(),
  sectionMap: new Map(),
  viewerLessonId: null,
  viewerMediaType: null,
};

/* --------------------------------------------------------------------------
 * 1. HÀM TIỆN ÍCH XỬ LÝ TIẾNG VIỆT & BẢO MẬT HTML
 * -------------------------------------------------------------------------- */

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Chuẩn hóa chuỗi tiếng Việt về không dấu, chữ thường để tìm kiếm linh hoạt
 * (gõ "dien phan" hoặc "điện phân" đều khớp).
 */
function normalizeVi(text) {
  if (!text) return "";
  return String(text)
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Lược bỏ cụm "(Ưu tiên học lại)" lặp lại ở cuối tiêu đề khi bài đã có nhãn Ưu tiên.
 */
function formatLessonTitle(rawTitle, isPriority) {
  if (!rawTitle) return "Bài học chưa đặt tên";
  let cleaned = String(rawTitle).trim();
  if (isPriority) {
    cleaned = cleaned.replace(/\s*\(ưu tiên học lại\)\s*/gi, " ").replace(/\s+/g, " ").trim();
  }
  return cleaned || String(rawTitle).trim();
}

function formatGeneratedDate(isoString) {
  if (!isoString) return "";
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return isoString;
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(dt);
}

/* --------------------------------------------------------------------------
 * 2. TẢI & LẬP CHỈ MỤC DỮ LIỆU TỪ hoa12.json
 * -------------------------------------------------------------------------- */

async function fetchCourseJson() {
  let lastError = null;
  for (const relUrl of DATA_URLS) {
    const resolvedUrl = new URL(relUrl, import.meta.url).href;
    try {
      const res = await fetch(resolvedUrl, { cache: "no-cache" });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} khi tải ${relUrl}`);
        continue;
      }
      const json = await res.json();
      if (!json || !Array.isArray(json.tabs) || !Array.isArray(json.sections)) {
        throw new Error("Cấu trúc hoa12.json thiếu mảng 'tabs' hoặc 'sections'.");
      }
      return json;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Không thể tải tệp dữ liệu hoa12.json.");
}

function indexCourseData(data) {
  state.lessonMap.clear();
  state.sectionMap.clear();

  for (const section of data.sections) {
    section._titleNorm = normalizeVi(section.title);
    const lessons = Array.isArray(section.lessons) ? section.lessons : [];

    for (const lesson of lessons) {
      lesson._displayTitle = formatLessonTitle(lesson.title, Boolean(lesson.priority));
      lesson._searchNorm = normalizeVi(
        `${lesson.stt || ""} ${lesson.title || ""} ${lesson.note || ""} ${section.title || ""}`
      );
      state.lessonMap.set(lesson.id, { lesson, section });
    }
    state.sectionMap.set(section.id, section);
  }
}

/* --------------------------------------------------------------------------
 * 3. ĐỒNG BỘ URL HASH (#tab=...&sec=...)
 * -------------------------------------------------------------------------- */

function readUrlHash(tabs) {
  const raw = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(raw);
  const tabParam = params.get("tab");
  const secParam = params.get("sec");

  let validTab = tabs.find((t) => t.id === tabParam)?.id || "";
  if (!validTab && secParam && state.sectionMap.has(secParam)) {
    validTab = state.sectionMap.get(secParam).tab;
  }
  if (!validTab && tabs.length > 0) {
    validTab = tabs[0].id;
  }
  return {
    tabId: validTab,
    secId: secParam && state.sectionMap.has(secParam) ? secParam : "",
  };
}

function writeUrlHash(tabId, secId = "") {
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (tabId) params.set("tab", tabId);
  else params.delete("tab");
  if (secId) params.set("sec", secId);
  else params.delete("sec");
  const nextHash = `#${params.toString()}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, "", nextHash);
  }
}

/* --------------------------------------------------------------------------
 * 4. LOGIC LỌC BÀI HỌC & TÍNH TOÁN THỐNG KÊ THEO BỘ LỌC
 * -------------------------------------------------------------------------- */

function hasActiveFilter() {
  return Boolean(state.searchNorm) || state.resourceFilter !== "all";
}

function lessonMatchesFilter(lesson) {
  if (state.resourceFilter === "priority" && !lesson.priority) return false;
  if (state.resourceFilter === "youtube" && !lesson.youtube_id) return false;
  if (state.resourceFilter === "exam" && !lesson.exam_pdf) return false;
  if (state.resourceFilter === "answer" && !lesson.answer_pdf) return false;

  if (state.searchNorm) {
    // Khớp tất cả các cụm từ người dùng gõ (không phụ thuộc thứ tự từ)
    const tokens = state.searchNorm.split(" ").filter(Boolean);
    for (const token of tokens) {
      if (!lesson._searchNorm.includes(token)) {
        return false;
      }
    }
  }
  return true;
}

function computeFilteredByTab() {
  const byTab = new Map();
  if (!state.data) return byTab;

  for (const tab of state.data.tabs) {
    byTab.set(tab.id, {
      tab,
      sections: [],
      matchedLessons: 0,
      totalLessons: 0,
    });
  }

  for (const section of state.data.sections) {
    const bucket = byTab.get(section.tab);
    if (!bucket) continue;

    const lessons = Array.isArray(section.lessons) ? section.lessons : [];
    bucket.totalLessons += lessons.length;

    const matched = hasActiveFilter() ? lessons.filter(lessonMatchesFilter) : lessons;
    if (matched.length > 0) {
      bucket.sections.push({ section, lessons: matched });
      bucket.matchedLessons += matched.length;
    }
  }

  return byTab;
}

/* --------------------------------------------------------------------------
 * 5. RENDER GIAO DIỆN (STATS, 4 TAB, MỤC LỤC & DANH SÁCH BÀI HỌC)
 * -------------------------------------------------------------------------- */

const ICON_PLAY = `<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.3 4.4a1 1 0 0 1 1.5-.86l8.4 5.1a1 1 0 0 1 0 1.72l-8.4 5.1a1 1 0 0 1-1.5-.86V4.4Z"/></svg>`;
const ICON_DOC = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 2.8h5.6L15.5 6.7v9.5a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1Z"/><path d="M11.3 2.9v4h4"/><path d="M7.5 10.5h5M7.5 13.5h3.5" stroke-linecap="round"/></svg>`;
const ICON_CHECK = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M5.5 10.3l3 3 6-6.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_FOLDER = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.8 5.6a1.4 1.4 0 0 1 1.4-1.4h3.7l1.7 1.8h6.2a1.4 1.4 0 0 1 1.4 1.4v7.4a1.4 1.4 0 0 1-1.4 1.4H4.2a1.4 1.4 0 0 1-1.4-1.4V5.6Z"/></svg>`;
const ICON_CHEVRON = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5.5 7.8 10 12.3l4.5-4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function renderHeaderStats(data) {
  const stats = data.stats || {};
  const totalLessons = stats.total_lessons ?? data.sections.reduce((acc, s) => acc + (s.lessons?.length || 0), 0);
  const totalSections = stats.total_sections ?? data.sections.length;
  const totalVideos = stats.total_with_youtube ?? 0;
  const totalPriority = stats.total_priority ?? 0;

  document.getElementById("stat-lessons").textContent = totalLessons;
  document.getElementById("stat-sections").textContent = totalSections;
  document.getElementById("stat-videos").textContent = totalVideos;
  document.getElementById("stat-priority").textContent = totalPriority;

  const formattedDate = formatGeneratedDate(data.generated_at);
  if (formattedDate) {
    const footerEl = document.getElementById("footer-updated-at");
    footerEl.innerHTML = `Dữ liệu cập nhật: <strong>${escapeHtml(formattedDate)}</strong> • Chạy <code>python3 build_data.py</code> để làm mới`;
  }
}

function renderTabs(byTab) {
  const tablist = document.getElementById("tablist");
  const tabPanel = document.getElementById("tab-panel");
  const filtering = hasActiveFilter();

  const html = state.data.tabs
    .map((tab) => {
      const bucket = byTab.get(tab.id);
      const isSelected = !state.searchAllTabs && tab.id === state.activeTabId;
      const count = filtering ? bucket?.matchedLessons ?? 0 : bucket?.totalLessons ?? 0;

      return `
        <button
          type="button"
          class="tab-btn"
          role="tab"
          id="tab-${escapeHtml(tab.id)}"
          data-tab-id="${escapeHtml(tab.id)}"
          aria-selected="${isSelected ? "true" : "false"}"
          tabindex="${isSelected ? "0" : "-1"}"
        >
          <span>${escapeHtml(tab.label)}</span>
          <span class="tab-count">${count}</span>
        </button>
      `;
    })
    .join("");

  tablist.innerHTML = html;
  if (state.activeTabId) {
    tabPanel.setAttribute("aria-labelledby", `tab-${state.activeTabId}`);
  }
}

function renderToc(visibleEntries, activeTabMeta) {
  const tocDesc = document.getElementById("toc-tab-desc");
  const tocList = document.getElementById("toc-list");

  if (state.searchAllTabs && hasActiveFilter()) {
    tocDesc.textContent = "Đang gộp kết quả tìm kiếm trên toàn bộ 4 phân mục.";
  } else if (activeTabMeta) {
    tocDesc.textContent = activeTabMeta.description || "";
  }

  if (visibleEntries.length === 0) {
    tocList.innerHTML = `<li class="toc-item"><span class="toc-tab-desc">Không có chuyên đề khớp bộ lọc.</span></li>`;
    return;
  }

  tocList.innerHTML = visibleEntries
    .map(({ section, lessons }) => {
      const isActive = section.id === state.activeSectionId;
      return `
        <li class="toc-item">
          <a
            href="#tab=${encodeURIComponent(section.tab)}&sec=${encodeURIComponent(section.id)}"
            class="toc-link${isActive ? " is-active" : ""}"
            data-sec-jump="${escapeHtml(section.id)}"
          >
            <span class="toc-link-label">${escapeHtml(section.title)}</span>
            <span class="toc-link-count">${lessons.length}</span>
          </a>
        </li>
      `;
    })
    .join("");
}

function renderChapterDocBar(section) {
  const doc = section.chapter_doc;
  if (!doc || !doc.url) return "";

  const label = doc.label || "Tài liệu tổng hợp cả chương";
  // Nếu là thư mục Google Drive thì mở tab mới trực tiếp (tránh lỗi quyền nhúng folder trên di động)
  if (doc.type === "file" && doc.preview_url) {
    return `
      <div class="chapter-doc-bar">
        <div class="chapter-doc-info">
          ${ICON_DOC}
          <span>${escapeHtml(label)}</span>
        </div>
        <button
          type="button"
          class="chapter-doc-action"
          data-action="open-section-doc"
          data-section-id="${escapeHtml(section.id)}"
        >
          Xem tài liệu chương
        </button>
      </div>
    `;
  }

  return `
    <div class="chapter-doc-bar">
      <div class="chapter-doc-info">
        ${ICON_FOLDER}
        <span>${escapeHtml(label)}</span>
      </div>
      <a
        class="chapter-doc-action"
        href="${escapeHtml(doc.url)}"
        target="_blank"
        rel="noopener noreferrer"
      >
        Mở thư mục Drive ↗
      </a>
    </div>
  `;
}

function getQuizButtonLabel(sectionId) {
  const sec = state.sectionMap.get(sectionId);
  return sec?.tab === "de_thi" ? "Phòng thi" : "Làm bài";
}

function renderLessonActions(lesson) {
  const buttons = [];

  if (hasDigitizedQuiz(lesson.id)) {
    const qLabel = getQuizButtonLabel(lesson.section);
    buttons.push(`
      <button
        type="button"
        class="action-btn action-btn--quiz"
        data-open-quiz="${escapeHtml(lesson.id)}"
        aria-label="${escapeHtml(qLabel)} online: ${escapeHtml(lesson._displayTitle)}"
      >
        <span>📝 ${escapeHtml(qLabel)}</span>
      </button>
    `);
  }

  if (lesson.youtube_id) {
    buttons.push(`
      <button
        type="button"
        class="action-btn action-btn--video"
        data-action="open-media"
        data-lesson-id="${escapeHtml(lesson.id)}"
        data-media="youtube"
        aria-label="Xem video: ${escapeHtml(lesson._displayTitle)}"
      >
        ${ICON_PLAY}
        <span>Video</span>
      </button>
    `);
  }

  if (lesson.exam_pdf && lesson.exam_pdf.url) {
    if (lesson.exam_pdf.type === "folder") {
      buttons.push(`
        <a
          class="action-btn action-btn--exam"
          href="${escapeHtml(lesson.exam_pdf.url)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          ${ICON_FOLDER}
          <span>Đề PDF ↗</span>
        </a>
      `);
    } else {
      buttons.push(`
        <button
          type="button"
          class="action-btn action-btn--exam"
          data-action="open-media"
          data-lesson-id="${escapeHtml(lesson.id)}"
          data-media="exam"
          aria-label="Xem đề PDF: ${escapeHtml(lesson._displayTitle)}"
        >
          ${ICON_DOC}
          <span>Đề PDF</span>
        </button>
      `);
    }
  }

  if (lesson.answer_pdf && lesson.answer_pdf.url) {
    if (lesson.answer_pdf.type === "folder") {
      buttons.push(`
        <a
          class="action-btn action-btn--answer"
          href="${escapeHtml(lesson.answer_pdf.url)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          ${ICON_FOLDER}
          <span>Đáp án ↗</span>
        </a>
      `);
    } else {
      buttons.push(`
        <button
          type="button"
          class="action-btn action-btn--answer"
          data-action="open-media"
          data-lesson-id="${escapeHtml(lesson.id)}"
          data-media="answer"
          aria-label="Xem đáp án: ${escapeHtml(lesson._displayTitle)}"
        >
          ${ICON_CHECK}
          <span>Đáp án</span>
        </button>
      `);
    }
  }

  // Fallback nếu bài chỉ có link chapter_doc cấp dòng
  if (buttons.length === 0 && lesson.chapter_doc && lesson.chapter_doc.url) {
    buttons.push(`
      <a
        class="action-btn action-btn--exam"
        href="${escapeHtml(lesson.chapter_doc.url)}"
        target="_blank"
        rel="noopener noreferrer"
      >
        ${ICON_FOLDER}
        <span>Tài liệu ↗</span>
      </a>
    `);
  }

  // Edge Case: 31 bài/đề đang chờ cập nhật link trong hoa12.json
  if (buttons.length === 0) {
    return `<span class="status-pending">Đang cập nhật</span>`;
  }

  return buttons.join("");
}

function renderLessonRow(lesson) {
  const sttDisplay = lesson.stt ? escapeHtml(lesson.stt) : "•";
  const priorityBadge = lesson.priority
    ? `<span class="badge-priority">★ Ưu tiên ôn</span>`
    : "";
  const relearnBadge = lesson.is_relearn
    ? `<span class="badge-relearn">Học lại từ đầu</span>`
    : "";
  const noteHtml = lesson.note
    ? `<p class="lesson-note">${escapeHtml(lesson.note)}</p>`
    : "";

  return `
    <li class="lesson-row${lesson.priority ? " lesson-row--priority" : ""}" id="lesson-${escapeHtml(lesson.id)}">
      <div class="lesson-stt" aria-hidden="true">${sttDisplay}</div>
      <div class="lesson-body">
        <div class="lesson-title-wrap">
          <h3 class="lesson-title">${escapeHtml(lesson._displayTitle)}</h3>
          ${priorityBadge}
          ${relearnBadge}
        </div>
        ${noteHtml}
      </div>
      <div class="lesson-actions">
        ${renderLessonActions(lesson)}
      </div>
    </li>
  `;
}

function renderSections(visibleEntries, byTab) {
  const container = document.getElementById("sections-container");
  const banner = document.getElementById("result-banner");
  const bannerText = document.getElementById("result-banner-text");
  const scopeBtn = document.getElementById("toggle-all-tabs-btn");

  const filtering = hasActiveFilter();
  let globalMatched = 0;
  for (const bucket of byTab.values()) {
    globalMatched += bucket.matchedLessons;
  }

  if (filtering) {
    scopeBtn.hidden = false;
    scopeBtn.setAttribute("aria-pressed", state.searchAllTabs ? "true" : "false");
    scopeBtn.textContent = `Tìm trên cả 4 tab (${globalMatched})`;

    const shownLessons = visibleEntries.reduce((sum, item) => sum + item.lessons.length, 0);
    const scopeLabel = state.searchAllTabs
      ? "trên toàn bộ 4 tab"
      : `trong mục "${state.data.tabs.find((t) => t.id === state.activeTabId)?.label || ""}"`;
    bannerText.textContent = `Tìm thấy ${shownLessons} bài học thuộc ${visibleEntries.length} chuyên đề ${scopeLabel}.`;
    banner.hidden = false;
  } else {
    scopeBtn.hidden = true;
    state.searchAllTabs = false;
    banner.hidden = true;
  }

  if (visibleEntries.length === 0) {
    const currentTabLabel =
      state.data.tabs.find((t) => t.id === state.activeTabId)?.label || "tab hiện tại";
    const otherMatches = globalMatched;

    const hintOtherTabs =
      !state.searchAllTabs && otherMatches > 0
        ? `<button type="button" class="action-btn action-btn--video" data-action="enable-all-tabs">Xem ${otherMatches} kết quả ở các tab khác</button>`
        : "";

    container.innerHTML = `
      <div class="state-card">
        <h2 class="state-title">Không tìm thấy bài học phù hợp</h2>
        <p class="state-desc">
          ${
            !state.searchAllTabs && otherMatches > 0
              ? `Không có kết quả khớp trong mục <strong>${escapeHtml(currentTabLabel)}</strong>, nhưng có <strong>${otherMatches}</strong> bài học khớp ở các phân mục khác.`
              : `Không có bài giảng hoặc đề thi nào khớp với điều kiện tìm kiếm hiện tại.`
          }
        </p>
        <div class="state-actions">
          ${hintOtherTabs}
          <button type="button" class="action-btn action-btn--answer" data-action="reset-filters">Xóa bộ lọc &amp; tìm kiếm</button>
        </div>
      </div>
    `;
    return;
  }

  const tabLabelMap = new Map(state.data.tabs.map((t) => [t.id, t.label]));

  container.innerHTML = visibleEntries
    .map(({ section, lessons }, idx) => {
      // Chỉ áp dụng content-visibility: auto cho các mục nằm dưới màn hình đầu tiên (idx >= 2)
      const deferredClass = idx >= 2 ? " is-deferred" : "";
      const videoCount = lessons.filter((l) => l.youtube_id).length;
      const examCount = lessons.filter((l) => l.exam_pdf).length;
      const prioCount = lessons.filter((l) => l.priority).length;

      const eyebrow = state.searchAllTabs
        ? `<span class="chapter-eyebrow">${escapeHtml(tabLabelMap.get(section.tab) || section.tab)}</span>`
        : "";

      const metaParts = [`<span class="chapter-meta-item">${lessons.length} bài</span>`];
      if (videoCount > 0) {
        metaParts.push(`<span class="chapter-meta-item">• ${videoCount} video</span>`);
      }
      if (examCount > 0) {
        metaParts.push(`<span class="chapter-meta-item">• ${examCount} đề PDF</span>`);
      }
      if (prioCount > 0) {
        metaParts.push(
          `<span class="chapter-meta-item chapter-meta-item--priority">• ★ ${prioCount} ưu tiên</span>`
        );
      }

      const sectionLessonIds = (section.lessons || []).map((l) => l.id);
      const extraQuizzes = getExtraQuizzesForSection(section.id, sectionLessonIds);
      const extraQuizzesHtml = extraQuizzes.length
        ? `
          <div class="section-quizzes-bar">
            <div class="section-quizzes-head">
              <strong>Bộ đề số hóa online (${extraQuizzes.length} đề)</strong>
              <span>Bấm chọn đề để làm trực tiếp trong Phòng thi</span>
            </div>
            <div class="section-quizzes-grid">
              ${extraQuizzes
                .map((qz) => {
                  const m = /_d(\d+)$/i.exec(qz.id);
                  const shortLabel = m ? `Đề ${m[1].padStart(2, "0")}` : qz.id;
                  const fullTitle = qz.title || qz.id;
                  const qCount = qz.question_count || qz.total_questions || "";
                  return `
                    <button
                      type="button"
                      class="section-quiz-chip"
                      data-open-quiz="${escapeHtml(qz.id)}"
                      title="${escapeHtml(fullTitle)}"
                    >
                      <span>📝 ${escapeHtml(shortLabel)}</span>
                      ${qCount ? `<small>${escapeHtml(qCount)}c</small>` : ""}
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : "";

      return `
        <section class="chapter-card${deferredClass}" id="sec-${escapeHtml(section.id)}">
          <details class="chapter-details" open>
            <summary class="chapter-summary">
              <div class="chapter-summary-main">
                ${eyebrow}
                <h2 class="chapter-title">${escapeHtml(section.title)}</h2>
                <div class="chapter-meta">${metaParts.join("")}</div>
              </div>
              <span class="chapter-chevron" aria-hidden="true">${ICON_CHEVRON}</span>
            </summary>
            ${renderChapterDocBar(section)}
            ${extraQuizzesHtml}
            <ol class="lesson-list">
              ${lessons.map(renderLessonRow).join("")}
            </ol>
          </details>
        </section>
      `;
    })
    .join("");
}

function renderApp() {
  if (!state.data) return;

  const byTab = computeFilteredByTab();
  renderTabs(byTab);

  let visibleEntries = [];
  if (state.searchAllTabs && hasActiveFilter()) {
    for (const bucket of byTab.values()) {
      visibleEntries.push(...bucket.sections);
    }
  } else {
    visibleEntries = byTab.get(state.activeTabId)?.sections || [];
  }

  const activeTabMeta = state.data.tabs.find((t) => t.id === state.activeTabId);
  renderToc(visibleEntries, activeTabMeta);
  renderSections(visibleEntries, byTab);
}

/* --------------------------------------------------------------------------
 * 6. HỘP THOẠI XEM TRỰC TIẾP VIDEO YOUTUBE & PDF (<dialog closedby="any">)
 * -------------------------------------------------------------------------- */

function getLessonMediaDescriptor(lesson, mediaType) {
  if (mediaType === "youtube" && lesson.youtube_id) {
    return {
      type: "youtube",
      label: "▶ Video",
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(lesson.youtube_id)}?rel=0`,
      externalUrl: lesson.youtube_url || `https://www.youtube.com/watch?v=${encodeURIComponent(lesson.youtube_id)}`,
      isVideo: true,
    };
  }
  if (mediaType === "exam" && lesson.exam_pdf && lesson.exam_pdf.type !== "folder") {
    return {
      type: "exam",
      label: "Đề PDF",
      embedUrl: lesson.exam_pdf.preview_url || lesson.exam_pdf.url,
      externalUrl: lesson.exam_pdf.url,
      isVideo: false,
    };
  }
  if (mediaType === "answer" && lesson.answer_pdf && lesson.answer_pdf.type !== "folder") {
    return {
      type: "answer",
      label: "Đáp án",
      embedUrl: lesson.answer_pdf.preview_url || lesson.answer_pdf.url,
      externalUrl: lesson.answer_pdf.url,
      isVideo: false,
    };
  }
  return null;
}

function openLessonViewer(lessonId, mediaType) {
  const entry = state.lessonMap.get(lessonId);
  if (!entry) return;
  const { lesson, section } = entry;

  const descriptor = getLessonMediaDescriptor(lesson, mediaType);
  if (!descriptor) return;

  state.viewerLessonId = lessonId;
  state.viewerMediaType = mediaType;

  const dialog = document.getElementById("viewer-dialog");
  const secNameEl = document.getElementById("viewer-section-name");
  const titleEl = document.getElementById("viewer-title");
  const switcherEl = document.getElementById("viewer-switcher");
  const extLinkEl = document.getElementById("viewer-external-link");
  const stageEl = document.getElementById("viewer-stage");
  const iframeEl = document.getElementById("viewer-iframe");

  secNameEl.textContent = section.title;
  titleEl.textContent = lesson._displayTitle;
  extLinkEl.href = descriptor.externalUrl;

  // Tạo thanh chuyển đổi nhanh giữa Video / Đề PDF / Đáp án của cùng bài học
  const availableTypes = ["youtube", "exam", "answer"]
    .map((t) => getLessonMediaDescriptor(lesson, t))
    .filter(Boolean);

  if (availableTypes.length > 1) {
    switcherEl.hidden = false;
    switcherEl.innerHTML = availableTypes
      .map(
        (item) => `
          <button
            type="button"
            class="switcher-btn"
            data-switch-media="${escapeHtml(item.type)}"
            aria-pressed="${item.type === mediaType ? "true" : "false"}"
          >
            ${escapeHtml(item.label)}
          </button>
        `
      )
      .join("");
  } else {
    switcherEl.hidden = true;
    switcherEl.innerHTML = "";
  }

  // Gắn nút Làm bài / Phòng thi (hoặc trạng thái Chưa số hóa) cạnh Video | Đề PDF | Đáp án
  const quizSlotEl = document.getElementById("viewer-quiz-slot");
  const quizNoticeEl = document.getElementById("viewer-quiz-notice");
  if (quizNoticeEl) quizNoticeEl.hidden = true;

  if (quizSlotEl) {
    const qLabel = getQuizButtonLabel(section.id);
    if (hasDigitizedQuiz(lessonId)) {
      quizSlotEl.innerHTML = `
        <button
          type="button"
          class="viewer-quiz-btn viewer-quiz-btn--active"
          data-open-quiz="${escapeHtml(lessonId)}"
        >
          📝 ${escapeHtml(qLabel)}
        </button>
      `;
    } else {
      quizSlotEl.innerHTML = `
        <button
          type="button"
          class="viewer-quiz-btn viewer-quiz-btn--pending"
          data-show-undigitized="${escapeHtml(lessonId)}"
          aria-expanded="false"
        >
          ${escapeHtml(qLabel)} • Chưa số hóa
        </button>
      `;
    }
  }

  stageEl.classList.toggle("viewer-stage--video", descriptor.isVideo);
  if (iframeEl.src !== descriptor.embedUrl) {
    iframeEl.src = descriptor.embedUrl;
  }

  if (!dialog.open) {
    dialog.showModal();
  }
}

function openSectionDocViewer(sectionId) {
  const section = state.sectionMap.get(sectionId);
  if (!section || !section.chapter_doc) return;
  const doc = section.chapter_doc;

  state.viewerLessonId = null;
  state.viewerMediaType = null;

  const dialog = document.getElementById("viewer-dialog");
  document.getElementById("viewer-section-name").textContent = section.title;
  document.getElementById("viewer-title").textContent = doc.label || "Tài liệu tổng hợp cả chương";
  document.getElementById("viewer-external-link").href = doc.url;

  const switcherEl = document.getElementById("viewer-switcher");
  switcherEl.hidden = true;
  switcherEl.innerHTML = "";

  const quizSlotEl = document.getElementById("viewer-quiz-slot");
  if (quizSlotEl) quizSlotEl.innerHTML = "";
  const quizNoticeEl = document.getElementById("viewer-quiz-notice");
  if (quizNoticeEl) quizNoticeEl.hidden = true;

  const stageEl = document.getElementById("viewer-stage");
  const iframeEl = document.getElementById("viewer-iframe");
  stageEl.classList.remove("viewer-stage--video");
  iframeEl.src = doc.preview_url || doc.url;

  if (!dialog.open) {
    dialog.showModal();
  }
}

function setupViewerDialog() {
  const dialog = document.getElementById("viewer-dialog");
  const iframeEl = document.getElementById("viewer-iframe");
  const switcherEl = document.getElementById("viewer-switcher");
  const quizSlotEl = document.getElementById("viewer-quiz-slot");
  const quizNoticeEl = document.getElementById("viewer-quiz-notice");
  const quizNoticeText = document.getElementById("viewer-quiz-notice-text");

  // Chuyển đổi nhanh Video <-> Đề PDF <-> Đáp án ngay trong hộp thoại
  switcherEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-switch-media]");
    if (!btn || !state.viewerLessonId) return;
    openLessonViewer(state.viewerLessonId, btn.dataset.switchMedia);
  });

  // Bấm vào badge "Chưa số hóa" -> báo hướng dẫn rõ ràng, không tạo request 404
  quizSlotEl?.addEventListener("click", (event) => {
    const pendingBtn = event.target.closest("[data-show-undigitized]");
    if (!pendingBtn || !quizNoticeEl || !quizNoticeText) return;
    const lid = pendingBtn.dataset.showUndigitized;
    const willShow = quizNoticeEl.hidden;
    quizNoticeText.textContent = `Bài này chưa có tệp câu hỏi số hóa (quizzes/${lid}.json). Bạn có thể xem Đề PDF / Đáp án bên cạnh, hoặc trải nghiệm trước trên 2 đề mẫu:`;
    quizNoticeEl.hidden = !willShow;
    pendingBtn.setAttribute("aria-expanded", willShow ? "true" : "false");
  });

  // Dừng hẳn video/audio và giải phóng bộ nhớ iframe ngay khi đóng hộp thoại
  dialog.addEventListener("close", () => {
    iframeEl.removeAttribute("src");
    dialog.returnValue = "";
    if (quizNoticeEl) quizNoticeEl.hidden = true;
    state.viewerLessonId = null;
    state.viewerMediaType = null;
  });

  // Fallback light-dismiss cho trình duyệt chưa hỗ trợ thuộc tính closedby="any" (ví dụ Safari)
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = e.target === dialog && isOutside(e);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && e.target === dialog && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    });
  }
}

/* --------------------------------------------------------------------------
 * 7. GẮN SỰ KIỆN TƯƠNG TÁC (TAB, TÌM KIẾM, BỘ LỌC, MỤC LỤC)
 * -------------------------------------------------------------------------- */

function selectTab(tabId, { focusTab = false, keepAllTabsScope = false } = {}) {
  if (!state.data || !state.data.tabs.some((t) => t.id === tabId)) return;
  state.activeTabId = tabId;
  state.activeSectionId = "";
  if (!keepAllTabsScope) {
    state.searchAllTabs = false;
  }
  writeUrlHash(tabId, "");
  renderApp();

  const btn = document.getElementById(`tab-${tabId}`);
  if (btn) {
    btn.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusTab) btn.focus();
  }
}

function resetAllFilters() {
  const searchInput = document.getElementById("search-input");
  searchInput.value = "";
  state.searchQuery = "";
  state.searchNorm = "";
  state.resourceFilter = "all";
  state.searchAllTabs = false;

  document.getElementById("search-clear-btn").hidden = true;
  document.getElementById("search-kbd").hidden = false;

  for (const pill of document.querySelectorAll(".filter-pill[data-filter]")) {
    pill.setAttribute("aria-pressed", pill.dataset.filter === "all" ? "true" : "false");
  }

  renderApp();
}

function bindEvents() {
  const tablist = document.getElementById("tablist");
  const searchInput = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear-btn");
  const searchKbd = document.getElementById("search-kbd");
  const scopeBtn = document.getElementById("toggle-all-tabs-btn");
  const tocList = document.getElementById("toc-list");
  const sectionsContainer = document.getElementById("sections-container");

  // Click chuyển tab
  tablist.addEventListener("click", (event) => {
    const tabBtn = event.target.closest("[data-tab-id]");
    if (!tabBtn) return;
    selectTab(tabBtn.dataset.tabId);
  });

  // Điều hướng bàn phím chuẩn WAI-ARIA trên thanh Tab (ArrowLeft / ArrowRight / Home / End)
  tablist.addEventListener("keydown", (event) => {
    if (!state.data) return;
    const tabs = state.data.tabs;
    const currentIndex = tabs.findIndex((t) => t.id === state.activeTabId);
    if (currentIndex === -1) return;

    let nextIndex = -1;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      selectTab(tabs[nextIndex].id, { focusTab: true });
    }
  });

  // Tìm kiếm tức thì có debounce nhẹ 90ms để giữ INP mượt
  let debounceTimer = null;
  searchInput.addEventListener("input", () => {
    const val = searchInput.value;
    const hasText = val.length > 0;
    clearBtn.hidden = !hasText;
    searchKbd.hidden = hasText;

    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      state.searchQuery = val;
      state.searchNorm = normalizeVi(val);
      renderApp();
    }, 90);
  });

  clearBtn.addEventListener("click", () => {
    searchInput.value = "";
    clearBtn.hidden = true;
    searchKbd.hidden = false;
    state.searchQuery = "";
    state.searchNorm = "";
    renderApp();
    searchInput.focus();
  });

  // Phím tắt "/" để nhảy nhanh vào ô tìm kiếm trên máy tính
  document.addEventListener("keydown", (event) => {
    if (
      event.key === "/" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      document.activeElement !== searchInput &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "") &&
      !document.getElementById("viewer-dialog")?.open &&
      !document.getElementById("quiz-dialog")?.open
    ) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  // Cụm nút lọc theo loại tài nguyên
  document.querySelector(".filter-group").addEventListener("click", (event) => {
    const pill = event.target.closest(".filter-pill[data-filter]");
    if (!pill) return;

    const chosen = pill.dataset.filter;
    // Bấm lại vào bộ lọc đang bật (khác 'all') sẽ trở về 'all'
    const nextFilter = chosen !== "all" && state.resourceFilter === chosen ? "all" : chosen;
    state.resourceFilter = nextFilter;

    for (const btn of document.querySelectorAll(".filter-pill[data-filter]")) {
      btn.setAttribute("aria-pressed", btn.dataset.filter === nextFilter ? "true" : "false");
    }
    renderApp();
  });

  // Nút bật/tắt tìm trên cả 4 tab
  scopeBtn.addEventListener("click", () => {
    state.searchAllTabs = !state.searchAllTabs;
    renderApp();
  });

  document.getElementById("reset-filters-btn").addEventListener("click", resetAllFilters);

  // Mở hết / Thu gọn tất cả chuyên đề đang hiển thị
  document.getElementById("expand-all-btn").addEventListener("click", () => {
    for (const d of sectionsContainer.querySelectorAll("details.chapter-details")) {
      d.open = true;
    }
  });

  document.getElementById("collapse-all-btn").addEventListener("click", () => {
    for (const d of sectionsContainer.querySelectorAll("details.chapter-details")) {
      d.open = false;
    }
  });

  // Nhảy nhanh tới chuyên đề từ mục lục
  tocList.addEventListener("click", (event) => {
    const link = event.target.closest("[data-sec-jump]");
    if (!link) return;
    event.preventDefault();

    const secId = link.dataset.secJump;
    const secObj = state.sectionMap.get(secId);
    if (!secObj) return;

    state.activeSectionId = secId;
    writeUrlHash(secObj.tab, secId);

    for (const item of tocList.querySelectorAll(".toc-link")) {
      item.classList.toggle("is-active", item.dataset.secJump === secId);
    }

    const targetEl = document.getElementById(`sec-${secId}`);
    if (targetEl) {
      const details = targetEl.querySelector("details.chapter-details");
      if (details) details.open = true;
      targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // Ủy quyền sự kiện (Event Delegation) cho toàn bộ nút trong danh sách bài học
  sectionsContainer.addEventListener("click", (event) => {
    const actionEl = event.target.closest("[data-action]");
    if (!actionEl) return;

    const action = actionEl.dataset.action;
    if (action === "open-media") {
      openLessonViewer(actionEl.dataset.lessonId, actionEl.dataset.media);
    } else if (action === "open-section-doc") {
      openSectionDocViewer(actionEl.dataset.sectionId);
    } else if (action === "reset-filters") {
      resetAllFilters();
    } else if (action === "enable-all-tabs") {
      state.searchAllTabs = true;
      renderApp();
    }
  });

  // Đồng bộ khi người dùng bấm Back/Forward thay đổi hash
  window.addEventListener("hashchange", () => {
    if (!state.data) return;
    const { tabId, secId } = readUrlHash(state.data.tabs);
    if (tabId && tabId !== state.activeTabId) {
      state.activeTabId = tabId;
      state.activeSectionId = secId;
      renderApp();
    }
    if (secId) {
      document.getElementById(`sec-${secId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

/* --------------------------------------------------------------------------
 * 8. KHỞI ĐỘNG ỨNG DỤNG & XỬ LÝ LỖI TẢI DỮ LIỆU
 * -------------------------------------------------------------------------- */

function renderLoadError(error) {
  const container = document.getElementById("sections-container");
  const isFileProtocol = window.location.protocol === "file:";

  container.innerHTML = `
    <div class="state-card" role="alert">
      <h2 class="state-title">Không thể tải dữ liệu học liệu (hoa12.json)</h2>
      <p class="state-desc">
        ${
          isFileProtocol
            ? `Trình duyệt chặn đọc tệp JSON khi mở trực tiếp bằng giao thức <code>file://</code>. Hãy mở thư mục dự án và chạy máy chủ tĩnh bằng lệnh <code>python3 -m http.server 8000</code>.`
            : `Chi tiết lỗi: ${escapeHtml(error?.message || "Lỗi kết nối mạng hoặc thiếu tệp hoa12.json")}.`
        }
      </p>
      <div class="state-actions">
        <button type="button" class="action-btn action-btn--video" id="retry-load-btn">Thử tải lại</button>
      </div>
    </div>
  `;

  document.getElementById("retry-load-btn")?.addEventListener("click", () => {
    initApp();
  });
}

async function initApp() {
  try {
    const [data] = await Promise.all([fetchCourseJson(), loadQuizRegistry()]);
    state.data = data;
    indexCourseData(data);

    const { tabId, secId } = readUrlHash(data.tabs);
    state.activeTabId = tabId;
    state.activeSectionId = secId;

    renderHeaderStats(data);
    renderApp();

    if (secId) {
      requestAnimationFrame(() => {
        document.getElementById(`sec-${secId}`)?.scrollIntoView({ block: "start" });
      });
    }
  } catch (err) {
    renderLoadError(err);
  }
}

setupViewerDialog();
bindEvents();
initQuizEngine();
initApp();
