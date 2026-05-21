// repositories/lineMachineTaskRepo.js
const path = require("path");
const fs = require("fs");
const fsp = require("fs/promises");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { ensureWorkbook, readSheet, writeSheet } = require("../utils/excel");
const { query, tx } = require("../config/db");

const LINE_MACHINE_ROOT = path.join(__dirname, "..", "data", "Line_Machine");

const CHECKLIST_FILE_NAME = "checklists.xlsx";
const CHECKLIST_SHEET = "Checklist";
const TODO_FILE_NAME = "todo.json";

function getStorageMode() {
  return String(process.env.LINE_MACHINE_TASK_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorFiles() {
  return String(process.env.LINE_MACHINE_TASK_MIRROR_FILES ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function nowText() {
  return dayjs().format("YYYY-MM-DD HH:mm:ss");
}

function todayText() {
  return dayjs().format("YYYY-MM-DD");
}

function safeJsonArray(v) {
  if (Array.isArray(v)) {
    return v.map(x => String(x || "").trim()).filter(Boolean);
  }

  const s = String(v ?? "").trim();
  if (!s) return [];

  try {
    const arr = JSON.parse(s);
    return Array.isArray(arr)
      ? arr.map(x => String(x || "").trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function jsonArrayText(v) {
  return JSON.stringify(safeJsonArray(v));
}

function normalizeArea(v) {
  const s = String(v || "").trim().toLowerCase();
  if (!s) return "";
  if (s.includes("fill")) return "Filling";
  if (s === "de" || s.includes(" de")) return "DE";
  if (s.includes("rot")) return "Rot";
  return String(v || "").trim();
}

function checklistXlsxPath(lineId, machineId) {
  return path.join(
    LINE_MACHINE_ROOT,
    String(lineId),
    "Machines",
    String(machineId),
    CHECKLIST_FILE_NAME
  );
}

function todoJsonPath(lineId, machineId) {
  return path.join(
    LINE_MACHINE_ROOT,
    String(lineId),
    "Machines",
    String(machineId),
    TODO_FILE_NAME
  );
}

function ensureChecklistWorkbook(lineId, machineId) {
  const xlsxPath = checklistXlsxPath(lineId, machineId);
  ensureWorkbook(xlsxPath, {
    [CHECKLIST_SHEET]: [],
  });
  return xlsxPath;
}

async function ensureTodoJson(lineId, machineId) {
  const p = todoJsonPath(lineId, machineId);
  await fsp.mkdir(path.dirname(p), { recursive: true });

  if (!fs.existsSync(p)) {
    await fsp.writeFile(p, JSON.stringify({ tasks: [] }, null, 2), "utf8");
  }

  return p;
}

function normalizeChecklistRow(row = {}, fallback = {}) {
  const now = nowText();

  const lineId = safeStr(row.lineId || row.line_id || row.line || fallback.lineId);
  const machineId = safeStr(row.machineId || row.machine_id || fallback.machineId);

  return {
    id: safeStr(row.id) || `CHK_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`,

    lineId,
    machineId,

    date: safeStr(row.date) || todayText(),

    assignerId: safeStr(row.assignerId || row.assigner_id),
    assignerName: safeStr(row.assignerName || row.assigner_name),

    assigneeId: safeStr(row.assigneeId || row.assignee_id),
    assigneeName: safeStr(row.assigneeName || row.assignee_name),
    assigneeRole: safeStr(row.assigneeRole || row.assignee_role),

    machineName: safeStr(row.machineName || row.machine_name || fallback.machineName || machineId),
    area: normalizeArea(row.area),

    content: String(row.content ?? ""),

    taskImages: safeJsonArray(row.taskImages || row.task_images),

    status: String(row.status || "pending").trim().toLowerCase() === "done" ? "done" : "pending",

    doneById: safeStr(row.doneById || row.done_by_id),
    doneByName: safeStr(row.doneByName || row.done_by_name),
    doneAt: safeStr(row.doneAt || row.done_at),

    doneEvidence: safeJsonArray(row.doneEvidence || row.done_evidence),

    createdAt: safeStr(row.createdAt || row.created_at) || now,
    updatedAt: safeStr(row.updatedAt || row.updated_at) || now,

    rawData: row || {},
  };
}

function checklistForClient(row = {}, fallback = {}) {
  const r = normalizeChecklistRow(row, fallback);

  return {
    id: r.id,
    date: r.date,

    assignerId: r.assignerId,
    assignerName: r.assignerName,

    assigneeId: r.assigneeId,
    assigneeName: r.assigneeName,
    assigneeRole: r.assigneeRole,

    machineId: r.machineId,
    machineName: r.machineName,
    line: r.lineId,

    area: r.area,
    content: r.content,

    taskImages: r.taskImages,

    status: r.status,

    doneById: r.doneById,
    doneByName: r.doneByName,
    doneAt: r.doneAt,

    doneEvidence: r.doneEvidence,

    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function checklistForExcel(row = {}, fallback = {}) {
  const r = normalizeChecklistRow(row, fallback);

  return {
    id: r.id,
    date: r.date,

    assignerId: r.assignerId,
    assignerName: r.assignerName,

    assigneeId: r.assigneeId,
    assigneeName: r.assigneeName,
    assigneeRole: r.assigneeRole,

    machineId: r.machineId,
    machineName: r.machineName,
    line: r.lineId,

    area: r.area,
    content: r.content,

    taskImages: JSON.stringify(r.taskImages || []),

    status: r.status,

    doneById: r.doneById,
    doneByName: r.doneByName,
    doneAt: r.doneAt,

    doneEvidence: JSON.stringify(r.doneEvidence || []),

    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function normalizeTodoTask(row = {}, fallback = {}) {
  const now = nowText();

  return {
    id: safeStr(row.id) || uuidv4(),

    lineId: safeStr(row.lineId || row.line_id || fallback.lineId),
    machineId: safeStr(row.machineId || row.machine_id || fallback.machineId),

    text: String(row.text ?? row.task ?? row.name ?? "").trim() || "(No title)",
    done: row.done === true || String(row.done || "").toLowerCase() === "true" || String(row.done || "") === "1",

    createdAt: safeStr(row.createdAt || row.created_at) || now,
    updatedAt: safeStr(row.updatedAt || row.updated_at) || now,

    rawData: row || {},
  };
}

function todoForClient(row = {}, fallback = {}) {
  const t = normalizeTodoTask(row, fallback);

  return {
    id: t.id,
    text: t.text,
    done: !!t.done,
    createdAt: t.createdAt,
  };
}

// =========================
// Legacy checklist
// =========================
function readLegacyChecklistRows(lineId, machineId) {
  try {
    const xlsxPath = ensureChecklistWorkbook(lineId, machineId);
    const rows = readSheet(xlsxPath, CHECKLIST_SHEET) || [];

    return rows.map(r => checklistForClient(r, { lineId, machineId }));
  } catch (err) {
    console.error("[lineMachineTaskRepo] readLegacyChecklistRows error:", err);
    return [];
  }
}

function writeLegacyChecklistRows(lineId, machineId, rows) {
  const xlsxPath = ensureChecklistWorkbook(lineId, machineId);

  const out = (Array.isArray(rows) ? rows : [])
    .map(r => checklistForExcel(r, { lineId, machineId }));

  writeSheet(xlsxPath, CHECKLIST_SHEET, out);

  return out;
}

// =========================
// Legacy TODO
// =========================
async function readLegacyTodoTasks(lineId, machineId, { createIfMissing = false } = {}) {
  const p = todoJsonPath(lineId, machineId);

  if (!fs.existsSync(p)) {
    if (!createIfMissing) {
      return {
        exists: false,
        path: p,
        tasks: [],
        source: { type: "none" },
      };
    }

    await ensureTodoJson(lineId, machineId);
  }

  try {
    const raw = JSON.parse(await fsp.readFile(p, "utf8"));
    const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];

    return {
      exists: true,
      path: p,
      tasks: arr.map(t => todoForClient(t, { lineId, machineId })),
      source: {
        type: "json",
        relPath: `${lineId}/Machines/${machineId}/todo.json`.replace(/\\/g, "/"),
      },
    };
  } catch {
    return {
      exists: false,
      path: p,
      tasks: [],
      source: { type: "none" },
    };
  }
}

async function writeLegacyTodoTasks(lineId, machineId, tasks) {
  const p = await ensureTodoJson(lineId, machineId);

  const out = (Array.isArray(tasks) ? tasks : [])
    .map(t => todoForClient(t, { lineId, machineId }));

  await fsp.writeFile(p, JSON.stringify({ tasks: out }, null, 2), "utf8");

  return out;
}

// =========================
// PostgreSQL checklist
// =========================
async function readPgChecklistRows(lineId, machineId) {
  const rs = await query(
    `
    SELECT
      id,
      line_id AS "lineId",
      machine_id AS "machineId",
      date,
      assigner_id AS "assignerId",
      assigner_name AS "assignerName",
      assignee_id AS "assigneeId",
      assignee_name AS "assigneeName",
      assignee_role AS "assigneeRole",
      machine_name AS "machineName",
      area,
      content,
      task_images AS "taskImages",
      status,
      done_by_id AS "doneById",
      done_by_name AS "doneByName",
      done_at AS "doneAt",
      done_evidence AS "doneEvidence",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM machine_checklists
    WHERE line_id = $1 AND machine_id = $2
    ORDER BY date DESC, created_at_text DESC
    `,
    [safeStr(lineId), safeStr(machineId)]
  );

  return rs.rows.map(r => checklistForClient(r, { lineId, machineId }));
}

async function replacePgChecklistRows(lineId, machineId, rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(r => normalizeChecklistRow(r, { lineId, machineId }));

  await tx(async (client) => {
    await client.query(
      `DELETE FROM machine_checklists WHERE line_id = $1 AND machine_id = $2`,
      [safeStr(lineId), safeStr(machineId)]
    );

    for (const r of list) {
      await client.query(
        `
        INSERT INTO machine_checklists (
          id,
          line_id,
          machine_id,
          date,
          assigner_id,
          assigner_name,
          assignee_id,
          assignee_name,
          assignee_role,
          machine_name,
          area,
          content,
          task_images,
          status,
          done_by_id,
          done_by_name,
          done_at,
          done_evidence,
          created_at_text,
          updated_at_text,
          raw_data
        )
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
          line_id = EXCLUDED.line_id,
          machine_id = EXCLUDED.machine_id,
          date = EXCLUDED.date,
          assigner_id = EXCLUDED.assigner_id,
          assigner_name = EXCLUDED.assigner_name,
          assignee_id = EXCLUDED.assignee_id,
          assignee_name = EXCLUDED.assignee_name,
          assignee_role = EXCLUDED.assignee_role,
          machine_name = EXCLUDED.machine_name,
          area = EXCLUDED.area,
          content = EXCLUDED.content,
          task_images = EXCLUDED.task_images,
          status = EXCLUDED.status,
          done_by_id = EXCLUDED.done_by_id,
          done_by_name = EXCLUDED.done_by_name,
          done_at = EXCLUDED.done_at,
          done_evidence = EXCLUDED.done_evidence,
          updated_at_text = EXCLUDED.updated_at_text,
          raw_data = EXCLUDED.raw_data
        `,
        [
          r.id,
          r.lineId,
          r.machineId,
          r.date,
          r.assignerId,
          r.assignerName,
          r.assigneeId,
          r.assigneeName,
          r.assigneeRole,
          r.machineName,
          r.area,
          r.content,
          JSON.stringify(r.taskImages || []),
          r.status,
          r.doneById,
          r.doneByName,
          r.doneAt,
          JSON.stringify(r.doneEvidence || []),
          r.createdAt,
          r.updatedAt,
          JSON.stringify(r.rawData || {}),
        ]
      );
    }
  });

  return list.map(r => checklistForClient(r, { lineId, machineId }));
}

// =========================
// PostgreSQL TODO
// =========================
async function readPgTodoTasks(lineId, machineId) {
  const rs = await query(
    `
    SELECT
      id,
      line_id AS "lineId",
      machine_id AS "machineId",
      text,
      done,
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM machine_todos
    WHERE line_id = $1 AND machine_id = $2
    ORDER BY created_at_text ASC, id ASC
    `,
    [safeStr(lineId), safeStr(machineId)]
  );

  return {
    exists: rs.rows.length > 0,
    path: "postgres",
    tasks: rs.rows.map(r => todoForClient(r, { lineId, machineId })),
    source: { type: "postgres" },
  };
}

async function replacePgTodoTasks(lineId, machineId, tasks) {
  const list = (Array.isArray(tasks) ? tasks : [])
    .map(t => normalizeTodoTask(t, { lineId, machineId }));

  await tx(async (client) => {
    await client.query(
      `DELETE FROM machine_todos WHERE line_id = $1 AND machine_id = $2`,
      [safeStr(lineId), safeStr(machineId)]
    );

    for (const t of list) {
      await client.query(
        `
        INSERT INTO machine_todos (
          id,
          line_id,
          machine_id,
          text,
          done,
          created_at_text,
          updated_at_text,
          raw_data
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          line_id = EXCLUDED.line_id,
          machine_id = EXCLUDED.machine_id,
          text = EXCLUDED.text,
          done = EXCLUDED.done,
          updated_at_text = EXCLUDED.updated_at_text,
          raw_data = EXCLUDED.raw_data
        `,
        [
          t.id,
          t.lineId,
          t.machineId,
          t.text,
          t.done,
          t.createdAt,
          t.updatedAt,
          JSON.stringify(t.rawData || {}),
        ]
      );
    }
  });

  return list.map(t => todoForClient(t, { lineId, machineId }));
}

// =========================
// Public API
// =========================
async function readChecklistRows(lineId, machineId) {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return readPgChecklistRows(lineId, machineId);
  }

  return readLegacyChecklistRows(lineId, machineId);
}

async function writeChecklistRows(lineId, machineId, rows) {
  const mode = getStorageMode();

  if (mode === "excel") {
    return writeLegacyChecklistRows(lineId, machineId, rows);
  }

  if (mode === "dual") {
    const legacy = writeLegacyChecklistRows(lineId, machineId, rows);
    await replacePgChecklistRows(lineId, machineId, rows);
    return legacy;
  }

  if (mode === "postgres") {
    const pg = await replacePgChecklistRows(lineId, machineId, rows);

    if (shouldMirrorFiles()) {
      writeLegacyChecklistRows(lineId, machineId, rows);
    }

    return pg;
  }

  throw new Error(`LINE_MACHINE_TASK_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function readTodoTasks(lineId, machineId, options = {}) {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return readPgTodoTasks(lineId, machineId);
  }

  return readLegacyTodoTasks(lineId, machineId, options);
}

async function writeTodoTasks(lineId, machineId, tasks) {
  const mode = getStorageMode();

  if (mode === "excel") {
    return writeLegacyTodoTasks(lineId, machineId, tasks);
  }

  if (mode === "dual") {
    const legacy = await writeLegacyTodoTasks(lineId, machineId, tasks);
    await replacePgTodoTasks(lineId, machineId, tasks);
    return legacy;
  }

  if (mode === "postgres") {
    const pg = await replacePgTodoTasks(lineId, machineId, tasks);

    if (shouldMirrorFiles()) {
      await writeLegacyTodoTasks(lineId, machineId, tasks);
    }

    return pg;
  }

  throw new Error(`LINE_MACHINE_TASK_STORAGE_MODE không hợp lệ: ${mode}`);
}

function listLegacyLineMachinePairs() {
  const out = [];

  if (!fs.existsSync(LINE_MACHINE_ROOT)) return out;

  const lineIds = fs.readdirSync(LINE_MACHINE_ROOT)
    .filter(x => fs.statSync(path.join(LINE_MACHINE_ROOT, x)).isDirectory());

  for (const lineId of lineIds) {
    const machinesDir = path.join(LINE_MACHINE_ROOT, lineId, "Machines");
    if (!fs.existsSync(machinesDir)) continue;

    const machineIds = fs.readdirSync(machinesDir)
      .filter(x => fs.statSync(path.join(machinesDir, x)).isDirectory());

    for (const machineId of machineIds) {
      out.push({ lineId, machineId });
    }
  }

  return out;
}

async function migrateLegacyToPg() {
  const pairs = listLegacyLineMachinePairs();

  let checklistCount = 0;
  let todoCount = 0;

  for (const { lineId, machineId } of pairs) {
    const checklistRows = readLegacyChecklistRows(lineId, machineId);
    await replacePgChecklistRows(lineId, machineId, checklistRows);
    checklistCount += checklistRows.length;

    const todo = await readLegacyTodoTasks(lineId, machineId, { createIfMissing: false });
    await replacePgTodoTasks(lineId, machineId, todo.tasks || []);
    todoCount += (todo.tasks || []).length;
  }

  return {
    ok: true,
    machines: pairs.length,
    checklistCount,
    todoCount,
  };
}

module.exports = {
  LINE_MACHINE_ROOT,

  readChecklistRows,
  writeChecklistRows,

  readTodoTasks,
  writeTodoTasks,

  readLegacyChecklistRows,
  writeLegacyChecklistRows,
  readLegacyTodoTasks,
  writeLegacyTodoTasks,

  migrateLegacyToPg,

  normalizeChecklistRow,
  checklistForClient,
  checklistForExcel,
  normalizeTodoTask,
  todoForClient,
};