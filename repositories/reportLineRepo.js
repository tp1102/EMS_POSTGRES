// repositories/reportLineRepo.js
const path = require("path");
const fs = require("fs");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { ensureWorkbook, readSheet, writeSheet } = require("../utils/excel");
const { query, tx } = require("../config/db");

const REPORT_DIR = path.join(__dirname, "..", "data", "REPORT");
const LINE_SHEET = "ngay";

function getLineReportStorageMode() {
  return String(process.env.LINE_REPORT_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.LINE_REPORT_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function normalizeIsoDateLoose(v) {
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

  const m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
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

function safeJsonText(v, fallbackText = "[]") {
  if (v === undefined || v === null || v === "") return fallbackText;

  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return fallbackText;

    try {
      JSON.parse(s);
      return s;
    } catch {
      return s;
    }
  }

  try {
    return JSON.stringify(v);
  } catch {
    return fallbackText;
  }
}

function lineFile(line) {
  const l = safeStr(line);
  return path.join(REPORT_DIR, `report-l${l}.xlsx`);
}

function ensureLineBook(line) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });

  const file = lineFile(line);

  ensureWorkbook(file, {
    ngay: [],
    tuan: [],
    thang: [],
    quy: [],
  });

  return file;
}

function lineReportId(line, date) {
  return `line_daily::${safeStr(line)}::${normalizeIsoDateLoose(date)}`;
}

function normalizeLineReportRow(row, fallbackLine = "") {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const line = safeStr(row?.line || fallbackLine);
  const date = normalizeIsoDateLoose(row?.date);

  const out = {
    id: safeStr(row?.id) || lineReportId(line, date || row?.date),

    line,
    date,

    supervisorId: safeStr(row?.supervisorId || row?.supervisor_id),
    supervisorName: safeStr(row?.supervisorName || row?.supervisor_name),

    le: safeStr(row?.le || row?.LE),
    epl: safeStr(row?.epl || row?.EPL),

    explain: safeJsonText(row?.explain, "[]"),
    dailyJobsJson: safeJsonText(row?.dailyJobsJson || row?.daily_jobs_json, "[]"),
    keyJobsJson: safeJsonText(row?.keyJobsJson || row?.key_jobs_json, "[]"),

    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at),

    rawData: row || {},
  };

  out.id = safeStr(row?.id) || lineReportId(out.line, out.date);

  return out;
}

function normalizeForOutput(row, fallbackLine = "") {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeLineReportRow(
    {
      ...raw,
      ...row,
    },
    fallbackLine
  );

  return {
    ...raw,

    id: n.id,
    date: n.date,
    line: n.line,

    supervisorId: n.supervisorId,
    supervisorName: n.supervisorName,

    le: n.le,
    epl: n.epl,

    explain: n.explain,
    dailyJobsJson: n.dailyJobsJson,
    keyJobsJson: n.keyJobsJson,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function sameReportDate(a, b) {
  const aa = normalizeIsoDateLoose(a);
  const bb = normalizeIsoDateLoose(b);
  return !!aa && !!bb && aa === bb;
}

function pickLatestSameDate(rows, date) {
  const dateKey = normalizeIsoDateLoose(date);
  const same = (Array.isArray(rows) ? rows : []).filter(r => sameReportDate(r?.date, dateKey));
  if (!same.length) return null;

  const pickTs = (r) => {
    const s = safeStr(r?.updatedAt || r?.createdAt);
    const t = dayjs(s, ["YYYY-MM-DD HH:mm:ss", "YYYY-MM-DD"], true);
    return t.isValid() ? t.valueOf() : 0;
  };

  same.sort((a, b) => pickTs(b) - pickTs(a));

  return same[0] || null;
}

// =========================
// Legacy Excel
// =========================
function readLegacyLineReportRows(line) {
  try {
    const file = ensureLineBook(line);

    return (readSheet(file, LINE_SHEET) || [])
      .map(r => normalizeForOutput(r, line))
      .filter(r => r.line && r.date);
  } catch (err) {
    console.error("[reportLineRepo] readLegacyLineReportRows error:", err);
    return [];
  }
}

function writeLegacyLineReportRows(line, rows) {
  const file = ensureLineBook(line);

  const out = (Array.isArray(rows) ? rows : [])
    .map(r => normalizeForOutput(r, line))
    .filter(r => r.line && r.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  writeSheet(file, LINE_SHEET, out);
}

function listLegacyReportLines() {
  try {
    if (!fs.existsSync(REPORT_DIR)) return [];

    return fs.readdirSync(REPORT_DIR)
      .map(f => {
        const m = String(f).match(/^report-l(.+)\.xlsx$/i);
        return m ? m[1] : "";
      })
      .filter(Boolean)
      .sort();
  } catch {
    return [];
  }
}

// =========================
// PostgreSQL
// =========================
async function readPgLineReportRows(line) {
  const l = safeStr(line);

  const rs = await query(
    `
    SELECT
      id,
      line,
      date,
      supervisor_id AS "supervisorId",
      supervisor_name AS "supervisorName",
      le,
      epl,
      explain,
      daily_jobs_json AS "dailyJobsJson",
      key_jobs_json AS "keyJobsJson",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM line_daily_reports
    WHERE line = $1
    ORDER BY date ASC
    `,
    [l]
  );

  return rs.rows.map(r => normalizeForOutput(r, l));
}

async function readPgAllLineReportRows() {
  const rs = await query(`
    SELECT
      id,
      line,
      date,
      supervisor_id AS "supervisorId",
      supervisor_name AS "supervisorName",
      le,
      epl,
      explain,
      daily_jobs_json AS "dailyJobsJson",
      key_jobs_json AS "keyJobsJson",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM line_daily_reports
    ORDER BY line ASC, date ASC
  `);

  return rs.rows.map(r => normalizeForOutput(r, r.line));
}

async function upsertPgLineReportRow(row, client) {
  const r = normalizeLineReportRow(row);

  if (!r.line) throw new Error("upsertPgLineReportRow: thiếu line");
  if (!r.date) throw new Error(`upsertPgLineReportRow: thiếu date cho line=${r.line}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO line_daily_reports (
      id,
      line,
      date,
      supervisor_id,
      supervisor_name,
      le,
      epl,
      explain,
      daily_jobs_json,
      key_jobs_json,
      created_at_text,
      updated_at_text,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb
    )
    ON CONFLICT (line, date) DO UPDATE SET
      id = EXCLUDED.id,
      supervisor_id = EXCLUDED.supervisor_id,
      supervisor_name = EXCLUDED.supervisor_name,
      le = EXCLUDED.le,
      epl = EXCLUDED.epl,
      explain = EXCLUDED.explain,
      daily_jobs_json = EXCLUDED.daily_jobs_json,
      key_jobs_json = EXCLUDED.key_jobs_json,
      created_at_text = COALESCE(NULLIF(line_daily_reports.created_at_text, ''), EXCLUDED.created_at_text),
      updated_at_text = EXCLUDED.updated_at_text,
      raw_data = EXCLUDED.raw_data
    `,
    [
      r.id,
      r.line,
      r.date,
      r.supervisorId,
      r.supervisorName,
      r.le,
      r.epl,
      r.explain,
      r.dailyJobsJson,
      r.keyJobsJson,
      r.createdAt,
      r.updatedAt,
      JSON.stringify(r.rawData || {}),
    ]
  );
}

async function replacePgLineReportRows(line, rows) {
  const l = safeStr(line);

  const list = (Array.isArray(rows) ? rows : [])
    .map(r => normalizeForOutput(r, l))
    .filter(r => r.line && r.date);

  await tx(async (client) => {
    await client.query("DELETE FROM line_daily_reports WHERE line = $1", [l]);

    for (const row of list) {
      await upsertPgLineReportRow(row, client);
    }
  });

  return {
    ok: true,
    line: l,
    count: list.length,
  };
}

// =========================
// Public API
// =========================
async function readLineReportRows(line) {
  const mode = getLineReportStorageMode();

  if (mode === "postgres") {
    return readPgLineReportRows(line);
  }

  return readLegacyLineReportRows(line);
}

async function writeLineReportRows(line, rows) {
  const mode = getLineReportStorageMode();

  if (mode === "excel") {
    writeLegacyLineReportRows(line, rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyLineReportRows(line, rows);
    await replacePgLineReportRows(line, rows);
    return true;
  }

  if (mode === "postgres") {
    await replacePgLineReportRows(line, rows);

    if (shouldMirrorXlsx()) {
      writeLegacyLineReportRows(line, rows);
    }

    return true;
  }

  throw new Error(`LINE_REPORT_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function readLineReportRow(line, date) {
  const rows = await readLineReportRows(line);
  return pickLatestSameDate(rows, date);
}

async function upsertLineReportRow({
  line,
  date,
  supervisorId,
  supervisorName,
  le,
  epl,
  explain,
  dailyJobsJson,
  keyJobsJson,
  explainRows,
  dailyJobs,
  keyJobs,
}) {
  const l = safeStr(line);
  const dateKey = normalizeIsoDateLoose(date);
  const rows = await readLineReportRows(l);

  const base = pickLatestSameDate(rows, dateKey) || {};
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const out = normalizeForOutput({
    id: safeStr(base.id) || lineReportId(l, dateKey),
    date: dateKey,
    line: l,

    supervisorId: safeStr(supervisorId || base.supervisorId),
    supervisorName: safeStr(supervisorName || base.supervisorName),

    le: le == null ? safeStr(base.le) : safeStr(le),
    epl: epl == null ? safeStr(base.epl) : safeStr(epl),

    explain:
      explain !== undefined
        ? safeJsonText(explain, "[]")
        : explainRows !== undefined
          ? safeJsonText(explainRows, "[]")
          : safeJsonText(base.explain, "[]"),

    dailyJobsJson:
      dailyJobsJson !== undefined
        ? safeJsonText(dailyJobsJson, "[]")
        : dailyJobs !== undefined
          ? safeJsonText(Array.isArray(dailyJobs) ? dailyJobs : [], "[]")
          : safeJsonText(base.dailyJobsJson, "[]"),

    keyJobsJson:
      keyJobsJson !== undefined
        ? safeJsonText(keyJobsJson, "[]")
        : keyJobs !== undefined
          ? safeJsonText(Array.isArray(keyJobs) ? keyJobs : [], "[]")
          : safeJsonText(base.keyJobsJson, "[]"),

    createdAt: safeStr(base.createdAt) || now,
    updatedAt: now,
  }, l);

  const kept = rows.filter(r => !sameReportDate(r?.date, dateKey));
  kept.push(out);
  kept.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  await writeLineReportRows(l, kept);

  return out;
}

async function findPrevLineReportRow(line, dateISO, maxLookbackDays = 3) {
  const d0 = dayjs(safeStr(dateISO), ["YYYY-MM-DD"], true);
  if (!d0.isValid()) return null;

  for (let i = 1; i <= maxLookbackDays; i++) {
    const d = d0.subtract(i, "day").format("YYYY-MM-DD");
    const r = await readLineReportRow(line, d);
    if (r) return r;
  }

  return null;
}

async function migrateLegacyToPg() {
  const lines = listLegacyReportLines();

  let total = 0;
  const details = [];

  for (const line of lines) {
    const rows = readLegacyLineReportRows(line);
    const result = await replacePgLineReportRows(line, rows);

    total += result.count;
    details.push({
      line,
      count: result.count,
    });
  }

  return {
    ok: true,
    lines: lines.length,
    total,
    details,
  };
}

module.exports = {
  REPORT_DIR,
  LINE_SHEET,

  ensureLineBook,

  readLineReportRows,
  writeLineReportRows,
  readLineReportRow,
  upsertLineReportRow,
  findPrevLineReportRow,

  readLegacyLineReportRows,
  writeLegacyLineReportRows,
  listLegacyReportLines,

  readPgLineReportRows,
  readPgAllLineReportRows,

  migrateLegacyToPg,

  normalizeIsoDateLoose,
  normalizeLineReportRow,
  normalizeForOutput,
};