const path = require('path');
const fs = require('fs');
const dayjs = require('dayjs');
const { v4: uuidv4 } = require('uuid');
const ExcelJS = require('exceljs');
const webpush = require('web-push');

const { ensureWorkbook, readSheet, writeSheet } = require('../utils/excel');
const { normalizeLines } = require('../utils/lines');

const {
  addNotificationRecord: addCenterNotificationRecord,
  getNotificationsForUser,
  markNotificationsReadForUser,
} = require('../utils/notificationCenter');

const {
  ensureRcfaTrackingFile: ensureRcfaTrackingFileRepo,
  readRcfaTrackingRows: readRcfaTrackingRowsRepo,
  writeRcfaTrackingRows: writeRcfaTrackingRowsRepo,
} = require('../repositories/rcfaTrackingRepo');

const {
  readFollowRows,
  readAllFollowRows,
  writeFollowRows,
  ensureFollowJobWorkbookFile: ensureFollowJobWorkbookFileRepo,
} = require('../repositories/followJobRepo');

const {
  ensureLineBook: ensureLineBookRepo,
  readLineReportRow,
  upsertLineReportRow,
  findPrevLineReportRow,
} = require('../repositories/reportLineRepo');

const { saveSubscription } = require('../repositories/pushSubscriptionRepo');
const { sendPushToUser: sendPushToUserCommon } = require('../utils/pushService');

const USERS_XLSX = path.join(__dirname, '..', 'data', 'users.xlsx');
const REPORT_DIR = path.join(__dirname, '..', 'data', 'REPORT');
const LINE_SHEET = 'ngay';
const OLD_LE_API_URL = process.env.OLD_LE_API_URL || "";
const OLD_LE_API_TOKEN = process.env.OLD_LE_API_TOKEN || "";
const LEGACY_LE_DEPARTMENTS = ["Sữa Chua", "Sữa Tươi", "Động Lực", "Chế Biến"];
// const LEGACY_LE_DEPARTMENTS = ["Sữa Tươi"];
// Threshold LE (đồng bộ với frontend)
const LE_OK_THRESHOLD = 96.75;
// Chỉ cần phân loại: NG 2 ngày / NG >=3 ngày => cap 3 để tránh đọc quá nhiều file
const LE_FAIL_STREAK_CAP = 3;

// ====================== PUSH NOTIFICATIONS (Web Push) ======================
const PUSH_SUBS_CANDIDATES = [
  path.join(__dirname, '..', 'data', 'push_subs.json'),
  path.join(process.cwd(), 'data', 'push_subs.json'),
  path.join(process.cwd(), 'push_subs.json'),
];
const PUSH_SUBS_JSON = PUSH_SUBS_CANDIDATES.find(p => fs.existsSync(p)) || PUSH_SUBS_CANDIDATES[0];

const NOTIFICATIONS_CANDIDATES = [
  path.join(REPORT_DIR, 'report_notifications.json'),
  path.join(process.cwd(), 'data', 'REPORT', 'report_notifications.json'),
  path.join(process.cwd(), 'report_notifications.json'),
];
const NOTIFICATIONS_JSON = NOTIFICATIONS_CANDIDATES.find(p => fs.existsSync(p)) || NOTIFICATIONS_CANDIDATES[0];

let _webpushReady = false;
function ensureWebpush() {
  if (_webpushReady) return;
  const publicKey = process.env.VAPID_PUBLIC;
  const privateKey = process.env.VAPID_PRIVATE;
  // Subject chỉ để định danh VAPID; có thể để mail công ty
  const subject = process.env.VAPID_SUBJECT || 'mailto:noreply@example.com';
  if (publicKey && privateKey) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    _webpushReady = true;
  }
}

function readJsonFileSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = raw ? JSON.parse(raw) : fallback;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonFileSafe(file, data) {
  try {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('writeJsonFileSafe error:', e);
    return false;
  }
}

function getPushSubsForUser(userId) {
  const arr = readJsonFileSafe(PUSH_SUBS_JSON, []);
  const u = (Array.isArray(arr) ? arr : []).find(x => String(x.userId) === String(userId));
  const subs = Array.isArray(u?.subs) ? u.subs : [];
  return { all: Array.isArray(arr) ? arr : [], subs };
}

// ===== PUSH: public key cho frontend =====
// GET /api/report/push/public-key
exports.getVapidPublicKey = (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const publicKey = process.env.VAPID_PUBLIC;
  if (!publicKey) return res.status(500).json({ error: 'Thiếu VAPID_PUBLIC trong .env' });

  return res.json({ publicKey });
};

// ===== PUSH: lưu subscription theo user =====
// POST /api/report/push/subscribe  body: PushSubscription JSON
exports.savePushSubscription = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const sub = req.body;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ error: 'Subscription không hợp lệ' });
    }

    await saveSubscription(user.id, sub);

    return res.json({ ok: true });
  } catch (err) {
    console.error('[report savePushSubscription] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Không lưu được push subscription' });
  }
};

async function sendPushToUser(userId, payloadObj) {
  return sendPushToUserCommon(userId, payloadObj);
}

async function addNotificationRecord(userId, notif) {
  return addCenterNotificationRecord(userId, notif);
}

function findSupervisorByLine(line) {
  try {
    const users = readSheet(USERS_XLSX, 'users') || [];
    const l = String(line || '').trim();
    const sup = users
      .filter(u => String(u.role) === 'supervisor')
      .find(u => normalizeLines(u.lines).map(String).includes(l));
    if (!sup) return null;
    return {
      id: String(sup.id),
      name: String(sup.fullName || sup.name || sup.username || sup.id || '').trim()
    };
  } catch {
    return null;
  }
}

function canonLegacyImportedLine(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*\(/g, "(")
    .replace(/\)\s*/g, ")")
    .trim();
}

function buildLegacyImportedLineCandidates(raw) {
  const src = String(raw || "").trim();
  if (!src) return [];

  const canon = canonLegacyImportedLine(src);

  if (canon === "line 3-6000" || canon === "3-6000") {
    return [
      "3(2X3)",
      "3(2x3)",
      "Line 3(2X3)",
      "Line 3(2x3)",
      "Line 3 (2X3)",
      "Line 3 (2x3)",
      "Line 3-6000",
      "Line 3 - 6000",
      "3-6000",
    ];
  }

  if (canon === "line 3-8000" || canon === "3-8000") {
    return [
      "3(2X6)",
      "3(2x6)",
      "Line 3(2X6)",
      "Line 3(2x6)",
      "Line 3 (2X6)",
      "Line 3 (2x6)",
      "Line 3-8000",
      "Line 3 - 8000",
      "3-8000",
    ];
  }

  let line = src.replace(/^line\s*/i, "").trim();
  line = line.replace(/^l\s*/i, "").trim();
  line = line.replace(/\s+/g, " ");
  if (/^\d+(?:\.0+)?$/.test(line)) line = String(parseInt(line, 10));

  return Array.from(new Set([line, src, `Line ${line}`].filter(Boolean)));
}

function resolveLegacyImportedLine(raw, knownLines) {
  const candidates = buildLegacyImportedLineCandidates(raw);
  if (!candidates.length) return "";

  const knownMap = new Map();
  for (const knownLine of knownLines) {
    const value = String(knownLine || "").trim();
    if (!value) continue;
    knownMap.set(canonLegacyImportedLine(value), value);
  }

  for (const candidate of candidates) {
    const hit = knownMap.get(canonLegacyImportedLine(candidate));
    if (hit) return hit;
  }

  return candidates[0];
}

function toFiniteNumberOrNull(v) {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
}

function roundTo2StringOrNull(v) {
  const n = toFiniteNumberOrNull(v);
  return n == null ? null : n.toFixed(2);
}

function shouldSkipLegacyLeRow(row) {
  const le = toFiniteNumberOrNull(row?.le);
  const epl = toFiniteNumberOrNull(row?.epl);

  // Chỉ skip khi cả 2 đều có giá trị số và cùng bằng 0
  return le === 0 && epl === 0;
}

async function fetchLegacyLeRowsByDept({ date, dept }) {
  if (!OLD_LE_API_URL || !OLD_LE_API_TOKEN) {
    const err = new Error("Thiếu cấu hình OLD_LE_API_URL hoặc OLD_LE_API_TOKEN");
    err.status = 500;
    throw err;
  }

  const form = new URLSearchParams();
  form.append("op", "api_le_report");
  form.append("token", OLD_LE_API_TOKEN);
  form.append("dept", String(dept || "").trim());
  form.append("from", String(date || "").trim());
  form.append("to", String(date || "").trim());
  form.append("line", "all");
  form.append("split_line3", "1");

  const remoteRes = await fetch(OLD_LE_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-API-TOKEN": OLD_LE_API_TOKEN,
    },
    body: form.toString(),
  });

  const rawText = await remoteRes.text().catch(() => "");
  const bodyPreview = String(rawText || "").slice(0, 500);

  if (!remoteRes.ok) {
    console.error("[LE API HTTP FAIL]", {
      date,
      dept,
      httpStatus: remoteRes.status,
      bodyPreview,
    });

    const err = new Error(
      `LE API lỗi HTTP ${remoteRes.status}${bodyPreview ? `: ${bodyPreview}` : ""}`
    );
    err.status = 502;
    throw err;
  }

  let data = null;

  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch (e) {
    const lower = bodyPreview.toLowerCase();

    // Trường hợp API cũ trả HTML cảnh báo không có dữ liệu.
    // Không nên throw, chỉ coi dept này không có dòng nào.
    // Chỉ coi là "không có dữ liệu" khi HTML thật sự chứa câu không tìm thấy dữ liệu.
    // Không được coi mọi <div>/<html> là no-data, vì API cũ có thể trả nguyên màn hình chart.
    if (
      lower.includes("không tìm thấy dữ liệu") ||
      lower.includes("khong tim thay du lieu")
    ) {
      console.warn("[LE API NO DATA HTML]", {
        date,
        dept,
        httpStatus: remoteRes.status,
        bodyPreview,
      });

      return [];
    }

    // Trường hợp này là API cũ trả HTML report/chart thay vì JSON.
    if (
      lower.includes("báo cáo dữ liệu le") ||
      lower.includes("bao cao du lieu le") ||
      lower.includes("chartle_") ||
      lower.includes("<script") ||
      lower.includes("<div")
    ) {
      console.error("[LE API RETURNED HTML REPORT]", {
        date,
        dept,
        httpStatus: remoteRes.status,
        bodyPreview,
      });

      const err = new Error(
        `LE API đang trả HTML report/chart, không phải JSON. dept=${dept}, date=${date}. Kiểm tra OLD_LE_API_URL hoặc API PHP cũ.`
      );
      err.status = 502;
      throw err;
    }

    console.error("[LE API RAW NOT JSON]", {
      date,
      dept,
      httpStatus: remoteRes.status,
      bodyPreview,
    });

    const err = new Error(
      `LE API không trả JSON hợp lệ. dept=${dept}, date=${date}, body=${bodyPreview}`
    );
    err.status = 502;
    throw err;
  }

  // Hỗ trợ nhiều format JSON khác nhau từ API cũ.
  let rows = [];

  if (Array.isArray(data)) {
    rows = data;
  } else if (Array.isArray(data?.rows)) {
    rows = data.rows;
  } else if (Array.isArray(data?.data)) {
    rows = data.data;
  } else if (Array.isArray(data?.items)) {
    rows = data.items;
  } else if (data?.ok === false) {
    const msg = String(data?.error || data?.message || "").trim();

    if (
      msg.toLowerCase().includes("không tìm thấy dữ liệu") ||
      msg.toLowerCase().includes("khong tim thay du lieu")
    ) {
      console.warn("[LE API NO DATA JSON]", {
        date,
        dept,
        message: msg,
      });

      return [];
    }

    const err = new Error(msg || "LE API báo lỗi");
    err.status = 502;
    throw err;
  } else {
    console.error("[LE API JSON INVALID SHAPE]", {
      date,
      dept,
      dataPreview: JSON.stringify(data).slice(0, 500),
    });

    const err = new Error("LE API trả JSON nhưng không có rows/data/items");
    err.status = 502;
    throw err;
  }

  console.log("[LE API rows]", {
    date,
    dept,
    count: rows.length,
    lines: rows.map(r => String(r?.line || r?.Line || r?.LINE || "").trim()),
  });

  return rows;
}

async function importLegacyLeForDate(dateInput) {
  const date = normalizeIsoDateLoose(
    dateInput || dayjs().subtract(1, "day").format("YYYY-MM-DD")
  );
  if (!date) {
    const err = new Error("Ngày import LE không hợp lệ");
    err.status = 400;
    throw err;
  }

  const users = readSheet(USERS_XLSX, "users") || [];
  const knownLines = new Set();

  users.forEach((u) => {
    normalizeLines(u.lines || u.line).forEach((ln) => {
      const norm = String(ln || "").trim();
      if (norm) knownLines.add(norm);
    });
  });

  const mergedByLine = new Map();
  const fetchedByDept = [];

  for (const dept of LEGACY_LE_DEPARTMENTS) {
    let rows = [];

    try {
      rows = await fetchLegacyLeRowsByDept({ date, dept });
    } catch (err) {
      console.error("[LE IMPORT][DEPT FAIL]", {
        date,
        dept,
        error: err.message,
        status: err.status || 500,
      });

      fetchedByDept.push({
        dept,
        count: 0,
        error: err.message,
      });

      // Không để 1 bộ phận lỗi làm hỏng toàn bộ import.
      continue;
    }

    fetchedByDept.push({ dept, count: Array.isArray(rows) ? rows.length : 0 });

    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const rawLine = row?.line ?? row?.Line ?? row?.LINE;
      const resolvedLine = resolveLegacyImportedLine(rawLine, knownLines);
      if (!resolvedLine) return;

      mergedByLine.set(resolvedLine, {
        line: resolvedLine,
        legacyLine: String(rawLine || "").trim(),
        dept,
        le: roundTo2StringOrNull(row?.LE ?? row?.le),
        epl: roundTo2StringOrNull(row?.EPL ?? row?.epl),
        hp: row?.HP ?? row?.hp,
        dm: row?.DM ?? row?.dm,
        tp: row?.TP ?? row?.tp,
      });
    });
  }

  let insertedOrUpdated = 0;
  let skippedUnknownLine = 0;
  let skippedZeroLeEpl = 0;

  const skippedLines = [];
  const skippedZeroLines = [];

  for (const row of mergedByLine.values()) {
    if (!knownLines.has(String(row.line))) {
      skippedUnknownLine += 1;
      skippedLines.push({
        legacyLine: row.legacyLine,
        normalizedLine: row.line,
        dept: row.dept,
      });
      continue;
    }

    if (shouldSkipLegacyLeRow(row)) {
      skippedZeroLeEpl += 1;
      skippedZeroLines.push({
        legacyLine: row.legacyLine,
        normalizedLine: row.line,
        dept: row.dept,
        le: row.le,
        epl: row.epl,
      });

      console.log("[LE IMPORT SKIP 0/0]", {
        date,
        dept: row.dept,
        legacyLine: row.legacyLine,
        normalizedLine: row.line,
        le: row.le,
        epl: row.epl,
      });
      continue;
    }

    const current = await readLineRow(row.line, date);
    const owner = findSupervisorByLine(row.line) || null;

    await upsertLineRow({
      line: row.line,
      date,
      supervisorId: owner?.id || String(current?.supervisorId || ""),
      supervisorName: owner?.name || String(current?.supervisorName || ""),
      le: row.le == null ? String(current?.le ?? "") : String(row.le),
      epl: row.epl == null ? String(current?.epl ?? "") : String(row.epl),
      explainRows: current ? parseExplainToRows(current.explain) : [],
      dailyJobs: current ? safeJsonParse(current.dailyJobsJson, []) : [],
      keyJobs: current ? safeJsonParse(current.keyJobsJson, []) : [],
    });

    insertedOrUpdated += 1;
  }

  return {
    ok: true,
    date,
    fetchedByDept,
    totalLegacyLines: mergedByLine.size,
    insertedOrUpdated,
    skippedUnknownLine,
    skippedLines,
    skippedZeroLeEpl,
    skippedZeroLines,
  };
}

const RCFA_DIR = path.join(REPORT_DIR, 'RCFA');
const RCFA_TRACKING_XLSX = path.join(RCFA_DIR, 'RCFA_Tracking.xlsx');
const RCFA_TRACKING_SHEET = 'RCFA_Tracking';
const RCFA_DELETED_JSON = path.join(RCFA_DIR, 'rcfa_deleted.json');

// ===== RCFA Draft (server) =====
const RCFA_DRAFT_DIR = path.join(RCFA_DIR, 'drafts');
const RCFA_DRAFT_TTL_DAYS = 14; // tự dọn draft cũ (tuỳ bạn chỉnh)

// Lookback để tìm ngày gần nhất có dữ liệu (carry over)
const MAX_LOOKBACK_DAYS = 3;

function safeJsonParse(s, fallback) {
  try { return JSON.parse(s); } catch { return fallback; }
}

function normalizeIsoDateLoose(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';

  let d = dayjs(s, ['YYYY-MM-DD', 'YYYY/M/D', 'YYYY/MM/DD'], true);
  if (d.isValid()) return d.format('YYYY-MM-DD');

  d = dayjs(s);
  if (d.isValid()) return d.format('YYYY-MM-DD');

  return s;
}

function sameReportDate(a, b) {
  const aa = normalizeIsoDateLoose(a);
  const bb = normalizeIsoDateLoose(b);
  return !!aa && !!bb && aa === bb;
}

function ensureLineBook(line) {
  return ensureLineBookRepo(line);
}

function getMyLinesFromSessionOrUsers(user) {
  const fromSession = normalizeLines(user?.lines);
  if (fromSession.length > 0) return fromSession;

  try {
    const users = readSheet(USERS_XLSX, 'users');
    const u = users.find(x => String(x.id) === String(user?.id));
    return normalizeLines(u?.lines);
  } catch {
    return [];
  }
}

function parseExplainToRows(explainCellValue) {
  const raw = String(explainCellValue ?? '').trim();
  if (!raw) return [];

  const asJson = safeJsonParse(raw, null);
  if (Array.isArray(asJson)) {
    return asJson.map(r => ({
      id: String(r?.id || '').trim(),
      machine: String(r?.machine || '').trim(),
      reason: String(r?.reason || '').trim(),
      stopMinutes: String(r?.stopMinutes ?? '').trim(),
      frequency: String(r?.frequency ?? '').trim(),

      // NEW: tách 2 cột (fallback dữ liệu cũ dùng solution)
      action: String((r?.action ?? r?.solution) || '').trim(),
      preventiveSolution: String((r?.preventiveSolution ?? r?.prevention ?? r?.prevent) || '').trim(),
    }));
  }

  // legacy text
  return [{
    id: '',
    machine: '',
    reason: raw,
    stopMinutes: '',
    frequency: '',
    action: '',
    preventiveSolution: ''
  }];
}

function cleanExplainRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map(r => ({
      id: String(r?.id || '').trim(),
      machine: String(r?.machine || '').trim(),
      reason: String(r?.reason || '').trim(),
      stopMinutes: String(r?.stopMinutes ?? '').trim(),
      frequency: String(r?.frequency ?? '').trim(),
      action: String((r?.action ?? r?.solution) || '').trim(),
      preventiveSolution: String((r?.preventiveSolution ?? r?.prevention ?? r?.prevent) || '').trim(),
    }))
    .filter(r => r.machine || r.reason || r.action || r.preventiveSolution || r.stopMinutes || r.frequency);
}

// ====================== RCFA: tracking helpers ======================

// Rule kích hoạt RCFA: downtime >= 30 phút OR frequency >= 3
function isRcfaActivated(stopMinutes, frequency) {
  const s = Number(stopMinutes || 0);
  const f = Number(frequency || 0);
  return (Number.isFinite(s) && s >= 30) || (Number.isFinite(f) && f >= 3);
}

function toNumOrZero(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function makeTrackingKey({ date, line, machine, reason }) {
  return [
    String(date || '').trim(),
    String(line || '').trim(),
    String(machine || '').trim(),
    String(reason || '').trim(),
  ].join('|');
}

async function ensureRcfaTrackingFile() {
  return ensureRcfaTrackingFileRepo();
}

function trackingRowId(r) {
  const explainRowId = String(r?.explainRowId || '').trim();
  if (explainRowId) {
    return [
      'erid',
      String(r?.date || '').trim(),
      String(r?.line || '').trim(),
      explainRowId,
    ].join('|');
  }

  return [
    String(r?.date || '').trim(),
    String(r?.line || '').trim(),
    String(r?.machine || '').trim(),
    String(r?.reason || '').trim(),
    String(r?.createdAt || '').trim(),
  ].join('|');
}

function findRcfaTrackingRowIndex(rows, {
  id = '',
  date = '',
  line = '',
  rcfaName = '',
  explainRowId = '',
  machine = '',
  stopMinutes = '',
  frequency = '',
  reason = '',
} = {}) {
  const list = Array.isArray(rows) ? rows : [];

  const trackingId = String(id || '').trim();
  if (trackingId) {
    const byTrackingId = list.findIndex(r => trackingRowId(r) === trackingId);
    if (byTrackingId >= 0) return byTrackingId;
  }

  const d = String(date || '').trim();
  const l = String(line || '').trim();
  const erid = String(explainRowId || '').trim();

  if (erid && d && l) {
    const byExplainId = list.findIndex(r =>
      String(r?.date || '').trim() === d &&
      String(r?.line || '').trim() === l &&
      String(r?.explainRowId || '').trim() === erid
    );
    if (byExplainId >= 0) return byExplainId;
  }

  const fname = String(rcfaName || '').trim();
  if (fname && l) {
    const byFile = list.findIndex(r =>
      String(r?.line || '').trim() === l &&
      String(r?.rcfaName || '').trim() === fname
    );
    if (byFile >= 0) return byFile;
  }

  const m = String(machine || '').trim();
  if (d && l && m) {
    const s = toNumOrZero(stopMinutes);
    const f = toNumOrZero(frequency);

    const legacyMatches = list
      .map((r, i) => ({ r, i }))
      .filter(({ r }) =>
        String(r?.date || '').trim() === d &&
        String(r?.line || '').trim() === l &&
        String(r?.machine || '').trim() === m &&
        toNumOrZero(r?.stopMinutes) === s &&
        toNumOrZero(r?.frequency) === f &&
        !String(r?.explainRowId || '').trim()
      );

    if (legacyMatches.length === 1) return legacyMatches[0].i;
  }

  const rs = String(reason || '').trim();
  if (d && l && m && rs) {
    const key = makeTrackingKey({ date: d, line: l, machine: m, reason: rs });
    const byKey = list.findIndex(r => makeTrackingKey(r) === key);
    if (byKey >= 0) return byKey;
  }

  return -1;
}

function rcfaTrackingRowsReferSameRecord(a, b) {
  const axLine = String(a?.line || '').trim();
  const bxLine = String(b?.line || '').trim();
  const axDate = String(a?.date || '').trim();
  const bxDate = String(b?.date || '').trim();
  const axExplain = String(a?.explainRowId || '').trim();
  const bxExplain = String(b?.explainRowId || '').trim();
  const axFile = String(a?.rcfaName || '').trim();
  const bxFile = String(b?.rcfaName || '').trim();

  if (axLine && bxLine && axLine === bxLine && axFile && bxFile && axFile === bxFile) return true;
  if (axDate && bxDate && axDate === bxDate && axLine && bxLine && axLine === bxLine && axExplain && bxExplain && axExplain === bxExplain) return true;

  return false;
}

function dedupeRcfaTrackingRowsAroundIndex(rows, anchorIdx) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { rows: [], anchorIdx: -1 };

  const safeAnchorIdx = (Number.isInteger(anchorIdx) && anchorIdx >= 0 && anchorIdx < list.length) ? anchorIdx : -1;
  const anchor = safeAnchorIdx >= 0 ? list[safeAnchorIdx] : null;
  if (!anchor) return { rows: list.slice(), anchorIdx: safeAnchorIdx };

  const out = [];
  let newAnchorIdx = -1;

  list.forEach((row, idx) => {
    if (idx !== safeAnchorIdx && rcfaTrackingRowsReferSameRecord(row, anchor)) {
      return;
    }
    if (idx === safeAnchorIdx) newAnchorIdx = out.length;
    out.push(row);
  });

  return { rows: out, anchorIdx: newAnchorIdx };
}

async function syncEditedRcfaBackToExplainRow({
  line,
  date,
  explainRowId = '',
  originalMachine = '',
  originalReason = '',
  originalStopMinutes,
  originalFrequency,
  machine = '',
  reason = '',
  downtimeMinutes,
  frequencyTotal,
  how = '',
} = {}) {
  const l = String(line || '').trim();
  const d = normalizeIsoDateLoose(date);
  if (!l || !d) return { ok: false, reason: 'missing_line_or_date' };

  const current = await readLineRow(l, d);
  if (!current) return { ok: false, reason: 'line_report_not_found' };

  const explainRows = Array.isArray(parseExplainToRows(current.explain)) ? parseExplainToRows(current.explain) : [];
  if (!explainRows.length) return { ok: false, reason: 'empty_explain_rows' };

  const erid = String(explainRowId || '').trim();
  const currentMachine = String(machine || '').trim();
  const currentReason = String(reason || '').trim();
  const oldMachine = String(originalMachine || '').trim();
  const oldReason = String(originalReason || '').trim();

  const toNumNullable = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const oldStop = toNumNullable(originalStopMinutes);
  const oldFreq = toNumNullable(originalFrequency);
  const newStop = toNumNullable(downtimeMinutes);
  const newFreq = toNumNullable(frequencyTotal);

  let idx = -1;

  if (erid) {
    idx = explainRows.findIndex(r => String(r?.id || '').trim() === erid);
  }

  if (idx < 0 && oldMachine && oldReason) {
    idx = explainRows.findIndex((r) =>
      String(r?.machine || '').trim() === oldMachine &&
      String(r?.reason || '').trim() === oldReason &&
      (oldStop == null || toNumNullable(r?.stopMinutes) === oldStop) &&
      (oldFreq == null || toNumNullable(r?.frequency) === oldFreq)
    );
  }

  if (idx < 0 && currentMachine && currentReason) {
    idx = explainRows.findIndex((r) =>
      String(r?.machine || '').trim() === currentMachine &&
      String(r?.reason || '').trim() === currentReason &&
      (newStop == null || toNumNullable(r?.stopMinutes) === newStop) &&
      (newFreq == null || toNumNullable(r?.frequency) === newFreq)
    );
  }

  if (idx < 0) return { ok: false, reason: 'explain_row_not_found' };

  const row = explainRows[idx] || {};
  explainRows[idx] = {
    ...row,
    id: erid || String(row?.id || '').trim(),
    machine: currentMachine || String(row?.machine || '').trim(),
    reason: currentReason || String(row?.reason || '').trim(),
    stopMinutes: newStop == null ? String(row?.stopMinutes ?? '').trim() : String(newStop),
    frequency: newFreq == null ? String(row?.frequency ?? '').trim() : String(newFreq),
    solution: String(how || '').trim() || String(row?.solution || '').trim(),
  };

  await upsertLineRow({
    line: l,
    date: d,
    supervisorId: current?.supervisorId || '',
    supervisorName: current?.supervisorName || '',
    le: current?.le,
    epl: current?.epl,
    explainRows,
    dailyJobs: safeJsonParse(current?.dailyJobsJson, []),
    keyJobs: safeJsonParse(current?.keyJobsJson, []),
  });

  return { ok: true, idx };
}

// ===== RCFA Deleted (tombstone) =====
// Lưu key dạng: date|line|machine|reason (makeTrackingKey) để tránh bị auto-append lại khi save Daily Report.
function readRcfaDeletedStore() {
  const fallback = { version: 1, items: [] };
  const obj = readJsonFileSafe(RCFA_DELETED_JSON, fallback);
  if (!obj || typeof obj !== 'object') return fallback;
  const items = Array.isArray(obj.items) ? obj.items : [];
  return { version: 1, items };
}

function writeRcfaDeletedStore(store) {
  const safe = store && typeof store === 'object' ? store : { version: 1, items: [] };
  if (!Array.isArray(safe.items)) safe.items = [];
  writeJsonFileSafe(RCFA_DELETED_JSON, safe);
}

function getRcfaDeletedKeySet() {
  const store = readRcfaDeletedStore();
  const set = new Set();
  for (const it of store.items) {
    const k = String(it?.key || '').trim();
    if (k) set.add(k);
  }
  return set;
}

function markRcfaDeletedKey(key, meta = {}) {
  const k = String(key || '').trim();
  if (!k) return false;

  const store = readRcfaDeletedStore();
  const exists = store.items.some(x => String(x?.key || '').trim() === k);
  if (exists) return true;

  store.items.push({
    key: k,
    deletedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    deletedBy: String(meta.deletedBy || '').trim(),
    trackingId: String(meta.trackingId || '').trim(),
    line: String(meta.line || '').trim(),
    date: String(meta.date || '').trim(),
    machine: String(meta.machine || '').trim(),
    reason: String(meta.reason || '').trim(),
  });

  // giới hạn để file không phình vô hạn
  if (store.items.length > 5000) store.items = store.items.slice(store.items.length - 5000);

  writeRcfaDeletedStore(store);
  return true;
}

// ===== Purge RCFA drafts (mọi user) =====
function purgeRcfaDraftKeysEverywhere(keys = []) {
  try {
    ensureRcfaDraftDir();
    const tokens = (Array.isArray(keys) ? keys : [])
      .map(x => String(x || '').trim())
      .filter(Boolean);
    if (!tokens.length) return { ok: true, touchedFiles: 0, removedEntries: 0 };

    const files = fs.readdirSync(RCFA_DRAFT_DIR)
      .filter(fn => /^rcfa_draft_.*\.json$/i.test(fn))
      .map(fn => path.join(RCFA_DRAFT_DIR, fn));

    let touchedFiles = 0;
    let removedEntries = 0;

    for (const fp of files) {
      let map = readDraftMap(fp);
      if (!map || typeof map !== 'object') map = {};

      const keysInFile = Object.keys(map);
      const toDelete = keysInFile.filter(k => tokens.some(t => k === t || k.includes(t)));

      if (toDelete.length) {
        for (const dk of toDelete) {
          delete map[dk];
          removedEntries += 1;
        }
        writeDraftMap(fp, map);
        touchedFiles += 1;
      }
    }

    return { ok: true, touchedFiles, removedEntries };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

// ===== Purge notifications liên quan RCFA =====
function purgeRcfaNotifications({ trackingId, trackingKey } = {}) {
  try {
    const tid = String(trackingId || '').trim();
    const tkey = String(trackingKey || '').trim();
    if (!tid && !tkey) return { ok: true, removed: 0 };

    const arr = readJsonFileSafe(NOTIFICATIONS_JSON, []);
    const list = Array.isArray(arr) ? arr : [];
    const before = list.length;

    const kept = list.filter(n => {
      const meta = n?.meta || {};
      const mTid = String(meta?.trackingId || meta?.rcfaTrackingId || '').trim();
      const mKey = String(meta?.trackingKey || meta?.rcfaKey || '').trim();
      if (tid && mTid && mTid === tid) return false;
      if (tkey && mKey && mKey === tkey) return false;
      return true;
    });

    const removed = before - kept.length;
    if (removed > 0) writeJsonFileSafe(NOTIFICATIONS_JSON, kept);

    return { ok: true, removed };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

// ===== RCFA Draft helpers =====
function getDraftUserKey(req) {
  // ưu tiên các field hay gặp; bạn chỉnh theo hệ auth của bạn
  const u = req?.user || req?.session?.user || {};
  const raw = String(u.id || u.userId || u.username || u.name || u.email || '').trim();
  return raw || 'anonymous';
}

function safeFilePart(s) {
  return String(s || 'anonymous').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'anonymous';
}

function ensureRcfaDraftDir() {
  fs.mkdirSync(RCFA_DRAFT_DIR, { recursive: true });
}

function draftFilePathForUser(req) {
  const userKey = safeFilePart(getDraftUserKey(req));
  return path.join(RCFA_DRAFT_DIR, `rcfa_draft_${userKey}.json`);
}

function readDraftMap(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    const obj = raw ? safeJsonParse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch {
    return {};
  }
}

function writeDraftMap(filePath, map) {
  const tmp = `${filePath}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map || {}, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function cleanupDraftMap(map) {
  const ttlMs = Number(RCFA_DRAFT_TTL_DAYS) * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const out = { ...(map || {}) };

  Object.keys(out).forEach((k) => {
    const it = out[k];
    const t = Date.parse(String(it?.updatedAt || it?.createdAt || ''));
    if (!isFinite(t)) return;
    if (now - t > ttlMs) delete out[k];
  });

  return out;
}

async function readRcfaTrackingRows() {
  return readRcfaTrackingRowsRepo();
}

async function writeRcfaTrackingRows(rows) {
  return writeRcfaTrackingRowsRepo(rows);
}

function fmtDDMMYYYY(iso) {
  const s = String(iso || '').trim();
  const d = dayjs(s, ['YYYY-MM-DD', 'YYYY/MM/DD', 'DD.MM.YYYY'], true);
  return d.isValid() ? d.format('DD.MM.YYYY') : s;
}

function sanitizeFilenamePart(input, fallback = 'NoReason') {
  // Windows-safe + tránh tên file quá dài
  let s = String(input || '').trim();
  if (!s) s = fallback;

  // bỏ ký tự không hợp lệ trong filename
  s = s.replace(/[\\/:*?"<>|]/g, ' ');
  // chuẩn hoá khoảng trắng
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) s = fallback;

  // đổi space -> underscore để dễ đọc trên Windows
  s = s.replace(/\s+/g, '_');

  // giới hạn độ dài (tránh lỗi Windows path)
  if (s.length > 80) s = s.slice(0, 80);

  // bỏ underscore thừa
  s = s.replace(/^_+|_+$/g, '');
  return s || fallback;
}

function decodeReasonFromFilenamePart(part) {
  // phần reason trong filename thường là underscore
  return String(part || '').replace(/_/g, ' ').trim();
}

function resolveRcfaFilePath(line, rcfaName) {
  const l = String(line || '').trim();
  const base = path.join(RCFA_DIR, `line${l}`);
  const safeName = path.basename(String(rcfaName || '').trim());
  const full = path.join(base, safeName);

  // chặn path traversal
  const normBase = path.normalize(base + path.sep);
  const normFull = path.normalize(full);
  if (!normFull.startsWith(normBase)) return null;

  return full;
}

function excelCellText(cell) {
  if (!cell) return '';
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (v instanceof Date) return dayjs(v).format('DD.MM.YYYY');
  // ExcelJS richText
  if (typeof v === 'object') {
    if (v.text) return String(v.text).trim();
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || '').join('').trim();
    if (v.result != null) return String(v.result).trim(); // formula result
  }
  return String(v).trim();
}

async function syncTrackingWithRcfaFolder() {
  // Scan data/REPORT/RCFA/line*/RCFA_line{line}_{ddmmyyyy}_{reason}.xlsx
  await ensureRcfaTrackingFile();
  const rows = await readRcfaTrackingRows();
  const byKey = new Map(rows.map(r => [makeTrackingKey(r), r]));

  if (!fs.existsSync(RCFA_DIR)) return rows;

  const lineDirs = fs.readdirSync(RCFA_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^line\d+$/i.test(d.name))
    .map(d => d.name);

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

  for (const dirName of lineDirs) {
    const line = dirName.replace(/^line/i, '');
    const dir = path.join(RCFA_DIR, dirName);
    const files = fs.readdirSync(dir).filter(f => /^RCFA_line\d+_\d{2}\.\d{2}\.\d{4}_.+\.xlsx$/i.test(f));
    for (const f of files) {
      const m = f.match(/^RCFA_line(\d+)_(\d{2}\.\d{2}\.\d{4})_(.+)\.xlsx$/i);
      if (!m) continue;

      const fLine = String(m[1] || '').trim();
      const ddmmyyyy = String(m[2] || '').trim();
      const reasonPart = String(m[3] || '').trim();
      const reason = decodeReasonFromFilenamePart(reasonPart);

      // đổi dd.mm.yyyy -> iso
      const d = dayjs(ddmmyyyy, 'DD.MM.YYYY', true);
      const iso = d.isValid() ? d.format('YYYY-MM-DD') : '';

      const key = makeTrackingKey({ date: iso, line: fLine, machine: '', reason });
      const exist = byKey.get(key);

      if (exist) {
        // cập nhật nếu chưa có tên file hoặc tên file cũ không tồn tại
        const has = String(exist.rcfaName || '').trim();
        const p = has ? resolveRcfaFilePath(fLine, has) : '';
        const ok = p && fs.existsSync(p);
        if (!ok) exist.rcfaName = f;
      } else {
        // thêm mới vào tracking
        rows.push({
          date: iso,
          line: fLine,
          machine: '',
          reason,
          stopMinutes: '',
          frequency: '',
          solution: '',
          rcfaName: f,
          status: 'Pending',
          createdAt: now,
          approvedBy: '',
          result: '',
          finishTime: '',
          Confirmdate: '',
        });
        byKey.set(key, rows[rows.length - 1]);
      }
    }
  }

  // ghi lại nếu có thay đổi (đơn giản: luôn ghi, file nhỏ)
  try {
    await writeRcfaTrackingRows(rows);
  } catch (e) {
    console.error('syncTrackingWithRcfaFolder write error:', e);
  }
  return rows;
}


// ====================== RCFA Template / Create helpers ======================

function findRcfaTemplate() {
  const candidates = [
    path.join(__dirname, '..', 'data', 'Template', 'Rootcause analisys.xlsx'),
    path.join(__dirname, '..', 'data', 'A10-Rootcause analisys.xlsx'),
  ];

  for (const p of candidates) if (fs.existsSync(p)) return p;

  const scanDirs = [
    path.join(__dirname, '..', 'data'),
    path.join(__dirname, '..', 'data', 'REPORT'),
  ];

  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    const hit = files.find(f => /^A10-Rootcause analisys.*\.xlsx$/i.test(f));
    if (hit) return path.join(dir, hit);
  }
  return null;
}
/**
 * Set cell value safely (trim string, skip empty).
 */
function setWsCell(ws, addr, v) {
  if (!ws || !addr) return;
  if (v == null) return;
  const s = (typeof v === 'string') ? v.trim() : v;
  if (typeof s === 'string' && s === '') return;
  ws.getCell(addr).value = s;
}

function normalizeYesNo(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (['y', 'yes', 'true', '1', 'co', 'có'].includes(s) || s.startsWith('y')) return 'Yes';
  if (['n', 'no', 'false', '0', 'khong', 'không'].includes(s) || s.startsWith('n')) return 'No';
  return String(v || '').trim();
}

function normalizeResult(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  // map common variants
  if (s === 'dat' || s === 'đạt' || s === 'pass' || s === 'ok') return 'Đạt';
  if (s === 'khong dat' || s === 'không đạt' || s === 'fail' || s === 'ng') return 'Không đạt';
  return String(v || '').trim();
}
/**
 * Force set cell value (allows clearing existing value).
 * - If v is empty string -> clear cell (set null).
 * - String values are trimmed.
 */
function setWsCellForce(ws, addr, v) {
  if (!ws || !addr) return;
  const cell = ws.getCell(addr);

  if (v === null || v === undefined) {
    cell.value = null;
    return;
  }

  if (typeof v === 'string') {
    const s = v.trim();
    cell.value = (s === '') ? null : s;
    return;
  }

  cell.value = v;
}

function toCleanLines(v) {
  return String(v || '')
    .split(/\r?\n/)
    .map(x => String(x || '').trim())
    .filter(Boolean);
}
function fillMultilineBlock(ws, col, startRow, endRow, text) {
  const lines = toCleanLines(text);
  const total = endRow - startRow + 1;

  // clear all rows first (important for edit)
  for (let i = 0; i < total; i++) {
    setWsCellForce(ws, `${col}${startRow + i}`, '');
  }

  // fill content
  for (let i = 0; i < Math.min(lines.length, total); i++) {
    setWsCellForce(ws, `${col}${startRow + i}`, lines[i]);
  }

  // overflow -> append into last row
  if (lines.length > total) {
    const overflow = lines.slice(total).join('\n');
    const lastAddr = `${col}${endRow}`;
    const lastV = ws.getCell(lastAddr).value;
    const base = (lastV == null) ? '' : String(lastV);
    setWsCellForce(ws, lastAddr, [base, overflow].filter(Boolean).join('\n'));
  }
}

function mergeIfNeeded(ws, range) {
  try { ws.mergeCells(range); } catch { }
}

function isCellEmpty(cell) {
  const v = cell?.value;
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  return false;
}

function setRowHidden(ws, rowNumber, hidden, defaultHeight = 15.75) {
  const row = ws.getRow(rowNumber);
  row.hidden = !!hidden;
  if (hidden) {
    row.height = 0.1;
  } else {
    if (!row.height || row.height <= 1) row.height = defaultHeight;
  }
}

function sumColWidths(ws, fromCol, toCol) {
  let sum = 0;
  for (let c = fromCol; c <= toCol; c++) {
    const w = ws.getColumn(c)?.width;
    sum += Number(w || 10);
  }
  return sum;
}

function estimateWrappedLines(text, charsPerLine) {
  if (!text) return 1;
  const lines = String(text).split(/\r?\n/);
  let n = 0;
  const cpl = Math.max(8, Math.floor(charsPerLine || 10));
  for (const ln of lines) {
    const s = String(ln || '');
    n += Math.max(1, Math.ceil(s.length / cpl));
  }
  return Math.max(1, n);
}

function autoFitRowHeight(ws, rowNumber, specs, minHeight = 15.75) {
  const row = ws.getRow(rowNumber);
  if (row.hidden) return;

  let maxLines = 1;
  for (const sp of (specs || [])) {
    const cell = ws.getCell(sp.addr);
    const s = (cell?.value == null) ? '' : String(cell.value);
    const width = sumColWidths(ws, sp.fromCol, sp.toCol);
    maxLines = Math.max(maxLines, estimateWrappedLines(s, width));
  }

  const lineH = 15.75;
  row.height = Math.max(minHeight || lineH, Math.ceil(maxLines * lineH) + 2);
}

function tuneRcfaWorksheetLayout(ws) {
  if (!ws) return;

  // SECTION 2: Find Problems
  [17, 19, 21, 22, 23, 25].forEach(r => setRowHidden(ws, r, false, 15.75));

  setRowHidden(ws, 17, isCellEmpty(ws.getCell('B17')), 15.75);
  setRowHidden(ws, 19, isCellEmpty(ws.getCell('B19')), 15.75);

  const who21Empty = isCellEmpty(ws.getCell('C21')) && isCellEmpty(ws.getCell('B21'));
  const who22Empty = isCellEmpty(ws.getCell('C22')) && isCellEmpty(ws.getCell('B22'));
  setRowHidden(ws, 21, who21Empty, 15.75);
  setRowHidden(ws, 22, who22Empty, 15.75);
  setRowHidden(ws, 23, true, 15.75);

  setRowHidden(ws, 25, isCellEmpty(ws.getCell('B25')), 15.75);

  // auto-fit (skip row15 - intentionally tall for picture)
  [16, 17].forEach(r => autoFitRowHeight(ws, r, [{ addr: `B${r}`, fromCol: 2, toCol: 7 }], 15.75));
  [18, 19].forEach(r => autoFitRowHeight(ws, r, [{ addr: `B${r}`, fromCol: 2, toCol: 7 }], 15.75));
  autoFitRowHeight(ws, 20, [{ addr: 'B20', fromCol: 2, toCol: 7 }], 15.75);
  autoFitRowHeight(ws, 21, [{ addr: 'C21', fromCol: 3, toCol: 7 }], 15.75);
  autoFitRowHeight(ws, 22, [{ addr: 'C22', fromCol: 3, toCol: 7 }], 15.75);
  [24, 25].forEach(r => autoFitRowHeight(ws, r, [{ addr: `B${r}`, fromCol: 2, toCol: 7 }], 15.75));

  // SECTION 4: 5 Why
  [73, 74, 75].forEach(r => setRowHidden(ws, r, false, 30));

  const rowHasWhy = (r) => !(
    isCellEmpty(ws.getCell(`A${r}`)) &&
    isCellEmpty(ws.getCell(`C${r}`)) &&
    isCellEmpty(ws.getCell(`D${r}`)) &&
    isCellEmpty(ws.getCell(`E${r}`)) &&
    isCellEmpty(ws.getCell(`G${r}`))
  );

  [73, 74, 75].forEach(r => setRowHidden(ws, r, !rowHasWhy(r), 30));

  [72, 73, 74, 75].forEach((r) => {
    autoFitRowHeight(ws, r, [
      { addr: `A${r}`, fromCol: 1, toCol: 2 },
      { addr: `C${r}`, fromCol: 3, toCol: 3 },
      { addr: `D${r}`, fromCol: 4, toCol: 4 },
      { addr: `E${r}`, fromCol: 5, toCol: 6 },
      { addr: `G${r}`, fromCol: 7, toCol: 7 },
    ], 30);
  });

  // SECTION 5: Action rows 83..90 (8 rows)
  for (let r = 83; r <= 90; r++) {
    const any = !(
      isCellEmpty(ws.getCell(`A${r}`)) &&
      isCellEmpty(ws.getCell(`C${r}`)) &&
      isCellEmpty(ws.getCell(`E${r}`)) &&
      isCellEmpty(ws.getCell(`F${r}`)) &&
      isCellEmpty(ws.getCell(`G${r}`))
    );
    setRowHidden(ws, r, !any, 15.75);
  }
}

/**
 * Parse image data URL for ExcelJS (png/jpeg).
 */
function parseImageDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;

  const m = String(dataUrl).trim().match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;

  const mime = String(m[1]).toLowerCase();
  const b64 = m[2];
  const extension = mime.includes('jpeg') ? 'jpeg' : 'png';

  try {
    const buffer = Buffer.from(b64, 'base64');
    if (!buffer || buffer.length < 10) return null;
    return { buffer, extension };
  } catch {
    return null;
  }
}

/**
 * Replace picture in Section 2 (range E15:G15).
 * - string  => replace with new image
 * - null    => remove (best-effort)
 * - undefined => keep existing
 */
function upsertRcfaPicture(wb, ws, pictureDataUrl) {
  if (!wb || !ws) return;
  if (pictureDataUrl === undefined) return;

  // remove old images in that zone (best-effort)
  try {
    if (typeof ws.getImages === 'function') {
      const imgs = ws.getImages() || [];
      imgs.forEach((it) => {
        const imageId = it?.imageId;
        const range = it?.range;

        let hit = false;
        if (typeof range === 'string') {
          hit = /E15/i.test(range) || /F15/i.test(range) || /G15/i.test(range);
        } else if (range && range.tl && range.br) {
          const tlRow = Number(range.tl.row || 0) + 1;
          const brRow = Number(range.br.row || 0) + 1;
          const tlCol = Number(range.tl.col || 0) + 1;
          const brCol = Number(range.br.col || 0) + 1;

          hit = !(brRow < 15 || tlRow > 15) && !(brCol < 5 || tlCol > 7);
        }

        if (hit && typeof ws.removeImage === 'function' && imageId) {
          try { ws.removeImage(imageId); } catch { }
        }
      });
    }
  } catch { }

  if (pictureDataUrl === null) return;

  const img = parseImageDataUrl(pictureDataUrl);
  if (!img) return;

  const id = wb.addImage({ buffer: img.buffer, extension: img.extension });
  ws.addImage(id, 'E15:G15');
}

/**
 * Fill RCFA template worksheet with provided values.
 * - Các field không có dữ liệu sẽ được bỏ qua.
 * - Đầu vào đã nên được chuẩn hoá/trim ở tầng controller.
 */
function fillRcfaWorksheet(ws, data) {
  const {
    line, machine, ddmmyyyy, downtimeMinutes, typeProduct, repeatIssue,
    what, where, when, who, how,
    causeMan, causeMaterial, causeMethod, causeMachine, causeEnv, causeInfo,
    why1, why2, why3, why4, why5,
    analysisBy,
    actions = [],
    approvedBy, finishTime, result,
  } = data || {};

  // Header
  if (line) setWsCell(ws, 'C4', `Line ${line}`);
  if (machine) setWsCell(ws, 'C5', machine);
  if (ddmmyyyy) setWsCell(ws, 'C6', ddmmyyyy);
  if (Number.isFinite(Number(downtimeMinutes))) setWsCell(ws, 'C7', Number(downtimeMinutes));
  if (typeProduct) setWsCell(ws, 'C8', typeProduct);
  if (repeatIssue) setWsCell(ws, 'C10', normalizeYesNo(repeatIssue));

  // 5W1H (Section 2)
  // NOTE: Use force-set to allow clearing when editing
  setWsCellForce(ws, 'B15', what || '');

  // Where: B16 + B17
  const whereLines = toCleanLines(where);
  setWsCellForce(ws, 'B16', whereLines[0] || '');
  setWsCellForce(ws, 'B17', whereLines.slice(1).join('\n') || '');

  // When: B18 + B19
  const whenLines = toCleanLines(when);
  setWsCellForce(ws, 'B18', whenLines[0] || '');
  setWsCellForce(ws, 'B19', whenLines.slice(1).join('\n') || '');

  // Who: B20 + (B21/C21) + (B22/C22)
  const whoLines = toCleanLines(who);

  // Heuristic: backward-compat prefix when user only inputs names (single line)
  let whoFirst = whoLines[0] || '';
  if (whoFirst && whoLines.length === 1) {
    const raw = String(whoFirst || '').trim();
    if (!/^[-•]/.test(raw) && !raw.includes(':')) {
      whoFirst = `- Nhân viên bảo trì: ${raw}`;
    }
  }

  setWsCellForce(ws, 'B20', whoFirst || '');
  setWsCellForce(ws, 'B21', whoLines[1] ? '-' : '');
  setWsCellForce(ws, 'C21', whoLines[1] || '');
  setWsCellForce(ws, 'B22', whoLines[2] ? '-' : '');
  setWsCellForce(ws, 'C22', whoLines.slice(2).join('\n') || '');

  // How: B24 + B25
  const howLines = toCleanLines(how);
  setWsCellForce(ws, 'B24', howLines[0] || '');
  setWsCellForce(ws, 'B25', howLines.slice(1).join('\n') || '');

  // Causes (Section 3 - Possible Cause)
  fillMultilineBlock(ws, 'B', 30, 34, causeMan);
  fillMultilineBlock(ws, 'B', 36, 38, causeMaterial);
  fillMultilineBlock(ws, 'B', 40, 45, causeMethod);
  fillMultilineBlock(ws, 'B', 47, 56, causeMachine);
  fillMultilineBlock(ws, 'B', 58, 61, causeEnv);
  fillMultilineBlock(ws, 'B', 63, 68, causeInfo);
  // SECTION 3: Possible Cause (hide unused rows)
  const causeBlocks = [
    { start: 30, end: 34 }, // Man
    { start: 36, end: 38 }, // Material
    { start: 40, end: 45 }, // Method
    { start: 47, end: 56 }, // Machine
    { start: 58, end: 61 }, // Enviroment
    { start: 63, end: 68 }, // Information
  ];

  for (const b of causeBlocks) {
    // reset (unhide) first
    for (let r = b.start; r <= b.end; r++) setRowHidden(ws, r, false, 15.75);

    // find last used row
    let lastUsed = -1;
    for (let r = b.start; r <= b.end; r++) {
      if (!isCellEmpty(ws.getCell(`B${r}`))) lastUsed = r;
    }

    // if no content -> hide all rows in this block
    if (lastUsed === -1) {
      for (let r = b.start; r <= b.end; r++) setRowHidden(ws, r, true, 15.75);
      continue;
    }

    // hide trailing empty rows
    for (let r = lastUsed + 1; r <= b.end; r++) setRowHidden(ws, r, true, 15.75);

    // auto-fit visible rows (optional but nice)
    for (let r = b.start; r <= lastUsed; r++) {
      autoFitRowHeight(ws, r, [{ addr: `B${r}`, fromCol: 2, toCol: 7 }], 15.75);
    }
  }

  // 5 Why (Section 4)
  mergeIfNeeded(ws, 'E74:F74');
  mergeIfNeeded(ws, 'E75:F75');

  const maxWhyRows = 4; // rows 72..75

  const fillWhyCol = (col, baseRow, text) => {
    const arr = toCleanLines(text);
    const out = new Array(maxWhyRows).fill('');
    for (let i = 0; i < maxWhyRows; i++) {
      if (i < arr.length) out[i] = arr[i];
    }
    if (arr.length > maxWhyRows) {
      out[maxWhyRows - 1] = [out[maxWhyRows - 1], ...arr.slice(maxWhyRows)].filter(Boolean).join('\n');
    }
    for (let i = 0; i < maxWhyRows; i++) {
      setWsCellForce(ws, `${col}${baseRow + i}`, out[i]);
    }
  };

  fillWhyCol('A', 72, why1);
  fillWhyCol('C', 72, why2);
  fillWhyCol('D', 72, why3);
  fillWhyCol('E', 72, why4);
  fillWhyCol('G', 72, why5);

  if (analysisBy) setWsCell(ws, 'C78', analysisBy);

  // Actions table (Section 5) - rows 83..90 (8 rows in template)
  const startRow = 83;
  const maxRows = 8;

  // clear old values first (edit mode)
  for (let i = 0; i < maxRows; i++) {
    const r = startRow + i;
    setWsCellForce(ws, `A${r}`, '');
    setWsCellForce(ws, `C${r}`, '');
    setWsCellForce(ws, `E${r}`, '');
    setWsCellForce(ws, `F${r}`, '');
    setWsCellForce(ws, `G${r}`, '');
  }

  (Array.isArray(actions) ? actions : []).slice(0, maxRows).forEach((a, i) => {
    const r = startRow + i;
    setWsCellForce(ws, `A${r}`, String(a?.reason || '').trim());
    setWsCellForce(ws, `C${r}`, String(a?.action || '').trim());
    setWsCellForce(ws, `E${r}`, String(a?.time || '').trim());
    setWsCellForce(ws, `F${r}`, String(a?.doneBy || '').trim());
    setWsCellForce(ws, `G${r}`, String(a?.checking || '').trim());
  });

  // Footer
  if (approvedBy) setWsCell(ws, 'E92', approvedBy);
  if (finishTime) setWsCell(ws, 'E93', finishTime);
  if (result) setWsCell(ws, 'E94', normalizeResult(result));
}


async function createRcfaFileOnServer({
  line,
  date,
  machine,
  downtimeMinutes,
  frequencyTotal, // hiện chưa ghi vào template, nhưng giữ tham số để tracking
  reason,
  solution,
  analysisBy,
}) {
  const l = String(line || '').trim();
  const iso = String(date || '').trim();
  if (!l || !iso) return '';

  const tpl = findRcfaTemplate();
  if (!tpl) throw new Error('Không tìm thấy template A10-Rootcause analisys.xlsx');

  const dir = path.join(RCFA_DIR, `line${l}`);
  fs.mkdirSync(dir, { recursive: true });

  const ddmmyyyy = fmtDDMMYYYY(iso);
  const reasonPart = sanitizeFilenamePart(reason, 'NoReason');
  const baseName = `RCFA_line${l}_${ddmmyyyy}_${reasonPart}`;

  // ✅ ghi đè nếu đã tồn tại (không tạo file _2, _3...)
  let outName = `${baseName}.xlsx`;
  let outPath = path.join(dir, outName);

  const wb = new ExcelJS.Workbook();

  await wb.xlsx.readFile(tpl);
  const ws = wb.worksheets[0];

  // Fill template (core fields)
  fillRcfaWorksheet(ws, {
    line: l,
    machine: machine ? String(machine).trim() : '',
    ddmmyyyy,
    downtimeMinutes: Number(downtimeMinutes || 0),
    repeatIssue: '', // auto-create chưa xác định repeat issue
    what: reason ? String(reason).trim() : '',
    where: `Line ${l}`,
    when: ddmmyyyy ? `Ngày ${ddmmyyyy}` : '',
    how: solution ? String(solution).trim() : '',
    analysisBy: analysisBy ? String(analysisBy).trim() : '',
  });

  await wb.xlsx.writeFile(outPath);
  return outName;
}

// Append các RCFA kích hoạt trong ngày vào Tracking + tạo file RCFA vào data/REPORT/RCFA/line{line}/
async function appendActivatedRcfaToTracking({ date, items, supervisorName }) {
  const out = {
    ok: true,
    added: 0,
    updatedExisting: 0,
    skippedExisting: 0,
    skippedDeleted: 0,
    filesCreated: 0,
    errors: []
  };

  const isoDate = String(date || '').trim();
  if (!isoDate) return { ...out, ok: false, error: 'Thiếu date' };

  const rows = await readRcfaTrackingRows();
  const keySet = new Set(rows.map(r => makeTrackingKey(r)));
  const deletedKeySet = getRcfaDeletedKeySet();
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const safeItems = Array.isArray(items) ? items : [];

  for (const it of safeItems) {
    const line = String(it?.line || '').trim();
    if (!line) continue;

    const explainRows = Array.isArray(it?.explainRows) ? it.explainRows : [];
    for (const er of explainRows) {
      const explainRowId = String(er?.id || er?.explainRowId || '').trim();
      const machine = String(er?.machine || '').trim();
      const reason = String(er?.reason || '').trim();
      const legacySolution = String(er?.solution || '').trim();
      const action = String((er?.action ?? '') || '').trim();
      const preventiveSolution = String((er?.preventiveSolution ?? er?.prevention ?? er?.prevent) || '').trim();

      const solution = legacySolution || (action && preventiveSolution
        ? `Hành động: ${action}\nGiải pháp phòng ngừa: ${preventiveSolution}`
        : (action || preventiveSolution || ''));

      const stop = toNumOrZero(er?.stopMinutes);
      const freq = toNumOrZero(er?.frequency);

      if (!machine && !reason && !solution) continue;
      if (!isRcfaActivated(stop, freq)) continue;

      const nextKey = makeTrackingKey({ date: isoDate, line, machine, reason });

      // 1) Ưu tiên match theo explainRowId / trackingId / file / legacy heuristic
      const existingIdx = findRcfaTrackingRowIndex(rows, {
        date: isoDate,
        line,
        explainRowId,
        machine,
        stopMinutes: stop,
        frequency: freq,
        reason,
      });

      if (existingIdx >= 0) {
        const oldRow = rows[existingIdx];
        const oldKey = makeTrackingKey(oldRow);

        if (oldKey !== nextKey && deletedKeySet.has(nextKey)) {
          out.skippedDeleted += 1;
          continue;
        }

        rows[existingIdx] = {
          ...oldRow,
          date: isoDate,
          line,
          machine,
          explainRowId: explainRowId || String(oldRow?.explainRowId || '').trim(),
          reason,
          stopMinutes: stop,
          frequency: freq,
          solution,
          updatedAt: now,
        };

        keySet.delete(oldKey);
        keySet.add(nextKey);
        out.updatedExisting += 1;
        continue;
      }

      // 2) Exact key cũ => bỏ qua
      if (keySet.has(nextKey)) {
        out.skippedExisting += 1;
        continue;
      }

      // 3) Tombstone
      if (deletedKeySet.has(nextKey)) {
        out.skippedDeleted += 1;
        continue;
      }

      // 4) Chưa có -> tạo mới file RCFA + tracking row
      let rcfaName = '';
      try {
        rcfaName = await createRcfaFileOnServer({
          line,
          date: isoDate,
          machine,
          downtimeMinutes: stop,
          frequencyTotal: freq,
          reason,
          solution,
          analysisBy: String(supervisorName || '').trim(),
        });
        if (rcfaName) out.filesCreated += 1;
      } catch (e) {
        out.errors.push(`Tạo file RCFA lỗi (line ${line} - ${machine}): ${e.message}`);
      }

      rows.push({
        date: isoDate,
        line,
        machine,
        reason,
        explainRowId,
        stopMinutes: stop,
        frequency: freq,
        solution,
        rcfaName: String(rcfaName || '').trim(),
        status: 'Pending',
        createdAt: now,
        approvedBy: '',
        result: '',
        finishTime: '',
        Confirmdate: '',
        notApprovedReason: '',
      });

      keySet.add(nextKey);
      out.added += 1;
    }
  }

  if (out.added > 0 || out.updatedExisting > 0) {
    try {
      await writeRcfaTrackingRows(rows);
    } catch (e) {
      out.ok = false;
      out.errors.push(`Ghi RCFA_Tracking.xlsx thất bại: ${e.message}`);
    }
  }

  return out;
}

// ====================== REPORT: line row ======================

async function upsertLineRow({ line, date, supervisorId, supervisorName, le, epl, explainRows, dailyJobs, keyJobs }) {
  return upsertLineReportRow({
    line,
    date,
    supervisorId,
    supervisorName,
    le,
    epl,
    explainRows: cleanExplainRows(explainRows),
    dailyJobs,
    keyJobs,
  });
}

async function readLineRow(line, date) {
  return readLineReportRow(line, date);
}

async function findPrevRowForLine(line, dateISO, maxLookbackDays = MAX_LOOKBACK_DAYS) {
  return findPrevLineReportRow(line, dateISO, maxLookbackDays);
}

function mergeJobs(rows, key) {
  const out = new Map(); // title -> {id,title,done}

  rows.forEach(r => {
    const arr = safeJsonParse(r?.[key], []);

    (Array.isArray(arr) ? arr : []).forEach(j => {
      const title = String(j?.title || '').trim();
      if (!title) return;

      const done = !!j?.done;

      const cur = out.get(title);

      if (!cur) out.set(title, { id: String(j?.id || uuidv4()), title, done });
      else cur.done = cur.done || done;
    });
  });

  return Array.from(out.values());
}

function mergeJobsCarryOver(todayRows, prevRows, key) {
  const today = mergeJobs(todayRows, key);
  const prevAll = mergeJobs(prevRows, key);

  const map = new Map(); // title -> job

  today.forEach(j => map.set(String(j.title || '').trim(), j));

  prevAll.filter(j => !j.done).forEach(j => {
    const title = String(j.title || '').trim();
    if (!title) return;

    if (!map.has(title)) {
      map.set(title, { id: String(j.id || uuidv4()), title, done: false });
    }
  });

  return Array.from(map.values());
}

function lineToNum(x) {
  const n = parseInt(String(x ?? '').trim(), 10);
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
}

function numOrNullFlexible(x) {
  const s = String(x ?? '').trim();
  if (!s) return null;

  const v = Number(s.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

async function calcLeFailStreak(line, date) {
  let d = dayjs(date);
  let streak = 0;

  for (let i = 0; i < LE_FAIL_STREAK_CAP; i++) {
    const ds = d.format('YYYY-MM-DD');
    const row = await readLineRow(line, ds);

    if (!row) break;

    const le = numOrNullFlexible(row.le);
    if (le == null) break;

    if (le < LE_OK_THRESHOLD) {
      streak += 1;
      d = d.subtract(1, 'day');
      continue;
    }

    break;
  }

  return streak;
}

// ====================== SUPERVISOR ======================

exports.getMyDailyReport = async (req, res) => {
  const user = req.session.user;
  const date = String(req.query.date || '').trim();

  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'supervisor') return res.status(403).json({ error: 'Chỉ giám sát được xem mục này' });
  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

  const lines = getMyLinesFromSessionOrUsers(user).map(String);
  if (!lines.length) return res.json({ report: null });

  const lineRows = [];
  const prevLineRows = [];

  const items = await Promise.all(lines.map(async (line) => {
    const row = await readLineRow(line, date);
    if (row) lineRows.push(row);

    const prow = await findPrevRowForLine(line, date);
    if (prow) prevLineRows.push(prow);

    return {
      line: String(line),
      le: row ? (row.le ?? '') : '',
      epl: row ? (row.epl ?? '') : '',
      leFailStreak: await calcLeFailStreak(line, date),
      explainRows: row ? parseExplainToRows(row.explain) : [],
    };
  }));

  const dailyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'dailyJobsJson');
  const keyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'keyJobsJson');

  return res.json({
    report: {
      id: `${user.id}-${date}`,
      date,
      supervisorId: String(user.id),
      supervisorName: String(user.fullName || user.username || ''),
      items,
      dailyJobs,
      keyJobs,
      createdAt: '',
      updatedAt: '',
    },
  });
};

// ✅ SAVE + AUTO RCFA TRACKING (AUTO RCFA FILE hiện đang TẮT trong appendActivatedRcfaToTracking)
exports.saveMyDailyReport = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'supervisor') return res.status(403).json({ error: 'Chỉ giám sát được nhập báo cáo' });

  const date = String(req.body?.date || '').trim();
  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

  const allowedLines = getMyLinesFromSessionOrUsers(user).map(String);
  const incomingItems = Array.isArray(req.body?.items) ? req.body.items : [];

  const hasDailyJobs = Array.isArray(req.body?.dailyJobs);
  const hasKeyJobs = Array.isArray(req.body?.keyJobs);

  const dailyJobs = hasDailyJobs ? req.body.dailyJobs : undefined;
  const keyJobs = hasKeyJobs ? req.body.keyJobs : undefined;

  // 1) Lưu report như cũ
  const savedItems = [];
  for (const it of incomingItems) {
    const line = String(it?.line || '').trim();
    if (!line || !allowedLines.includes(line)) continue;

    await upsertLineRow({
      line,
      date,
      supervisorId: String(user.id),
      supervisorName: String(user.fullName || user.username || ''),
      le: String(it?.le ?? '').trim(),
      epl: String(it?.epl ?? '').trim(),
      explainRows: it?.explainRows,
      dailyJobs,
      keyJobs,
    });

    savedItems.push({
      line,
      explainRows: cleanExplainRows(it?.explainRows),
    });
  }

  // 2) ✅ Scan RCFA kích hoạt + ghi tracking + tạo file RCFA vào data/REPORT/RCFA
  let rcfa = { ok: true, added: 0, skippedExisting: 0, filesCreated: 0, errors: [] };
  try {
    rcfa = await appendActivatedRcfaToTracking({
      date,
      items: savedItems,
      supervisorName: String(user.fullName || user.username || ''),
    });
  } catch (e) {
    rcfa = { ok: false, error: e?.message || String(e) };
  }

  return res.json({ ok: true, rcfa });
};

// ====================== ADMIN: supervisors list ======================

exports.getReportSupervisors = (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Không đủ quyền' });

  const users = readSheet(USERS_XLSX, 'users')
    .filter(u => String(u.role) === 'supervisor')
    .map(u => {
      const arr = normalizeLines(u.lines);
      return {
        id: u.id,
        fullName: u.fullName || u.name || u.username || '',
        lines: arr.join(','),
        linesArr: arr
      };
    });

  res.json({ supervisors: users });
};

// ====================== ADMIN: GET one supervisor ======================

exports.getDailyReportAdmin = async (req, res) => {
  const user = req.session.user;
  const date = String(req.query.date || '').trim();
  const supervisorId = String(req.query.supervisorId || '').trim();

  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Không đủ quyền' });

  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });
  if (!supervisorId) return res.status(400).json({ error: 'Thiếu supervisorId' });

  const sup = readSheet(USERS_XLSX, 'users')
    .find(u => String(u.id) === supervisorId && String(u.role) === 'supervisor');

  if (!sup) return res.status(400).json({ error: 'Không tìm thấy giám sát' });

  const lines = normalizeLines(sup.lines).map(String);

  const lineRows = [];
  const prevLineRows = [];

  const items = await Promise.all(lines.map(async (line) => {
    const row = await readLineRow(line, date);
    if (row) lineRows.push(row);

    const prow = await findPrevRowForLine(line, date);
    if (prow) prevLineRows.push(prow);

    return {
      line: String(line),
      le: row ? (row.le ?? '') : '',
      epl: row ? (row.epl ?? '') : '',
      leFailStreak: await calcLeFailStreak(line, date),
      explainRows: row ? parseExplainToRows(row.explain) : [],
    };
  }));

  const dailyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'dailyJobsJson');
  const keyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'keyJobsJson');

  return res.json({
    report: {
      id: `${supervisorId}-${date}`,
      date,
      supervisorId,
      supervisorName: String(sup.fullName || sup.name || sup.username || ''),
      items,
      dailyJobs,
      keyJobs,
      createdAt: '',
      updatedAt: '',
    },
  });
};

// ====================== ADMIN: GET ALL lines ======================

exports.getDailyReportAdminAll = async (req, res) => {
  const user = req.session.user;
  const date = String(req.query.date || '').trim();

  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Không đủ quyền' });
  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

  const sups = readSheet(USERS_XLSX, 'users')
    .filter(u => String(u.role) === 'supervisor')
    .map(u => ({
      id: String(u.id),
      fullName: String(u.fullName || u.name || u.username || ''),
      lines: normalizeLines(u.lines).map(String),
    }));

  const allLines = Array.from(new Set(sups.flatMap(s => s.lines)))
    .sort((a, b) => lineToNum(a) - lineToNum(b));

  const lineRows = [];
  const prevLineRows = [];

  const items = await Promise.all(allLines.map(async (line) => {
    const row = await readLineRow(line, date);
    if (row) lineRows.push(row);

    const prow = await findPrevRowForLine(line, date);
    if (prow) prevLineRows.push(prow);

    return {
      line: String(line),
      le: row ? (row.le ?? '') : '',
      epl: row ? (row.epl ?? '') : '',
      leFailStreak: await calcLeFailStreak(line, date),
      explainRows: row ? parseExplainToRows(row.explain) : [],
    };
  }));

  const dailyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'dailyJobsJson');
  const keyJobs = mergeJobsCarryOver(lineRows, prevLineRows, 'keyJobsJson');

  return res.json({
    report: {
      id: `ALL-${date}`,
      date,
      supervisorId: '__all__',
      supervisorName: 'Tất cả line',
      items,
      dailyJobs,
      keyJobs,
      createdAt: '',
      updatedAt: '',
    },
  });
};

// ====================== ADMIN: SAVE explain for one supervisor ======================

exports.saveDailyReportAdminExplain = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Không đủ quyền' });

  const date = String(req.body?.date || '').trim();
  const supervisorId = String(req.body?.supervisorId || '').trim();

  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });
  if (!supervisorId) return res.status(400).json({ error: 'Thiếu supervisorId' });
  if (supervisorId === '__all__') return res.status(400).json({ error: 'Không thể lưu khi chọn Tất cả line' });

  const sup = readSheet(USERS_XLSX, 'users')
    .find(u => String(u.id) === supervisorId && String(u.role) === 'supervisor');

  if (!sup) return res.status(400).json({ error: 'Không tìm thấy giám sát' });

  const allowedLines = normalizeLines(sup.lines).map(String);
  const incoming = Array.isArray(req.body?.items) ? req.body.items : [];

  const map = new Map(); // line -> explainRows

  incoming.forEach(it => {
    const line = String(it?.line || '').trim();
    if (!line || !allowedLines.includes(line)) return;

    map.set(line, cleanExplainRows(it?.explainRows));
  });

  for (const line of allowedLines) {
    const row = await readLineRow(line, date);

    await upsertLineRow({
      line,
      date,
      supervisorId,
      supervisorName: String(sup.fullName || sup.name || sup.username || ''),
      le: row ? row.le : '',
      epl: row ? row.epl : '',
      explainRows: map.has(line) ? map.get(line) : (row ? parseExplainToRows(row.explain) : []),
      dailyJobs: row ? safeJsonParse(row.dailyJobsJson, []) : [],
      keyJobs: row ? safeJsonParse(row.keyJobsJson, []) : [],
    });
  }

  return res.json({ ok: true });
};

// ====================== ADMIN: SAVE explain ALL lines ======================
exports.saveDailyReportAdminExplainAll = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Không đủ quyền' });

  const date = String(req.body?.date || '').trim();
  if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

  const incoming = Array.isArray(req.body?.items) ? req.body.items : [];
  const globalMap = new Map(); // line -> explainRows (clean)

  incoming.forEach(it => {
    const line = String(it?.line || '').trim();
    if (!line) return;
    globalMap.set(line, cleanExplainExplainRowsSafe(it?.explainRows));
  });

  if (!globalMap.size) return res.status(400).json({ error: 'Không có dữ liệu giải trình để lưu' });

  const sups = readSheet(USERS_XLSX, 'users')
    .filter(u => String(u.role) === 'supervisor')
    .map(u => ({
      id: String(u.id),
      fullName: String(u.fullName || u.name || u.username || ''),
      lines: normalizeLines(u.lines).map(String)
    }));

  const findSupByLine = (line) => sups.find(s => s.lines.includes(String(line)));

  // 1) Lưu report-l*.xlsx như cũ
  for (const [line, rows] of globalMap.entries()) {
    const sup = findSupByLine(line);
    const row = await readLineRow(line, date);

    await upsertLineRow({
      line,
      date,
      supervisorId: sup ? sup.id : (row ? row.supervisorId : ''),
      supervisorName: sup ? sup.fullName : (row ? row.supervisorName : ''),
      le: row ? row.le : '',
      epl: row ? row.epl : '',
      explainRows: rows,
      dailyJobs: row ? safeJsonParse(row.dailyJobsJson, []) : [],
      keyJobs: row ? safeJsonParse(row.keyJobsJson, []) : [],
    });
  }

  // Auto RCFA: scan theo incoming (ALL lines) => ghi tracking + tạo file RCFA
  let rcfa = { ok: true, added: 0, skippedExisting: 0, filesCreated: 0, errors: [] };
  try {
    const itemsForScan = Array.from(globalMap.entries()).map(([line, explainRows]) => ({
      line: String(line),
      explainRows: Array.isArray(explainRows) ? explainRows : []
    }));

    rcfa = await appendActivatedRcfaToTracking({
      date,
      items: itemsForScan,
      supervisorName: String(user.fullName || user.username || ''),
    });
  } catch (e) {
    console.error('Auto RCFA (admin saveDailyReportAdminExplainAll) error:', e);
    rcfa = { ok: false, error: e?.message || String(e) };
  }

  return res.json({ ok: true, rcfa });
};

function cleanExplainExplainRowsSafe(rows) {
  return cleanExplainRows(rows);
}

// ====================== RCFA create (download) ======================

// Helper: encode RFC5987 for filename* (UTF-8)
function encodeRFC5987ValueChars(str) {
  return encodeURIComponent(str)
    .replace(/['()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/\*/g, '%2A');
}

// Helper: tạo fallback ASCII (không dấu) cho filename=""
function toAsciiFallback(filename) {
  return String(filename || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')         // bỏ dấu
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9._-]+/g, '_')       // ký tự lạ -> _
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

exports.createRcfa = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const line = String(req.body?.line || '').trim();
    const date = String(req.body?.date || '').trim();
    const machine = String(req.body?.machine || '').trim();
    const downtimeMinutes = Number(req.body?.downtimeMinutes || 0);

    const typeProduct = String(req.body?.typeProduct || '').trim();
    const repeatIssue = String((req.body?.repeatIssue ?? req.body?.repeat) || '').trim(); // Yes/No
    const analysisBy = String(req.body?.analysisBy || '').trim();

    const what = String(req.body?.what || '').trim();
    const where = String(req.body?.where || '').trim();
    const when = String(req.body?.when || '').trim();
    const who = String(req.body?.who || '').trim();
    const how = String(req.body?.how || '').trim();

    const causeMan = String((req.body?.causeMan ?? req.body?.man) || '').trim();
    const causeMaterial = String((req.body?.causeMaterial ?? req.body?.material) || '').trim();
    const causeMethod = String((req.body?.causeMethod ?? req.body?.method) || '').trim();
    const causeMachine = String((req.body?.causeMachine ?? req.body?.machineCause) || '').trim();
    const causeEnv = String((req.body?.causeEnv ?? req.body?.env) || '').trim();
    const causeInfo = String((req.body?.causeInfo ?? req.body?.info) || '').trim();

    const why1 = String(req.body?.why1 || '').trim();
    const why2 = String(req.body?.why2 || '').trim();
    const why3 = String(req.body?.why3 || '').trim();
    const why4 = String(req.body?.why4 || '').trim();
    const why5 = String(req.body?.why5 || '').trim();

    const actions = Array.isArray(req.body?.actions)
      ? req.body.actions.map(a => ({
        reason: String(a?.reason || '').trim(),
        action: String(a?.action || '').trim(),
        time: String(a?.time || '').trim(),
        // backward-compat: FE đang gửi done/check
        doneBy: String((a?.doneBy ?? a?.done) || '').trim(),
        checking: String((a?.checking ?? a?.check) || '').trim(),
      }))
      : [];

    const approvedBy = String(req.body?.approvedBy || '').trim();
    const finishTime = String(req.body?.finishTime || '').trim();
    const result = String(req.body?.result || '').trim(); // Đạt / Không đạt
    const explainRowId = String(req.body?.explainRowId || '').trim();

    if (!line) return res.status(400).json({ error: 'Thiếu line' });
    if (!date) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

    const tpl = findRcfaTemplate();
    if (!tpl) return res.status(400).json({ error: 'Không tìm thấy template A10-Rootcause analisys.xlsx' });

    const dir = path.join(REPORT_DIR, 'RCFA', `line${line}`);
    fs.mkdirSync(dir, { recursive: true });

    const ddmmyyyy = fmtDDMMYYYY(date);

    // Giữ nguyên logic đặt tên file trên server (có dấu), nhưng tránh lỗi Windows: bỏ dấu chấm/space ở cuối.
    let reasonPart = sanitizeFilenamePart(what, 'NoReason');
    reasonPart = reasonPart.replace(/[. ]+$/g, ''); // tránh tên kết thúc bằng "." hoặc space

    const baseName = `RCFA_line${line}_${ddmmyyyy}_${reasonPart}`;

    // ✅ ghi đè nếu đã tồn tại
    const outName = `${baseName}.xlsx`;
    const outPath = path.join(dir, outName);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tpl);

    const ws = wb.worksheets[0];

    // Fill template
    fillRcfaWorksheet(ws, {
      line,
      machine,
      ddmmyyyy,
      downtimeMinutes,
      typeProduct,
      repeatIssue,
      what,
      where,
      when,
      who,
      how,
      causeMan,
      causeMaterial,
      causeMethod,
      causeMachine,
      causeEnv,
      causeInfo,
      why1,
      why2,
      why3,
      why4,
      why5,
      analysisBy,
      actions,
      approvedBy,
      finishTime,
      result,
    });
    // Picture (optional): data URL base64 from frontend
    const pictureDataUrl = req.body?.pictureDataUrl;
    if (pictureDataUrl) upsertRcfaPicture(wb, ws, String(pictureDataUrl));

    // Hide empty extra rows + auto-fit row heights (Section 2 & 4) + clean action rows
    tuneRcfaWorksheetLayout(ws);

    await wb.xlsx.writeFile(outPath);

    // Upsert tracking (giữ nguyên)
    try {
      await ensureRcfaTrackingFile();
      const rows = await readRcfaTrackingRows();
      const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

      const idx = findRcfaTrackingRowIndex(rows, {
        date,
        line,
        rcfaName: outName,
        explainRowId,
        machine,
        stopMinutes: downtimeMinutes,
        frequency: req.body?.frequencyTotal,
        reason: what,
      });

      if (idx >= 0) {
        rows[idx] = {
          ...rows[idx],
          date,
          line,
          machine,
          reason: what,
          explainRowId: explainRowId || String(rows[idx]?.explainRowId || '').trim(),
          stopMinutes: Number.isFinite(Number(downtimeMinutes)) ? Number(downtimeMinutes) : (rows[idx].stopMinutes || ''),
          frequency: Number.isFinite(Number(req.body?.frequencyTotal)) ? Number(req.body.frequencyTotal) : (rows[idx].frequency || ''),
          solution: how || rows[idx].solution || '',
          rcfaName: outName,
          status: 'Pending',
          notApprovedReason: '',
          updatedAt: now,
        };
      } else {
        rows.push({
          date,
          line,
          machine,
          reason: what,
          explainRowId,
          stopMinutes: Number.isFinite(Number(downtimeMinutes)) ? Number(downtimeMinutes) : '',
          frequency: Number.isFinite(Number(req.body?.frequencyTotal)) ? Number(req.body.frequencyTotal) : '',
          solution: how || '',
          rcfaName: outName,
          status: 'Pending',
          createdAt: now,
          approvedBy: '',
          result: '',
          finishTime: '',
          Confirmdate: '',
          notApprovedReason: '',
        });
      }

      await writeRcfaTrackingRows(rows);
    } catch (e) {
      console.error('Upsert RCFA tracking (createRcfa) error:', e);
    }

    // ✅ FIX: set Content-Disposition chuẩn UTF-8 để tên tải về không bị "Tr__t_li_h_p..."
    const asciiFallback = toAsciiFallback(outName);
    const encodedUtf8 = encodeRFC5987ValueChars(outName);

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
    );

    // optional: content type cho xlsx
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    // Gửi file (tránh res.download vì một số client/header xử lý Unicode không ổn)
    return res.sendFile(outPath);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: `Tạo RCFA lỗi: ${err.message || err}` });
  }
};

// POST /api/report/rcfa-edit
exports.editRcfa = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const body = req.body || {};
    const normStr = (v) => String(v ?? '').trim();

    const toNum = (v) => {
      if (v === null || v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const id = body.id;
    const l = normStr(body.line);
    const fname = normStr(body.rcfaName);
    const date = normStr(body.date);
    const explainRowId = normStr(body.explainRowId);
    const originalMachine = normStr(body.originalMachine);
    const originalReason = normStr(body.originalReason);
    const originalStopMinutes = toNum(body.originalDowntimeMinutes);
    const originalFrequency = toNum(body.originalFrequencyTotal);

    if (!l || !fname) return res.status(400).json({ error: 'Thiếu line/rcfaName' });

    // Supervisor chỉ được sửa line của mình
    if (user.role === 'supervisor') {
      const allowedLines = (getMyLinesFromSessionOrUsers(user) || []).map(String);
      if (!allowedLines.includes(String(l))) {
        return res.status(403).json({ error: 'Bạn không có quyền sửa RCFA của line này' });
      }
    }

    const filePath = resolveRcfaFilePath(l, fname);
    if (!filePath) return res.status(400).json({ error: 'Đường dẫn file không hợp lệ' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Không tìm thấy file RCFA' });

    // --------- Normalize actions (support JSON string + done/check backward-compat) ----------
    let actions = body.actions;
    if (typeof actions === 'string') {
      try { actions = JSON.parse(actions); } catch (e) { actions = []; }
    }
    const actionsFixed = Array.isArray(actions)
      ? actions.map((a) => ({
        reason: normStr(a?.reason),
        action: normStr(a?.action),
        time: normStr(a?.time),
        doneBy: normStr(a?.doneBy ?? a?.done),
        checking: normStr(a?.checking ?? a?.check),
      }))
      : [];

    // --------- Normalize "Possible cause" keys (FIX MẤT DỮ LIỆU PHẦN 3) ----------
    // FE đang gửi man/material/method/machineCause/env/info
    // fillRcfaWorksheet cần causeMan/causeMaterial/causeMethod/causeMachine/causeEnv/causeInfo
    const causeMan = normStr(body.causeMan ?? body.man);
    const causeMaterial = normStr(body.causeMaterial ?? body.material);
    const causeMethod = normStr(body.causeMethod ?? body.method);
    const causeMachine = normStr(body.causeMachine ?? body.machineCause);
    const causeEnv = normStr(body.causeEnv ?? body.env);
    const causeInfo = normStr(body.causeInfo ?? body.info);

    // repeat -> repeatIssue (đúng key fillRcfaWorksheet)
    const repeatIssue = normStr(body.repeatIssue ?? body.repeat);

    // --------- Read + overwrite Excel ----------
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
    const ws = wb.worksheets[0];
    if (!ws) return res.status(500).json({ error: 'File RCFA lỗi (không có worksheet)' });

    const ddmmyyyy = fmtDDMMYYYY(date);

    fillRcfaWorksheet(ws, {
      line: l,
      ddmmyyyy,

      // số liệu
      downtimeMinutes: toNum(body.downtimeMinutes),
      frequencyTotal: toNum(body.frequencyTotal),

      // nội dung RCFA
      machine: normStr(body.machine),
      what: normStr(body.what),
      where: normStr(body.where),
      when: normStr(body.when),
      who: normStr(body.who),
      typeProduct: normStr(body.typeProduct),
      repeatIssue,
      analysisBy: normStr(body.analysisBy),
      how: normStr(body.how),

      // causes (phần 3)
      causeMan,
      causeMaterial,
      causeMethod,
      causeMachine,
      causeEnv,
      causeInfo,

      // 5-Why
      why1: normStr(body.why1),
      why2: normStr(body.why2),
      why3: normStr(body.why3),
      why4: normStr(body.why4),
      why5: normStr(body.why5),

      // prevention actions (phần 6)
      actions: actionsFixed,

      approvedBy: normStr(body.approvedBy),
      finishTime: normStr(body.finishTime),
      result: normStr(body.result),
    });
    // Picture: only replace/clear when field is provided by frontend
    upsertRcfaPicture(wb, ws, body.pictureDataUrl);

    // Hide empty extra rows + auto-fit row heights (Section 2 & 4) + clean action rows
    tuneRcfaWorksheetLayout(ws);

    await wb.xlsx.writeFile(filePath);

    // --------- Update tracking: luôn upsert đúng record đang sửa + dọn bản trùng ----------
    const rows = await readRcfaTrackingRows();
    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

    let idx = findRcfaTrackingRowIndex(rows, {
      id: normStr(body.trackingId),
      date,
      line: l,
      rcfaName: fname,
      explainRowId,
      machine: body.machine,
      stopMinutes: body.downtimeMinutes,
      frequency: body.frequencyTotal,
      reason: body.what,
    });

    if (idx < 0) {
      idx = findRcfaTrackingRowIndex(rows, {
        date,
        line: l,
        rcfaName: fname,
        explainRowId,
        machine: originalMachine || body.machine,
        stopMinutes: originalStopMinutes ?? body.downtimeMinutes,
        frequency: originalFrequency ?? body.frequencyTotal,
        reason: originalReason || body.what,
      });
    }

    const baseTrackingRow = (idx >= 0 && rows[idx]) ? rows[idx] : {
      date,
      line: l,
      rcfaName: fname,
      createdAt: now,
      approvedBy: '',
      result: '',
      finishTime: '',
      Confirmdate: '',
    };

    if (idx < 0) {
      rows.push(baseTrackingRow);
      idx = rows.length - 1;
    }

    rows[idx] = {
      ...baseTrackingRow,
      date,
      line: l,
      rcfaName: fname,
      explainRowId: explainRowId || normStr(baseTrackingRow.explainRowId),
      machine: normStr(body.machine) || normStr(baseTrackingRow.machine),
      reason: normStr(body.what) || normStr(baseTrackingRow.reason),
      solution: normStr(body.how) || normStr(baseTrackingRow.solution),
      stopMinutes: toNum(body.downtimeMinutes) ?? baseTrackingRow.stopMinutes,
      frequency: toNum(body.frequencyTotal) ?? baseTrackingRow.frequency,
      status: 'Pending',
      notApprovedReason: '',
      updatedAt: now,
    };

    const deduped = dedupeRcfaTrackingRowsAroundIndex(rows, idx);
    await writeRcfaTrackingRows(deduped.rows);

    const explainSync = await syncEditedRcfaBackToExplainRow({
      line: l,
      date,
      explainRowId,
      originalMachine,
      originalReason,
      originalStopMinutes,
      originalFrequency,
      machine: body.machine,
      reason: body.what,
      downtimeMinutes: body.downtimeMinutes,
      frequencyTotal: body.frequencyTotal,
      how: body.how,
    });

    return res.json({
      ok: true,
      trackingUpdated: true,
      explainSynced: !!explainSync?.ok,
      explainSyncReason: explainSync?.ok ? '' : String(explainSync?.reason || ''),
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

// ====================== RCFA TRACKING API ======================

// GET /api/report/rcfa-tracking?from=YYYY-MM-DD&to=YYYY-MM-DD
exports.getRcfaTracking = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const includeMissing = String(req.query.includeMissing || '').trim() === '1';

    const rows = await readRcfaTrackingRows();

    const inRange = (d) => {
      if (!from && !to) return true;
      const x = dayjs(String(d || '').trim());
      if (!x.isValid()) return false;
      if (from && x.isBefore(dayjs(from), 'day')) return false;
      if (to && x.isAfter(dayjs(to), 'day')) return false;
      return true;
    };

    // ✅ Supervisor chỉ xem line của mình
    const allowedLines =
      (user.role === 'supervisor')
        ? getMyLinesFromSessionOrUsers(user).map(String)
        : null;

    // ✅ Map line -> supervisor (để vẽ chart so sánh theo giám sát)
    const lineToSup = new Map();
    try {
      const users = readSheet(USERS_XLSX, 'users') || [];
      users
        .filter(u => String(u?.role || '') === 'supervisor')
        .forEach((u) => {
          const supId = String(u?.id || '').trim();
          const supName = String(u?.fullName || u?.name || u?.username || '').trim();
          const linesArr = normalizeLines(u?.lines).map(String);

          for (const ln of linesArr) {
            const key = String(ln || '').trim();
            if (!key) continue;
            // nếu 1 line có nhiều supervisor, lấy supervisor đầu tiên
            if (!lineToSup.has(key)) lineToSup.set(key, { id: supId, name: supName });
          }
        });
    } catch {
      // ignore: nếu đọc users.xlsx lỗi thì vẫn trả tracking bình thường (không có supervisor info)
    }

    const out = rows
      .filter(r => inRange(r?.date))
      .filter(r => {
        if (!allowedLines) return true;
        const line = String(r?.line || '').trim();
        return allowedLines.includes(line);
      })
      .map(r => {
        const line = String(r?.line || '').trim();
        const name = String(r?.rcfaName || '').trim();

        const p = name ? resolveRcfaFilePath(line, name) : null;
        const hasFile = !!(p && fs.existsSync(p));

        let fileUpdatedAt = '';
        if (hasFile && p) {
          try {
            const st = fs.statSync(p);
            fileUpdatedAt = dayjs(st.mtime).format('YYYY-MM-DD HH:mm:ss');
          } catch { /* ignore */ }
        }
        const sup = lineToSup.get(line) || null;

        return {
          ...r,
          id: trackingRowId(r),
          hasFile,
          fileUpdatedAt,
          supervisorId: String(sup?.id || '').trim(),
          supervisorName: String(sup?.name || '').trim(),
        };
      })
      // ✅ mặc định: chỉ hiển thị RCFA đã có file trong data/REPORT/RCFA
      .filter(r => (includeMissing ? true : r.hasFile));

    return res.json({ ok: true, rows: out });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
};

// ===== RCFA Draft API =====
// GET /api/report/rcfa-draft?key=...
exports.getRcfaDraft = async (req, res) => {
  try {
    const key = String(req.query?.key || '').trim();
    if (!key) return res.status(400).json({ ok: false, error: 'Missing key' });

    ensureRcfaDraftDir();
    const fp = draftFilePathForUser(req);
    let map = readDraftMap(fp);
    map = cleanupDraftMap(map);
    writeDraftMap(fp, map);

    return res.json({ ok: true, draft: map[key] || null });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message || 'Server error' });
  }
};

// POST /api/report/rcfa-draft  { key, ctx, values }
exports.saveRcfaDraft = async (req, res) => {
  try {
    const key = String(req.body?.key || '').trim();
    const ctx = req.body?.ctx || null;
    const values = req.body?.values || null;

    if (!key) return res.status(400).json({ ok: false, error: 'Missing key' });
    if (!values || typeof values !== 'object') {
      return res.status(400).json({ ok: false, error: 'Missing values' });
    }

    ensureRcfaDraftDir();
    const fp = draftFilePathForUser(req);
    let map = readDraftMap(fp);
    map = cleanupDraftMap(map);

    map[key] = {
      key,
      ctx,
      values,
      updatedAt: new Date().toISOString(),
    };

    writeDraftMap(fp, map);
    return res.json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message || 'Server error' });
  }
};

// DELETE /api/report/rcfa-draft?key=...
exports.deleteRcfaDraft = async (req, res) => {
  try {
    const key = String(req.query?.key || '').trim();
    if (!key) return res.status(400).json({ ok: false, error: 'Missing key' });

    ensureRcfaDraftDir();
    const fp = draftFilePathForUser(req);
    let map = readDraftMap(fp);

    if (map && map[key]) {
      delete map[key];
      writeDraftMap(fp, map);
    }

    return res.json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message || 'Server error' });
  }
};

// POST /api/report/rcfa-tracking/status  body: {id, status}
exports.updateRcfaTrackingStatus = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const id = String(req.body?.id || '').trim();
  const status = String(req.body?.status || '').trim();

  if (!id) return res.status(400).json({ error: 'Thiếu id' });
  if (!status) return res.status(400).json({ error: 'Thiếu status' });

  const allowed = [
    'Pending', 'Tracking', 'NotApproved',
    'pending', 'tracking', 'notapproved',
    'SecondTime', 'secondtime', 'second time', 'second_time',
    'Empty file', 'empty file', 'emptyfile', 'empty_file',
    'No file', 'no file', 'nofile', 'no_file',
  ];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Status không hợp lệ' });

  const rows = await readRcfaTrackingRows();
  let changed = false;
  let changedRow = null;

  const normalized = (s) => {
    const t = String(s || '').trim();
    if (!t) return t;
    if (/^pending$/i.test(t)) return 'Pending';
    if (/^tracking$/i.test(t)) return 'Tracking';
    if (/^notapproved$/i.test(t)) return 'NotApproved';
    if (/^secondtime$/i.test(t) || /^second time$/i.test(t) || /^second_time$/i.test(t)) return 'Second time';
    if (/^no\s*file$/i.test(t) || /^no_file$/i.test(t) || /^nofile$/i.test(t)) return 'No file';
    if (/^empty\s*file$/i.test(t) || /^empty_file$/i.test(t) || /^emptyfile$/i.test(t)) return 'Empty file';
    return t;
  };

  const notApprovedReasonInput = String(req.body?.notApprovedReason || req.body?.rejectReason || '').trim();

  const want = normalized(status);

  if (want === 'NotApproved' && !notApprovedReasonInput) {
    return res.status(400).json({ error: 'Vui lòng nhập lý do không duyệt' });
  }

  rows.forEach(r => {
    if (trackingRowId(r) === id) {
      r.status = want;

      if (r.notApprovedReason == null) r.notApprovedReason = '';
      if (want === 'NotApproved') r.notApprovedReason = notApprovedReasonInput;
      else r.notApprovedReason = '';

      changed = true;
      changedRow = r;
    }
  });

  if (!changed) return res.status(404).json({ error: 'Không tìm thấy dòng cần cập nhật' });

  await writeRcfaTrackingRows(rows);

  // ✅ Gửi thông báo cho giám sát khi admin duyệt / không duyệt RCFA
  // Quy ước theo status của tracking:
  // - Tracking   : đã duyệt (chuyển sang theo dõi)
  // - NotApproved: không duyệt
  // - Second time: yêu cầu làm lại
  try {
    const isAdmin = String(user?.role || '').trim() === 'admin';
    if (isAdmin && changedRow) {
      const nextStatus = String(want || '').trim();
      const shouldNotify = ['Tracking', 'NotApproved', 'Second time'].includes(nextStatus);
      if (shouldNotify) {
        const l = String(changedRow.line || '').trim();
        const sup = l ? findSupervisorByLine(l) : null;
        if (sup?.id) {
          const adminName = String(user.fullName || user.username || 'Admin').trim();
          const ddmmyyyy = fmtDDMMYYYY(changedRow.date);
          const reason = String(changedRow.reason || '').trim();
          const rcfaName = String(changedRow.rcfaName || '').trim();

          const title = (nextStatus === 'Tracking')
            ? 'RCFA đã được duyệt'
            : (nextStatus === 'NotApproved')
              ? 'RCFA không được duyệt'
              : 'RCFA cần làm lại';

          const actionText = (nextStatus === 'Tracking')
            ? 'đã duyệt'
            : (nextStatus === 'NotApproved')
              ? 'không duyệt'
              : 'yêu cầu làm lại';

          const notApprovedReason = String(changedRow.notApprovedReason || '').trim();

          const body = `${adminName} ${actionText} RCFA (Line ${l}, ngày ${ddmmyyyy})`
            + (reason ? `. Lý do RCFA: ${reason}` : '')
            + ((nextStatus === 'NotApproved' && notApprovedReason) ? `. Lý do không duyệt: ${notApprovedReason}` : '');

          const payload = {
            title,
            body,
            icon: '/public/icons/ems-logo.png',
            badge: '/public/icons/ems-logo.png',
            meta: {
              type: 'rcfa-status',
              trackingId: id,
              line: l,
              date: String(changedRow.date || '').trim(),
              status: nextStatus,
              reason,
              notApprovedReason,
              rcfaName,
            }
          };

          // Lưu lịch sử thông báo để supervisor có thể xem lại trong app
          await addNotificationRecord(sup.id, payload);
          // Push web notification (nếu supervisor đã subscribe)
          await sendPushToUser(sup.id, payload);
        }
      }
    }
  } catch (e) {
    console.error('notify supervisor error:', e);
  }
  return res.json({ ok: true });
};

// DELETE /api/report/rcfa-tracking   body: { id }   (hoặc query ?id=...)
// Admin only: xoá RCFA (xoá file nếu có, xoá tracking row, xoá draft/notification liên quan)
exports.deleteRcfaTracking = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const isAdmin = String(user?.role || '').trim() === 'admin';
    if (!isAdmin) return res.status(403).json({ error: 'Không có quyền' });

    const id = String(req.body?.id || req.query?.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const rows = await readRcfaTrackingRows();
    const idx = rows.findIndex(r => trackingRowId(r) === id);
    if (idx < 0) return res.status(404).json({ error: 'Không tìm thấy RCFA cần xoá' });

    const row = rows[idx];
    const trackingKey = makeTrackingKey(row);

    // 1) Xoá file RCFA (nếu có)
    let removedFile = false;
    let filePath = null;

    const rcfaName = String(row?.rcfaName || '').trim();
    if (rcfaName) {
      filePath = resolveRcfaFilePath(row?.line, rcfaName);
      if (filePath && fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
          removedFile = true;
        } catch (e) {
          // file đang mở/lock -> không xoá tracking nửa chừng
          const code = String(e?.code || '').toUpperCase();
          if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
            return res.status(409).json({ error: 'File RCFA đang được mở/đang bị khóa. Hãy đóng file rồi thử xoá lại.' });
          }
          throw e;
        }
      }
    }

    // 2) Xoá tracking row
    rows.splice(idx, 1);
    await writeRcfaTrackingRows(rows);

    // 3) Tombstone để không bị auto-append lại
    markRcfaDeletedKey(trackingKey, {
      deletedBy: String(user?.fullName || user?.name || user?.username || user?.id || '').trim(),
      trackingId: id,
      line: row?.line,
      date: row?.date,
      machine: row?.machine,
      reason: row?.reason,
    });

    // 4) Purge draft (mọi user) theo id/key/rcfaName
    const draftPurge = purgeRcfaDraftKeysEverywhere([id, trackingKey, String(rcfaName || '').trim()]);

    // 5) Purge notifications theo meta.trackingId / meta.trackingKey
    const notifPurge = purgeRcfaNotifications({ trackingId: id, trackingKey });

    return res.json({
      ok: true,
      removedFile,
      filePath: filePath || '',
      removedTracking: true,
      trackingKey,
      draftPurge,
      notifPurge,
    });
  } catch (e) {
    console.error('deleteRcfaTracking error:', e);
    return res.status(500).json({ error: e.message || 'Server error' });
  }
};

// ====================== RCFA REVIEW API ======================
// GET /api/report/rcfa-review?line=15&rcfaName=RCFA_line15_28.12.2025_xxx.xlsx
exports.getRcfaReview = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const line = String(req.query.line || '').trim();
  const rcfaName = String(req.query.rcfaName || '').trim();
  if (!line) return res.status(400).json({ error: 'Thiếu line' });
  if (!rcfaName) return res.status(400).json({ error: 'Thiếu rcfaName' });

  const filePath = resolveRcfaFilePath(line, rcfaName);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Không tìm thấy file RCFA trong data/REPORT/RCFA' });
  }

  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
    const ws = wb.worksheets[0];
    if (!ws) return res.status(500).json({ error: 'File RCFA không hợp lệ (không có sheet)' });

    const get = (addr) => excelCellText(ws.getCell(addr));

    // Thông tin chung
    const lineCell = get('C4'); // "Line 15"
    const lineNum = (lineCell.match(/(\d+)/) || [])[1] || String(line || '').trim();
    const ddmmyyyy = get('C6');
    const downtimeMinutes = get('C7');
    const machine = get('C5');
    const typeProduct = get('C8');
    const repeatIssue = get('C10');
    const analysisBy = get('C78');

    // 5W1H
    const what = get('B15');
    const where = get('B16');
    const when = get('B18');
    const who = get('B20');
    const how = get('B24');

    // 6M (ghép multi-line cho Man)
    const causeMan = [get('B30'), get('B31'), get('B32')].filter(Boolean).join('\n');
    const causeMaterial = get('B36');
    const causeMethod = get('B40');
    const causeMachine = get('B47');
    const causeEnv = get('B58');
    const causeInfo = get('B63');

    // 5 Why (1 dòng chính, nếu có thêm dòng trong template thì nối)
    const why1 = [get('A72'), get('A73'), get('A74'), get('A75')].filter(Boolean).join('\n');
    const why2 = [get('C72'), get('C73'), get('C74'), get('C75')].filter(Boolean).join('\n');
    const why3 = [get('D72'), get('D73'), get('D74'), get('D75')].filter(Boolean).join('\n');
    const why4 = [get('E72'), get('E73'), get('E74'), get('E75')].filter(Boolean).join('\n');
    const why5 = [get('G72'), get('G73'), get('G74'), get('G75')].filter(Boolean).join('\n');

    // Action plan: trong template là 83 -> 89 (7 dòng)
    const actions = [];
    for (let r = 83; r <= 89; r++) {
      const row = {
        reason: get(`A${r}`),
        action: get(`C${r}`),
        time: get(`E${r}`),
        doneBy: get(`F${r}`),
        checking: get(`G${r}`),
      };
      // vẫn push để giữ đúng số dòng trên UI (frontend có thể render fixed rows)
      actions.push(row);
    }

    // Section 6 + 7 (nếu user điền trực tiếp trong Excel)
    const standardization = [get('A91'), get('A92'), get('A93'), get('A94')].filter(Boolean).join('\n');
    const confirmationHeader = get('D91');

    const approvedBy = get('E92');
    const finishTime = get('E93');
    const result = get('E94');

    const note = get('A95');

    return res.json({
      ok: true,
      review: {
        rcfaName: path.basename(rcfaName),
        line: lineNum,
        machine,
        ddmmyyyy,
        downtimeMinutes,
        typeProduct,
        repeatIssue,
        analysisBy,

        what,
        where,
        when,
        who,
        how,

        causeMan,
        causeMaterial,
        causeMethod,
        causeMachine,
        causeEnv,
        causeInfo,

        why1,
        why2,
        why3,
        why4,
        why5,

        actions,

        standardization,
        confirmationHeader,
        approvedBy,
        finishTime,
        result,
        note,
      }
    });
  } catch (e) {
    console.error('getRcfaReview error:', e);
    return res.status(500).json({ error: `Không đọc được nội dung RCFA: ${e.message || e}` });
  }
};

// ====================== RCFA EXPORT XLSX ======================
// POST /api/report/rcfa-export
exports.exportRcfaReportXlsx = async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('RCFA Report');

    ws.columns = [
      { header: 'Ngày', key: 'date', width: 14 },
      { header: 'Line', key: 'line', width: 10 },
      { header: 'Máy', key: 'machine', width: 16 },
      { header: 'Lý do', key: 'reason', width: 40 },
      { header: 'Downtime', key: 'stopMinutes', width: 12 },
      { header: 'Tần suất', key: 'frequency', width: 10 },
      { header: 'Giải pháp', key: 'solution', width: 40 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'TG tạo', key: 'createdAt', width: 20 },
    ];

    rows.forEach(r => {
      ws.addRow({
        date: r.date || '',
        line: r.line || '',
        machine: r.machine || '',
        reason: r.reason || '',
        stopMinutes: r.stopMinutes || '',
        frequency: r.frequency || '',
        solution: r.solution || '',
        status: r.status || '',
        createdAt: r.createdAt || '',
      });
    });

    // ⚠️ QUAN TRỌNG: tạo buffer XLSX
    const buffer = await wb.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="RCFA_Report.xlsx"`
    );

    return res.end(buffer);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

// ====================== NOTIFICATIONS API ======================
// GET /api/report/notifications
exports.getMyNotifications = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const list = await getNotificationsForUser(user.id, { limit: 50 });
    const unreadCount = list.filter(n => !n.read).length;

    return res.json({ ok: true, notifications: list, unreadCount });
  } catch (err) {
    console.error('[getMyNotifications] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Không tải được thông báo' });
  }
};

// POST /api/report/notifications/read  body: { ids?: string[], all?: 1 }
exports.markNotificationsRead = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const markAll = String(req.body?.all || '') === '1' || req.body?.all === true;

    await markNotificationsReadForUser(user.id, { ids, all: markAll });

    return res.json({ ok: true });
  } catch (err) {
    console.error('[markNotificationsRead] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Không cập nhật được thông báo' });
  }
};

// ====================== FOLLOW JOB (EXCEL: Follow_Job.xlsx) ======================
const FOLLOW_JOB_XLSX = path.join(REPORT_DIR, 'Follow_Job.xlsx');
// ====================== FOLLOW JOB WRITE QUEUE + FILE LOCK ======================
const _followJobQueue = new Map(); // in-process queue per file

function _sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function _isBusyErr(e) {
  return e && (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES');
}

// Cross-process lock using .lock file (works even if you run multiple node processes)
async function _acquireLockFile(targetFile, { timeoutMs = 20000, pollMs = 150, staleMs = 60000 } = {}) {
  const lockFile = `${targetFile}.lock`;
  const start = Date.now();

  while (true) {
    try {
      // 'wx' => fail if exists (exclusive create)
      const fh = await fs.promises.open(lockFile, 'wx');
      try {
        await fh.writeFile(`${process.pid}\n${new Date().toISOString()}\n`, 'utf8');
      } finally {
        await fh.close();
      }
      return lockFile;
    } catch (e) {
      // If lock exists, check stale
      try {
        const st = await fs.promises.stat(lockFile);
        const age = Date.now() - st.mtimeMs;
        if (age > staleMs) {
          // stale lock => remove
          await fs.promises.unlink(lockFile).catch(() => { });
          continue;
        }
      } catch {
        // stat failed => retry
      }

      if (Date.now() - start > timeoutMs) {
        const err = new Error(`File is locked: ${lockFile}`);
        err.code = 'ELOCKED';
        throw err;
      }
      await _sleep(pollMs);
    }
  }
}

async function _releaseLockFile(lockFile) {
  if (!lockFile) return;
  await fs.promises.unlink(lockFile).catch(() => { });
}

// Atomic write: write to temp then rename
async function _writeBufferAtomic(targetFile, buffer, { retries = 8 } = {}) {
  const dir = path.dirname(targetFile);
  await fs.promises.mkdir(dir, { recursive: true });

  const tmp = `${targetFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;

  for (let i = 0; i <= retries; i++) {
    try {
      await fs.promises.writeFile(tmp, buffer);
      // rename is atomic in same volume
      await fs.promises.rename(tmp, targetFile);
      return;
    } catch (e) {
      // cleanup temp
      await fs.promises.unlink(tmp).catch(() => { });
      if (!_isBusyErr(e) || i === retries) throw e;
      await _sleep(200 * (i + 1));
    }
  }
}

async function _writeWorkbookAtomic(wb, targetFile) {
  const buf = await wb.xlsx.writeBuffer();
  await _writeBufferAtomic(targetFile, buf);
}

// In-process queue + cross-process lock around a job
function _runFollowJobWriteExclusive(targetFile, jobFn) {
  const prev = _followJobQueue.get(targetFile) || Promise.resolve();

  const next = prev
    .catch(() => { }) // keep chain alive even if previous failed
    .then(async () => {
      const lock = await _acquireLockFile(targetFile);
      try {
        return await jobFn();
      } finally {
        await _releaseLockFile(lock);
      }
    });

  _followJobQueue.set(targetFile, next);
  return next;
}

const FOLLOW_JOB_SHEETS = {
  weekly: 'Morning Report',
  daily: 'Daily Job',
  key: 'Key Job',
};

const FOLLOW_DAILY_COLUMNS = [
  { key: 'area', header: 'Khu Vực' },
  { key: 'lines', header: 'Lines' },
  { key: 'date', header: 'Date/Ngày' },
  { key: 'machine', header: 'Máy/Machine' },
  { key: 'code', header: 'Code' },
  { key: 'description', header: 'Description/Chi tiết vấn đề' },
  { key: 'status', header: 'Status' },
  { key: 'action', header: 'Action' },
  { key: 'assignee', header: 'Người thực hiện' },
  { key: 'endResult', header: 'End Result' },
  { key: 'deadline', header: 'Deadline' },
  { key: 'note', header: 'Note/Chú ý' },
];

const FOLLOW_WEEKLY_COLUMNS = [
  { key: 'area', header: 'Khu vực' },
  { key: 'lines', header: 'Line' },
  { key: 'machine', header: 'Máy' },
  { key: 'fromDate', header: 'Từ ngày' },
  { key: 'toDate', header: 'Tới ngày' },
  { key: 'planType', header: 'Loại kế hoạch' },
  { key: 'description', header: 'Mô tả' },
  { key: 'assignee', header: 'Người thực hiện' },
  { key: 'jobType', header: 'Loại công việc' },
  { key: 'progressUpdate', header: 'Cập nhật tiến độ' },
  { key: 'endResult', header: 'End Result' },
  { key: 'note', header: 'Note' },

  // ===== META để khóa sửa sau 2 giờ =====
  { key: 'id', header: '__id' },
  { key: 'createdAt', header: '__createdAt' },
  { key: 'updatedAt', header: '__updatedAt' },
];

const FOLLOW_KEY_COLUMNS = [
  { key: 'area', header: 'Khu Vực' },
  { key: 'lines', header: 'Lines' },
  { key: 'date', header: 'Date/Ngày' },
  { key: 'machine', header: 'Máy/Machine' },
  { key: 'code', header: 'Code' },
  { key: 'description', header: 'Description/Chi tiết vấn đề' },
  { key: 'status', header: 'Status' },
  { key: 'action', header: 'Action' },
  { key: 'assignee', header: 'Người thực hiện' },
  { key: 'endResult', header: 'End Result' },
  { key: 'deadline', header: 'Deadline' },
  { key: 'note', header: 'Note/Chú ý' },
];

function _followColumnsFor(tab) {
  if (tab === 'weekly') return FOLLOW_WEEKLY_COLUMNS;
  if (tab === 'daily') return FOLLOW_DAILY_COLUMNS;
  if (tab === 'key') return FOLLOW_KEY_COLUMNS;
  return null;
}

const FOLLOW_JOB_LOCK_AFTER_MS = 2 * 60 * 60 * 1000; // 2 giờ
const FOLLOW_TIME_FMT = 'YYYY-MM-DD HH:mm:ss';

function _parseFollowDateTimeMs(v) {
  if (v instanceof Date) {
    const ms = v.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }

  const s = String(v || '').trim();
  if (!s) return NaN;

  // format chuẩn backend
  const d1 = dayjs(s, ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DDTHH:mm:ss', 'YYYY-MM-DDTHH:mm:ssZ'], true);
  if (d1.isValid()) return d1.valueOf();

  // fallback cho dữ liệu bẩn cũ từ browser kiểu:
  // Wed Mar 11 2026 12:31:34 GMT+0700 (GMT+07:00)
  const t = Date.parse(s);
  return Number.isNaN(t) ? NaN : t;
}

function _formatFollowDateTime(v, fallback = '') {
  const ms = _parseFollowDateTimeMs(v);
  if (!Number.isFinite(ms)) return String(fallback || '').trim();
  return dayjs(ms).format(FOLLOW_TIME_FMT);
}

function _normalizeCreatedAtForLock(oldRow, nowText) {
  const nowMs = _parseFollowDateTimeMs(nowText) || Date.now();

  const oldCreatedMs = _parseFollowDateTimeMs(oldRow?.createdAt);
  const oldUpdatedMs = _parseFollowDateTimeMs(oldRow?.updatedAt);

  let chosenMs = NaN;

  if (Number.isFinite(oldCreatedMs)) chosenMs = oldCreatedMs;
  else if (Number.isFinite(oldUpdatedMs)) chosenMs = oldUpdatedMs;
  else chosenMs = nowMs;

  // nếu createdAt bị ở tương lai quá 1 phút thì coi là bẩn
  if (chosenMs > nowMs + 60 * 1000) {
    chosenMs = Number.isFinite(oldUpdatedMs) && oldUpdatedMs <= nowMs + 60 * 1000
      ? oldUpdatedMs
      : nowMs;
  }

  return dayjs(chosenMs).format(FOLLOW_TIME_FMT);
}

function _isFollowRowLocked(row, nowMs = Date.now()) {
  const createdMs = _parseFollowDateTimeMs(row?.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return (nowMs - createdMs) >= FOLLOW_JOB_LOCK_AFTER_MS;
}

function _normCompareVal(v) {
  return String(v ?? '').trim();
}

function _followLockedForbiddenKeys(tab, columns) {
  const keys = (Array.isArray(columns) ? columns : [])
    .map(c => String(c?.key || '').trim())
    .filter(Boolean);

  if (tab !== 'weekly') return [];

  return keys.filter(k => !['id', 'createdAt', 'updatedAt', 'endResult', 'progressUpdate', 'assignee', 'note'].includes(k));
}

function _findChangedLockedKeys(tab, oldRow, newRow, columns) {
  const checkKeys = _followLockedForbiddenKeys(tab, columns);
  return checkKeys.filter((k) => _normCompareVal(oldRow?.[k]) !== _normCompareVal(newRow?.[k]));
}

function _followRowFingerprint(row) {
  if (!row || typeof row !== 'object') return '';

  const keys = [
    'date',       // 🔥 thêm dòng này
    'area',
    'lines',
    'machine',
    'fromDate',
    'toDate',
    'planType',
    'description',
    'assignee',
    'jobType',
    'note'
  ];

  return keys.map(k => String(row?.[k] ?? '').trim()).join('||');
}

function _followJobDedupeNorm(v) {
  return String(v ?? '').trim().toLowerCase();
}

function _followJobDedupeKey(tab, row, idx = 0) {
  const r = row || {};
  const rowId = String(r?.id || '').trim();

  // Nếu có id thì dùng id là mạnh nhất
  if (rowId) return `id::${rowId}`;

  // Morning Report:
  // giữ identity theo "nội dung gốc của job"
  // KHÔNG dùng endResult / progressUpdate để tránh cùng 1 job bị nhân đôi khi chỉ update trạng thái
  if (tab === 'weekly') {
    const key = [
      'weekly',
      _followJobDedupeNorm(r?.area),
      _followJobDedupeNorm(r?.lines),
      _followJobDedupeNorm(r?.machine),
      String(r?.fromDate || '').trim(),
      String(r?.toDate || '').trim(),
      _followJobDedupeNorm(r?.planType),
      _followJobDedupeNorm(r?.description),
      _followJobDedupeNorm(r?.assignee),
      _followJobDedupeNorm(r?.jobType),
      _followJobDedupeNorm(r?.note),
    ].join('|');

    return key.replace(/\|/g, '').trim() ? key : `__weekly__${idx}`;
  }

  // Daily / Key:
  // dùng business key rộng hơn để tránh gộp nhầm
  const key = [
    String(tab || '').trim(),
    String(r?.date || '').trim(),
    _followJobDedupeNorm(r?.area),
    _followJobDedupeNorm(r?.lines),
    _followJobDedupeNorm(r?.machine),
    _followJobDedupeNorm(r?.code),
    _followJobDedupeNorm(r?.description),
    _followJobDedupeNorm(r?.assignee),
    String(r?.deadline || '').trim(),
    _followJobDedupeNorm(r?.note),
  ].join('|');

  return key.replace(/\|/g, '').trim() ? key : `__${String(tab || 'row')}__${idx}`;
}

function _pickNewerFollowJobRow(a, b) {
  const aTime = _parseFollowDateTimeMs(a?.updatedAt || a?.createdAt);
  const bTime = _parseFollowDateTimeMs(b?.updatedAt || b?.createdAt);

  if (Number.isFinite(aTime) || Number.isFinite(bTime)) {
    const aa = Number.isFinite(aTime) ? aTime : Number.NEGATIVE_INFINITY;
    const bb = Number.isFinite(bTime) ? bTime : Number.NEGATIVE_INFINITY;
    if (aa !== bb) return bb > aa ? b : a;
  }

  const score = (r) => {
    let s = 0;
    if (String(r?.id || '').trim()) s += 10;
    if (String(r?.createdAt || '').trim()) s += 3;
    if (String(r?.updatedAt || '').trim()) s += 2;

    for (const v of Object.values(r || {})) {
      if (String(v ?? '').trim()) s += 0.01;
    }
    return s;
  };

  return score(b) > score(a) ? b : a;
}

function _sortFollowRowsBeforeWrite(tab, rows) {
  const src = Array.isArray(rows) ? rows.slice() : [];
  if (tab !== 'weekly') return src;

  return src
    .map((r, idx) => ({ r, idx }))
    .sort((A, B) => {
      const aCreated = _parseFollowDateTimeMs(A.r?.createdAt);
      const bCreated = _parseFollowDateTimeMs(B.r?.createdAt);
      const aa = Number.isFinite(aCreated) ? aCreated : Number.NEGATIVE_INFINITY;
      const bb = Number.isFinite(bCreated) ? bCreated : Number.NEGATIVE_INFINITY;
      if (aa !== bb) return bb - aa;

      const aUpdated = _parseFollowDateTimeMs(A.r?.updatedAt);
      const bUpdated = _parseFollowDateTimeMs(B.r?.updatedAt);
      const au = Number.isFinite(aUpdated) ? aUpdated : Number.NEGATIVE_INFINITY;
      const bu = Number.isFinite(bUpdated) ? bUpdated : Number.NEGATIVE_INFINITY;
      if (au !== bu) return bu - au;

      const aTo = String(A.r?.toDate || A.r?.date || '').trim();
      const bTo = String(B.r?.toDate || B.r?.date || '').trim();
      if (aTo !== bTo) return String(bTo).localeCompare(String(aTo));

      return A.idx - B.idx;
    })
    .map(x => x.r);
}

function _dedupeFollowRowsByJob(tab, rows) {
  const src = Array.isArray(rows) ? rows : [];
  const map = new Map();

  src.forEach((r, idx) => {
    const key = _followJobDedupeKey(tab, r, idx);

    if (!map.has(key)) {
      map.set(key, r);
      return;
    }

    const old = map.get(key);
    map.set(key, _pickNewerFollowJobRow(old, r));
  });

  return Array.from(map.values());
}

function _formatLineOption(line) {
  const s0 = String(line || '').trim();
  if (!s0) return '';

  // Nếu đã là dạng L12 / l12 / L1,2,12 thì chuẩn hoá lên UPPER
  if (/^l\d+/i.test(s0)) return s0.toUpperCase();

  // Nhận dạng kiểu "Line 12", "LINE12", "Line 1,2,12", "Line 8,9"...
  const m = s0.match(/line\s*([0-9,\s]+)/i);
  if (m && m[1]) {
    const nums = m[1]
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
      .map(x => x.replace(/\s+/g, ''))
      .filter(x => /^\d+$/.test(x));
    if (nums.length) return `L${nums.join(',')}`;
  }

  // Nhận dạng chỉ có số "12"
  if (/^\d+$/.test(s0)) return `L${s0}`;

  return s0;
}
function _parseAssigneeList(raw) {
  // hỗ trợ: "A, B", "A;B", "A\nB"
  const s = String(raw || '').trim();
  if (!s) return [];
  return s
    .split(/[\n;,]+/g)
    .map(x => String(x || '').trim())
    .filter(Boolean);
}
function _readFollowjobDropdownsConfig() {
  // Disabled: dropdowns are hard-coded; no JSON config.
  return { def: {}, sups: {} };
}


function _linesForSupervisorId(supervisorId) {
  const id = String(supervisorId || '').trim();
  if (!id) return [];
  try {
    const users = readSheet(USERS_XLSX, 'users') || [];
    const sup = users.find(u => String(u.id) === id && String(u.role) === 'supervisor');
    const lines = normalizeLines(sup?.lines).map(String);
    return Array.from(new Set(lines.map(_formatLineOption).filter(Boolean)));
  } catch {
    return [];
  }
}

function _assigneeOptionsFromUsers(user) {
  // Options cho cột "Người thực hiện" (Morning Report)
  // - admin: giữ như cũ => supervisor + admin
  // - supervisor: chỉ thấy nhân viên thuộc các line mà supervisor quản lý (dựa theo users.xlsx cột lines)
  try {
    const uRole = String(user?.role || '').trim().toLowerCase();

    const users = readSheet(USERS_XLSX, 'users') || [];
    const list = Array.isArray(users) ? users : [];

    const displayName = (u) =>
      String(u?.fullName || u?.name || u?.username || u?.id || '').trim();

    // ===== ADMIN: giữ nguyên như cũ =====
    if (uRole === 'admin') {
      const opts = list
        .filter(u => {
          const r = String(u?.role || '').trim().toLowerCase();
          return r === 'supervisor' || r === 'admin';
        })
        .map(displayName)
        .filter(Boolean);

      const uniq = Array.from(new Set(opts));
      uniq.sort((a, b) => a.localeCompare(b, 'vi', { sensitivity: 'base' }));
      return uniq;
    }

    // ===== SUPERVISOR: thấy nhân viên mình quản lý =====
    if (uRole === 'supervisor') {
      // Lấy line supervisor quản lý (ưu tiên session.user.lines, fallback users.xlsx)
      const myLines = getMyLinesFromSessionOrUsers(user) || [];
      const myLineSet = new Set(
        (Array.isArray(myLines) ? myLines : [])
          .map(l => _formatLineOption(l))
          .filter(Boolean)
      );

      const isEmployee = (u) => {
        const r = String(u?.role || '').trim().toLowerCase();
        return r !== 'admin' && r !== 'supervisor';
      };

      const belongToMyLines = (u) => {
        const empLines = normalizeLines(u?.lines)
          .map(String)
          .map(l => _formatLineOption(l))
          .filter(Boolean);

        return empLines.some(l => myLineSet.has(l));
      };

      const opts = list
        .filter(u => isEmployee(u) && belongToMyLines(u))
        .map(displayName)
        .filter(Boolean);

      // ✅ thêm tên giám sát đang đăng nhập
      const meName = displayName(user);
      const set = new Set(opts);
      if (meName) set.add(meName);

      // sort nhưng giữ meName lên đầu (đẹp UX)
      const arr = Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { sensitivity: 'base' }));
      if (meName) {
        const idx = arr.indexOf(meName);
        if (idx > 0) {
          arr.splice(idx, 1);
          arr.unshift(meName);
        }
      }
      return arr;
    }

    // role khác: không trả assignee
    return [];
  } catch {
    return [];
  }
}
function _allLinesAcrossSupervisors() {
  try {
    const users = readSheet(USERS_XLSX, 'users') || [];
    const set = new Set();
    users
      .filter(u => String(u.role) === 'supervisor')
      .forEach(u => normalizeLines(u.lines).map(String).forEach(l => {
        const f = _formatLineOption(l);
        if (f) set.add(f);
      }));
    return Array.from(set.values());
  } catch {
    return [];
  }
}

function _uniq(arr) {
  const out = [];
  const set = new Set();
  (Array.isArray(arr) ? arr : []).forEach(x => {
    const s = String(x ?? '').trim();
    if (!s) return;
    if (set.has(s)) return;
    set.add(s);
    out.push(s);
  });
  return out;
}
// ===== HARD-CODED DROPDOWNS (Follow Job API) =====
const USE_HARDCODED_FOLLOW_DROPDOWNS = true;

// ===== HARD-CODED DROPDOWNS (per supervisor) =====
const HARDCODED_FOLLOW_DROPDOWNS = {
  default: {
    area: ['Filling'],
    lines: ['All', 'L1', 'L2', 'L12', 'L1,2', 'L2,12', 'L1,12', 'L1,2,12', 'L3', 'L7', 'L3,7', 'L11', 'L23', 'L8', 'L9', 'L11,23', 'L8,9', 'L11,8,9', 'L23,8,9', 'L11,23,8,9', 'L15', 'L16', 'L25', 'L29', 'L15,16', 'L15,16,25,29'],
    machine: [
      'CFA', 'Hilex', 'ALL', 'LC', 'Quấn màng co', 'Robot', 'Robot 1-2', 'SA', 'SK', 'TP', 'UPS',
      'A3F', 'CBP30', 'Helix', 'SA30', 'SKS', 'UPS', 'MS30', 'CP25', 'CBP32',
      'A3S', 'A1', 'LC', 'CBP30', 'Helix', 'SA30', 'UPS', 'MS30', 'Robot', 'CBP12',
      'A3S', 'LC', 'ALL', 'Helix', 'MEURER', 'PALET', 'SA30', 'SKS', 'SW40', 'UPS',
    ],
    endResult: ['Done', 'Pending', 'Follow'],
  },
  supervisors: {
    // ====== Lines (theo vùng/line giám sát quản lý) ======
    '200190': { // Nguyễn Xuân Hùng - lines: 1,2,12
      area: ['Filling'],
      lines: ['L1', 'L2', 'L12', 'L1,2', 'L2,12', 'L1,12', 'L1,2,12'],
      machine: ['CFA', 'Hilex', 'ALL', 'LC', 'Quấn màng co', 'Robot', 'Robot 1-2', 'SA', 'SK', 'TP', 'UPS'],
      endResult: ['Done', 'Pending', 'Follow', 'Cancel'],
    },
    '200026': { // Nguyễn Ngọc Hải - lines: 3,7
      area: ['Filling'],
      lines: ['L3', 'L7', 'L3,7'],
      machine: ['A3S', 'A3F', 'LC', 'ALL', 'CBP30', 'Helix', 'SA30', 'SKS', 'UPS', 'MS30', 'CP25', 'CBP32'],
      endResult: ['Done', 'Pending', 'Follow', 'Cancel'],
    },
    '200253': { // Nguyễn Xuân Mạnh - lines: 11,23,8,9
      area: ['Filling'],
      lines: ['L11', 'L23', 'L8', 'L9', 'L11,23', 'L8,9', 'L11,8,9', 'L23,8,9', 'L11,23,8,9'],
      machine: ['A3S', 'A1', 'LC', 'ALL', 'CBP30', 'Helix', 'SA30', 'UPS', 'MS30', 'PALET', 'Robot', 'CBP12'],
      endResult: ['Done', 'Pending', 'Follow', 'Cancel'],
    },
    '200011': { // Phạm Ngọc Sơn - lines: 15,16,25,29
      area: ['Filling'],
      lines: ['L15', 'L16', 'L25', 'L29', 'L15,16', 'L25,L29', 'L15,16,25,29'],
      machine: ['A3S', 'LC', 'ALL', 'CBP30', 'Helix', 'MEURER', 'PALET', 'SA30', 'SKS', 'SW40', 'UPS'],
      endResult: ['Done', 'Pending', 'Follow', 'Cancel'],
    },
  },
};

function _dropdownsForSupervisor({ supervisorId, isAllLines, user }) {
  // Nếu bạn muốn quay lại đọc followjob_dropdowns.json/users.xlsx thì set USE_HARDCODED_FOLLOW_DROPDOWNS = false
  if (!USE_HARDCODED_FOLLOW_DROPDOWNS) {
    const { def, sups } = _readFollowjobDropdownsConfig();
    const sid = String(supervisorId || '').trim();
    const supCfg = sid && sups[sid] && typeof sups[sid] === 'object' ? sups[sid] : {};

    const area = _uniq([...(supCfg.area || []), ...(def.area || [])]);
    const endResult = _uniq([...(supCfg.endResult || []), ...(def.endResult || [])]);

    const linesBase = isAllLines ? _allLinesAcrossSupervisors() : _linesForSupervisorId(sid);
    // Hỗ trợ tương thích ngược: "kv2_extra" cũ => "lines_extra" mới
    const linesExtra = _uniq([
      ...((supCfg.lines_extra || supCfg.kv2_extra) || []),
      ...((def.lines_extra || def.kv2_extra) || []),
    ]);
    const lines = _uniq([...linesBase, ...linesExtra]);

    const machine = _uniq([...(supCfg.machine || []), ...(def.machine || [])]);

    return { area, lines, machine, endResult, assignee: _assigneeOptionsFromUsers(user), };
  }

  const sid = String(supervisorId || '').trim();
  const supMap = HARDCODED_FOLLOW_DROPDOWNS.supervisors || {};
  const def = HARDCODED_FOLLOW_DROPDOWNS.default || {};

  // Admin '__all__' => union tất cả option để xem tổng hợp
  if (isAllLines) {
    const supList = Object.values(supMap || {});
    const union = (key) => _uniq([...(def[key] || []), ...supList.flatMap(s => (Array.isArray(s?.[key]) ? s[key] : []))]);
    return {
      area: union('area'),
      lines: union('lines'),
      machine: union('machine'),
      endResult: union('endResult'),
      assignee: _assigneeOptionsFromUsers(user),
    };
  }

  const supCfg = (sid && supMap[sid] && typeof supMap[sid] === 'object') ? supMap[sid] : {};

  // Mỗi giám sát dùng list của chính họ; nếu rỗng thì fallback default
  const pick = (key) => {
    const arr = Array.isArray(supCfg?.[key]) ? supCfg[key] : null;
    if (arr && arr.length) return _uniq(arr);
    return _uniq(def[key] || []);
  };

  return {
    area: pick('area'),
    lines: pick('lines'),
    machine: pick('machine'),
    endResult: pick('endResult'),
    assignee: _assigneeOptionsFromUsers(user),
  };
}

function _normStr(v) {
  return String(v ?? '').trim();
}

function _excelSerialToDate(serial) {
  // Excel date serial: days since 1899-12-30
  const ms = Math.round((Number(serial) - 25569) * 86400 * 1000);
  // 25569 = days from 1899-12-30 to 1970-01-01
  return new Date(ms);
}

function _toISODate(v) {
  if (!v) return '';
  if (v instanceof Date) return dayjs(v).format('YYYY-MM-DD');
  if (typeof v === 'number' && Number.isFinite(v)) {
    try {
      return dayjs(_excelSerialToDate(v)).format('YYYY-MM-DD');
    } catch {
      return '';
    }
  }

  const s = _normStr(v);
  if (!s) return '';
  // Try parse common formats
  const d1 = dayjs(s, ['YYYY-MM-DD', 'DD/MM/YYYY', 'D/M/YYYY', 'DD-MM-YYYY', 'D-M-YYYY'], true);
  if (d1.isValid()) return d1.format('YYYY-MM-DD');

  // Fallback: dayjs loose
  const d2 = dayjs(s);
  if (d2.isValid()) return d2.format('YYYY-MM-DD');
  return s; // keep raw
}

function _cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.text) return _normStr(v.text);
    if (Array.isArray(v.richText)) return _normStr(v.richText.map(x => x.text || '').join(''));
    if (v.hyperlink && v.text) return _normStr(v.text);
  }
  return _normStr(v);
}

async function _ensureFollowJobWorkbookFile() {
  return ensureFollowJobWorkbookFileRepo();
}

async function _loadFollowJobWorkbook() {
  const file = await _ensureFollowJobWorkbookFile();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);

  // Migration (Feb 2026): Weekly Job -> Morning Report
  const oldWeekly = wb.getWorksheet('Weekly Job');
  const curWeekly = wb.getWorksheet(FOLLOW_JOB_SHEETS.weekly);
  if (oldWeekly && !curWeekly) {
    oldWeekly.name = FOLLOW_JOB_SHEETS.weekly;
  }

  // Ensure sheets exist
  if (!wb.getWorksheet(FOLLOW_JOB_SHEETS.weekly)) wb.addWorksheet(FOLLOW_JOB_SHEETS.weekly);
  if (!wb.getWorksheet(FOLLOW_JOB_SHEETS.daily)) wb.addWorksheet(FOLLOW_JOB_SHEETS.daily);
  if (!wb.getWorksheet(FOLLOW_JOB_SHEETS.key)) wb.addWorksheet(FOLLOW_JOB_SHEETS.key);

  // Ensure headers at row2 if missing
  const wsWeekly = wb.getWorksheet(FOLLOW_JOB_SHEETS.weekly);
  const wsDaily = wb.getWorksheet(FOLLOW_JOB_SHEETS.daily);
  const wsKey = wb.getWorksheet(FOLLOW_JOB_SHEETS.key);

  if (!_cellText(wsWeekly.getRow(2).getCell(1).value)) {
    wsWeekly.getRow(2).values = FOLLOW_WEEKLY_COLUMNS.map(c => c.header);
  }
  if (!_cellText(wsDaily.getRow(2).getCell(1).value)) {
    wsDaily.getRow(2).values = FOLLOW_DAILY_COLUMNS.map(c => c.header);
  }
  if (!_cellText(wsKey.getRow(2).getCell(1).value)) {
    wsKey.getRow(2).values = FOLLOW_KEY_COLUMNS.map(c => c.header);
  }

  return { wb, file };
}

function _extractFollowRows(ws, cols) {
  const rows = [];
  const last = ws.rowCount || 0;
  for (let r = 3; r <= last; r++) {
    const row = ws.getRow(r);
    if (!row || row.cellCount === 0) continue;

    const obj = {};
    let hasAny = false;

    cols.forEach((c, idx) => {
      const v = row.getCell(idx + 1).value;
      const k = String(c.key || '').toLowerCase();
      const h = String(c.header || '').toLowerCase();
      const isDateCol = (
        k === 'date' || k === 'deadline' || k === 'fromdate' || k === 'todate' ||
        h.includes('date') || h.includes('ngày') || h.includes('ngay') || h.includes('deadline') || h.includes('due')
      );
      if (isDateCol) {
        const iso = _toISODate(v);
        obj[c.key] = iso;
        if (iso) hasAny = true;
      } else if (c.key === 'lines') {
        const t = _formatLineOption(_cellText(v));
        obj[c.key] = t;
        if (t) hasAny = true;
      } else {
        const t = _cellText(v);
        obj[c.key] = t;
        if (t) hasAny = true;
      }
    });

    if (!hasAny) continue;
    rows.push(obj);
  }
  return rows;
}

function _extractFollowRowsWithRowNumber(ws, cols) {
  const rows = [];
  const last = ws.rowCount || 0;

  for (let r = 3; r <= last; r++) {
    const row = ws.getRow(r);
    if (!row || row.cellCount === 0) continue;

    const obj = { __rowNumber: r };
    let hasAny = false;

    cols.forEach((c, idx) => {
      const v = row.getCell(idx + 1).value;
      const k = String(c.key || '').toLowerCase();
      const h = String(c.header || '').toLowerCase();
      const isDateCol = (
        k === 'date' || k === 'deadline' || k === 'fromdate' || k === 'todate' ||
        h.includes('date') || h.includes('ngày') || h.includes('ngay') || h.includes('deadline') || h.includes('due')
      );
      if (isDateCol) {
        const iso = _toISODate(v);
        obj[c.key] = iso;
        if (iso) hasAny = true;
      } else if (c.key === 'lines') {
        const t = _formatLineOption(_cellText(v));
        obj[c.key] = t;
        if (t) hasAny = true;
      } else {
        const t = _cellText(v);
        obj[c.key] = t;
        if (t) hasAny = true;
      }
    });

    if (!hasAny) continue;
    rows.push(obj);
  }

  return rows;
}

function _sameISODate(a, b) {
  return _toISODate(a) === _toISODate(b);
}

function _sanitizeFollowRows(inputRows, cols, defaultDateISO) {
  const list = Array.isArray(inputRows) ? inputRows : [];
  const cleaned = [];
  const fallbackDate = _toISODate(defaultDateISO || '');

  for (const r of list) {
    const obj = {};
    let hasAnyNonDate = false;

    for (const c of cols) {
      if (c.key === 'date') {
        // ✅ giữ date theo từng row (fallback = body.date nếu row.date trống)
        const iso = _toISODate(r?.date || fallbackDate || '');
        obj.date = iso;
        continue;
      }

      if (c.key === 'deadline') {
        const iso = _toISODate(r?.deadline || '');
        obj.deadline = iso;
        if (iso) hasAnyNonDate = true;
        continue;
      }

      if (c.key === 'lines') {
        const t = _formatLineOption(r?.[c.key]);
        obj[c.key] = t;
        if (t) hasAnyNonDate = true;
        continue;
      }

      const v = r?.[c.key];
      const t = _normStr(v);
      obj[c.key] = t;
      if (t) hasAnyNonDate = true;
    }

    // ✅ bỏ dòng rỗng, và bắt buộc có date để save/filter đúng
    const hasDate = ('date' in obj)
      ? _toISODate(obj.date)
      : (_toISODate(obj.fromDate) || _toISODate(obj.toDate));
    if (hasAnyNonDate && hasDate) cleaned.push(obj);
  }

  return cleaned;
}

function _followNormalizeDateRange({ date, from, to }) {
  let qFrom = _toISODate(from || date || '');
  let qTo = _toISODate(to || date || '');

  if (!qFrom && qTo) qFrom = qTo;
  if (!qTo && qFrom) qTo = qFrom;
  if (qFrom && qTo && qFrom > qTo) {
    const t = qFrom;
    qFrom = qTo;
    qTo = t;
  }

  return { qFromISO: qFrom, qToISO: qTo };
}

function _followSupervisorListFromUsers() {
  try {
    const users = readSheet(USERS_XLSX, 'users') || [];
    return users
      .filter(u => {
        const role = String(u?.role || '').trim().toLowerCase();
        return role === 'supervisor' || role === 'admin';
      })
      .map(u => ({
        id: String(u?.id || '').trim(),
        name: String(u?.fullName || u?.name || u?.username || u?.id || '').trim(),
        lineNums: new Set((normalizeLines(u?.lines) || []).map(x => String(x).trim()).filter(Boolean)),
        role: String(u?.role || '').trim().toLowerCase(),
      }))
      .filter(x => x.id);
  } catch {
    return [];
  }
}

function _followExtractLineNums(v) {
  return Array.from(
    new Set((String(v || '').match(/\d+/g) || []).map(x => String(x).trim()).filter(Boolean))
  );
}

function _followResolveSupervisorForRow(row, supList) {
  const lineNums = _followExtractLineNums(row?.lines);

  if (!lineNums.length) {
    return {
      supervisorId: '__unknown__',
      supervisorName: 'Chưa rõ',
    };
  }

  for (const sup of (supList || [])) {
    if (lineNums.every(n => sup.lineNums.has(n))) {
      return {
        supervisorId: sup.id,
        supervisorName: sup.name,
      };
    }
  }

  const first = lineNums[0];
  const one = (supList || []).find(s => s.lineNums.has(first));
  if (one) {
    return {
      supervisorId: one.id,
      supervisorName: one.name,
    };
  }

  const fsup = findSupervisorByLine(first);
  if (fsup) {
    return {
      supervisorId: String(fsup.id || '').trim(),
      supervisorName: String(fsup.name || '').trim() || `Giám sát ${first}`,
    };
  }

  return {
    supervisorId: '__unknown__',
    supervisorName: 'Chưa rõ',
  };
}

function _followRowMatchesDateForStats(tab, row, qFromISO, qToISO) {
  if (!qFromISO || !qToISO) return true;

  if (tab === 'weekly') {
    let a = _toISODate(row?.fromDate || row?.date || '');
    let b = _toISODate(row?.toDate || row?.date || '');

    const rowFrom = a || b;
    const rowTo = b || a;
    if (!rowFrom || !rowTo) return false;

    let rf = rowFrom;
    let rt = rowTo;
    if (rf > rt) {
      const t = rf;
      rf = rt;
      rt = t;
    }

    return (rf <= qToISO && rt >= qFromISO);
  }

  const d = _toISODate(row?.date || '');
  if (!d) return false;
  return d >= qFromISO && d <= qToISO;
}

function _followNormStatus(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return 'Chưa rõ';
  if (s === 'done') return 'Done';
  if (s === 'pending') return 'Pending';
  if (s === 'follow') return 'Follow';
  if (s === 'cancel') return 'Cancel';
  return String(v || '').trim();
}

function _followMorningType(row) {
  return String(
    row?.planType ||
    row?.jobType ||
    row?.type ||
    row?.taskType ||
    'Khác'
  ).trim() || 'Khác';
}

function _incObj(obj, key, step = 1) {
  const k = String(key || 'Chưa rõ').trim() || 'Chưa rõ';
  obj[k] = Number(obj[k] || 0) + Number(step || 1);
}

function _objToSortedArray(obj, keyName = 'name') {
  return Object.entries(obj || {})
    .map(([name, count]) => ({
      [keyName]: name,
      count: Number(count || 0),
    }))
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0));
}

function _followEnsureSupAgg(map, supId, supName) {
  if (!map.has(supId)) {
    map.set(supId, {
      supervisorId: supId,
      supervisorName: String(supName || 'Chưa rõ'),

      weekly: 0,
      daily: 0,
      key: 0,
      total: 0,

      details: {
        weekly: {
          byPlanType: {},
          byStatus: {},
          byPlanTypeStatus: {},
        },
        daily: {
          byStatus: {},
        },
        key: {
          byStatus: {},
        },
      },
    });
  }
  return map.get(supId);
}
function _followJobDetail(tab, row, sup) {
  return {
    tab: String(tab || ''), // weekly | daily | key
    supervisorId: String(sup?.supervisorId || '').trim(),
    supervisorName: String(sup?.supervisorName || '').trim(),

    date: String(row?.date || '').trim(),
    fromDate: String(row?.fromDate || '').trim(),
    toDate: String(row?.toDate || '').trim(),

    line: String(row?.line || row?.lines || '').trim(),
    lines: String(row?.lines || '').trim(),

    planType: String(row?.planType || '').trim(),
    jobType: String(row?.jobType || '').trim(),
    status: String(row?.status || row?.endResult || row?.result || '').trim(),

    task: String(
      row?.task ||
      row?.job ||
      row?.content ||
      row?.description ||
      row?.title ||
      row?.work ||
      row?.jobName ||
      ''
    ).trim(),

    owner: String(
      row?.owner ||
      row?.assignee ||
      row?.employee ||
      row?.employeeName ||
      row?.pic ||
      row?.personInCharge ||
      ''
    ).trim(),

    note: String(
      row?.note ||
      row?.remark ||
      row?.result ||
      row?.endResult ||
      ''
    ).trim(),

    raw: row || {},
  };
}
function _pushJob(bucket, job) {
  if (!bucket.jobs) bucket.jobs = [];
  bucket.jobs.push(job);
}
// GET /api/report/follow-job/stats
exports.getFollowJobStats = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const isAdmin = String(user?.role || '').trim() === 'admin';
  const requestedSupervisorId = String(req.query?.supervisorId || '').trim();

  const onlySupervisorId =
    (isAdmin && requestedSupervisorId && requestedSupervisorId !== '__all__')
      ? requestedSupervisorId
      : (!isAdmin ? String(user?.id || '').trim() : '');

  const { qFromISO, qToISO } = _followNormalizeDateRange({
    date: req.query?.date,
    from: req.query?.from,
    to: req.query?.to,
  });

  try {
    const allFollowRows = await readAllFollowRows();
    const supList = _followSupervisorListFromUsers();

    const tabs = [
      { key: 'weekly', sheet: FOLLOW_JOB_SHEETS.weekly, columns: FOLLOW_WEEKLY_COLUMNS },
      { key: 'daily', sheet: FOLLOW_JOB_SHEETS.daily, columns: FOLLOW_DAILY_COLUMNS },
      { key: 'key', sheet: FOLLOW_JOB_SHEETS.key, columns: FOLLOW_KEY_COLUMNS },
    ];

    const agg = new Map();

    for (const cfg of tabs) {
      const rows = allFollowRows[cfg.key] || [];
      const filtered = rows.filter(r => _followRowMatchesDateForStats(cfg.key, r, qFromISO, qToISO));

      for (const r of filtered) {
        const sup = _followResolveSupervisorForRow(r, supList);
        if (onlySupervisorId && sup.supervisorId !== onlySupervisorId) continue;

        const supId = String(sup.supervisorId || '__unknown__');
        const item = _followEnsureSupAgg(agg, supId, sup.supervisorName);

        item[cfg.key] = Number(item[cfg.key] || 0) + 1;
        item.total = Number(item.total || 0) + 1;

        if (cfg.key === 'weekly') {
          const planType = _followMorningType(r);
          const status = _followNormStatus(r?.endResult || r?.status || r?.result || '');
          const job = _followJobDetail('weekly', r, sup);

          if (!item.details.weekly.byPlanType[planType]) {
            item.details.weekly.byPlanType[planType] = {
              count: 0,
              jobs: [],
            };
          }
          item.details.weekly.byPlanType[planType].count += 1;
          _pushJob(item.details.weekly.byPlanType[planType], job);

          if (!item.details.weekly.byStatus[status]) {
            item.details.weekly.byStatus[status] = {
              count: 0,
              jobs: [],
            };
          }
          item.details.weekly.byStatus[status].count += 1;
          _pushJob(item.details.weekly.byStatus[status], job);

          if (!item.details.weekly.byPlanTypeStatus[planType]) {
            item.details.weekly.byPlanTypeStatus[planType] = {};
          }
          if (!item.details.weekly.byPlanTypeStatus[planType][status]) {
            item.details.weekly.byPlanTypeStatus[planType][status] = {
              count: 0,
              jobs: [],
            };
          }
          item.details.weekly.byPlanTypeStatus[planType][status].count += 1;
          _pushJob(item.details.weekly.byPlanTypeStatus[planType][status], job);
        }

        if (cfg.key === 'daily') {
          const status = _followNormStatus(r?.endResult || r?.status || r?.result || '');
          const job = _followJobDetail('daily', r, sup);

          if (!item.details.daily.byStatus[status]) {
            item.details.daily.byStatus[status] = {
              count: 0,
              jobs: [],
            };
          }
          item.details.daily.byStatus[status].count += 1;
          _pushJob(item.details.daily.byStatus[status], job);
        }

        if (cfg.key === 'key') {
          const status = _followNormStatus(r?.endResult || r?.status || r?.result || '');
          const job = _followJobDetail('key', r, sup);

          if (!item.details.key.byStatus[status]) {
            item.details.key.byStatus[status] = {
              count: 0,
              jobs: [],
            };
          }
          item.details.key.byStatus[status].count += 1;
          _pushJob(item.details.key.byStatus[status], job);
        }
      }
    }

    const stats = Array.from(agg.values())
      .map(s => {
        const weeklyPlanTypes = Object.entries(s.details?.weekly?.byPlanType || {})
          .map(([name, info]) => ({
            name,
            count: Number(info?.count || 0),
            jobs: Array.isArray(info?.jobs) ? info.jobs : [],
            statuses: Object.entries((s.details?.weekly?.byPlanTypeStatus || {})[name] || {})
              .map(([status, stInfo]) => ({
                status,
                count: Number(stInfo?.count || 0),
                jobs: Array.isArray(stInfo?.jobs) ? stInfo.jobs : [],
              }))
              .sort((a, b) => Number(b.count || 0) - Number(a.count || 0)),
          }))
          .sort((a, b) => Number(b.count || 0) - Number(a.count || 0));

        return {
          supervisorId: s.supervisorId,
          supervisorName: s.supervisorName,
          weekly: Number(s.weekly || 0),
          daily: Number(s.daily || 0),
          key: Number(s.key || 0),
          total: Number(s.total || 0),

          details: {
            weekly: {
              byPlanType: weeklyPlanTypes,
              byStatus: Object.entries(s.details?.weekly?.byStatus || {})
                .map(([status, info]) => ({
                  status,
                  count: Number(info?.count || 0),
                  jobs: Array.isArray(info?.jobs) ? info.jobs : [],
                }))
                .sort((a, b) => Number(b.count || 0) - Number(a.count || 0)),
            },
            daily: {
              byStatus: Object.entries(s.details?.daily?.byStatus || {})
                .map(([status, info]) => ({
                  status,
                  count: Number(info?.count || 0),
                  jobs: Array.isArray(info?.jobs) ? info.jobs : [],
                }))
                .sort((a, b) => Number(b.count || 0) - Number(a.count || 0)),
            },
            key: {
              byStatus: Object.entries(s.details?.key?.byStatus || {})
                .map(([status, info]) => ({
                  status,
                  count: Number(info?.count || 0),
                  jobs: Array.isArray(info?.jobs) ? info.jobs : [],
                }))
                .sort((a, b) => Number(b.count || 0) - Number(a.count || 0)),
            },
          },
        };
      })
      .sort((a, b) => {
        const diff = Number(b.total || 0) - Number(a.total || 0);
        if (diff !== 0) return diff;
        return String(a.supervisorName || '').localeCompare(String(b.supervisorName || ''), 'vi');
      });

    return res.json({
      ok: true,
      from: qFromISO,
      to: qToISO,
      stats,
    });
  } catch (e) {
    console.error('getFollowJobStats error:', e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};

// GET /api/report/follow-job?tab=daily|key&date=YYYY-MM-DD
exports.getFollowJob = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const tab = String(req.query?.tab || 'daily').trim();

  const requestedSupervisorId = String(req.query?.supervisorId || '').trim();
  const isAdmin = String(user?.role || '') === 'admin';

  // ✅ admin mặc định xem ALL
  let sid = String(user?.id || '').trim();
  let isAllLines = false;

  if (isAdmin) {
    if (!requestedSupervisorId || requestedSupervisorId === '__all__') {
      sid = '__all__';
      isAllLines = true;
    } else {
      sid = requestedSupervisorId;
      isAllLines = false;
    }
  }

  const cols = _followColumnsFor(tab);
  if (!cols) return res.status(400).json({ error: 'tab không hợp lệ (weekly|daily|key)' });

  try {
    const allRows = await readFollowRows(tab);
    let rows = _sortFollowRowsBeforeWrite(tab, _dedupeFollowRowsByJob(tab, allRows));

    const dropdowns = _dropdownsForSupervisor({ supervisorId: sid, isAllLines, user });

    // ✅ phân quyền: supervisor chỉ xem line thuộc vùng của mình (như cũ)
    // ✅ phân quyền: supervisor chỉ xem line thuộc vùng + assignee thuộc team mình
    if (!isAdmin) {
      const allowed = (dropdowns?.lines && dropdowns.lines.length)
        ? dropdowns.lines
        : _linesForSupervisorId(sid);
      const allowedSet = new Set((allowed || []).map(_formatLineOption));

      // Team assignee options (employees thuộc line + tên supervisor); không có admin/sup khác
      const assigneeOpts = Array.isArray(dropdowns?.assignee) ? dropdowns.assignee : [];
      const assigneeSet = new Set(assigneeOpts.map(x => String(x || '').trim()).filter(Boolean));

      rows = rows.filter(r => {
        // 1) line phải thuộc supervisor
        const ln = _formatLineOption(r?.lines);
        if (!allowedSet.has(ln)) return false;

        // 2) assignee phải thuộc team supervisor (hoặc để trống)
        //    - để trống vẫn cho thấy (job mới tạo/chưa phân người)
        const list = _parseAssigneeList(r?.assignee);
        if (list.length === 0) return true;
        return list.some(a => assigneeSet.has(a));
      });
    }

    return res.json({
      ok: true,
      tab,
      supervisorId: sid,
      columns: cols,
      rows,
      dropdowns,
    });
  } catch (e) {
    console.error('getFollowJob error:', e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
function _normKeyPart(v) {
  return String(v ?? '').trim().toLowerCase();
}

function _makeFollowDedupeKey(r) {
  // chống trùng theo:
  // - Daily/Key: Khu vực, Line, Date, Machine
  // - Weekly:   Khu vực, Line, From~To, Machine
  const hasRange = !!(r?.fromDate || r?.toDate);
  const datePart = hasRange
    ? `${_normKeyPart(r?.fromDate)}~${_normKeyPart(r?.toDate)}`
    : _normKeyPart(r?.date); // nên là YYYY-MM-DD sau sanitize

  return [
    _normKeyPart(r?.area),
    _normKeyPart(r?.lines),
    datePart,
    _normKeyPart(r?.machine),
  ].join('|');
}

function _cellHasValue(v) {
  if (v == null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'number') return true;
  if (v instanceof Date) return true;
  // ExcelJS richText / formula result
  if (typeof v === 'object') {
    if (v.text && String(v.text).trim() !== '') return true;
    if (v.result != null && String(v.result).trim() !== '') return true;
    if (Array.isArray(v.richText)) {
      const t = v.richText.map(x => x.text || '').join('').trim();
      return t !== '';
    }
  }
  return String(v).trim() !== '';
}

function _findLastDataRow(ws, columns) {
  // data bắt đầu từ row 3 (row 1 tiêu đề lớn, row 2 header cột)
  const startRow = 3;
  const last = ws.rowCount || 0;
  for (let r = last; r >= startRow; r--) {
    const row = ws.getRow(r);
    let has = false;
    for (let i = 0; i < columns.length; i++) {
      const cell = row.getCell(i + 1); // giả sử cột bắt đầu từ A
      if (_cellHasValue(cell?.value)) { has = true; break; }
    }
    if (has) return r;
  }
  return startRow - 1; // nghĩa là chưa có data
}

function _mergeFollowRowsById({ tab, existingAll, incoming, incomingRaw, allowedSet, deletedIdSet }) {
  const existing = Array.isArray(existingAll) ? existingAll : [];
  const rowsIncoming = Array.isArray(incoming) ? incoming : [];
  const rawRows = Array.isArray(incomingRaw) ? incomingRaw : [];
  const deletedIds = (deletedIdSet instanceof Set)
    ? deletedIdSet
    : new Set((Array.isArray(deletedIdSet) ? deletedIdSet : []).map(x => String(x || '').trim()).filter(Boolean));

  const inScope = (row) => {
    if (!allowedSet) return true;
    return allowedSet.has(_formatLineOption(row?.lines));
  };

  const keepOutsideScope = [];
  const scopedExisting = [];

  for (const row of existing) {
    if (inScope(row)) scopedExisting.push(row);
    else keepOutsideScope.push(row);
  }

  const existingById = new Map();
  const existingByFingerprint = new Map();
  const deletedScopedIdx = new Set();

  scopedExisting.forEach((row, idx) => {
    const id = String(row?.id || '').trim();
    if (id && !existingById.has(id)) {
      existingById.set(id, idx);
    }

    if (id && deletedIds.has(id)) {
      deletedScopedIdx.add(idx);
    }

    if (tab === 'weekly') {
      const fp = _followRowFingerprint(row);
      if (fp && !existingByFingerprint.has(fp)) {
        existingByFingerprint.set(fp, idx);
      }
    }
  });

  const consumedIdx = new Set();
  const mergedScopedRows = [];

  for (let i = 0; i < rowsIncoming.length; i++) {
    const row = rowsIncoming[i] || {};
    const raw = rawRows[i] || {};

    const rawId = String(raw?.id || row?.id || '').trim();

    let matchIdx = -1;

    if (rawId && existingById.has(rawId)) {
      matchIdx = existingById.get(rawId);
    }

    if (matchIdx < 0 && tab === 'weekly') {
      const fp = _followRowFingerprint(row);
      if (fp && existingByFingerprint.has(fp)) {
        matchIdx = existingByFingerprint.get(fp);
      }
    }

    if (matchIdx >= 0) {
      consumedIdx.add(matchIdx);
      deletedScopedIdx.delete(matchIdx);

      mergedScopedRows.push({
        ...scopedExisting[matchIdx],
        ...row,
      });
    } else {
      mergedScopedRows.push(row);
    }
  }

  for (let i = 0; i < scopedExisting.length; i++) {
    if (deletedScopedIdx.has(i)) continue;
    if (consumedIdx.has(i)) continue;
    mergedScopedRows.push(scopedExisting[i]);
  }

  return {
    keepOutsideScope,
    finalRows: [...keepOutsideScope, ...mergedScopedRows],
    patchedCount: mergedScopedRows.length,
    keptCount: keepOutsideScope.length,
    deletedCount: deletedScopedIdx.size,
  };
}

function _normDedupeVal(v) {
  return String(v ?? '').trim();
}

function _makeExactDuplicateKey(tab, row, columns) {
  const cols = Array.isArray(columns) ? columns : [];

  // Weekly: bỏ qua meta khi so trùng
  const ignored = (tab === 'weekly')
    ? new Set(['id', 'createdAt', 'updatedAt'])
    : new Set();

  const keys = cols
    .map(c => String(c?.key || '').trim())
    .filter(Boolean)
    .filter(k => !ignored.has(k));

  return keys.map(k => _normDedupeVal(row?.[k])).join('||');
}

function _pickBetterDuplicateRow(tab, a, b) {
  // Chọn row "tốt" hơn khi 2 row trùng hệt nội dung
  // Với weekly ưu tiên row có meta đầy đủ hơn
  if (tab === 'weekly') {
    const score = (r) => {
      let s = 0;
      if (String(r?.id || '').trim()) s += 4;
      if (String(r?.createdAt || '').trim()) s += 2;
      if (String(r?.updatedAt || '').trim()) s += 1;
      return s;
    };

    return score(b) > score(a) ? b : a;
  }

  // daily/key: giữ row xuất hiện trước
  return a;
}

function _dedupeFollowRowsExact(tab, rows, columns) {
  const src = Array.isArray(rows) ? rows : [];
  const map = new Map();
  let removed = 0;

  for (const row of src) {
    const key = _makeExactDuplicateKey(tab, row, columns);

    // nếu cả dòng trống thì bỏ qua cơ chế dedupe mạnh tay
    // để tránh các row blank bị xử lý kỳ quặc
    if (!String(key).replace(/\|/g, '').trim()) {
      const uniqKey = `__blank__${Math.random().toString(36).slice(2)}`;
      map.set(uniqKey, row);
      continue;
    }

    if (!map.has(key)) {
      map.set(key, row);
    } else {
      const kept = map.get(key);
      map.set(key, _pickBetterDuplicateRow(tab, kept, row));
      removed += 1;
    }
  }

  return {
    rows: Array.from(map.values()),
    removed,
  };
}

// POST /api/report/follow-job/save
exports.saveFollowJob = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

  const tab = String(req.body?.tab || '').trim();
  const columns = _followColumnsFor(tab);
  if (!columns) return res.status(400).json({ error: 'Tab không hợp lệ' });

  const sheetName = FOLLOW_JOB_SHEETS[tab];
  if (!sheetName) return res.status(400).json({ error: 'Sheet không hợp lệ' });

  // BE vẫn cần date để validate/fallback (Daily/Key dùng row.date)
  const dateISO = _toISODate(req.body?.date || '');
  if (!dateISO) return res.status(400).json({ error: 'Thiếu date (YYYY-MM-DD)' });

  const isAdmin = String(user?.role || '') === 'admin';
  const deletedIdSet = (tab === 'weekly')
    ? new Set(
      (Array.isArray(req.body?.deletedIds) ? req.body.deletedIds : [])
        .map(x => String(x || '').trim())
        .filter(Boolean)
    )
    : new Set();

  // Admin có thể (tuỳ chọn) gửi supervisorId để chỉ ghi đè phần line của 1 giám sát
  const requestedSupervisorId = String(req.body?.supervisorId || '').trim();
  const isAllLines = isAdmin && (!requestedSupervisorId || requestedSupervisorId === '__all__');

  const sid = isAllLines ? '__all__' : String(requestedSupervisorId || user.id || '').trim();

  // Nếu không phải "all lines" thì chỉ thay thế dữ liệu của các line thuộc sid (giữ nguyên line của người khác)
  const dropdowns = _dropdownsForSupervisor({ supervisorId: sid, isAllLines, user });
  const allowed = (!isAllLines)
    ? ((dropdowns?.lines && dropdowns.lines.length) ? dropdowns.lines : _linesForSupervisorId(sid))
    : [];
  const allowedSet = (!isAllLines)
    ? new Set((allowed || []).map(_formatLineOption))
    : null;

  try {
    const result = await _runFollowJobWriteExclusive(FOLLOW_JOB_XLSX, async () => {
      const existingAll = await readFollowRows(tab);

      const incomingRaw = Array.isArray(req.body?.rows) ? req.body.rows : [];
      let incoming = _sanitizeFollowRows(incomingRaw, columns, dateISO);

      const nowText = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const existingById = new Map(
        (Array.isArray(existingAll) ? existingAll : [])
          .map(r => [String(r?.id || '').trim(), r])
          .filter(([id]) => !!id)
      );

      // ===== META + khóa 2 giờ cho Morning Report =====
      if (tab === 'weekly') {
        const existingByFingerprint = new Map();

        for (const old of (Array.isArray(existingAll) ? existingAll : [])) {
          const fp = _followRowFingerprint(old);
          if (fp && !existingByFingerprint.has(fp)) {
            existingByFingerprint.set(fp, old);
          }
        }

        incoming = incoming.map((r, idx) => {
          const raw = incomingRaw[idx] || {};
          const rawId = String(raw?.id || r?.id || '').trim();

          // 1) ưu tiên match bằng id
          let oldRow = rawId ? existingById.get(rawId) : null;

          // 2) fallback match bằng fingerprint nếu id bị mất
          if (!oldRow) {
            const fp = _followRowFingerprint(r);
            if (fp) oldRow = existingByFingerprint.get(fp) || null;
          }

          // 3) rowId: nếu là row cũ thì giữ nguyên id cũ
          const rowId = String(oldRow?.id || rawId || uuidv4()).trim();

          // 4) createdAt:
          //    - row cũ: giữ nguyên createdAt cũ, normalize lại
          //    - row mới: lấy giờ server
          const createdAt = oldRow
            ? _normalizeCreatedAtForLock(oldRow, nowText)
            : nowText;

          const updatedAt = nowText;

          const merged = {
            ...r,
            id: rowId,
            createdAt,
            updatedAt,
          };

          // Nếu đã khóa > 2 giờ thì chỉ cho đổi endResult
          if (oldRow) {
            const normalizedOld = {
              ...oldRow,
              id: rowId,
              createdAt: _normalizeCreatedAtForLock(oldRow, nowText),
              updatedAt: _formatFollowDateTime(oldRow?.updatedAt, nowText) || nowText,
            };

            if (_isFollowRowLocked(normalizedOld)) {
              const changedKeys = _findChangedLockedKeys(tab, normalizedOld, merged, columns);
              if (changedKeys.length > 0) {
                const err = new Error(
                  `Công việc Morning Report đã bị khóa sau 2 giờ, chỉ được cập nhật End Result. Các cột bị chặn: ${changedKeys.join(', ')}`
                );
                err.code = 'EFOLLOW_LOCKED';
                throw err;
              }

              return {
                ...normalizedOld,
                assignee: _normCompareVal(merged.assignee),
                progressUpdate: _normCompareVal(merged.progressUpdate),
                endResult: _normCompareVal(merged.endResult),
                updatedAt,
                note: _normCompareVal(merged.note),
              };
            }
          }

          return merged;
        });
      }

      // ✅ Chặn supervisor save assignee ngoài team mình
      if (!isAdmin) {
        const assigneeOpts = Array.isArray(dropdowns?.assignee) ? dropdowns.assignee : [];
        const assigneeSet = new Set(assigneeOpts.map(x => String(x || '').trim()).filter(Boolean));

        incoming = incoming.map(r => {
          const list = _parseAssigneeList(r?.assignee);
          if (list.length === 0) return r;

          const kept = list.filter(a => assigneeSet.has(a));
          return { ...r, assignee: kept.join(', ') };
        });
      }

      // Chỉ nhận line thuộc phạm vi được phép save
      if (allowedSet) {
        incoming = incoming.filter(r => allowedSet.has(_formatLineOption(r?.lines)));
      }

      // ===== PATCH THEO ID / FINGERPRINT =====
      const mergeResult = _mergeFollowRowsById({
        tab,
        existingAll,
        incoming,
        incomingRaw,
        allowedSet,
        deletedIdSet,
      });

      // ✅ tự động xoá các dòng trùng y hệt
      const dedupeResult = _dedupeFollowRowsExact(tab, mergeResult.finalRows, columns);
      let finalRows = dedupeResult.rows;

      // ✅ remove duplicate jobs
      finalRows = _dedupeFollowRowsByJob(tab, finalRows);
      finalRows = _sortFollowRowsBeforeWrite(tab, finalRows);

      await writeFollowRows(tab, finalRows);

      return {
        saved: incoming.length + deletedIdSet.size,
        patched: incoming.length,
        deleted: deletedIdSet.size,
        kept: mergeResult.keptCount,
        dedupedRemoved: dedupeResult.removed,
        totalAfter: finalRows.length,
        date: dateISO,
        tab,
      };
    });

    return res.json({ ok: true, ...result });
  } catch (e) {
    console.error('saveFollowJob error:', e);

    if (e?.code === 'ELOCKED') {
      return res.status(423).json({
        error: 'File Follow_Job.xlsx đang được tiến trình khác sử dụng, vui lòng thử lại sau vài giây'
      });
    }

    return res.status(500).json({
      error: e?.message || 'Lưu Follow Job thất bại'
    });
  }
};

// ====================== RCFA DOWNLOAD API ======================
// GET /api/report/rcfa-download?line=15&rcfaName=RCFA_line15_28.12.2025_xxx.xlsx
exports.downloadRcfaFile = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const l = String(req.query?.line || '').trim();
    const fname = String(req.query?.rcfaName || '').trim();
    if (!l || !fname) return res.status(400).json({ error: 'Thiếu line/rcfaName' });

    // Supervisor chỉ được tải RCFA của line mình
    if (user.role === 'supervisor') {
      const allowedLines = getMyLinesFromSessionOrUsers(user).map(String);
      if (!allowedLines.includes(String(l))) {
        return res.status(403).json({ error: 'Bạn không có quyền tải RCFA của line này' });
      }
    }

    const filePath = resolveRcfaFilePath(l, fname);
    if (!filePath) return res.status(400).json({ error: 'Đường dẫn file không hợp lệ' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Không tìm thấy file RCFA' });

    // Force download
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    return res.download(filePath, path.basename(filePath));
  } catch (e) {
    console.error('downloadRcfaFile error:', e);
    return res.status(500).json({ error: e.message || 'Server error' });
  }
};
// GET /api/report/follow-job/export?tab=weekly|daily|key&date=YYYY-MM-DD&supervisorId=...
exports.exportFollowJobXlsx = async (req, res) => {
  const user = req.session.user;
  if (!user) return res.status(401).json({ error: "Chưa đăng nhập" });

  const tab = String(req.query?.tab || "").trim();
  const columns = _followColumnsFor(tab);
  if (!columns) return res.status(400).json({ error: "Tab không hợp lệ" });

  // Chỉ bỏ ID khi export, không ảnh hưởng dữ liệu gốc trong file
  const exportColumns = columns.filter(c => String(c?.key || '').trim() !== 'id');

  const sheetName = FOLLOW_JOB_SHEETS[tab];
  if (!sheetName) return res.status(400).json({ error: "Sheet không hợp lệ" });

  // ===== Parse query filter =====
  let dateISO = "";
  let qFromISO = "";
  let qToISO = "";

  if (tab === "weekly") {
    qFromISO = _toISODate(req.query?.from || "");
    qToISO = _toISODate(req.query?.to || "");
    if (!qFromISO || !qToISO) {
      return res.status(400).json({ error: "Thiếu from/to (YYYY-MM-DD)" });
    }
    // normalize query range nếu bị đảo
    if (qFromISO > qToISO) {
      const t = qFromISO;
      qFromISO = qToISO;
      qToISO = t;
    }
  } else {
    dateISO = _toISODate(req.query?.date || "");
    if (!dateISO) return res.status(400).json({ error: "Thiếu date (YYYY-MM-DD)" });
  }

  const isAdmin = String(user?.role || "") === "admin";

  // Admin có thể export theo 1 supervisorId (giống logic save)
  const requestedSupervisorId = String(req.query?.supervisorId || "").trim();
  const isAllLines = isAdmin && (!requestedSupervisorId || requestedSupervisorId === "__all__");
  const sid = isAllLines ? "__all__" : String(requestedSupervisorId || user.id || "").trim();

  // Allowed lines theo sid (nếu không all)
  const dropdowns = _dropdownsForSupervisor({ supervisorId: sid, isAllLines, user });
  const allowed = (!isAllLines)
    ? ((dropdowns?.lines && dropdowns.lines.length) ? dropdowns.lines : _linesForSupervisorId(sid))
    : [];
  const allowedSet = (!isAllLines) ? new Set((allowed || []).map(_formatLineOption)) : null;

  try {
    const allRows = await readFollowRows(tab);

    // ===== Filter theo quyền line + theo ngày =====
    const filtered = allRows.filter(r => {
      // 1) quyền line
      if (allowedSet) {
        const ln = _formatLineOption(r?.lines);
        if (!allowedSet.has(ln)) return false;
      }
      // ✅ 1.5) supervisor: chỉ export job thuộc team mình (hoặc assignee trống)
      if (!isAdmin) {
        const assigneeOpts = Array.isArray(dropdowns?.assignee) ? dropdowns.assignee : [];
        const assigneeSet = new Set(assigneeOpts.map(x => String(x || '').trim()).filter(Boolean));

        const list = _parseAssigneeList(r?.assignee);
        if (list.length > 0 && !list.some(a => assigneeSet.has(a))) return false;
      }
      // 2) filter theo tab
      if (tab === "weekly") {
        // Row range: ưu tiên fromDate/toDate, fallback legacy -> date
        let a = _toISODate(r?.fromDate || r?.date || "");
        let b = _toISODate(r?.toDate || r?.date || "");

        // Nếu chỉ có 1 đầu thì coi như single-day
        const rowFrom = a || b;
        const rowTo = b || a;
        if (!rowFrom || !rowTo) return false;

        // normalize row range nếu bị đảo
        let rf = rowFrom, rt = rowTo;
        if (rf > rt) { const t = rf; rf = rt; rt = t; }

        // ✅ overlap: rf <= qToISO && rt >= qFromISO
        return (rf <= qToISO && rt >= qFromISO);
      }

      // daily / key: so bằng r.date
      const rDate = _toISODate(r?.date || "");
      return rDate === dateISO;
    });

    // ===== Tạo workbook export đẹp =====
    const outWb = new ExcelJS.Workbook();
    const outWs = outWb.addWorksheet(sheetName);

    const colCount = exportColumns.length;

    // Title row (row 1)
    const titleDateText =
      (tab === "weekly")
        ? `${qFromISO} ~ ${qToISO}`
        : `${dateISO}`;

    const title =
      tab === "weekly"
        ? `FOLLOW JOB - MORNING REPORT (${titleDateText})`
        : tab === "daily"
          ? `FOLLOW JOB - DAILY JOB (${titleDateText})`
          : `FOLLOW JOB - KEY JOB (${titleDateText})`;

    outWs.getRow(1).height = 26;
    outWs.getCell(1, 1).value = title;
    outWs.mergeCells(1, 1, 1, colCount);
    const titleCell = outWs.getCell(1, 1);
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { vertical: "middle", horizontal: "center" };

    // Header row (row 2)
    outWs.getRow(2).values = exportColumns.map(c => c.header);
    outWs.getRow(2).height = 20;

    // Column widths (đẹp + dễ đọc)
    const widthByKey = (k) => {
      const key = String(k || "");
      if (key === "area") return 14;
      if (key === "lines") return 12;
      if (key === "date" || key === "fromDate" || key === "toDate" || key === "deadline") return 14;
      if (key === "machine") return 18;
      if (key === "code") return 12;
      if (key === "planType") return 20;
      if (key === "jobType") return 18;
      if (key === "assignee") return 20;
      if (key === "status") return 14;
      if (key === "endResult") return 16;
      if (key === "action") return 24;
      if (key === "progressUpdate") return 28;
      if (key === "note") return 26;
      if (key === "description") return 42;
      return 18;
    };

    outWs.columns = exportColumns.map(c => ({
      key: c.key,
      width: widthByKey(c.key),
    }));
    // Style header
    outWs.getRow(2).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } };
      cell.border = {
        top: { style: "thin", color: { argb: "FFCBD5E1" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } },
      };
    });

    // Freeze title+header, bật filter
    outWs.views = [{ state: "frozen", ySplit: 2 }];
    outWs.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: 2, column: colCount },
    };

    // Data rows từ row 3
    filtered.forEach((r, idx) => {
      const rowIndex = 3 + idx;
      const values = exportColumns.map(c => (r?.[c.key] ?? ""));
      outWs.getRow(rowIndex).values = values;

      const row = outWs.getRow(rowIndex);
      row.height = 18;

      // zebra + border + wrap
      row.eachCell((cell) => {
        cell.alignment = { vertical: "top", horizontal: "left", wrapText: true };
        cell.border = {
          top: { style: "thin", color: { argb: "FFE5E7EB" } },
          left: { style: "thin", color: { argb: "FFE5E7EB" } },
          bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
          right: { style: "thin", color: { argb: "FFE5E7EB" } },
        };
        if (idx % 2 === 1) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
        }
      });
    });

    // Xuất file
    const fileTabName =
      tab === "weekly" ? "morningreport" :
        tab === "daily" ? "dailyjob" :
          "keyjob";

    const fileName =
      (tab === "weekly")
        ? `FollowJob_${fileTabName}_${qFromISO}_to_${qToISO}.xlsx`
        : `FollowJob_${fileTabName}_${dateISO}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    const buf = await outWb.xlsx.writeBuffer();
    return res.send(Buffer.from(buf));
  } catch (e) {
    console.error("[exportFollowJobXlsx] error:", e);
    return res.status(500).json({ error: e?.message || "Lỗi export Follow Job" });
  }
};
exports.autoImportLegacyLeDaily = async (dateInput) => {
  return importLegacyLeForDate(
    dateInput || dayjs().subtract(1, "day").format("YYYY-MM-DD")
  );
};