/**
 * quiz.js — Engine Làm Bài & Phòng Thi Online Native (Hóa Học 12)
 *
 * Tính năng cốt lõi:
 * 1. Đọc danh mục `./quizzes/index.json` một lần (không gây lỗi 404 cho bài chưa số hóa).
 * 2. Render động chỉ những phần có câu hỏi: `part1`, `part2`, `single_tf`, `part3`.
 * 3. Hỗ trợ KaTeX (+ mhchem), bảng HTML và ảnh minh họa an toàn (chống XSS, không tạo <img> rỗng).
 * 4. Chế độ linh hoạt theo JSON:
 *    - `mode`: "exam" | "practice" (có công tắc "Hiện đáp án ngay sau khi chọn").
 *    - `duration_minutes`: > 0 (đếm ngược, cảnh báo <= 5 phút, hết giờ tự nộp) | null/0 (đếm xuôi).
 *    - `scoring_mode`: "bgd" (lũy tiến Phần II chuẩn Bộ GD&ĐT) | "scale_10" (quy đổi thang 10).
 * 5. Lưu nháp tự động + khôi phục khi F5 + lưu lịch sử điểm vào `localStorage`.
 */

const QUIZ_INDEX_REL = "./quizzes/index.json";
const DRAFT_PREFIX = "wedhoa_quiz_draft_";
const HISTORY_KEY = "wedhoa_quiz_history";
const ACTIVE_SESSION_KEY = "wedhoa_active_quiz";

export const PART_DEFINITIONS = [
  {
    key: "part1",
    title: "PHẦN I. TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN",
    shortLabel: "PHẦN I",
    desc: "Mỗi câu hỏi thí sinh chỉ chọn một phương án đúng (A, B, C hoặc D).",
  },
  {
    key: "part2",
    title: "PHẦN II. TRẮC NGHIỆM ĐÚNG / SAI",
    shortLabel: "PHẦN II",
    desc: "Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn Đúng hoặc Sai.",
  },
  {
    key: "single_tf",
    title: "PHẦN ĐÚNG / SAI ĐƠN",
    shortLabel: "ĐÚNG/SAI ĐƠN",
    desc: "Xác định tính Đúng hoặc Sai cho từng phát biểu độc lập.",
  },
  {
    key: "part3",
    title: "PHẦN III. TRẮC NGHIỆM TRẢ LỜI NGẮN",
    shortLabel: "PHẦN III",
    desc: "Điền kết quả số vào ô trả lời (dấu phẩy hoặc dấu chấm thập phân đều hợp lệ).",
  },
];

const BGD_PART2_PROGRESSIVE = [0, 0.1, 0.25, 0.5, 1.0];

const ALLOWED_TAGS = new Set([
  "p", "br", "b", "strong", "i", "em", "u", "s", "sub", "sup",
  "span", "div", "ul", "ol", "li", "table", "thead", "tbody",
  "tr", "th", "td", "code", "pre", "blockquote", "hr",
]);

const ALLOWED_ATTRS = new Set(["class", "colspan", "rowspan", "scope", "align"]);

const quizState = {
  registry: new Map(), // lessonId -> metadata object
  registryLoaded: false,
  currentId: null,
  quizData: null,
  activeParts: [], // Array<{ def, questions }>
  answers: {
    part1: {},
    part2: {},
    single_tf: {},
    part3: {},
  },
  checkedPart3: {}, // qKey -> boolean (cho chế độ practice hiện đáp án ngay)
  flags: {}, // qKey -> boolean
  instantFeedback: true,
  submitted: false,
  isCountdown: true,
  remainingSeconds: 0,
  deadlineAt: null,
  elapsedSeconds: 0,
  timerId: null,
  draftDebounceId: null,
  onQuizCloseCallback: null,
};

/* --------------------------------------------------------------------------
 * 1. CHUẨN HÓA ĐÁP ÁN & CHẤM ĐIỂM (BGD & SCALE_10)
 * -------------------------------------------------------------------------- */

export function normalizeBooleanAnswer(val) {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "đúng" || s === "dung" || s === "d") return true;
    if (s === "false" || s === "sai" || s === "s") return false;
  }
  return Boolean(val);
}

/**
 * Chuẩn hóa đáp án trả lời ngắn: bỏ khoảng trắng thừa, đổi dấu phẩy sang dấu chấm.
 */
export function normalizeShortAnswer(raw) {
  if (raw === null || raw === undefined) return "";
  return String(raw)
    .trim()
    .replace(/,/g, ".")
    .replace(/^([+-])\s+/, "$1")
    .replace(/^\+/, "")
    .replace(/\s+/g, "");
}

export function isShortAnswerMatch(userInput, expectedAnswer) {
  const u = normalizeShortAnswer(userInput);
  const e = normalizeShortAnswer(expectedAnswer);
  if (!u || !e) return false;
  if (u.toLowerCase() === e.toLowerCase()) return true;

  // Giữ nguyên so khớp chuỗi chính xác nếu là mã chữ số có số 0 đứng đầu (VD: "0123")
  const hasLeadingZeroCode = /^0\d+$/.test(u) || /^0\d+$/.test(e);
  const numericPattern = /^-?(?:\d+\.?\d*|\.\d+)$/;
  if (!hasLeadingZeroCode && numericPattern.test(u) && numericPattern.test(e)) {
    return Math.abs(Number(u) - Number(e)) < 1e-9;
  }
  return false;
}

export function makeQKey(partKey, qId) {
  return `${partKey}_${qId}`;
}

export function getActiveParts(quizData) {
  const partsObj = quizData?.parts || {};
  const result = [];
  for (const def of PART_DEFINITIONS) {
    const list = partsObj[def.key];
    if (Array.isArray(list) && list.length > 0) {
      result.push({ def, questions: list });
    }
  }
  return result;
}

/**
 * Kiểm tra trạng thái làm bài của 1 câu: "empty" | "partial" | "answered"
 */
export function getQuestionCompletion(partKey, q, answers) {
  const id = String(q.id);
  if (partKey === "part1") {
    return answers.part1?.[id] ? "answered" : "empty";
  }
  if (partKey === "single_tf") {
    return typeof answers.single_tf?.[id] === "boolean" ? "answered" : "empty";
  }
  if (partKey === "part3") {
    const val = answers.part3?.[id];
    return val !== undefined && String(val).trim() !== "" ? "answered" : "empty";
  }
  if (partKey === "part2") {
    const pickedObj = answers.part2?.[id] || {};
    const itemKeys = Object.keys(q.items || { a: "", b: "", c: "", d: "" });
    let count = 0;
    for (const k of itemKeys) {
      if (typeof pickedObj[k] === "boolean") count += 1;
    }
    if (count === 0) return "empty";
    if (count < itemKeys.length) return "partial";
    return "answered";
  }
  return "empty";
}

/**
 * Chấm điểm toàn bộ đề theo `scoring_mode`: "bgd" hoặc "scale_10"
 */
function gradeSingleQuestion(partKey, q, answers, scoringOverride = {}) {
  const id = String(q.id);
  const completion = getQuestionCompletion(partKey, q, answers);
  const p1Weight = Number(scoringOverride.part1_each ?? 0.25);
  const stfWeight = Number(scoringOverride.single_tf_each ?? 0.25);
  const p3Weight = Number(scoringOverride.part3_each ?? 0.25);

  if (partKey === "part1") {
    const chosen = answers.part1?.[id] || null;
    const expected = String(q.answer || "").trim().toUpperCase();
    if (completion === "empty") return { status: "skipped", earned: 0, max: p1Weight, chosen, expected };
    if (chosen === expected) return { status: "correct", earned: p1Weight, max: p1Weight, chosen, expected };
    return { status: "wrong", earned: 0, max: p1Weight, chosen, expected };
  }
  if (partKey === "single_tf") {
    const chosen = answers.single_tf?.[id];
    const expected = normalizeBooleanAnswer(q.answer);
    if (completion === "empty") return { status: "skipped", earned: 0, max: stfWeight, chosen: null, expected };
    if (chosen === expected) return { status: "correct", earned: stfWeight, max: stfWeight, chosen, expected };
    return { status: "wrong", earned: 0, max: stfWeight, chosen, expected };
  }
  if (partKey === "part3") {
    const chosen = answers.part3?.[id] ?? "";
    const expected = String(q.answer ?? "");
    if (completion === "empty") return { status: "skipped", earned: 0, max: p3Weight, chosen: "", expected };
    if (isShortAnswerMatch(chosen, expected)) return { status: "correct", earned: p3Weight, max: p3Weight, chosen, expected };
    return { status: "wrong", earned: 0, max: p3Weight, chosen, expected };
  }
  if (partKey === "part2") {
    const qMax = 1.0;
    const pickedObj = answers.part2?.[id] || {};
    const ansObj = q.answer || {};
    const itemKeys = Object.keys(q.items || { a: "", b: "", c: "", d: "" });

    let rightItems = 0;
    const itemEval = {};
    for (const k of itemKeys) {
      const expectedBool = normalizeBooleanAnswer(ansObj[k]);
      const userBool = typeof pickedObj[k] === "boolean" ? pickedObj[k] : null;
      const isHit = userBool !== null && userBool === expectedBool;
      if (isHit) rightItems += 1;
      itemEval[k] = { userBool, expectedBool, isHit };
    }

    const clampedHits = Math.min(4, Math.max(0, rightItems));
    const earned = itemKeys.length === 4
      ? BGD_PART2_PROGRESSIVE[clampedHits]
      : (rightItems / Math.max(1, itemKeys.length)) * qMax;

    if (completion === "empty") return { status: "skipped", earned: 0, max: qMax, rightItems: 0, itemEval };
    if (rightItems === itemKeys.length) return { status: "correct", earned, max: qMax, rightItems, itemEval };
    if (rightItems > 0) return { status: "partial", earned, max: qMax, rightItems, itemEval };
    return { status: "wrong", earned: 0, max: qMax, rightItems: 0, itemEval };
  }
  return { status: "skipped", earned: 0, max: 0 };
}

export function gradeQuizPayload(quizData, answers) {
  const scoringOverride = quizData?.scoring || {};
  const activeParts = getActiveParts(quizData);
  let rawScore = 0;
  let maxRawScore = 0;
  let totalQuestions = 0;
  let correctCount = 0;
  let partialCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  const perQuestion = {};

  for (const { def, questions } of activeParts) {
    for (const q of questions) {
      totalQuestions += 1;
      const qKey = makeQKey(def.key, q.id);
      const qEval = gradeSingleQuestion(def.key, q, answers, scoringOverride);
      perQuestion[qKey] = qEval;
      maxRawScore += qEval.max;
      rawScore += qEval.earned;
      if (qEval.status === "correct") correctCount += 1;
      else if (qEval.status === "partial") partialCount += 1;
      else if (qEval.status === "skipped") skippedCount += 1;
      else wrongCount += 1;
    }
  }

  const scale10Score = maxRawScore > 0 ? (rawScore / maxRawScore) * 10 : 0;
  const scoringMode = quizData?.scoring_mode === "scale_10" ? "scale_10" : "bgd";

  return {
    scoringMode,
    rawScore: Math.round(rawScore * 100) / 100,
    maxRawScore: Math.round(maxRawScore * 100) / 100,
    scale10Score: Math.round(scale10Score * 100) / 100,
    totalQuestions,
    correctCount,
    partialCount,
    wrongCount,
    skippedCount,
    perQuestion,
  };
}

/* --------------------------------------------------------------------------
 * 2. BẢO MẬT HTML & RENDER CÔNG THỨC KATEX
 * -------------------------------------------------------------------------- */

const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escHtml(val) {
  if (val === null || val === undefined) return "";
  return String(val).replace(/[&<>"']/g, (c) => ESC_MAP[c]);
}

function sanitizeRichHtml(rawHtml) {
  if (!rawHtml) return "";
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml), "text/html");

  function cleanNode(node) {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName.toLowerCase();
        if (["script", "style", "iframe", "object", "embed", "form", "input", "button"].includes(tag)) {
          child.remove();
          continue;
        }
        if (!ALLOWED_TAGS.has(tag)) {
          // Giữ lại text bên trong các thẻ lạ vô hại nhưng bóc vỏ thẻ
          const textNode = doc.createTextNode(child.textContent || "");
          child.replaceWith(textNode);
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          if (!ALLOWED_ATTRS.has(name) || name.startsWith("on")) {
            child.removeAttribute(attr.name);
          }
        }
        cleanNode(child);
      } else if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
      }
    }
  }

  cleanNode(doc.body);
  return doc.body.innerHTML;
}

function renderKatexIn(container) {
  if (!container) return;

  const invokeRender = () => {
    if (typeof window.renderMathInElement === "function") {
      window.renderMathInElement(container, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true },
        ],
        throwOnError: false,
      });
      return true;
    }
    return false;
  };

  if (invokeRender()) return;

  // Chờ script KaTeX defer tải xong nếu mạng chậm
  let attempts = 0;
  const poll = window.setInterval(() => {
    attempts += 1;
    if (invokeRender() || attempts >= 25) {
      window.clearInterval(poll);
    }
  }, 120);
}

function formatScoreVi(num) {
  return Number(num || 0).toFixed(2).replace(".", ",");
}

function formatClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/* --------------------------------------------------------------------------
 * 3. LƯU NHÁP & LỊCH SỬ ĐIỂM (LOCALSTORAGE)
 * -------------------------------------------------------------------------- */

function readDraft(lessonId) {
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${lessonId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeDraft() {
  if (quizState.draftDebounceId) {
    window.clearTimeout(quizState.draftDebounceId);
    quizState.draftDebounceId = null;
  }
  if (!quizState.currentId || quizState.submitted) return;
  try {
    const payload = {
      lesson_id: quizState.currentId,
      answers: quizState.answers,
      flags: quizState.flags,
      instantFeedback: quizState.instantFeedback,
      remainingSeconds: quizState.remainingSeconds,
      deadlineAt: quizState.deadlineAt,
      elapsedSeconds: quizState.elapsedSeconds,
      updated_at: Date.now(),
    };
    window.localStorage.setItem(`${DRAFT_PREFIX}${quizState.currentId}`, JSON.stringify(payload));
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage (chế độ ẩn danh nghiêm ngặt)
  }
}

function scheduleDraftSave(delayMs = 300) {
  if (quizState.draftDebounceId) {
    window.clearTimeout(quizState.draftDebounceId);
  }
  quizState.draftDebounceId = window.setTimeout(() => {
    quizState.draftDebounceId = null;
    writeDraft();
  }, delayMs);
}

function clearDraft(lessonId) {
  if (quizState.draftDebounceId) {
    window.clearTimeout(quizState.draftDebounceId);
    quizState.draftDebounceId = null;
  }
  if (!lessonId) return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${lessonId}`);
  } catch {
    // ignore
  }
}

function readQuizHistory(lessonId = null) {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return lessonId ? list.filter((x) => x.lesson_id === lessonId) : list;
  } catch {
    return [];
  }
}

function appendQuizHistory(entry) {
  try {
    const list = readQuizHistory(null);
    list.unshift(entry);
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {
    // ignore
  }
}

function syncQuizUrlParam(quizId) {
  const raw = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(raw);
  if (quizId) {
    params.set("quiz", quizId);
    try {
      window.sessionStorage.setItem(ACTIVE_SESSION_KEY, quizId);
    } catch {
      // ignore
    }
  } else {
    params.delete("quiz");
    try {
      window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch {
      // ignore
    }
  }
  const str = params.toString();
  const nextHash = str ? `#${str}` : "#";
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, "", nextHash);
  }
}

/* --------------------------------------------------------------------------
 * 4. TẢI DANH MỤC quizzes/index.json & TỆP ĐỀ SỐ HÓA
 * -------------------------------------------------------------------------- */

let registryPromise = null;

export function loadQuizRegistry() {
  if (registryPromise) return registryPromise;
  registryPromise = (async () => {
    quizState.registry.clear();
    try {
      const url = new URL(QUIZ_INDEX_REL, import.meta.url).href;
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) {
        quizState.registryLoaded = true;
        return quizState.registry;
      }
      const data = await res.json();
      const source = data?.quizzes ?? data?.items ?? data?.lessons ?? data;

      if (Array.isArray(source)) {
        for (const item of source) {
          if (typeof item === "string" && item.trim()) {
            const id = item.trim();
            quizState.registry.set(id, { file: `${id}.json` });
          } else if (item && typeof item === "object") {
            const id = String(item.lesson_id || item.id || "").trim();
            if (id) {
              quizState.registry.set(id, {
                ...item,
                file: item.file || `${id}.json`,
              });
            }
          }
        }
      } else if (source && typeof source === "object") {
        const reservedKeys = new Set(["updated_at", "generated_at", "version", "total", "stats"]);
        for (const [id, meta] of Object.entries(source)) {
          if (!meta || reservedKeys.has(id)) continue;
          const entry = typeof meta === "object" ? meta : {};
          quizState.registry.set(id, {
            ...entry,
            file: entry.file || `${id}.json`,
          });
        }
      }
    } catch {
      // Vẫn chạy bình thường nếu chưa có quizzes/index.json
    }
    quizState.registryLoaded = true;
    return quizState.registry;
  })();
  return registryPromise;
}

export function hasDigitizedQuiz(lessonId) {
  return Boolean(lessonId && quizState.registry.has(lessonId));
}

/**
 * Lấy danh sách các đề số hóa thuộc một chuyên đề (VD: hk1, hk1_2526)
 * nhưng không trùng 1-1 với một dòng bài học lẻ (VD: hk1_187_d01..d18).
 */
export function getExtraQuizzesForSection(sectionId, sectionLessonIds = []) {
  if (!sectionId) return [];
  const lessonSet = new Set(sectionLessonIds);
  const results = [];
  for (const [id, meta] of quizState.registry.entries()) {
    if (id.startsWith("_demo") || lessonSet.has(id)) continue;
    // Khớp theo lessonId cha (VD: hk1_187_d01 -> cha là hk1_187 thuộc section hk1)
    const belongsToSection = sectionLessonIds.some((lid) => id.startsWith(`${lid}_`));
    if (belongsToSection) {
      results.push({ id, ...meta });
    }
  }
  return results.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

async function fetchQuizFile(lessonId) {
  const meta = quizState.registry.get(lessonId);
  // Khớp 1-1 giữa lesson_id (VD: c1_8, c2_67, c5_174, _demo) và ./quizzes/<lesson_id>.json
  const fileName = meta?.file || `${encodeURIComponent(lessonId)}.json`;
  const url = new URL(`./quizzes/${fileName}`, import.meta.url).href;
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Không tải được đề số hóa (${res.status}).`);
  }
  return res.json();
}

/* --------------------------------------------------------------------------
 * 5. RENDER THẺ CÂU HỎI NATIVE & CỘT DANH SÁCH CÂU
 * -------------------------------------------------------------------------- */

function renderQuestionMedia(q, labelText) {
  let html = "";
  if (typeof q.table_html === "string" && q.table_html.trim() !== "") {
    html += `<div class="q-table-wrap">${sanitizeRichHtml(q.table_html)}</div>`;
  }
  if (typeof q.image === "string" && q.image.trim() !== "") {
    const rawImg = q.image.trim();
    const isExternal = rawImg.startsWith("https://") || rawImg.startsWith("http://");
    const isRelativeLocal = rawImg.startsWith("./") || rawImg.startsWith("quizzes/");
    if (isExternal || isRelativeLocal) {
      const resolvedSrc = isRelativeLocal
        ? new URL(rawImg.startsWith("./") ? rawImg : `./${rawImg}`, import.meta.url).href
        : rawImg;
      html += `
        <figure class="q-figure">
          <img src="${escHtml(resolvedSrc)}" alt="Hình minh họa ${escHtml(labelText)}" loading="lazy">
        </figure>
      `;
    }
  }
  return html;
}

function renderPart1Controls(q) {
  const opts = q.options || {};
  const letters = ["A", "B", "C", "D"].filter((k) => opts[k] !== undefined);
  return `
    <div class="q-options-grid" role="group" aria-label="Các phương án lựa chọn">
      ${letters
        .map(
          (letter) => `
            <button
              type="button"
              class="q-option-btn"
              data-quiz-action="pick-p1"
              data-qid="${escHtml(q.id)}"
              data-opt="${letter}"
            >
              <span class="q-option-letter">${letter}</span>
              <span class="q-option-text">${sanitizeRichHtml(opts[letter])}</span>
            </button>
          `
        )
        .join("")}
    </div>
  `;
}

function renderPart2Controls(q) {
  const items = q.items || {};
  const keys = ["a", "b", "c", "d"].filter((k) => items[k] !== undefined);
  return `
    <div class="q-tf-list">
      ${keys
        .map(
          (k) => `
            <div class="q-tf-row" data-tf-row="${escHtml(q.id)}_${k}">
              <div class="q-tf-statement">
                <span class="q-tf-key">${k})</span>
                <span>${sanitizeRichHtml(items[k])}</span>
              </div>
              <div class="q-tf-choices" role="group" aria-label="Chọn Đúng hoặc Sai cho ý ${k}">
                <button
                  type="button"
                  class="tf-choice-btn"
                  data-quiz-action="pick-p2"
                  data-qid="${escHtml(q.id)}"
                  data-subkey="${k}"
                  data-bool="true"
                >
                  Đúng
                </button>
                <button
                  type="button"
                  class="tf-choice-btn"
                  data-quiz-action="pick-p2"
                  data-qid="${escHtml(q.id)}"
                  data-subkey="${k}"
                  data-bool="false"
                >
                  Sai
                </button>
              </div>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderSingleTfControls(q) {
  return `
    <div class="q-single-tf-grid" role="group" aria-label="Chọn Đúng hoặc Sai">
      <button
        type="button"
        class="q-option-btn"
        data-quiz-action="pick-stf"
        data-qid="${escHtml(q.id)}"
        data-bool="true"
      >
        <span class="q-option-letter">Đ</span>
        <span class="q-option-text"><strong>Đúng</strong></span>
      </button>
      <button
        type="button"
        class="q-option-btn"
        data-quiz-action="pick-stf"
        data-qid="${escHtml(q.id)}"
        data-bool="false"
      >
        <span class="q-option-letter">S</span>
        <span class="q-option-text"><strong>Sai</strong></span>
      </button>
    </div>
  `;
}

function renderPart3Controls(q) {
  const savedVal = quizState.answers.part3?.[String(q.id)] ?? "";
  return `
    <div class="q-short-wrap">
      <input
        type="text"
        inputmode="decimal"
        maxlength="20"
        class="q-short-input"
        data-short-qid="${escHtml(q.id)}"
        value="${escHtml(savedVal)}"
        placeholder="Nhập đáp án số (VD: 12,5)..."
        aria-label="Ô nhập đáp án câu ${escHtml(q.id)}"
      >
      <button
        type="button"
        class="q-short-check-btn"
        data-quiz-action="check-p3"
        data-qid="${escHtml(q.id)}"
        hidden
      >
        Kiểm tra
      </button>
      <span class="q-short-answer-key" id="short-key-${escHtml(q.id)}" hidden></span>
    </div>
  `;
}

function renderQuestionCard(partKey, q) {
  const qKey = makeQKey(partKey, q.id);
  const labelText = `Câu ${q.id}`;
  let controlsHtml = "";
  if (partKey === "part1") controlsHtml = renderPart1Controls(q);
  else if (partKey === "part2") controlsHtml = renderPart2Controls(q);
  else if (partKey === "single_tf") controlsHtml = renderSingleTfControls(q);
  else if (partKey === "part3") controlsHtml = renderPart3Controls(q);

  const explanationHtml = q.explanation
    ? `
      <div class="q-explanation" id="q-exp-${escHtml(qKey)}" hidden>
        <span class="q-explanation-title">Lời giải chi tiết</span>
        <div class="q-explanation-body">${sanitizeRichHtml(q.explanation)}</div>
      </div>
    `
    : "";

  return `
    <article class="q-card" id="q-card-${escHtml(qKey)}" data-qkey="${escHtml(qKey)}" data-part="${partKey}" data-qid="${escHtml(q.id)}">
      <div class="q-card-head">
        <div class="q-card-head-left">
          <span class="q-num-badge">${escHtml(labelText)}</span>
          <span class="q-eval-badge" id="q-eval-${escHtml(qKey)}" hidden></span>
        </div>
        <button
          type="button"
          class="q-flag-btn"
          data-quiz-action="toggle-flag"
          data-qkey="${escHtml(qKey)}"
          aria-pressed="false"
        >
          ⚑ Gắn cờ
        </button>
      </div>

      <div class="q-stem">${sanitizeRichHtml(q.question)}</div>
      ${renderQuestionMedia(q, labelText)}
      ${controlsHtml}
      ${explanationHtml}
    </article>
  `;
}

function buildExamRoomDOM() {
  const data = quizState.quizData;
  const isPractice = data.mode === "practice";

  // Header & Mode badge
  const modeBadge = document.getElementById("quiz-mode-badge");
  modeBadge.textContent = isPractice ? "CHẾ ĐỘ LUYỆN TẬP" : "PHÒNG THI";
  modeBadge.classList.toggle("quiz-mode-badge--practice", isPractice);

  document.getElementById("quiz-room-title").textContent = data.title || "Bài luyện tập Hóa học 12";
  document.getElementById("quiz-result-card").hidden = true;
  document.getElementById("quiz-result-card").innerHTML = "";

  const instantWrap = document.getElementById("quiz-instant-wrap");
  const instantToggle = document.getElementById("quiz-instant-toggle");
  instantWrap.hidden = !isPractice;
  instantToggle.checked = quizState.instantFeedback;

  // Render chỉ những phần thực sự có câu hỏi (Dynamic Part Rendering)
  const partsContainer = document.getElementById("quiz-parts-container");
  partsContainer.innerHTML = quizState.activeParts
    .map(
      ({ def, questions }) => `
        <section class="quiz-part-block" id="quiz-part-${def.key}" aria-labelledby="heading-${def.key}">
          <div class="quiz-part-header">
            <h2 class="quiz-part-title" id="heading-${def.key}">${escHtml(def.title)}</h2>
            <p class="quiz-part-desc">${escHtml(def.desc)}</p>
          </div>
          ${questions.map((q) => renderQuestionCard(def.key, q)).join("")}
        </section>
      `
    )
    .join("");

  // Nút nhảy nhanh theo phần bên cột phải (tự ẩn nếu đề chỉ có <= 1 phần)
  const jumpsEl = document.getElementById("quiz-part-jumps");
  if (quizState.activeParts.length <= 1) {
    jumpsEl.hidden = true;
    jumpsEl.innerHTML = "";
  } else {
    jumpsEl.hidden = false;
    jumpsEl.innerHTML = quizState.activeParts
      .map(
        ({ def }) => `
          <button type="button" class="part-jump-btn" data-jump-part="${def.key}">
            ${escHtml(def.shortLabel)}
          </button>
        `
      )
      .join("");
  }

  // Lưới ô số Danh sách câu bên cột phải
  const paletteEl = document.getElementById("quiz-palette-container");
  paletteEl.innerHTML = quizState.activeParts
    .map(
      ({ def, questions }) => `
        <div class="palette-section" data-palette-part="${def.key}">
          <span class="palette-group-label">${escHtml(def.shortLabel)} (${questions.length} câu)</span>
          <div class="palette-grid">
            ${questions
              .map((q) => {
                const qKey = makeQKey(def.key, q.id);
                return `
                  <button
                    type="button"
                    class="palette-cell"
                    id="palette-cell-${escHtml(qKey)}"
                    data-jump-qkey="${escHtml(qKey)}"
                    aria-label="Đi tới ${escHtml(def.shortLabel)} câu ${escHtml(q.id)}"
                  >
                    ${escHtml(q.id)}
                  </button>
                `;
              })
              .join("")}
          </div>
        </div>
      `
    )
    .join("");

  // Render toàn bộ công thức KaTeX một lần trên vùng câu hỏi
  renderKatexIn(partsContainer);

  // Đồng bộ trạng thái lựa chọn / cờ / phản hồi tức thì lên DOM
  refreshAllInteractiveStates();
}

/* --------------------------------------------------------------------------
 * 6. CẬP NHẬT TRẠNG THÁI TỨC THÌ TRÊN THẺ CÂU HỎI & BẢNG SỐ CÂU
 * -------------------------------------------------------------------------- */

function shouldRevealQuestion(partKey, q) {
  if (quizState.submitted) return true;
  if (quizState.quizData?.mode !== "practice" || !quizState.instantFeedback) return false;

  const id = String(q.id);
  const qKey = makeQKey(partKey, q.id);
  const completion = getQuestionCompletion(partKey, q, quizState.answers);

  if (partKey === "part1" || partKey === "single_tf") {
    return completion === "answered";
  }
  if (partKey === "part2") {
    return completion === "answered";
  }
  if (partKey === "part3") {
    return Boolean(quizState.checkedPart3[qKey]) && completion === "answered";
  }
  return false;
}

function updateSingleQuestionDOM(partKey, q, gradingMap = null) {
  const id = String(q.id);
  const qKey = makeQKey(partKey, q.id);
  const card = document.getElementById(`q-card-${qKey}`);
  if (!card) return;

  const isPracticeInstant =
    !quizState.submitted &&
    quizState.quizData?.mode === "practice" &&
    quizState.instantFeedback;
  const revealFull = shouldRevealQuestion(partKey, q);
  const locked = quizState.submitted;

  // Cập nhật nút Gắn cờ
  const flagBtn = card.querySelector('[data-quiz-action="toggle-flag"]');
  const isFlagged = Boolean(quizState.flags[qKey]);
  if (flagBtn) {
    flagBtn.setAttribute("aria-pressed", isFlagged ? "true" : "false");
  }

  // Cập nhật các nút lựa chọn theo từng loại câu
  if (partKey === "part1") {
    const chosen = quizState.answers.part1?.[id] || null;
    const expected = String(q.answer || "").trim().toUpperCase();
    for (const btn of card.querySelectorAll('[data-quiz-action="pick-p1"]')) {
      const opt = btn.dataset.opt;
      btn.disabled = locked;
      btn.classList.remove("is-selected", "is-correct", "is-wrong");
      if (revealFull) {
        if (opt === expected) btn.classList.add("is-correct");
        else if (chosen === opt && chosen !== expected) btn.classList.add("is-wrong");
      } else if (chosen === opt) {
        btn.classList.add("is-selected");
      }
    }
  } else if (partKey === "single_tf") {
    const chosen = quizState.answers.single_tf?.[id];
    const expected = normalizeBooleanAnswer(q.answer);
    for (const btn of card.querySelectorAll('[data-quiz-action="pick-stf"]')) {
      const val = btn.dataset.bool === "true";
      btn.disabled = locked;
      btn.classList.remove("is-selected", "is-correct", "is-wrong");
      if (revealFull) {
        if (val === expected) btn.classList.add("is-correct");
        else if (chosen === val && chosen !== expected) btn.classList.add("is-wrong");
      } else if (chosen === val) {
        btn.classList.add("is-selected");
      }
    }
  } else if (partKey === "part2") {
    const pickedObj = quizState.answers.part2?.[id] || {};
    const ansObj = q.answer || {};
    for (const row of card.querySelectorAll(".q-tf-row")) {
      row.classList.remove("is-row-correct", "is-row-wrong");
    }
    for (const btn of card.querySelectorAll('[data-quiz-action="pick-p2"]')) {
      const sub = btn.dataset.subkey;
      const val = btn.dataset.bool === "true";
      const userBool = typeof pickedObj[sub] === "boolean" ? pickedObj[sub] : null;
      const expectedBool = normalizeBooleanAnswer(ansObj[sub]);
      const rowEl = card.querySelector(`[data-tf-row="${id}_${sub}"]`);

      btn.disabled = locked;
      btn.classList.remove("is-selected", "is-correct", "is-wrong");

      // Ở chế độ Practice bật Hiện đáp án ngay, phản hồi từng ý a/b/c/d ngay khi chọn
      const revealSub = quizState.submitted || (isPracticeInstant && userBool !== null);
      if (revealSub) {
        if (val === expectedBool && (quizState.submitted || userBool !== null)) {
          btn.classList.add("is-correct");
        } else if (userBool === val && userBool !== expectedBool) {
          btn.classList.add("is-wrong");
        }
        if (rowEl && userBool !== null) {
          rowEl.classList.add(userBool === expectedBool ? "is-row-correct" : "is-row-wrong");
        }
      } else if (userBool === val) {
        btn.classList.add("is-selected");
      }
    }
  } else if (partKey === "part3") {
    const inputEl = card.querySelector(".q-short-input");
    const checkBtn = card.querySelector('[data-quiz-action="check-p3"]');
    const keySpan = document.getElementById(`short-key-${id}`);
    const val = quizState.answers.part3?.[id] ?? "";

    if (inputEl) {
      inputEl.disabled = locked;
      inputEl.classList.remove("is-correct", "is-wrong");
    }
    if (checkBtn) {
      checkBtn.hidden = !isPracticeInstant || locked;
    }
    if (revealFull) {
      const matched = isShortAnswerMatch(val, q.answer);
      if (inputEl) {
        inputEl.classList.add(matched ? "is-correct" : "is-wrong");
      }
      if (keySpan) {
        keySpan.hidden = false;
        keySpan.textContent = `Đáp án chuẩn: ${q.answer}`;
      }
    } else if (keySpan) {
      keySpan.hidden = true;
    }
  }

  // Nhãn đánh giá câu & Lời giải chi tiết
  const evalBadge = document.getElementById(`q-eval-${qKey}`);
  const expBox = document.getElementById(`q-exp-${qKey}`);
  const qEval = gradingMap
    ? gradingMap[qKey]
    : gradeSingleQuestion(partKey, q, quizState.answers, quizState.quizData?.scoring);

  if (evalBadge) {
    if (revealFull && qEval) {
      evalBadge.hidden = false;
      evalBadge.className = "q-eval-badge";
      if (qEval.status === "correct") {
        evalBadge.classList.add("q-eval-badge--correct");
        evalBadge.textContent = quizState.quizData.scoring_mode === "scale_10"
          ? "✓ Chính xác"
          : `✓ Chính xác (+${formatScoreVi(qEval.earned)}đ)`;
      } else if (qEval.status === "partial") {
        evalBadge.classList.add("q-eval-badge--partial");
        evalBadge.textContent = `Đúng ${qEval.rightItems}/4 ý (+${formatScoreVi(qEval.earned)}đ)`;
      } else if (qEval.status === "skipped") {
        evalBadge.classList.add("q-eval-badge--wrong");
        evalBadge.textContent = "Bỏ trống (0đ)";
      } else {
        evalBadge.classList.add("q-eval-badge--wrong");
        evalBadge.textContent = "✕ Chưa đúng (0đ)";
      }
    } else {
      evalBadge.hidden = true;
    }
  }

  if (expBox) {
    expBox.hidden = !revealFull;
  }

  // Cập nhật ô số tương ứng ở cột Danh sách câu
  const cell = document.getElementById(`palette-cell-${qKey}`);
  if (cell) {
    cell.className = "palette-cell";
    if (isFlagged) cell.classList.add("is-flagged");

    if (revealFull && qEval) {
      if (qEval.status === "correct") cell.classList.add("is-graded-correct");
      else if (qEval.status === "partial") cell.classList.add("is-graded-partial");
      else cell.classList.add("is-graded-wrong");
    } else {
      const comp = getQuestionCompletion(partKey, q, quizState.answers);
      if (comp === "answered") cell.classList.add("is-answered");
      else if (comp === "partial") cell.classList.add("is-partial");
    }
  }
}

function updateProgressSummary() {
  let answeredCount = 0;
  let totalCount = 0;
  for (const { def, questions } of quizState.activeParts) {
    for (const q of questions) {
      totalCount += 1;
      if (getQuestionCompletion(def.key, q, quizState.answers) === "answered") {
        answeredCount += 1;
      }
    }
  }

  document.getElementById("quiz-progress-count").textContent = `${answeredCount}/${totalCount}`;
  document.getElementById("quiz-mobile-summary").textContent = `Danh sách câu (${answeredCount}/${totalCount}) ▲`;

  const submitLabel = quizState.submitted ? "Làm lại đề này" : "Nộp bài";
  document.getElementById("quiz-submit-btn").textContent = submitLabel;
  document.getElementById("quiz-mobile-submit-btn").textContent = quizState.submitted ? "Làm lại" : "Nộp bài";
}

function refreshAllInteractiveStates() {
  const report = gradeQuizPayload(quizState.quizData, quizState.answers);
  for (const { def, questions } of quizState.activeParts) {
    for (const q of questions) {
      updateSingleQuestionDOM(def.key, q, report.perQuestion);
    }
  }
  updateProgressSummary();
}

/* --------------------------------------------------------------------------
 * 7. ĐỒNG HỒ ĐẾM NGƯỢC / ĐẾM XUÔI & NỘP BÀI
 * -------------------------------------------------------------------------- */

function stopQuizTimer() {
  if (quizState.timerId) {
    window.clearInterval(quizState.timerId);
    quizState.timerId = null;
  }
}

function renderClockUI() {
  const timerBox = document.getElementById("quiz-timer-box");
  const labelEl = document.getElementById("quiz-timer-label");
  const digitsEl = document.getElementById("quiz-timer-digits");
  const mobileClock = document.getElementById("quiz-mobile-clock");

  if (quizState.isCountdown) {
    labelEl.textContent = quizState.submitted ? "Thời gian còn lại khi nộp" : "Thời gian còn lại";
    const text = formatClock(quizState.remainingSeconds);
    digitsEl.textContent = text;
    mobileClock.textContent = text;
    timerBox.classList.toggle(
      "is-warning",
      !quizState.submitted && quizState.remainingSeconds <= 300
    );
  } else {
    labelEl.textContent = "Thời gian luyện tập";
    const text = formatClock(quizState.elapsedSeconds);
    digitsEl.textContent = text;
    mobileClock.textContent = text;
    timerBox.classList.remove("is-warning");
  }
}

function startQuizTimer() {
  stopQuizTimer();
  if (quizState.isCountdown && !quizState.submitted && !quizState.deadlineAt) {
    quizState.deadlineAt = Date.now() + quizState.remainingSeconds * 1000;
  }
  renderClockUI();
  if (quizState.submitted) return;

  let tickCounter = 0;
  quizState.timerId = window.setInterval(() => {
    if (quizState.submitted) {
      stopQuizTimer();
      return;
    }
    tickCounter += 1;
    if (quizState.isCountdown) {
      quizState.remainingSeconds = Math.max(0, Math.ceil((quizState.deadlineAt - Date.now()) / 1000));
      renderClockUI();
      if (quizState.remainingSeconds <= 0) {
        stopQuizTimer();
        finalizeSubmission({ isAutoTimeout: true });
        return;
      }
    } else {
      quizState.elapsedSeconds += 1;
      renderClockUI();
    }

    if (tickCounter % 5 === 0) {
      writeDraft();
    }
  }, 1000);
}

function renderResultSummaryCard(report, { isAutoTimeout = false } = {}) {
  const card = document.getElementById("quiz-result-card");
  const isScale10 = report.scoringMode === "scale_10";

  const primaryScoreText = isScale10
    ? `${formatScoreVi(report.scale10Score)} / 10 điểm`
    : `${formatScoreVi(report.rawScore)} / ${formatScoreVi(report.maxRawScore)} điểm`;

  const secondaryText = isScale10
    ? `Tỷ lệ đúng: ${report.correctCount}/${report.totalQuestions} câu (${Math.round(
        (report.correctCount / Math.max(1, report.totalQuestions)) * 100
      )}%)`
    : Math.abs(report.maxRawScore - 10) > 1e-6
    ? `Quy đổi thang 10: ${formatScoreVi(report.scale10Score)} / 10`
    : "Thang điểm 10 chuẩn cấu trúc Bộ GD&ĐT";

  const durationSpent = quizState.isCountdown
    ? Math.max(0, Number(quizState.quizData.duration_minutes) * 60 - quizState.remainingSeconds)
    : quizState.elapsedSeconds;

  const historyList = readQuizHistory(quizState.currentId).slice(0, 3);
  const historyHtml =
    historyList.length > 0
      ? `
        <div class="result-history">
          <strong>Lịch sử làm đề này trên trình duyệt:</strong>
          ${historyList
            .map((h) => {
              const dt = new Date(h.submitted_at).toLocaleString("vi-VN", {
                hour: "2-digit",
                minute: "2-digit",
                day: "2-digit",
                month: "2-digit",
              });
              return `${escHtml(h.display_score)} (${escHtml(dt)})`;
            })
            .join(" • ")}
        </div>
      `
      : "";

  card.innerHTML = `
    <div class="result-main-row">
      <div>
        ${
          isAutoTimeout
            ? `<p class="quiz-mode-badge" style="margin:0 0 0.45rem;">Hết giờ — Hệ thống đã tự động thu bài</p>`
            : ""
        }
        <div class="result-score-box">
          <span class="result-score-big">${escHtml(primaryScoreText)}</span>
          <span class="result-score-sub">${escHtml(secondaryText)}</span>
        </div>
      </div>
      <button type="button" class="action-btn action-btn--video" data-quiz-action="retry-quiz">
        Làm lại đề này
      </button>
    </div>

    <div class="result-metrics">
      <span class="metric-pill metric-pill--correct">✓ Đúng trọn vẹn: ${report.correctCount} câu</span>
      ${
        report.partialCount > 0
          ? `<span class="metric-pill metric-pill--partial">◐ Đúng một phần (P.II): ${report.partialCount} câu</span>`
          : ""
      }
      <span class="metric-pill metric-pill--wrong">✕ Sai: ${report.wrongCount} câu</span>
      <span class="metric-pill">○ Bỏ trống: ${report.skippedCount} câu</span>
      <span class="metric-pill">⏱ Thời gian: ${formatClock(durationSpent)}</span>
    </div>
    ${historyHtml}
  `;
  card.hidden = false;
}

function finalizeSubmission({ isAutoTimeout = false } = {}) {
  if (quizState.submitted) return;
  stopQuizTimer();
  quizState.submitted = true;
  closeMobileDrawer();

  const report = gradeQuizPayload(quizState.quizData, quizState.answers);
  clearDraft(quizState.currentId);
  document.getElementById("quiz-draft-note").textContent = "Đã nộp bài & chấm điểm";
  document.getElementById("quiz-instant-wrap").hidden = true;

  const durationSpent = quizState.isCountdown
    ? Math.max(0, Number(quizState.quizData.duration_minutes) * 60 - quizState.remainingSeconds)
    : quizState.elapsedSeconds;

  const displayScore =
    report.scoringMode === "scale_10"
      ? `${formatScoreVi(report.scale10Score)}/10`
      : `${formatScoreVi(report.rawScore)}/${formatScoreVi(report.maxRawScore)}đ`;

  appendQuizHistory({
    lesson_id: quizState.currentId,
    title: quizState.quizData.title,
    display_score: displayScore,
    raw_score: report.rawScore,
    max_raw_score: report.maxRawScore,
    scale10_score: report.scale10Score,
    duration_spent_sec: durationSpent,
    submitted_at: new Date().toISOString(),
  });

  renderResultSummaryCard(report, { isAutoTimeout });
  refreshAllInteractiveStates();
  renderClockUI();

  document.getElementById("quiz-dialog").scrollTo({ top: 0, behavior: "smooth" });
}

/* --------------------------------------------------------------------------
 * 8. HỘP THOẠI XÁC NHẬN (NỘP BÀI THIẾU CÂU & THOÁT KHI CHƯA NỘP)
 * -------------------------------------------------------------------------- */

function openConfirmModal({ title, message, buttons }) {
  const dlg = document.getElementById("quiz-confirm-dialog");
  document.getElementById("quiz-confirm-title").textContent = title;
  document.getElementById("quiz-confirm-msg").textContent = message;

  const actionsEl = document.getElementById("quiz-confirm-actions");
  actionsEl.innerHTML = "";

  buttons.forEach((btnCfg, idx) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `action-btn ${btnCfg.variant || "action-btn--answer"}`;
    b.textContent = btnCfg.label;
    if (idx === 0) b.autofocus = true;
    b.addEventListener("click", () => {
      dlg.close();
      btnCfg.onClick?.();
    });
    actionsEl.appendChild(b);
  });

  if (!dlg.open) {
    dlg.showModal();
  }
}

function handleRequestSubmit() {
  if (quizState.submitted) {
    resetAndRestartCurrentQuiz();
    return;
  }

  let incomplete = 0;
  let total = 0;
  for (const { def, questions } of quizState.activeParts) {
    for (const q of questions) {
      total += 1;
      if (getQuestionCompletion(def.key, q, quizState.answers) !== "answered") {
        incomplete += 1;
      }
    }
  }

  if (incomplete > 0) {
    openConfirmModal({
      title: "Xác nhận nộp bài",
      message: `Bạn còn ${incomplete}/${total} câu chưa hoàn thành trọn vẹn. Bạn có muốn nộp bài và chấm điểm ngay không?`,
      buttons: [
        { label: "Tiếp tục làm", variant: "action-btn--answer" },
        {
          label: "Nộp bài ngay",
          variant: "action-btn--video",
          onClick: () => finalizeSubmission({ isAutoTimeout: false }),
        },
      ],
    });
    return;
  }

  finalizeSubmission({ isAutoTimeout: false });
}

function closeExamRoom({ discardDraft = false } = {}) {
  stopQuizTimer();
  closeMobileDrawer();
  if (discardDraft && quizState.currentId) {
    clearDraft(quizState.currentId);
  } else if (!quizState.submitted) {
    writeDraft();
  }

  syncQuizUrlParam(null);
  const dlg = document.getElementById("quiz-dialog");
  if (dlg.open) dlg.close();
  quizState.onQuizCloseCallback?.();
}

function handleRequestExit() {
  if (quizState.submitted) {
    closeExamRoom();
    return;
  }

  openConfirmModal({
    title: "Thoát phòng làm bài?",
    message:
      "Bài làm của bạn chưa được nộp. Bạn có thể lưu nháp để quay lại làm tiếp sau, hoặc xóa bản nháp hiện tại.",
    buttons: [
      { label: "Ở lại làm tiếp", variant: "action-btn--video" },
      {
        label: "Xóa nháp & Thoát",
        variant: "action-btn--answer",
        onClick: () => closeExamRoom({ discardDraft: true }),
      },
      {
        label: "Lưu nháp & Thoát",
        variant: "action-btn--exam",
        onClick: () => closeExamRoom({ discardDraft: false }),
      },
    ],
  });
}

function resetAndRestartCurrentQuiz() {
  if (!quizState.quizData || !quizState.currentId) return;
  clearDraft(quizState.currentId);
  initializeSessionState(quizState.currentId, quizState.quizData, null);
  buildExamRoomDOM();
  startQuizTimer();
  document.getElementById("quiz-dialog").scrollTo({ top: 0, behavior: "smooth" });
}

/* --------------------------------------------------------------------------
 * 9. MOBILE DRAWER (< 768px) & MỞ PHÒNG THI
 * -------------------------------------------------------------------------- */

function openMobileDrawer() {
  document.getElementById("quiz-sidebar").classList.add("is-drawer-open");
  document.getElementById("quiz-sidebar-backdrop").classList.add("is-open");
  document.getElementById("quiz-mobile-drawer-btn").setAttribute("aria-expanded", "true");
}

function closeMobileDrawer() {
  document.getElementById("quiz-sidebar")?.classList.remove("is-drawer-open");
  document.getElementById("quiz-sidebar-backdrop")?.classList.remove("is-open");
  document.getElementById("quiz-mobile-drawer-btn")?.setAttribute("aria-expanded", "false");
}

function initializeSessionState(lessonId, data, savedDraft) {
  quizState.currentId = lessonId;
  quizState.quizData = data;
  quizState.activeParts = getActiveParts(data);
  quizState.submitted = false;
  quizState.checkedPart3 = {};

  const durationMin = Number(data.duration_minutes);
  quizState.isCountdown = Number.isFinite(durationMin) && durationMin > 0;

  if (savedDraft && savedDraft.answers) {
    quizState.answers = {
      part1: savedDraft.answers.part1 || {},
      part2: savedDraft.answers.part2 || {},
      single_tf: savedDraft.answers.single_tf || {},
      part3: savedDraft.answers.part3 || {},
    };
    quizState.flags = savedDraft.flags || {};
    quizState.instantFeedback =
      typeof savedDraft.instantFeedback === "boolean" ? savedDraft.instantFeedback : true;
    if (quizState.isCountdown) {
      const savedDeadline = Number(savedDraft.deadlineAt);
      const fallbackRemaining = Math.max(1, Number(savedDraft.remainingSeconds ?? durationMin * 60));
      quizState.deadlineAt = Number.isFinite(savedDeadline) && savedDeadline > 0
        ? savedDeadline
        : Date.now() + fallbackRemaining * 1000;
      quizState.remainingSeconds = Math.max(0, Math.ceil((quizState.deadlineAt - Date.now()) / 1000));
    } else {
      quizState.deadlineAt = null;
      quizState.remainingSeconds = 0;
    }
    quizState.elapsedSeconds = Number(savedDraft.elapsedSeconds || 0);
    document.getElementById("quiz-draft-note").textContent = "Đã khôi phục bản nháp đang làm";
  } else {
    quizState.answers = { part1: {}, part2: {}, single_tf: {}, part3: {} };
    quizState.flags = {};
    quizState.instantFeedback = true;
    quizState.remainingSeconds = quizState.isCountdown ? Math.round(durationMin * 60) : 0;
    quizState.deadlineAt = quizState.isCountdown
      ? Date.now() + quizState.remainingSeconds * 1000
      : null;
    quizState.elapsedSeconds = 0;
    document.getElementById("quiz-draft-note").textContent = "Tự động lưu nháp";
  }
}

export async function openQuizRoom(lessonId) {
  if (!quizState.registryLoaded) {
    await loadQuizRegistry();
  }
  const data = await fetchQuizFile(lessonId);

  // Đóng hộp thoại Video/PDF nếu đang mở để tránh chồng 2 modal
  const viewerDlg = document.getElementById("viewer-dialog");
  if (viewerDlg?.open) {
    viewerDlg.close();
  }

  const savedDraft = readDraft(lessonId);
  initializeSessionState(lessonId, data, savedDraft);
  buildExamRoomDOM();

  const quizDlg = document.getElementById("quiz-dialog");
  if (!quizDlg.open) {
    quizDlg.showModal();
  }
  quizDlg.scrollTop = 0;

  syncQuizUrlParam(lessonId);
  writeDraft();
  startQuizTimer();
}

/* --------------------------------------------------------------------------
 * 10. GẮN SỰ KIỆN TƯƠNG TÁC TRONG PHÒNG THI & KHÔI PHỤC F5
 * -------------------------------------------------------------------------- */

function findQuestionObj(partKey, qId) {
  const partEntry = quizState.activeParts.find((p) => p.def.key === partKey);
  return partEntry?.questions.find((q) => String(q.id) === String(qId)) || null;
}

export function initQuizEngine({ onQuizClose } = {}) {
  quizState.onQuizCloseCallback = onQuizClose || null;

  const quizDlg = document.getElementById("quiz-dialog");
  const partsContainer = document.getElementById("quiz-parts-container");
  const paletteContainer = document.getElementById("quiz-palette-container");
  const jumpsContainer = document.getElementById("quiz-part-jumps");
  const instantToggle = document.getElementById("quiz-instant-toggle");

  // Bắt mọi nút có [data-open-quiz] trên toàn trang (Header Demo, thông báo Modal...)
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-open-quiz]");
    if (!trigger) return;
    event.preventDefault();
    openQuizRoom(trigger.dataset.openQuiz).catch((err) => {
      openConfirmModal({
        title: "Không thể mở đề",
        message: err?.message || "Đã xảy ra lỗi khi tải tệp câu hỏi JSON.",
        buttons: [{ label: "Đóng", variant: "action-btn--video" }],
      });
    });
  });

  // Nút Thoát & chặn phím Escape khi chưa nộp bài
  document.getElementById("quiz-exit-btn").addEventListener("click", handleRequestExit);
  quizDlg.addEventListener("cancel", (event) => {
    if (!quizState.submitted) {
      event.preventDefault();
      handleRequestExit();
    } else {
      closeExamRoom();
    }
  });

  // Nút Nộp bài (Desktop + Mobile)
  document.getElementById("quiz-submit-btn").addEventListener("click", handleRequestSubmit);
  document.getElementById("quiz-mobile-submit-btn").addEventListener("click", handleRequestSubmit);

  // Nút Làm lại đề trong thẻ Kết quả
  document.getElementById("quiz-result-card").addEventListener("click", (event) => {
    if (event.target.closest('[data-quiz-action="retry-quiz"]')) {
      resetAndRestartCurrentQuiz();
    }
  });

  // Công tắc "Hiện đáp án ngay sau khi chọn" ở chế độ Practice
  instantToggle.addEventListener("change", () => {
    quizState.instantFeedback = instantToggle.checked;
    writeDraft();
    refreshAllInteractiveStates();
  });

  // Tương tác chọn đáp án & gắn cờ trên các thẻ câu hỏi (Event Delegation)
  partsContainer.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-quiz-action]");
    if (!btn) return;
    const action = btn.dataset.quizAction;

    if (action === "toggle-flag") {
      const qKey = btn.dataset.qkey;
      quizState.flags[qKey] = !quizState.flags[qKey];
      const [partKey, qId] = [btn.closest(".q-card")?.dataset.part, btn.closest(".q-card")?.dataset.qid];
      const qObj = findQuestionObj(partKey, qId);
      if (qObj) updateSingleQuestionDOM(partKey, qObj);
      writeDraft();
      return;
    }

    if (quizState.submitted) return;

    if (action === "pick-p1") {
      const qId = String(btn.dataset.qid);
      const opt = btn.dataset.opt;
      quizState.answers.part1[qId] = opt;
      const qObj = findQuestionObj("part1", qId);
      if (qObj) updateSingleQuestionDOM("part1", qObj);
      updateProgressSummary();
      writeDraft();
    } else if (action === "pick-p2") {
      const qId = String(btn.dataset.qid);
      const sub = btn.dataset.subkey;
      const boolVal = btn.dataset.bool === "true";
      quizState.answers.part2[qId] = quizState.answers.part2[qId] || {};
      quizState.answers.part2[qId][sub] = boolVal;
      const qObj = findQuestionObj("part2", qId);
      if (qObj) updateSingleQuestionDOM("part2", qObj);
      updateProgressSummary();
      writeDraft();
    } else if (action === "pick-stf") {
      const qId = String(btn.dataset.qid);
      const boolVal = btn.dataset.bool === "true";
      quizState.answers.single_tf[qId] = boolVal;
      const qObj = findQuestionObj("single_tf", qId);
      if (qObj) updateSingleQuestionDOM("single_tf", qObj);
      updateProgressSummary();
      writeDraft();
    } else if (action === "check-p3") {
      const qId = String(btn.dataset.qid);
      const qKey = makeQKey("part3", qId);
      quizState.checkedPart3[qKey] = true;
      const qObj = findQuestionObj("part3", qId);
      if (qObj) updateSingleQuestionDOM("part3", qObj);
    }
  });

  // Ô nhập đáp án trả lời ngắn Phần III
  partsContainer.addEventListener("input", (event) => {
    const input = event.target.closest(".q-short-input");
    if (!input || quizState.submitted) return;
    const qId = String(input.dataset.shortQid);
    const qKey = makeQKey("part3", qId);
    quizState.answers.part3[qId] = input.value;
    quizState.checkedPart3[qKey] = false;
    const qObj = findQuestionObj("part3", qId);
    if (qObj) updateSingleQuestionDOM("part3", qObj);
    updateProgressSummary();
    scheduleDraftSave(300);
  });

  window.addEventListener("pagehide", () => {
    if (quizState.draftDebounceId && !quizState.submitted) {
      writeDraft();
    }
  });

  partsContainer.addEventListener("keydown", (event) => {
    const input = event.target.closest(".q-short-input");
    if (!input || event.key !== "Enter" || quizState.submitted) return;
    if (quizState.quizData?.mode === "practice" && quizState.instantFeedback) {
      event.preventDefault();
      const qId = String(input.dataset.shortQid);
      quizState.checkedPart3[makeQKey("part3", qId)] = true;
      const qObj = findQuestionObj("part3", qId);
      if (qObj) updateSingleQuestionDOM("part3", qObj);
    }
  });

  // Bấm ô số ở cột Danh sách câu -> cuộn mượt tới đúng thẻ câu hỏi
  paletteContainer.addEventListener("click", (event) => {
    const cell = event.target.closest("[data-jump-qkey]");
    if (!cell) return;
    const qKey = cell.dataset.jumpQkey;
    closeMobileDrawer();
    const card = document.getElementById(`q-card-${qKey}`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.classList.add("is-highlighted");
      window.setTimeout(() => card.classList.remove("is-highlighted"), 1100);
    }
  });

  // Bấm nút nhảy nhanh Phần I / II / III
  jumpsContainer.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-jump-part]");
    if (!btn) return;
    closeMobileDrawer();
    document.getElementById(`quiz-part-${btn.dataset.jumpPart}`)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  });

  // Điều khiển Mobile Bottom Drawer
  document.getElementById("quiz-mobile-drawer-btn").addEventListener("click", () => {
    const isOpen = document.getElementById("quiz-sidebar").classList.contains("is-drawer-open");
    if (isOpen) closeMobileDrawer();
    else openMobileDrawer();
  });
  document.getElementById("quiz-drawer-close-btn").addEventListener("click", closeMobileDrawer);
  document.getElementById("quiz-sidebar-backdrop").addEventListener("click", closeMobileDrawer);

  // Tự động tải danh mục đề & khôi phục Phòng thi nếu người dùng bấm F5 giữa chừng
  loadQuizRegistry().then(() => {
    const rawHash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(rawHash);
    let resumeId = params.get("quiz");
    if (!resumeId) {
      try {
        const sessionQuiz = window.sessionStorage.getItem(ACTIVE_SESSION_KEY);
        if (sessionQuiz && readDraft(sessionQuiz)) {
          resumeId = sessionQuiz;
        }
      } catch {
        // ignore
      }
    }
    if (resumeId && hasDigitizedQuiz(resumeId)) {
      openQuizRoom(resumeId).catch(() => {});
    }
  });
}
