// repositories/rcfaTrackingRepo.js
const path = require("path");
const fs = require("fs");
const dayjs = require("dayjs");
const ExcelJS = require("exceljs");

const { readSheet, writeSheet } = require("../utils/excel");
const { query, tx } = require("../config/db");

const RCFA_DIR = path.join(__dirname, "..", "data", "REPORT", "RCFA");
const RCFA_DRAFT_DIR = path.join(RCFA_DIR, "drafts");
const RCFA_TRACKING_XLSX = path.join(RCFA_DIR, "RCFA_Tracking.xlsx");
const RCFA_TRACKING_SHEET = "RCFA_Tracking";

function getRcfaStorageMode() {
  return String(process.env.RCFA_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.RCFA_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function normalizeDateText(v) {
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

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  const m = s.match(/^(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{4})/);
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

function trackingRowId(r) {
  const explainRowId = safeStr(r?.explainRowId);
  if (explainRowId) {
    return [
      "erid",
      safeStr(r?.date),
      safeStr(r?.line),
      explainRowId,
    ].join("|");
  }

  return [
    safeStr(r?.date),
    safeStr(r?.line),
    safeStr(r?.machine),
    safeStr(r?.reason),
    safeStr(r?.createdAt),
  ].join("|");
}

async function ensureRcfaTrackingFile() {
  fs.mkdirSync(RCFA_DIR, { recursive: true });
  fs.mkdirSync(RCFA_DRAFT_DIR, { recursive: true });

  if (fs.existsSync(RCFA_TRACKING_XLSX)) return;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(RCFA_TRACKING_SHEET);

  ws.columns = [
    { header: "date", key: "date", width: 12 },
    { header: "line", key: "line", width: 10 },
    { header: "machine", key: "machine", width: 18 },
    { header: "reason", key: "reason", width: 30 },
    { header: "stopMinutes", key: "stopMinutes", width: 12 },
    { header: "frequency", key: "frequency", width: 10 },
    { header: "solution", key: "solution", width: 30 },
    { header: "rcfaName", key: "rcfaName", width: 28 },
    { header: "status", key: "status", width: 12 },
    { header: "createdAt", key: "createdAt", width: 22 },
    { header: "updatedAt", key: "updatedAt", width: 22 },
    { header: "approvedBy", key: "approvedBy", width: 18 },
    { header: "result", key: "result", width: 12 },
    { header: "finishTime", key: "finishTime", width: 18 },
    { header: "Confirmdate", key: "Confirmdate", width: 14 },
    { header: "notApprovedReason", key: "notApprovedReason", width: 40 },
    { header: "explainRowId", key: "explainRowId", width: 40 },
  ];

  ws.views = [{ state: "frozen", ySplit: 1 }];
  await wb.xlsx.writeFile(RCFA_TRACKING_XLSX);
}

function normalizeStatus(v) {
  const s = safeStr(v);
  if (!s) return "Pending";

  if (/^pending$/i.test(s)) return "Pending";
  if (/^tracking$/i.test(s)) return "Tracking";
  if (/^notapproved$/i.test(s)) return "NotApproved";
  if (/^secondtime$/i.test(s) || /^second time$/i.test(s) || /^second_time$/i.test(s)) return "Second time";
  if (/^no\s*file$/i.test(s) || /^no_file$/i.test(s) || /^nofile$/i.test(s)) return "No file";
  if (/^empty\s*file$/i.test(s) || /^empty_file$/i.test(s) || /^emptyfile$/i.test(s)) return "Empty file";

  return s;
}

function normalizeRcfaRow(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const out = {
    date: normalizeDateText(row?.date),
    line: safeStr(row?.line),
    machine: safeStr(row?.machine),
    reason: String(row?.reason ?? ""),

    stopMinutes: safeStr(row?.stopMinutes),
    frequency: safeStr(row?.frequency),
    solution: String(row?.solution ?? ""),

    rcfaName: safeStr(row?.rcfaName),
    status: normalizeStatus(row?.status),

    createdAt: normalizeDateTimeText(row?.createdAt) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt),

    approvedBy: safeStr(row?.approvedBy),
    result: safeStr(row?.result),
    finishTime: normalizeDateTimeText(row?.finishTime),
    Confirmdate: normalizeDateText(row?.Confirmdate || row?.confirmDate),

    notApprovedReason: String(row?.notApprovedReason ?? ""),
    explainRowId: safeStr(row?.explainRowId),

    rawData: row || {},
  };

  return {
    id: safeStr(row?.id) || trackingRowId(out),
    ...out,
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeRcfaRow({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,

    date: n.date,
    line: n.line,
    machine: n.machine,
    reason: n.reason,

    stopMinutes: n.stopMinutes,
    frequency: n.frequency,
    solution: n.solution,

    rcfaName: n.rcfaName,
    status: n.status,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,

    approvedBy: n.approvedBy,
    result: n.result,
    finishTime: n.finishTime,
    Confirmdate: n.Confirmdate,

    notApprovedReason: n.notApprovedReason,
    explainRowId: n.explainRowId,
  };
}

// =========================
// Legacy Excel
// =========================
async function readLegacyRcfaTrackingRows() {
  try {
    await ensureRcfaTrackingFile();

    return (readSheet(RCFA_TRACKING_XLSX, RCFA_TRACKING_SHEET) || [])
      .map(normalizeRcfaRow)
      .filter((r) => r.id)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[rcfaTrackingRepo] readLegacyRcfaTrackingRows error:", err);
    return [];
  }
}

async function writeLegacyRcfaTrackingRows(rows) {
  await ensureRcfaTrackingFile();

  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeRcfaRow)
    .filter((r) => r.id)
    .map(normalizeForOutput);

  writeSheet(RCFA_TRACKING_XLSX, RCFA_TRACKING_SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgRcfaTrackingRows() {
  const rs = await query(`
    SELECT
      id,
      date,
      line,
      machine,
      reason,
      stop_minutes AS "stopMinutes",
      frequency,
      solution,
      rcfa_name AS "rcfaName",
      status,
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      approved_by AS "approvedBy",
      result,
      finish_time AS "finishTime",
      confirm_date AS "Confirmdate",
      not_approved_reason AS "notApprovedReason",
      explain_row_id AS "explainRowId",
      raw_data AS "rawData"
    FROM rcfa_tracking
    ORDER BY date DESC, created_at_text DESC
  `);

  return rs.rows.map(normalizeForOutput);
}

async function upsertPgRcfaTrackingRow(row, client) {
  const r = normalizeRcfaRow(row);

  if (!r.id) throw new Error("upsertPgRcfaTrackingRow: thiếu id");

  const db = client || { query };

  await db.query(
    `
    INSERT INTO rcfa_tracking (
      id,
      date,
      line,
      machine,
      reason,
      stop_minutes,
      frequency,
      solution,
      rcfa_name,
      status,
      created_at_text,
      updated_at_text,
      approved_by,
      result,
      finish_time,
      confirm_date,
      not_approved_reason,
      explain_row_id,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
      $11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      date = EXCLUDED.date,
      line = EXCLUDED.line,
      machine = EXCLUDED.machine,
      reason = EXCLUDED.reason,
      stop_minutes = EXCLUDED.stop_minutes,
      frequency = EXCLUDED.frequency,
      solution = EXCLUDED.solution,
      rcfa_name = EXCLUDED.rcfa_name,
      status = EXCLUDED.status,
      created_at_text = EXCLUDED.created_at_text,
      updated_at_text = EXCLUDED.updated_at_text,
      approved_by = EXCLUDED.approved_by,
      result = EXCLUDED.result,
      finish_time = EXCLUDED.finish_time,
      confirm_date = EXCLUDED.confirm_date,
      not_approved_reason = EXCLUDED.not_approved_reason,
      explain_row_id = EXCLUDED.explain_row_id,
      raw_data = EXCLUDED.raw_data
    `,
    [
      r.id,
      r.date,
      r.line,
      r.machine,
      r.reason,
      r.stopMinutes,
      r.frequency,
      r.solution,
      r.rcfaName,
      r.status,
      r.createdAt,
      r.updatedAt,
      r.approvedBy,
      r.result,
      r.finishTime,
      r.Confirmdate,
      r.notApprovedReason,
      r.explainRowId,
      JSON.stringify(r.rawData || {}),
    ]
  );
}

async function replaceAllPgRcfaTrackingRows(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeRcfaRow)
    .filter((r) => r.id)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM rcfa_tracking");

    for (const row of list) {
      await upsertPgRcfaTrackingRow(row, client);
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
async function readRcfaTrackingRows() {
  const mode = getRcfaStorageMode();

  if (mode === "postgres") {
    return readPgRcfaTrackingRows();
  }

  return readLegacyRcfaTrackingRows();
}

async function writeRcfaTrackingRows(rows) {
  const mode = getRcfaStorageMode();

  if (mode === "excel") {
    await writeLegacyRcfaTrackingRows(rows);
    return true;
  }

  if (mode === "dual") {
    await writeLegacyRcfaTrackingRows(rows);
    await replaceAllPgRcfaTrackingRows(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgRcfaTrackingRows(rows);

    if (shouldMirrorXlsx()) {
      await writeLegacyRcfaTrackingRows(rows);
    }

    return true;
  }

  throw new Error(`RCFA_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = await readLegacyRcfaTrackingRows();
  return replaceAllPgRcfaTrackingRows(rows);
}

module.exports = {
  RCFA_DIR,
  RCFA_DRAFT_DIR,
  RCFA_TRACKING_XLSX,
  RCFA_TRACKING_SHEET,

  ensureRcfaTrackingFile,

  readRcfaTrackingRows,
  writeRcfaTrackingRows,

  readLegacyRcfaTrackingRows,
  readPgRcfaTrackingRows,

  migrateLegacyToPg,

  trackingRowId,
  normalizeRcfaRow,
  normalizeForOutput,
  normalizeDateText,
  normalizeDateTimeText,
};