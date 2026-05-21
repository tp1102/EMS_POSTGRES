// repositories/checkinRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const CHECKINS_XLSX = path.join(__dirname, "..", "data", "checkins.xlsx");
const SHEET = "checkins";

function getCheckinStorageMode() {
  return String(process.env.CHECKIN_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.CHECKINS_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function normalizeDate(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD");
  }

  if (typeof v === "number" && Number.isFinite(v)) {
    const date = new Date((v - 25569) * 86400 * 1000);
    return dayjs(date).format("YYYY-MM-DD");
  }

  const s = String(v).trim();
  if (!s) return "";

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }

  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yyyy = m[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  const d = dayjs(s);
  if (d.isValid()) return d.format("YYYY-MM-DD");

  return s;
}

function normalizeDateTimeText(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD HH:mm:ss");
  }

  if (typeof v === "number" && Number.isFinite(v)) {
    const date = new Date((v - 25569) * 86400 * 1000);
    return dayjs(date).format("YYYY-MM-DD HH:mm:ss");
  }

  const s = String(v).trim();
  if (!s) return "";

  const d = dayjs(s);
  if (d.isValid()) return d.format("YYYY-MM-DD HH:mm:ss");

  return s;
}

function normalizeTime(v) {
  if (v === undefined || v === null) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("HH:mm");
  }

  if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1) {
    const totalMinutes = Math.round(v * 24 * 60);
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const mm = String(totalMinutes % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  const s = String(v).trim();
  if (!s) return "";

  const num = Number(s.replace(",", "."));
  if (Number.isFinite(num) && num >= 0 && num < 1) {
    const totalMinutes = Math.round(num * 24 * 60);
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const mm = String(totalMinutes % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  const m = s.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?/);
  if (m) {
    return `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}`;
  }

  return s;
}

function normalizeLinesStr(v) {
  const arr = normalizeLines(v ?? "");
  return arr.length ? arr.join(",") : safeStr(v);
}

function makeCheckinId(row) {
  const id = safeStr(row?.id);
  if (id) return id;

  const employeeId = safeStr(row?.employeeId || row?.employee_id || row?.userId);
  const shiftId = safeStr(row?.shiftId || row?.shift_id);
  const date = normalizeDate(row?.date || row?.checkinTime || row?.checkin_time);
  const line = normalizeLinesStr(row?.line);

  const base = [
    employeeId || "unknown",
    date || "nodate",
    shiftId || "shift",
    line || "noline",
  ].join("__");

  return base.replace(/[^\w\-]+/g, "_");
}

function normalizeCheckin(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const checkinTime = normalizeDateTimeText(
    row?.checkinTime ||
    row?.checkin_time ||
    row?.createdAt ||
    row?.created_at
  );

  const date = normalizeDate(
    row?.date ||
    row?.ngay ||
    row?.Ngày ||
    checkinTime
  );

  return {
    id: makeCheckinId(row),

    employeeId: safeStr(row?.employeeId || row?.employee_id || row?.userId || row?.user_id),
    shiftId: safeStr(row?.shiftId || row?.shift_id),
    shiftName: safeStr(row?.shiftName || row?.shift_name),

    line: normalizeLinesStr(row?.line || row?.lines),
    startTime: normalizeTime(row?.startTime || row?.start_time),
    endTime: normalizeTime(row?.endTime || row?.end_time),

    date,
    checkinTime,

    address: String(row?.address ?? ""),
    lat: safeStr(row?.lat),
    lon: safeStr(row?.lon ?? row?.lng),

    photoPath: String(row?.photoPath ?? row?.photo_path ?? ""),

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || checkinTime || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeCheckin({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,

    employeeId: n.employeeId,
    shiftId: n.shiftId,
    shiftName: n.shiftName,

    line: n.line,
    startTime: n.startTime,
    endTime: n.endTime,

    date: n.date,
    checkinTime: n.checkinTime,

    address: n.address,
    lat: n.lat,
    lon: n.lon,

    photoPath: n.photoPath,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyCheckins() {
  try {
    return (readSheet(CHECKINS_XLSX, SHEET) || [])
      .map(normalizeCheckin)
      .filter((c) => c.employeeId && c.date)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[checkinRepo] readLegacyCheckins error:", err);
    return [];
  }
}

function writeLegacyCheckins(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeCheckin)
    .filter((c) => c.employeeId && c.date)
    .map(normalizeForOutput);

  writeSheet(CHECKINS_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgCheckins() {
  const rs = await query(`
    SELECT
      id,
      employee_id AS "employeeId",
      shift_id AS "shiftId",
      shift_name AS "shiftName",
      line,
      start_time AS "startTime",
      end_time AS "endTime",
      to_char(date, 'YYYY-MM-DD') AS date,
      checkin_time AS "checkinTime",
      address,
      lat,
      lon,
      photo_path AS "photoPath",
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      raw_data AS "rawData"
    FROM checkins
    ORDER BY date DESC, checkin_time DESC
  `);

  return rs.rows.map(normalizeForOutput);
}

async function upsertPgCheckin(row, client) {
  const c = normalizeCheckin(row);

  if (!c.employeeId) throw new Error("upsertPgCheckin: thiếu employeeId");
  if (!c.date) throw new Error(`upsertPgCheckin: thiếu date cho employeeId=${c.employeeId}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO checkins (
      id,
      employee_id,
      shift_id,
      shift_name,
      line,
      start_time,
      end_time,
      date,
      checkin_time,
      address,
      lat,
      lon,
      photo_path,
      created_at,
      updated_at,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      employee_id = EXCLUDED.employee_id,
      shift_id = EXCLUDED.shift_id,
      shift_name = EXCLUDED.shift_name,
      line = EXCLUDED.line,
      start_time = EXCLUDED.start_time,
      end_time = EXCLUDED.end_time,
      date = EXCLUDED.date,
      checkin_time = EXCLUDED.checkin_time,
      address = EXCLUDED.address,
      lat = EXCLUDED.lat,
      lon = EXCLUDED.lon,
      photo_path = EXCLUDED.photo_path,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      c.id,
      c.employeeId,
      c.shiftId,
      c.shiftName,
      c.line,
      c.startTime,
      c.endTime,
      c.date,
      c.checkinTime,
      c.address,
      c.lat,
      c.lon,
      c.photoPath,
      c.createdAt,
      c.updatedAt,
      JSON.stringify(c.rawData || {}),
    ]
  );
}

async function replaceAllPgCheckins(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeCheckin)
    .filter((c) => c.employeeId && c.date)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM checkins");

    for (const row of list) {
      await upsertPgCheckin(row, client);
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
async function readCheckins() {
  const mode = getCheckinStorageMode();

  if (mode === "postgres") {
    return readPgCheckins();
  }

  return readLegacyCheckins();
}

async function writeCheckins(rows) {
  const mode = getCheckinStorageMode();

  if (mode === "excel") {
    writeLegacyCheckins(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyCheckins(rows);
    await replaceAllPgCheckins(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgCheckins(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyCheckins(rows);
    }

    return true;
  }

  throw new Error(`CHECKIN_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = readLegacyCheckins();
  return replaceAllPgCheckins(rows);
}

module.exports = {
  CHECKINS_XLSX,
  SHEET,

  readCheckins,
  writeCheckins,

  readLegacyCheckins,
  readPgCheckins,

  migrateLegacyToPg,

  normalizeCheckin,
  normalizeForOutput,
  normalizeDate,
  normalizeDateTimeText,
};