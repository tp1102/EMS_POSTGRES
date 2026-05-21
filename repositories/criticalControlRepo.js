// repositories/criticalControlRepo.js
const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { query, tx } = require("../config/db");

const CRITICAL_DIR = path.join(__dirname, "..", "data", "Critical_Control");

const SHEET_NAME = "Main";
const START_ROW = 7;

const HISTORY_FILE_NAME = "cr-control-history.xlsx";
const AUDIT_FILE_NAME = "cr-control-audit.xlsx";

function getCriticalStorageMode() {
  return String(process.env.CRITICAL_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.CRITICAL_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function numText(v) {
  if (v === undefined || v === null || v === "") return "";
  return String(v).trim();
}

function nowText() {
  return dayjs().format("YYYY-MM-DD HH:mm:ss");
}

function criticalFile(line) {
  return path.join(CRITICAL_DIR, `cr-control ${safeStr(line)}.xlsx`);
}

function ensureCriticalFile(line) {
  fs.mkdirSync(CRITICAL_DIR, { recursive: true });

  const file = criticalFile(line);
  if (fs.existsSync(file)) return file;

  const wb = XLSX.utils.book_new();

  const aoa = [
    [],
    [],
    [],
    [],
    [],
    [
      "Machine",
      "Group",
      "Detail",
      "Code",
      "Works",
      "Reason",
      "PartNumber",
      "Qty",
      "Estimated",
      "Do",
      "NextTime",
      "Remind",
      "MakeDate",
      "Result",
      "DoneBy"
    ]
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["K2"] = { t: "n", v: 0 };

  XLSX.utils.book_append_sheet(wb, ws, SHEET_NAME);
  XLSX.writeFile(wb, file, { bookType: "xlsx" });

  return file;
}

function normalizeMakeDate(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    return dayjs(v).format("YYYY-MM-DD");
  }

  if (typeof v === "number" && Number.isFinite(v)) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y) {
      return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
  }

  return String(v).trim();
}

function normalizeTask(row = {}, line = "", rowIndex = 0, currentHours = 0) {
  const est = Number(row.estimated || 0);
  let doValue = Number(row.doValue || 0);

  if (!doValue && row.nextTime) {
    doValue = Number(row.nextTime || 0) - est;
  }

  const nextTime = doValue + est;
  const remind = nextTime - (Number(currentHours) || 0);

  const out = {
    id: safeStr(row.id) || `critical::${safeStr(line)}::${rowIndex + 1}`,

    line: safeStr(line || row.line),
    rowIndex: Number(row.rowIndex || rowIndex + 1) || rowIndex + 1,

    machine: safeStr(row.machine),
    group: safeStr(row.group || row.groupName),
    detail: safeStr(row.detail),
    code: safeStr(row.code),

    works: safeStr(row.works),
    reason: safeStr(row.reason),

    partNumber: safeStr(row.partNumber),
    qty: numText(row.qty),

    estimated: numText(est),
    doValue: numText(doValue),
    nextTime: numText(nextTime),
    remind: numText(remind),

    makeDate: normalizeMakeDate(row.makeDate),
    result: safeStr(row.result),
    doneBy: safeStr(row.doneBy),

    createdAt: safeStr(row.createdAt),
    updatedAt: safeStr(row.updatedAt) || nowText(),

    rawData: row || {},
  };

  return out;
}

function isEmptyTask(t) {
  if (!t) return true;

  const textKeys = [
    "machine",
    "group",
    "detail",
    "works",
    "reason",
    "partNumber",
    "makeDate",
    "result",
    "doneBy",
  ];

  const hasText = textKeys.some(k => safeStr(t[k]) !== "");
  if (hasText) return false;

  const qty = Number(t.qty || 0);
  const estimated = Number(t.estimated || 0);
  const doValue = Number(t.doValue || 0);

  return qty === 0 && estimated === 0 && doValue === 0;
}

function normalizeForOutput(row = {}, line = "", rowIndex = 0, currentHours = 0) {
  const raw =
    row.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeTask({ ...raw, ...row }, line, rowIndex, currentHours);

  return {
    ...raw,

    id: n.id,

    line: n.line,
    rowIndex: n.rowIndex,

    machine: n.machine,
    group: n.group,
    detail: n.detail,
    code: n.code,

    works: n.works,
    reason: n.reason,

    partNumber: n.partNumber,
    qty: n.qty,

    estimated: Number(n.estimated || 0),
    doValue: Number(n.doValue || 0),
    nextTime: Number(n.nextTime || 0),
    remind: Number(n.remind || 0),

    makeDate: n.makeDate,
    result: n.result,
    doneBy: n.doneBy,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function listLegacyCriticalLines() {
  try {
    if (!fs.existsSync(CRITICAL_DIR)) return [];

    return fs.readdirSync(CRITICAL_DIR)
      .filter(f => /^cr-control\s+.+\.xlsx$/i.test(f))
      .map(f => f.replace(/\.xlsx$/i, "").replace(/^cr-control\s+/i, "").trim())
      .filter(Boolean)
      .sort();
  } catch {
    return [];
  }
}

function readLegacyCriticalTasks(line) {
  const file = ensureCriticalFile(line);

  if (!fs.existsSync(file)) {
    return { currentHours: 0, tasks: [] };
  }

  const wb = XLSX.readFile(file, { cellDates: true });
  const ws = wb.Sheets[SHEET_NAME];

  if (!ws) {
    return { currentHours: 0, tasks: [] };
  }

  const currentHours = ws["K2"] ? Number(ws["K2"].v) || 0 : 0;

  const rows = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    range: START_ROW - 1,
    defval: ""
  });

  const tasks = [];

  rows.forEach((row, idx) => {
    const [
      machine, group, detail, code,
      works, reason,
      partNumber, qty,
      estimated,
      doValueRaw,
      nextTimeRaw,
      remindRaw,
      makeDateRaw,
      result,
      doneBy
    ] = row;

    const task = normalizeForOutput({
      line,
      rowIndex: idx + 1,
      machine,
      group,
      detail,
      code,
      works,
      reason,
      partNumber,
      qty,
      estimated,
      doValue: doValueRaw,
      nextTime: nextTimeRaw,
      remind: remindRaw,
      makeDate: makeDateRaw,
      result,
      doneBy,
    }, line, idx, currentHours);

    if (isEmptyTask(task)) return;

    tasks.push(task);
  });

  return { currentHours, tasks };
}

function writeLegacyCriticalTasks(line, { currentHours = 0, tasks = [] } = {}) {
  const file = ensureCriticalFile(line);

  const wb = XLSX.readFile(file, { cellDates: true });
  const ws = wb.Sheets[SHEET_NAME] || XLSX.utils.aoa_to_sheet([]);

  wb.Sheets[SHEET_NAME] = ws;
  if (!wb.SheetNames.includes(SHEET_NAME)) wb.SheetNames.push(SHEET_NAME);

  const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : { e: { r: START_ROW + 100 } };

  for (let r = START_ROW - 1; r <= range.e.r; r++) {
    for (let c = 0; c < 16; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      delete ws[addr];
    }
  }

  const normalized = (Array.isArray(tasks) ? tasks : [])
    .map((t, idx) => normalizeForOutput(t, line, idx, currentHours))
    .filter(t => !isEmptyTask(t));

  const aoa = normalized.map(t => {
    const est = Number(t.estimated || 0);
    let doValue = Number(t.doValue || 0);
    if (!doValue && t.nextTime) doValue = Number(t.nextTime || 0) - est;

    const nextTime = doValue + est;
    const remind = nextTime - (Number(currentHours) || 0);

    return [
      t.machine || "",
      t.group || "",
      t.detail || "",
      t.code || "",
      t.works || "",
      t.reason || "",
      t.partNumber || "",
      t.qty || "",
      est,
      doValue,
      nextTime,
      remind,
      t.makeDate || "",
      t.result || "",
      t.doneBy || "",
    ];
  });

  XLSX.utils.sheet_add_aoa(ws, aoa, { origin: `A${START_ROW}` });

  ws["K2"] = {
    t: "n",
    v: Number(currentHours) || 0,
    z: "0.00",
  };

  XLSX.writeFile(wb, file, { bookType: "xlsx" });

  return { currentHours: Number(currentHours) || 0, tasks: normalized };
}

function appendLegacyHistory(line, changes) {
  if (!Array.isArray(changes) || !changes.length) return;

  fs.mkdirSync(CRITICAL_DIR, { recursive: true });

  const file = path.join(CRITICAL_DIR, HISTORY_FILE_NAME);

  let wb;
  if (fs.existsSync(file)) wb = XLSX.readFile(file);
  else wb = XLSX.utils.book_new();

  const sheetName = `his_CCL${line}`;
  let ws = wb.Sheets[sheetName];

  if (!ws) {
    const headers = [
      "Time",
      "Line",
      "RowIndex",
      "Machine",
      "Group",
      "Detail",
      "Works",
      "Reason",
      "PartNumber",
      "Qty",
      "Estimated",
      "NextTime",
      "Do",
      "Remind",
      "MakeDate",
      "Result",
      "DoneBy"
    ];

    ws = XLSX.utils.aoa_to_sheet([headers]);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
  const startRow = range ? range.e.r + 1 : 1;

  const rowsToAdd = changes.map(({ index, task }) => ([
    nowText(),
    line,
    index + 1,
    task.machine || "",
    task.group || "",
    task.detail || "",
    task.works || "",
    task.reason || "",
    task.partNumber || "",
    task.qty || "",
    task.estimated || "",
    task.nextTime || "",
    task.doValue || "",
    task.remind || "",
    task.makeDate || "",
    task.result || "",
    task.doneBy || ""
  ]));

  XLSX.utils.sheet_add_aoa(ws, rowsToAdd, { origin: { r: startRow, c: 0 } });
  XLSX.writeFile(wb, file);
}

function appendLegacyAudit(line, actor, entries) {
  if (!Array.isArray(entries) || !entries.length) return;

  fs.mkdirSync(CRITICAL_DIR, { recursive: true });

  const file = path.join(CRITICAL_DIR, AUDIT_FILE_NAME);

  let wb;
  if (fs.existsSync(file)) wb = XLSX.readFile(file);
  else wb = XLSX.utils.book_new();

  const sheetName = `audit_CCL${line}`;
  let ws = wb.Sheets[sheetName];

  if (!ws) {
    const headers = [
      "Time",
      "Line",
      "Action",
      "RowIndex",
      "Field",
      "OldValue",
      "NewValue",
      "ActorId",
      "ActorName",
      "ActorRole"
    ];

    ws = XLSX.utils.aoa_to_sheet([headers]);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
  const startRow = range ? range.e.r + 1 : 1;

  const actorId = actor?.id != null ? String(actor.id) : "";
  const actorName = actor?.fullName || actor?.name || "";
  const actorRole = actor?.role || "";

  const rowsToAdd = entries.map(e => ([
    nowText(),
    String(line),
    e.action || "",
    e.rowIndex != null ? Number(e.rowIndex) : "",
    e.field || "",
    String(e.oldValue ?? ""),
    String(e.newValue ?? ""),
    actorId,
    String(actorName),
    String(actorRole)
  ]));

  XLSX.utils.sheet_add_aoa(ws, rowsToAdd, { origin: { r: startRow, c: 0 } });
  XLSX.writeFile(wb, file);
}

function readLegacyAudit(line, limit = 200) {
  const file = path.join(CRITICAL_DIR, AUDIT_FILE_NAME);
  if (!fs.existsSync(file)) return [];

  const wb = XLSX.readFile(file);
  const ws = wb.Sheets[`audit_CCL${line}`];
  if (!ws) return [];

  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
  if (!rows || rows.length <= 1) return [];

  return rows
    .slice(1)
    .slice(Math.max(0, rows.length - 1 - limit))
    .reverse()
    .map(r => ({
      time: r[0] || "",
      line: r[1] || "",
      action: r[2] || "",
      rowIndex: r[3] || "",
      field: r[4] || "",
      oldValue: r[5] || "",
      newValue: r[6] || "",
      actorId: r[7] || "",
      actorName: r[8] || "",
      actorRole: r[9] || "",
    }));
}

// =========================
// PostgreSQL
// =========================
async function listPgCriticalLines() {
  const rs = await query(`
    SELECT line FROM critical_line_state
    UNION
    SELECT DISTINCT line FROM critical_tasks
    ORDER BY line
  `);

  return rs.rows.map(r => r.line).filter(Boolean);
}

async function readPgCriticalTasks(line) {
  const l = safeStr(line);

  const stateRs = await query(
    `
    SELECT current_hours AS "currentHours"
    FROM critical_line_state
    WHERE line = $1
    LIMIT 1
    `,
    [l]
  );

  const currentHours = Number(stateRs.rows[0]?.currentHours || 0) || 0;

  const taskRs = await query(
    `
    SELECT
      id,
      line,
      row_index AS "rowIndex",
      machine,
      group_name AS "group",
      detail,
      code,
      works,
      reason,
      part_number AS "partNumber",
      qty,
      estimated,
      do_value AS "doValue",
      next_time AS "nextTime",
      remind,
      make_date AS "makeDate",
      result,
      done_by AS "doneBy",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM critical_tasks
    WHERE line = $1
    ORDER BY row_index ASC
    `,
    [l]
  );

  const tasks = taskRs.rows
    .map((r, idx) => normalizeForOutput(r, l, idx, currentHours))
    .filter(t => !isEmptyTask(t));

  return { currentHours, tasks };
}

async function replacePgCriticalTasks(line, { currentHours = 0, tasks = [] } = {}) {
  const l = safeStr(line);
  const now = nowText();

  const normalized = (Array.isArray(tasks) ? tasks : [])
    .map((t, idx) => normalizeForOutput(t, l, idx, currentHours))
    .filter(t => !isEmptyTask(t));

  await tx(async (client) => {
    await client.query(
      `
      INSERT INTO critical_line_state (
        line,
        current_hours,
        created_at_text,
        updated_at_text,
        raw_data
      )
      VALUES ($1,$2,$3,$4,$5::jsonb)
      ON CONFLICT (line) DO UPDATE SET
        current_hours = EXCLUDED.current_hours,
        updated_at_text = EXCLUDED.updated_at_text,
        raw_data = EXCLUDED.raw_data
      `,
      [
        l,
        String(Number(currentHours) || 0),
        now,
        now,
        JSON.stringify({ line: l, currentHours }),
      ]
    );

    await client.query("DELETE FROM critical_tasks WHERE line = $1", [l]);

    for (let i = 0; i < normalized.length; i++) {
      const t = normalized[i];

      await client.query(
        `
        INSERT INTO critical_tasks (
          id,
          line,
          row_index,
          machine,
          group_name,
          detail,
          code,
          works,
          reason,
          part_number,
          qty,
          estimated,
          do_value,
          next_time,
          remind,
          make_date,
          result,
          done_by,
          created_at_text,
          updated_at_text,
          raw_data
        )
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb
        )
        `,
        [
          `critical::${l}::${i + 1}`,
          l,
          i + 1,
          t.machine,
          t.group,
          t.detail,
          t.code || "",
          t.works,
          t.reason,
          t.partNumber,
          t.qty,
          String(t.estimated ?? ""),
          String(t.doValue ?? ""),
          String(t.nextTime ?? ""),
          String(t.remind ?? ""),
          t.makeDate,
          t.result,
          t.doneBy,
          t.createdAt || now,
          t.updatedAt || now,
          JSON.stringify(t),
        ]
      );
    }
  });

  return {
    currentHours: Number(currentHours) || 0,
    tasks: normalized,
  };
}

async function appendPgHistory(line, changes) {
  if (!Array.isArray(changes) || !changes.length) return;

  for (const { index, task } of changes) {
    await query(
      `
      INSERT INTO critical_history_logs (
        time_text,
        line,
        row_index,
        machine,
        group_name,
        detail,
        works,
        reason,
        part_number,
        qty,
        estimated,
        next_time,
        do_value,
        remind,
        make_date,
        result,
        done_by,
        raw_data
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
        $11,$12,$13,$14,$15,$16,$17,$18::jsonb
      )
      `,
      [
        nowText(),
        safeStr(line),
        Number(index) + 1,
        safeStr(task.machine),
        safeStr(task.group),
        safeStr(task.detail),
        safeStr(task.works),
        safeStr(task.reason),
        safeStr(task.partNumber),
        safeStr(task.qty),
        safeStr(task.estimated),
        safeStr(task.nextTime),
        safeStr(task.doValue),
        safeStr(task.remind),
        safeStr(task.makeDate),
        safeStr(task.result),
        safeStr(task.doneBy),
        JSON.stringify(task || {}),
      ]
    );
  }
}

async function appendPgAudit(line, actor, entries) {
  if (!Array.isArray(entries) || !entries.length) return;

  for (const e of entries) {
    await query(
      `
      INSERT INTO critical_audit_logs (
        time_text,
        line,
        action,
        row_index,
        field,
        old_value,
        new_value,
        actor_id,
        actor_name,
        actor_role,
        raw_data
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb
      )
      `,
      [
        nowText(),
        safeStr(line),
        safeStr(e.action),
        Number(e.rowIndex || 0) || 0,
        safeStr(e.field),
        String(e.oldValue ?? ""),
        String(e.newValue ?? ""),
        safeStr(actor?.id),
        safeStr(actor?.fullName || actor?.name),
        safeStr(actor?.role),
        JSON.stringify(e || {}),
      ]
    );
  }
}

async function readPgAudit(line, limit = 200) {
  const rs = await query(
    `
    SELECT
      time_text AS time,
      line,
      action,
      row_index AS "rowIndex",
      field,
      old_value AS "oldValue",
      new_value AS "newValue",
      actor_id AS "actorId",
      actor_name AS "actorName",
      actor_role AS "actorRole"
    FROM critical_audit_logs
    WHERE line = $1
    ORDER BY id DESC
    LIMIT $2
    `,
    [safeStr(line), Math.min(Number(limit || 200), 1000)]
  );

  return rs.rows;
}

// =========================
// Public API
// =========================
async function listCriticalLines() {
  const mode = getCriticalStorageMode();

  if (mode === "postgres") {
    return listPgCriticalLines();
  }

  return listLegacyCriticalLines();
}

async function readCriticalTasks(line) {
  const mode = getCriticalStorageMode();

  if (mode === "postgres") {
    return readPgCriticalTasks(line);
  }

  return readLegacyCriticalTasks(line);
}

async function writeCriticalTasks(line, payload) {
  const mode = getCriticalStorageMode();

  if (mode === "excel") {
    return writeLegacyCriticalTasks(line, payload);
  }

  if (mode === "dual") {
    const legacy = writeLegacyCriticalTasks(line, payload);
    await replacePgCriticalTasks(line, payload);
    return legacy;
  }

  if (mode === "postgres") {
    const pg = await replacePgCriticalTasks(line, payload);

    if (shouldMirrorXlsx()) {
      writeLegacyCriticalTasks(line, payload);
    }

    return pg;
  }

  throw new Error(`CRITICAL_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function appendCriticalHistoryEntries(line, changes) {
  const mode = getCriticalStorageMode();

  if (mode === "excel") {
    appendLegacyHistory(line, changes);
    return;
  }

  if (mode === "dual") {
    appendLegacyHistory(line, changes);
    await appendPgHistory(line, changes);
    return;
  }

  if (mode === "postgres") {
    await appendPgHistory(line, changes);

    if (shouldMirrorXlsx()) {
      appendLegacyHistory(line, changes);
    }

    return;
  }

  throw new Error(`CRITICAL_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function appendCriticalAuditEntries(line, actor, entries) {
  const mode = getCriticalStorageMode();

  if (mode === "excel") {
    appendLegacyAudit(line, actor, entries);
    return;
  }

  if (mode === "dual") {
    appendLegacyAudit(line, actor, entries);
    await appendPgAudit(line, actor, entries);
    return;
  }

  if (mode === "postgres") {
    await appendPgAudit(line, actor, entries);

    if (shouldMirrorXlsx()) {
      appendLegacyAudit(line, actor, entries);
    }

    return;
  }

  throw new Error(`CRITICAL_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function readCriticalAudit(line, limit = 200) {
  const mode = getCriticalStorageMode();

  if (mode === "postgres") {
    return readPgAudit(line, limit);
  }

  return readLegacyAudit(line, limit);
}

async function migrateLegacyToPg() {
  const lines = listLegacyCriticalLines();

  let totalTasks = 0;

  for (const line of lines) {
    const payload = readLegacyCriticalTasks(line);
    await replacePgCriticalTasks(line, payload);
    totalTasks += payload.tasks.length;
  }

  return {
    ok: true,
    lines: lines.length,
    totalTasks,
  };
}

module.exports = {
  CRITICAL_DIR,
  SHEET_NAME,
  START_ROW,

  criticalFile,
  ensureCriticalFile,

  listCriticalLines,
  readCriticalTasks,
  writeCriticalTasks,
  readCriticalAudit,

  appendCriticalHistoryEntries,
  appendCriticalAuditEntries,

  readLegacyCriticalTasks,
  writeLegacyCriticalTasks,

  readPgCriticalTasks,

  migrateLegacyToPg,

  normalizeForOutput,
  isEmptyTask,
};