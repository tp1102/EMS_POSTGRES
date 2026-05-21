// repositories/followJobRepo.js
const path = require("path");
const fs = require("fs");
const dayjs = require("dayjs");
const ExcelJS = require("exceljs");
const { v4: uuidv4 } = require("uuid");

const { query, tx } = require("../config/db");

const REPORT_DIR = path.join(__dirname, "..", "data", "REPORT");
const FOLLOW_JOB_XLSX = path.join(REPORT_DIR, "Follow_Job.xlsx");

const FOLLOW_JOB_SHEETS = {
  weekly: "Morning Report",
  daily: "Daily Job",
  key: "Key Job",
};

const FOLLOW_DAILY_COLUMNS = [
  { key: "area", header: "Khu Vực" },
  { key: "lines", header: "Lines" },
  { key: "date", header: "Date/Ngày" },
  { key: "machine", header: "Máy/Machine" },
  { key: "code", header: "Code" },
  { key: "description", header: "Description/Chi tiết vấn đề" },
  { key: "status", header: "Status" },
  { key: "action", header: "Action" },
  { key: "assignee", header: "Người thực hiện" },
  { key: "endResult", header: "End Result" },
  { key: "deadline", header: "Deadline" },
  { key: "note", header: "Note/Chú ý" },
];

const FOLLOW_WEEKLY_COLUMNS = [
  { key: "area", header: "Khu vực" },
  { key: "lines", header: "Line" },
  { key: "machine", header: "Máy" },
  { key: "fromDate", header: "Từ ngày" },
  { key: "toDate", header: "Tới ngày" },
  { key: "planType", header: "Loại kế hoạch" },
  { key: "description", header: "Mô tả" },
  { key: "assignee", header: "Người thực hiện" },
  { key: "jobType", header: "Loại công việc" },
  { key: "progressUpdate", header: "Cập nhật tiến độ" },
  { key: "endResult", header: "End Result" },
  { key: "note", header: "Note" },
  { key: "id", header: "__id" },
  { key: "createdAt", header: "__createdAt" },
  { key: "updatedAt", header: "__updatedAt" },
];

const FOLLOW_KEY_COLUMNS = [
  { key: "area", header: "Khu Vực" },
  { key: "lines", header: "Lines" },
  { key: "date", header: "Date/Ngày" },
  { key: "machine", header: "Máy/Machine" },
  { key: "code", header: "Code" },
  { key: "description", header: "Description/Chi tiết vấn đề" },
  { key: "status", header: "Status" },
  { key: "action", header: "Action" },
  { key: "assignee", header: "Người thực hiện" },
  { key: "endResult", header: "End Result" },
  { key: "deadline", header: "Deadline" },
  { key: "note", header: "Note/Chú ý" },
];

function getFollowJobStorageMode() {
  return String(process.env.FOLLOW_JOB_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.FOLLOW_JOB_MIRROR_XLSX ?? "1").trim() !== "0";
}

function columnsForTab(tab) {
  if (tab === "weekly") return FOLLOW_WEEKLY_COLUMNS;
  if (tab === "daily") return FOLLOW_DAILY_COLUMNS;
  if (tab === "key") return FOLLOW_KEY_COLUMNS;
  return [];
}

function sheetForTab(tab) {
  return FOLLOW_JOB_SHEETS[tab] || "";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function cellText(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (v.text !== undefined) return String(v.text ?? "").trim();
    if (v.result !== undefined) return String(v.result ?? "").trim();
    if (v.richText && Array.isArray(v.richText)) {
      return v.richText.map(x => x.text || "").join("").trim();
    }
    if (v.hyperlink && v.text) return String(v.text).trim();
  }
  return String(v).trim();
}

function toISODate(v) {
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

function formatLineOption(line) {
  const s0 = String(line || "").trim();
  if (!s0) return "";

  if (/^l\d+/i.test(s0)) return s0.toUpperCase();

  const m = s0.match(/line\s*([0-9,\s]+)/i);
  if (m && m[1]) {
    const nums = m[1]
      .split(",")
      .map(x => x.trim())
      .filter(Boolean)
      .map(x => x.replace(/\s+/g, ""))
      .filter(x => /^\d+$/.test(x));

    if (nums.length) return `L${nums.join(",")}`;
  }

  if (/^\d+$/.test(s0)) return `L${s0}`;

  return s0;
}

function followJobDedupeNorm(v) {
  return String(v ?? "").trim().toLowerCase();
}

function makeStableRowId(tab, row, idx = 0) {
  const rawId = safeStr(row?.id);
  if (rawId) return rawId;

  if (tab === "weekly") {
    const key = [
      "weekly",
      followJobDedupeNorm(row?.area),
      followJobDedupeNorm(row?.lines),
      followJobDedupeNorm(row?.machine),
      safeStr(row?.fromDate),
      safeStr(row?.toDate),
      followJobDedupeNorm(row?.planType),
      followJobDedupeNorm(row?.description),
      followJobDedupeNorm(row?.assignee),
      followJobDedupeNorm(row?.jobType),
      followJobDedupeNorm(row?.note),
    ].join("|");

    if (key.replace(/\|/g, "").trim()) {
      return `weekly_${Buffer.from(key).toString("base64url").slice(0, 64)}`;
    }
  }

  const key = [
    String(tab || "").trim(),
    safeStr(row?.date),
    followJobDedupeNorm(row?.area),
    followJobDedupeNorm(row?.lines),
    followJobDedupeNorm(row?.machine),
    followJobDedupeNorm(row?.code),
    followJobDedupeNorm(row?.description),
    followJobDedupeNorm(row?.assignee),
    safeStr(row?.deadline),
    followJobDedupeNorm(row?.note),
  ].join("|");

  if (key.replace(/\|/g, "").trim()) {
    return `${tab}_${Buffer.from(key).toString("base64url").slice(0, 64)}`;
  }

  return `${tab}_${idx}_${uuidv4()}`;
}

function normalizeFollowRow(tab, row, idx = 0) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const out = {
    id: makeStableRowId(tab, row, idx),
    tab,

    area: safeStr(row?.area),
    lines: formatLineOption(row?.lines),

    date: toISODate(row?.date),
    fromDate: toISODate(row?.fromDate),
    toDate: toISODate(row?.toDate),

    machine: safeStr(row?.machine),
    code: safeStr(row?.code),
    description: String(row?.description ?? ""),

    status: safeStr(row?.status),
    action: String(row?.action ?? ""),
    assignee: String(row?.assignee ?? ""),
    endResult: String(row?.endResult ?? ""),

    deadline: toISODate(row?.deadline),
    note: String(row?.note ?? ""),

    planType: safeStr(row?.planType),
    jobType: safeStr(row?.jobType),
    progressUpdate: String(row?.progressUpdate ?? ""),

    createdAt: normalizeDateTimeText(row?.createdAt) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt) || "",

    rawData: row || {},
  };

  if (tab === "weekly") {
    out.date = "";
  } else {
    out.fromDate = "";
    out.toDate = "";
    out.planType = "";
    out.jobType = "";
    out.progressUpdate = "";
    out.createdAt = "";
    out.updatedAt = "";
  }

  return out;
}

function normalizeForOutput(tab, row, idx = 0) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeFollowRow(tab, { ...raw, ...row }, idx);

  const out = {
    ...raw,

    area: n.area,
    lines: n.lines,
    machine: n.machine,
    description: n.description,
    assignee: n.assignee,
    endResult: n.endResult,
    note: n.note,
  };

  if (tab === "weekly") {
    out.fromDate = n.fromDate;
    out.toDate = n.toDate;
    out.planType = n.planType;
    out.jobType = n.jobType;
    out.progressUpdate = n.progressUpdate;
    out.id = n.id;
    out.createdAt = n.createdAt;
    out.updatedAt = n.updatedAt;
  } else {
    out.date = n.date;
    out.code = n.code;
    out.status = n.status;
    out.action = n.action;
    out.deadline = n.deadline;
  }

  return out;
}

async function ensureFollowJobWorkbookFile() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });

  if (fs.existsSync(FOLLOW_JOB_XLSX)) return FOLLOW_JOB_XLSX;

  const wb = new ExcelJS.Workbook();

  const wsWeekly = wb.addWorksheet(FOLLOW_JOB_SHEETS.weekly);
  const wsDaily = wb.addWorksheet(FOLLOW_JOB_SHEETS.daily);
  const wsKey = wb.addWorksheet(FOLLOW_JOB_SHEETS.key);

  wsWeekly.getRow(2).values = FOLLOW_WEEKLY_COLUMNS.map(c => c.header);
  wsDaily.getRow(2).values = FOLLOW_DAILY_COLUMNS.map(c => c.header);
  wsKey.getRow(2).values = FOLLOW_KEY_COLUMNS.map(c => c.header);

  wsWeekly.columns = FOLLOW_WEEKLY_COLUMNS.map(c => ({ header: c.header, key: c.key, width: 18 }));
  wsDaily.columns = FOLLOW_DAILY_COLUMNS.map(c => ({ header: c.header, key: c.key, width: 18 }));
  wsKey.columns = FOLLOW_KEY_COLUMNS.map(c => ({ header: c.header, key: c.key, width: 18 }));

  await wb.xlsx.writeFile(FOLLOW_JOB_XLSX);

  return FOLLOW_JOB_XLSX;
}

async function loadWorkbook() {
  await ensureFollowJobWorkbookFile();

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(FOLLOW_JOB_XLSX);

  const oldWeekly = wb.getWorksheet("Weekly Job");
  const curWeekly = wb.getWorksheet(FOLLOW_JOB_SHEETS.weekly);
  if (oldWeekly && !curWeekly) {
    oldWeekly.name = FOLLOW_JOB_SHEETS.weekly;
  }

  for (const tab of ["weekly", "daily", "key"]) {
    const sheetName = sheetForTab(tab);
    if (!wb.getWorksheet(sheetName)) wb.addWorksheet(sheetName);
  }

  for (const tab of ["weekly", "daily", "key"]) {
    const ws = wb.getWorksheet(sheetForTab(tab));
    const cols = columnsForTab(tab);

    if (!cellText(ws.getRow(2).getCell(1).value)) {
      ws.getRow(2).values = cols.map(c => c.header);
    }
  }

  return wb;
}

function extractRowsFromWorksheet(tab, ws) {
  const cols = columnsForTab(tab);
  const rows = [];
  const last = ws.rowCount || 0;

  for (let r = 3; r <= last; r++) {
    const row = ws.getRow(r);
    if (!row || row.cellCount === 0) continue;

    const obj = {};
    let hasAny = false;

    cols.forEach((c, idx) => {
      const v = row.getCell(idx + 1).value;
      const k = String(c.key || "").toLowerCase();
      const h = String(c.header || "").toLowerCase();

      const isDateCol =
        k === "date" ||
        k === "deadline" ||
        k === "fromdate" ||
        k === "todate" ||
        h.includes("date") ||
        h.includes("ngày") ||
        h.includes("ngay") ||
        h.includes("deadline") ||
        h.includes("due");

      if (isDateCol) {
        const iso = toISODate(v);
        obj[c.key] = iso;
        if (iso) hasAny = true;
      } else if (c.key === "lines") {
        const t = formatLineOption(cellText(v));
        obj[c.key] = t;
        if (t) hasAny = true;
      } else {
        const t = cellText(v);
        obj[c.key] = t;
        if (t) hasAny = true;
      }
    });

    if (!hasAny) continue;
    rows.push(normalizeForOutput(tab, obj, rows.length));
  }

  return rows;
}

async function readLegacyFollowRows(tab) {
  const wb = await loadWorkbook();
  const ws = wb.getWorksheet(sheetForTab(tab));
  if (!ws) return [];

  return extractRowsFromWorksheet(tab, ws);
}

async function readLegacyAllFollowRows() {
  return {
    weekly: await readLegacyFollowRows("weekly"),
    daily: await readLegacyFollowRows("daily"),
    key: await readLegacyFollowRows("key"),
  };
}

async function writeLegacyFollowRows(tab, rows) {
  const wb = await loadWorkbook();
  const sheetName = sheetForTab(tab);
  const ws = wb.getWorksheet(sheetName) || wb.addWorksheet(sheetName);
  const cols = columnsForTab(tab);

  ws.getRow(2).values = cols.map(c => c.header);

  const deleteCount = Math.max(0, (ws.rowCount || 0) - 2);
  const normalized = (Array.isArray(rows) ? rows : [])
    .map((r, idx) => normalizeForOutput(tab, r, idx));

  const valuesRows = normalized.map(r => cols.map(c => r?.[c.key] ?? ""));

  if (valuesRows.length > 0) {
    ws.spliceRows(3, deleteCount, ...valuesRows);
  } else {
    ws.spliceRows(3, deleteCount);
  }

  await wb.xlsx.writeFile(FOLLOW_JOB_XLSX);
}

async function readPgFollowRows(tab) {
  const rs = await query(
    `
    SELECT
      id,
      tab,
      area,
      lines,
      date,
      from_date AS "fromDate",
      to_date AS "toDate",
      machine,
      code,
      description,
      status,
      action,
      assignee,
      end_result AS "endResult",
      deadline,
      note,
      plan_type AS "planType",
      job_type AS "jobType",
      progress_update AS "progressUpdate",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM follow_jobs
    WHERE tab = $1
    ORDER BY
      COALESCE(NULLIF(from_date, ''), NULLIF(date, ''), '') DESC,
      updated_at_text DESC,
      created_at_text DESC
    `,
    [tab]
  );

  return rs.rows.map((r, idx) => normalizeForOutput(tab, r, idx));
}

async function readPgAllFollowRows() {
  return {
    weekly: await readPgFollowRows("weekly"),
    daily: await readPgFollowRows("daily"),
    key: await readPgFollowRows("key"),
  };
}

async function upsertPgFollowRow(tab, row, idx, client) {
  const r = normalizeFollowRow(tab, row, idx);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO follow_jobs (
      id,
      tab,
      area,
      lines,
      date,
      from_date,
      to_date,
      machine,
      code,
      description,
      status,
      action,
      assignee,
      end_result,
      deadline,
      note,
      plan_type,
      job_type,
      progress_update,
      created_at_text,
      updated_at_text,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
      $13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      tab = EXCLUDED.tab,
      area = EXCLUDED.area,
      lines = EXCLUDED.lines,
      date = EXCLUDED.date,
      from_date = EXCLUDED.from_date,
      to_date = EXCLUDED.to_date,
      machine = EXCLUDED.machine,
      code = EXCLUDED.code,
      description = EXCLUDED.description,
      status = EXCLUDED.status,
      action = EXCLUDED.action,
      assignee = EXCLUDED.assignee,
      end_result = EXCLUDED.end_result,
      deadline = EXCLUDED.deadline,
      note = EXCLUDED.note,
      plan_type = EXCLUDED.plan_type,
      job_type = EXCLUDED.job_type,
      progress_update = EXCLUDED.progress_update,
      created_at_text = EXCLUDED.created_at_text,
      updated_at_text = EXCLUDED.updated_at_text,
      raw_data = EXCLUDED.raw_data
    `,
    [
      r.id,
      r.tab,
      r.area,
      r.lines,
      r.date,
      r.fromDate,
      r.toDate,
      r.machine,
      r.code,
      r.description,
      r.status,
      r.action,
      r.assignee,
      r.endResult,
      r.deadline,
      r.note,
      r.planType,
      r.jobType,
      r.progressUpdate,
      r.createdAt,
      r.updatedAt,
      JSON.stringify(r.rawData || {}),
    ]
  );
}

async function replacePgFollowRows(tab, rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map((r, idx) => normalizeForOutput(tab, r, idx));

  await tx(async (client) => {
    await client.query("DELETE FROM follow_jobs WHERE tab = $1", [tab]);

    for (let i = 0; i < list.length; i++) {
      await upsertPgFollowRow(tab, list[i], i, client);
    }
  });

  return {
    ok: true,
    tab,
    count: list.length,
  };
}

async function readFollowRows(tab) {
  const mode = getFollowJobStorageMode();

  if (mode === "postgres") {
    return readPgFollowRows(tab);
  }

  return readLegacyFollowRows(tab);
}

async function readAllFollowRows() {
  const mode = getFollowJobStorageMode();

  if (mode === "postgres") {
    return readPgAllFollowRows();
  }

  return readLegacyAllFollowRows();
}

async function writeFollowRows(tab, rows) {
  const mode = getFollowJobStorageMode();

  if (mode === "excel") {
    await writeLegacyFollowRows(tab, rows);
    return true;
  }

  if (mode === "dual") {
    await writeLegacyFollowRows(tab, rows);
    await replacePgFollowRows(tab, rows);
    return true;
  }

  if (mode === "postgres") {
    await replacePgFollowRows(tab, rows);

    if (shouldMirrorXlsx()) {
      await writeLegacyFollowRows(tab, rows);
    }

    return true;
  }

  throw new Error(`FOLLOW_JOB_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const all = await readLegacyAllFollowRows();

  const weekly = await replacePgFollowRows("weekly", all.weekly);
  const daily = await replacePgFollowRows("daily", all.daily);
  const key = await replacePgFollowRows("key", all.key);

  return {
    ok: true,
    weekly: weekly.count,
    daily: daily.count,
    key: key.count,
  };
}

module.exports = {
  FOLLOW_JOB_XLSX,
  FOLLOW_JOB_SHEETS,
  FOLLOW_DAILY_COLUMNS,
  FOLLOW_WEEKLY_COLUMNS,
  FOLLOW_KEY_COLUMNS,

  columnsForTab,
  sheetForTab,

  ensureFollowJobWorkbookFile,

  readFollowRows,
  readAllFollowRows,
  writeFollowRows,

  readLegacyFollowRows,
  readLegacyAllFollowRows,

  readPgFollowRows,
  readPgAllFollowRows,

  migrateLegacyToPg,

  normalizeFollowRow,
  normalizeForOutput,
  toISODate,
  formatLineOption,
};