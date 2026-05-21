// repositories/scoringRepo.js
const path = require("path");
const crypto = require("crypto");
const dayjs = require("dayjs");

const { readSheet, writeSheet, ensureWorkbook } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const EMS_DATA_XLSX = path.join(__dirname, "..", "data", "EMS_DATA.xlsx");

const SCORING_SHEETS = {
  score: "BẢNG ĐIỂM",
  history: "HISTORY",
  autoMeta: "SCORING_AUTO_META",
};

function getScoringStorageMode() {
  return String(process.env.SCORING_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.SCORING_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function hashText(s) {
  return crypto.createHash("sha1").update(String(s || "")).digest("hex").slice(0, 32);
}

function toInt(v, fallback = null) {
  if (v === null || v === undefined || v === "") return fallback;

  const n = Number(String(v).replace(",", ".").trim());
  if (!Number.isFinite(n)) return fallback;

  return Math.trunc(n);
}

function pickFirst(row, keys) {
  for (const key of keys) {
    const v = row?.[key];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return "";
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

function normalizeLineText(v) {
  const arr = normalizeLines(v ?? "");
  return arr.length ? arr.join(",") : safeStr(v);
}

function normalizeScoringRow(sheetName, row, idx = 0) {
  const raw = row || {};

  const yearNo = toInt(
    pickFirst(raw, [
      "year",
      "Year",
      "YEAR",
      "Năm",
      "Nam",
      "nam",
      "năm",
    ]),
    null
  );

  const weekNo = toInt(
    pickFirst(raw, [
      "week",
      "Week",
      "WEEK",
      "Tuần",
      "Tuan",
      "tuần",
      "tuan",
    ]),
    null
  );

  const employeeId = safeStr(
    pickFirst(raw, [
      "employeeId",
      "employee_id",
      "userId",
      "user_id",
      "id",
      "ID",
      "Mã NV",
      "Ma NV",
      "Mã nhân viên",
      "Ma nhan vien",
      "MSNV",
    ])
  );

  const employeeName = safeStr(
    pickFirst(raw, [
      "employeeName",
      "employee_name",
      "fullName",
      "name",
      "Họ tên",
      "Ho ten",
      "Tên nhân viên",
      "Ten nhan vien",
      "Nhân viên",
      "Nhan vien",
    ])
  );

  const line = normalizeLineText(
    pickFirst(raw, [
      "line",
      "lines",
      "Line",
      "Lines",
      "LINE",
      "Dây chuyền",
      "Day chuyen",
    ])
  );

  const updatedAt = normalizeDateTimeText(
    pickFirst(raw, [
      "updatedAt",
      "updated_at",
      "__updatedAt",
      "updateAt",
      "Updated At",
      "Thời gian cập nhật",
    ])
  );

  return {
    id: makeScoringRowId(sheetName, raw, idx, {
      yearNo,
      weekNo,
      employeeId,
      employeeName,
      line,
    }),
    sheetName,
    yearNo,
    weekNo,
    employeeId,
    employeeName,
    line,
    updatedAt,
    rawData: raw,
  };
}

function makeScoringRowId(sheetName, row, idx, normalized = {}) {
  const yearNo = normalized.yearNo ?? "";
  const weekNo = normalized.weekNo ?? "";

  const employeeId = safeStr(
    normalized.employeeId ||
    row?.employeeId ||
    row?.employee_id ||
    row?.userId ||
    row?.user_id ||
    row?.ID ||
    row?.["Mã NV"] ||
    row?.["MSNV"]
  );

  const employeeName = safeStr(
    normalized.employeeName ||
    row?.employeeName ||
    row?.employee_name ||
    row?.NAME ||
    row?.Name ||
    row?.["Họ tên"] ||
    row?.["HỌ TÊN"]
  );

  // HISTORY phải tách theo năm + tuần + nhân viên.
  // Không được dùng mỗi ID nhân viên, nếu không sẽ mất history các tuần khác.
  if (sheetName === SCORING_SHEETS.history) {
    const weekLabel = safeStr(row?.["Tuần hiển thị"]);
    const key = [
      sheetName,
      yearNo || safeStr(row?.Năm || row?.year || row?.Year) || "noYear",
      weekNo || safeStr(row?.Tuần || row?.week || row?.Week) || weekLabel || "noWeek",
      employeeId || employeeName || `row_${idx}`,
    ].join("::");

    return key.replace(/[^\wÀ-ỹ\-:]+/g, "_");
  }

  // SCORING_AUTO_META phải tách theo nhân viên + tuần + năm + cột.
  // Không được dùng mỗi ID nhân viên, nếu không mỗi người chỉ còn 1 dòng meta.
  if (sheetName === SCORING_SHEETS.autoMeta) {
    const key = [
      sheetName,
      safeStr(row?.year || row?.Year || row?.Năm) || yearNo || "noYear",
      safeStr(row?.week || row?.Week || row?.Tuần) || weekNo || "noWeek",
      employeeId || employeeName || `row_${idx}`,
      safeStr(row?.column || row?.field || row?.col || row?.name) || "noColumn",
    ].join("::");

    return key.replace(/[^\wÀ-ỹ\-:]+/g, "_");
  }

  // BẢNG ĐIỂM hiện tại: mỗi nhân viên 1 dòng là đúng.
  if (sheetName === SCORING_SHEETS.score) {
    const oldId = safeStr(row?.id || row?.ID || row?.__id);
    if (oldId) return `${sheetName}::${oldId}`;

    if (employeeId || employeeName) {
      return `${sheetName}::${employeeId || employeeName}`.replace(/[^\wÀ-ỹ\-:]+/g, "_");
    }
  }

  const oldId = safeStr(row?.id || row?.__id);
  if (oldId) return `${sheetName}::${oldId}`;

  return `${sheetName}::row::${idx}::${hashText(JSON.stringify(row || {}))}`;
}

function normalizeForOutput(sheetName, row, idx = 0) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeScoringRow(sheetName, {
    ...raw,
    ...row,
  }, idx);

  return {
    ...raw,

    // giữ thêm field chuẩn để controller có thể dùng nếu cần
    id: safeStr(raw.id || raw.ID || raw.__id || row?.id || "").replace(`${sheetName}::`, "") || raw.id,
    year: n.yearNo ?? raw.year,
    week: n.weekNo ?? raw.week,
    employeeId: n.employeeId || raw.employeeId,
    employeeName: n.employeeName || raw.employeeName,
    line: n.line || raw.line,
    updatedAt: n.updatedAt || raw.updatedAt,
  };
}

function ensureScoringWorkbook() {
  ensureWorkbook(EMS_DATA_XLSX, {
    [SCORING_SHEETS.score]: [],
    [SCORING_SHEETS.history]: [],
    [SCORING_SHEETS.autoMeta]: [],
  });
}

function readLegacyScoringSheet(sheetName) {
  try {
    ensureScoringWorkbook();

    const rows = readSheet(EMS_DATA_XLSX, sheetName) || [];
    return rows.map((r, idx) => normalizeForOutput(sheetName, r, idx));
  } catch (err) {
    console.error(`[scoringRepo] readLegacyScoringSheet ${sheetName} error:`, err);
    return [];
  }
}

function writeLegacyScoringSheet(sheetName, rows) {
  ensureScoringWorkbook();

  const out = (Array.isArray(rows) ? rows : [])
    .map((r, idx) => normalizeForOutput(sheetName, r, idx));

  writeSheet(EMS_DATA_XLSX, sheetName, out);
}

async function readPgScoringSheet(sheetName) {
  const rs = await query(
    `
    SELECT
      id,
      sheet_name AS "sheetName",
      year_no AS "yearNo",
      week_no AS "weekNo",
      employee_id AS "employeeId",
      employee_name AS "employeeName",
      line,
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM scoring_excel_rows
    WHERE sheet_name = $1
    ORDER BY
      year_no DESC NULLS LAST,
      week_no DESC NULLS LAST,
      employee_id ASC,
      id ASC
    `,
    [sheetName]
  );

  return rs.rows.map((r, idx) => normalizeForOutput(sheetName, r, idx));
}

async function upsertPgScoringRow(sheetName, row, idx = 0, client) {
  const r = normalizeScoringRow(sheetName, row, idx);
  const db = client || { query };

  await db.query(
    `
    INSERT INTO scoring_excel_rows (
      id,
      sheet_name,
      year_no,
      week_no,
      employee_id,
      employee_name,
      line,
      updated_at_text,
      raw_data
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      sheet_name = EXCLUDED.sheet_name,
      year_no = EXCLUDED.year_no,
      week_no = EXCLUDED.week_no,
      employee_id = EXCLUDED.employee_id,
      employee_name = EXCLUDED.employee_name,
      line = EXCLUDED.line,
      updated_at_text = EXCLUDED.updated_at_text,
      raw_data = EXCLUDED.raw_data
    `,
    [
      r.id,
      r.sheetName,
      r.yearNo,
      r.weekNo,
      r.employeeId,
      r.employeeName,
      r.line,
      r.updatedAt,
      JSON.stringify(r.rawData || {}),
    ]
  );
}

async function replacePgScoringSheet(sheetName, rows) {
  const list = Array.isArray(rows) ? rows : [];

  await tx(async (client) => {
    await client.query("DELETE FROM scoring_excel_rows WHERE sheet_name = $1", [sheetName]);

    for (let i = 0; i < list.length; i++) {
      await upsertPgScoringRow(sheetName, list[i], i, client);
    }
  });

  return {
    ok: true,
    sheetName,
    count: list.length,
  };
}

async function readScoringSheet(sheetName) {
  const mode = getScoringStorageMode();

  if (mode === "postgres") {
    return readPgScoringSheet(sheetName);
  }

  return readLegacyScoringSheet(sheetName);
}

async function writeScoringSheet(sheetName, rows) {
  const mode = getScoringStorageMode();

  if (mode === "excel") {
    writeLegacyScoringSheet(sheetName, rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyScoringSheet(sheetName, rows);
    await replacePgScoringSheet(sheetName, rows);
    return true;
  }

  if (mode === "postgres") {
    await replacePgScoringSheet(sheetName, rows);

    if (shouldMirrorXlsx()) {
      writeLegacyScoringSheet(sheetName, rows);
    }

    return true;
  }

  throw new Error(`SCORING_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function readAllScoringSheets() {
  return {
    score: await readScoringSheet(SCORING_SHEETS.score),
    history: await readScoringSheet(SCORING_SHEETS.history),
    autoMeta: await readScoringSheet(SCORING_SHEETS.autoMeta),
  };
}

async function migrateLegacyToPg() {
  const scoreRows = readLegacyScoringSheet(SCORING_SHEETS.score);
  const historyRows = readLegacyScoringSheet(SCORING_SHEETS.history);
  const metaRows = readLegacyScoringSheet(SCORING_SHEETS.autoMeta);

  const score = await replacePgScoringSheet(SCORING_SHEETS.score, scoreRows);
  const history = await replacePgScoringSheet(SCORING_SHEETS.history, historyRows);
  const autoMeta = await replacePgScoringSheet(SCORING_SHEETS.autoMeta, metaRows);

  return {
    ok: true,
    score: score.count,
    history: history.count,
    autoMeta: autoMeta.count,
  };
}

module.exports = {
  EMS_DATA_XLSX,
  SCORING_SHEETS,

  readScoringSheet,
  writeScoringSheet,
  readAllScoringSheets,

  readLegacyScoringSheet,
  writeLegacyScoringSheet,

  readPgScoringSheet,

  migrateLegacyToPg,

  normalizeScoringRow,
  normalizeForOutput,
};