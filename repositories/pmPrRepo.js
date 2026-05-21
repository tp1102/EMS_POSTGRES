// repositories/pmPrRepo.js
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const XLSX = require("xlsx");

const { ensureWorkbook, readSheet, writeSheet } = require("../utils/excel");
const { query, tx } = require("../config/db");

const PROJECT_ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "data");

function safeStr(v) {
  return String(v ?? "").trim();
}

function relPath(filePath) {
  return path.relative(PROJECT_ROOT, filePath).replace(/\\/g, "/");
}

function absPath(filePath) {
  if (!filePath) return "";
  return path.isAbsolute(filePath)
    ? filePath
    : path.join(PROJECT_ROOT, filePath);
}

function hashText(s) {
  return crypto.createHash("sha1").update(String(s || "")).digest("hex").slice(0, 32);
}

function nowText() {
  const d = new Date();
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function normalizeDateText(v) {
  if (!v) return "";

  if (v instanceof Date && Number.isFinite(v.getTime())) {
    const pad = n => String(n).padStart(2, "0");
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }

  if (typeof v === "number" && Number.isFinite(v)) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y) {
      return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
  }

  const s = String(v).trim();
  if (!s) return "";

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }

  return s;
}

const PM_REPORT_NORMAL_SHEET = "BIỂU MẪU BÁO CÁO SAU BẢO DƯỠNG";
function canonicalPmSheetName(filePath, sheetName) {
  if (isPmReportSource(filePath, sheetName)) {
    return PM_REPORT_NORMAL_SHEET;
  }

  return sheetName;
}

function isPmReportSource(filePath, sheetName) {
  const f = String(filePath || "").replace(/\\/g, "/").toLowerCase();
  const s = String(sheetName || "").trim().toLowerCase();

  return (
    f.includes("/pm_report/") ||
    f.includes("pm_report") ||
    f.includes("báo cáo sau bảo dưỡng") ||
    s.includes("báo cáo sau bảo dưỡng")
  );
}

function cellTextLoose(v) {
  if (v === null || v === undefined) return "";

  if (typeof v === "object") {
    if (v.text !== undefined) return String(v.text ?? "").trim();
    if (v.result !== undefined) return String(v.result ?? "").trim();
    if (Array.isArray(v.richText)) return v.richText.map(x => x.text || "").join("").trim();
  }

  return String(v).trim();
}

function pmFindSheetName(wb, sheetName) {
  const target = String(sheetName || "").trim().toLowerCase();

  if (target && wb.SheetNames.includes(sheetName)) return sheetName;

  const byTrim = wb.SheetNames.find(s => String(s || "").trim().toLowerCase() === target);
  if (byTrim) return byTrim;

  const byPm = wb.SheetNames.find(s =>
    String(s || "").trim().toLowerCase().includes("báo cáo sau bảo dưỡng")
  );
  if (byPm) return byPm;

  return wb.SheetNames[0];
}

function pmNormalizeImageListText(v) {
  if (Array.isArray(v)) {
    return JSON.stringify(v.map(x => String(x || "").trim()).filter(Boolean));
  }

  const s = String(v ?? "").trim();
  if (!s) return "";

  try {
    const arr = JSON.parse(s);
    if (Array.isArray(arr)) {
      return JSON.stringify(arr.map(x => String(x || "").trim()).filter(Boolean));
    }
  } catch {}

  if (s.includes("||")) {
    return JSON.stringify(s.split("||").map(x => x.trim()).filter(Boolean));
  }

  return s;
}

function pmNormalizeReportRow(row = {}, idx = 0) {
  const tt = pickFirst(row, ["tt", "TT", "stt", "STT"]);

  return {
    tt: tt !== "" ? (Number(tt) || tt) : (idx + 1),

    nguoiThucHien: safeStr(pickFirst(row, [
      "nguoiThucHien",
      "NGƯỜI THỰC HIỆN",
      "Người thực hiện",
      "Nguoi thuc hien",
    ])),

    ngayLam: normalizeDateText(pickFirst(row, [
      "ngayLam",
      "date",
      "NGÀY LÀM",
      "Ngày làm",
      "Ngay lam",
    ])),

    nghinGio: safeStr(pickFirst(row, [
      "nghinGio",
      "NGHÌN GIỜ",
      "Nghìn giờ",
      "Nghin gio",
    ])),

    line: safeStr(pickFirst(row, [
      "line",
      "LINE",
      "Line",
    ])),

    may: safeStr(pickFirst(row, [
      "may",
      "MÁY",
      "Máy",
      "May",
    ])),

    cumMay: safeStr(pickFirst(row, [
      "cumMay",
      "CỤM MÁY",
      "Cụm máy",
      "Cum may",
    ])),

    moTa: String(pickFirst(row, [
      "moTa",
      "MÔ TẢ",
      "Mô tả",
      "Mo ta",
      "Description",
    ]) ?? ""),

    maPart: safeStr(pickFirst(row, [
      "maPart",
      "MÃ PART",
      "Mã part",
      "Ma part",
    ])),

    hanhDong: String(pickFirst(row, [
      "hanhDong",
      "HÀNH ĐỘNG",
      "Hành động",
      "Hanh dong",
    ]) ?? ""),

    deXuat: String(pickFirst(row, [
      "deXuat",
      "ĐỀ XUẤT GIẢI PHÁP",
      "Đề xuất giải pháp",
      "De xuat giai phap",
    ]) ?? ""),

    hinhAnh: pmNormalizeImageListText(pickFirst(row, [
      "hinhAnh",
      "HÌNH ẢNH",
      "Hình ảnh",
      "Hinh anh",
    ])),

    chuY: String(pickFirst(row, [
      "chuY",
      "CHÚ Ý",
      "Chú ý",
      "Chu y",
      "Note",
    ]) ?? ""),

    createdAt: safeStr(row.createdAt || row.created_at),
    updatedAt: safeStr(row.updatedAt || row.updated_at),
  };
}

function pmRowHasAnyData(row) {
  const r = pmNormalizeReportRow(row, 0);
  return [
    r.nguoiThucHien,
    r.ngayLam,
    r.nghinGio,
    r.line,
    r.may,
    r.cumMay,
    r.moTa,
    r.maPart,
    r.hanhDong,
    r.deXuat,
    r.hinhAnh,
    r.chuY,
  ].some(v => String(v ?? "").trim() !== "");
}

function readLegacyPmReportRows(filePath, sheetName) {
  const file = absPath(filePath);

  if (!fs.existsSync(file)) return [];

  const wb = XLSX.readFile(file, { cellDates: true });
  const realSheetName = pmFindSheetName(wb, sheetName || PM_REPORT_NORMAL_SHEET);
  const ws = wb.Sheets[realSheetName];

  if (!ws) return [];

  const aoa = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: "",
    raw: true,
  });

  let headerIdx = -1;

  for (let i = 0; i < Math.min(30, aoa.length); i++) {
    const row = aoa[i] || [];
    const a = cellTextLoose(row[0]).toUpperCase();
    const e = cellTextLoose(row[4]).toUpperCase();

    if (a === "TT" && e === "LINE") {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx < 0) {
    // Nếu file đã từng được mirror bằng json_to_sheet thì đọc lại theo readSheet thường.
    return (readSheet(file, realSheetName) || [])
      .map(pmNormalizeReportRow)
      .filter(pmRowHasAnyData);
  }

  const out = [];

  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const r = aoa[i] || [];

    const item = pmNormalizeReportRow({
      tt: r[0],
      nguoiThucHien: r[1],
      ngayLam: r[2],
      nghinGio: r[3],
      line: r[4],
      may: r[5],
      cumMay: r[6],
      moTa: r[7],
      maPart: r[8],
      hanhDong: r[9],
      deXuat: r[10],
      hinhAnh: r[11],
      chuY: r[12],
    }, out.length);

    if (!pmRowHasAnyData(item)) continue;

    out.push(item);
  }

  return out;
}

function writeLegacyPmReportRows(filePath, sheetName, rows) {
  const file = absPath(filePath);
  ensureWorkbook(file, {
    [sheetName || PM_REPORT_NORMAL_SHEET]: [],
  });

  const out = (Array.isArray(rows) ? rows : [])
    .map(pmNormalizeReportRow)
    .filter(pmRowHasAnyData)
    .map((r, idx) => ({
      ...r,
      tt: idx + 1,
    }));

  writeSheet(file, sheetName || PM_REPORT_NORMAL_SHEET, out);

  return out;
}

function pickFirst(row, keys) {
  for (const key of keys) {
    const v = row?.[key];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return "";
}

function pmStorageMode() {
  return String(process.env.PM_REPORT_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function prStorageMode() {
  return String(process.env.PR_TRACKING_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorPm() {
  return String(process.env.PM_REPORT_MIRROR_XLSX ?? "1").trim() !== "0";
}

function shouldMirrorPr() {
  return String(process.env.PR_TRACKING_MIRROR_XLSX ?? "1").trim() !== "0";
}

function normalizeCommonRow(kind, filePath, sheetName, row, idx = 0) {
  const sourceFile = relPath(absPath(filePath));
  const now = nowText();

  const line = safeStr(
    pickFirst(row, [
      "line",
      "Line",
      "LINE",
      "lines",
      "Lines",
      "Dây chuyền",
      "Day chuyen",
      "Khu vực",
      "Khu Vực",
    ])
  );

  const machine = safeStr(
    pickFirst(row, [
      "machine",
      "Machine",
      "MACHINE",
      "Máy",
      "May",
      "Máy/Machine",
      "Tên máy",
      "Ten may",
    ])
  );

  const dateText = normalizeDateText(
    pickFirst(row, [
      "date",
      "Date",
      "DATE",
      "Ngày",
      "Ngay",
      "Date/Ngày",
      "Ngày tạo",
      "Ngay tao",
      "Created Date",
      "createdAt",
      "created_at",
    ])
  );

  const title = safeStr(
    pickFirst(row, [
      "title",
      "Title",
      "Tên",
      "Ten",
      "Nội dung",
      "Noi dung",
      "Description",
      "Description/Chi tiết vấn đề",
      "Chi tiết",
      "Chi tiet",
      "Hạng mục",
      "Hang muc",
    ])
  );

  const status = safeStr(
    pickFirst(row, [
      "status",
      "Status",
      "STATUS",
      "Trạng thái",
      "Trang thai",
      "Tình trạng",
      "Tinh trang",
      "Kết quả",
      "Ket qua",
      "End Result",
    ])
  );

  const ownerText = safeStr(
    pickFirst(row, [
      "owner",
      "Owner",
      "Người thực hiện",
      "Nguoi thuc hien",
      "Người thực hiện",
      "Assignee",
      "Requester",
      "Người yêu cầu",
      "Nguoi yeu cau",
      "Created By",
      "createdBy",
    ])
  );

  const prNo = safeStr(
    pickFirst(row, [
      "prNo",
      "PR No",
      "PR",
      "PR No.",
      "Số PR",
      "So PR",
      "Mã PR",
      "Ma PR",
    ])
  );

  const rawId = safeStr(row?.id || row?.ID || row?.__id);
  const idBase = rawId || `${kind}|${sourceFile}|${sheetName}|${idx}|${JSON.stringify(row || {})}`;

  return {
    id: `${kind}::${hashText(idBase)}`,
    sourceFile,
    sheetName,
    rowIndex: idx + 1,

    prNo,

    line,
    machine,
    dateText,
    title,
    status,
    ownerText,

    createdAt: safeStr(row?.createdAt || row?.created_at || row?.["Ngày tạo"]) || now,
    updatedAt: safeStr(row?.updatedAt || row?.updated_at) || now,

    rawData: row || {},
  };
}

function outputFromDb(kind, row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  return {
    ...raw,
    id: row.id,
    sourceFile: row.sourceFile,
    sheetName: row.sheetName,
    rowIndex: row.rowIndex,

    prNo: row.prNo,
    line: row.line,
    machine: row.machine,
    dateText: row.dateText,
    title: row.title,
    status: row.status,
    ownerText: row.ownerText,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacySheetRows(filePath, sheetName) {
  const file = absPath(filePath);

  if (isPmReportSource(file, sheetName)) {
    return readLegacyPmReportRows(file, sheetName || PM_REPORT_NORMAL_SHEET);
  }

  ensureWorkbook(file, {
    [sheetName]: [],
  });

  return readSheet(file, sheetName) || [];
}

function writeLegacySheetRows(filePath, sheetName, rows) {
  const file = absPath(filePath);

  if (isPmReportSource(file, sheetName)) {
    return writeLegacyPmReportRows(file, sheetName || PM_REPORT_NORMAL_SHEET, rows);
  }

  ensureWorkbook(file, {
    [sheetName]: [],
  });

  writeSheet(file, sheetName, Array.isArray(rows) ? rows : []);

  return Array.isArray(rows) ? rows : [];
}

// =========================
// PostgreSQL generic
// =========================
async function readPgRows(tableName, kind, filePath, sheetName) {
  const sourceFile = relPath(absPath(filePath));
  const effectiveSheetName =
    kind === "pm"
      ? canonicalPmSheetName(filePath, sheetName)
      : sheetName;

  let rs = await query(
    `
    SELECT
      id,
      source_file AS "sourceFile",
      sheet_name AS "sheetName",
      row_index AS "rowIndex",

      ${kind === "pr" ? `pr_no AS "prNo",` : `'' AS "prNo",`}

      line,
      machine,
      date_text AS "dateText",
      title,
      status,
      owner_text AS "ownerText",
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",
      raw_data AS "rawData"
    FROM ${tableName}
    WHERE source_file = $1 AND sheet_name = $2
    ORDER BY row_index ASC, id ASC
    `,
    [sourceFile, effectiveSheetName]
  );

  // Fallback cho dữ liệu PM đã migrate trước đó với sheet_name khác.
  // Chỉ dùng fallback cho PM, không dùng cho PR.
  if (kind === "pm" && rs.rows.length === 0) {
    rs = await query(
      `
      SELECT
        id,
        source_file AS "sourceFile",
        sheet_name AS "sheetName",
        row_index AS "rowIndex",
        '' AS "prNo",
        line,
        machine,
        date_text AS "dateText",
        title,
        status,
        owner_text AS "ownerText",
        created_at_text AS "createdAt",
        updated_at_text AS "updatedAt",
        raw_data AS "rawData"
      FROM ${tableName}
      WHERE source_file = $1
      ORDER BY row_index ASC, id ASC
      `,
      [sourceFile]
    );
  }

  return rs.rows.map(r => outputFromDb(kind, r));
}

async function replacePgRows(tableName, kind, filePath, sheetName, rows) {
  const sourceFile = relPath(absPath(filePath));
  const effectiveSheetName =
    kind === "pm"
      ? canonicalPmSheetName(filePath, sheetName)
      : sheetName;

  const list = (Array.isArray(rows) ? rows : [])
    .map((r, idx) => normalizeCommonRow(kind, filePath, effectiveSheetName, r, idx));

  await tx(async (client) => {
    await client.query(
      `DELETE FROM ${tableName} WHERE source_file = $1 AND sheet_name = $2`,
      [sourceFile, effectiveSheetName]
    );

    for (const r of list) {
      if (kind === "pm") {
        await client.query(
          `
          INSERT INTO pm_report_rows (
            id,
            source_file,
            sheet_name,
            row_index,
            line,
            machine,
            date_text,
            title,
            status,
            owner_text,
            created_at_text,
            updated_at_text,
            raw_data
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            source_file = EXCLUDED.source_file,
            sheet_name = EXCLUDED.sheet_name,
            row_index = EXCLUDED.row_index,
            line = EXCLUDED.line,
            machine = EXCLUDED.machine,
            date_text = EXCLUDED.date_text,
            title = EXCLUDED.title,
            status = EXCLUDED.status,
            owner_text = EXCLUDED.owner_text,
            updated_at_text = EXCLUDED.updated_at_text,
            raw_data = EXCLUDED.raw_data
          `,
          [
            r.id,
            r.sourceFile,
            effectiveSheetName,
            r.rowIndex,
            r.line,
            r.machine,
            r.dateText,
            r.title,
            r.status,
            r.ownerText,
            r.createdAt,
            r.updatedAt,
            JSON.stringify(r.rawData || {}),
          ]
        );
      } else {
        await client.query(
          `
          INSERT INTO pr_tracking_rows (
            id,
            source_file,
            sheet_name,
            row_index,
            pr_no,
            line,
            machine,
            date_text,
            title,
            status,
            owner_text,
            created_at_text,
            updated_at_text,
            raw_data
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            source_file = EXCLUDED.source_file,
            sheet_name = EXCLUDED.sheet_name,
            row_index = EXCLUDED.row_index,
            pr_no = EXCLUDED.pr_no,
            line = EXCLUDED.line,
            machine = EXCLUDED.machine,
            date_text = EXCLUDED.date_text,
            title = EXCLUDED.title,
            status = EXCLUDED.status,
            owner_text = EXCLUDED.owner_text,
            updated_at_text = EXCLUDED.updated_at_text,
            raw_data = EXCLUDED.raw_data
          `,
          [
            r.id,
            r.sourceFile,
            r.sheetName,
            r.rowIndex,
            r.prNo,
            r.line,
            r.machine,
            r.dateText,
            r.title,
            r.status,
            r.ownerText,
            r.createdAt,
            r.updatedAt,
            JSON.stringify(r.rawData || {}),
          ]
        );
      }
    }
  });

  return list.map(r => ({
    ...r.rawData,
    id: r.id,
    sourceFile: r.sourceFile,
    sheetName: effectiveSheetName,
    rowIndex: r.rowIndex,
  }));
}

// =========================
// Public PM API
// =========================
async function readPmSheetRows(filePath, sheetName) {
  const mode = pmStorageMode();

  if (mode === "postgres") {
    return readPgRows("pm_report_rows", "pm", filePath, sheetName);
  }

  return readLegacySheetRows(filePath, sheetName);
}

async function writePmSheetRows(filePath, sheetName, rows) {
  const mode = pmStorageMode();

  if (mode === "excel") {
    return writeLegacySheetRows(filePath, sheetName, rows);
  }

  if (mode === "dual") {
    const legacy = writeLegacySheetRows(filePath, sheetName, rows);
    await replacePgRows("pm_report_rows", "pm", filePath, sheetName, rows);
    return legacy;
  }

  if (mode === "postgres") {
    const pg = await replacePgRows("pm_report_rows", "pm", filePath, sheetName, rows);

    if (shouldMirrorPm()) {
      writeLegacySheetRows(filePath, sheetName, rows);
    }

    return pg;
  }

  throw new Error(`PM_REPORT_STORAGE_MODE không hợp lệ: ${mode}`);
}

// =========================
// Public PR API
// =========================
async function readPrSheetRows(filePath, sheetName) {
  const mode = prStorageMode();

  if (mode === "postgres") {
    return readPgRows("pr_tracking_rows", "pr", filePath, sheetName);
  }

  return readLegacySheetRows(filePath, sheetName);
}

async function writePrSheetRows(filePath, sheetName, rows) {
  const mode = prStorageMode();

  if (mode === "excel") {
    return writeLegacySheetRows(filePath, sheetName, rows);
  }

  if (mode === "dual") {
    const legacy = writeLegacySheetRows(filePath, sheetName, rows);
    await replacePgRows("pr_tracking_rows", "pr", filePath, sheetName, rows);
    return legacy;
  }

  if (mode === "postgres") {
    const pg = await replacePgRows("pr_tracking_rows", "pr", filePath, sheetName, rows);

    if (shouldMirrorPr()) {
      writeLegacySheetRows(filePath, sheetName, rows);
    }

    return pg;
  }

  throw new Error(`PR_TRACKING_STORAGE_MODE không hợp lệ: ${mode}`);
}

// =========================
// Migration helpers
// =========================
function listXlsxFilesRecursive(dir) {
  const out = [];

  if (!fs.existsSync(dir)) return out;

  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);

    if (st.isDirectory()) {
      out.push(...listXlsxFilesRecursive(p));
      continue;
    }

    if (/\.xlsx$/i.test(name) && !/^~\$/.test(name)) {
      out.push(p);
    }
  }

  return out;
}

function getWorkbookSheetNames(filePath) {
  try {
    const wb = XLSX.readFile(filePath, { bookSheets: true });
    return Array.isArray(wb.SheetNames) ? wb.SheetNames : [];
  } catch {
    return [];
  }
}

function listPmFiles() {
  const dirs = [
    path.join(DATA_DIR, "PM_Report"),
    path.join(DATA_DIR, "REPORT", "PM_Report"),
  ];

  return Array.from(new Set(dirs.flatMap(listXlsxFilesRecursive)));
}

function listPrFiles() {
  const candidates = [];

  const dirs = [
    path.join(DATA_DIR, "PR"),
    path.join(DATA_DIR, "REPORT", "PR"),
    path.join(DATA_DIR, "PR_Tracking"),
  ];

  dirs.forEach(d => candidates.push(...listXlsxFilesRecursive(d)));

  const directFiles = [
    path.join(DATA_DIR, "PR.xlsx"),
    path.join(DATA_DIR, "PR_Tracking.xlsx"),
    path.join(DATA_DIR, "REPORT", "PR.xlsx"),
    path.join(DATA_DIR, "REPORT", "PR_Tracking.xlsx"),
  ];

  directFiles.forEach(f => {
    if (fs.existsSync(f)) candidates.push(f);
  });

  return Array.from(new Set(candidates));
}

async function migratePmLegacyToPg() {
  const files = listPmFiles();

  let total = 0;
  const details = [];

  for (const file of files) {
    const sheets = getWorkbookSheetNames(file);

    const realSheet =
      sheets.find(s => String(s || "").trim().toLowerCase().includes("báo cáo sau bảo dưỡng")) ||
      sheets[0] ||
      PM_REPORT_NORMAL_SHEET;

    const rows = readLegacyPmReportRows(file, realSheet);

    await replacePgRows(
      "pm_report_rows",
      "pm",
      file,
      PM_REPORT_NORMAL_SHEET,
      rows
    );

    total += rows.length;

    details.push({
      sourceFile: relPath(file),
      sheetName: PM_REPORT_NORMAL_SHEET,
      realSheet,
      count: rows.length,
    });
  }

  return {
    ok: true,
    files: files.length,
    total,
    details,
  };
}

async function migratePrLegacyToPg() {
  const files = listPrFiles();

  let total = 0;
  const details = [];

  for (const file of files) {
    const sheets = getWorkbookSheetNames(file);

    for (const sheet of sheets) {
      const rows = readLegacySheetRows(file, sheet);
      await replacePgRows("pr_tracking_rows", "pr", file, sheet, rows);
      total += rows.length;

      details.push({
        sourceFile: relPath(file),
        sheetName: sheet,
        count: rows.length,
      });
    }
  }

  return {
    ok: true,
    files: files.length,
    total,
    details,
  };
}

module.exports = {
  readPmSheetRows,
  writePmSheetRows,
  readPrSheetRows,
  writePrSheetRows,

  readLegacySheetRows,
  writeLegacySheetRows,

  migratePmLegacyToPg,
  migratePrLegacyToPg,

  listPmFiles,
  listPrFiles,
};