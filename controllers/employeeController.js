// controllers/employeeController.js

// =======================
// INITIAL / IMPORTS
// =======================
const path = require("path");
const dayjs = require("dayjs");
const isSameOrAfter = require("dayjs/plugin/isSameOrAfter");
const isSameOrBefore = require("dayjs/plugin/isSameOrBefore");
const { v4: uuidv4 } = require("uuid");
const fs = require("fs");
const ExcelJS = require("exceljs");

const { readSheet, writeSheet } = require("../utils/excel");
const { shiftOrder, timeToMinutes, getShiftMeta, getShiftGroup } = require("../utils/shiftMaster");
const {
  readShifts,
  writeShifts,
  readShiftMaster,
} = require("../repositories/shiftRepo");
const {
  readCheckins,
  writeCheckins,
} = require("../repositories/checkinRepo");
const {
  readHandovers,
  writeHandovers,
} = require("../repositories/handoverRepo");
const {
  readTasks,
} = require("../repositories/taskRepo");
const {
  readImprovements,
  writeImprovements,
} = require("../repositories/improvementRepo");
const {
  readPmSheetRows,
  writePmSheetRows,
} = require("../repositories/pmPrRepo");

dayjs.extend(isSameOrAfter);
dayjs.extend(isSameOrBefore);

// =======================
// FILE PATHS
// =======================
const SHIFTS_XLSX = path.join(__dirname, "..", "data", "shifts.xlsx");
const HANDOVERS_XLSX = path.join(__dirname, "..", "data", "handovers.xlsx");
const CHECKINS_XLSX = path.join(__dirname, "..", "data", "checkins.xlsx");
const USERS_XLSX = path.join(__dirname, "..", "data", "users.xlsx");
const TASKS_XLSX = path.join(__dirname, "..", "data", "tasks.xlsx");

// =======================
// IMPROVEMENTS (Đề xuất cải tiến)
// =======================
const IMPROVEMENTS_XLSX = path.join(__dirname, "..", "data", "improvements.xlsx");
const IMPROVEMENTS_DIR = path.join(__dirname, "..", "data", "improvements_files"); // file excel đề xuất
const IMPROVE_UPLOAD_DIR = path.join(IMPROVEMENTS_DIR, "improve_uploads");         // ảnh upload đề xuất
const IMPROVE_UPLOAD_WEB_PREFIX = "/uploads/improve_uploads";
const IMPROVE_TEMPLATE_XLSX = path.join(__dirname, "..", "data", "Template", "Bieu_mau_de_xuat_cai_tien_chuan.xlsx");
const _sheetCache = new Map(); // key: file|sheet
// =======================
// PM REPORT (Báo cáo sau bảo dưỡng)
// =======================
const PM_REPORT_DIR = path.join(__dirname, "..", "data", "PM_Report");
const PM_REPORT_UPLOAD_DIR = path.join(PM_REPORT_DIR, "uploads");

const PM_REPORT_XLSX = path.join(
  PM_REPORT_DIR,
  "BÁO CÁO SAU BẢO DƯỠNG PM-TPMS.xlsx"
);

const PM_REPORT_TEMPLATE_XLSX = path.join(
  __dirname,
  "..",
  "data",
  "Template",
  "BÁO CÁO SAU BẢO DƯỠNG PM-TPMS.xlsx"
);

const PM_REPORT_SHEET_NAME = "BIỂU MẪU BÁO CÁO SAU BẢO DƯỠNG";

function _pmRepoNormalizeRow(row = {}, idx = 0) {
  return {
    tt: row.tt !== undefined && row.tt !== null && row.tt !== ""
      ? (Number(row.tt) || row.tt)
      : idx + 1,

    nguoiThucHien: String(row.nguoiThucHien || "").trim(),
    ngayLam: normalizeDate(row.ngayLam || row.date || "") || String(row.ngayLam || row.date || "").trim(),
    nghinGio: String(row.nghinGio || "").trim(),

    line: String(row.line || "").trim(),
    may: String(row.may || "").trim(),
    cumMay: String(row.cumMay || "").trim(),

    moTa: String(row.moTa || "").trim(),
    maPart: String(row.maPart || "").trim(),
    hanhDong: String(row.hanhDong || "").trim(),
    deXuat: String(row.deXuat || "").trim(),

    hinhAnh: (() => {
      const arr = _pmParseImageListField(row.hinhAnh);
      return arr.length ? JSON.stringify(arr) : "";
    })(),

    chuY: String(row.chuY || "").trim(),

    createdAt: String(row.createdAt || "").trim(),
    updatedAt: new Date().toLocaleString("vi-VN"),
  };
}

function _pmRepoHasAnyData(row) {
  return [
    row.nguoiThucHien,
    row.ngayLam,
    row.nghinGio,
    row.line,
    row.may,
    row.cumMay,
    row.moTa,
    row.maPart,
    row.hanhDong,
    row.deXuat,
    row.hinhAnh,
    row.chuY,
  ].some(v => String(v || "").trim() !== "");
}

async function _pmReadRowsRepo() {
  _pmEnsureFile();

  const rows = await readPmSheetRows(PM_REPORT_XLSX, PM_REPORT_SHEET_NAME);

  return (Array.isArray(rows) ? rows : [])
    .map(_pmRepoNormalizeRow)
    .filter(_pmRepoHasAnyData)
    .map((r, idx) => ({ ...r, tt: idx + 1 }));
}

async function _pmWriteRowsRepo(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(_pmRepoNormalizeRow)
    .filter(_pmRepoHasAnyData)
    .map((r, idx) => ({ ...r, tt: idx + 1 }));

  await writePmSheetRows(PM_REPORT_XLSX, PM_REPORT_SHEET_NAME, out);

  return out;
}

function _pmDeleteImageFilesFromJson(raw) {
  const imgs = _pmParseImageListField(raw);

  for (const fn of imgs) {
    if (!fn) continue;
    if (!_pmIsSafeFileName(fn)) continue;

    try {
      const abs = path.resolve(PM_REPORT_UPLOAD_DIR, fn);
      const base = path.resolve(PM_REPORT_UPLOAD_DIR) + path.sep;

      if (abs.startsWith(base) && fs.existsSync(abs)) {
        fs.unlinkSync(abs);
      }
    } catch { }
  }
}

// =======================
// PM REPORT IMAGE HELPERS (MULTI)
// =======================
function _pmIsSafeFileName(name) {
  return !!name && /^[a-zA-Z0-9._-]+$/.test(String(name));
}

function _pmParseImageListField(v) {
  const s = String(v || "").trim();
  if (!s) return [];
  try {
    const a = JSON.parse(s);
    if (Array.isArray(a)) return a.map(x => String(x || "").trim()).filter(Boolean);
  } catch { }
  if (s.includes("||")) return s.split("||").map(x => x.trim()).filter(Boolean);
  return [s];
}

function _pmNormalizeImageFieldMulti(v) {
  const arr = _pmParseImageListField(v);
  const out = [];
  for (const x of arr) {
    const val = String(x || "").trim();
    if (!val) continue;
    // employee upload ảnh theo kiểu fileName đã lưu ở uploads
    if (_pmIsSafeFileName(val)) out.push(val);
  }
  return Array.from(new Set(out));
}

function readSheetCached(file, sheet, { ttlMs = 5000 } = {}) {
  const key = `${file}|${sheet}`;
  const now = Date.now();

  try {
    const st = fs.statSync(file);
    const mtime = st.mtimeMs;

    const hit = _sheetCache.get(key);
    if (hit && hit.mtime === mtime && (now - hit.at) < ttlMs) return hit.data;

    const data = readSheet(file, sheet);
    _sheetCache.set(key, { data, mtime, at: now });
    return data;
  } catch (e) {
    return readSheet(file, sheet);
  }
}

function invalidateSheetCache(file) {
  if (!file) return;
  for (const k of Array.from(_sheetCache.keys())) {
    if (k.startsWith(`${file}|`)) _sheetCache.delete(k);
  }
}

// =======================
// HELPERS (USERS / LINES / DATE)
// =======================
async function _readShiftsSafe() {
  return readShifts();
}

async function _writeShiftsSafe(rows) {
  return writeShifts(rows);
}

async function _readShiftMasterSafe() {
  return readShiftMaster();
}

async function _readTasksSafe() {
  return readTasks();
}

async function _readImprovementsSafe() {
  return readImprovements();
}

async function _writeImprovementsSafe(rows) {
  return writeImprovements(rows);
}

// ✅ cache index users để tránh đọc users.xlsx lặp đi lặp lại (đặc biệt trong findPrevShiftOnLine)
let _usersIndexCache = { mtime: 0, at: 0, ttlMs: 30000, byId: new Map() };

function _buildUsersIndex(rows) {
  const byId = new Map();
  for (const r of (rows || [])) {
    const id = String(r.id ?? "").trim();
    if (!id) continue;

    const role = String(r.role || "").toLowerCase(); // "employee"/"supervisor"/...
    const rawLines = String(r.lines || r.line || "").trim();

    const lines = rawLines
      ? rawLines.split(/[,\s;.\|]+/).map((x) => String(x).trim()).filter(Boolean)
      : [];

    // normalize unique + sort
    const uniq = Array.from(new Set(lines)).sort();

    byId.set(id, { ...r, _role: role || "", _lines: uniq });
  }
  return byId;
}

function getUsersIndex() {
  const now = Date.now();
  let mtime = 0;

  try { mtime = fs.statSync(USERS_XLSX).mtimeMs || 0; } catch { mtime = 0; }

  const hit = _usersIndexCache;
  if (hit.byId && hit.mtime === mtime && (now - hit.at) < hit.ttlMs) return hit.byId;

  const rows = readSheetCached(USERS_XLSX, "users", { ttlMs: 30000 });
  const byId = _buildUsersIndex(rows);

  _usersIndexCache = { ...hit, mtime, at: now, byId };
  return byId;
}

function getUserRole(employeeId) {
  const byId = getUsersIndex();
  const u = byId.get(String(employeeId)) || null;
  if (!u) return null;
  return String(u._role || "").toLowerCase();
}

function getUserLines(employeeId) {
  const byId = getUsersIndex();
  const u = byId.get(String(employeeId)) || null;
  if (!u) return [];
  return Array.isArray(u._lines) ? u._lines : [];
}

function haveSameLineSet(empAId, empBId) {
  const a = getUserLines(empAId);
  const b = getUserLines(empBId);
  if (!a.length || !b.length) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function isEmployeeShift(row) {
  const role = getUserRole(row.employeeId);
  // nếu không có role thì coi như employee
  return role !== "supervisor";
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function vnTodayYMD(nowMs = Date.now()) {
  return new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10);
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

  return Date.UTC(Y, M - 1, D, h - 7, m, 0, 0);
}

function normalizeHM(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

function parseYMDFromString(input) {
  const s = String(input ?? "").trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;

  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    let a = parseInt(m[1], 10);
    let b = parseInt(m[2], 10);
    const yyyy = m[3];

    let dd, mm;
    if (a > 12) { dd = a; mm = b; }
    else if (b > 12) { dd = b; mm = a; }
    else { dd = a; mm = b; } // ưu tiên DD/MM

    return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }

  return null;
}

function excelDateToString(v) {
  if (v === null || v === undefined || v === "") return null;

  if (typeof v === "number" && Number.isFinite(v)) {
    const date = new Date((v - 25569) * 86400 * 1000);
    return date.toISOString().slice(0, 10);
  }

  if (v instanceof Date && !isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }

  const parsed = parseYMDFromString(v);
  if (parsed) return parsed;

  const d = dayjs(String(v));
  if (d.isValid()) return d.format("YYYY-MM-DD");

  return null;
}

function toYMD(v) {
  const s = excelDateToString(v);
  return s == null ? null : String(s).split(" ")[0];
}

function excelDateTimeToString(v) {
  if (v == null) return null;

  if (typeof v === "number") {
    const date = new Date((v - 25569) * 86400 * 1000);
    return dayjs(date).format("YYYY-MM-DD HH:mm:ss");
  }

  if (typeof v === "string") {
    const d = dayjs(v);
    if (d.isValid()) return d.format("YYYY-MM-DD HH:mm:ss");
  }

  return v;
}

// =======================
// CORE HELPERS (SHIFT RULES)
// =======================
function canHandover(prevShift, currShift) {
  const prevId = String(prevShift.shiftId || "").trim().toUpperCase();
  const currId = String(currShift.shiftId || "").trim().toUpperCase();

  // Rule cũ: SX1 / X1/1 / X1/2 không giao với HC1
  if (["SX1", "X1/1", "X1/2"].includes(prevId) && currId === "HC1") return false;
  if (["SX1", "X1/1", "X1/2"].includes(currId) && prevId === "HC1") return false;

  const prevGroup = getShiftGroup(prevId); // "HC" / "SXV" / ...
  const currGroup = getShiftGroup(currId);

  // Áp cho cả hai chiều HC→SXV và SXV→HC (giao/nhận đôi)
  if (prevGroup === "HC" && currGroup === "SXV") {
    const hcMeta = getShiftMeta(prevId);
    const sxMeta = getShiftMeta(currId);
    if (!hcMeta || !sxMeta || !hcMeta.endTime || !sxMeta.startTime) return false;

    const hcEnd = timeToMinutes(hcMeta.endTime);
    const sxStart = timeToMinutes(sxMeta.startTime);

    if (prevShift.date === currShift.date) return sxStart > hcEnd;
    return true; // khác ngày thì cho phép (HC hôm trước → SX đêm hôm sau)
  }

  if (prevGroup === "SXV" && currGroup === "HC") {
    const hcMeta = getShiftMeta(currId);
    const sxMeta = getShiftMeta(prevId);
    if (!hcMeta || !sxMeta || !hcMeta.endTime || !sxMeta.startTime) return false;

    const hcEnd = timeToMinutes(hcMeta.endTime);
    const sxStart = timeToMinutes(sxMeta.startTime);

    if (prevShift.date === currShift.date) return sxStart > hcEnd;
    return true;
  }

  // các cặp SX↔SX, HC↔HC… giữ nguyên
  return true;
}

function findPrevShiftOnLine(line, date, shiftName, rowsAllInput = []) {
  // Lấy TẤT CẢ ca từ tham số truyền vào.
  // Không đọc trực tiếp shifts.xlsx ở đây nữa.
  const rowsAll = (rowsAllInput || []).map((s) => ({
    ...s,
    date: excelDateToString(s.date),
  }));

  // Tìm ca hiện tại đúng line + ngày + tên ca
  const current = rowsAll.find(
    (r) =>
      r.date === date &&
      String(r.line) === String(line) &&
      String(r.shiftName).trim() === String(shiftName).trim()
  );

  if (!current) return null;

  const curOrder = shiftOrder(current);

  const candidates = rowsAll.filter((r) => {
    // chỉ xét ca của nhân viên, không xét supervisor
    if (!isEmployeeShift(r)) return false;

    // phải là ca trước về mặt thời gian
    if (r.date > current.date) return false;
    if (r.date === current.date && shiftOrder(r) >= curOrder) return false;

    // nhân viên phải có bộ line giống hệt nhau trong users.xlsx
    if (!haveSameLineSet(r.employeeId, current.employeeId)) return false;

    return canHandover(r, current);
  });

  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    if (a.date === b.date) return shiftOrder(b) - shiftOrder(a);
    return a.date > b.date ? -1 : 1;
  });

  return candidates[0];
}

function _sv(v) {
  return String(v ?? "").trim();
}

const EMP_SHIFT_DEBUG = _sv(process.env.EMP_SHIFT_DEBUG) === "1";

function _shiftWarn(tag, payload) {
  if (!EMP_SHIFT_DEBUG) return;
  try {
    console.warn(`[EMP_SHIFT_WARN] ${tag}:`, JSON.stringify(payload, null, 2));
  } catch {
    console.warn(`[EMP_SHIFT_WARN] ${tag}:`, payload);
  }
}

function _readShiftSheet(file, sheet, fresh = false) {
  return fresh
    ? safeRead(file, sheet)
    : readSheetCached(file, sheet, { ttlMs: 3000 });
}

async function _readCheckinsSafe() {
  return readCheckins();
}

async function _writeCheckinsSafe(rows) {
  return writeCheckins(rows);
}

async function _readHandoversSafe() {
  return readHandovers();
}

async function _writeHandoversSafe(rows) {
  return writeHandovers(rows);
}

function _sameShift(a, b, { includeEmployee = false } = {}) {
  if (!a || !b) return false;

  const shiftIdA = _sv(a.shiftId).toUpperCase();
  const shiftIdB = _sv(b.shiftId).toUpperCase();
  if (shiftIdA && shiftIdB && shiftIdA !== shiftIdB) return false;

  if (_sv(a.date) !== _sv(b.date)) return false;
  if (includeEmployee && _sv(a.employeeId) !== _sv(b.employeeId)) return false;

  const normLine = (v) =>
    String(v || "")
      .replace(/[.;]/g, ",")
      .split(/[,\s;|]+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .sort()
      .join(",");

  const lineA = normLine(a.line);
  const lineB = normLine(b.line);
  if (lineA && lineB && lineA !== lineB) return false;

  const stA = normalizeHM(a.startTime);
  const stB = normalizeHM(b.startTime);
  if (stA && stB && stA !== stB) return false;

  const etA = normalizeHM(a.endTime);
  const etB = normalizeHM(b.endTime);
  if (etA && etB && etA !== etB) return false;

  return true;
}

function _normalizeShiftRow(r) {
  return {
    ...r,
    employeeId: _sv(r.employeeId),
    shiftId: _sv(r.shiftId),
    shiftName: _sv(r.shiftName),
    line: _sv(r.line),
    startTime: normalizeHM(r.startTime) || _sv(r.startTime),
    endTime: normalizeHM(r.endTime) || _sv(r.endTime),
    date: excelDateToString(r.date),
  };
}

function _normalizeCheckinRow(c) {
  return {
    ...c,
    employeeId: _sv(c.employeeId),
    shiftId: _sv(c.shiftId),
    line: _sv(c.line),
    startTime: normalizeHM(c.startTime) || _sv(c.startTime),
    endTime: normalizeHM(c.endTime) || _sv(c.endTime),
    date: toYMD(c.date || c.checkinTime),
    checkinTime: excelDateTimeToString(c.checkinTime),
  };
}

function _normalizeHandoverRow(h) {
  return {
    ...h,
    employeeId: _sv(h.employeeId),
    shiftId: _sv(h.shiftId),
    line: _sv(h.line),
    startTime: normalizeHM(h.startTime) || _sv(h.startTime),
    endTime: normalizeHM(h.endTime) || _sv(h.endTime),
    date: excelDateToString(h.date),
    submittedAt: excelDateTimeToString(h.submittedAt),
  };
}

function _getShiftWindowMs(s) {
  const startStr = normalizeHM(s?.startTime);
  const endStr = normalizeHM(s?.endTime);
  const date = _sv(s?.date);

  if (!date || !startStr || !endStr) return null;

  const startMs = vnDateTimeMs(date, startStr);
  let endMs = vnDateTimeMs(date, endStr);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  if (endMs <= startMs) endMs += ONE_DAY_MS;

  return { startMs, endMs };
}

function _isShiftActiveAt(s, nowMs) {
  const w = _getShiftWindowMs(s);
  if (!w) return false;
  return nowMs >= w.startMs && nowMs < w.endMs;
}

function _shiftSortStartMs(s) {
  const w = _getShiftWindowMs(s);
  if (w) return w.startMs;

  const d = _sv(s?.date) || "1970-01-01";
  const hm = normalizeHM(s?.startTime) || "00:00";
  const t = dayjs(`${d} ${hm}`, "YYYY-MM-DD HH:mm");
  return t.isValid() ? t.valueOf() : 0;
}

function _parseTimeMs(v) {
  const d = dayjs(v);
  return d.isValid() ? d.valueOf() : 0;
}

function _buildPrevShiftBundle(targetShift, allHandovers, allShifts = []) {
  let prevShift = null;
  let prevHandover = null;

  if (!targetShift) return { prevShift, prevHandover };

  prevShift = findPrevShiftOnLine(
    targetShift.line,
    targetShift.date,
    targetShift.shiftName,
    allShifts
  );

  if (!prevShift) return { prevShift, prevHandover };

  const matched = (allHandovers || []).find(
    (h) =>
      _sv(h.employeeId) === _sv(prevShift.employeeId) &&
      _sv(h.shiftId) === _sv(prevShift.shiftId) &&
      _sv(h.date) === _sv(prevShift.date)
  );

  if (!matched) return { prevShift, prevHandover };

  let insp = {};
  try {
    insp =
      typeof matched.inspectionJson === "string"
        ? JSON.parse(matched.inspectionJson)
        : matched.inspectionJson || {};
  } catch {
    insp = {};
  }

  let photosArr = [];
  try {
    photosArr = JSON.parse(matched.photoPath || "[]").map((p) => String(p).replace(/\\/g, "/"));
  } catch {
    photosArr = [];
  }

  prevHandover = {
    ...matched,
    inspectionJson: insp,
    photoPath: JSON.stringify(photosArr),
    photos: photosArr,
  };

  return { prevShift, prevHandover };
}

async function _buildEmployeeShiftState(userId, nowMs = Date.now(), { fresh = false } = {}) {
  const today = vnTodayYMD(nowMs);
  const yesterday = vnTodayYMD(nowMs - ONE_DAY_MS);
  const d2 = vnTodayYMD(nowMs - 2 * ONE_DAY_MS);
  const recent = new Set([today, yesterday, d2]);

  const allShifts = (await readShifts()).map(_normalizeShiftRow);
  const allCheckins = (await _readCheckinsSafe()).map(_normalizeCheckinRow);
  const allHandovers = (await _readHandoversSafe()).map(_normalizeHandoverRow);

  const myShifts = allShifts.filter((r) => _sv(r.employeeId) === _sv(userId));
  const myCheckins = allCheckins.filter((r) => _sv(r.employeeId) === _sv(userId));
  const myHandovers = allHandovers.filter((r) => _sv(r.employeeId) === _sv(userId));

  // CA HIỆN TẠI CHO NHẬN CA
  const liveCandidates = myShifts.filter((s) => s.date === today || s.date === yesterday);

  let activeShift = liveCandidates.find((s) => _isShiftActiveAt(s, nowMs)) || null;

  if (!activeShift) {
    const todayShifts = myShifts
      .filter((s) => s.date === today)
      .slice()
      .sort((a, b) => shiftOrder(a) - shiftOrder(b));

    activeShift = todayShifts[0] || null;
  }

  const activeCheckin = activeShift
    ? myCheckins.find((c) => _sameShift(c, activeShift)) || null
    : null;

  // CA CẦN GIAO = ca đã checkin nhưng chưa handover, ưu tiên checkin mới nhất
  const handoverCandidates = myCheckins
    .filter((c) => c.date && recent.has(c.date))
    .map((checkin) => {
      const shift =
        myShifts.find((s) => _sameShift(checkin, s)) ||
        myShifts.find(
          (s) =>
            _sv(s.shiftId).toUpperCase() === _sv(checkin.shiftId).toUpperCase() &&
            _sv(s.date) === _sv(checkin.date)
        ) ||
        null;

      if (!shift) return null;

      const handover =
        myHandovers.find((h) => _sameShift(h, shift)) ||
        myHandovers.find((h) => _sameShift(h, checkin)) ||
        null;

      return {
        shift,
        checkin,
        handover,
        checkinMs: _parseTimeMs(checkin?.checkinTime),
        startMs: _shiftSortStartMs(shift),
      };
    })
    .filter(Boolean)
    .filter((x) => !x.handover)
    .sort((a, b) => {
      if (a.checkinMs !== b.checkinMs) return a.checkinMs - b.checkinMs;
      if (_sv(a.shift.date) !== _sv(b.shift.date)) return _sv(a.shift.date) > _sv(b.shift.date) ? -1 : 1;
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      return shiftOrder(a.shift) - shiftOrder(b.shift);
    });

  const handoverShift = handoverCandidates[0]?.shift || null;
  const handoverCheckin = handoverCandidates[0]?.checkin || null;

  return {
    today,
    yesterday,
    recent,
    allShifts,
    allCheckins,
    allHandovers,
    myShifts,
    myCheckins,
    myHandovers,
    activeShift,
    activeCheckin,
    handoverShift,
    handoverCheckin,
  };
}

// =======================
// MAIN CONTROLLER FUNCTIONS
// =======================
async function myLines(req, res) {
  const user = req.session.user;
  const lines = getUserLines(user.id);
  res.json({ ok: true, lines });
}

// =======================
// CURRENT SHIFT (ĐÃ SỬA ĐỂ XÉT GIỜ HIỆN TẠI)
// =======================
async function currentShift(req, res) {
  const user = req.session.user;
  const state = await _buildEmployeeShiftState(user.id, Date.now(), { fresh: false });

  const currentShiftRow = state.activeShift || null;
  const { prevShift, prevHandover } = _buildPrevShiftBundle(
    currentShiftRow,
    state.allHandovers,
    state.allShifts
  );

  const currentCheckin = state.activeCheckin || null;
  const hasCheckin = !!currentCheckin;

  return res.json({
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName || user.name || "",
    },
    shift: currentShiftRow,
    prevShift,
    prevHandover,
    hasCheckin,
    currentCheckin: currentCheckin
      ? {
        checkinTime: currentCheckin.checkinTime,
        address: currentCheckin.address || "",
        lat: currentCheckin.lat ?? null,
        lon: currentCheckin.lon ?? null,
      }
      : null,
  });
}

// =======================
// HANDOVER SHIFT (CA CẦN GIAO) — Ưu tiên ca đã nhận nhưng chưa giao
// =======================
async function handoverShift(req, res) {
  const user = req.session.user;
  const state = await _buildEmployeeShiftState(user.id, Date.now(), { fresh: false });

  const currentShiftRow = state.handoverShift || null;
  const { prevShift, prevHandover } = _buildPrevShiftBundle(
    currentShiftRow,
    state.allHandovers,
    state.allShifts
  );

  if (!currentShiftRow) {
    _shiftWarn("handoverShift:none", {
      userId: user.id,
      myShifts: state.myShifts.map((s) => ({
        shiftId: s.shiftId,
        shiftName: s.shiftName,
        date: s.date,
        line: s.line,
      })),
      myCheckins: state.myCheckins.map((c) => ({
        shiftId: c.shiftId,
        date: c.date,
        checkinTime: c.checkinTime,
      })),
      myHandovers: state.myHandovers.map((h) => ({
        shiftId: h.shiftId,
        date: h.date,
        submittedAt: h.submittedAt,
      })),
    });

    return res.json({
      ok: false,
      message: "Không có ca cần giao. Bạn hãy nhận ca trước, hoặc ca này đã giao rồi.",
      shift: null,
      prevShift: null,
      prevHandover: null,
    });
  }

  const checkin = state.handoverCheckin || null;

  return res.json({
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName || user.name || "",
    },
    shift: currentShiftRow,
    prevShift,
    prevHandover,
    checkin: checkin
      ? {
        checkinTime: checkin.checkinTime,
        address: checkin.address || "",
        lat: checkin.lat ?? null,
        lon: checkin.lon ?? null,
      }
      : null,
  });
}

// =======================
// NHẬN CA
// =======================
async function checkinShift(req, res) {
  const user = req.session.user;
  if (!user) return res.status(401).json({ ok: false, message: "Chưa đăng nhập" });

  const { shiftId, date, lat, lon, address } = req.body || {};
  if (!shiftId || !date) {
    return res.status(400).json({ ok: false, message: "Thiếu shiftId/date." });
  }

  const reqDate = dayjs(date).format("YYYY-MM-DD");

  const out = await _withGlobalLock("CHECKINS_XLSX", async () => {
    const state = await _buildEmployeeShiftState(user.id, Date.now(), { fresh: true });
    const expected = state.activeShift || null;

    if (!expected) {
      _shiftWarn("checkinShift:no-active-shift", {
        userId: user.id,
        reqShiftId: shiftId,
        reqDate,
        myShifts: state.myShifts.map((s) => ({
          shiftId: s.shiftId,
          shiftName: s.shiftName,
          date: s.date,
          line: s.line,
          startTime: s.startTime,
          endTime: s.endTime,
        })),
      });

      return {
        ok: false,
        code: 400,
        message: "Không tìm thấy ca hiện tại để nhận. Hãy kiểm tra lại lịch làm việc hoặc tải lại trang.",
      };
    }

    if (_sv(expected.shiftId) !== _sv(shiftId) || _sv(expected.date) !== _sv(reqDate)) {
      _shiftWarn("checkinShift:mismatch", {
        userId: user.id,
        reqShiftId: _sv(shiftId),
        reqDate,
        expected: {
          shiftId: expected.shiftId,
          shiftName: expected.shiftName,
          date: expected.date,
          line: expected.line,
        },
      });

      return {
        ok: false,
        code: 400,
        message: `Ca nhận không khớp dữ liệu hiện tại. Hệ thống đang chờ nhận ca ${expected.shiftName || expected.shiftId} (${expected.date}). Hãy tải lại trang và thử lại.`,
      };
    }

    const rows = await _readCheckinsSafe();

    const existed = rows.find(
      (r) =>
        _sv(r.employeeId) === _sv(user.id) &&
        _sv(r.shiftId) === _sv(expected.shiftId) &&
        _sv(toYMD(r.date || r.checkinTime)) === _sv(expected.date)
    );

    if (existed) {
      return { ok: false, code: 400, message: "Bạn đã nhận ca này rồi." };
    }

    const now = dayjs();
    const record = {
      id: uuidv4(),
      employeeId: user.id,
      shiftId: expected.shiftId,
      shiftName: expected.shiftName || "",
      line: expected.line || "",
      startTime: expected.startTime || "",
      endTime: expected.endTime || "",
      date: expected.date,
      checkinTime: now.format("YYYY-MM-DD HH:mm:ss"),
      address: String(address || "").trim(),
    };

    if (lat != null) record.lat = lat;
    if (lon != null) record.lon = lon;

    rows.push(record);
    await _writeCheckinsSafe(rows);
    invalidateSheetCache(CHECKINS_XLSX);

    return { ok: true, record };
  });

  if (!out.ok) {
    return res.status(out.code || 500).json({ ok: false, message: out.message || "Lỗi nhận ca" });
  }

  return res.json({ ok: true, record: out.record });
}

// =======================
// GIAO CA
// =======================
async function submitHandover(req, res) {
  const user = req.session.user;
  const { shiftId, date, inspectionJson } = req.body || {};

  if (!shiftId || !date || !inspectionJson) {
    return res.status(400).json({ ok: false, message: "Thiếu dữ liệu giao ca." });
  }

  const reqDate = dayjs(date).format("YYYY-MM-DD");

  const out = await _withGlobalLock("HANDOVERS_XLSX", async () => {
    const state = await _buildEmployeeShiftState(user.id, Date.now(), { fresh: true });
    const expected = state.handoverShift || null;

    if (!expected) {
      _shiftWarn("submitHandover:no-handover-shift", {
        userId: user.id,
        reqShiftId: _sv(shiftId),
        reqDate,
        myShifts: state.myShifts.map((s) => ({
          shiftId: s.shiftId,
          shiftName: s.shiftName,
          date: s.date,
          line: s.line,
        })),
        myCheckins: state.myCheckins.map((c) => ({
          shiftId: c.shiftId,
          date: c.date,
          checkinTime: c.checkinTime,
        })),
        myHandovers: state.myHandovers.map((h) => ({
          shiftId: h.shiftId,
          date: h.date,
          submittedAt: h.submittedAt,
        })),
      });

      return {
        ok: false,
        code: 400,
        message: "Không có ca cần giao. Hãy tải lại trang hoặc kiểm tra lại việc nhận ca.",
      };
    }

    if (_sv(expected.shiftId) !== _sv(shiftId) || _sv(expected.date) !== _sv(reqDate)) {
      _shiftWarn("submitHandover:mismatch", {
        userId: user.id,
        reqShiftId: _sv(shiftId),
        reqDate,
        expected: {
          shiftId: expected.shiftId,
          shiftName: expected.shiftName,
          date: expected.date,
          line: expected.line,
        },
      });

      return {
        ok: false,
        code: 400,
        message: `Ca giao ca không khớp dữ liệu hiện tại. Hệ thống đang chờ giao ca ${expected.shiftName || expected.shiftId} (${expected.date}). Hãy tải lại trang và thử lại.`,
      };
    }

    const hasCheckin = state.handoverCheckin || state.myCheckins.find((c) => _sameShift(c, expected));
    if (!hasCheckin) {
      _shiftWarn("submitHandover:no-checkin", {
        userId: user.id,
        reqShiftId: _sv(shiftId),
        reqDate,
        expected: expected
          ? {
            shiftId: expected.shiftId,
            shiftName: expected.shiftName,
            date: expected.date,
            line: expected.line,
          }
          : null,
      });

      return {
        ok: false,
        code: 400,
        message: "Bạn chưa nhận ca, không thể giao ca.",
      };
    }

    const handovers = await _readHandoversSafe();

    const existedHandover = handovers.find(
      (h) =>
        _sv(h.employeeId) === _sv(user.id) &&
        _sv(h.shiftId) === _sv(expected.shiftId) &&
        _sv(toYMD(h.date)) === _sv(expected.date)
    );

    if (existedHandover) {
      _shiftWarn("submitHandover:duplicate", {
        userId: user.id,
        reqShiftId: _sv(shiftId),
        reqDate,
        existed: {
          shiftId: _sv(existedHandover.shiftId),
          date: _sv(toYMD(existedHandover.date)),
          submittedAt: excelDateTimeToString(existedHandover.submittedAt),
        },
      });

      return {
        ok: false,
        code: 400,
        message: "Bạn đã giao ca cho ca này rồi. Không thể giao lại.",
      };
    }

    // 1) ẢNH
    const mainPhoto = req.files?.["photo"]?.[0] || null;
    const extraPhotos = req.files?.["photos"] || [];
    const allPhotos = [];

    const toWebPathLocal = (fileObj) => {
      if (!fileObj || !fileObj.path) return null;
      const fileName = path.basename(fileObj.path);
      return `uploads/${fileName}`.replace(/\\/g, "/");
    };

    if (mainPhoto) {
      const p = toWebPathLocal(mainPhoto);
      if (p) allPhotos.push(p);
    }

    extraPhotos.forEach((p) => {
      const wp = toWebPathLocal(p);
      if (wp) allPhotos.push(wp);
    });

    // 2) inspectionJson
    let insp = {};
    try {
      insp = JSON.parse(inspectionJson);
    } catch {
      insp = {};
    }

    const toBool = (v) => v === true || v === 1 || v === "1" || v === "true" || v === "on";

    if (insp && typeof insp === "object") {
      if (insp.nhan3H == null && insp.nhanA3H != null) insp.nhan3H = toBool(insp.nhanA3H);
      if ("nhanA3H" in insp) delete insp.nhanA3H;
      if ("trongCaThietBi" in insp) delete insp.trongCaThietBi;
    }

    const inspectionJsonNormalized = JSON.stringify(insp);

    // 3) record
    const byId = getUsersIndex();
    const uInfo = byId.get(String(user.id)) || {};
    const employeeName = String(
      uInfo.fullName || uInfo.name || user.fullName || user.username || user.id || ""
    ).trim();

    const now = dayjs();
    const record = {
      id: uuidv4(),
      employeeId: user.id,
      employeeName,
      shiftId: expected.shiftId,
      shiftName: expected.shiftName || "",
      line: expected.line || "",
      startTime: expected.startTime || "",
      endTime: expected.endTime || "",
      date: expected.date,
      submittedAt: now.format("YYYY-MM-DD HH:mm:ss"),
      inspectionJson: inspectionJsonNormalized,
      address: req.body.address || "",
      photoPath: JSON.stringify(allPhotos),
    };

    handovers.push(record);
    await _writeHandoversSafe(handovers);
    invalidateSheetCache(HANDOVERS_XLSX);

    return { ok: true, record };
  });

  if (!out.ok) {
    return res.status(out.code || 500).json({ ok: false, message: out.message || "Lỗi giao ca" });
  }

  return res.json({ ok: true, record: out.record });
}

// =======================
// LỊCH SỬ GIAO CA
// =======================
async function myHistory(req, res) {
  const user = req.session.user;
  const rows = await _readHandoversSafe();

  const mine = rows
    .map((r) => ({
      ...r,
      date: excelDateToString(r.date),
      submittedAt: excelDateTimeToString(r.submittedAt),
    }))
    .filter((r) => String(r.employeeId) === String(user.id))
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  res.json({ items: mine });
}

// =======================
// LỊCH LÀM VIỆC TUẦN
// =======================
async function weeklySchedule(req, res) {
  const user = req.session.user;

  const today = dayjs();
  const startOfWeek = today.startOf("week"); // tuỳ cấu hình locale
  const endOfWeek = startOfWeek.add(6, "day");

  const rowsRaw = await readShifts();
  const rows = rowsRaw.map((r) => ({ ...r, date: excelDateToString(r.date) }));

  const filtered = rows.filter((r) => {
    if (String(r.employeeId) !== String(user.id)) return false;
    const d = dayjs(r.date, "YYYY-MM-DD");
    return d.isValid() && d.isSameOrAfter(startOfWeek, "day") && d.isSameOrBefore(endOfWeek, "day");
  });

  filtered.sort((a, b) => (a.date > b.date ? 1 : -1));

  const items = filtered.map((r) => ({ ...r, date: r.date }));

  res.json({
    weekLabel: `${startOfWeek.format("DD/MM/YYYY")} - ${endOfWeek.format("DD/MM/YYYY")}`,
    items,
  });
}

// =======================
// HANDOVER DETAIL
// =======================
async function getHandoverDetail(req, res) {
  try {
    const user = req.session.user;
    const { id, date, shiftId } = req.query;

    const rows = (await _readHandoversSafe()).map((r) => ({
      ...r,
      date: excelDateToString(r.date),
      submittedAt: excelDateTimeToString(r.submittedAt),
    }));

    // ✅ Ưu tiên tìm theo id (uuid) + đúng employeeId
    let item = null;

    if (id) {
      item = rows.find((r) => String(r.id) === String(id) && String(r.employeeId) === String(user.id));
    } else {
      // fallback an toàn: vẫn phải kèm employeeId để không lẫn line
      item = rows.find(
        (r) =>
          r.date === date && String(r.shiftId) === String(shiftId) && String(r.employeeId) === String(user.id)
      );
    }

    if (!item) {
      return res.json({ ok: false, message: "Không tìm thấy dữ liệu" });
    }

    // (phần parse inspectionJson + photoPath giữ nguyên như cũ)
    let insp = {};
    try {
      insp = JSON.parse(item.inspectionJson);
    } catch {
      insp = {};
    }
    // normalize A3H -> 3H (đọc dữ liệu cũ)
    const toBool = (v) => v === true || v === 1 || v === "1" || v === "true" || v === "on";
    if (insp && typeof insp === "object") {
      if (insp.nhan3H == null && insp.nhanA3H != null) insp.nhan3H = toBool(insp.nhanA3H);
      if ("nhanA3H" in insp) delete insp.nhanA3H;
      if ("trongCaThietBi" in insp) delete insp.trongCaThietBi;
    }
    let photos = [];
    try {
      photos = JSON.parse(item.photoPath || "[]").map((p) => String(p).replace(/\\/g, "/"));
    } catch {
      photos = [];
    }

    res.json({
      ok: true,
      id: item.id || "",
      employeeId: item.employeeId || "",
      employeeName: item.employeeName || "",
      date: item.date,
      shiftId: item.shiftId,
      shiftName: item.shiftName || "",
      line: item.line || "",
      submittedAt: item.submittedAt,
      inspection: insp,
      photos,
    });
  } catch (err) {
    console.error(err);
    res.json({ ok: false, message: "Lỗi lấy dữ liệu" });
  }
}

// =======================
// HANDOVER TASKS
// =======================
async function getHandoverTasks(req, res) {
  try {
    const user = req.session.user;
    const { id, handoverId, date, shiftId } = req.query;
    const targetHandoverId = String(handoverId || id || "").trim();

    const norm = (v) => String(v ?? "").trim();
    const upper = (v) => norm(v).toUpperCase();
    const taskText = (v) => norm(v).replace(/\s+/g, " ");
    const parseTs = (v) => {
      const s = norm(v);
      if (!s) return 0;
      const ts = Date.parse(s.includes("T") ? s : s.replace(" ", "T"));
      return Number.isNaN(ts) ? 0 : ts;
    };

    let targetEmployeeId = String(user.id || "").trim();
    let targetDate = excelDateToString(date);
    let targetShiftId = norm(shiftId);
    let targetShiftName = "";
    let targetLine = "";

    // PostgreSQL version: đọc từ repository, không đọc lại file Excel cũ.
    if (targetHandoverId) {
      const handovers = (await _readHandoversSafe()).map((r) => ({
        ...r,
        date: excelDateToString(r.date),
        submittedAt: excelDateTimeToString(r.submittedAt),
      }));

      const h = handovers.find(
        (r) => String(r.id || "") === targetHandoverId && String(r.employeeId || "") === targetEmployeeId
      );

      if (!h) {
        return res.json({ ok: false, message: "Không tìm thấy bản ghi giao ca" });
      }

      targetDate = h.date;
      targetShiftId = norm(h.shiftId);
      targetShiftName = norm(h.shiftName);
      targetLine = norm(h.line);
    }

    if (!targetDate || !targetShiftId) {
      return res.json({ ok: true, tasks: [] });
    }

    const shiftRows = (await _readShiftsSafe()).map((r) => ({
      ...r,
      date: excelDateToString(r.date),
      shiftId: norm(r.shiftId),
      shiftName: norm(r.shiftName),
      employeeId: norm(r.employeeId || r.userId),
      line: norm(r.line),
    }));

    const shift = shiftRows.find(
      (r) => r.date === targetDate && r.shiftId === targetShiftId && r.employeeId === targetEmployeeId
    );

    if (!targetShiftName && shift) targetShiftName = shift.shiftName;
    if (!targetLine && shift) targetLine = shift.line;

    if (!targetShiftName) {
      return res.json({ ok: true, tasks: [] });
    }

    const rows = (await _readTasksSafe()).map((r, idx) => ({
      ...r,
      __idx: idx,
      date: excelDateToString(r.date),
      shiftName: norm(r.shiftName),
      employeeId: norm(r.employeeId || r.userId),
      line: norm(r.line),
      task: taskText(r.task),
      isDone: upper(r.isDone) === "TRUE" ? "TRUE" : "FALSE",
      carryToNext: upper(r.carryToNext) === "TRUE" ? "TRUE" : "FALSE",
      isCancelled: upper(r.isCancelled) === "TRUE" ? "TRUE" : "FALSE",
    }));

    const matched = rows.filter(
      (r) =>
        r.employeeId === targetEmployeeId &&
        r.date === targetDate &&
        r.shiftName === targetShiftName &&
        r.task &&
        r.isCancelled !== "TRUE"
    );

    const latestByKey = new Map();
    for (const t of matched) {
      const key = `${norm(t.line).toLowerCase()}||${taskText(t.task).toLowerCase()}`;
      const prev = latestByKey.get(key);
      const newer = !prev || parseTs(t.createdAt) > parseTs(prev.createdAt) || (
        parseTs(t.createdAt) === parseTs(prev.createdAt) && Number(t.__idx || 0) > Number(prev.__idx || 0)
      );
      if (newer) latestByKey.set(key, t);
    }

    const tasks = Array.from(latestByKey.values()).sort((a, b) => {
      const ac = a.carryToNext === "TRUE" ? 0 : 1;
      const bc = b.carryToNext === "TRUE" ? 0 : 1;
      if (ac !== bc) return ac - bc;
      return parseTs(a.createdAt) - parseTs(b.createdAt);
    });

    return res.json({
      ok: true,
      target: {
        employeeId: targetEmployeeId,
        date: targetDate,
        shiftId: targetShiftId,
        shiftName: targetShiftName,
        line: targetLine,
      },
      tasks,
    });
  } catch (err) {
    console.error("getHandoverTasks error:", err);
    res.json({ ok: false, message: "Lỗi load nhiệm vụ" });
  }
}

// =======================
// IMPROVEMENTS HELPERS
// =======================
function safeRead(file, sheet) {
  try {
    const rows = readSheet(file, sheet);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function toWebPath(fileObj) {
  if (!fileObj || !fileObj.path) return null;
  const fileName = path.basename(fileObj.path);
  return fileName ? `${IMPROVE_UPLOAD_WEB_PREFIX}/${fileName}`.replace(/\\/g, "/") : null;
}

function _normalizeImproveWebPath(v) {
  const s = String(v || "").trim().replace(/\\/g, "/");
  if (!s) return "";

  if (/^(https?:)?\/\//i.test(s) || /^(blob:|data:)/i.test(s)) return s;

  const fileName = path.basename(s);
  return fileName ? `${IMPROVE_UPLOAD_WEB_PREFIX}/${fileName}`.replace(/\\/g, "/") : "";
}

function _normalizeImproveUrlList(v) {
  if (Array.isArray(v)) {
    return Array.from(new Set(v.map(_normalizeImproveWebPath).filter(Boolean)));
  }

  const s = String(v || "").trim();
  if (!s) return [];

  try {
    const a = JSON.parse(s);
    if (Array.isArray(a)) {
      return Array.from(new Set(a.map(_normalizeImproveWebPath).filter(Boolean)));
    }
  } catch { }

  if (s.includes("||")) {
    return Array.from(new Set(s.split("||").map(_normalizeImproveWebPath).filter(Boolean)));
  }

  return Array.from(new Set([_normalizeImproveWebPath(s)].filter(Boolean)));
}

function _parseKeepPhotoListField(v) {
  if (typeof v === "undefined") return null;
  return _normalizeImproveUrlList(v);
}

function _improveWebPathToAbs(v) {
  const fileName = path.basename(String(v || "").trim().replace(/\\/g, "/"));
  if (!fileName) return "";

  const candidates = [
    path.join(IMPROVE_UPLOAD_DIR, fileName),     // chuẩn mới
    path.join(IMPROVEMENTS_DIR, fileName),       // fallback cũ nếu từng lưu nhầm
    path.join(__dirname, "..", "data", "improvements", fileName), // legacy cũ
  ];

  for (const abs of candidates) {
    try {
      if (fs.existsSync(abs)) return abs;
    } catch { }
  }
  return "";
}

function makeImproveCode() {
  const ts = dayjs().format("YYYYMMDD");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `DXCT-${ts}-${rand}`;
}

function canEmployeeEditImproveStatus(st) {
  const k = String(st || "").toLowerCase().trim();
  return ["pending", "confirmed", "neededit"].includes(k);
  // nếu muốn mọi trạng thái chưa approved đều sửa được thì dùng:
  // return k !== "approved";
}

async function writeImproveTemplate({
  outPath,
  khuVuc,
  line,
  may,
  code,
  tenDeXuat,
  fullName,
  mi,
  vanDe,
  yTuong,
  loiIch,
  chiPhi,
  problemPhotoAbs,
  ideaPhotoAbs,

  // NEW
  problemPhotoAbsList = [],
  ideaPhotoAbsList = [],

  resultPhotoAbsList = [],
}) {

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(IMPROVE_TEMPLATE_XLSX);
  const ws = wb.worksheets[0];

  const set = (addr, v) => {
    ws.getCell(addr).value = v == null ? '' : String(v);
  };

  // Header fields
  set('D2', khuVuc);
  set('F2', line);
  set('H2', may);

  // Main form
  set('C3', tenDeXuat || '');
  set('C4', code);
  set('C5', fullName);
  set('H5', mi);
  set('C6', vanDe);
  set('C7', yTuong);
  set('C8', loiIch);
  set('C9', chiPhi || '');

  // Clear placeholders (picture)
  try { ws.getCell('G6').value = ''; ws.getCell('G7').value = ''; } catch { }

  // Insert images (if any) into the merged boxes: G6:H6 and G7:H7
  const addImageToRange = (absPath, rangeTl, rangeBr) => {
    if (!absPath) return;
    try {
      if (!fs.existsSync(absPath)) return;
      const extRaw = (path.extname(absPath) || '').toLowerCase().replace('.', '');
      const ext = extRaw === 'jpg' ? 'jpeg' : (extRaw || 'png');
      const imgId = wb.addImage({ filename: absPath, extension: ext });
      ws.addImage(imgId, {
        tl: { col: rangeTl.col, row: rangeTl.row },
        br: { col: rangeBr.col, row: rangeBr.row },
        editAs: 'oneCell',
      });
    } catch (e) {
      console.warn('[writeImproveTemplate] addImage failed:', e?.message || e);
    }
  };

  const _normList = (list, fallbackOne) => {
    const a = Array.isArray(list) ? list.filter(Boolean) : [];
    if (a.length) return a.slice(0, 3);
    return fallbackOne ? [fallbackOne] : [];
  };

  const addImagesInMerged = (absList, tl, br) => {
    const list = (absList || []).filter(Boolean).slice(0, 3);
    if (!list.length) return;

    const w = br.col - tl.col;
    const seg = w / Math.max(list.length, 1);   // ✅ chia theo số ảnh thực tế
    const pad = Math.min(0.03, seg * 0.08);     // ✅ pad co giãn, tránh ảnh quá hẹp

    list.forEach((abs, i) => {
      const l = tl.col + seg * i + pad;
      const r = tl.col + seg * (i + 1) - pad;
      addImageToRange(abs, { col: l, row: tl.row }, { col: r, row: br.row });
    });
  };

  // G6:H6
  addImagesInMerged(
    _normList(problemPhotoAbsList, problemPhotoAbs),
    { col: 6.05, row: 5.05 },
    { col: 8.00, row: 6.00 }
  );

  // G7:H7
  addImagesInMerged(
    _normList(ideaPhotoAbsList, ideaPhotoAbs),
    { col: 6.05, row: 6.05 },
    { col: 8.00, row: 7.00 }
  );

  // Clear placeholders (picture) ở phần III
  try {
    ["C17", "D17", "E17", "F17", "G17", "H17"].forEach(a => { ws.getCell(a).value = ""; });
  } catch { }

  // Add ảnh kết quả vào C17..H17 (row 17 => 0-based row ~ 16)
  const RESULT_COLS = [2, 3, 4, 5, 6, 7]; // C..H (0-based)
  const baseRowTl = 16.05, baseRowBr = 17.00;

  (RESULT_COLS).forEach((c, i) => {
    const abs = resultPhotoAbsList?.[i];
    if (!abs) return;
    addImageToRange(abs, { col: c + 0.05, row: baseRowTl }, { col: c + 1.00, row: baseRowBr });
  });

  await wb.xlsx.writeFile(outPath);
}

// =======================
// IMPROVEMENTS API (Employee)
// =======================
async function listMyImprovements(req, res) {
  try {
    const user = req.session.user;
    const rows = (await _readImprovementsSafe())
      .filter(r => String(r.employeeId || '') === String(user.id))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    // Only expose safe fields
    const items = rows.map(r => {
      const code = String(r.code || r.maDeXuat || '');
      const tenDeXuat = String(r.tenDeXuat || '').trim();

      return {
        id: String(r.id || ''),
        code,
        tenDeXuat: tenDeXuat || code, // ✅ fallback cho dữ liệu cũ
        createdAt: String(r.createdAt || ''),
        khuVuc: String(r.khuVuc || ''),
        line: String(r.line || ''),
        may: String(r.may || ''),
        status: String(r.status || 'pending'),
        approveComment: String(r.approveComment || r.comment || ''),
      };
    });

    return res.json({ ok: true, items });
  } catch (err) {
    console.error('[listMyImprovements] ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Lỗi tải danh sách cải tiến' });
  }
}

async function getMyImprovementEditData(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, message: "Missing id" });

    const rows = await _readImprovementsSafe();
    const it = rows.find(
      (r) => String(r.id || "") === id && String(r.employeeId || "") === String(user.id)
    );

    if (!it) {
      return res.status(404).json({ ok: false, message: "Không tìm thấy đề xuất" });
    }

    if (!canEmployeeEditImproveStatus(it.status)) {
      return res.status(400).json({
        ok: false,
        message: "Đề xuất này đã được duyệt hoặc không còn được phép chỉnh sửa.",
      });
    }

    return res.json({
      ok: true,
      item: {
        id: String(it.id || ""),
        code: String(it.code || ""),
        createdAt: String(it.createdAt || ""),
        status: String(it.status || "pending"),

        tenDeXuat: String(it.tenDeXuat || ""),
        nhanVienThucHien: String(it.nhanVienThucHien || it.employeeName || ""),
        mi: String(it.mi || ""),
        khuVuc: String(it.khuVuc || ""),
        line: String(it.line || ""),
        may: String(it.may || ""),
        vanDe: String(it.vanDe || ""),
        yTuong: String(it.yTuong || ""),
        loiIch: String(it.loiIch || ""),
        chiPhi: String(it.chiPhi || ""),

        problemPhotos: _normalizeImproveUrlList(it.problemPhotos),
        ideaPhotos: _normalizeImproveUrlList(it.ideaPhotos),
        resultPhotos: _normalizeImproveUrlList(it.resultPhotos),
      },
    });
  } catch (err) {
    console.error("[getMyImprovementEditData] ERROR:", err);
    return res.status(500).json({ ok: false, message: "Lỗi tải dữ liệu chỉnh sửa" });
  }
}

async function createImprovement(req, res) {
  try {
    const user = req.session.user;

    // ✅ 1) KHAI BÁO INPUT TRƯỚC (không dùng line trước đoạn này)
    const tenDeXuat = String(req.body.tenDeXuat || '').trim();
    const khuVuc = String(req.body.khuVuc || '').trim();
    const line = String(req.body.line || '').trim();
    const may = String(req.body.may || '').trim();
    const vanDe = String(req.body.vanDe || '').trim();
    const yTuong = String(req.body.yTuong || '').trim();
    const loiIch = String(req.body.loiIch || '').trim();
    const chiPhi = String(req.body.chiPhi || '').trim();

    // ✅ 2) VALIDATE SAU KHI ĐÃ KHAI BÁO
    if (!tenDeXuat || !khuVuc || !line || !may || !vanDe || !yTuong || !loiIch) {
      return res.status(400).json({ ok: false, message: 'Thiếu thông tin bắt buộc.' });
    }

    if (!khuVuc || !line || !may || !vanDe || !yTuong || !loiIch) {
      return res.status(400).json({ ok: false, message: 'Thiếu thông tin bắt buộc.' });
    }

    // find user info
    const users = safeRead(USERS_XLSX, 'users');
    const u = users.find(x => String(x.id) === String(user.id)) || {};
    const fullName = String(u.fullName || u.name || user.fullName || user.username || user.id || '').trim();
    const mi = String(u.mi || u.MI || u.username || user.username || '').trim();
    const nhanVienThucHien = String(req.body.nhanVienThucHien || "").trim();
    const fullNameExcel = nhanVienThucHien || fullName;

    // photos (optional) - allow 1-3 for problem/idea, 1-6 for result
    const probFiles = Array.isArray(req.files?.["problemPhoto"]) ? req.files["problemPhoto"].slice(0, 3) : [];
    const ideaFiles = Array.isArray(req.files?.["ideaPhoto"]) ? req.files["ideaPhoto"].slice(0, 3) : [];

    const problemPhotos = probFiles.map(toWebPath).filter(Boolean);
    const ideaPhotos = ideaFiles.map(toWebPath).filter(Boolean);

    // giữ tương thích cột cũ (lấy ảnh đầu tiên)
    const problemPhoto = problemPhotos[0] || null;
    const ideaPhoto = ideaPhotos[0] || null;

    const problemPhotoAbsList = probFiles.map((f) => f.path).filter(Boolean);
    const ideaPhotoAbsList = ideaFiles.map((f) => f.path).filter(Boolean);

    const resultFiles = (req.files?.["resultPhotos"] || []).slice(0, 6);
    const resultPhotos = resultFiles.map(toWebPath).filter(Boolean);
    const resultPhotoAbsList = resultFiles.map((f) => f.path).filter(Boolean);

    // create record
    const id = uuidv4();
    const code = makeImproveCode();
    const createdAt = dayjs().format('YYYY-MM-DD HH:mm:ss');

    try { fs.mkdirSync(IMPROVEMENTS_DIR, { recursive: true }); } catch { }
    try { fs.mkdirSync(IMPROVE_UPLOAD_DIR, { recursive: true }); } catch { }

    const fileName = `${code}.xlsx`;
    const outPath = path.join(IMPROVEMENTS_DIR, fileName);

    // generate excel file (based on template)
    await writeImproveTemplate({
      outPath, khuVuc, line, may, code, tenDeXuat, fullName: fullNameExcel, mi, vanDe, yTuong, loiIch, chiPhi,

      // giữ fallback ảnh đầu tiên
      problemPhotoAbs: problemPhotoAbsList[0] || null,
      ideaPhotoAbs: ideaPhotoAbsList[0] || null,

      // NEW: list 1-3 ảnh
      problemPhotoAbsList,
      ideaPhotoAbsList,

      resultPhotoAbsList,
    });

    const rows = await _readImprovementsSafe();
    rows.push({
      id,
      code,
      createdAt,
      employeeId: String(user.id),
      employeeName: fullName,
      nhanVienThucHien: fullNameExcel,
      mi,
      khuVuc,
      tenDeXuat,
      line,
      may,
      vanDe,
      yTuong,
      loiIch,
      chiPhi,
      problemPhoto,
      ideaPhoto,
      problemPhotos: JSON.stringify(problemPhotos || []),
      ideaPhotos: JSON.stringify(ideaPhotos || []),
      status: 'pending',
      approvedBy: '',
      approvedAt: '',
      approveComment: '',
      fileName,
      resultPhotos: JSON.stringify(resultPhotos || []),
    });

    await _writeImprovementsSafe(rows);

    return res.json({ ok: true, id, code });
  } catch (err) {
    console.error('[createImprovement] ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Lỗi tạo đề xuất cải tiến' });
  }
}

async function updateMyImprovement(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || req.body?.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, message: "Missing id" });

    const rows = await _readImprovementsSafe();
    const idx = rows.findIndex(
      (r) => String(r.id || "") === id && String(r.employeeId || "") === String(user.id)
    );
    if (idx < 0) {
      return res.status(404).json({ ok: false, message: "Không tìm thấy đề xuất" });
    }

    const old = rows[idx];
    if (!canEmployeeEditImproveStatus(old.status)) {
      return res.status(400).json({
        ok: false,
        message: "Đề xuất này đã được duyệt hoặc không còn được phép chỉnh sửa.",
      });
    }

    const tenDeXuat = String(req.body.tenDeXuat || "").trim();
    const khuVuc = String(req.body.khuVuc || "").trim();
    const line = String(req.body.line || "").trim();
    const may = String(req.body.may || "").trim();
    const nhanVienThucHien = String(req.body.nhanVienThucHien || "").trim();
    const mi = String(req.body.mi || old.mi || "").trim();
    const vanDe = String(req.body.vanDe || "").trim();
    const yTuong = String(req.body.yTuong || "").trim();
    const loiIch = String(req.body.loiIch || "").trim();
    const chiPhi = String(req.body.chiPhi || "").trim();

    const must = { tenDeXuat, khuVuc, line, may, vanDe, yTuong, loiIch };
    for (const [k, v] of Object.entries(must)) {
      if (!String(v || "").trim()) {
        return res.status(400).json({ ok: false, message: `Thiếu trường bắt buộc: ${k}` });
      }
    }

    const probFiles = (req.files?.["problemPhoto"] || []).slice(0, 3);
    const ideaFiles = (req.files?.["ideaPhoto"] || []).slice(0, 3);
    const resultFiles = (req.files?.["resultPhotos"] || []).slice(0, 6);

    const oldProblemPhotosDb = _normalizeImproveUrlList(old.problemPhotos);
    const oldIdeaPhotosDb = _normalizeImproveUrlList(old.ideaPhotos);
    const oldResultPhotosDb = _normalizeImproveUrlList(old.resultPhotos);

    const keptProblemPhotos = _parseKeepPhotoListField(req.body.oldProblemPhotos);
    const keptIdeaPhotos = _parseKeepPhotoListField(req.body.oldIdeaPhotos);
    const keptResultPhotos = _parseKeepPhotoListField(req.body.oldResultPhotos);

    const baseProblemPhotos = keptProblemPhotos !== null ? keptProblemPhotos : oldProblemPhotosDb;
    const baseIdeaPhotos = keptIdeaPhotos !== null ? keptIdeaPhotos : oldIdeaPhotosDb;
    const baseResultPhotos = keptResultPhotos !== null ? keptResultPhotos : oldResultPhotosDb;

    const problemPhotos = probFiles.length
      ? probFiles.map(toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
      : baseProblemPhotos;

    const ideaPhotos = ideaFiles.length
      ? ideaFiles.map(toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
      : baseIdeaPhotos;

    const resultPhotos = resultFiles.length
      ? resultFiles.map(toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
      : baseResultPhotos;

    const problemPhoto = problemPhotos[0] || null;
    const ideaPhoto = ideaPhotos[0] || null;

    const problemPhotoAbsList = probFiles.length
      ? probFiles.map((f) => f.path).filter(Boolean)
      : baseProblemPhotos.map(_improveWebPathToAbs).filter(Boolean);

    const ideaPhotoAbsList = ideaFiles.length
      ? ideaFiles.map((f) => f.path).filter(Boolean)
      : baseIdeaPhotos.map(_improveWebPathToAbs).filter(Boolean);

    const resultPhotoAbsList = resultFiles.length
      ? resultFiles.map((f) => f.path).filter(Boolean)
      : baseResultPhotos.map(_improveWebPathToAbs).filter(Boolean);

    const code = String(old.code || "").trim();

    try { fs.mkdirSync(IMPROVEMENTS_DIR, { recursive: true }); } catch { }
    try { fs.mkdirSync(IMPROVE_UPLOAD_DIR, { recursive: true }); } catch { }

    const fileName = String(old.fileName || `${code}.xlsx`).trim();
    const outPath = path.join(IMPROVEMENTS_DIR, fileName);

    const fullNameExcel = nhanVienThucHien || String(old.nhanVienThucHien || old.employeeName || "");

    await writeImproveTemplate({
      outPath,
      khuVuc,
      line,
      may,
      code,
      tenDeXuat,
      fullName: fullNameExcel,
      mi,
      vanDe,
      yTuong,
      loiIch,
      chiPhi,

      problemPhotoAbs: problemPhotoAbsList[0] || null,
      ideaPhotoAbs: ideaPhotoAbsList[0] || null,

      problemPhotoAbsList,
      ideaPhotoAbsList,
      resultPhotoAbsList,
    });

    rows[idx] = {
      ...old,
      nhanVienThucHien: fullNameExcel,
      tenDeXuat,
      mi,
      khuVuc,
      line,
      may,
      vanDe,
      yTuong,
      loiIch,
      chiPhi,
      problemPhoto,
      ideaPhoto,
      problemPhotos: JSON.stringify(problemPhotos || []),
      ideaPhotos: JSON.stringify(ideaPhotos || []),
      resultPhotos: JSON.stringify(resultPhotos || []),
      fileName,
      updatedAt: dayjs().format("YYYY-MM-DD HH:mm:ss"),
    };

    await _writeImprovementsSafe(rows);

    return res.json({ ok: true, id, code });
  } catch (err) {
    console.error("[updateMyImprovement] ERROR:", err);
    return res.status(500).json({ ok: false, message: "Lỗi cập nhật đề xuất cải tiến" });
  }
}

async function downloadMyImprovementFile(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).send('Missing id');

    const rows = await _readImprovementsSafe();
    const it = rows.find(r => String(r.id || '') === id && String(r.employeeId || '') === String(user.id));
    if (!it) return res.status(404).send('Not found');

    const fileName = String(it.fileName || '');
    const abs = path.join(IMPROVEMENTS_DIR, fileName);
    if (!fs.existsSync(abs)) return res.status(404).send('File not found');

    return res.download(abs, fileName);
  } catch (err) {
    console.error('[downloadMyImprovementFile] ERROR:', err);
    return res.status(500).send('Server error');
  }
}

// =======================
// IMPROVEMENTS: EXCEL PREVIEW MODEL (ExcelJS)
// =======================
function _argbToHex(argb) {
  if (!argb) return null;
  const s = String(argb).replace(/^FF/i, '').trim();
  if (s.length === 6) return `#${s}`;
  if (s.length === 8) return `#${s.slice(2)}`;
  return null;
}

function _cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return dayjs(v).format('YYYY-MM-DD');
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || '').join('');
    if (v.text != null) return String(v.text);
    if (v.formula) return String(v.result ?? '');
    if (v.hyperlink) return String(v.text || v.hyperlink || '');
    if (v.sharedFormula) return String(v.result ?? '');
  }
  return String(v);
}

function _safeMerges(ws) {
  try {
    const m = ws._merges;
    if (!m) return [];

    const out = new Set();

    const add = (x) => {
      if (!x) return;
      // strip $ nếu có kiểu "$A$1:$H$1"
      if (typeof x === "string") {
        const s = x.replace(/\$/g, "").trim();
        if (s.includes(":")) out.add(s);
        return;
      }
      if (typeof x === "object") {
        const s = String(x.range || x.address || x.model || x).replace(/\$/g, "").trim();
        if (s.includes(":")) out.add(s);
      }
    };

    // ExcelJS có thể dùng Map / Array / Object tuỳ version
    if (m instanceof Map) {
      for (const [k, v] of m.entries()) {
        add(k);   // có version key là range
        add(v);   // có version value là Range object
      }
      return Array.from(out);
    }

    if (Array.isArray(m)) {
      m.forEach(add);
      return Array.from(out);
    }

    // object: thường value mới là Range object
    Object.values(m).forEach(add);
    // fallback nếu keys đôi khi là range
    Object.keys(m).forEach(add);

    return Array.from(out);
  } catch {
    return [];
  }
}

async function _xlsxToModel(absPath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(absPath);
  const ws = wb.worksheets[0];

  const rows = Math.max(ws.rowCount || 0, 19);
  const cols = Math.max(ws.columnCount || 0, 8);

  const colWidthsPx = [];
  for (let c = 1; c <= cols; c++) {
    const w = ws.getColumn(c)?.width || 8.43;
    colWidthsPx.push(Math.round(w * 7 + 5));
  }

  const rowHeightsPx = [];
  for (let r = 1; r <= rows; r++) {
    const h = ws.getRow(r)?.height || 15;
    rowHeightsPx.push(Math.round(h * 1.33));
  }

  const cells = {};
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      const cell = ws.getCell(r, c);
      const addr = cell.address;
      const v = _cellText(cell.value);

      const font = cell.font || {};
      const alignment = cell.alignment || {};
      const fill = cell.fill || {};
      const border = cell.border || {};

      let bg = null;
      try {
        if (fill && fill.type === 'pattern' && fill.pattern === 'solid') {
          bg = _argbToHex(fill.fgColor?.argb) || _argbToHex(fill.fgColor?.rgb);
        }
      } catch { }

      const style = {
        font: {
          name: font.name || null,
          size: font.size || null,
          bold: !!font.bold,
          italic: !!font.italic,
          underline: !!font.underline,
          color: _argbToHex(font.color?.argb) || _argbToHex(font.color?.rgb),
        },
        alignment: {
          h: alignment.horizontal || null,
          v: alignment.vertical || null,
          wrap: !!alignment.wrapText,
        },
        fill: { bg },
        border: {
          left: border.left?.style || null,
          right: border.right?.style || null,
          top: border.top?.style || null,
          bottom: border.bottom?.style || null,
          leftColor: _argbToHex(border.left?.color?.argb),
          rightColor: _argbToHex(border.right?.color?.argb),
          topColor: _argbToHex(border.top?.color?.argb),
          bottomColor: _argbToHex(border.bottom?.color?.argb),
        }
      };

      cells[addr] = { v, s: style };
    }
  }

  // images
  const images = [];
  try {
    const list = ws.getImages ? ws.getImages() : [];
    (list || []).forEach(im => {
      const img = wb.getImage(im.imageId);
      let dataUrl = null;
      try {
        const ext = String(img?.extension || 'png').toLowerCase();
        if (img?.buffer) dataUrl = `data:image/${ext};base64,${img.buffer.toString('base64')}`;
        else if (img?.base64) dataUrl = `data:image/${ext};base64,${img.base64}`;
      } catch { }

      const r = im.range || {};
      const tlr = (r.tl?.nativeRow ?? r.tl?.row ?? 0) + 1;
      const tlc = (r.tl?.nativeCol ?? r.tl?.col ?? 0) + 1;
      const brr = (r.br?.nativeRow ?? r.br?.row ?? 0) + 1;
      const brc = (r.br?.nativeCol ?? r.br?.col ?? 0) + 1;

      images.push({ tl: { r: tlr, c: tlc }, br: { r: brr, c: brc }, dataUrl });
    });
  } catch { }

  return {
    sheetName: ws.name || 'Sheet1',
    rows,
    cols,
    merges: _safeMerges(ws),
    colWidthsPx,
    rowHeightsPx,
    cells,
    images,
  };
}

async function improveTemplateModel(req, res) {
  try {
    const model = await _xlsxToModel(IMPROVE_TEMPLATE_XLSX);
    return res.json({ ok: true, model });
  } catch (err) {
    console.error('[improveTemplateModel] ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Lỗi tải template cải tiến' });
  }
}

async function myImprovementModel(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ ok: false, message: 'Missing id' });

    const rows = await _readImprovementsSafe();
    const it = rows.find(r => String(r.id || '') === id && String(r.employeeId || '') === String(user.id));
    if (!it) return res.status(404).json({ ok: false, message: 'Not found' });

    const fileName = String(it.fileName || '');
    const abs = path.join(IMPROVEMENTS_DIR, fileName);
    if (!fileName || !fs.existsSync(abs)) return res.status(404).json({ ok: false, message: 'File not found' });

    const model = await _xlsxToModel(abs);
    return res.json({ ok: true, model });
  } catch (err) {
    console.error('[myImprovementModel] ERROR:', err);
    return res.status(500).json({ ok: false, message: 'Lỗi tải xem trước' });
  }
}
// =======================
// PM REPORT (Báo cáo sau bảo dưỡng) — CRUD trên file Excel
//  A TT | B NGƯỜI THỰC HIỆN | C NGÀY LÀM | D NGHÌN GIỜ | E LINE | F MÁY | G CỤM MÁY | H MÔ TẢ | I MÃ PART | J HÀNH ĐỘNG | K ĐỀ XUẤT GIẢI PHÁP | L HÌNH ẢNH | M CHÚ Ý
// =======================

function _pmCellText(v) {
  if (v == null) return "";
  // exceljs may return { text } / { richText }
  if (typeof v === "object") {
    if (typeof v.text === "string") return String(v.text).trim();
    if (Array.isArray(v.richText)) return v.richText.map((x) => x.text || "").join("").trim();
    if (v.result != null) return String(v.result).trim();
  }
  return String(v).trim();
}

function _pmExcelDateToYMD(v) {
  if (v == null || v === "") return "";
  if (v instanceof Date) return dayjs(v).format("YYYY-MM-DD");
  if (typeof v === "number") {
    const d = new Date((v - 25569) * 86400 * 1000);
    return dayjs(d).format("YYYY-MM-DD");
  }
  // try normalizeDate() (đã có sẵn trong file)
  const s = String(v).trim();
  const norm = normalizeDate(s);
  return norm || s;
}

function _pmFindSheet(wb) {
  const want = "BIỂU MẪU BÁO CÁO SAU BẢO DƯỠNG";
  const ws = (wb.worksheets || []).find((w) => String(w.name || "").trim() === want);
  return ws || (wb.worksheets && wb.worksheets[0]) || null;
}

function _pmFindHeaderRow(ws) {
  const max = Math.min(30, ws.rowCount || 30);
  for (let r = 1; r <= max; r++) {
    const a = _pmCellText(ws.getRow(r).getCell(1).value).toUpperCase();
    const e = _pmCellText(ws.getRow(r).getCell(5).value).toUpperCase();
    if (a === "TT" && e === "LINE") return r;
  }
  return 2; // template hiện tại header ở row 2
}

function _pmRowHasAnyData(row) {
  // check B..M
  for (let c = 2; c <= 13; c++) {
    const v = row.getCell(c).value;
    if (v != null && String(v).trim() !== "") return true;
  }
  // check TT too
  const a = row.getCell(1).value;
  if (a != null && String(a).trim() !== "") return true;
  return false;
}

function _pmFindLastDataRow(ws, dataStartRow) {
  const max = ws.rowCount || dataStartRow;
  for (let r = max; r >= dataStartRow; r--) {
    if (_pmRowHasAnyData(ws.getRow(r))) return r;
  }
  return dataStartRow - 1;
}
// ✅ Fix TT bị thiếu/NaN/undefined => renumber lại TT tuần tự (giống supervisor)
function _pmRepairTT(ws, startRow) {
  const lastRow = _pmFindLastDataRow(ws, startRow);
  let dirty = false;
  let ttRun = 1;

  for (let r = startRow; r <= lastRow; r++) {
    const row = ws.getRow(r);
    if (!_pmRowHasAnyData(row)) continue;

    const cur = Number(_pmCellText(row.getCell(1).value));
    if (!Number.isFinite(cur) || cur !== ttRun) {
      row.getCell(1).value = ttRun;
      dirty = true;
    }

    row.commit();
    ttRun++;
  }

  return { dirty, count: ttRun - 1 };
}

function _pmEnsureFile() {
  fs.mkdirSync(PM_REPORT_DIR, { recursive: true });
  fs.mkdirSync(PM_REPORT_UPLOAD_DIR, { recursive: true });
  if (fs.existsSync(PM_REPORT_XLSX)) return;
  fs.mkdirSync(path.dirname(PM_REPORT_XLSX), { recursive: true });
  if (!fs.existsSync(PM_REPORT_TEMPLATE_XLSX)) {
    throw new Error("Thiếu file template PM: " + PM_REPORT_TEMPLATE_XLSX);
  }
  fs.copyFileSync(PM_REPORT_TEMPLATE_XLSX, PM_REPORT_XLSX);
}

async function _withGlobalLock(lockKey, fn) {
  global.__EMS_LOCKS = global.__EMS_LOCKS || {};
  const locks = global.__EMS_LOCKS;

  locks[lockKey] = locks[lockKey] || Promise.resolve();

  let release;
  const p = new Promise((r) => (release = r));
  const prev = locks[lockKey];
  locks[lockKey] = prev.then(() => p);

  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function _pmGetMyDisplayName(req) {
  const user = req.session?.user || {};
  const byId = getUsersIndex();
  const u = byId.get(String(user.id || "")) || {};
  return String(u.fullName || u.username || u.name || user.fullName || user.username || user.id || "").trim();
}

async function pmReportMeta(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);
    return res.json({ ok: true, lines: myLines });
  } catch (e) {
    console.error("[pmReportMeta] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

async function pmReportList(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);
    const lineFilter = String(req.query.line || "").trim();

    if (lineFilter && !myLines.includes(lineFilter)) {
      return res.status(403).json({ ok: false, error: "Line không thuộc quyền của bạn" });
    }

    const data = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();

      const items = rows.filter((r) => {
        const line = String(r.line || "").trim();

        if (line && !myLines.includes(line)) return false;
        if (lineFilter && line !== lineFilter) return false;

        return true;
      });

      return {
        items,
        sheetName: PM_REPORT_SHEET_NAME,
      };
    });

    return res.json({ ok: true, ...data });
  } catch (e) {
    console.error("[pmReportList] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

function normalizeDate(d) {
  const out = excelDateToString(d);
  return out || null;
}

async function pmReportAdd(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);

    const payload = req.body || {};
    const line = String(payload.line || "").trim();

    if (!line || !myLines.includes(line)) {
      return res.status(400).json({ ok: false, error: "Line không hợp lệ" });
    }

    const newRow = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();

      const nguoi = _pmGetMyDisplayName(req);
      const ngayLam = normalizeDate(payload.ngayLam || payload.date || "") || "";

      const item = _pmRepoNormalizeRow({
        tt: rows.length + 1,
        nguoiThucHien: nguoi,
        ngayLam,
        nghinGio: payload.nghinGio,
        line,
        may: payload.may,
        cumMay: payload.cumMay,
        moTa: payload.moTa,
        maPart: payload.maPart,
        hanhDong: payload.hanhDong,
        deXuat: payload.deXuat,
        hinhAnh: JSON.stringify(_pmNormalizeImageFieldMulti(payload.hinhAnh)),
        chuY: payload.chuY,
        createdAt: new Date().toLocaleString("vi-VN"),
      }, rows.length);

      rows.push(item);

      const saved = await _pmWriteRowsRepo(rows);

      return saved[saved.length - 1];
    });

    return res.json({ ok: true, item: newRow });
  } catch (e) {
    console.error("[pmReportAdd] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

async function pmReportUpdate(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);

    const ttParam = String(req.params.tt || "").trim();
    const tt = Number(ttParam);

    if (!ttParam || !Number.isFinite(tt)) {
      return res.status(400).json({ ok: false, error: "TT không hợp lệ" });
    }

    const payload = req.body || {};
    const line = String(payload.line || "").trim();

    if (!line || !myLines.includes(line)) {
      return res.status(400).json({ ok: false, error: "Line không hợp lệ" });
    }

    const result = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();
      const idx = rows.findIndex(r => Number(r.tt) === tt);

      if (idx < 0) return { ok: false, error: "Không tìm thấy dòng" };

      const old = rows[idx];

      const oldList = _pmParseImageListField(old.hinhAnh);
      const newList = _pmNormalizeImageFieldMulti(payload.hinhAnh);
      const newSet = new Set(newList);

      for (const fn of oldList) {
        if (fn && !newSet.has(fn)) {
          _pmDeleteImageFilesFromJson(JSON.stringify([fn]));
        }
      }

      rows[idx] = _pmRepoNormalizeRow({
        ...old,
        tt,
        // employee không cho sửa người thực hiện
        nguoiThucHien: old.nguoiThucHien,
        ngayLam: normalizeDate(payload.ngayLam || payload.date || "") || "",
        nghinGio: payload.nghinGio,
        line,
        may: payload.may,
        cumMay: payload.cumMay,
        moTa: payload.moTa,
        maPart: payload.maPart,
        hanhDong: payload.hanhDong,
        deXuat: payload.deXuat,
        hinhAnh: JSON.stringify(newList),
        chuY: payload.chuY,
      }, idx);

      await _pmWriteRowsRepo(rows);

      return { ok: true };
    });

    if (!result.ok) return res.status(404).json(result);

    return res.json({ ok: true });
  } catch (e) {
    console.error("[pmReportUpdate] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

async function pmReportDelete(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);

    const ttParam = String(req.params.tt || "").trim();
    const tt = Number(ttParam);

    if (!ttParam || !Number.isFinite(tt)) {
      return res.status(400).json({ ok: false, error: "TT không hợp lệ" });
    }

    const result = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();
      const idx = rows.findIndex(r => Number(r.tt) === tt);

      if (idx < 0) return { ok: false, error: "Không tìm thấy dòng" };

      const old = rows[idx];
      const line = String(old.line || "").trim();

      if (line && !myLines.includes(line)) {
        return { ok: false, error: "Line không thuộc quyền của bạn" };
      }

      _pmDeleteImageFilesFromJson(old.hinhAnh);

      rows.splice(idx, 1);

      await _pmWriteRowsRepo(rows);

      return { ok: true };
    });

    if (!result.ok) return res.status(403).json(result);

    return res.json({ ok: true });
  } catch (e) {
    console.error("[pmReportDelete] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

async function pmReportUploadImage(req, res) {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: "Thiếu file ảnh" });

    const buf = req.file.buffer;
    if (!buf || !buf.length) return res.status(500).json({ ok: false, error: "Không đọc được dữ liệu ảnh" });

    // đảm bảo thư mục uploads tồn tại
    try {
      if (!fs.existsSync(PM_REPORT_UPLOAD_DIR)) fs.mkdirSync(PM_REPORT_UPLOAD_DIR, { recursive: true });
    } catch { }

    const mime = String(req.file.mimetype || "image/png").toLowerCase();
    const ext =
      mime.includes("png") ? ".png" :
        (mime.includes("jpg") || mime.includes("jpeg")) ? ".jpg" :
          mime.includes("webp") ? ".webp" : ".png";

    const fileName = `PM_${Date.now()}_${uuidv4().slice(0, 8)}${ext}`;
    const abs = path.join(PM_REPORT_UPLOAD_DIR, fileName);
    fs.writeFileSync(abs, buf);

    return res.json({
      ok: true,
      fileName,
      url: `/api/employee/pm-report/image/${encodeURIComponent(fileName)}`,
    });
  } catch (e) {
    console.error("[pmReportUploadImage] ERROR:", e);
    return res.status(500).json({ ok: false, error: "Lỗi server" });
  }
}

function pmReportGetImage(req, res) {
  try {
    const name = String(req.params.name || "").trim();
    // filename do server generate -> chỉ cho phép an toàn
    if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) {
      return res.status(400).send("Bad name");
    }

    const base = path.resolve(PM_REPORT_UPLOAD_DIR) + path.sep;
    const abs = path.resolve(PM_REPORT_UPLOAD_DIR, name);
    if (!abs.startsWith(base)) return res.status(400).send("Bad path");
    if (!fs.existsSync(abs)) return res.status(404).send("Not found");

    return res.sendFile(abs);
  } catch (e) {
    console.error("[pmReportGetImage] ERROR:", e);
    return res.status(500).send("Server error");
  }
}

// =======================
// EXPORTS
// =======================
module.exports = {
  // shift
  currentShift,
  handoverShift,
  checkinShift,
  submitHandover,

  // history / schedule
  myHistory,
  weeklySchedule,

  // detail / tasks
  getHandoverDetail,
  getHandoverTasks,

  // lines
  myLines,

  // improvements
  listMyImprovements,
  getMyImprovementEditData,
  createImprovement,
  updateMyImprovement,
  downloadMyImprovementFile,
  improveTemplateModel,
  myImprovementModel,
  pmReportMeta,
  pmReportList,
  pmReportAdd,
  pmReportUpdate,
  pmReportDelete,
  pmReportUploadImage,
  pmReportGetImage,
};
