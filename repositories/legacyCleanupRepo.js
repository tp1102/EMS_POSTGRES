// repositories/legacyCleanupRepo.js
const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet, ensureWorkbook } = require("../utils/excel");
const { query, tx } = require("../config/db");

const DATA_DIR = path.join(__dirname, "..", "data");

const EMS_DATA_XLSX = path.join(DATA_DIR, "EMS_DATA.xlsx");
const DEVICE_SHEET = "All_Lines";

const MACHINE_HOURS_FILE = path.join(DATA_DIR, "EMS_MACHINE_HOURS.xlsx");
const MACHINE_HOURS_SHEET = "GIỜ CHẠY MÁY";
const MACHINE_HOURS_HISTORY_SHEET = "HISTORY";

const ADJUST_XLSX = path.join(DATA_DIR, "adjustments.xlsx");
const ADJUST_SHEET = "adjustments";

function safeStr(v) {
  return String(v ?? "").trim();
}

function nowText() {
  return new Date().toLocaleString("vi-VN");
}

function toInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function modeOf(name, fallback = "excel") {
  return String(process.env[name] || process.env.STORAGE_MODE || fallback)
    .trim()
    .toLowerCase();
}

function shouldMirror(name) {
  return String(process.env[name] ?? "1").trim() !== "0";
}

function weekHeaders() {
  const arr = [];
  for (let i = 1; i <= 53; i++) arr.push(`W${i}`);
  return arr;
}

function mainHeaders() {
  return ["Năm", "LINE", ...weekHeaders(), "UpdatedAt", "UpdatedBy"];
}

// =====================================================
// DEVICE / EMS_DATA.xlsx / All_Lines
// =====================================================
function normalizeDeviceRow(row = {}) {
  const id = safeStr(row.ID || row.id);
  return {
    id,
    line: safeStr(row.LINE || row.Line || row.line || row.Lines || row.lines),
    machine: safeStr(row["TÊN MÁY"] || row["MÁY"] || row.Machine || row.machine || row.Máy),
    locationText: safeStr(row["VỊ TRÍ"] || row.location || row.viTri),
    motorType: safeStr(row["LOẠI ĐỘNG CƠ"] || row.motorType),
    lastCheckDate: safeStr(row["NGÀY KIỂM TRA"] || row.lastCheckDate),
    updatedAt: safeStr(row.updatedAt || row.UpdatedAt) || nowText(),
    rawData: row || {},
  };
}

function readLegacyDeviceRows() {
  try {
    ensureWorkbook(EMS_DATA_XLSX, {
      [DEVICE_SHEET]: [],
    });

    return readSheet(EMS_DATA_XLSX, DEVICE_SHEET) || [];
  } catch (err) {
    console.error("[legacyCleanupRepo] readLegacyDeviceRows error:", err);
    return [];
  }
}

function writeLegacyDeviceRows(rows) {
  ensureWorkbook(EMS_DATA_XLSX, {
    [DEVICE_SHEET]: [],
  });

  writeSheet(EMS_DATA_XLSX, DEVICE_SHEET, Array.isArray(rows) ? rows : []);

  return Array.isArray(rows) ? rows : [];
}

async function readPgDeviceRows() {
  const rs = await query(`
    SELECT
      id,
      line,
      machine,
      location_text AS "locationText",
      motor_type AS "motorType",
      last_check_date AS "lastCheckDate",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM ems_devices
    ORDER BY id ASC
  `);

  return rs.rows.map(r => ({
    ...(r.rawData || {}),
    ID: r.id,
    id: r.id,
    line: r.line,
    machine: r.machine,
    updatedAt: r.updatedAt,
  }));
}

async function replacePgDeviceRows(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeDeviceRow)
    .filter(r => r.id);

  await tx(async (client) => {
    await client.query("DELETE FROM ems_devices");

    for (const r of list) {
      await client.query(
        `
        INSERT INTO ems_devices (
          id,
          line,
          machine,
          location_text,
          motor_type,
          last_check_date,
          updated_at_text,
          raw_data
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          line = EXCLUDED.line,
          machine = EXCLUDED.machine,
          location_text = EXCLUDED.location_text,
          motor_type = EXCLUDED.motor_type,
          last_check_date = EXCLUDED.last_check_date,
          updated_at_text = EXCLUDED.updated_at_text,
          raw_data = EXCLUDED.raw_data
        `,
        [
          r.id,
          r.line,
          r.machine,
          r.locationText,
          r.motorType,
          r.lastCheckDate,
          r.updatedAt,
          JSON.stringify(r.rawData || {}),
        ]
      );
    }
  });

  return list.length;
}

async function readDeviceRows() {
  const mode = modeOf("DEVICE_STORAGE_MODE");

  if (mode === "postgres") {
    return readPgDeviceRows();
  }

  return readLegacyDeviceRows();
}

async function writeDeviceRows(rows) {
  const mode = modeOf("DEVICE_STORAGE_MODE");

  if (mode === "excel") {
    return writeLegacyDeviceRows(rows);
  }

  if (mode === "dual") {
    const legacy = writeLegacyDeviceRows(rows);
    await replacePgDeviceRows(rows);
    return legacy;
  }

  if (mode === "postgres") {
    await replacePgDeviceRows(rows);

    if (shouldMirror("DEVICE_MIRROR_XLSX")) {
      writeLegacyDeviceRows(rows);
    }

    return rows;
  }

  throw new Error(`DEVICE_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function updateDeviceById(payload, labelToSheetMap) {
  const id = safeStr(payload?.ID || payload?.id);
  if (!id) {
    const err = new Error("Thiếu ID thiết bị");
    err.status = 400;
    throw err;
  }

  const rows = await readDeviceRows();
  const idx = rows.findIndex(r => safeStr(r.ID || r.id) === id);

  if (idx < 0) {
    const err = new Error(`Không tìm thấy thiết bị ID ${id}`);
    err.status = 404;
    throw err;
  }

  const next = {
    ...(rows[idx] || {}),
    ID: id,
    updatedAt: nowText(),
  };

  for (const [label, col] of Object.entries(labelToSheetMap || {})) {
    if (!(label in payload)) continue;

    next[col] = payload[label] === null || payload[label] === undefined
      ? ""
      : String(payload[label]);
  }

  rows[idx] = next;

  await writeDeviceRows(rows);

  return next;
}

// =====================================================
// MACHINE HOURS
// =====================================================
function createMachineHoursWorkbook() {
  const wb = XLSX.utils.book_new();

  const aoa = [
    ["GIỜ CHẠY MÁY"],
    [],
    mainHeaders(),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws["!cols"] = [
    { wch: 10 },
    { wch: 10 },
    ...weekHeaders().map(() => ({ wch: 9 })),
    { wch: 22 },
    { wch: 22 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, MACHINE_HOURS_SHEET);

  const hisWs = XLSX.utils.aoa_to_sheet([[
    "Time",
    "Action",
    "Năm",
    "Tuần",
    "Line",
    "OldHours",
    "NewHours",
    "SyncedCritical",
    "ActorId",
    "ActorName",
    "ActorRole",
  ]]);

  XLSX.utils.book_append_sheet(wb, hisWs, MACHINE_HOURS_HISTORY_SHEET);

  return wb;
}

function ensureMachineHoursFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  if (!fs.existsSync(MACHINE_HOURS_FILE)) {
    const wb = createMachineHoursWorkbook();
    XLSX.writeFile(wb, MACHINE_HOURS_FILE, { bookType: "xlsx" });
  }
}

function loadMachineHoursWorkbook() {
  ensureMachineHoursFile();

  const wb = XLSX.readFile(MACHINE_HOURS_FILE, { cellDates: true });

  if (!wb.Sheets[MACHINE_HOURS_SHEET]) {
    const fresh = createMachineHoursWorkbook();
    wb.Sheets[MACHINE_HOURS_SHEET] = fresh.Sheets[MACHINE_HOURS_SHEET];
    if (!wb.SheetNames.includes(MACHINE_HOURS_SHEET)) wb.SheetNames.push(MACHINE_HOURS_SHEET);
  }

  if (!wb.Sheets[MACHINE_HOURS_HISTORY_SHEET]) {
    const fresh = createMachineHoursWorkbook();
    wb.Sheets[MACHINE_HOURS_HISTORY_SHEET] = fresh.Sheets[MACHINE_HOURS_HISTORY_SHEET];
    if (!wb.SheetNames.includes(MACHINE_HOURS_HISTORY_SHEET)) wb.SheetNames.push(MACHINE_HOURS_HISTORY_SHEET);
  }

  return wb;
}

function readMachineHoursRowsFromSheet(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  const headerIndex = rows.findIndex(r => {
    return Array.isArray(r)
      && r.some(c => safeStr(c) === "LINE")
      && r.some(c => safeStr(c) === "Năm");
  });

  if (headerIndex < 0) return [];

  const headers = rows[headerIndex].map(h => safeStr(h));

  return rows
    .slice(headerIndex + 1)
    .filter(r => Array.isArray(r) && r.some(c => safeStr(c) !== ""))
    .map(r => {
      const obj = {};
      headers.forEach((h, idx) => {
        if (!h) return;
        obj[h] = r[idx] ?? "";
      });
      return obj;
    });
}

function buildMachineHoursSheet(records) {
  const headers = mainHeaders();

  const aoa = [
    ["GIỜ CHẠY MÁY"],
    [],
    headers,
  ];

  for (const rec of Array.isArray(records) ? records : []) {
    aoa.push(headers.map(h => rec[h] ?? ""));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws["!cols"] = [
    { wch: 10 },
    { wch: 10 },
    ...weekHeaders().map(() => ({ wch: 9 })),
    { wch: 22 },
    { wch: 22 },
  ];

  return ws;
}

function appendMachineHourHistoryToWorkbook(wb, entries) {
  if (!entries || !entries.length) return;

  let ws = wb.Sheets[MACHINE_HOURS_HISTORY_SHEET];

  if (!ws) {
    ws = XLSX.utils.aoa_to_sheet([[
      "Time",
      "Action",
      "Năm",
      "Tuần",
      "Line",
      "OldHours",
      "NewHours",
      "SyncedCritical",
      "ActorId",
      "ActorName",
      "ActorRole",
    ]]);

    wb.Sheets[MACHINE_HOURS_HISTORY_SHEET] = ws;

    if (!wb.SheetNames.includes(MACHINE_HOURS_HISTORY_SHEET)) {
      wb.SheetNames.push(MACHINE_HOURS_HISTORY_SHEET);
    }
  }

  const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
  const startRow = range ? range.e.r + 1 : 1;

  XLSX.utils.sheet_add_aoa(ws, entries, {
    origin: { r: startRow, c: 0 },
  });
}

function readLegacyMachineHourRecords() {
  const wb = loadMachineHoursWorkbook();
  const ws = wb.Sheets[MACHINE_HOURS_SHEET];
  return readMachineHoursRowsFromSheet(ws);
}

function writeLegacyMachineHourRecords(records, historyEntries = []) {
  const wb = loadMachineHoursWorkbook();

  wb.Sheets[MACHINE_HOURS_SHEET] = buildMachineHoursSheet(records);
  appendMachineHourHistoryToWorkbook(wb, historyEntries);

  XLSX.writeFile(wb, MACHINE_HOURS_FILE, { bookType: "xlsx" });

  return Array.isArray(records) ? records : [];
}

function normalizeMachineHourRecord(row = {}) {
  const yearNo = toInt(row["Năm"] || row.year || row.yearNo, null);
  const line = safeStr(row.LINE || row.line);

  const weekValues = {};
  for (const w of weekHeaders()) {
    weekValues[w] = row[w] ?? "";
  }

  return {
    id: `machine_hours::${yearNo || "noYear"}::${line || "noLine"}`,
    yearNo,
    line,
    weekValues,
    updatedAt: safeStr(row.UpdatedAt || row.updatedAt),
    updatedBy: safeStr(row.UpdatedBy || row.updatedBy),
    rawData: row || {},
  };
}

async function readPgMachineHourRecords() {
  const rs = await query(`
    SELECT
      id,
      year_no AS "yearNo",
      line,
      week_values AS "weekValues",
      updated_at_text AS "updatedAt",
      updated_by AS "updatedBy",
      raw_data AS "rawData"
    FROM machine_hours
    ORDER BY year_no DESC, line ASC
  `);

  return rs.rows.map(r => ({
    ...(r.rawData || {}),
    "Năm": r.yearNo,
    LINE: r.line,
    ...(r.weekValues || {}),
    UpdatedAt: r.updatedAt,
    UpdatedBy: r.updatedBy,
  }));
}

async function replacePgMachineHourRecords(records) {
  const list = (Array.isArray(records) ? records : [])
    .map(normalizeMachineHourRecord)
    .filter(r => r.yearNo && r.line);

  await tx(async (client) => {
    await client.query("DELETE FROM machine_hours");

    for (const r of list) {
      await client.query(
        `
        INSERT INTO machine_hours (
          id,
          year_no,
          line,
          week_values,
          updated_at_text,
          updated_by,
          raw_data
        )
        VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb)
        ON CONFLICT (year_no, line) DO UPDATE SET
          id = EXCLUDED.id,
          week_values = EXCLUDED.week_values,
          updated_at_text = EXCLUDED.updated_at_text,
          updated_by = EXCLUDED.updated_by,
          raw_data = EXCLUDED.raw_data
        `,
        [
          r.id,
          r.yearNo,
          r.line,
          JSON.stringify(r.weekValues || {}),
          r.updatedAt,
          r.updatedBy,
          JSON.stringify(r.rawData || {}),
        ]
      );
    }
  });

  return list.length;
}

async function appendPgMachineHourHistory(entries) {
  if (!Array.isArray(entries) || !entries.length) return;

  for (const e of entries) {
    await query(
      `
      INSERT INTO machine_hours_history (
        time_text,
        action,
        year_no,
        week_no,
        line,
        old_hours,
        new_hours,
        synced_critical,
        actor_id,
        actor_name,
        actor_role,
        raw_data
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
      `,
      [
        safeStr(e[0]),
        safeStr(e[1]),
        toInt(e[2], null),
        toInt(e[3], null),
        safeStr(e[4]),
        safeStr(e[5]),
        safeStr(e[6]),
        safeStr(e[7]),
        safeStr(e[8]),
        safeStr(e[9]),
        safeStr(e[10]),
        JSON.stringify({ row: e }),
      ]
    );
  }
}

async function readMachineHourRecords() {
  const mode = modeOf("MACHINE_HOURS_STORAGE_MODE");

  if (mode === "postgres") {
    return readPgMachineHourRecords();
  }

  return readLegacyMachineHourRecords();
}

async function writeMachineHourRecords(records, historyEntries = []) {
  const mode = modeOf("MACHINE_HOURS_STORAGE_MODE");

  if (mode === "excel") {
    return writeLegacyMachineHourRecords(records, historyEntries);
  }

  if (mode === "dual") {
    const legacy = writeLegacyMachineHourRecords(records, historyEntries);
    await replacePgMachineHourRecords(records);
    await appendPgMachineHourHistory(historyEntries);
    return legacy;
  }

  if (mode === "postgres") {
    await replacePgMachineHourRecords(records);
    await appendPgMachineHourHistory(historyEntries);

    if (shouldMirror("MACHINE_HOURS_MIRROR_XLSX")) {
      writeLegacyMachineHourRecords(records, historyEntries);
    }

    return records;
  }

  throw new Error(`MACHINE_HOURS_STORAGE_MODE không hợp lệ: ${mode}`);
}

// =====================================================
// ADJUSTMENTS
// =====================================================
function normalizeAdjustmentRow(row = {}) {
  return {
    id: safeStr(row.id) || uuidv4(),
    employeeId: safeStr(row.employeeId),
    date: safeStr(row.date),
    line: safeStr(row.line),
    oldStart: safeStr(row.oldStart),
    oldEnd: safeStr(row.oldEnd),
    newStart: safeStr(row.newStart),
    newEnd: safeStr(row.newEnd),
    updatedAt: safeStr(row.updatedAt) || nowText(),
    supervisorId: safeStr(row.supervisorId),
    rawData: row || {},
  };
}

function readLegacyAdjustments() {
  try {
    ensureWorkbook(ADJUST_XLSX, {
      [ADJUST_SHEET]: [],
    });

    return readSheet(ADJUST_XLSX, ADJUST_SHEET) || [];
  } catch {
    return [];
  }
}

function writeLegacyAdjustments(rows) {
  ensureWorkbook(ADJUST_XLSX, {
    [ADJUST_SHEET]: [],
  });

  writeSheet(ADJUST_XLSX, ADJUST_SHEET, Array.isArray(rows) ? rows : []);

  return Array.isArray(rows) ? rows : [];
}

async function readPgAdjustments() {
  const rs = await query(`
    SELECT
      id,
      employee_id AS "employeeId",
      date,
      line,
      old_start AS "oldStart",
      old_end AS "oldEnd",
      new_start AS "newStart",
      new_end AS "newEnd",
      updated_at_text AS "updatedAt",
      supervisor_id AS "supervisorId",
      raw_data AS "rawData"
    FROM shift_adjustments
    ORDER BY updated_at_text DESC
  `);

  return rs.rows.map(r => ({
    ...(r.rawData || {}),
    id: r.id,
    employeeId: r.employeeId,
    date: r.date,
    line: r.line,
    oldStart: r.oldStart,
    oldEnd: r.oldEnd,
    newStart: r.newStart,
    newEnd: r.newEnd,
    updatedAt: r.updatedAt,
    supervisorId: r.supervisorId,
  }));
}

async function replacePgAdjustments(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeAdjustmentRow);

  await tx(async (client) => {
    await client.query("DELETE FROM shift_adjustments");

    for (const r of list) {
      await client.query(
        `
        INSERT INTO shift_adjustments (
          id,
          employee_id,
          date,
          line,
          old_start,
          old_end,
          new_start,
          new_end,
          updated_at_text,
          supervisor_id,
          raw_data
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          employee_id = EXCLUDED.employee_id,
          date = EXCLUDED.date,
          line = EXCLUDED.line,
          old_start = EXCLUDED.old_start,
          old_end = EXCLUDED.old_end,
          new_start = EXCLUDED.new_start,
          new_end = EXCLUDED.new_end,
          updated_at_text = EXCLUDED.updated_at_text,
          supervisor_id = EXCLUDED.supervisor_id,
          raw_data = EXCLUDED.raw_data
        `,
        [
          r.id,
          r.employeeId,
          r.date,
          r.line,
          r.oldStart,
          r.oldEnd,
          r.newStart,
          r.newEnd,
          r.updatedAt,
          r.supervisorId,
          JSON.stringify(r.rawData || {}),
        ]
      );
    }
  });

  return list.length;
}

async function readShiftAdjustments() {
  const mode = modeOf("ADJUSTMENT_STORAGE_MODE");

  if (mode === "postgres") {
    return readPgAdjustments();
  }

  return readLegacyAdjustments();
}

async function writeShiftAdjustments(rows) {
  const mode = modeOf("ADJUSTMENT_STORAGE_MODE");

  if (mode === "excel") {
    return writeLegacyAdjustments(rows);
  }

  if (mode === "dual") {
    const legacy = writeLegacyAdjustments(rows);
    await replacePgAdjustments(rows);
    return legacy;
  }

  if (mode === "postgres") {
    await replacePgAdjustments(rows);

    if (shouldMirror("ADJUSTMENT_MIRROR_XLSX")) {
      writeLegacyAdjustments(rows);
    }

    return rows;
  }

  throw new Error(`ADJUSTMENT_STORAGE_MODE không hợp lệ: ${mode}`);
}

// =====================================================
// MIGRATE
// =====================================================
async function migrateLegacyToPg() {
  const deviceRows = readLegacyDeviceRows();
  await replacePgDeviceRows(deviceRows);

  const mhRows = readLegacyMachineHourRecords();
  await replacePgMachineHourRecords(mhRows);

  const adjRows = readLegacyAdjustments();
  await replacePgAdjustments(adjRows);

  return {
    ok: true,
    devices: deviceRows.length,
    machineHours: mhRows.length,
    adjustments: adjRows.length,
  };
}

module.exports = {
  readDeviceRows,
  writeDeviceRows,
  updateDeviceById,

  readMachineHourRecords,
  writeMachineHourRecords,

  readShiftAdjustments,
  writeShiftAdjustments,

  migrateLegacyToPg,
};