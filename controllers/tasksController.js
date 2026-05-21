const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");
const { readSheet, writeSheet } = require("../utils/excel");
const fs = require("fs");
const webpush = require("web-push");
const { getNotificationsForUser } = require("../utils/notificationCenter");
const { sendPushToUser: sendPushToUserCommon } = require("../utils/pushService");

const shiftReminderRepo = require("../repositories/shiftReminderRepo");
const {
  readTasks,
  writeTasks,
} = require("../repositories/taskRepo");

const {
  readShifts,
} = require("../repositories/shiftRepo");

const {
  readImprovements,
} = require("../repositories/improvementRepo");

const {
  readRcfaTrackingRows,
} = require("../repositories/rcfaTrackingRepo");

const TASKS_XLSX = path.join(__dirname, "..", "data", "tasks.xlsx");
const SHIFTS_XLSX = path.join(__dirname, "..", "data", "shifts.xlsx");
const USERS_XLSX = path.join(__dirname, "..", "data", "users.xlsx");
const RCFA_TRACKING_XLSX = path.join(__dirname, "..", "data", "REPORT", "RCFA_Tracking.xlsx");
const RCFA_TRACKING_SHEET = "RCFA_Tracking";
const IMPROVEMENTS_XLSX = path.join(__dirname, "..", "data", "improvements.xlsx");

const REMINDER_MINUTES = 15; // nhắc trước 15 phút, thích thì chỉnh
const REMINDER_FILE = path.join(__dirname, "..", "data", "shift_reminders.json");

const {
  shiftOrder,
  timeToMinutes,
  getShiftMeta,
  getShiftGroup
} = require("../utils/shiftMaster");

async function withTasksLock(fn) {
  global.__EMS_LOCKS = global.__EMS_LOCKS || {};
  const locks = global.__EMS_LOCKS;
  const key = "TASKS_XLSX";

  locks[key] = locks[key] || Promise.resolve();

  let release;
  const p = new Promise((r) => (release = r));
  const prev = locks[key];
  locks[key] = prev.then(() => p);

  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function _readTaskRows() {
  return readTasks();
}

async function _writeTaskRows(rows) {
  return writeTasks(rows);
}

async function _readTaskShiftRows() {
  const rows = await readShifts();

  return (rows || []).map((r) => ({
    ...r,
    employeeId: String(r.employeeId || r.userId || "").trim(),
    date: normalizeDate(r.date),
    shiftId: String(r.shiftId || "").trim(),
    shiftName: String(r.shiftName || "").trim(),
    line: String(r.line || "").trim(),
    startTime: String(r.startTime || "").trim(),
    endTime: String(r.endTime || "").trim(),
  }));
}

function sameTaskFingerprint(r, target) {
  if (!r || !target) return false;
  const norm = (v) => String(v || "").trim().toLowerCase();
  return (
    String(r.employeeId || "").trim() === String(target.employeeId || "").trim() &&
    normalizeDate(r.date) === normalizeDate(target.date) &&
    norm(r.shiftName) === norm(target.shiftName) &&
    norm(r.task) === norm(target.task) &&
    String(r.isCancelled || "").toUpperCase() !== "TRUE"
  );
}

function pushUniqueTask(rows, newRows, candidate, extra = {}) {
  const exists =
    rows.some((x) => sameTaskFingerprint(x, candidate)) ||
    newRows.some((x) => sameTaskFingerprint(x, candidate));

  if (exists) return false;

  newRows.push({
    id: uuidv4(),
    employeeId: candidate.employeeId,
    line: candidate.line,
    date: candidate.date,
    shiftName: candidate.shiftName,
    task: candidate.task,
    isDone: "FALSE",
    createdAt: extra.createdAt || dayjs().format("YYYY-MM-DD HH:mm:ss"),
    byId: extra.byId || "",
    carryToNext: extra.carryToNext ? "TRUE" : "FALSE",
    isCancelled: "FALSE"
  });

  return true;
}

function normalizeTaskText(v) {
  return String(v || "")
    .trim()
    .replace(/\s+/g, " ");
}

function uniqueTaskTexts(list) {
  const out = [];
  const seen = new Set();

  (Array.isArray(list) ? list : []).forEach((item) => {
    const text = normalizeTaskText(item);
    if (!text) return;

    const key = text.toLowerCase();
    if (seen.has(key)) return;

    seen.add(key);
    out.push(text);
  });

  return out;
}

function dedupeShiftTargets(rows) {
  const map = new Map();

  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const key = [
      String(row.employeeId || "").trim(),
      normalizeDate(row.date) || "",
      String(row.shiftName || "").trim().toLowerCase(),
      String(row.line || "").trim()
    ].join("||");

    if (!String(row.employeeId || "").trim()) return;
    if (!map.has(key)) map.set(key, row);
  });

  return Array.from(map.values());
}

// ===========================
// DATE NORMALIZER
// ===========================
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function parseYMDFromString(input) {
  const s = String(input ?? "").trim();
  if (!s) return null;

  // 1) YYYY-MM-DD or YYYY/MM/DD (cho cả dạng có time phía sau)
  let m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (m) {
    const yyyy = m[1];
    const mm = String(m[2]).padStart(2, "0");
    const dd = String(m[3]).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  // 2) DD/MM/YYYY (VN) hoặc MM/DD/YYYY (US) -> heuristic
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    let a = parseInt(m[1], 10);
    let b = parseInt(m[2], 10);
    const yyyy = m[3];

    // Heuristic:
    // - nếu a > 12 => chắc chắn DD/MM
    // - nếu b > 12 => chắc chắn MM/DD
    // - nếu cả hai <= 12: ưu tiên kiểu VN = DD/MM
    let dd, mm;
    if (a > 12) { dd = a; mm = b; }
    else if (b > 12) { dd = b; mm = a; }
    else { dd = a; mm = b; }

    return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }

  return null;
}

function normalizeDate(v) {
  if (v === null || v === undefined || v === "") return null;

  // Excel serial number
  if (typeof v === "number" && Number.isFinite(v)) {
    const date = new Date((v - 25569) * 86400 * 1000);
    return date.toISOString().slice(0, 10);
  }

  // JS Date object
  if (v instanceof Date && !isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }

  // String
  const parsed = parseYMDFromString(v);
  if (parsed) return parsed;

  const d = dayjs(String(v));
  return d.isValid() ? d.format("YYYY-MM-DD") : null;
}

// ===========================
// SHIFT RESOLVER (hỗ trợ ca qua đêm + tên ca bất kỳ)
// ===========================
function normalizeHM(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

function vnTodayYMD(nowMs = Date.now()) {
  // cộng offset để “ép” thời gian sang VN, rồi lấy YYYY-MM-DD theo UTC string
  return new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function vnMinutesOfDay(nowMs = Date.now()) {
  const d = new Date(nowMs + VN_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function vnDateTimeMs(ymd, hm) {
  const dm = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = String(hm || "").match(/^(\d{2}):(\d{2})$/);
  if (!dm || !tm) return NaN;

  const Y = parseInt(dm[1], 10);
  const M = parseInt(dm[2], 10);
  const D = parseInt(dm[3], 10);
  const h = parseInt(tm[1], 10);
  const m = parseInt(tm[2], 10);

  // VN local time (UTC+7) => UTC = local - 7h
  return Date.UTC(Y, M - 1, D, h - 7, m, 0, 0);
}

function resolveCurrentShiftForUser(shifts, userId, nowObj) {
  const nowMs =
    typeof nowObj === "number"
      ? nowObj
      : nowObj && typeof nowObj.valueOf === "function"
        ? nowObj.valueOf()
        : Date.now();

  const todayVN = vnTodayYMD(nowMs);
  const yesterdayVN = vnTodayYMD(nowMs - ONE_DAY_MS);

  const candidates = (shifts || [])
    .filter((s) => String(s.employeeId) === String(userId))
    .map((s) => ({
      ...s,
      date: normalizeDate(s.date),
      startTime: normalizeHM(s.startTime),
      endTime: normalizeHM(s.endTime),
      shiftName: String(s.shiftName || "").trim(),
    }))
    // chỉ cần today + yesterday để bắt ca qua đêm
    .filter((s) => s.date === todayVN || s.date === yesterdayVN);

  const inRange = (s) => {
    if (!s.date || !s.startTime || !s.endTime) return false;

    const startMs = vnDateTimeMs(s.date, s.startTime);
    let endMs = vnDateTimeMs(s.date, s.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;

    // ca qua đêm
    if (endMs <= startMs) endMs += ONE_DAY_MS;

    return nowMs >= startMs && nowMs < endMs;
  };

  const matches = candidates.filter(inRange);
  if (matches.length) {
    matches.sort((a, b) => {
      const aStart = vnDateTimeMs(a.date, a.startTime || "00:00");
      const bStart = vnDateTimeMs(b.date, b.startTime || "00:00");
      return bStart - aStart;
    });
    return matches[0];
  }

  // Fallback: lấy ca đầu tiên của ngày VN hôm nay theo shiftOrder
  const todayShifts = candidates
    .filter((s) => s.date === todayVN)
    .sort((a, b) => shiftOrder(a) - shiftOrder(b));
  if (todayShifts.length) return todayShifts[0];

  // Fallback về hôm qua
  const yShifts = candidates
    .filter((s) => s.date === yesterdayVN)
    .sort((a, b) => shiftOrder(a) - shiftOrder(b));
  return yShifts[0] || null;
}

function getMyLinesFromSession(user) {
  const raw = String(user && (user.lines || user.line) || "").trim();
  if (!raw) return [];
  return raw
    .replace(/[.;]/g, ",")        // hỗ trợ 15.16 → 15,16
    .split(/[,\s;]+/)
    .map(x => x.trim())
    .filter(Boolean);
}

// ===========================
// TÌM CA KẾ TIẾP
// (Dựa theo shiftName, KHÔNG dùng shiftId số nữa)
// ===========================
function getUserRole(employeeId) {
  const rows = readSheet(USERS_XLSX, "users");
  const u = rows.find(r => String(r.id) === String(employeeId));
  if (!u) return null;
  return String(u.role || "").toLowerCase(); // "employee" / "supervisor"
}

function getUserLines(employeeId) {
  const rows = readSheet(USERS_XLSX, "users");
  const u = rows.find(r => String(r.id) === String(employeeId));
  if (!u) return [];

  const raw = String(u.lines || u.line || "").trim();
  if (!raw) return [];

  return raw
    .replace(/[.;]/g, ",")
    .split(/[,\s;]+/)
    .map(x => x.trim())
    .filter(Boolean);
}

// helper: parse "lines" cell robustly
function parseLineCell(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return [];

  // Case: "15.16" or "15.16.17" means multiple lines
  const looksLikeDotSeparatedNumbers =
    /^\d+(\.\d+)+$/.test(raw) && !/[,\s;]+/.test(raw);

  const normalized = looksLikeDotSeparatedNumbers
    ? raw.replace(/\./g, ",")
    : raw;

  return normalized
    .split(/[,\s;]+/)
    .map((x) => String(x).trim())
    .filter(Boolean);
}
function lineIntersects(lineCellOrArray, selectedLines) {
  const cell = Array.isArray(lineCellOrArray)
    ? lineCellOrArray.map(x => String(x).trim()).filter(Boolean)
    : parseLineCell(lineCellOrArray);

  if (!selectedLines || selectedLines.length === 0) return true;

  const setSel = new Set(
    selectedLines.map(x => String(x).trim()).filter(Boolean)
  );

  return cell.some(l => setSel.has(String(l)));
}

function normalizeLineList(list) {
  const set = Array.from(new Set(list.map(x => String(x).trim())));
  set.sort();
  return set;
}

function isAdminRole(role) {
  const r = String(role || "").trim().toLowerCase();
  return r === "admin" || r === "superadmin";
}

function safeReadSheet(file, sheet) {
  try {
    return readSheet(file, sheet) || [];
  } catch (e) {
    console.warn(`[safeReadSheet] ${file} / ${sheet}:`, e?.message || e);
    return [];
  }
}

function buildAdminManagedScope(user, userMap) {
  const scopedLines = normalizeLineList(getMyLinesFromSession(user));
  if (!scopedLines.length) {
    return {
      all: true,
      lines: [],
      employeeIds: [],
    };
  }

  const employeeIds = [];
  for (const [, u] of userMap.entries()) {
    const uid = String(u.id || "").trim();
    const role = String(u.role || "").trim().toLowerCase();
    if (!uid) continue;
    if (!["employee", "supervisor"].includes(role)) continue;

    if (lineIntersects(u.lines || [], scopedLines)) {
      employeeIds.push(uid);
    }
  }

  return {
    all: false,
    lines: scopedLines,
    employeeIds: Array.from(new Set(employeeIds)),
  };
}

function inAdminManagedScope({ line = "", employeeId = "" }, scope) {
  if (!scope || scope.all) return true;

  if (lineIntersects(line, scope.lines)) return true;

  const eid = String(employeeId || "").trim();
  if (eid && scope.employeeIds.includes(eid)) return true;

  return false;
}

function eventTs(v) {
  const s = String(v || "").trim();
  if (!s) return 0;

  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const ts = Date.parse(iso);
  if (!Number.isNaN(ts)) return ts;

  const d = normalizeDate(s);
  if (!d) return 0;

  const ts2 = Date.parse(d);
  return Number.isNaN(ts2) ? 0 : ts2;
}

async function buildAdminApprovalQueue({ user, userMap }) {
  const scope = buildAdminManagedScope(user, userMap);
  const items = [];

  // ===== RCFA chờ duyệt =====
  const rcfaRows = await readRcfaTrackingRows();
  rcfaRows.forEach((r, idx) => {
    const rawStatus = String(r.status || "").trim().toLowerCase();
    const status =
      rawStatus === "secondtime" || rawStatus === "second_time"
        ? "second time"
        : rawStatus;

    if (!["pending", "second time"].includes(status)) return;

    const line = String(r.line || "").trim();
    if (!inAdminManagedScope({ line }, scope)) return;

    const date = normalizeDate(r.date) || String(r.date || "").trim();
    const rcfaName = String(r.rcfaName || r.name || "").trim();
    const reason = String(r.reason || "").trim();

    const title =
      status === "second time" ? "RCFA chờ duyệt lại" : "RCFA chờ duyệt";

    const body =
      `${rcfaName ? `RCFA ${rcfaName}` : "Có RCFA"}`
      + (line ? ` - Line ${line}` : "")
      + (date ? ` - ngày ${date}` : "")
      + (reason ? `. Lý do RCFA: ${reason}` : "");

    items.push({
      id: `admin-rcfa-${String(r.id || idx).trim() || idx}`,
      title,
      body,
      createdAt: String(r.updatedAt || r.createdAt || r.date || "").trim(),
      read: false,
      meta: {
        type: "rcfa-pending-admin",
        line,
        date,
        status,
        rcfaName,
        reason,
        actionRequired: true,
      },
    });
  });

  // ===== Cải tiến chờ xác nhận / chờ duyệt =====
  const improveRows = await readImprovements();
  improveRows.forEach((r, idx) => {
    const status = String(r.status || "").trim().toLowerCase();

    // pending = chờ xác nhận
    // confirmed = đã xác nhận nhưng chưa approved => vẫn là hàng chờ admin xử lý
    if (!["pending", "confirmed"].includes(status)) return;

    const line = String(r.line || "").trim();
    const employeeId = String(r.employeeId || "").trim();

    if (!inAdminManagedScope({ line, employeeId }, scope)) return;

    const employeeName =
      userMap.get(employeeId)?.fullName ||
      String(r.employeeName || employeeId || "").trim();

    const code = String(r.code || r.maDeXuat || "").trim();
    const tenDeXuat = String(r.tenDeXuat || "").trim();

    const title =
      status === "confirmed"
        ? "Đề xuất cải tiến chờ duyệt"
        : "Đề xuất cải tiến chờ xác nhận";

    const body =
      `${employeeName || "Người dùng"} gửi đề xuất`
      + (code ? ` [${code}]` : "")
      + (tenDeXuat ? ` ${tenDeXuat}` : "")
      + (line ? ` - Line ${line}` : "");

    items.push({
      id: `admin-improve-${String(r.id || idx).trim() || idx}`,
      title,
      body,
      createdAt: String(r.updatedAt || r.createdAt || "").trim(),
      read: false,
      meta: {
        type: "improvement-pending-admin",
        improvementId: String(r.id || "").trim(),
        employeeId,
        employeeName,
        line,
        code,
        tenDeXuat,
        status,
        actionRequired: true,
      },
    });
  });

  items.sort((a, b) => {
    const ta = eventTs(a.createdAt);
    const tb = eventTs(b.createdAt);
    if (tb !== ta) return tb - ta;
    return String(b.id || "").localeCompare(String(a.id || ""));
  });

  return items.slice(0, 100);
}

function getSupervisorsForEmployee(empId) {
  const rows = readSheet(USERS_XLSX, "users");

  // Find employee row
  const emp = rows.find((r) => String(r.id) === String(empId));
  if (!emp) return [];

  const empLines = normalizeLineList(parseLineCell(emp.lines || emp.line || ""));
  if (!empLines.length) return [];

  const result = [];
  const seen = new Set();

  for (const r of rows) {
    const role = String(r.role || "").toLowerCase();
    if (role !== "supervisor") continue;

    const supId = String(r.id ?? "").trim();
    if (!supId) continue;

    // never include self
    if (supId === String(empId)) continue;

    const supLines = normalizeLineList(parseLineCell(r.lines || r.line || ""));
    if (!supLines.length) continue;

    // overlap?
    const overlap = supLines.some((l) => empLines.includes(String(l)));
    if (!overlap) continue;

    if (!seen.has(supId)) {
      seen.add(supId);
      result.push(r);
    }
  }

  return result;
}

function haveSameLineSet(empAId, empBId) {
  const a = normalizeLineList(getUserLines(empAId));
  const b = normalizeLineList(getUserLines(empBId));

  if (!a.length || !b.length) return false;
  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isEmployeeShift(row) {
  const role = getUserRole(row.employeeId);
  // Mặc định nếu không có role thì coi như employee
  return role !== "supervisor";
}

function findNextShift(employeeId, date, shiftName, shiftRows = []) {
  const rows = (shiftRows || [])
    .map(s => ({ ...s, date: normalizeDate(s.date) }))
    .filter(s => String(s.employeeId) === String(employeeId))
    .sort((a, b) =>
      a.date === b.date
        ? String(a.shiftName || "").localeCompare(String(b.shiftName || ""))
        : String(a.date || "").localeCompare(String(b.date || ""))
    );

  const index = rows.findIndex(
    r =>
      r.date === date &&
      String(r.shiftName || "").trim() === String(shiftName || "").trim()
  );

  if (index >= 0 && index < rows.length - 1) return rows[index + 1];
  return null;
}

// ===========================
// HELPER: GỬI PUSH
// ===========================
function pushToUser(employeeId, title, body) {
  sendPushToUserCommon(employeeId, {
    title,
    body,
    icon: "/public/icons/ems-logo.png",
    badge: "/public/icons/ems-logo.png",
  }).catch((err) => {
    console.error("[tasksController] pushToUser error:", err);
  });
}

function pushToEmployeeAndSupervisors(employeeId, title, body) {
  pushToUser(employeeId, title, body);

  const sups = getSupervisorsForEmployee(employeeId);
  sups.forEach((s) => {
    if (String(s.id) === String(employeeId)) return;
    pushToUser(s.id, title, body);
  });
}

async function loadReminderLog() {
  return shiftReminderRepo.loadReminderLog();
}

async function saveReminderLog(list) {
  return shiftReminderRepo.saveReminderLog(list);
}

function wasReminded(log, row) {
  return log.some(
    e =>
      String(e.employeeId) === String(row.employeeId) &&
      normalizeDate(e.date) === normalizeDate(row.date) &&
      String(e.shiftId || "").trim() === String(row.shiftId || "").trim()
  );
}

function markReminded(log, row) {
  log.push({
    employeeId: row.employeeId,
    date: row.date,
    shiftId: row.shiftId
  });
}

async function checkUpcomingShifts() {
  const nowMs = Date.now();
  const today = vnTodayYMD(nowMs);
  const nowMinutes = vnMinutesOfDay(nowMs);

  let rows = await _readTaskShiftRows();

  // chỉ lấy ca hôm nay của nhân viên (không phải supervisor)
  rows = rows.filter(r => isEmployeeShift(r) && r.date === today);

  if (!rows.length) return;

  const log = await loadReminderLog();
  let touched = false;

  rows.forEach(r => {
    const startStr = String(r.startTime || "").trim();
    if (!startStr) return;

    const [hh, mm] = startStr.split(":");
    const startMinutes = parseInt(hh, 10) * 60 + parseInt(mm || "0", 10);

    const diff = startMinutes - nowMinutes; // còn bao nhiêu phút tới giờ bắt đầu

    // 0 <= diff <= REMINDER_MINUTES → sắp tới ca
    if (diff >= 0 && diff <= REMINDER_MINUTES) {
      if (wasReminded(log, r)) return;

      const title = "⏰ Sắp tới giờ nhận ca";
      const body = `Ca ${r.shiftName} (line ${r.line}) bắt đầu lúc ${r.startTime} hôm nay.`;
      pushToEmployeeAndSupervisors(r.employeeId, title, body);
      markReminded(log, r);
      touched = true;
    }
  });

  if (touched) await saveReminderLog(log);
}

let reminderStarted = false;
function startShiftReminderJob() {
  if (reminderStarted) return;
  reminderStarted = true;

  console.log("[SHIFT-NOTIFY] Start reminder job...");

  // chạy ngay 1 lần khi khởi động
  checkUpcomingShifts().catch((err) => {
    console.error("[SHIFT-NOTIFY] checkUpcomingShifts error:", err);
  });

  // sau đó mỗi 1 phút kiểm tra lại
  setInterval(() => {
    checkUpcomingShifts().catch((err) => {
      console.error("[SHIFT-NOTIFY] checkUpcomingShifts interval error:", err);
    });
  }, 60 * 1000);
}

// ===========================
// POST /api/tasks/supervisor/add
// ===========================
async function addTasks(req, res) {
  try {
    const {
      date,
      shiftId,
      tasks,
      twoShifts,
      lines,
      employeeId,
      employeeIds,
      assignAllInShift
    } = req.body || {};

    const user = req.session.user;
    const shiftName = String(shiftId || "").trim();

    if (!date || !shiftName) {
      return res.status(400).json({ error: "Thiếu ngày hoặc ca." });
    }

    const cleanTasks = uniqueTaskTexts(tasks);
    if (!cleanTasks.length) {
      return res.status(400).json({ error: "Không có nhiệm vụ hợp lệ." });
    }

    const d = normalizeDate(date);
    const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

    const myLines = getMyLinesFromSession(user);
    if (!myLines.length) {
      return res.status(403).json({ error: "Bạn không có line nào được phân quyền." });
    }

    let effectiveLines = myLines;

    const selectedLines = (Array.isArray(lines) && lines.length)
      ? lines.map((x) => String(x).trim()).filter(Boolean)
      : [];

    if (selectedLines.length) {
      effectiveLines = myLines.filter((l) => selectedLines.includes(String(l)));
      if (!effectiveLines.length) {
        return res.status(400).json({ error: "Các line chọn không thuộc quyền giám sát." });
      }
    }

    const selectedEmpIds = (Array.isArray(employeeIds) ? employeeIds : [])
      .map((x) => String(x).trim())
      .filter(Boolean);

    const hasExplicitEmployeeTarget =
      selectedEmpIds.length > 0 || !!String(employeeId || "").trim();

    const allowAssignAll =
      assignAllInShift === true || String(assignAllInShift).toLowerCase() === "true";

    if (!hasExplicitEmployeeTarget && !allowAssignAll) {
      return res.status(400).json({
        error: "Thiếu employeeId hoặc employeeIds. Nếu muốn giao cho cả ca, hãy gửi assignAllInShift=true."
      });
    }

    const result = await withTasksLock(async () => {
      const allShifts = await _readTaskShiftRows();

      const usersRows = readSheet(USERS_XLSX, "users");
      const userLinesMap = new Map();
      usersRows.forEach((u) => {
        const id = String(u.id || "").trim();
        if (!id) return;
        userLinesMap.set(id, parseLineCell(u.lines || u.line || ""));
      });

      const getEmpLines = (empId) => userLinesMap.get(String(empId)) || [];

      function pickAssignedLine(empLines, effectiveLines, selectedLines, shiftLineCell) {
        if (selectedLines && selectedLines.length === 1) return String(selectedLines[0]);

        const setEff = new Set((effectiveLines || []).map((x) => String(x).trim()).filter(Boolean));
        const inter = (empLines || []).map(String).filter((x) => setEff.has(String(x)));
        if (inter.length) return String(inter.sort()[0]);

        const fromShift = parseLineCell(shiftLineCell);
        if (fromShift.length) return String(fromShift[0]);

        return String((effectiveLines && effectiveLines[0]) || "");
      }

      let targetShifts = allShifts.filter((s) => {
        if (s.date !== d) return false;
        if (String(s.shiftName || "").trim() !== shiftName) return false;

        const empLines = getEmpLines(s.employeeId);
        const okByUser = lineIntersects(empLines.join(","), effectiveLines);
        const okByShift = lineIntersects(s.line, effectiveLines);
        return okByUser || okByShift;
      });

      if (selectedEmpIds.length) {
        const setEmp = new Set(selectedEmpIds);
        targetShifts = targetShifts.filter((s) => setEmp.has(String(s.employeeId)));
        if (!targetShifts.length) {
          return {
            ok: false,
            code: 400,
            error: "Không tìm thấy các nhân viên đã chọn trong ca/ngày/line đã chọn."
          };
        }
      } else if (employeeId) {
        const empStr = String(employeeId).trim();
        targetShifts = targetShifts.filter((s) => String(s.employeeId) === empStr);
        if (!targetShifts.length) {
          return {
            ok: false,
            code: 400,
            error: "Nhân viên đã chọn không làm ca/ngày này trong các line đã chọn."
          };
        }
      }

      targetShifts = dedupeShiftTargets(targetShifts);

      if (!targetShifts.length) {
        return {
          ok: false,
          code: 400,
          error: "Không tìm thấy nhân viên nào làm ca này trong các line đã chọn."
        };
      }

      const rows = await _readTaskRows();
      const newRows = [];
      const notified = new Set();
      let added = 0;

      targetShifts.forEach((shiftRow) => {
        const empId = String(shiftRow.employeeId || "").trim();
        if (!empId) return;

        const empLines = getEmpLines(empId);
        const line = pickAssignedLine(empLines, effectiveLines, selectedLines, shiftRow.line);

        cleanTasks.forEach((text) => {
          const pushed = pushUniqueTask(
            rows,
            newRows,
            {
              employeeId: empId,
              line,
              date: d,
              shiftName,
              task: text
            },
            {
              createdAt: now,
              byId: user.id,
              carryToNext: false
            }
          );

          if (pushed) {
            added++;
            const notifyKey = `${empId}||${text.toLowerCase()}`;
            if (!notified.has(notifyKey)) {
              notified.add(notifyKey);
              pushToEmployeeAndSupervisors(
                empId,
                "📋 Nhiệm vụ mới",
                `Bạn vừa được giao nhiệm vụ: ${text}`
              );
            }
          }
        });

        if (twoShifts) {
          const nextShift = findNextShift(empId, d, shiftName, allShifts);
          if (!nextShift) return;

          const nextLine = pickAssignedLine(
            getEmpLines(nextShift.employeeId),
            effectiveLines,
            selectedLines,
            nextShift.line
          );

          cleanTasks.forEach((text) => {
            const pushed = pushUniqueTask(
              rows,
              newRows,
              {
                employeeId: nextShift.employeeId,
                line: nextLine,
                date: nextShift.date,
                shiftName: nextShift.shiftName,
                task: text
              },
              {
                createdAt: now,
                byId: user.id,
                carryToNext: false
              }
            );

            if (pushed) added++;
          });
        }
      });

      if (newRows.length) {
        rows.push(...newRows);
        await _writeTaskRows(rows);
      }

      return {
        ok: true,
        added,
        targetEmployees: Array.from(
          new Set(targetShifts.map((x) => String(x.employeeId || "").trim()))
        ).length
      };
    });

    if (!result.ok) {
      return res.status(result.code || 500).json({
        error: result.error || "Lỗi giao nhiệm vụ."
      });
    }

    return res.json(result);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Lỗi server" });
  }
}

async function buildEmployeeOpenHandoverTasks({ user, shifts, qDate, qShiftId, nowObj }) {
  const qDateNorm = normalizeDate(qDate);
  const qShiftIdNorm = String(qShiftId || "").trim();

  let current = null;

  if (qDateNorm && qShiftIdNorm) {
    current = shifts.find(
      (s) =>
        String(s.employeeId) === String(user.id) &&
        String(s.shiftId || "").trim() === qShiftIdNorm &&
        String(s.date) === qDateNorm
    );
  }

  if (!current) {
    current = resolveCurrentShiftForUser(shifts, user.id, nowObj || dayjs());
  }

  if (!current) return [];

  const currentDate = String(current.date || "");
  const currentShiftName = String(current.shiftName || "").trim();
  const currentLine = String(current.line || "").trim();
  const currentShiftOrd = shiftOrder(current);

  const all = (await _readTaskRows()).map((t, idx) => ({
    ...t,
    __idx: idx,
    date: normalizeDate(t.date),
    shiftName: String(t.shiftName || "").trim(),
    line: String(t.line || "").trim(),
    task: normalizeTaskText(t.task)
  }));

  const isActive = (t) =>
    String(t.isCancelled || "").toUpperCase() !== "TRUE";

  const isDone = (t) =>
    String(t.isDone || "").toUpperCase() === "TRUE";

  const sameEmp = (t) =>
    String(t.employeeId || "").trim() === String(user.id);

  const sameLine = (t) =>
    !currentLine || String(t.line || "").trim() === currentLine;

  const shiftOrdOf = (name) =>
    shiftOrder({ shiftName: String(name || "").trim() });

  const createdTs = (t) => {
    const s = String(t.createdAt || "").trim();
    if (!s) return 0;
    const iso = s.includes("T") ? s : s.replace(" ", "T");
    const ts = Date.parse(iso);
    return Number.isNaN(ts) ? 0 : ts;
  };

  const compareTaskOrder = (a, b) => {
    const da = String(a?.date || "");
    const db = String(b?.date || "");
    if (da !== db) return da.localeCompare(db);

    const sa = shiftOrdOf(a?.shiftName);
    const sb = shiftOrdOf(b?.shiftName);
    if (sa !== sb) return sa - sb;

    const ta = createdTs(a);
    const tb = createdTs(b);
    if (ta !== tb) return ta - tb;

    return Number(a?.__idx || 0) - Number(b?.__idx || 0);
  };

  const isOnOrBeforeCurrent = (t) => {
    const d = String(t.date || "");
    if (!d) return false;
    if (d < currentDate) return true;
    if (d > currentDate) return false;
    return shiftOrdOf(t.shiftName) <= currentShiftOrd;
  };

  const makeKey = (t) =>
    `${String(t.line || "").trim()}||${normalizeTaskText(t.task).toLowerCase()}`;

  const relevant = all.filter(
    (t) =>
      sameEmp(t) &&
      sameLine(t) &&
      isActive(t) &&
      isOnOrBeforeCurrent(t) &&
      normalizeTaskText(t.task)
  );

  const latestByKey = new Map();

  for (const t of relevant) {
    const k = makeKey(t);
    const prev = latestByKey.get(k);
    if (!prev || compareTaskOrder(t, prev) > 0) {
      latestByKey.set(k, t);
    }
  }

  const currentTasks = [];
  const olderToShow = [];

  for (const t of latestByKey.values()) {
    if (isDone(t)) continue;

    const isCurrentShiftTask =
      String(t.date || "") === currentDate &&
      String(t.shiftName || "").trim() === currentShiftName;

    if (isCurrentShiftTask) currentTasks.push(t);
    else olderToShow.push(t);
  }

  olderToShow.sort((a, b) => compareTaskOrder(b, a));

  currentTasks.sort((a, b) => {
    const ac = String(a.carryToNext || "").toUpperCase() === "TRUE" ? 1 : 0;
    const bc = String(b.carryToNext || "").toUpperCase() === "TRUE" ? 1 : 0;
    if (bc !== ac) return bc - ac;
    return compareTaskOrder(a, b);
  });

  return [...olderToShow, ...currentTasks];
}

// ===========================
// GET /api/employee/tasks/current
// ===========================
async function getCurrentTasks(req, res) {
  try {
    const user = req.session.user;
    const now = dayjs();

    const shifts = await _readTaskShiftRows();

    const current = resolveCurrentShiftForUser(shifts, user.id, now);
    if (!current) return res.json({ tasks: [] });

    const targetDate = String(current.date);
    const currentShiftName = String(current.shiftName || "").trim();

    const all = (await _readTaskRows()).map((t, idx) => ({
      ...t,
      __idx: idx,
      date: normalizeDate(t.date),
      shiftName: String(t.shiftName || "").trim(),
      line: String(t.line || "").trim(),
      task: normalizeTaskText(t.task)
    }));

    const createdTs = (t) => {
      const s = String(t.createdAt || "").trim();
      if (!s) return 0;
      const iso = s.includes("T") ? s : s.replace(" ", "T");
      const ts = Date.parse(iso);
      return Number.isNaN(ts) ? 0 : ts;
    };

    const sameShiftOpen = all.filter((t) => {
      const empOk = String(t.employeeId || "").trim() === String(user.id);
      const dateOk = String(t.date || "") === targetDate;
      const shiftOk = String(t.shiftName || "").trim() === currentShiftName;
      const taskOk = !!normalizeTaskText(t.task);
      const doneOk = String(t.isDone || "").toUpperCase() !== "TRUE";
      const cancelOk = String(t.isCancelled || "").toUpperCase() !== "TRUE";

      return empOk && dateOk && shiftOk && taskOk && doneOk && cancelOk;
    });

    const deduped = [];
    const seen = new Set();

    [...sameShiftOpen]
      .sort((a, b) => {
        const ta = createdTs(a);
        const tb = createdTs(b);
        if (tb !== ta) return tb - ta;
        return Number(b.__idx || 0) - Number(a.__idx || 0);
      })
      .forEach((t) => {
        const key = `${String(t.line || "").trim()}||${normalizeTaskText(t.task).toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        deduped.push(t);
      });

    const carry = deduped.filter((t) => String(t.carryToNext || "").toUpperCase() === "TRUE");
    const normal = deduped.filter((t) => String(t.carryToNext || "").toUpperCase() !== "TRUE");

    return res.json({ tasks: [...carry, ...normal] });

  } catch (err) {
    console.error(err);
    return res.json({ tasks: [] });
  }
}

// ===========================
// GET /api/employee/tasks/handover
// ✅ FIX: ưu tiên ca do FE truyền (date + shiftId)
// ===========================
async function getTasksForHandover(req, res) {
  try {
    const user = req.session.user;

    const shifts = await _readTaskShiftRows();

    const tasks = await buildEmployeeOpenHandoverTasks({
      user,
      shifts,
      qDate: req.query.date,
      qShiftId: req.query.shiftId,
      nowObj: dayjs(),
    });

    return res.json(tasks);
  } catch (err) {
    console.error("getTasksForHandover error:", err);
    return res.json([]);
  }
}

// ===========================
// POST /api/employee/tasks/update
// ✅ FIX: ưu tiên ca do FE truyền (date + shiftId) để carry không bị sai ca
// ===========================
async function updateTaskStates(req, res) {
  try {
    const { taskStates } = req.body;
    const user = req.session.user;

    const result = await withTasksLock(async () => {
      const rows = await _readTaskRows();

      const shifts = await _readTaskShiftRows();

      const nowObj = dayjs();

      const bDate = normalizeDate(req.body.date);
      const bShiftId = String(req.body.shiftId || "").trim();

      let currentShift = null;

      if (bDate && bShiftId) {
        currentShift = shifts.find(s =>
          String(s.employeeId) === String(user.id) &&
          String(s.shiftId || "").trim() === bShiftId &&
          String(s.date) === bDate
        );
      }

      if (!currentShift) {
        currentShift = resolveCurrentShiftForUser(shifts, user.id, nowObj);
      }

      let nextShift = null;
      if (currentShift) {
        nextShift = findNextShiftOnLine(
          currentShift.line,
          currentShift.date,
          currentShift.shiftName,
          shifts
        );
      }

      const nowStr = nowObj.format("YYYY-MM-DD HH:mm:ss");
      let changed = false;
      const newRows = [];

      (taskStates || []).forEach(ts => {
        const r = rows.find(x => String(x.id) === String(ts.id));
        if (!r) return;
        if (String(r.isCancelled).toUpperCase() === "TRUE") return;

        const nextDone = ts.isDone ? "TRUE" : "FALSE";
        if (String(r.isDone || "") !== nextDone) {
          r.isDone = nextDone;
          changed = true;
        }

        if (
          !ts.isDone &&
          nextShift &&
          currentShift &&
          String(r.employeeId) === String(user.id) &&
          normalizeDate(r.date) === currentShift.date &&
          String(r.shiftName || "").trim() === String(currentShift.shiftName || "").trim()
        ) {
          const candidate = {
            employeeId: nextShift.employeeId,
            line: nextShift.line,
            date: nextShift.date,
            shiftName: nextShift.shiftName,
            task: r.task,
          };

          const exists = rows.some((x) => sameTaskFingerprint(x, candidate)) ||
            newRows.some((x) => sameTaskFingerprint(x, candidate));

          if (!exists) {
            newRows.push({
              id: uuidv4(),
              employeeId: nextShift.employeeId,
              line: nextShift.line,
              date: nextShift.date,
              shiftName: nextShift.shiftName,
              task: r.task,
              isDone: "FALSE",
              createdAt: nowStr,
              byId: user.id,
              carryToNext: "TRUE",
              isCancelled: "FALSE"
            });
            changed = true;
          }
        }
      });

      if (newRows.length) rows.push(...newRows);
      if (changed) await _writeTaskRows(rows);

      return { ok: true, changed, added: newRows.length };
    });

    return res.json(result);

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Lỗi server" });
  }
}

async function finalizeEmployeeHandoverTasks(req, res) {
  try {
    const user = req.session.user;
    const { date, shiftId, taskStates, handoverTasks } = req.body || {};

    const d = normalizeDate(date);
    const sid = String(shiftId || "").trim();

    if (!d || !sid) {
      return res.status(400).json({
        ok: false,
        message: "Thiếu date hoặc shiftId."
      });
    }

    const result = await withTasksLock(async () => {
      const rows = await _readTaskRows();

      const shifts = await _readTaskShiftRows();

      const currentShift =
        shifts.find((s) =>
          String(s.employeeId) === String(user.id) &&
          String(s.shiftId || "").trim() === sid &&
          String(s.date || "").trim() === d
        ) ||
        resolveCurrentShiftForUser(shifts, user.id, dayjs());

      if (!currentShift) {
        return {
          ok: false,
          code: 400,
          message: "Không tìm thấy ca hiện tại để bàn giao."
        };
      }

      if (
        String(currentShift.shiftId || "").trim() !== sid ||
        String(currentShift.date || "").trim() !== d
      ) {
        return {
          ok: false,
          code: 400,
          message: "Ca giao không khớp dữ liệu hiện tại. Hãy tải lại trang và thử lại."
        };
      }

      const nextShift = findNextShiftOnLine(
        currentShift.line,
        currentShift.date,
        currentShift.shiftName,
        shifts
      );

      const nowStr = dayjs().format("YYYY-MM-DD HH:mm:ss");
      const newRows = [];
      let changed = false;
      let updatedCount = 0;
      let carriedCount = 0;
      let addedHandoverCount = 0;

      const states = Array.isArray(taskStates) ? taskStates : [];
      const manualTasks = Array.isArray(handoverTasks)
        ? handoverTasks.map((x) => String(x || "").trim()).filter(Boolean)
        : [];

      for (const ts of states) {
        const row = rows.find((x) => String(x.id) === String(ts.id || ""));
        if (!row) continue;
        if (String(row.isCancelled || "").toUpperCase() === "TRUE") continue;

        if (String(row.employeeId || "").trim() !== String(user.id)) {
          continue;
        }

        const nextDone = ts.isDone ? "TRUE" : "FALSE";
        if (String(row.isDone || "").toUpperCase() !== nextDone) {
          row.isDone = nextDone;
          changed = true;
          updatedCount++;
        }

        if (
          nextDone === "FALSE" &&
          nextShift &&
          normalizeDate(row.date) === currentShift.date &&
          String(row.shiftName || "").trim() === String(currentShift.shiftName || "").trim()
        ) {
          const pushed = pushUniqueTask(
            rows,
            newRows,
            {
              employeeId: nextShift.employeeId,
              line: nextShift.line,
              date: nextShift.date,
              shiftName: nextShift.shiftName,
              task: row.task
            },
            {
              createdAt: nowStr,
              byId: user.id,
              carryToNext: true
            }
          );

          if (pushed) {
            carriedCount++;
            changed = true;
          }
        }
      }

      if (!nextShift && manualTasks.length) {
        return {
          ok: false,
          code: 400,
          message: "Không tìm thấy ca sau để nhận bàn giao nhiệm vụ."
        };
      }

      for (const text of manualTasks) {
        const pushed = pushUniqueTask(
          rows,
          newRows,
          {
            employeeId: nextShift.employeeId,
            line: nextShift.line,
            date: nextShift.date,
            shiftName: nextShift.shiftName,
            task: text
          },
          {
            createdAt: nowStr,
            byId: user.id,
            carryToNext: false
          }
        );

        if (pushed) {
          addedHandoverCount++;
          changed = true;
        }
      }

      if (newRows.length) {
        rows.push(...newRows);
      }

      if (changed) {
        await _writeTaskRows(rows);
      }

      return {
        ok: true,
        updatedCount,
        carriedCount,
        addedHandoverCount,
        nextShift: nextShift
          ? {
            employeeId: nextShift.employeeId,
            line: nextShift.line,
            date: nextShift.date,
            shiftName: nextShift.shiftName
          }
          : null
      };
    });

    if (!result.ok) {
      return res.status(result.code || 500).json(result);
    }

    return res.json(result);
  } catch (err) {
    console.error("finalizeEmployeeHandoverTasks error:", err);
    return res.status(500).json({
      ok: false,
      message: "Lỗi hoàn tất nhiệm vụ giao ca."
    });
  }
}

// ===========================
// POST /api/tasks/supervisor/cancel
// ===========================
async function cancelSupervisorTasks(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLinesFromSession(user);
    const { ids, reason } = req.body || {};

    const idList = Array.isArray(ids)
      ? ids.map(x => String(x).trim()).filter(Boolean)
      : [];

    if (!idList.length) {
      return res.status(400).json({ error: "Thiếu danh sách nhiệm vụ cần hủy." });
    }

    const rows = await _readTaskRows();
    const now = dayjs().format("YYYY-MM-DD HH:mm:ss");
    let changed = 0;

    idList.forEach(id => {
      const r = rows.find(x => String(x.id) === String(id));
      if (!r) return;

      const line = String(r.line || "").trim();

      // Quyền hủy: ưu tiên theo line thuộc quyền giám sát;
      // nếu task không có line thì fallback theo byId (người tạo)
      const canByLine = line && lineIntersects(line, myLines);
      const canByOwner = !line && String(r.byId || "") === String(user.id);

      if (!canByLine && !canByOwner) return;

      r.isCancelled = "TRUE";
      r.cancelledAt = now;
      r.cancelledBy = user.id;
      r.cancelReason = String(reason || "").trim();

      changed++;
    });

    if (!changed) {
      return res.status(400).json({
        error: "Không có nhiệm vụ nào được hủy (không tìm thấy hoặc không thuộc quyền)."
      });
    }

    await _writeTaskRows(rows);
    return res.json({ ok: true, changed });

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Lỗi huỷ nhiệm vụ" });
  }
}

// ===========================
// GET /api/tasks/supervisor/history
// ===========================
async function getSupervisorTaskHistory(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLinesFromSession(user);

    const rows = (await _readTaskRows()).map(r => ({
      ...r,
      date: normalizeDate(r.date)
    }));

    const items = rows
      .filter(t => lineIntersects(t.line, myLines))
      .sort((a, b) =>
        a.date === b.date
          ? String(a.employeeId).localeCompare(String(b.employeeId))
          : b.date.localeCompare(a.date)
      );

    res.json({ items });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi tải lịch sử nhiệm vụ" });
  }
}

// ===========================
// ✅ FIX: findNextShiftOnLine bỏ haveSameLineSet, chỉ cần cùng line
// ===========================
function findNextShiftOnLine(line, date, shiftName, shiftRows = []) {
  const rowsAll = (shiftRows || [])
    .map(s => ({ ...s, date: normalizeDate(s.date) }));

  // Tìm ca hiện tại đúng line + ngày + tên ca
  const current = rowsAll.find(
    r =>
      r.date === date &&
      String(r.line) === String(line) &&
      String(r.shiftName).trim() === String(shiftName).trim()
  );
  if (!current) return null;

  const curOrder = shiftOrder(current);

  // Rule cũ: tách ra baseCanHandover (giữ nguyên)
  function baseCanHandover(currentShift, targetShift) {
    const curId = String(currentShift.shiftId || "").trim().toUpperCase();
    const targetId = String(targetShift.shiftId || "").trim().toUpperCase();

    // Rule cũ: SX1 / X1/1 / X1/2 KHÔNG giao cho HC1
    if (["SX1", "X1/1", "X1/2"].includes(curId) && targetId === "HC1") {
      return false;
    }

    const curGroup = getShiftGroup(curId);      // "HC" / "SXV" / ...
    const tgtGroup = getShiftGroup(targetId);

    // Rule mới: chỉ các ca SX/Vệ sinh có giờ bắt đầu > giờ kết thúc ca HC (cùng ngày)
    if (curGroup === "HC" && tgtGroup === "SXV") {
      const curMeta = getShiftMeta(curId);
      const tgtMeta = getShiftMeta(targetId);
      if (!curMeta || !curMeta.endTime || !tgtMeta || !tgtMeta.startTime) {
        return false;
      }

      const hcEnd = timeToMinutes(curMeta.endTime);
      const sxStart = timeToMinutes(tgtMeta.startTime);

      if (currentShift.date === targetShift.date) {
        return sxStart > hcEnd;
      }

      // khác ngày thì cho phép (HC ngày trước → SX ngày sau)
      return true;
    }

    return true;
  }

  // ✅ FIX: chỉ cần cùng line + là ca employee + thỏa baseCanHandover
  function canHandoverTo(targetShift) {
    if (!isEmployeeShift(targetShift)) return false;
    if (String(targetShift.line) !== String(current.line)) return false;
    return baseCanHandover(current, targetShift);
  }

  // 1) Ca sau CÙNG NGÀY
  const sameDayLater = rowsAll
    .filter(r => {
      if (r.date !== current.date) return false;
      if (shiftOrder(r) <= curOrder) return false;
      return canHandoverTo(r);
    })
    .sort((a, b) => shiftOrder(a) - shiftOrder(b));

  if (sameDayLater.length > 0) {
    return sameDayLater[0];
  }

  // 2) Nếu không còn ca nào cùng ngày → tìm ngày TIẾP THEO
  const futureDates = [...new Set(
    rowsAll
      .filter(r => {
        if (r.date <= current.date) return false;
        return canHandoverTo(r);
      })
      .map(r => r.date)
  )].sort();

  if (!futureDates.length) return null;

  const nextDate = futureDates[0];

  const nextDayShifts = rowsAll
    .filter(r => {
      if (r.date !== nextDate) return false;
      return canHandoverTo(r);
    })
    .sort((a, b) => shiftOrder(a) - shiftOrder(b));

  return nextDayShifts[0] || null;
}

async function addHandoverTasks(req, res) {
  try {
    const user = req.session.user;
    const { date, shiftId, tasks } = req.body;

    if (!tasks || !Array.isArray(tasks) || tasks.length === 0) {
      return res.json({ ok: true });
    }

    const d = normalizeDate(date);
    if (!d) {
      return res.status(400).json({ ok: false, message: "Ngày không hợp lệ." });
    }

    const shiftRows = await _readTaskShiftRows();

    const currentShift = shiftRows.find(
      r =>
        String(r.employeeId) === String(user.id) &&
        String(r.shiftId) === String(shiftId) &&
        r.date === d
    );

    if (!currentShift) {
      return res
        .status(400)
        .json({ ok: false, message: "Không tìm thấy ca hiện tại để bàn giao." });
    }

    const nextShift = findNextShiftOnLine(
      currentShift.line,
      currentShift.date,
      currentShift.shiftName,
      shiftRows
    );

    if (!nextShift) {
      return res
        .status(400)
        .json({ ok: false, message: "Không tìm thấy ca sau để nhận bàn giao." });
    }

    const result = await withTasksLock(async () => {
      const rows = await _readTaskRows();
      const now = dayjs().format("YYYY-MM-DD HH:mm:ss");
      let added = 0;

      tasks
        .map(t => String(t || "").trim())
        .filter(t => t.length > 0)
        .forEach(text => {
          const candidate = {
            employeeId: nextShift.employeeId,
            line: nextShift.line,
            date: nextShift.date,
            shiftName: nextShift.shiftName,
            task: text,
          };

          const exists = rows.some((x) => sameTaskFingerprint(x, candidate));
          if (exists) return;

          rows.push({
            id: uuidv4(),
            employeeId: nextShift.employeeId,
            line: nextShift.line,
            date: nextShift.date,
            shiftName: nextShift.shiftName,
            task: text,
            isDone: "FALSE",
            createdAt: now,
            byId: user.id,
            carryToNext: "FALSE",
            isCancelled: "FALSE"
          });
          added++;
        });

      if (added > 0) await _writeTaskRows(rows);
      return { ok: true, added };
    });

    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Lỗi tạo nhiệm vụ bàn giao." });
  }
}

// ===========================
// GET /api/tasks/notifications
// - employee  : xem task của chính mình
// - supervisor: xem task của các line mình quản lý
// - admin     : xem toàn bộ
// ===========================
async function getTaskNotifications(req, res) {
  try {
    const user = req.session.user || {};
    const role = String(user.role || "").toLowerCase();
    const myLines = getMyLinesFromSession(user);

    const users = readSheet(USERS_XLSX, "users");
    const userMap = new Map();
    users.forEach(u => {
      const id = String(u.id || "").trim();
      if (!id) return;
      userMap.set(id, {
        id,
        fullName: String(u.fullName || u.name || u.username || id).trim(),
        role: String(u.role || "").trim(),
        lines: parseLineCell(u.lines || u.line || "")
      });
    });

    const rows = (await _readTaskRows()).map(r => {
      const employeeId = String(r.employeeId || "").trim();
      const byId = String(r.byId || "").trim();
      const employee = userMap.get(employeeId);
      const creator = userMap.get(byId);

      const isDone = String(r.isDone || "").toUpperCase() === "TRUE";
      const isCancelled = String(r.isCancelled || "").toUpperCase() === "TRUE";
      const isPending = !isDone && !isCancelled;

      return {
        id: String(r.id || "").trim(),
        employeeId,
        employeeName: employee?.fullName || employeeId || "",
        employeeRole: employee?.role || "",
        byId,
        byName: creator?.fullName || byId || "",
        line: String(r.line || "").trim(),
        date: normalizeDate(r.date),
        shiftName: String(r.shiftName || "").trim(),
        task: String(r.task || "").trim(),
        isDone: isDone ? "TRUE" : "FALSE",
        isCancelled: isCancelled ? "TRUE" : "FALSE",
        isPending,
        createdAt: String(r.createdAt || "").trim(),
        carryToNext: String(r.carryToNext || "").toUpperCase() === "TRUE" ? "TRUE" : "FALSE",
        cancelledAt: String(r.cancelledAt || "").trim(),
        cancelledBy: String(r.cancelledBy || "").trim(),
        cancelReason: String(r.cancelReason || "").trim(),
      };
    });

    let visible = [];
    let employeeOpenItems = [];

    const adminScope = isAdminRole(role)
      ? buildAdminManagedScope(user, userMap)
      : null;

    if (isAdminRole(role)) {
      visible = rows.filter((t) =>
        inAdminManagedScope(
          { line: t.line, employeeId: t.employeeId },
          adminScope
        )
      );
    } else if (role === "employee") {
      // employee popup phải giống tab giao ca:
      // chỉ hiển thị đúng danh sách task đang mở theo logic giao ca
      const shifts = await _readTaskShiftRows();

      employeeOpenItems = await buildEmployeeOpenHandoverTasks({
        user,
        shifts,
        nowObj: dayjs(),
      }).map((t) => {
        const employeeId = String(t.employeeId || "").trim();
        const byId = String(t.byId || "").trim();
        const employee = userMap.get(employeeId);
        const creator = userMap.get(byId);

        return {
          id: String(t.id || "").trim(),
          employeeId,
          employeeName: employee?.fullName || employeeId || "",
          employeeRole: employee?.role || "",
          byId,
          byName: creator?.fullName || byId || "",
          line: String(t.line || "").trim(),
          date: normalizeDate(t.date),
          shiftName: String(t.shiftName || "").trim(),
          task: String(t.task || "").trim(),
          isDone: "FALSE",
          isCancelled: "FALSE",
          isPending: true,
          createdAt: String(t.createdAt || "").trim(),
          carryToNext: String(t.carryToNext || "").toUpperCase() === "TRUE" ? "TRUE" : "FALSE",
          cancelledAt: "",
          cancelledBy: "",
          cancelReason: "",
        };
      });

      visible = employeeOpenItems;
    } else {
      // supervisor: xem task trong các line mình quản lý
      visible = rows.filter((t) => {
        const empLines = userMap.get(String(t.employeeId || "").trim())?.lines || [];
        return lineIntersects(t.line, myLines) || lineIntersects(empLines, myLines);
      });
    }

    function taskTs(t) {
      const c = String(t.createdAt || "").trim();
      if (c) {
        const iso = c.includes("T") ? c : c.replace(" ", "T");
        const ts = Date.parse(iso);
        if (!Number.isNaN(ts)) return ts;
      }
      const d = String(t.date || "").trim();
      const ts2 = Date.parse(d);
      return Number.isNaN(ts2) ? 0 : ts2;
    }

    visible.sort((a, b) => {
      const ta = taskTs(a);
      const tb = taskTs(b);
      if (tb !== ta) return tb - ta;
      return String(b.id || "").localeCompare(String(a.id || ""));
    });

    const total = visible.length;
    const pending = visible.filter(x => x.isPending).length;
    const done = visible.filter(x => x.isDone === "TRUE").length;
    const cancelled = visible.filter(x => x.isCancelled === "TRUE").length;

    const groupedMap = new Map();
    for (const t of visible) {
      const key = String(t.employeeId || "");
      if (!groupedMap.has(key)) {
        groupedMap.set(key, {
          employeeId: t.employeeId,
          employeeName: t.employeeName,
          total: 0,
          pending: 0,
          done: 0,
          cancelled: 0,
          latestCreatedAt: t.createdAt || "",
          latestTask: t.task || "",
          latestLine: t.line || "",
          latestShiftName: t.shiftName || "",
        });
      }

      const g = groupedMap.get(key);
      g.total += 1;
      if (t.isPending) g.pending += 1;
      else if (t.isDone === "TRUE") g.done += 1;
      else if (t.isCancelled === "TRUE") g.cancelled += 1;

      if (!g.latestCreatedAt || taskTs(t) > taskTs({ createdAt: g.latestCreatedAt })) {
        g.latestCreatedAt = t.createdAt || "";
        g.latestTask = t.task || "";
        g.latestLine = t.line || "";
        g.latestShiftName = t.shiftName || "";
      }
    }

    const grouped = Array.from(groupedMap.values()).sort((a, b) => {
      if (b.pending !== a.pending) return b.pending - a.pending;
      if (b.total !== a.total) return b.total - a.total;
      return String(a.employeeName || "").localeCompare(String(b.employeeName || ""));
    });

    let shiftItems = [];
    let shiftAlerts = 0;

    if (role === "employee") {
      const nowMs = Date.now();
      const today = vnTodayYMD(nowMs);
      const tomorrow = vnTodayYMD(nowMs + ONE_DAY_MS);

      shiftItems = (await _readTaskShiftRows())
        .map((s) => ({
          employeeId: String(s.employeeId || "").trim(),
          date: normalizeDate(s.date),
          line: String(s.line || "").trim(),
          shiftName: String(s.shiftName || s.shiftId || "").trim(),
          startTime: normalizeHM(s.startTime),
          endTime: normalizeHM(s.endTime),
        }))
        .filter((s) =>
          String(s.employeeId) === String(user.id) &&
          (s.date === today || s.date === tomorrow)
        )
        .map((s) => {
          const startMs = s.date && s.startTime ? vnDateTimeMs(s.date, s.startTime) : NaN;
          let endMs = s.date && s.endTime ? vnDateTimeMs(s.date, s.endTime) : NaN;

          if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
            endMs += ONE_DAY_MS;
          }

          let status = "upcoming";
          let title = `Ca ${s.shiftName || ""}`.trim();
          let message = `Bạn có ca ${s.shiftName || ""} vào ${s.startTime || "--:--"} - ${s.endTime || "--:--"}.`;

          if (s.date === tomorrow) {
            status = "tomorrow";
            message = `Ca ngày mai của bạn bắt đầu lúc ${s.startTime || "--:--"}.`;
          } else if (
            Number.isFinite(startMs) &&
            nowMs >= startMs &&
            (!Number.isFinite(endMs) || nowMs < endMs)
          ) {
            status = "in-progress";
            message = `Bạn đang trong ca ${s.shiftName || ""}.`;
          } else if (Number.isFinite(endMs) && nowMs >= endMs) {
            status = "ended";
            message = `Ca ${s.shiftName || ""} hôm nay đã kết thúc.`;
          } else {
            status = "upcoming";
            message = `Sắp tới giờ vào ca ${s.shiftName || ""} lúc ${s.startTime || "--:--"}.`;
          }

          return {
            ...s,
            status,
            title,
            message,
            startTs: Number.isFinite(startMs) ? startMs : 0,
          };
        })
        .sort((a, b) => a.startTs - b.startTs)
        .slice(0, 8);

      shiftAlerts = shiftItems.filter(
        (s) => s.status === "upcoming" || s.status === "in-progress" || s.status === "tomorrow"
      ).length;
    }
    const storedEventItems = (await getNotificationsForUser(user.id, { limit: 100 }))
      .map((n) => ({
        id: String(n.id || "").trim(),
        title: String(n.title || "").trim(),
        body: String(n.body || "").trim(),
        createdAt: String(n.createdAt || "").trim(),
        read: !!n.read,
        meta: n.meta || {},
      }));

const adminPendingItems = isAdminRole(role)
  ? await buildAdminApprovalQueue({ user, userMap })
  : [];

    // Admin không cần giữ notification submitted tĩnh nữa,
    // vì hàng chờ duyệt đã được dựng từ dữ liệu thật để tránh trùng.
    const filteredStoredItems = isAdminRole(role)
      ? storedEventItems.filter((x) => {
        const t = String(x?.meta?.type || "").trim().toLowerCase();
        return t !== "improvement-submitted";
      })
      : storedEventItems;

    const eventItems = [...adminPendingItems, ...filteredStoredItems]
      .sort((a, b) => {
        const ta = eventTs(a.createdAt);
        const tb = eventTs(b.createdAt);
        if (tb !== ta) return tb - ta;
        return String(b.id || "").localeCompare(String(a.id || ""));
      })
      .slice(0, 100);

    const eventUnreadCount = eventItems.filter((x) => !x.read).length;
    return res.json({
      ok: true,
      role,
      summary: {
        total,
        pending,
        done,
        cancelled,
        people: isAdminRole(role) ? grouped.length : (visible.length ? 1 : 0),
        shiftAlerts,
        eventCount: eventItems.length,
        eventUnreadCount,
        badgeCount: pending + shiftAlerts + eventUnreadCount
      },
      grouped: isAdminRole(role) ? grouped : [],
      shiftItems,
      eventItems,
      items: visible.slice(0, 250)
    });
  } catch (err) {
    console.error("getTaskNotifications error:", err);
    return res.status(500).json({ ok: false, error: "Lỗi tải thông báo nhiệm vụ" });
  }
}

module.exports = {
  addTasks,
  getCurrentTasks,
  getTasksForHandover,
  updateTaskStates,
  getSupervisorTaskHistory,
  addHandoverTasks,
  finalizeEmployeeHandoverTasks,
  startShiftReminderJob,
  cancelSupervisorTasks,
  getTaskNotifications
};