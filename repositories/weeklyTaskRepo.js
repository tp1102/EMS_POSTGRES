// repositories/weeklyTaskRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { query, tx } = require("../config/db");
const { normalizeLines } = require("../utils/lines");

const WEEKLY_XLSX = path.join(__dirname, "..", "data", "weekly_tasks.xlsx");
const SHEET = "weekly_tasks";

function getStorageMode() {
  return String(process.env.STORAGE_MODE || "excel").trim().toLowerCase();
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

  const d = new Date(s);
  if (Number.isFinite(d.getTime())) {
    return dayjs(d).format("YYYY-MM-DD");
  }

  return s;
}

function normalizeDateTimeText(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD HH:mm:ss");
  }

  return String(v).trim();
}

function normalizeStatus(v) {
  const s = String(v || "OPEN").trim().toUpperCase();

  if (["OPEN", "DONE", "DONE_LATE", "CANCELLED"].includes(s)) {
    return s;
  }

  return "OPEN";
}

function normalizeLine(v) {
  const arr = normalizeLines(v || "");
  return arr.length ? arr.join(",") : safeStr(v);
}

function normalizeTask(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const id = safeStr(row?.id) || uuidv4();

  return {
    id,

    weekStart: normalizeDate(row?.weekStart || row?.week_start),

    title: safeStr(row?.title),
    description: String(row?.description ?? ""),
    priority: safeStr(row?.priority) || "Normal",

    assigneeId: safeStr(row?.assigneeId || row?.assignee_id),
    assigneeName: safeStr(row?.assigneeName || row?.assignee_name),
    assigneeRole: safeStr(row?.assigneeRole || row?.assignee_role),

    line: normalizeLine(row?.line),
    shift: safeStr(row?.shift),

    due: normalizeDateTimeText(row?.due),
    remindMinutes: toInt(row?.remindMinutes ?? row?.remind_minutes, 0),

    status: normalizeStatus(row?.status),

    cancelledReason: String(row?.cancelledReason ?? row?.cancelled_reason ?? ""),
    cancelledAt: normalizeDateTimeText(row?.cancelledAt || row?.cancelled_at),
    cancelledById: safeStr(row?.cancelledById || row?.cancelled_by_id),
    cancelledByName: safeStr(row?.cancelledByName || row?.cancelled_by_name),

    createdById: safeStr(row?.createdById || row?.created_by_id),
    createdByName: safeStr(row?.createdByName || row?.created_by_name),

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  return {
    id: safeStr(row.id),

    weekStart: normalizeDate(row.weekStart),

    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    priority: String(row.priority ?? "Normal"),

    assigneeId: safeStr(row.assigneeId),
    assigneeName: String(row.assigneeName ?? ""),
    assigneeRole: String(row.assigneeRole ?? ""),

    line: normalizeLine(row.line),
    shift: String(row.shift ?? ""),

    due: String(row.due ?? ""),
    remindMinutes: toInt(row.remindMinutes, 0),

    status: normalizeStatus(row.status),

    cancelledReason: String(row.cancelledReason ?? ""),
    cancelledAt: String(row.cancelledAt ?? ""),
    cancelledById: String(row.cancelledById ?? ""),
    cancelledByName: String(row.cancelledByName ?? ""),

    createdById: String(row.createdById ?? ""),
    createdByName: String(row.createdByName ?? ""),
    createdAt: String(row.createdAt ?? ""),
    updatedAt: String(row.updatedAt ?? ""),
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyWeeklyTasks() {
  try {
    return readSheet(WEEKLY_XLSX, SHEET)
      .map(normalizeTask)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[weeklyTaskRepo] readLegacyWeeklyTasks error:", err);
    return [];
  }
}

function writeLegacyWeeklyTasks(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeTask)
    .map(normalizeForOutput);

  writeSheet(WEEKLY_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgWeeklyTasks() {
  const rs = await query(`
    SELECT
      id,

      to_char(week_start, 'YYYY-MM-DD') AS "weekStart",

      title,
      description,
      priority,

      assignee_id AS "assigneeId",
      assignee_name AS "assigneeName",
      assignee_role AS "assigneeRole",

      line,
      shift,

      due,
      remind_minutes AS "remindMinutes",

      status,

      cancelled_reason AS "cancelledReason",
      cancelled_at AS "cancelledAt",
      cancelled_by_id AS "cancelledById",
      cancelled_by_name AS "cancelledByName",

      created_by_id AS "createdById",
      created_by_name AS "createdByName",

      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM weekly_tasks
    ORDER BY
      week_start DESC NULLS LAST,
      due ASC NULLS LAST,
      created_at DESC
  `);

  return rs.rows
    .map(normalizeTask)
    .map(normalizeForOutput);
}

async function upsertPgWeeklyTask(row, client) {
  const t = normalizeTask(row);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO weekly_tasks (
      id,
      week_start,

      title,
      description,
      priority,

      assignee_id,
      assignee_name,
      assignee_role,

      line,
      shift,

      due,
      remind_minutes,

      status,

      cancelled_reason,
      cancelled_at,
      cancelled_by_id,
      cancelled_by_name,

      created_by_id,
      created_by_name,

      created_at,
      updated_at,

      raw_data
    )
    VALUES (
      $1, $2,
      $3, $4, $5,
      $6, $7, $8,
      $9, $10,
      $11, $12,
      $13,
      $14, $15, $16, $17,
      $18, $19,
      $20, $21,
      $22
    )
    ON CONFLICT (id) DO UPDATE SET
      week_start = EXCLUDED.week_start,

      title = EXCLUDED.title,
      description = EXCLUDED.description,
      priority = EXCLUDED.priority,

      assignee_id = EXCLUDED.assignee_id,
      assignee_name = EXCLUDED.assignee_name,
      assignee_role = EXCLUDED.assignee_role,

      line = EXCLUDED.line,
      shift = EXCLUDED.shift,

      due = EXCLUDED.due,
      remind_minutes = EXCLUDED.remind_minutes,

      status = EXCLUDED.status,

      cancelled_reason = EXCLUDED.cancelled_reason,
      cancelled_at = EXCLUDED.cancelled_at,
      cancelled_by_id = EXCLUDED.cancelled_by_id,
      cancelled_by_name = EXCLUDED.cancelled_by_name,

      created_by_id = EXCLUDED.created_by_id,
      created_by_name = EXCLUDED.created_by_name,

      updated_at = EXCLUDED.updated_at,

      raw_data = EXCLUDED.raw_data
    `,
    [
      t.id,
      t.weekStart || null,

      t.title,
      t.description,
      t.priority,

      t.assigneeId,
      t.assigneeName,
      t.assigneeRole,

      t.line,
      t.shift,

      t.due,
      t.remindMinutes,

      t.status,

      t.cancelledReason,
      t.cancelledAt,
      t.cancelledById,
      t.cancelledByName,

      t.createdById,
      t.createdByName,

      t.createdAt,
      t.updatedAt,

      JSON.stringify(t.rawData || {}),
    ]
  );
}

async function replaceAllPgWeeklyTasks(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeTask)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM weekly_tasks");

    for (const row of list) {
      await upsertPgWeeklyTask(row, client);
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
async function readWeeklyTasks() {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return readPgWeeklyTasks();
  }

  return readLegacyWeeklyTasks();
}

async function writeWeeklyTasks(rows) {
  const mode = getStorageMode();

  if (mode === "excel") {
    writeLegacyWeeklyTasks(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyWeeklyTasks(rows);
    await replaceAllPgWeeklyTasks(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgWeeklyTasks(rows);
    return true;
  }

  throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = readLegacyWeeklyTasks();
  return replaceAllPgWeeklyTasks(rows);
}

module.exports = {
  WEEKLY_XLSX,
  SHEET,

  readWeeklyTasks,
  writeWeeklyTasks,

  readLegacyWeeklyTasks,
  readPgWeeklyTasks,

  migrateLegacyToPg,
};