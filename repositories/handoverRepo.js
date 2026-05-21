// repositories/handoverRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const HANDOVERS_XLSX = path.join(__dirname, "..", "data", "handovers.xlsx");
const SHEET = "handovers";

function getHandoverStorageMode() {
  return String(process.env.HANDOVER_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.HANDOVERS_MIRROR_XLSX ?? "1").trim() !== "0";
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

function normalizeInspectionJson(v) {
  if (v === undefined || v === null) return "";

  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return "";
    return s;
  }

  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function normalizePhotoPath(v) {
  if (v === undefined || v === null) return "";

  if (Array.isArray(v)) {
    return JSON.stringify(v.map(x => String(x || "").replace(/\\/g, "/")));
  }

  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return "";

    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return JSON.stringify(arr.map(x => String(x || "").replace(/\\/g, "/")));
      }
    } catch {}

    return s.replace(/\\/g, "/");
  }

  return String(v).replace(/\\/g, "/");
}

function makeHandoverId(row) {
  const id = safeStr(row?.id);
  if (id) return id;

  const employeeId = safeStr(row?.employeeId || row?.employee_id || row?.userId);
  const shiftId = safeStr(row?.shiftId || row?.shift_id);
  const date = normalizeDate(row?.date || row?.submittedAt || row?.submitted_at);
  const line = normalizeLinesStr(row?.line);

  const base = [
    employeeId || "unknown",
    date || "nodate",
    shiftId || "shift",
    line || "noline",
  ].join("__");

  return base.replace(/[^\w\-]+/g, "_");
}

function normalizeHandover(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const submittedAt = normalizeDateTimeText(
    row?.submittedAt ||
    row?.submitted_at ||
    row?.createdAt ||
    row?.created_at
  );

  const date = normalizeDate(
    row?.date ||
    row?.ngay ||
    row?.Ngày ||
    submittedAt
  );

  return {
    id: makeHandoverId(row),

    employeeId: safeStr(row?.employeeId || row?.employee_id || row?.userId || row?.user_id),
    employeeName: safeStr(row?.employeeName || row?.employee_name || row?.fullName || row?.name),

    shiftId: safeStr(row?.shiftId || row?.shift_id),
    shiftName: safeStr(row?.shiftName || row?.shift_name),

    line: normalizeLinesStr(row?.line || row?.lines),
    startTime: normalizeTime(row?.startTime || row?.start_time),
    endTime: normalizeTime(row?.endTime || row?.end_time),

    date,
    submittedAt,

    inspectionJson: normalizeInspectionJson(row?.inspectionJson || row?.inspection_json),
    address: String(row?.address ?? ""),
    photoPath: normalizePhotoPath(row?.photoPath ?? row?.photo_path),

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || submittedAt || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeHandover({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,

    employeeId: n.employeeId,
    employeeName: n.employeeName,

    shiftId: n.shiftId,
    shiftName: n.shiftName,

    line: n.line,
    startTime: n.startTime,
    endTime: n.endTime,

    date: n.date,
    submittedAt: n.submittedAt,

    inspectionJson: n.inspectionJson,
    address: n.address,
    photoPath: n.photoPath,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyHandovers() {
  try {
    return (readSheet(HANDOVERS_XLSX, SHEET) || [])
      .map(normalizeHandover)
      .filter((h) => h.employeeId && h.date)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[handoverRepo] readLegacyHandovers error:", err);
    return [];
  }
}

function writeLegacyHandovers(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeHandover)
    .filter((h) => h.employeeId && h.date)
    .map(normalizeForOutput);

  writeSheet(HANDOVERS_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgHandovers() {
  const rs = await query(`
    SELECT
      id,
      employee_id AS "employeeId",
      employee_name AS "employeeName",
      shift_id AS "shiftId",
      shift_name AS "shiftName",
      line,
      start_time AS "startTime",
      end_time AS "endTime",
      to_char(date, 'YYYY-MM-DD') AS date,
      submitted_at AS "submittedAt",
      inspection_json AS "inspectionJson",
      address,
      photo_path AS "photoPath",
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      raw_data AS "rawData"
    FROM handovers
    ORDER BY date DESC, submitted_at DESC
  `);

  return rs.rows.map(normalizeForOutput);
}

async function upsertPgHandover(row, client) {
  const h = normalizeHandover(row);

  if (!h.employeeId) throw new Error("upsertPgHandover: thiếu employeeId");
  if (!h.date) throw new Error(`upsertPgHandover: thiếu date cho employeeId=${h.employeeId}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO handovers (
      id,
      employee_id,
      employee_name,
      shift_id,
      shift_name,
      line,
      start_time,
      end_time,
      date,
      submitted_at,
      inspection_json,
      address,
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
      employee_name = EXCLUDED.employee_name,
      shift_id = EXCLUDED.shift_id,
      shift_name = EXCLUDED.shift_name,
      line = EXCLUDED.line,
      start_time = EXCLUDED.start_time,
      end_time = EXCLUDED.end_time,
      date = EXCLUDED.date,
      submitted_at = EXCLUDED.submitted_at,
      inspection_json = EXCLUDED.inspection_json,
      address = EXCLUDED.address,
      photo_path = EXCLUDED.photo_path,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      h.id,
      h.employeeId,
      h.employeeName,
      h.shiftId,
      h.shiftName,
      h.line,
      h.startTime,
      h.endTime,
      h.date,
      h.submittedAt,
      h.inspectionJson,
      h.address,
      h.photoPath,
      h.createdAt,
      h.updatedAt,
      JSON.stringify(h.rawData || {}),
    ]
  );
}

async function replaceAllPgHandovers(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeHandover)
    .filter((h) => h.employeeId && h.date)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM handovers");

    for (const row of list) {
      await upsertPgHandover(row, client);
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
async function readHandovers() {
  const mode = getHandoverStorageMode();

  if (mode === "postgres") {
    return readPgHandovers();
  }

  return readLegacyHandovers();
}

async function writeHandovers(rows) {
  const mode = getHandoverStorageMode();

  if (mode === "excel") {
    writeLegacyHandovers(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyHandovers(rows);
    await replaceAllPgHandovers(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgHandovers(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyHandovers(rows);
    }

    return true;
  }

  throw new Error(`HANDOVER_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = readLegacyHandovers();
  return replaceAllPgHandovers(rows);
}

module.exports = {
  HANDOVERS_XLSX,
  SHEET,

  readHandovers,
  writeHandovers,

  readLegacyHandovers,
  readPgHandovers,

  migrateLegacyToPg,

  normalizeHandover,
  normalizeForOutput,
  normalizeDate,
  normalizeDateTimeText,
};