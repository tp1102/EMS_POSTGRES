// utils/shiftMaster.js
const path = require("path");
const fs = require("fs");
const { readSheet } = require("./excel");

// File mirror từ PostgreSQL.
// Khi SHIFT_STORAGE_MODE=postgres thì nhớ bật SHIFTS_MIRROR_XLSX=1.
const SHIFTS_XLSX = path.join(__dirname, "..", "data", "shifts.xlsx");

let _cache = {
  mtime: 0,
  at: 0,
  ttlMs: 30_000,
  master: {},
};

function timeToMinutes(hhmm) {
  if (!hhmm) return 0;
  const s = String(hhmm).trim();
  const [hRaw, mRaw] = s.split(":");
  const h = parseInt(hRaw || "0", 10) || 0;
  const m = parseInt(mRaw || "0", 10) || 0;
  return h * 60 + m;
}

// Hàm chuẩn hoá giờ: nhận "6:00", "06:00", 0.25, "0.25"...
function normalizeTime(t) {
  if (t === null || t === undefined || t === "") return "";

  if (typeof t === "number") {
    const totalMinutes = Math.round(t * 24 * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }

  const s = String(t).trim();

  const numStr = s.replace(",", ".");
  if (/^\d+(\.\d+)?$/.test(numStr)) {
    const num = parseFloat(numStr);
    if (!Number.isNaN(num) && num >= 0 && num < 1) {
      const totalMinutes = Math.round(num * 24 * 60);
      const hh = Math.floor(totalMinutes / 60) % 24;
      const mm = totalMinutes % 60;
      return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
  }

  const m = s.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?/);
  if (m) {
    return `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}`;
  }

  return s;
}

function pickShiftCode(r) {
  return String(
    r.shiftId ||
    r.shift_id ||
    r.id ||
    r["Mã phân ca mới (Áp dụng hệ thống mới) Từ 26/11/2023"] ||
    r["Mã phân ca mới"] ||
    r["Mã phân ca"] ||
    r["Mã ca"] ||
    ""
  ).trim();
}

function pickShiftName(r, code) {
  return String(
    r.shiftName ||
    r.shift_name ||
    r.name ||
    r["Tên ca"] ||
    r["Tên phân ca"] ||
    r["Tên ca làm việc"] ||
    code ||
    ""
  ).trim();
}

function loadShiftMaster() {
  const rows = readSheet(SHIFTS_XLSX, "Ca làm việc");
  const master = {};

  rows.forEach((r) => {
    const code = pickShiftCode(r);
    if (!code) return;

    const shiftName = pickShiftName(r, code);
    const startTime = normalizeTime(
      r.startTime ||
      r.start_time ||
      r["Giờ bắt đầu"] ||
      r["Thời gian bắt đầu"] ||
      r["Giờ làm từ"] ||
      r["Bắt đầu"]
    );
    const endTime = normalizeTime(
      r.endTime ||
      r.end_time ||
      r["Giờ kết thúc"] ||
      r["Thời gian kết thúc"] ||
      r["Giờ làm đến"] ||
      r["Kết thúc"]
    );

    const item = {
      shiftId: code,
      shiftName,
      startTime,
      endTime,
    };

    // Map theo mã ca và cả tên ca để code cũ gọi kiểu nào cũng ra.
    master[code] = item;
    if (shiftName) master[shiftName] = item;
  });

  return master;
}

function getShiftMasterMap() {
  const now = Date.now();
  let mtime = 0;

  try {
    mtime = fs.statSync(SHIFTS_XLSX).mtimeMs || 0;
  } catch {
    mtime = 0;
  }

  if (_cache.master && _cache.mtime === mtime && now - _cache.at < _cache.ttlMs) {
    return _cache.master;
  }

  let master = {};
  try {
    master = loadShiftMaster();
  } catch (err) {
    console.error("[shiftMaster] loadShiftMaster ERROR:", err);
    master = _cache.master || {};
  }

  _cache = {
    ..._cache,
    mtime,
    at: now,
    master,
  };

  return master;
}

function getShiftMeta(codeOrShift) {
  let code = codeOrShift;

  if (codeOrShift && typeof codeOrShift === "object") {
    code =
      codeOrShift.shiftId ||
      codeOrShift.shiftCode ||
      codeOrShift.shiftName;
  }

  code = String(code || "").trim();
  const master = getShiftMasterMap();

  return master[code] || null;
}

function getShiftGroup(codeOrShift) {
  let code = codeOrShift;

  if (codeOrShift && typeof codeOrShift === "object") {
    code =
      codeOrShift.shiftId ||
      codeOrShift.shiftCode ||
      codeOrShift.shiftName;
  }

  const s = String(code || "").trim().toUpperCase();
  const m = s.match(/^[A-Z]+/);
  const prefix = m ? m[0] : "";

  if (prefix.startsWith("HC") || prefix === "C") return "HC";

  if (prefix === "SX" || prefix === "X" || prefix === "XV") return "SXV";

  return "OTHER";
}

function shiftOrder(codeOrShift) {
  const m = getShiftMeta(codeOrShift);
  if (!m || !m.startTime) return 0;

  return timeToMinutes(m.startTime);
}

module.exports = {
  get shiftMaster() {
    return getShiftMasterMap();
  },
  shiftOrder,
  timeToMinutes,
  getShiftMeta,
  getShiftGroup,
  normalizeTime,
  loadShiftMaster,
};