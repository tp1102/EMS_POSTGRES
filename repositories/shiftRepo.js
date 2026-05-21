// repositories/shiftRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const SHIFTS_XLSX = path.join(__dirname, "..", "data", "shifts.xlsx");
const SHIFT_SHEET = "shifts";
const MASTER_SHEET = "Ca làm việc";

function getShiftStorageMode() {
  return String(process.env.SHIFT_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.SHIFTS_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function toInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function normalizeDate(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD");
  }

  const s = String(v).trim();
  if (!s) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // dd/mm/yyyy
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yyyy = m[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  const d = new Date(s);
  if (Number.isFinite(d.getTime())) {
    return dayjs(d).format("YYYY-MM-DD");
  }

  return s;
}

function normalizeTime(v) {
  if (v === undefined || v === null) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("HH:mm");
  }

  const s = String(v).trim();
  if (!s) return "";

  // Excel đôi khi trả số fraction trong ngày: 0.25 = 06:00
  const n = Number(s);
  if (Number.isFinite(n) && n >= 0 && n < 1) {
    const totalMinutes = Math.round(n * 24 * 60);
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const mm = String(totalMinutes % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  const hm = s.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/);
  if (hm) {
    return `${hm[1].padStart(2, "0")}:${hm[2].padStart(2, "0")}`;
  }

  return s;
}

function normalizeLinesStr(v) {
  const arr = normalizeLines(v ?? "");
  return arr.length ? arr.join(",") : safeStr(v);
}

function normalizeDateTimeText(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD HH:mm:ss");
  }

  return String(v).trim();
}

function makeShiftId(row) {
  const userId = safeStr(
    row?.userId ||
    row?.user_id ||
    row?.employeeId ||
    row?.employee_id ||
    row?.idNhanVien
  );

  const date = normalizeDate(row?.date || row?.ngay || row?.Ngày);
  const shiftId = safeStr(row?.shiftId || row?.shift_id || row?.caId || row?.Ca);
  const shiftName = safeStr(row?.shiftName || row?.shift_name || row?.ca || row?.["Ca làm việc"]);

  const line = normalizeLinesStr(row?.line || row?.lines || row?.Line);

  if (safeStr(row?.id)) return safeStr(row.id);

  const base = [
    userId || "unknown",
    date || "nodate",
    shiftId || shiftName || "shift",
    line || "noline",
  ].join("__");

  return base.replace(/[^\w\-]+/g, "_");
}

function normalizeShift(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const userId = safeStr(
    row?.userId ||
    row?.user_id ||
    row?.employeeId ||
    row?.employee_id ||
    row?.idNhanVien ||
    row?.id
  );

  const employeeId = safeStr(row?.employeeId || row?.employee_id || userId);

  const employeeName = safeStr(
    row?.employeeName ||
    row?.employee_name ||
    row?.fullName ||
    row?.name ||
    row?.hoTen ||
    row?.["Họ tên"]
  );

  const date = normalizeDate(row?.date || row?.ngay || row?.Ngày);

  const shiftId = safeStr(row?.shiftId || row?.shift_id || row?.caId || row?.Ca);
  const shiftName = safeStr(row?.shiftName || row?.shift_name || row?.ca || row?.["Ca làm việc"]);

  const line = normalizeLinesStr(row?.line || row?.lines || row?.Line);

  return {
    id: makeShiftId(row),

    userId,
    employeeId,
    employeeName,

    date,

    shiftId,
    shiftName,

    line,
    startTime: normalizeTime(row?.startTime || row?.start_time || row?.gioBatDau || row?.["Giờ bắt đầu"]),
    endTime: normalizeTime(row?.endTime || row?.end_time || row?.gioKetThuc || row?.["Giờ kết thúc"]),

    source: safeStr(row?.source) || "manual",

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeShiftForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeShift({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,

    userId: n.userId,
    employeeId: n.employeeId,
    employeeName: n.employeeName,

    date: n.date,

    shiftId: n.shiftId,
    shiftName: n.shiftName,

    line: n.line,
    startTime: n.startTime,
    endTime: n.endTime,

    source: n.source,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function normalizeMaster(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const pickFirst = (obj, keys) => {
    for (const k of keys) {
      const v = obj?.[k];
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        return v;
      }
    }
    return "";
  };

  const shiftId = safeStr(
    pickFirst(row, [
      "shiftId",
      "shift_id",
      "id",
      "maCa",
      "ma_ca",
      "code",

      // ✅ cột đúng trong file shifts.xlsx của hệ thống cũ
      "Mã phân ca mới (Áp dụng hệ thống mới) Từ 26/11/2023",
      "Mã phân ca mới",
      "Mã phân ca",
      "Mã ca",
      "Code",
      "CODE",
    ])
  ).toUpperCase();

  const shiftName = safeStr(
    pickFirst(row, [
      "shiftName",
      "shift_name",
      "name",
      "tenCa",
      "ten_ca",

      "Tên ca",
      "Tên phân ca",
      "Tên ca làm việc",
      "Ca làm việc",
      "Name",
      "NAME",
    ])
  );

  const startTime = normalizeTime(
    pickFirst(row, [
      "startTime",
      "start_time",
      "gioBatDau",
      "gio_bat_dau",

      "Giờ bắt đầu",
      "Thời gian bắt đầu",
      "Giờ làm từ",
      "Bắt đầu",
      "Start",
      "START",
    ])
  );

  const endTime = normalizeTime(
    pickFirst(row, [
      "endTime",
      "end_time",
      "gioKetThuc",
      "gio_ket_thuc",

      "Giờ kết thúc",
      "Thời gian kết thúc",
      "Giờ làm đến",
      "Kết thúc",
      "End",
      "END",
    ])
  );

  return {
    id: safeStr(row?.id) || shiftId || uuidv4(),

    shiftId,
    shiftName,

    startTime,
    endTime,

    orderNo: toInt(row?.orderNo || row?.order_no || row?.order || row?.STT, 0),

    isActive: String(row?.isActive ?? row?.is_active ?? "1").trim() !== "0",

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeMasterForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeMaster({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,
    shiftId: n.shiftId,
    shiftName: n.shiftName,
    startTime: n.startTime,
    endTime: n.endTime,
    orderNo: n.orderNo,
    isActive: n.isActive,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyShifts() {
  try {
    return (readSheet(SHIFTS_XLSX, SHIFT_SHEET) || [])
      .map(normalizeShift)
      .filter((s) => s.userId && s.date)
      .map(normalizeShiftForOutput);
  } catch (err) {
    console.error("[shiftRepo] readLegacyShifts error:", err);
    return [];
  }
}

function writeLegacyShifts(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeShift)
    .filter((s) => s.userId && s.date)
    .map(normalizeShiftForOutput);

  writeSheet(SHIFTS_XLSX, SHIFT_SHEET, out);
}

function readLegacyShiftMaster() {
  try {
    return (readSheet(SHIFTS_XLSX, MASTER_SHEET) || [])
      .map(normalizeMaster)
      .filter((s) => s.shiftId)
      .map(normalizeMasterForOutput);
  } catch (err) {
    console.error("[shiftRepo] readLegacyShiftMaster error:", err);
    return [];
  }
}

function writeLegacyShiftMaster(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeMaster)
    .filter((s) => s.shiftId)
    .map(normalizeMasterForOutput);

  writeSheet(SHIFTS_XLSX, MASTER_SHEET, out);
}

// =========================
// PostgreSQL - shifts
// =========================
async function readPgShifts() {
  const rs = await query(`
    SELECT
      id,
      user_id AS "userId",
      employee_id AS "employeeId",
      employee_name AS "employeeName",
      to_char(date, 'YYYY-MM-DD') AS date,
      shift_id AS "shiftId",
      shift_name AS "shiftName",
      line,
      start_time AS "startTime",
      end_time AS "endTime",
      source,
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      raw_data AS "rawData"
    FROM shifts
    ORDER BY date DESC, user_id, shift_id
  `);

  return rs.rows.map(normalizeShiftForOutput);
}

async function upsertPgShift(row, client) {
  const s = normalizeShift(row);

  if (!s.userId) throw new Error("upsertPgShift: thiếu userId");
  if (!s.date) throw new Error(`upsertPgShift: thiếu date cho userId=${s.userId}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO shifts (
      id,
      user_id,
      employee_id,
      employee_name,
      date,
      shift_id,
      shift_name,
      line,
      start_time,
      end_time,
      source,
      created_at,
      updated_at,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      user_id = EXCLUDED.user_id,
      employee_id = EXCLUDED.employee_id,
      employee_name = EXCLUDED.employee_name,
      date = EXCLUDED.date,
      shift_id = EXCLUDED.shift_id,
      shift_name = EXCLUDED.shift_name,
      line = EXCLUDED.line,
      start_time = EXCLUDED.start_time,
      end_time = EXCLUDED.end_time,
      source = EXCLUDED.source,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      s.id,
      s.userId,
      s.employeeId,
      s.employeeName,
      s.date,
      s.shiftId,
      s.shiftName,
      s.line,
      s.startTime,
      s.endTime,
      s.source,
      s.createdAt,
      s.updatedAt,
      JSON.stringify(s.rawData || {}),
    ]
  );
}

async function replaceAllPgShifts(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeShift)
    .filter((s) => s.userId && s.date)
    .map(normalizeShiftForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM shifts");

    for (const row of list) {
      await upsertPgShift(row, client);
    }
  });

  return {
    ok: true,
    count: list.length,
  };
}

// =========================
// PostgreSQL - shift master
// =========================
async function readPgShiftMaster() {
  const rs = await query(`
    SELECT
      id,
      shift_id AS "shiftId",
      shift_name AS "shiftName",
      start_time AS "startTime",
      end_time AS "endTime",
      order_no AS "orderNo",
      is_active AS "isActive",
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      raw_data AS "rawData"
    FROM shift_master
    WHERE is_active = TRUE
    ORDER BY order_no ASC, shift_id ASC
  `);

  return rs.rows.map(normalizeMasterForOutput);
}

async function upsertPgShiftMaster(row, client) {
  const s = normalizeMaster(row);

  if (!s.shiftId) throw new Error("upsertPgShiftMaster: thiếu shiftId");

  const db = client || { query };

  await db.query(
    `
    INSERT INTO shift_master (
      id,
      shift_id,
      shift_name,
      start_time,
      end_time,
      order_no,
      is_active,
      created_at,
      updated_at,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb
    )
    ON CONFLICT (shift_id) DO UPDATE SET
      shift_name = EXCLUDED.shift_name,
      start_time = EXCLUDED.start_time,
      end_time = EXCLUDED.end_time,
      order_no = EXCLUDED.order_no,
      is_active = EXCLUDED.is_active,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      s.id,
      s.shiftId,
      s.shiftName,
      s.startTime,
      s.endTime,
      s.orderNo,
      s.isActive,
      s.createdAt,
      s.updatedAt,
      JSON.stringify(s.rawData || {}),
    ]
  );
}

async function replaceAllPgShiftMaster(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeMaster)
    .filter((s) => s.shiftId)
    .map(normalizeMasterForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM shift_master");

    for (const row of list) {
      await upsertPgShiftMaster(row, client);
    }
  });

  return {
    ok: true,
    count: list.length,
  };
}

// =========================
// Public API
// =========================
async function readShifts() {
  const mode = getShiftStorageMode();

  if (mode === "postgres") {
    return readPgShifts();
  }

  return readLegacyShifts();
}

async function writeShifts(rows) {
  const mode = getShiftStorageMode();

  if (mode === "excel") {
    writeLegacyShifts(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyShifts(rows);
    await replaceAllPgShifts(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgShifts(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyShifts(rows);
    }

    return true;
  }

  throw new Error(`SHIFT_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function readShiftMaster() {
  const mode = getShiftStorageMode();

  if (mode === "postgres") {
    return readPgShiftMaster();
  }

  return readLegacyShiftMaster();
}

async function writeShiftMaster(rows) {
  const mode = getShiftStorageMode();

  if (mode === "excel") {
    writeLegacyShiftMaster(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyShiftMaster(rows);
    await replaceAllPgShiftMaster(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgShiftMaster(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyShiftMaster(rows);
    }

    return true;
  }

  throw new Error(`SHIFT_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const shifts = readLegacyShifts();
  const masters = readLegacyShiftMaster();

  const shiftResult = await replaceAllPgShifts(shifts);
  const masterResult = await replaceAllPgShiftMaster(masters);

  return {
    ok: true,
    shifts: shiftResult.count,
    shiftMaster: masterResult.count,
  };
}

module.exports = {
  SHIFTS_XLSX,
  SHIFT_SHEET,
  MASTER_SHEET,

  readShifts,
  writeShifts,

  readShiftMaster,
  writeShiftMaster,

  readLegacyShifts,
  readLegacyShiftMaster,

  readPgShifts,
  readPgShiftMaster,

  migrateLegacyToPg,

  normalizeShift,
  normalizeShiftForOutput,
  normalizeMaster,
  normalizeMasterForOutput,
  normalizeDate,
  normalizeTime,
  normalizeLinesStr,
};