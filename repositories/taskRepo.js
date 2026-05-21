// repositories/taskRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const TASKS_XLSX = path.join(__dirname, "..", "data", "tasks.xlsx");
const SHEET = "tasks";

function getTaskStorageMode() {
  return String(process.env.TASK_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.TASKS_MIRROR_XLSX ?? "1").trim() !== "0";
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

function normalizeLinesStr(v) {
  const arr = normalizeLines(v ?? "");
  return arr.length ? arr.join(",") : safeStr(v);
}

function toBool(v, fallback = false) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;

  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return fallback;

  if (["true", "1", "yes", "y", "x", "done", "hoàn thành", "hoan thanh"].includes(s)) return true;
  if (["false", "0", "no", "n", "open", "pending"].includes(s)) return false;

  return fallback;
}

function boolText(v) {
  return toBool(v) ? "TRUE" : "FALSE";
}

function makeTaskId(row) {
  const id = safeStr(row?.id);
  if (id) return id;

  return uuidv4();
}

function normalizeTask(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  return {
    id: makeTaskId(row),

    employeeId: safeStr(row?.employeeId || row?.employee_id || row?.userId || row?.user_id),
    line: normalizeLinesStr(row?.line || row?.lines),

    date: normalizeDate(row?.date || row?.ngay || row?.Ngày),

    shiftName: safeStr(row?.shiftName || row?.shift_name),

    task: String(row?.task ?? row?.noiDung ?? row?.["Nội dung"] ?? ""),

    isDone: toBool(row?.isDone || row?.is_done, false),
    doneAt: normalizeDateTimeText(row?.doneAt || row?.done_at),
    doneBy: safeStr(row?.doneBy || row?.done_by),

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || now,
    byId: safeStr(row?.byId || row?.by_id || row?.createdBy || row?.created_by),

    carryToNext: toBool(row?.carryToNext || row?.carry_to_next, false),

    isCancelled: toBool(row?.isCancelled || row?.is_cancelled, false),
    cancelledAt: normalizeDateTimeText(row?.cancelledAt || row?.cancelled_at),
    cancelledBy: safeStr(row?.cancelledBy || row?.cancelled_by),
    cancelReason: String(row?.cancelReason ?? row?.cancel_reason ?? ""),

    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeTask({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,

    employeeId: n.employeeId,
    line: n.line,

    date: n.date,
    shiftName: n.shiftName,

    task: n.task,

    isDone: boolText(n.isDone),
    doneAt: n.doneAt,
    doneBy: n.doneBy,

    createdAt: n.createdAt,
    byId: n.byId,

    carryToNext: boolText(n.carryToNext),

    isCancelled: boolText(n.isCancelled),
    cancelledAt: n.cancelledAt,
    cancelledBy: n.cancelledBy,
    cancelReason: n.cancelReason,

    updatedAt: n.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyTasks() {
  try {
    return (readSheet(TASKS_XLSX, SHEET) || [])
      .map(normalizeTask)
      .filter((t) => t.employeeId && t.date)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[taskRepo] readLegacyTasks error:", err);
    return [];
  }
}

function writeLegacyTasks(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeTask)
    .filter((t) => t.employeeId && t.date)
    .map(normalizeForOutput);

  writeSheet(TASKS_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgTasks() {
  const rs = await query(`
    SELECT
      id,
      employee_id AS "employeeId",
      line,
      to_char(date, 'YYYY-MM-DD') AS date,
      shift_name AS "shiftName",
      task,
      is_done AS "isDone",
      done_at AS "doneAt",
      done_by AS "doneBy",
      created_at AS "createdAt",
      by_id AS "byId",
      carry_to_next AS "carryToNext",
      is_cancelled AS "isCancelled",
      cancelled_at AS "cancelledAt",
      cancelled_by AS "cancelledBy",
      cancel_reason AS "cancelReason",
      updated_at AS "updatedAt",
      raw_data AS "rawData"
    FROM shift_tasks
    ORDER BY date DESC, created_at DESC
  `);

  return rs.rows.map(normalizeForOutput);
}

async function upsertPgTask(row, client) {
  const t = normalizeTask(row);

  if (!t.employeeId) throw new Error("upsertPgTask: thiếu employeeId");
  if (!t.date) throw new Error(`upsertPgTask: thiếu date cho employeeId=${t.employeeId}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO shift_tasks (
      id,
      employee_id,
      line,
      date,
      shift_name,
      task,
      is_done,
      done_at,
      done_by,
      created_at,
      by_id,
      carry_to_next,
      is_cancelled,
      cancelled_at,
      cancelled_by,
      cancel_reason,
      updated_at,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      employee_id = EXCLUDED.employee_id,
      line = EXCLUDED.line,
      date = EXCLUDED.date,
      shift_name = EXCLUDED.shift_name,
      task = EXCLUDED.task,
      is_done = EXCLUDED.is_done,
      done_at = EXCLUDED.done_at,
      done_by = EXCLUDED.done_by,
      created_at = EXCLUDED.created_at,
      by_id = EXCLUDED.by_id,
      carry_to_next = EXCLUDED.carry_to_next,
      is_cancelled = EXCLUDED.is_cancelled,
      cancelled_at = EXCLUDED.cancelled_at,
      cancelled_by = EXCLUDED.cancelled_by,
      cancel_reason = EXCLUDED.cancel_reason,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      t.id,
      t.employeeId,
      t.line,
      t.date,
      t.shiftName,
      t.task,
      t.isDone,
      t.doneAt,
      t.doneBy,
      t.createdAt,
      t.byId,
      t.carryToNext,
      t.isCancelled,
      t.cancelledAt,
      t.cancelledBy,
      t.cancelReason,
      t.updatedAt,
      JSON.stringify(t.rawData || {}),
    ]
  );
}

async function replaceAllPgTasks(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeTask)
    .filter((t) => t.employeeId && t.date)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM shift_tasks");

    for (const row of list) {
      await upsertPgTask(row, client);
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
async function readTasks() {
  const mode = getTaskStorageMode();

  if (mode === "postgres") {
    return readPgTasks();
  }

  return readLegacyTasks();
}

async function writeTasks(rows) {
  const mode = getTaskStorageMode();

  if (mode === "excel") {
    writeLegacyTasks(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyTasks(rows);
    await replaceAllPgTasks(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgTasks(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyTasks(rows);
    }

    return true;
  }

  throw new Error(`TASK_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = readLegacyTasks();
  return replaceAllPgTasks(rows);
}

module.exports = {
  TASKS_XLSX,
  SHEET,

  readTasks,
  writeTasks,

  readLegacyTasks,
  readPgTasks,

  migrateLegacyToPg,

  normalizeTask,
  normalizeForOutput,
  normalizeDate,
  normalizeDateTimeText,
};
