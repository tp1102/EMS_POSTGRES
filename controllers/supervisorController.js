/**
 * supervisorController.js
 */

const path = require('path');
const dayjs = require('dayjs');
const { v4: uuidv4 } = require('uuid');
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const { readSheet, writeSheet } = require('../utils/excel');
const {
  readShifts,
  writeShifts,
  readShiftMaster,
} = require('../repositories/shiftRepo');
const {
  readCheckins,
} = require('../repositories/checkinRepo');
const {
  readHandovers,
} = require('../repositories/handoverRepo');
const {
  readTasks,
} = require('../repositories/taskRepo');
const {
  readImprovements,
  writeImprovements,
} = require('../repositories/improvementRepo');
const {
  readPmSheetRows,
  writePmSheetRows,
} = require("../repositories/pmPrRepo");
const {
  readShiftAdjustments,
  writeShiftAdjustments,
} = require("../repositories/legacyCleanupRepo");

const fs = require('fs');
const { addNotificationRecord } = require('../utils/notificationCenter');

// ===================== FILE PATH =====================
const USERS_XLSX = path.join(__dirname, '..', 'data', 'users.xlsx');
const SHIFTS_XLSX = path.join(__dirname, '..', 'data', 'shifts.xlsx');
const HANDOVERS_XLSX = path.join(__dirname, '..', 'data', 'handovers.xlsx');
const CHECKINS_XLSX = path.join(__dirname, '..', 'data', 'checkins.xlsx');
const ADJUST_XLSX = path.join(__dirname, '..', 'data', 'adjustments.xlsx');
const TASKS_XLSX = path.join(__dirname, '..', 'data', 'tasks.xlsx');
const OLD_TIMESHEET_API_URL = process.env.OLD_TIMESHEET_API_URL || "";
const OLD_TIMESHEET_API_TOKEN = process.env.OLD_TIMESHEET_API_TOKEN || "";

async function _readShiftRows() {
  return readShifts();
}

async function _writeShiftRows(rows) {
  return writeShifts(rows);
}

async function _readCheckinRows() {
  return readCheckins();
}

async function _readHandoverRows() {
  return readHandovers();
}

async function _readShiftMasterRows() {
  return readShiftMaster();
}

async function _readTaskRows() {
  return readTasks();
}

function _normalizeShiftRowsForMap(rows) {
  return (rows || []).map((s) => ({
    ...s,
    employeeId: String(s.employeeId || s.userId || ""),
    date: excelDateToString(s.date),
    shiftId: String(s.shiftId || ""),
    shiftName: String(s.shiftName || "").trim(),
    line: String(s.line || "").trim(),
  }));
}

function _buildShiftMaps(shifts) {
  const shiftMapFull = new Map();
  const shiftMapEmpShift = new Map();
  const shiftMapEmpDate = new Map();

  _normalizeShiftRowsForMap(shifts).forEach((s) => {
    const emp = String(s.employeeId || "");
    const d = excelDateToString(s.date);
    const sid = String(s.shiftId || "");

    if (emp && d && sid) shiftMapFull.set(`${emp}|${d}|${sid}`, s);
    if (emp && sid && !shiftMapEmpShift.has(`${emp}|${sid}`)) shiftMapEmpShift.set(`${emp}|${sid}`, s);
    if (emp && d && !shiftMapEmpDate.has(`${emp}|${d}`)) shiftMapEmpDate.set(`${emp}|${d}`, s);
  });

  return {
    shiftMapFull,
    shiftMapEmpShift,
    shiftMapEmpDate,
  };
}

// ===================== IMPROVEMENTS =====================
const IMPROVEMENTS_XLSX = path.join(__dirname, '..', 'data', 'improvements.xlsx');
const IMPROVEMENTS_DIR = path.join(__dirname, '..', 'data', 'improvements_files'); // file excel đề xuất
const IMPROVE_UPLOAD_DIR = path.join(IMPROVEMENTS_DIR, 'improve_uploads');          // ảnh upload đề xuất
const IMPROVE_UPLOAD_WEB_PREFIX = '/uploads/improve_uploads';
const IMPROVE_TEMPLATE_XLSX = path.join(__dirname, '..', 'data', 'Template', 'Bieu_mau_de_xuat_cai_tien_chuan.xlsx');

function _safeRole(v) {
  return String(v || '').trim().toLowerCase();
}

function _getAdminUsers() {
  try {
    return (readSheet(USERS_XLSX, 'users') || [])
      .filter((u) => ['admin', 'superadmin'].includes(_safeRole(u.role)))
      .map((u) => ({
        id: String(u.id || '').trim(),
        fullName: String(u.fullName || u.name || u.username || u.id || '').trim(),
      }))
      .filter((u) => u.id);
  } catch (e) {
    console.error('[_getAdminUsers] ERROR:', e);
    return [];
  }
}

async function _notifyAdminsImproveSubmitted({ improveId, code, tenDeXuat, line, employeeName, createdRole }) {
  try {
    const admins = _getAdminUsers();
    if (!admins.length) return;

    const title = 'Có đề xuất cải tiến mới';
    const body = `${employeeName || 'Người dùng'} vừa tạo đề xuất ${code ? `[${code}] ` : ''}${tenDeXuat || ''}`
      + (line ? ` (Line ${line})` : '')
      + (createdRole ? `. Vai trò tạo: ${createdRole}` : '');

    for (const ad of admins) {
      await addNotificationRecord(ad.id, {
        title,
        body,
        meta: {
          type: 'improvement-submitted',
          improvementId: String(improveId || ''),
          code: String(code || ''),
          tenDeXuat: String(tenDeXuat || ''),
          line: String(line || ''),
          createdByName: String(employeeName || ''),
          createdRole: String(createdRole || ''),
        },
      });
    }
  } catch (e) {
    console.error('[_notifyAdminsImproveSubmitted] ERROR:', e);
  }
}

async function _notifyImproveOwnerStatus({ ownerId, actorName, id, code, tenDeXuat, line, nextStatus, comment }) {
  try {
    const targetId = String(ownerId || '').trim();
    if (!targetId) return;

    const statusLabelMap = {
      confirmed: 'đã được xác nhận',
      approved: 'đã được duyệt',
      rejected: 'đã bị từ chối',
      neededit: 'cần chỉnh sửa',
    };

    const titleMap = {
      confirmed: 'Đề xuất cải tiến đã được xác nhận',
      approved: 'Đề xuất cải tiến đã được duyệt',
      rejected: 'Đề xuất cải tiến bị từ chối',
      neededit: 'Đề xuất cải tiến cần chỉnh sửa',
    };

    const statusKey = String(nextStatus || '').trim().toLowerCase();
    const title = titleMap[statusKey] || 'Cập nhật đề xuất cải tiến';
    const body = `${actorName || 'Admin'} thông báo đề xuất ${code ? `[${code}] ` : ''}${tenDeXuat || ''} ${statusLabelMap[statusKey] || 'đã được cập nhật'}`
      + (line ? ` (Line ${line})` : '')
      + (comment ? `. Nội dung: ${comment}` : '');

    await addNotificationRecord(targetId, {
      title,
      body,
      meta: {
        type: 'improvement-status',
        improvementId: String(id || ''),
        code: String(code || ''),
        tenDeXuat: String(tenDeXuat || ''),
        line: String(line || ''),
        status: statusKey,
        comment: String(comment || ''),
      },
    });
  } catch (e) {
    console.error('[_notifyImproveOwnerStatus] ERROR:', e);
  }
}

// =======================
// PM REPORT (Báo cáo sau bảo dưỡng)
// =======================
// PM REPORT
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
    if (String(fn).startsWith("data:image")) continue;

    _pmDeleteImageFileSafe(fn);
  }
}

// =======================
// PM REPORT IMAGE HELPERS (SAVE FILE, NO BASE64 IN EXCEL)
// =======================
function _pmEnsureUploadDir() {
  try {
    if (!fs.existsSync(PM_REPORT_UPLOAD_DIR)) fs.mkdirSync(PM_REPORT_UPLOAD_DIR, { recursive: true });
  } catch { }
}

function _pmIsSafeFileName(name) {
  return !!name && /^[a-zA-Z0-9._-]+$/.test(String(name));
}

function _pmExtFromMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("jpg") || m.includes("jpeg")) return ".jpg";
  if (m.includes("webp")) return ".webp";
  return ".png";
}

function _pmSaveImageBuffer(buf, mime) {
  _pmEnsureUploadDir();
  const ext = _pmExtFromMime(mime);
  const fileName = `PM_${Date.now()}_${uuidv4().slice(0, 8)}${ext}`;
  const abs = path.join(PM_REPORT_UPLOAD_DIR, fileName);
  fs.writeFileSync(abs, buf);
  return fileName;
}

function _pmTrySaveDataUrl(dataUrl) {
  const s = String(dataUrl || "").trim();
  const m = s.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return "";
  const mime = m[1];
  const b64 = m[2];
  const buf = Buffer.from(b64, "base64");
  if (!buf || !buf.length) return "";
  return _pmSaveImageBuffer(buf, mime);
}

function _pmDeleteImageFileSafe(name) {
  const nm = String(name || "").trim();
  if (!_pmIsSafeFileName(nm)) return;
  const base = path.resolve(PM_REPORT_UPLOAD_DIR) + path.sep;
  const abs = path.resolve(PM_REPORT_UPLOAD_DIR, nm);
  if (!abs.startsWith(base)) return;
  if (fs.existsSync(abs)) {
    try { fs.unlinkSync(abs); } catch { }
  }
}

// Nhận hinhAnh từ FE:
// - nếu là dataURL => convert thành file và trả filename
// - nếu là filename => giữ nguyên
// - nếu rỗng => ""
function _pmNormalizeAndSaveImageField(hinhAnhVal) {
  const v = String(hinhAnhVal || "").trim();
  if (!v) return "";
  if (v.startsWith("data:image")) return _pmTrySaveDataUrl(v);
  if (_pmIsSafeFileName(v)) return v;
  return ""; // chặn mọi thứ lạ -> tránh corrupt + path traversal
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

function _pmNormalizeAndSaveImageFieldMulti(v) {
  const arr = _pmParseImageListField(v);
  const out = [];
  for (const x of arr) {
    const val = String(x || "").trim();
    if (!val) continue;
    if (val.startsWith("data:image")) {
      const fn = _pmTrySaveDataUrl(val);
      if (fn) out.push(fn);
    } else if (_pmIsSafeFileName(val)) {
      out.push(val);
    }
  }
  return Array.from(new Set(out));
}

// ===================== LINE ACCESS =====================
function normalizeLines(str) {
  return String(str || "")
    .replace(/[.;]/g, ",")          // biến 15.16, 8.9 → 15,16, 8,9
    .split(",")
    .map(x => String(x).trim())
    .filter(Boolean);
}

function getMyLines(user) {
  if (!user) return [];
  return normalizeLines(user.lines || user.line);
}

// ===================== USERS INDEX (read users.xlsx for name + line access) =====================
let _usersIndexCache = { mtime: 0, at: 0, ttlMs: 30000, byId: new Map() };

function _buildUsersIndex(rows) {
  const byId = new Map();
  for (const r of (rows || [])) {
    const id = String(r.id ?? "").trim();
    if (!id) continue;

    const rawLines = String(r.lines || r.line || "").trim();
    const lines = rawLines
      ? rawLines
        .replace(/[.;]/g, ",")     // 15.16 -> 15,16
        .split(/[,|\n]+/)          // ❗ không split whitespace
        .map((x) => String(x).trim())
        .filter(Boolean)
      : [];

    const uniq = Array.from(new Set(lines)).sort();
    byId.set(id, { ...r, _lines: uniq });
  }
  return byId;
}

function getUsersIndex() {
  const now = Date.now();
  let mtime = 0;
  try { mtime = fs.statSync(USERS_XLSX).mtimeMs || 0; } catch { mtime = 0; }

  const hit = _usersIndexCache;
  if (hit.byId && hit.mtime === mtime && (now - hit.at) < hit.ttlMs) return hit.byId;

  // sheet name thường là "users" (giống employeeController.js)
  const rows = readSheet(USERS_XLSX, "users");
  const byId = _buildUsersIndex(rows);

  _usersIndexCache = { ...hit, mtime, at: now, byId };
  return byId;
}

function getUserLines(userId) {
  const byId = getUsersIndex();
  const u = byId.get(String(userId)) || null;
  if (!u) return [];
  return Array.isArray(u._lines) ? u._lines : [];
}

function linesIntersect(a, b) {
  const A = new Set((a || []).map(String));
  for (const x of (b || [])) {
    if (A.has(String(x))) return true;
  }
  return false;
}

function cellLines(cell) {
  return normalizeLines(cell).map(String);
}
function cellHasAnyLine(cell, allowedLines) {
  return linesIntersect(cellLines(cell), (allowedLines || []).map(String));
}
function cellHasLine(cell, line) {
  const l = String(line || "").trim();
  if (!l) return false;
  return cellLines(cell).includes(l);
}


// ===================== DATE HELPERS =====================
function excelDateToString(v) {
  if (v == null) return null;

  // Excel serial (≈ 40000–60000) -> ngày
  if (typeof v === 'number') {
    const date = new Date((v - 25569) * 86400 * 1000);
    return date.toISOString().split('T')[0]; // YYYY-MM-DD
  }

  if (v instanceof Date) {
    return dayjs(v).format('YYYY-MM-DD');
  }

  if (typeof v === 'string') {
    const s = v.trim();

    // Nếu parse được bằng dayjs thì dùng luôn
    const d = dayjs(s);
    if (d.isValid()) return d.format('YYYY-MM-DD');

    // fallback dd/mm/yyyy hoặc dd-mm-yyyy
    if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(s)) {
      const [dd, mm, yyyy] = s.includes('/') ? s.split('/') : s.split('-');
      return `${yyyy}-${mm}-${dd}`;
    }

    return s;
  }

  return String(v);
}

function normalizeDate(d) {
  const out = excelDateToString(d);
  return out || null;
}

function excelTimeToString(v) {
  if (!v) return "";
  if (v instanceof Date) {
    const h = String(v.getHours()).padStart(2, '0');
    const m = String(v.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  if (typeof v === 'number') {
    const totalMinutes = Math.round(v * 24 * 60);
    const h = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
    const m = String(totalMinutes % 60).padStart(2, '0');
    return `${h}:${m}`;
  }
  if (typeof v === 'string') {
    // cố gắng lấy HH:MM
    return v.slice(0, 5);
  }
  return "";
}

// ===================== ISO WEEK HELPERS (Mon -> Sun) =====================
function isoWeekInfo(dateObj = new Date()) {
  // ISO week: week starts Monday, week 1 is the week with Jan 4th
  const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // nearest Thu
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return { year: isoYear, week };
}

function isoWeekMondayDate(isoYear, isoWeek) {
  // returns Date (UTC) of Monday of ISO week
  const simple = new Date(Date.UTC(isoYear, 0, 1 + (isoWeek - 1) * 7));
  const dow = simple.getUTCDay() || 7;
  if (dow <= 4) simple.setUTCDate(simple.getUTCDate() - dow + 1);
  else simple.setUTCDate(simple.getUTCDate() + 8 - dow);
  return simple;
}

function parseWeekStr(weekStr) {
  const m = String(weekStr || '').trim().match(/^(\d{4})-W(\d{1,2})$/);
  if (m) return { year: Number(m[1]), week: Number(m[2]) };
  return isoWeekInfo(new Date());
}

function isoWeekRange(weekStr) {
  const { year, week } = parseWeekStr(weekStr);
  const mon = isoWeekMondayDate(year, week);
  const start = dayjs(mon).format('YYYY-MM-DD');
  const end = dayjs(mon).add(6, 'day').format('YYYY-MM-DD');
  return { year, week, start, end };
}

function inDateRange(dateStr, start, end) {
  if (!dateStr) return false;
  // YYYY-MM-DD so lexical compare works
  return String(dateStr) >= String(start) && String(dateStr) <= String(end);
}

function classifyShiftName(startTimeStr, endTimeStr) {
  // tạm phân loại theo giờ bắt đầu
  const [h] = String(startTimeStr || "").split(':').map(Number);
  if (isNaN(h)) return 'Ca sáng';
  if (h >= 21 || h < 6) return 'Ca đêm';
  if (h >= 12 && h < 18) return 'Ca chiều';
  return 'Ca sáng';
}

// ===================== TIME HELPERS =====================
function timeToMinutes(t) {
  if (!t) return 0;
  const [h, m] = String(t).split(':');
  const hh = parseInt(h, 10) || 0;
  const mm = parseInt(m, 10) || 0;
  return hh * 60 + mm;
}

// Hỗ trợ ca qua đêm: nếu end <= start => cộng thêm 24h
function timeRangesOverlap(startA, endA, startB, endB) {
  let sA = timeToMinutes(startA);
  let eA = timeToMinutes(endA);
  let sB = timeToMinutes(startB);
  let eB = timeToMinutes(endB);

  if (eA <= sA) eA += 24 * 60;
  if (eB <= sB) eB += 24 * 60;

  return !(eA <= sB || sA >= eB);
}
// ===================== GIAO CA CONTENT PARSER =====================
function parseHandoverContent(inspectionJson) {
  if (!inspectionJson) return "";

  let obj = inspectionJson;
  if (typeof obj === "string") {
    try { obj = JSON.parse(obj); } catch { return inspectionJson; }
  }

  // Ẩn hẳn các key không muốn hiển thị trong lịch sử
  const hiddenKeys = new Set(["trongCaThietBi"]); // "Thiết bị thay thế / bảo trì"

  const map = {
    nhanCaNoiDung: "Nội dung",
    nhan3H: "3H",
    nhanA3H: "3H", // tương thích dữ liệu cũ
    nhan5S: "5S",
    nhanCCDC: "CCDC",
    nhanBHLD: "BHLD",
    trongCaSuCo: "Sự cố",
    // trongCaThietBi: "Thiết bị", // ❌ đã ẩn bằng hiddenKeys
    giaoCaTinhTrang: "Tình trạng",
    giaoCaCongViec: "Công việc",
    giaoCaTonDong: "Tồn đọng",
    handoverItems: "Bàn giao máy",
  };

  if (Array.isArray(obj)) {
    return obj
      .map((i) => {
        if (typeof i === "string") return i;
        if (typeof i === "object" && i) {
          return Object.entries(i)
            .filter(([k, v]) => v && !hiddenKeys.has(k))
            .map(([k, v]) => `${map[k] || k}: ${v}`)
            .join(", ");
        }
        return String(i);
      })
      .join("\n");
  }

  if (typeof obj === "object" && obj) {
    return Object.entries(obj)
      .filter(([k, v]) => v && !hiddenKeys.has(k))
      .map(([k, v]) => `${map[k] || k}: ${v}`)
      .join("\n");
  }

  return String(obj);
}
// ===================== EXPORT HANDOVER HISTORY HELPERS =====================
function safeJsonParse(v) {
  if (!v) return null;
  if (typeof v === "object") return v;
  if (typeof v !== "string") return null;
  try { return JSON.parse(v); } catch { return null; }
}

function pickFirst(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    if (obj[k] != null && String(obj[k]).trim() !== "") return obj[k];
  }
  return "";
}

function normalizeBool(v) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const s = String(v || "").trim().toLowerCase();
  return ["true", "1", "yes", "y", "x", "done", "hoàn thành", "hoan thanh"].includes(s);
}

/**
 * Extract máy/cụm/chi tiết từ inspectionJson.handoverItems (nếu có).
 * Trả ra mảng item dạng { may, cumMay, chiTietMay, suCoItem, giaoSauItem }
 */
function extractHandoverItems(inspectionJsonObj) {
  const obj = inspectionJsonObj && typeof inspectionJsonObj === "object" ? inspectionJsonObj : null;
  if (!obj) return [];

  let items = obj.handoverItems;
  if (!items) return [];

  // có trường hợp handoverItems bị stringify
  if (typeof items === "string") {
    try { items = JSON.parse(items); } catch { items = []; }
  }

  if (!Array.isArray(items)) return [];

  const mayKeys = ["may", "Máy", "machine", "thietBi", "Thiết bị", "trongCaThietBi", "device"];
  const cumKeys = ["cumMay", "cụm máy", "cum", "cluster", "nhomMay", "nhóm máy", "group"];
  const chiTietKeys = ["chiTietMay", "chi tiết máy", "chiTiet", "detail", "moTa", "mô tả"];
  const suCoKeys = ["suCo", "sự cố", "trongCaSuCo", "incident", "issue"];
  const giaoSauKeys = ["congViecGiaoSau", "giaoCaCongViec", "giaoCaTonDong", "nextShiftWork", "tonDong"];

  return items.map(it => {
    if (!it || typeof it !== "object") return { may: String(it || ""), cumMay: "", chiTietMay: "", suCoItem: "", giaoSauItem: "" };

    return {
      may: String(pickFirst(it, mayKeys) || ""),
      cumMay: String(pickFirst(it, cumKeys) || ""),
      chiTietMay: String(pickFirst(it, chiTietKeys) || ""),
      suCoItem: String(pickFirst(it, suCoKeys) || ""),
      giaoSauItem: String(pickFirst(it, giaoSauKeys) || ""),
    };
  });
}

function buildTasksMap(tasksRows) {
  // key: employeeId|date|shiftName -> [ {task,isDone}... ]
  const map = new Map();

  for (const t of tasksRows) {
    const emp = String(t.employeeId || "");
    const date = excelDateToString(t.date);
    const shiftName = String(t.shiftName || "").trim();

    const key = `${emp}|${date}|${shiftName}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({
      task: String(t.task || "").trim(),
      isDone: normalizeBool(t.isDone),
    });
  }

  return map;
}

function formatTasks(list) {
  if (!list || list.length === 0) return "";
  // VD: "Vệ sinh máy (✅), Kiểm tra dầu (⏳)"
  return list
    .filter(x => x && x.task)
    .map(x => `${x.task} (${x.isDone ? "✅" : "⏳"})`)
    .join(", ");
}

// =====================================================
// 📌 1) LỊCH SỬ GIAO CA (JOIN SHIFTS + HANDOVERS)
// =====================================================
async function linesHistory(req, res) {
  const user = req.session.user;
  const lines = getMyLines(user).map(String);

  const handovers = await _readHandoverRows();
  const shifts = await _readShiftRows();

  const shiftMapFull = new Map();
  const shiftMapEmpShift = new Map();
  const shiftMapEmpDate = new Map();
  const users = readSheet(USERS_XLSX, "users"); // ✅ FIX: load users để map tên  
  const userNameMap = new Map();
  users.forEach(u => {
    const id = String(u.id || "").trim();
    const name = String(u.fullName || u.username || u.name || "").trim();
    if (id) userNameMap.set(id, name || id);
  });
  shifts.forEach(s => {
    const emp = String(s.employeeId || "");
    const d = excelDateToString(s.date);
    const sid = String(s.shiftId || "");

    if (emp && d && sid) shiftMapFull.set(`${emp}|${d}|${sid}`, s);
    if (emp && sid && !shiftMapEmpShift.has(`${emp}|${sid}`)) shiftMapEmpShift.set(`${emp}|${sid}`, s);
    if (emp && d && !shiftMapEmpDate.has(`${emp}|${d}`)) shiftMapEmpDate.set(`${emp}|${d}`, s);
  });

  const mapped = handovers.map(h => {
    const emp = String(h.employeeId || "");
    const d = excelDateToString(h.date);
    const sid = String(h.shiftId || "");

    const key1 = `${emp}|${d}|${sid}`;
    const key2 = `${emp}|${sid}`;
    const key3 = `${emp}|${d}`;

    const s = shiftMapFull.get(key1) ?? shiftMapEmpShift.get(key2) ?? shiftMapEmpDate.get(key3);
    const shiftName = s?.shiftName || sid || "";
    const line = s?.line || h.line;
    const empName = String(h.employeeName || "").trim() || userNameMap.get(emp) || emp;

    return {
      id: String(h.id || ""),
      date: d,
      employeeId: emp,
      employeeName: empName,
      shiftId: sid,
      shiftName,
      line: String(line || ""),
      submittedAt: excelDateToString(h.submittedAt),
      handoverContent: parseHandoverContent(h.inspectionJson),
    };
  });

  const out = mapped
    .filter(r => cellHasAnyLine(r.line, lines))
    // mới nhất lên trước (date desc, fallback submittedAt desc)
    .sort((a, b) => {
      const da = String(a.date || "");
      const db = String(b.date || "");
      if (da !== db) return db.localeCompare(da);
      const sa = String(a.submittedAt || "");
      const sb = String(b.submittedAt || "");
      return sb.localeCompare(sa);
    });

  return res.json({ items: out });
}

// =====================================================
// 📌 1B) BIỂU ĐỒ CHECK-IN vs GIAO CA (THEO TUẦN)
// =====================================================
async function weeklyCheckinHandoverStats(req, res) {
  try {
    const user = req.session.user;
    const allowedLines = getMyLines(user).map(String);
    if (!allowedLines.length) {
      return res.json({ ok: true, range: null, days: [], totals: { checkins: 0, handovers: 0 } });
    }

    const weekStr = String(req.query.week || "").trim();    // "2025-W51"
    const lineFilter = String(req.query.line || "").trim(); // optional
    const { year, week, start, end } = isoWeekRange(weekStr);

    const shifts = await _readShiftRows();
    const {
      shiftMapFull,
      shiftMapEmpShift,
      shiftMapEmpDate,
    } = _buildShiftMaps(shifts);

    const dateList = Array.from({ length: 7 }).map((_, i) => dayjs(start).add(i, "day").format("YYYY-MM-DD"));
    const dayMap = new Map(dateList.map(d => [d, { date: d, checkins: 0, handovers: 0 }]));

    // ---- CHECKINS ----
    const checkinsRaw = await _readCheckinRows();
    const seenCheckin = new Set(); // de-dup employee|date|shiftId

    checkinsRaw.forEach(c => {
      const emp = String(c.employeeId || "");
      const sid = String(c.shiftId || "");
      const d = excelDateToString(c.checkinTime);
      if (!emp || !sid || !d) return;
      if (!inDateRange(d, start, end)) return;

      const s = shiftMapFull.get(`${emp}|${d}|${sid}`) ??
        shiftMapEmpShift.get(`${emp}|${sid}`) ??
        shiftMapEmpDate.get(`${emp}|${d}`);

      const line = String((s?.line ?? c.line ?? "") || "").trim();
      if (!line) return;
      if (!cellHasAnyLine(line, allowedLines)) return;
      if (lineFilter && !cellHasLine(line, lineFilter)) return;

      const uniq = `${emp}|${d}|${sid}`;
      if (seenCheckin.has(uniq)) return;
      seenCheckin.add(uniq);

      const item = dayMap.get(d);
      if (item) item.checkins += 1;
    });

    // ---- HANDOVERS ----
    const handoversRaw = await _readHandoverRows();
    const seenHandover = new Set(); // de-dup employee|date|shiftId

    handoversRaw.forEach(h => {
      const emp = String(h.employeeId || "");
      const sid = String(h.shiftId || "");
      const d = excelDateToString(h.date);
      if (!emp || !sid || !d) return;
      if (!inDateRange(d, start, end)) return;

      const s = shiftMapFull.get(`${emp}|${d}|${sid}`) ??
        shiftMapEmpShift.get(`${emp}|${sid}`) ??
        shiftMapEmpDate.get(`${emp}|${d}`);

      const line = String((s?.line ?? h.line ?? "") || "").trim();
      if (!line) return;
      if (!cellHasAnyLine(line, allowedLines)) return;
      if (lineFilter && !cellHasLine(line, lineFilter)) return;

      const uniq = `${emp}|${d}|${sid}`;
      if (seenHandover.has(uniq)) return;
      seenHandover.add(uniq);

      const item = dayMap.get(d);
      if (item) item.handovers += 1;
    });

    const days = dateList.map(d => dayMap.get(d));
    const totals = days.reduce((acc, x) => {
      acc.checkins += Number(x?.checkins || 0);
      acc.handovers += Number(x?.handovers || 0);
      return acc;
    }, { checkins: 0, handovers: 0 });

    return res.json({
      ok: true,
      range: { year, week, start, end },
      days,
      totals,
    });
  } catch (err) {
    console.error("[weeklyCheckinHandoverStats] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Lỗi lấy dữ liệu biểu đồ tuần" });
  }
}

// =====================================================
// 📌 EXPORT: LỊCH SỬ GIAO CA -> EXCEL (handovers.xlsx + tasks.xlsx)
// (Styled by ExcelJS)
// =====================================================
async function exportHandoverHistory(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLines(user).map(String);

    const handovers = await _readHandoverRows();
    const shifts = await _readShiftRows();
    const users = readSheet(USERS_XLSX, "users");
    const tasksRows = await _readTaskRows();

    // Map tên nhân viên
    const userNameMap = new Map();
    users.forEach(u => {
      const id = String(u.id || "");
      const name = u.fullName || u.username || u.name || "";
      if (id) userNameMap.set(id, String(name));
    });

    // Map shift để lấy line + shiftName
    const shiftMapFull = new Map();
    const shiftMapEmpShift = new Map();
    const shiftMapEmpDate = new Map();

    shifts.forEach(s => {
      const emp = String(s.employeeId || "");
      const d = excelDateToString(s.date);
      const sid = String(s.shiftId || "");

      if (emp && d && sid) shiftMapFull.set(`${emp}|${d}|${sid}`, s);
      if (emp && sid && !shiftMapEmpShift.has(`${emp}|${sid}`)) shiftMapEmpShift.set(`${emp}|${sid}`, s);
      if (emp && d && !shiftMapEmpDate.has(`${emp}|${d}`)) shiftMapEmpDate.set(`${emp}|${d}`, s);
    });

    // Map tasks theo ca
    const tasksMap = buildTasksMap(tasksRows);

    // Build rows export
    const exportRows = [];

    for (const h of handovers) {
      const emp = String(h.employeeId || "");
      const d = excelDateToString(h.date);
      const sid = String(h.shiftId || "");

      const s =
        shiftMapFull.get(`${emp}|${d}|${sid}`) ??
        shiftMapEmpShift.get(`${emp}|${sid}`) ??
        shiftMapEmpDate.get(`${emp}|${d}`);

      const line = String(s?.line || "");
      const shiftName = String(s?.shiftName || sid || "").trim();

      if (!cellHasAnyLine(line, myLines)) continue;

      const empName = String(h.employeeName || "").trim() || userNameMap.get(emp) || emp;

      // parse inspectionJson
      const inspectionObj =
        safeJsonParse(h.inspectionJson) ||
        (typeof h.inspectionJson === "object" ? h.inspectionJson : null) ||
        {};

      // ✅ đổi tên logic: nội dung vẫn lấy từ trường "trongCaSuCo", nhưng cột export sẽ tên mới
      const congViecDaLamTrongCa = String(
        pickFirst(inspectionObj, ["trongCaSuCo", "suCo", "Sự cố", "su_co", "incident"]) || ""
      );

      const giaoSau = String(
        pickFirst(inspectionObj, ["giaoCaCongViec", "giaoCaTonDong", "congViecGiaoSau", "nextShiftWork"]) || ""
      );

      // machine items (nếu có)
      const items = extractHandoverItems(inspectionObj);

      // tasks summary (per employee + shiftName + date)
      const taskKey = `${emp}|${d}|${shiftName}`;
      const tasksInShift = formatTasks(tasksMap.get(taskKey) || []);

      // Nếu không có handoverItems -> vẫn xuất 1 dòng
      if (!items || items.length === 0) {
        exportRows.push({
          ngayGiaoCa: d,
          line,
          tenNhanVien: empName,
          ca: shiftName,
          may: "",
          cumMay: "",
          chiTietMay: "",
          congViecDaLamTrongCa: congViecDaLamTrongCa,
          congViecGiaoChoCaSau: giaoSau,
          nhiemVuTrongCa: tasksInShift,
        });
        continue;
      }

      // Có nhiều máy -> mỗi máy 1 dòng
      for (const it of items) {
        exportRows.push({
          ngayGiaoCa: d,
          line,
          tenNhanVien: empName,
          ca: shiftName,
          may: it.may || "",
          cumMay: it.cumMay || "",
          chiTietMay: it.chiTietMay || "",
          congViecDaLamTrongCa: (it.suCoItem || congViecDaLamTrongCa || ""),
          congViecGiaoChoCaSau: (it.giaoSauItem || giaoSau || ""),
          nhiemVuTrongCa: tasksInShift,
        });
      }
    }

    // =========================
    // ✅ ExcelJS: style đẹp, dễ nhìn
    // =========================
    const wb = new ExcelJS.Workbook();
    wb.creator = "EMS";
    wb.created = new Date();

    const ws = wb.addWorksheet("LichSuGiaoCa", {
      views: [{ state: "frozen", ySplit: 4 }], // freeze đến hết header (row 4)
      pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0, orientation: "landscape" },
    });

    // Title row (row 1)
    ws.mergeCells(1, 1, 1, 10); // A1:J1
    const titleCell = ws.getCell("A1");
    titleCell.value = "LỊCH SỬ GIAO CA";
    titleCell.font = { bold: true, size: 16 };
    titleCell.alignment = { vertical: "middle", horizontal: "center" };
    ws.getRow(1).height = 26;

    // Info row (row 2)
    ws.mergeCells(2, 1, 2, 10);
    const infoCell = ws.getCell("A2");
    const nowStr = dayjs().format("YYYY-MM-DD HH:mm");
    infoCell.value = `Xuất lúc: ${nowStr} | Người xuất: ${String(user?.fullName || user?.username || user?.id || "")}`;
    infoCell.font = { italic: true, size: 10 };
    infoCell.alignment = { vertical: "middle", horizontal: "center" };
    ws.getRow(2).height = 18;

    // Blank separator (row 3)
    ws.mergeCells(3, 1, 3, 10);
    ws.getRow(3).height = 6;

    // Columns definition (KHÔNG set "header" để tránh ExcelJS tự ghi header vào row 1)
    ws.columns = [
      { key: "ngayGiaoCa", width: 13 },
      { key: "line", width: 10 },
      { key: "tenNhanVien", width: 22 },
      { key: "ca", width: 12 },
      { key: "may", width: 16 },
      { key: "cumMay", width: 16 },
      { key: "chiTietMay", width: 28 },
      { key: "congViecDaLamTrongCa", width: 34 },
      { key: "congViecGiaoChoCaSau", width: 34 },
      { key: "nhiemVuTrongCa", width: 46 },
    ];

    // ✅ Ghi header đúng vào ROW 4
    ws.getRow(4).values = [
      "Ngày giao ca",
      "Line",
      "Tên nhân viên",
      "Ca",
      "Máy",
      "Cụm máy",
      "Chi tiết máy",
      "Công việc đã làm trong ca",
      "Công việc giao cho ca sau",
      "Các nhiệm vụ được giao trong ca + trạng thái",
    ];

    // Header style (row 4)
    const headerRow = ws.getRow(4);
    headerRow.height = 22;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F5597" } };
      cell.border = {
        top: { style: "thin", color: { argb: "FFBFBFBF" } },
        left: { style: "thin", color: { argb: "FFBFBFBF" } },
        bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
        right: { style: "thin", color: { argb: "FFBFBFBF" } },
      };
    });

    // Auto filter on header row
    ws.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4, column: 10 },
    };

    // Data rows start from row 5
    for (const r of exportRows) {
      const row = ws.addRow(r);
      row.alignment = { vertical: "top", horizontal: "left", wrapText: true };
      row.height = 40;

      row.eachCell((cell) => {
        cell.border = {
          top: { style: "thin", color: { argb: "FFE0E0E0" } },
          left: { style: "thin", color: { argb: "FFE0E0E0" } },
          bottom: { style: "thin", color: { argb: "FFE0E0E0" } },
          right: { style: "thin", color: { argb: "FFE0E0E0" } },
        };
      });

      // Zebra rows (nhẹ, dễ đọc)
      if (row.number % 2 === 0) {
        row.eachCell((cell) => {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F9FC" } };
        });
      }
    }

    // Set print header rows
    ws.pageSetup.printTitlesRow = "1:4";

    // Output
    const buffer = await wb.xlsx.writeBuffer();

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="lich_su_giao_ca.xlsx"`);
    return res.end(Buffer.from(buffer));

  } catch (err) {
    console.error("[exportHandoverHistory] ERROR:", err);
    return res.status(500).json({ ok: false, message: "Lỗi export lịch sử giao ca" });
  }
}
// =====================================================
// 📌 HANDOVER DETAIL (optional employeeId to disambiguate)
// =====================================================
async function supervisorHandoverDetail(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLines(user).map(String);
    const { id, handoverId, date, shiftId, employeeId } = req.query;
    const targetHandoverId = String(handoverId || id || "").trim();
    const norm = (v) => String(v ?? "").trim();

    const rows = (await _readHandoverRows()).map(r => ({
      ...r,
      date: excelDateToString(r.date),
      submittedAt: excelDateToString(r.submittedAt),
    }));

    let item = null;

    // Ưu tiên mở đúng bản ghi lịch sử theo id/handoverId.
    if (targetHandoverId) {
      item = rows.find(r => String(r.id || "") === targetHandoverId);
    }

    // Fallback cho dữ liệu cũ nếu FE chưa truyền id.
    if (!item && employeeId) {
      item = rows.find(r =>
        r.date === date &&
        String(r.shiftId) === String(shiftId) &&
        String(r.employeeId) === String(employeeId)
      );
    }

    if (!item) {
      const matches = rows.filter(r => r.date === date && String(r.shiftId) === String(shiftId));
      if (matches.length === 1) item = matches[0];
      else if (matches.length > 1) {
        item = matches.sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")))[0];
      }
    }

    if (!item) {
      return res.json({ ok: false, message: "Không tìm thấy giao ca" });
    }

    const shiftRows = (await _readShiftRows()).map(r => ({
      ...r,
      date: excelDateToString(r.date),
      shiftId: norm(r.shiftId),
      shiftName: norm(r.shiftName),
      employeeId: norm(r.employeeId || r.userId),
      line: norm(r.line),
    }));

    const shift = shiftRows.find(r =>
      r.date === item.date &&
      r.shiftId === norm(item.shiftId) &&
      r.employeeId === norm(item.employeeId)
    );

    if (!item.shiftName && shift?.shiftName) item.shiftName = shift.shiftName;
    if (!item.line && shift?.line) item.line = shift.line;

    // Giám sát chỉ được xem line thuộc quyền; admin/superadmin xem tất cả.
    if (!isAdminUser(user)) {
      const itemLine = String(item.line || "").trim();
      if (!itemLine || !cellHasAnyLine(itemLine, myLines)) {
        return res.status(403).json({ ok: false, message: "Bạn không có quyền xem lịch sử giao ca này" });
      }
    }

    let inspectionJson = {};
    try {
      if (item.inspectionJson) {
        inspectionJson = typeof item.inspectionJson === "string"
          ? JSON.parse(item.inspectionJson)
          : item.inspectionJson;
      }
    } catch (e) {
      inspectionJson = { _raw: item.inspectionJson };
    }

    if (inspectionJson && typeof inspectionJson === "object" && !Array.isArray(inspectionJson)) {
      if (inspectionJson.nhan3H == null && inspectionJson.nhanA3H != null) {
        inspectionJson.nhan3H = normalizeBool(inspectionJson.nhanA3H);
      }
      if ("nhanA3H" in inspectionJson) delete inspectionJson.nhanA3H;
    }

    let fixedPhotoPath = item.photoPath;
    try {
      const arr = JSON.parse(item.photoPath || "[]")
        .map(p => String(p).replace(/\\/g, "/"));
      fixedPhotoPath = JSON.stringify(arr);
    } catch {
      // nếu lỗi parse thì thôi, giữ nguyên
    }

    return res.json({
      ok: true,
      ...item,
      id: item.id || "",
      photoPath: fixedPhotoPath,
      inspection: parseHandoverContent(inspectionJson),
      inspectionJson,
      ambiguous: !targetHandoverId && !employeeId,
    });

  } catch (err) {
    console.error("[handoverDetail] ❌ ERROR:", err);
    return res.json({ ok: false, message: "Lỗi lấy chi tiết giao ca" });
  }
}

// =====================================================
// 📌 HANDOVER TASKS
// - Fix: tasks must be filtered by employeeId + date + shiftName
// - Fix: shift lookup can be ambiguous if only date+shiftId provided
// =====================================================
async function supervisorHandoverTasks(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLines(user).map(String);
    const { id, handoverId, date, shiftId, employeeId } = req.query;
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

    let targetDate = excelDateToString(date);
    let targetShiftId = norm(shiftId);
    let targetEmployeeId = norm(employeeId);
    let targetShiftName = "";
    let targetLine = "";

    // Ưu tiên lấy context từ handoverId.
    if (targetHandoverId) {
      const handovers = (await _readHandoverRows()).map(r => ({
        ...r,
        date: excelDateToString(r.date),
        submittedAt: excelDateToString(r.submittedAt),
      }));

      const h = handovers.find(r => String(r.id || "") === targetHandoverId);
      if (!h) {
        return res.json({ ok: false, message: "Không tìm thấy bản ghi giao ca" });
      }

      targetDate = h.date;
      targetShiftId = norm(h.shiftId);
      targetEmployeeId = norm(h.employeeId);
      targetShiftName = norm(h.shiftName);
      targetLine = norm(h.line);
    }

    if (!targetDate || !targetShiftId || !targetEmployeeId) {
      return res.json({ ok: true, tasks: [] });
    }

    const shiftRows = (await _readShiftRows()).map(r => ({
      ...r,
      date: excelDateToString(r.date),
      shiftId: norm(r.shiftId),
      shiftName: norm(r.shiftName),
      employeeId: norm(r.employeeId || r.userId),
      line: norm(r.line),
    }));

    const shift = shiftRows.find(r =>
      r.date === targetDate &&
      r.shiftId === targetShiftId &&
      r.employeeId === targetEmployeeId
    );

    if (!targetShiftName && shift?.shiftName) targetShiftName = shift.shiftName;
    if (!targetLine && shift?.line) targetLine = shift.line;

    if (!targetShiftName) {
      return res.json({ ok: true, tasks: [] });
    }

    // Giám sát chỉ được xem line thuộc quyền; admin/superadmin xem tất cả.
    if (!isAdminUser(user)) {
      if (!targetLine || !cellHasAnyLine(targetLine, myLines)) {
        return res.status(403).json({ ok: false, message: "Bạn không có quyền xem nhiệm vụ giao ca này" });
      }
    }

    const taskRows = (await _readTaskRows()).map((r, idx) => ({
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

    const matched = taskRows.filter(r =>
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
    console.error("[supervisorHandoverTasks] ERROR:", err);
    return res.json({ ok: false, message: "Lỗi load nhiệm vụ giao ca" });
  }
}

// =====================================================
// 📌 2) CHỈNH GIỜ CA + LƯU LỊCH SỬ adjustments.xlsx
// =====================================================
async function adjustShiftTime(req, res) {
  try {
    const { employeeId, date, newStartTime, newEndTime } = req.body;
    const user = req.session.user;

    const shifts = await _readShiftRows();
    const rowsAdj = await readShiftAdjustments();

    const target = shifts.find(s =>
      String(s.employeeId) === String(employeeId) &&
      String(s.date) === String(date)
    );

    if (!target) return res.status(404).json({ error: "Không tìm thấy ca" });

    const myLines = getMyLines(user);
    if (!(cellHasAnyLine(target.line, myLines)))
      return res.status(403).json({ error: "Không thuộc line bạn quản lý" });

    // Lưu lại giá trị cũ
    const oldStart = target.startTime;
    const oldEnd = target.endTime;

    // CHỐNG TRÙNG CA KHI CHỈNH GIỜ
    const overlap = shifts.find(s =>
      String(s.employeeId) === String(employeeId) &&
      normalizeDate(s.date) === normalizeDate(date) &&
      String(s.shiftId) !== String(target.shiftId) &&
      timeRangesOverlap(newStartTime, newEndTime, s.startTime, s.endTime)
    );

    if (overlap) {
      return res.status(409).json({
        error: `Chỉnh giờ trùng với ca khác: ${overlap.shiftName} (${overlap.startTime}-${overlap.endTime})`
      });
    }

    // cập nhật
    target.startTime = newStartTime;
    target.endTime = newEndTime;
    await _writeShiftRows(shifts);

    rowsAdj.push({
      id: uuidv4(),
      employeeId,
      date,
      line: target.line,
      oldStart,
      oldEnd,
      newStart: newStartTime,
      newEnd: newEndTime,
      updatedAt: dayjs().toISOString(),
      supervisorId: user.id
    });

    await writeShiftAdjustments(rowsAdj);
    res.json({ ok: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

async function adjustmentsHistory(req, res) {
  try {
    const lines = getMyLines(req.session.user);
    const rows = await readShiftAdjustments();
    const out = rows
      .filter(r => cellHasAnyLine(r.line, lines))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    res.json({ items: out });

  } catch (err) {
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 3) SẮP XẾP LỊCH — DROPDOWN META (users.xlsx)
// =====================================================
async function scheduleMeta(req, res) {
  try {
    const myLines = getMyLines(req.session.user);
    const users = readSheet(USERS_XLSX, "users");

    // =========================
    // 1) Danh sách nhân viên (theo quyền line của supervisor)
    // - Fix multi-line: nếu user.lines = "15,16" thì match được line 16
    // =========================
    const employees = [];
    users.forEach(u => {
      const role = String(u.role || "").trim();
      if (!["employee", "supervisor"].includes(role)) return;
      const empLines = normalizeLines(u.lines || u.line);
      if (!empLines.length) return;

      if (linesIntersect(empLines, myLines)) {
        employees.push({
          id: String(u.id),
          name: u.fullName || u.username || u.name || String(u.id),
          lines: empLines, // tiện cho FE nếu cần
        });
      }
    });

    // =========================
    // 2) Danh sách ca làm việc (master) từ sheet "Ca làm việc"
    // =========================
    let shifts = [];
    try {
      const caRows = await _readShiftMasterRows();
      const seen = new Set();

      caRows.forEach(r => {
        const code =
          r.shiftId ||
          r.code ||
          r["Mã phân ca mới (Áp dụng hệ thống mới) Từ 26/11/2023"] ||
          r["Mã phân ca mới"] ||
          r["Mã phân ca"] ||
          r["Mã ca"] ||
          "";

        const name =
          r.shiftName ||
          r.name ||
          r["Tên ca"] ||
          r["Tên phân ca"] ||
          r["Tên ca làm việc"] ||
          "";

        const start =
          r.startTime ||
          r["Giờ bắt đầu"] ||
          r["Thời gian bắt đầu"] ||
          r["Giờ làm từ"] ||
          r["Bắt đầu"] ||
          "";

        const end =
          r.endTime ||
          r["Giờ kết thúc"] ||
          r["Thời gian kết thúc"] ||
          r["Giờ làm đến"] ||
          r["Kết thúc"] ||
          "";

        const codeStr = String(code || "").trim();
        const shiftName = String(name || "").trim();
        const startTime = excelTimeToString(start);
        const endTime = excelTimeToString(end);

        if (!shiftName && !codeStr) return;

        // key tránh trùng 1 loại ca
        const key = `${shiftName}|${startTime}|${endTime}`;
        if (seen.has(key)) return;
        seen.add(key);

        shifts.push({
          // GIỮ nguyên: id = tên ca, để tab Giao nhiệm vụ dùng làm shiftId (như trước)
          id: shiftName || codeStr,
          code: codeStr,
          name: shiftName || codeStr,
          startTime,
          endTime,
        });
      });
    } catch (e) {
      console.error("[scheduleMeta] Lỗi đọc sheet 'Ca làm việc':", e);
      shifts = [];
    }

    res.json({
      lines: myLines,
      employees,
      shifts, // 👈 gửi cho FE dùng chung 2 tab
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 3B) NEW: LẤY DANH SÁCH NHÂN VIÊN THEO NGÀY + CA
// - Dùng cho TAB "Giao nhiệm vụ": chọn đúng người vì có thể nhiều người cùng ca
// - Query: date=YYYY-MM-DD&shiftName=...&line=...
// =====================================================
async function getShiftEmployees(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLines(user).map(String);

    const date = normalizeDate(req.query.date);
    const shiftName = String(req.query.shiftName || "").trim();
    const lineFilter = String(req.query.line || "").trim();

    if (!date || !shiftName) {
      return res.status(400).json({ ok: false, error: "Thiếu date hoặc shiftName" });
    }

    const shifts = (await _readShiftRows()).map(r => ({
      ...r,
      date: excelDateToString(r.date),
      shiftName: String(r.shiftName || "").trim(),
      employeeId: String(r.employeeId || ""),
      line: String(r.line || "").trim(),
    }));

    // chỉ lấy ca đúng date+shiftName và thuộc line supervisor
    let items = shifts.filter(s =>
      s.date === date &&
      s.shiftName === shiftName &&
      s.line &&
      cellHasAnyLine(s.line, myLines)
    );

    if (lineFilter) items = items.filter(s => cellHasLine(s.line, lineFilter));

    // map id->name
    const users = readSheet(USERS_XLSX, "users");
    const userNameMap = new Map();
    users.forEach(u => {
      const id = String(u.id || "");
      if (!id) return;
      const name = u.fullName || u.username || u.name || "";
      userNameMap.set(id, String(name || id));
    });

    // unique employees
    const seen = new Set();
    const employees = [];
    for (const s of items) {
      if (!s.employeeId) continue;
      const key = `${s.employeeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      employees.push({
        id: s.employeeId,
        name: userNameMap.get(s.employeeId) || s.employeeId,
        line: s.line,
        shiftId: String(s.shiftId || ""),
        shiftName: s.shiftName,
        startTime: s.startTime || "",
        endTime: s.endTime || "",
      });
    }

    return res.json({ ok: true, employees });
  } catch (err) {
    console.error("[getShiftEmployees] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Lỗi lấy danh sách nhân viên theo ca" });
  }
}

// =====================================================
// 📌 4) LOAD LỊCH LÀM VIỆC (shifts.xlsx)
// - Extended filters: date, shiftName, shiftId
// =====================================================
async function getSchedule(req, res) {
  try {
    const myLines = getMyLines(req.session.user);
    const rows = await _readShiftRows();

    // ✅ Enrich line theo users.xlsx: nhân viên có nhiều line (vd 15,16) vẫn lọc được theo line chọn
    const usersAll = readSheet(USERS_XLSX, "users");
    const empLinesMap = new Map();
    usersAll.forEach(u => {
      const id = String(u.id || "").trim();
      if (!id) return;
      const ls = normalizeLines(u.lines || u.line);
      if (ls.length) empLinesMap.set(id, ls.join(","));
    });
    rows.forEach(r => {
      const id = String(r.employeeId || "").trim();
      const v = empLinesMap.get(id);
      if (v) r.line = v;
    });


    const { line, employeeId, from, to, date, shiftName, shiftId } = req.query;

    let items = rows.filter(r =>
      cellHasAnyLine(r.line, myLines)
    );

    if (line) items = items.filter(r => cellHasLine(r.line, line));
    if (employeeId) items = items.filter(r => String(r.employeeId) === String(employeeId));
    if (from) items = items.filter(r => normalizeDate(r.date) >= normalizeDate(from));
    if (to) items = items.filter(r => normalizeDate(r.date) <= normalizeDate(to));

    // NEW:
    if (date) items = items.filter(r => normalizeDate(r.date) === normalizeDate(date));
    if (shiftName) items = items.filter(r => String(r.shiftName || "").trim() === String(shiftName).trim());
    if (shiftId) items = items.filter(r => String(r.shiftId || "") === String(shiftId));

    items.sort((a, b) => {
      const da = normalizeDate(a.date);
      const db = normalizeDate(b.date);
      return da === db
        ? String(a.employeeId).localeCompare(String(b.employeeId))
        : da.localeCompare(db);
    });

    res.json({ items });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 5) THÊM LỊCH — CHỐNG TRÙNG CA
// =====================================================
function generateShiftId(empId, date, rows) {
  const used = rows
    .filter(r => r.employeeId == empId && normalizeDate(r.date) === normalizeDate(date))
    .map(r => r.shiftId);

  for (let i = 1; i <= 9; i++) {
    const id = `S${i}`;
    if (!used.includes(id)) return id;
  }
  return `S${used.length + 1}`;
}

async function addSchedule(req, res) {
  try {
    const { employeeId, line, date, shiftName, startTime, endTime } = req.body;
    const user = req.session.user;
    const myLines = getMyLines(user);

    if (!cellHasAnyLine(line, myLines))
      return res.status(403).json({ error: "Không thuộc quyền giám sát" });

    const rows = await _readShiftRows();

    // CHỐNG TRÙNG CA
    const overlap = rows.find(r =>
      String(r.employeeId) === String(employeeId) &&
      normalizeDate(r.date) === normalizeDate(date) &&
      timeRangesOverlap(startTime, endTime, r.startTime, r.endTime)
    );

    if (overlap) {
      return res.status(409).json({
        error: `Trùng ca ${overlap.shiftName} (${overlap.startTime}-${overlap.endTime})`
      });
    }

    const shiftId = generateShiftId(employeeId, date, rows);

    rows.push({
      employeeId,
      date,
      shiftId,
      shiftName,
      startTime,
      endTime,
      line
    });

    await _writeShiftRows(rows);
    res.json({ ok: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 6) UPDATE LỊCH (POPUP SỬA) — CHỐNG TRÙNG CA
// =====================================================
async function updateSchedule(req, res) {
  try {
    const { employeeId, date, shiftId, shiftName, startTime, endTime, line } = req.body;
    const user = req.session.user;

    const rows = await _readShiftRows();

    const target = rows.find(r =>
      r.employeeId == employeeId &&
      normalizeDate(r.date) === normalizeDate(date) &&
      r.shiftId == shiftId
    );

    if (!target)
      return res.status(404).json({ error: "Không tìm thấy ca" });

    const myLines = getMyLines(user);
    if (!(cellHasAnyLine(target.line, myLines)))
      return res.status(403).json({ error: "Không thuộc quyền giám sát" });

    // CHỐNG TRÙNG
    const overlap = rows.find(r =>
      String(r.employeeId) === String(employeeId) &&
      normalizeDate(r.date) === normalizeDate(date) &&
      String(r.shiftId) !== String(shiftId) &&
      timeRangesOverlap(startTime, endTime, r.startTime, r.endTime)
    );

    if (overlap) {
      return res.status(409).json({
        error: `Trùng ca khác: ${overlap.shiftName} (${overlap.startTime}-${overlap.endTime})`
      });
    }

    // UPDATE
    target.shiftName = shiftName;
    target.startTime = startTime;
    target.endTime = endTime;
    target.line = line;

    await _writeShiftRows(rows);
    res.json({ ok: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 7) XOÁ LỊCH
// =====================================================
async function deleteSchedule(req, res) {
  try {
    const id = req.params.id; // "emp|date|shiftId"

    const [empId, date, shiftId] = id.split('|');

    const rows = await _readShiftRows();

    const target = rows.find(r =>
      r.employeeId == empId &&
      normalizeDate(r.date) === normalizeDate(date) &&
      r.shiftId == shiftId
    );

    if (!target)
      return res.status(404).json({ error: "Không tìm thấy ca" });

    const myLines = getMyLines(req.session.user);
    if (!(cellHasAnyLine(target.line, myLines)))
      return res.status(403).json({ error: "Không thuộc quyền giám sát" });

    const newRows = rows.filter(
      r => !(r.employeeId == empId && normalizeDate(r.date) === normalizeDate(date) && r.shiftId == shiftId)
    );

    await _writeShiftRows(newRows);
    res.json({ ok: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi server" });
  }
}

// =====================================================
// 📌 8) EXPORT LỊCH
// =====================================================
async function exportSchedule(req, res) {
  try {
    const myLines = getMyLines(req.session.user);
    const rows = await _readShiftRows();

    const { line, employeeId, from, to } = req.query;

    let items = rows.filter(r => cellHasAnyLine(r.line, myLines));
    if (line) items = items.filter(r => r.line == line);
    if (employeeId) items = items.filter(r => r.employeeId == employeeId);
    if (from) items = items.filter(r => normalizeDate(r.date) >= normalizeDate(from));
    if (to) items = items.filter(r => normalizeDate(r.date) <= normalizeDate(to));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(items);
    XLSX.utils.book_append_sheet(wb, ws, "Shifts");

    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader("Content-Disposition", "attachment; filename=schedule_export.xlsx");
    res.setHeader("Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    res.send(buffer);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Lỗi export" });
  }
}

// =====================================================
// 📌 IMPORT LỊCH TỪ FILE TIMESHEET / TIMESHEET API
// =====================================================
function _normSheetName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s_]+/g, "")
    .toLowerCase();
}

function _normShiftCode(v) {
  return String(v ?? "")
    .normalize("NFKC")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, "")
    .trim()
    .toUpperCase();
}

function _pickTimesheetSheet(wb) {
  const sheetNames = wb.SheetNames || [];

  const pickSheet = (candidates) => {
    for (const n of candidates) {
      if (wb.Sheets[n]) return { name: n, sheet: wb.Sheets[n] };
    }
    return null;
  };

  let picked =
    pickSheet(["CHẤM CÔNG", "CHAM CONG", "Cham cong", "CHẤM_CÔNG", "CHAM_CONG"]) ||
    null;

  if (!picked) {
    const normMap = sheetNames.map((n) => ({ n, k: _normSheetName(n) }));

    const cc = normMap.find((x) => x.k.includes("chamcong"));
    if (cc) picked = { name: cc.n, sheet: wb.Sheets[cc.n] };

    if (!picked) {
      const th = normMap.find(
        (x) => x.k.includes("tonghop") || x.k.includes("tonghopcong")
      );
      if (th) picked = { name: th.n, sheet: wb.Sheets[th.n] };
    }
  }

  return picked;
}

function _tryParseHeaderDate(v) {
  if (v == null || v === "") return null;

  if (v instanceof Date && !isNaN(v.getTime())) return v;

  if (typeof v === "number" && XLSX.SSF && XLSX.SSF.parse_date_code) {
    const dc = XLSX.SSF.parse_date_code(v);
    if (dc && dc.y && dc.m && dc.d) return new Date(dc.y, dc.m - 1, dc.d);
  }

  if (typeof v === "string") {
    const s = v.trim();
    const m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
    if (m) {
      let d = parseInt(m[1], 10);
      let mo = parseInt(m[2], 10);
      let y = parseInt(m[3], 10);
      if (y < 100) y += 2000;
      const dt = new Date(y, mo - 1, d);
      if (!isNaN(dt.getTime())) return dt;
    }
  }

  return null;
}

async function _buildShiftMapFromWorkbookFile() {
  const caRows = await _readShiftMasterRows();

  const shiftMap = {};

  for (const r of caRows || []) {
    const code =
      r.shiftId ||
      r.code ||
      r["Mã phân ca mới (Áp dụng hệ thống mới) Từ 26/11/2023"] ||
      r["Mã phân ca mới"] ||
      r["Mã phân ca"] ||
      r["Mã ca"] ||
      "";

    const name =
      r.shiftName ||
      r.name ||
      r["Tên ca"] ||
      r["Tên phân ca"] ||
      r["Tên ca làm việc"] ||
      "";

    const start =
      r.startTime ||
      r["Giờ bắt đầu"] ||
      r["Thời gian bắt đầu"] ||
      r["Giờ làm từ"] ||
      r["Bắt đầu"] ||
      "";

    const end =
      r.endTime ||
      r["Giờ kết thúc"] ||
      r["Thời gian kết thúc"] ||
      r["Giờ làm đến"] ||
      r["Kết thúc"] ||
      "";

    if (!code) continue;

    const codeStr = _normShiftCode(code);
    if (!codeStr) continue;
    const startStr = excelTimeToString(start);
    const endStr = excelTimeToString(end);

    const shiftName =
      name && String(name).trim()
        ? String(name).trim()
        : classifyShiftName(startStr, endStr);

    shiftMap[codeStr] = {
      shiftId: codeStr,
      shiftName,
      startTime: startStr,
      endTime: endStr,
    };
  }

  return shiftMap;
}

function _getEmpLineMap() {
  const users = readSheet(USERS_XLSX, "users");
  const empLineMap = {};

  users.forEach((u) => {
    if (!u.id || !(u.lines || u.line)) return;
    const parts = normalizeLines(u.lines || u.line);
    if (parts.length) {
      empLineMap[String(u.id)] = parts.join(",");
    }
  });

  return empLineMap;
}

function _extractDateCols(headerRow) {
  let firstDateCol = -1;
  for (let c = 0; c < headerRow.length; c++) {
    const dt = _tryParseHeaderDate(headerRow[c]);
    if (dt) {
      firstDateCol = c;
      break;
    }
  }

  const dateCols = [];
  if (firstDateCol !== -1) {
    for (let c = firstDateCol; c < headerRow.length; c++) {
      const dt = _tryParseHeaderDate(headerRow[c]);
      if (dt) dateCols.push({ col: c, date: dt });
    }
  }

  return dateCols;
}

async function _importScheduleFromWorkbook(wb, user) {
  const myLines = getMyLines(user).map(String);

  if (!myLines.length) {
    const err = new Error("Bạn không có line nào được phân quyền");
    err.status = 403;
    throw err;
  }

  const picked = _pickTimesheetSheet(wb);
  if (!picked || !picked.sheet) {
    const err = new Error(
      "Không tìm thấy sheet 'CHẤM CÔNG' hoặc 'Tong_hop' trong file upload"
    );
    err.status = 400;
    throw err;
  }

  const sheetCC = picked.sheet;
  const arr = XLSX.utils.sheet_to_json(sheetCC, { header: 1, raw: true });

  const headerRowIndex = arr.findIndex(
    (r) => r && String(r[0]).trim() === "No."
  );
  if (headerRowIndex === -1) {
    const err = new Error("Không tìm thấy dòng header 'No.' trong file timesheet");
    err.status = 400;
    throw err;
  }

  const headerRow = arr[headerRowIndex];
  const dateCols = _extractDateCols(headerRow);

  if (!dateCols.length) {
    const err = new Error(
      "Không tìm thấy cột ngày trong sheet (header row không phải kiểu Date / serial ngày / dd/mm/yyyy)"
    );
    err.status = 400;
    throw err;
  }

  const shiftMap = await _buildShiftMapFromWorkbookFile();
  if (!Object.keys(shiftMap).length) {
    console.warn("[IMPORT SCHEDULE] shiftMap đang rỗng. Kiểm tra sheet/bảng 'Ca làm việc' hoặc dữ liệu shift_master.");
  }
  const empLineMap = _getEmpLineMap();

  const shifts = await _readShiftRows();

  let inserted = 0;
  let skippedNoMap = 0;
  let skippedNoLine = 0;
  let skippedOverlap = 0;
  let deletedOld = 0;
  const logs = [];

  const dateKeysInFile = dateCols.map((dc) => dayjs(dc.date).format("YYYY-MM-DD"));

  const empIdsInFile = new Set();
  for (let r = headerRowIndex + 1; r < arr.length; r++) {
    const row = arr[r];
    if (!row) continue;

    const empId = row[1];
    if (!empId || isNaN(empId)) continue;

    const empIdStr = String(empId);
    const line = empLineMap[empIdStr];
    if (!line || !cellHasAnyLine(line, myLines)) continue;

    empIdsInFile.add(empIdStr);
  }

  const before = shifts.length;
  const filtered = shifts.filter((s) => {
    const emp = String(s.employeeId || "");
    const d = normalizeDate(s.date);
    if (!empIdsInFile.has(emp)) return true;
    if (!dateKeysInFile.includes(d)) return true;
    return false;
  });
  deletedOld = before - filtered.length;

  shifts.length = 0;
  shifts.push(...filtered);

  for (let r = headerRowIndex + 1; r < arr.length; r++) {
    const row = arr[r];
    if (!row) continue;

    const empId = row[1];
    if (!empId || isNaN(empId)) continue;

    const empIdStr = String(empId);
    const line = empLineMap[empIdStr];

    if (!line || !cellHasAnyLine(line, myLines)) {
      skippedNoLine++;
      continue;
    }

    for (const dc of dateCols) {
      const val = row[dc.col];
      if (!val) continue;

      const code = _normShiftCode(val);
      if (!code || code === "OFF") continue;

      const mapItem = shiftMap[code];
      if (!mapItem) {
        skippedNoMap++;
        logs.push({
          employeeId: empIdStr,
          date: dayjs(dc.date).format("YYYY-MM-DD"),
          code,
          note: "NO_MAP",
        });
        continue;
      }

      const dateStr = dayjs(dc.date).format("YYYY-MM-DD");
      const { shiftId, shiftName, startTime, endTime } = mapItem;

      logs.push({
        employeeId: empIdStr,
        date: dateStr,
        code,
        shiftId,
        shiftName,
        startTime,
        endTime,
      });

      const overlap = shifts.find(
        (s) =>
          String(s.employeeId) === empIdStr &&
          normalizeDate(s.date) === dateStr &&
          timeRangesOverlap(startTime, endTime, s.startTime, s.endTime)
      );

      if (overlap) {
        skippedOverlap++;
        continue;
      }

      shifts.push({
        employeeId: empIdStr,
        date: dateStr,
        shiftId,
        shiftName,
        startTime,
        endTime,
        line: String(line),
      });

      inserted++;
    }
  }

  await _writeShiftRows(shifts);

  return {
    ok: true,
    inserted,
    deletedOld,
    skippedNoMap,
    skippedNoLine,
    skippedOverlap,
    logs,
  };
}

async function importScheduleFromTimesheet(req, res) {
  const file = req.file;

  if (!file) {
    return res.status(400).json({ error: "Chưa upload file" });
  }

  try {
    const wb = XLSX.readFile(file.path);
    const result = await _importScheduleFromWorkbook(wb, req.session.user);
    return res.json(result);
  } catch (err) {
    console.error("[importScheduleFromTimesheet] ERROR:", err);
    return res.status(err.status || 500).json({
      error: err.message || "Lỗi import timesheet",
    });
  } finally {
    if (file && file.path) {
      fs.unlink(file.path, () => { });
    }
  }
}

async function importScheduleFromRemoteApiCore({
  from,
  to,
  line = "",
  employeeId = "",
  user,
}) {
  const myLines = getMyLines(user).map(String);

  if (!myLines.length) {
    const err = new Error("Bạn không có line nào được phân quyền");
    err.status = 403;
    throw err;
  }

  if (!OLD_TIMESHEET_API_URL || !OLD_TIMESHEET_API_TOKEN) {
    const err = new Error("Thiếu cấu hình OLD_TIMESHEET_API_URL hoặc OLD_TIMESHEET_API_TOKEN");
    err.status = 500;
    throw err;
  }

  if (!from || !to) {
    const err = new Error("Thiếu from/to");
    err.status = 400;
    throw err;
  }

  const users = readSheet(USERS_XLSX, "users");
  let allowedUsers = users.filter((u) => {
    const uid = String(u.id || "").trim();
    const userLines = normalizeLines(u.lines || u.line);
    if (!uid || !userLines.length) return false;
    return userLines.some((x) => myLines.includes(String(x)));
  });

  if (line) {
    allowedUsers = allowedUsers.filter((u) => {
      const userLines = normalizeLines(u.lines || u.line);
      return userLines.includes(String(line));
    });
  }

  if (employeeId) {
    allowedUsers = allowedUsers.filter(
      (u) => String(u.id || "").trim() === String(employeeId).trim()
    );
  }

  const empIds = [
    ...new Set(
      allowedUsers.map((u) => String(u.id || "").trim()).filter(Boolean)
    ),
  ];

  if (!empIds.length) {
    const err = new Error("Không có nhân viên hợp lệ để lấy timesheet");
    err.status = 400;
    throw err;
  }

  const form = new URLSearchParams();
  form.append("op", "api_tong_hop_cong");
  form.append("token", OLD_TIMESHEET_API_TOKEN);
  form.append("from", from);
  form.append("to", to);
  for (const empId of empIds) {
    form.append("emp[]", empId);
  }

  const remoteRes = await fetch(OLD_TIMESHEET_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-API-TOKEN": OLD_TIMESHEET_API_TOKEN,
    },
    body: form.toString(),
  });

  if (!remoteRes.ok) {
    const txt = await remoteRes.text().catch(() => "");
    const err = new Error(
      `Timesheet API lỗi ${remoteRes.status}${txt ? `: ${txt.slice(0, 300)}` : ""}`
    );
    err.status = 502;
    throw err;
  }

  const ab = await remoteRes.arrayBuffer();
  const buf = Buffer.from(ab);

  if (!buf.length) {
    const err = new Error("Timesheet API trả về file rỗng");
    err.status = 502;
    throw err;
  }

  const wb = XLSX.read(buf, { type: "buffer" });
  return await _importScheduleFromWorkbook(wb, user);
}

async function importScheduleFromRemoteApi(req, res) {
  try {
    const result = await importScheduleFromRemoteApiCore({
      from: String(req.body?.from || "").trim(),
      to: String(req.body?.to || "").trim(),
      line: String(req.body?.line || "").trim(),
      employeeId: String(req.body?.employeeId || "").trim(),
      user: req.session.user,
    });

    return res.json(result);
  } catch (err) {
    console.error("[importScheduleFromRemoteApi] ERROR:", err);
    return res.status(err.status || 500).json({
      error: err.message || "Lỗi lấy dữ liệu từ timesheet API",
    });
  }
}

async function autoImportNextMonthSchedule() {
  try {
    const users = readSheet(USERS_XLSX, "users");

    const adminUser =
      users.find((u) => String(u.role || "").toLowerCase() === "admin") ||
      users.find((u) => String(u.username || "").toLowerCase() === "admin") ||
      users[0];

    if (!adminUser) {
      throw new Error("Không tìm thấy user để chạy auto import");
    }

    const now = dayjs();
    const from = now.date(26).format("YYYY-MM-DD");
    const to = now.add(1, "month").date(25).format("YYYY-MM-DD");

    const result = await importScheduleFromRemoteApiCore({
      from,
      to,
      line: "",
      employeeId: "",
      user: adminUser,
    });

    console.log("[autoImportNextMonthSchedule] DONE:", { from, to, result });
    return result;
  } catch (err) {
    console.error("[autoImportNextMonthSchedule] ERROR:", err);
    throw err;
  }
}

async function autoImportScheduleCycle() {
  try {
    const users = readSheet(USERS_XLSX, "users");

    const adminUser =
      users.find((u) => String(u.role || "").toLowerCase() === "admin") ||
      users.find((u) => String(u.username || "").toLowerCase() === "admin") ||
      users[0];

    if (!adminUser) {
      throw new Error("Không tìm thấy user để chạy auto import");
    }

    const now = dayjs();
    let from, to;

    if (now.date() > 25) {
      from = now.date(26).format("YYYY-MM-DD");
      to = now.add(1, "month").date(25).format("YYYY-MM-DD");
    } else {
      from = now.subtract(1, "month").date(26).format("YYYY-MM-DD");
      to = now.date(25).format("YYYY-MM-DD");
    }

    const result = await importScheduleFromRemoteApiCore({
      from,
      to,
      line: "",
      employeeId: "",
      user: adminUser,
    });

    console.log("[autoImportScheduleCycle] DONE:", { from, to, result });
    return result;
  } catch (err) {
    console.error("[autoImportScheduleCycle] ERROR:", err);
    throw err;
  }
}
// =====================================================
// 📌 IMPROVEMENTS (Admin/Supervisor): Đề xuất cải tiến
// =====================================================
async function safeReadImprove(sheet = 'improvements') {
  try {
    if (sheet === 'improvements') {
      return readImprovements();
    }

    const rows = readSheet(IMPROVEMENTS_XLSX, sheet);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function writeImproveRows(rows) {
  return writeImprovements(rows);
}

function _ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { }
}

function _toWebPath(fileObj) {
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

function canSupervisorEditImproveStatus(st) {
  const k = String(st || "").toLowerCase().trim();
  return ["pending", "confirmed", "neededit"].includes(k);
}

function canSupervisorAccessImprove(user, it) {
  if (isAdminUser(user)) return true;
  const myLines = getMyLines(user).map(String);
  return cellHasAnyLine(it?.line, myLines);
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

  const set = (addr, v) => { ws.getCell(addr).value = v == null ? '' : String(v); };

  set('D2', khuVuc);
  set('F2', line);
  set('H2', may);

  set('C3', tenDeXuat || '');
  set('C4', code);
  set('C5', fullName);
  set('H5', mi);
  set('C6', vanDe);
  set('C7', yTuong);
  set('C8', loiIch);
  set('C9', chiPhi || '');

  // ✅ clear text "picture" ở các ô ảnh
  const PIC_CELLS = ['G6', 'G7', 'C17', 'D17', 'E17', 'F17', 'G17', 'H17'];
  PIC_CELLS.forEach(a => { try { ws.getCell(a).value = ''; } catch { } });

  const addImageToRange = (absPath, tl, br) => {
    if (!absPath) return;
    try {
      if (!fs.existsSync(absPath)) return;
      const extRaw = (path.extname(absPath) || '').toLowerCase().replace('.', '');
      const ext = extRaw === 'jpg' ? 'jpeg' : (extRaw || 'png');
      const imgId = wb.addImage({ filename: absPath, extension: ext });
      ws.addImage(imgId, { tl, br, editAs: 'oneCell' });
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

  // ✅ NEW: 6 ảnh phần III tại C17..H17 (mỗi ảnh 1 ô)
  const RESULT_ADDRS = ['C17', 'D17', 'E17', 'F17', 'G17', 'H17'];

  const colLettersTo1 = (letters) => {
    let n = 0;
    for (const ch of String(letters).toUpperCase()) {
      n = n * 26 + (ch.charCodeAt(0) - 64);
    }
    return n; // 1-based
  };
  const addrTo0Base = (addr) => {
    const m = String(addr).match(/^([A-Z]+)(\d+)$/i);
    if (!m) return null;
    const col1 = colLettersTo1(m[1]);
    const row1 = parseInt(m[2], 10);
    return { col0: col1 - 1, row0: row1 - 1 };
  };

  RESULT_ADDRS.forEach((addr, idx) => {
    const abs = resultPhotoAbsList?.[idx];
    if (!abs) return;
    const pos = addrTo0Base(addr);
    if (!pos) return;

    // fill trong phạm vi 1 cell (nhích vào trong chút cho đẹp)
    addImageToRange(
      abs,
      { col: pos.col0 + 0.05, row: pos.row0 + 0.05 },
      { col: pos.col0 + 1 - 0.05, row: pos.row0 + 1 - 0.05 }
    );
  });

  await wb.xlsx.writeFile(outPath);
}

// -------- Excel preview model (ExcelJS -> JSON) --------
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
        alignment: { h: alignment.horizontal || null, v: alignment.vertical || null, wrap: !!alignment.wrapText },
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

  return { sheetName: ws.name || 'Sheet1', rows, cols, merges: _safeMerges(ws), colWidthsPx, rowHeightsPx, cells, images };
}

async function improvementsTemplateModel(req, res) {
  try {
    const model = await _xlsxToModel(IMPROVE_TEMPLATE_XLSX);
    return res.json({ ok: true, model });
  } catch (err) {
    console.error('[improvementsTemplateModel] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Lỗi tải template cải tiến' });
  }
}

async function improvementsModel(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ ok: false, error: 'Missing id' });

    const rows = await safeReadImprove('improvements');
    const it = rows.find(r => String(r.id || '') === id);
    if (!it) return res.status(404).json({ ok: false, error: 'Not found' });

    // Permission: admin -> all, supervisor -> only lines in scope
    if (!isAdminUser(user)) {
      const myLines = getMyLines(user).map(String);
      if (!cellHasAnyLine(it.line, myLines)) return res.status(403).json({ ok: false, error: 'Forbidden' });
    }

    const fileName = String(it.fileName || '');
    const abs = path.join(IMPROVEMENTS_DIR, fileName);
    if (!fileName || !fs.existsSync(abs)) return res.status(404).json({ ok: false, error: 'File not found' });

    const model = await _xlsxToModel(abs);
    return res.json({ ok: true, model });
  } catch (err) {
    console.error('[improvementsModel] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Lỗi tải xem trước' });
  }
}

async function improvementsEditData(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, error: "Missing id" });

    const rows = await safeReadImprove("improvements");
    const it = rows.find(r => String(r.id || "") === id);
    if (!it) return res.status(404).json({ ok: false, error: "Not found" });

    if (!canSupervisorAccessImprove(user, it)) {
      return res.status(403).json({ ok: false, error: "Forbidden" });
    }

    if (!canSupervisorEditImproveStatus(it.status)) {
      return res.status(400).json({
        ok: false,
        error: "Đề xuất này đã được duyệt hoặc không còn được phép chỉnh sửa."
      });
    }

    return res.json({
      ok: true,
      item: {
        id: String(it.id || ""),
        code: String(it.code || it.maDeXuat || ""),
        status: String(it.status || "pending"),

        tenDeXuat: String(it.tenDeXuat || ""),
        employeeId: String(it.employeeId || ""),
        employeeName: String(it.employeeName || ""),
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
      }
    });
  } catch (err) {
    console.error("[improvementsEditData] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Lỗi tải dữ liệu chỉnh sửa" });
  }
}

async function improvementsCreate(req, res) {
  try {
    const user = req.session.user;
    const role = String(user?.role || '').toLowerCase();
    if (!['supervisor', 'admin', 'superadmin'].includes(role)) {
      return res.status(403).json({ ok: false, error: 'Forbidden' });
    }

    const khuVuc = String(req.body.khuVuc || '').trim();
    const tenDeXuat = String(req.body.tenDeXuat || '').trim();
    const line = String(req.body.line || '').trim();
    const may = String(req.body.may || '').trim();
    const vanDe = String(req.body.vanDe || '').trim();
    const yTuong = String(req.body.yTuong || '').trim();
    const loiIch = String(req.body.loiIch || '').trim();
    const chiPhi = String(req.body.chiPhi || '').trim();

    if (!tenDeXuat || !khuVuc || !line || !may || !vanDe || !yTuong || !loiIch) {
      return res.status(400).json({ ok: false, error: 'Thiếu thông tin bắt buộc.' });
    }

    if (!khuVuc || !line || !may || !vanDe || !yTuong || !loiIch) {
      return res.status(400).json({ ok: false, error: 'Thiếu thông tin bắt buộc.' });
    }

    // supervisor: chỉ tạo trong line của mình (admin thì bỏ qua)
    if (!isAdminUser(user)) {
      const myLines = getMyLines(user).map(String);
      if (!cellHasAnyLine(line, myLines)) {
        return res.status(403).json({ ok: false, error: 'Bạn không có quyền tạo cải tiến cho line này.' });
      }
    }

    const users = readSheet(USERS_XLSX, 'users');
    const u = users.find(x => String(x.id) === String(user.id)) || {};
    const fullName = String(u.fullName || u.name || user.fullName || user.username || user.id || '').trim();

    const mi = String(u.mi || u.MI || u.username || user.username || '').trim();

    // photos (optional) - allow 1-3 for problem/idea, 1-6 for result
    const probFiles = Array.isArray(req.files?.["problemPhoto"]) ? req.files["problemPhoto"].slice(0, 3) : [];
    const ideaFiles = Array.isArray(req.files?.["ideaPhoto"]) ? req.files["ideaPhoto"].slice(0, 3) : [];

    const problemPhotos = probFiles.map(_toWebPath).filter(Boolean);
    const ideaPhotos = ideaFiles.map(_toWebPath).filter(Boolean);

    // giữ tương thích cột cũ (lấy ảnh đầu tiên)
    const problemPhoto = problemPhotos[0] || null;
    const ideaPhoto = ideaPhotos[0] || null;

    const problemPhotoAbsList = probFiles.map((f) => f.path).filter(Boolean);
    const ideaPhotoAbsList = ideaFiles.map((f) => f.path).filter(Boolean);

    const resultFiles = (req.files?.["resultPhotos"] || []).slice(0, 6);
    const resultPhotos = resultFiles.map(_toWebPath).filter(Boolean);
    const resultPhotoAbsList = resultFiles.map((f) => f.path).filter(Boolean);

    const id = uuidv4();
    const code = makeImproveCode();
    const createdAt = dayjs().format('YYYY-MM-DD HH:mm:ss');

    _ensureDir(IMPROVEMENTS_DIR);
    _ensureDir(IMPROVE_UPLOAD_DIR);

    const fileName = `${code}.xlsx`;
    const outPath = path.join(IMPROVEMENTS_DIR, fileName);

    await writeImproveTemplate({
      outPath, khuVuc, line, may, code, tenDeXuat, fullName: fullName, mi, vanDe, yTuong, loiIch, chiPhi,

      // giữ fallback ảnh đầu tiên
      problemPhotoAbs: problemPhotoAbsList[0] || null,
      ideaPhotoAbs: ideaPhotoAbsList[0] || null,

      // NEW: list 1-3 ảnh
      problemPhotoAbsList,
      ideaPhotoAbsList,

      resultPhotoAbsList,
    });

    const rows = await safeReadImprove('improvements');
    rows.push({
      id,
      code,
      tenDeXuat,
      createdAt,
      employeeId: String(user.id),
      employeeName: fullName,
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
      status: 'pending',
      approvedBy: '',
      approvedAt: '',
      approveComment: '',
      fileName,
      createdRole: role, // ✅ phân biệt employee/supervisor
      resultPhotos: JSON.stringify(resultPhotos),
    });

    await writeImproveRows(rows);

    await _notifyAdminsImproveSubmitted({
      improveId: id,
      code,
      tenDeXuat,
      line,
      employeeName: fullName,
      createdRole: role,
    });

    return res.json({ ok: true, id, code });
  } catch (err) {
    console.error('[improvementsCreate] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Lỗi tạo đề xuất cải tiến' });
  }
}

async function improvementsUpdate(req, res) {
  try {
    const user = req.session.user;
    const role = String(user?.role || "").toLowerCase();
    if (!["supervisor", "admin", "superadmin"].includes(role)) {
      return res.status(403).json({ ok: false, error: "Forbidden" });
    }

    const id = String(req.params.id || req.body?.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, error: "Missing id" });

    const rows = await safeReadImprove("improvements");
    const idx = rows.findIndex(r => String(r.id || "") === id);
    if (idx < 0) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy đề xuất" });
    }

    const old = rows[idx];

    if (!canSupervisorAccessImprove(user, old)) {
      return res.status(403).json({ ok: false, error: "Forbidden" });
    }

    if (!canSupervisorEditImproveStatus(old.status)) {
      return res.status(400).json({
        ok: false,
        error: "Đề xuất này đã được duyệt hoặc không còn được phép chỉnh sửa."
      });
    }

    const tenDeXuat = String(req.body.tenDeXuat || "").trim();
    const khuVuc = String(req.body.khuVuc || "").trim();
    const line = String(req.body.line || "").trim();
    const may = String(req.body.may || "").trim();
    const vanDe = String(req.body.vanDe || "").trim();
    const yTuong = String(req.body.yTuong || "").trim();
    const loiIch = String(req.body.loiIch || "").trim();
    const chiPhi = String(req.body.chiPhi || "").trim();

    const must = { tenDeXuat, khuVuc, line, may, vanDe, yTuong, loiIch };
    for (const [k, v] of Object.entries(must)) {
      if (!String(v || "").trim()) {
        return res.status(400).json({ ok: false, error: `Thiếu trường bắt buộc: ${k}` });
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
      ? probFiles.map(_toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
      : baseProblemPhotos;

    const ideaPhotos = ideaFiles.length
      ? ideaFiles.map(_toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
      : baseIdeaPhotos;

    const resultPhotos = resultFiles.length
      ? resultFiles.map(_toWebPath).map(_normalizeImproveWebPath).filter(Boolean)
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

    const code = String(old.code || old.maDeXuat || "").trim();

    _ensureDir(IMPROVEMENTS_DIR);
    _ensureDir(IMPROVE_UPLOAD_DIR);

    const fileName = String(old.fileName || `${code}.xlsx`).trim();
    const outPath = path.join(IMPROVEMENTS_DIR, fileName);

    const fullName = String(
      old.employeeName ||
      old.nhanVienThucHien ||
      user.fullName ||
      user.username ||
      user.id ||
      ""
    ).trim();

    await writeImproveTemplate({
      outPath,
      khuVuc,
      line,
      may,
      code,
      tenDeXuat,
      fullName,
      mi: String(old.mi || "").trim(),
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

    let nextStatus = String(old.status || "pending").toLowerCase();
    let nextApproveComment = String(old.approveComment || "");

    if (nextStatus === "confirmed" || nextStatus === "neededit") {
      nextStatus = "pending";
      nextApproveComment = "";
    }

    rows[idx] = {
      ...old,
      tenDeXuat,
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
      status: nextStatus,
      approveComment: nextApproveComment,
      confirmedBy: nextStatus === "pending" ? "" : String(old.confirmedBy || ""),
      confirmedAt: nextStatus === "pending" ? "" : String(old.confirmedAt || ""),
      approvedBy: nextStatus === "pending" ? "" : String(old.approvedBy || ""),
      approvedAt: nextStatus === "pending" ? "" : String(old.approvedAt || ""),
      updatedAt: dayjs().format("YYYY-MM-DD HH:mm:ss"),
    };

    await writeImproveRows(rows);

    return res.json({
      ok: true,
      id,
      code,
      status: rows[idx].status
    });
  } catch (err) {
    console.error("[improvementsUpdate] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Lỗi cập nhật đề xuất cải tiến" });
  }
}

function isAdminUser(user) {
  const role = String(user?.role || '').toLowerCase();
  return role === 'admin' || role === 'superadmin';
}

function toActionStatus(action) {
  const a = String(action || "").toLowerCase().trim();
  if (a === "confirmed" || a === "confirm" || a === "xacnhan") return "confirmed";
  if (a === "approved" || a === "approve" || a === "ok") return "approved";
  if (a === "rejected" || a === "reject") return "rejected";
  if (a === "neededit" || a === "need_edit" || a === "edit") return "neededit";
  return "pending";
}

async function improvementsList(req, res) {
  try {
    const user = req.session.user;
    const myLines = getMyLines(user).map(String);
    const admin = isAdminUser(user);

    let rows = await safeReadImprove('improvements');

    if (!admin) {
      rows = rows.filter(r => cellHasAnyLine(r.line, myLines));
    }

    rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    const items = rows.map(r => {
      const code = String(r.code || r.maDeXuat || '');
      const tenDeXuat = String(r.tenDeXuat || '').trim();

      return {
        id: String(r.id || ''),
        code,
        tenDeXuat: tenDeXuat || code, // ✅ fallback dữ liệu cũ
        createdAt: String(r.createdAt || ''),
        employeeId: String(r.employeeId || ''),
        employeeName: String(r.employeeName || ''),
        mi: String(r.mi || ''),
        khuVuc: String(r.khuVuc || ''),
        line: String(r.line || ''),
        may: String(r.may || ''),
        vanDe: String(r.vanDe || ''),
        yTuong: String(r.yTuong || ''),
        loiIch: String(r.loiIch || ''),
        chiPhi: String(r.chiPhi || ''),
        status: String(r.status || 'pending'),
        confirmedBy: String(r.confirmedBy || ''),
        confirmedAt: String(r.confirmedAt || ''),
        approvedBy: String(r.approvedBy || ''),
        approvedAt: String(r.approvedAt || ''),
        approveComment: String(r.approveComment || r.comment || ''),
        fileName: String(r.fileName || ''),
      };
    });

    return res.json({ ok: true, items });
  } catch (err) {
    console.error('[improvementsList] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Lỗi tải danh sách cải tiến' });
  }
}

async function improvementsDownloadFile(req, res) {
  try {
    const user = req.session.user;
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).send('Missing id');

    const rows = await safeReadImprove('improvements');
    const it = rows.find(r => String(r.id || '') === id);
    if (!it) return res.status(404).send('Not found');

    // Permission: admin -> all, supervisor -> only lines in scope
    if (!isAdminUser(user)) {
      const myLines = getMyLines(user).map(String);
      if (!cellHasAnyLine(it.line, myLines)) return res.status(403).send('Forbidden');
    }

    const fileName = String(it.fileName || '');
    if (!fileName) return res.status(404).send('File not found');
    const abs = path.join(IMPROVEMENTS_DIR, fileName);
    if (!fs.existsSync(abs)) return res.status(404).send('File not found');

    return res.download(abs, fileName);
  } catch (err) {
    console.error('[improvementsDownloadFile] ERROR:', err);
    return res.status(500).send('Server error');
  }
}

async function improvementsDelete(req, res) {
  try {
    const user = req.session.user;
    if (!isAdminUser(user)) {
      return res.status(403).json({ ok: false, error: 'Chỉ admin mới được xóa đề xuất cải tiến' });
    }

    const id = String(req.params.id || req.body?.id || '').trim();
    if (!id) return res.status(400).json({ ok: false, error: 'Missing id' });

    const rows = await safeReadImprove('improvements');
    const idx = rows.findIndex(r => String(r.id || '') === id);
    if (idx < 0) return res.status(404).json({ ok: false, error: 'Không tìm thấy đề xuất' });

    const it = rows[idx];

    const maybeDeleteFile = (abs) => {
      try {
        if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch (e) {
        console.warn('[improvementsDelete] delete file failed:', abs, e?.message || e);
      }
    };

    maybeDeleteFile(path.join(IMPROVEMENTS_DIR, String(it.fileName || '').trim()));

    [
      ..._normalizeImproveUrlList(it.problemPhotos),
      ..._normalizeImproveUrlList(it.ideaPhotos),
      ..._normalizeImproveUrlList(it.resultPhotos),
      _normalizeImproveWebPath(it.problemPhoto),
      _normalizeImproveWebPath(it.ideaPhoto),
    ]
      .filter(Boolean)
      .forEach((u) => maybeDeleteFile(_improveWebPathToAbs(u)));

    rows.splice(idx, 1);
    await writeImproveRows(rows);

    return res.json({ ok: true, id });
  } catch (err) {
    console.error('[improvementsDelete] ERROR:', err);
    return res.status(500).json({ ok: false, error: 'Lỗi xóa đề xuất cải tiến' });
  }
}

async function improvementsApprove(req, res) {
  try {
    const user = req.session.user;
    if (!isAdminUser(user)) {
      return res.status(403).json({ ok: false, error: "Chỉ Admin mới có quyền duyệt." });
    }

    const id = String(req.body.id || "").trim();
    const action = String(req.body.action || "").trim();
    const comment = String(req.body.comment || "").trim();

    if (!id) {
      return res.status(400).json({ ok: false, error: "Missing id" });
    }

    const nextStatus = toActionStatus(action);
    if (!["confirmed", "approved", "rejected", "neededit"].includes(nextStatus)) {
      return res.status(400).json({ ok: false, error: "Action không hợp lệ." });
    }

    if ((nextStatus === "rejected" || nextStatus === "neededit") && !comment) {
      return res.status(400).json({
        ok: false,
        error: nextStatus === "rejected"
          ? "Thiếu lý do từ chối."
          : "Thiếu nội dung yêu cầu chỉnh sửa."
      });
    }

    const rows = await safeReadImprove("improvements");
    const it = rows.find(r => String(r.id || "") === id);
    if (!it) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy đề xuất" });
    }

    const now = dayjs().format("YYYY-MM-DD HH:mm:ss");
    const currentStatus = toActionStatus(it.status || "pending");
    const actor = String(user.id || user.username || "");

    if (currentStatus === "approved") {
      return res.status(400).json({ ok: false, error: "Đề xuất này đã được duyệt hoàn tất." });
    }

    if (nextStatus === "confirmed") {
      if (currentStatus !== "pending") {
        return res.status(400).json({ ok: false, error: "Chỉ đề xuất đang chờ duyệt mới có thể xác nhận." });
      }

      it.status = "confirmed";
      it.confirmedBy = actor;
      it.confirmedAt = now;
      if (comment) it.approveComment = comment;
    } else if (nextStatus === "approved") {
      if (currentStatus !== "confirmed") {
        return res.status(400).json({ ok: false, error: "Đề xuất phải được xác nhận trước khi duyệt." });
      }

      it.status = "approved";
      it.approvedBy = actor;
      it.approvedAt = now;
      if (comment) it.approveComment = comment;
    } else {
      // rejected / neededit
      if (!["pending", "confirmed", "neededit"].includes(currentStatus)) {
        return res.status(400).json({ ok: false, error: "Không thể cập nhật trạng thái từ trạng thái hiện tại." });
      }

      it.status = nextStatus;
      it.approvedBy = actor;
      it.approvedAt = now;
      it.approveComment = comment;
    }

    await writeImproveRows(rows);

    // Write back vào file Excel
    try {
      const fileName = String(it.fileName || "");
      const abs = path.join(IMPROVEMENTS_DIR, fileName);

      if (fileName && fs.existsSync(abs)) {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.readFile(abs);
        const ws = wb.worksheets[0];

        const excelComment = comment || String(it.approveComment || "").trim();
        ws.getCell("C11").value = excelComment || "";

        const fallbackLines = [
          "☐ Đồng ý thực hiện đề xuất cải tiến",
          "☐ Không đồng ý thực hiện đề xuất cải tiến",
          "☐ Yêu cầu điều chỉnh lại đề xuất cải tiến"
        ];

        const raw = String(ws.getCell("C12").value || "").trim();
        const lines = (raw ? raw : fallbackLines.join("\n")).split(/\r?\n/);

        const normalizeUnchecked = (arr) => arr.map((ln) => {
          if (/[☐☑]/.test(ln)) return ln.replace(/[☐☑]/g, "☐");
          return `☐ ${ln}`;
        });

        const tickAt = (idxToTick) => normalizeUnchecked(lines).map((ln, i) => {
          return i === idxToTick ? ln.replace("☐", "☑") : ln;
        }).join("\n");

        if (nextStatus === "approved") {
          ws.getCell("C12").value = tickAt(0);
        } else if (nextStatus === "rejected") {
          ws.getCell("C12").value = tickAt(1);
        } else if (nextStatus === "neededit") {
          ws.getCell("C12").value = tickAt(2);
        } else {
          // confirmed: chỉ xác nhận bước 1, chưa tick sang "đồng ý thực hiện"
          ws.getCell("C12").value = normalizeUnchecked(lines).join("\n");
        }

        await wb.xlsx.writeFile(abs);
      }
    } catch (e) {
      console.warn("[improvementsApprove] write-back excel failed:", e?.message || e);
    }

    await _notifyImproveOwnerStatus({
      ownerId: String(it.employeeId || '').trim(),
      actorName: String(user.fullName || user.username || user.id || 'Admin').trim(),
      id: String(it.id || id),
      code: String(it.code || '').trim(),
      tenDeXuat: String(it.tenDeXuat || '').trim(),
      line: String(it.line || '').trim(),
      nextStatus: it.status,
      comment: String(it.approveComment || comment || '').trim(),
    });

    return res.json({ ok: true, status: it.status });
  } catch (err) {
    console.error("[improvementsApprove] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Lỗi duyệt đề xuất" });
  }
}

// =======================
// PM REPORT (Báo cáo sau bảo dưỡng) — CRUD trên file Excel
// Sheet: "BIỂU MẪU BÁO CÁO SAU BẢO DƯỠNG " (có thể có khoảng trắng cuối)
// Cột:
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
function _pmRepairTT(ws, startRow) {
  // ✅ đảm bảo TT là số hợp lệ + không bị NaN/undefined.
  // Rule: các row có dữ liệu sẽ được đánh TT 1..n theo thứ tự xuất hiện.
  const last = _pmFindLastDataRow(ws, startRow);
  let ttRun = 1;
  let dirty = false;

  for (let r = startRow; r <= last; r++) {
    const row = ws.getRow(r);
    if (!_pmRowHasAnyData(row)) continue;

    const curRaw = _pmCellText(row.getCell(1).value);
    const cur = Number(curRaw);

    if (!Number.isFinite(cur) || cur !== ttRun) {
      row.getCell(1).value = ttRun;
      row.commit();
      dirty = true;
    }
    ttRun++;
  }
  return { dirty };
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

function _pmNormalizeLineValue(line) {
  let s = String(line || "").trim();
  if (!s) return "";

  s = s.toLowerCase();
  s = s.replace(/^line\s*/i, ""); // "Line 3(2x3)" -> "3(2x3)"
  s = s.replace(/\s+/g, "");      // bỏ khoảng trắng
  s = s.replace(/[–—]/g, "-");    // chuẩn hóa dấu gạch nếu có

  return s;
}

function _pmLineEquals(a, b) {
  return _pmNormalizeLineValue(a) === _pmNormalizeLineValue(b);
}

function _pmLineInList(line, arr) {
  const norm = _pmNormalizeLineValue(line);
  return (arr || []).some(x => _pmNormalizeLineValue(x) === norm);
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

    if (lineFilter && !_pmLineInList(lineFilter, myLines)) {
      return res.status(403).json({ ok: false, error: "Line không thuộc quyền của bạn" });
    }

    const data = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();

      const items = rows.filter((r) => {
        const line = String(r.line || "").trim();

        if (line && !_pmLineInList(line, myLines)) return false;
        if (lineFilter && !_pmLineEquals(line, lineFilter)) return false;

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

async function pmReportAdd(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);

    const payload = req.body || {};
    const line = String(payload.line || "").trim();

    if (!line || !_pmLineInList(line, myLines)) {
      return res.status(400).json({ ok: false, error: "Line không hợp lệ" });
    }

    const newRow = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();

      const nguoi = _pmGetMyDisplayName(req);
      const ngayLam = normalizeDate(payload.ngayLam || payload.date || "") || "";
      const savedImgs = _pmNormalizeAndSaveImageFieldMulti(payload.hinhAnh);

      const item = _pmRepoNormalizeRow({
        tt: rows.length + 1,
        nguoiThucHien: String(payload.nguoiThucHien || nguoi || "").trim(),
        ngayLam,
        nghinGio: payload.nghinGio,
        line,
        may: payload.may,
        cumMay: payload.cumMay,
        moTa: payload.moTa,
        maPart: payload.maPart,
        hanhDong: payload.hanhDong,
        deXuat: payload.deXuat,
        hinhAnh: JSON.stringify(savedImgs),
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

    if (!line || !_pmLineInList(line, myLines)) {
      return res.status(400).json({ ok: false, error: "Line không hợp lệ" });
    }

    const result = await _withGlobalLock("PM_REPORT_XLSX", async () => {
      const rows = await _pmReadRowsRepo();
      const idx = rows.findIndex(r => Number(r.tt) === tt);

      if (idx < 0) return { ok: false, error: "Không tìm thấy dòng" };

      const old = rows[idx];

      const oldList = _pmParseImageListField(old.hinhAnh);
      const newList = _pmNormalizeAndSaveImageFieldMulti(payload.hinhAnh);
      const newSet = new Set(newList);

      for (const fn of oldList) {
        if (fn && !newSet.has(fn)) {
          _pmDeleteImageFileSafe(fn);
        }
      }

      rows[idx] = _pmRepoNormalizeRow({
        ...old,
        tt,
        nguoiThucHien: String(payload.nguoiThucHien || "").trim(),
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

async function pmReportEmployees(req, res) {
  try {
    const user = req.session.user;
    const myLines = getUserLines(user.id).map(String);

    const line = String(req.query.line || "").trim();
    if (!line || !_pmLineInList(line, myLines)) {
      return res.status(403).json({ ok: false, error: "Line không thuộc quyền của bạn" });
    }

    const users = readSheet(USERS_XLSX, "users");
    const items = (users || [])
      .map(u => ({
        id: String(u.id || "").trim(),
        name: String(u.name || u.fullName || u.username || "").trim(),
        role: String(u.role || "").toLowerCase(),
        lines: String(u.lines || u.line || "").trim(),
      }))
      .filter(u => u.id && u.name)
      .filter(u => u.role !== "admin")
      .filter(u => {
        const ls = u.lines
          ? u.lines.split(/[,\s;.\|]+/).map(x => x.trim()).filter(Boolean)
          : [];
        return _pmLineInList(line, ls);
      })
      .map(u => ({ id: u.id, name: u.name }));

    return res.json({ ok: true, items });
  } catch (e) {
    console.error("[pmReportEmployees] ERROR:", e);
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

      if (line && !_pmLineInList(line, myLines)) {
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

    const mime = String(req.file.mimetype || "image/png");
    const fileName = _pmSaveImageBuffer(buf, mime);

    return res.json({
      ok: true,
      fileName,
      url: `/api/supervisor/pm-report/image/${encodeURIComponent(fileName)}`,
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

// ================= EXPORT =================
module.exports = {
  linesHistory,
  exportHandoverHistory,
  adjustShiftTime,
  adjustmentsHistory,
  scheduleMeta,
  getShiftEmployees,      // ✅ NEW
  getSchedule,            // ✅ extended filters
  addSchedule,
  updateSchedule,
  deleteSchedule,
  exportSchedule,
  supervisorHandoverDetail,
  supervisorHandoverTasks,
  importScheduleFromTimesheet,
  importScheduleFromRemoteApi,
  autoImportNextMonthSchedule,
  autoImportScheduleCycle,
  weeklyCheckinHandoverStats,

  // improvements
  improvementsList,
  improvementsApprove,
  improvementsDownloadFile,
  improvementsTemplateModel,
  improvementsModel,
  improvementsDelete,
  improvementsEditData,
  improvementsCreate,
  improvementsUpdate,

  // pm report
  pmReportMeta,
  pmReportList,
  pmReportAdd,
  pmReportUpdate,
  pmReportDelete,
  pmReportUploadImage,
  pmReportGetImage,
  pmReportEmployees,
};
