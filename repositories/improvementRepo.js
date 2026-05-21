// repositories/improvementRepo.js
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const IMPROVEMENTS_XLSX = path.join(__dirname, "..", "data", "improvements.xlsx");
const SHEET = "improvements";

function getImprovementStorageMode() {
  return String(process.env.IMPROVEMENT_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.IMPROVEMENTS_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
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

function normalizeJsonListText(v) {
  if (v === undefined || v === null) return "";

  if (Array.isArray(v)) {
    return JSON.stringify(v.map(x => String(x || "").trim()).filter(Boolean));
  }

  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return "";

    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return JSON.stringify(arr.map(x => String(x || "").trim()).filter(Boolean));
      }
    } catch {}

    return s;
  }

  return String(v);
}

function normalizeWebPath(v) {
  return String(v ?? "").trim().replace(/\\/g, "/");
}

function normalizeStatus(v) {
  const s = String(v || "pending").trim().toLowerCase();
  if (!s) return "pending";

  if (["confirm", "confirmed", "xacnhan", "xác nhận", "da xac nhan", "đã xác nhận"].includes(s)) return "confirmed";
  if (["approve", "approved", "duyet", "duyệt", "da duyet", "đã duyệt"].includes(s)) return "approved";
  if (["reject", "rejected", "tu choi", "từ chối"].includes(s)) return "rejected";
  if (["neededit", "need_edit", "edit", "can sua", "cần sửa"].includes(s)) return "neededit";

  return s;
}

function normalizeImprovement(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const id = safeStr(row?.id) || uuidv4();
  const code = safeStr(row?.code || row?.maDeXuat);

  return {
    id,

    code,
    createdAt: normalizeDateTimeText(row?.createdAt || row?.created_at || row?.ngayTao || row?.["Ngày tạo"]) || now,
    updatedAt: normalizeDateTimeText(row?.updatedAt || row?.updated_at),

    employeeId: safeStr(row?.employeeId || row?.employee_id || row?.userId),
    employeeName: safeStr(row?.employeeName || row?.employee_name || row?.fullName || row?.name),
    nhanVienThucHien: safeStr(row?.nhanVienThucHien || row?.nhan_vien_thuc_hien),
    mi: safeStr(row?.mi || row?.MI),

    khuVuc: safeStr(row?.khuVuc || row?.khu_vuc),
    line: normalizeLinesStr(row?.line || row?.lines),
    may: safeStr(row?.may || row?.machine),

    tenDeXuat: String(row?.tenDeXuat ?? row?.ten_de_xuat ?? ""),
    vanDe: String(row?.vanDe ?? row?.van_de ?? ""),
    yTuong: String(row?.yTuong ?? row?.y_tuong ?? ""),
    loiIch: String(row?.loiIch ?? row?.loi_ich ?? ""),
    chiPhi: String(row?.chiPhi ?? row?.chi_phi ?? ""),

    problemPhoto: normalizeWebPath(row?.problemPhoto || row?.problem_photo),
    ideaPhoto: normalizeWebPath(row?.ideaPhoto || row?.idea_photo),
    problemPhotos: normalizeJsonListText(row?.problemPhotos || row?.problem_photos),
    ideaPhotos: normalizeJsonListText(row?.ideaPhotos || row?.idea_photos),
    resultPhotos: normalizeJsonListText(row?.resultPhotos || row?.result_photos),

    status: normalizeStatus(row?.status || row?.trangThai || row?.["Trạng thái"]),

    confirmedBy: safeStr(row?.confirmedBy || row?.confirmed_by),
    confirmedAt: normalizeDateTimeText(row?.confirmedAt || row?.confirmed_at),

    approvedBy: safeStr(row?.approvedBy || row?.approved_by),
    approvedAt: normalizeDateTimeText(row?.approvedAt || row?.approved_at),
    approveComment: String(row?.approveComment ?? row?.approve_comment ?? row?.comment ?? ""),

    fileName: safeStr(row?.fileName || row?.file_name),

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeImprovement({
    ...raw,
    ...row,
  });

  return {
    ...raw,

    id: n.id,
    code: n.code,

    createdAt: n.createdAt,
    updatedAt: n.updatedAt,

    employeeId: n.employeeId,
    employeeName: n.employeeName,
    nhanVienThucHien: n.nhanVienThucHien,
    mi: n.mi,

    khuVuc: n.khuVuc,
    line: n.line,
    may: n.may,

    tenDeXuat: n.tenDeXuat,
    vanDe: n.vanDe,
    yTuong: n.yTuong,
    loiIch: n.loiIch,
    chiPhi: n.chiPhi,

    problemPhoto: n.problemPhoto,
    ideaPhoto: n.ideaPhoto,
    problemPhotos: n.problemPhotos,
    ideaPhotos: n.ideaPhotos,
    resultPhotos: n.resultPhotos,

    status: n.status,

    confirmedBy: n.confirmedBy,
    confirmedAt: n.confirmedAt,

    approvedBy: n.approvedBy,
    approvedAt: n.approvedAt,
    approveComment: n.approveComment,

    fileName: n.fileName,
  };
}

// =========================
// Legacy Excel
// =========================
function readLegacyImprovements() {
  try {
    return (readSheet(IMPROVEMENTS_XLSX, SHEET) || [])
      .map(normalizeImprovement)
      .filter((x) => x.id)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[improvementRepo] readLegacyImprovements error:", err);
    return [];
  }
}

function writeLegacyImprovements(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeImprovement)
    .filter((x) => x.id)
    .map(normalizeForOutput);

  writeSheet(IMPROVEMENTS_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function readPgImprovements() {
  const rs = await query(`
    SELECT
      id,
      code,
      created_at_text AS "createdAt",
      updated_at_text AS "updatedAt",

      employee_id AS "employeeId",
      employee_name AS "employeeName",
      nhan_vien_thuc_hien AS "nhanVienThucHien",
      mi,

      khu_vuc AS "khuVuc",
      line,
      may,

      ten_de_xuat AS "tenDeXuat",
      van_de AS "vanDe",
      y_tuong AS "yTuong",
      loi_ich AS "loiIch",
      chi_phi AS "chiPhi",

      problem_photo AS "problemPhoto",
      idea_photo AS "ideaPhoto",
      problem_photos AS "problemPhotos",
      idea_photos AS "ideaPhotos",
      result_photos AS "resultPhotos",

      status,

      confirmed_by AS "confirmedBy",
      confirmed_at AS "confirmedAt",

      approved_by AS "approvedBy",
      approved_at AS "approvedAt",
      approve_comment AS "approveComment",

      file_name AS "fileName",

      raw_data AS "rawData"
    FROM improvements
    ORDER BY created_at_text DESC, code DESC
  `);

  return rs.rows.map(normalizeForOutput);
}

async function upsertPgImprovement(row, client) {
  const x = normalizeImprovement(row);

  if (!x.id) throw new Error("upsertPgImprovement: thiếu id");

  const db = client || { query };

  await db.query(
    `
    INSERT INTO improvements (
      id,
      code,
      created_at_text,
      updated_at_text,

      employee_id,
      employee_name,
      nhan_vien_thuc_hien,
      mi,

      khu_vuc,
      line,
      may,

      ten_de_xuat,
      van_de,
      y_tuong,
      loi_ich,
      chi_phi,

      problem_photo,
      idea_photo,
      problem_photos,
      idea_photos,
      result_photos,

      status,

      confirmed_by,
      confirmed_at,

      approved_by,
      approved_at,
      approve_comment,

      file_name,

      raw_data
    )
    VALUES (
      $1,$2,$3,$4,
      $5,$6,$7,$8,
      $9,$10,$11,
      $12,$13,$14,$15,$16,
      $17,$18,$19,$20,$21,
      $22,
      $23,$24,
      $25,$26,$27,
      $28,
      $29::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      code = EXCLUDED.code,
      created_at_text = EXCLUDED.created_at_text,
      updated_at_text = EXCLUDED.updated_at_text,

      employee_id = EXCLUDED.employee_id,
      employee_name = EXCLUDED.employee_name,
      nhan_vien_thuc_hien = EXCLUDED.nhan_vien_thuc_hien,
      mi = EXCLUDED.mi,

      khu_vuc = EXCLUDED.khu_vuc,
      line = EXCLUDED.line,
      may = EXCLUDED.may,

      ten_de_xuat = EXCLUDED.ten_de_xuat,
      van_de = EXCLUDED.van_de,
      y_tuong = EXCLUDED.y_tuong,
      loi_ich = EXCLUDED.loi_ich,
      chi_phi = EXCLUDED.chi_phi,

      problem_photo = EXCLUDED.problem_photo,
      idea_photo = EXCLUDED.idea_photo,
      problem_photos = EXCLUDED.problem_photos,
      idea_photos = EXCLUDED.idea_photos,
      result_photos = EXCLUDED.result_photos,

      status = EXCLUDED.status,

      confirmed_by = EXCLUDED.confirmed_by,
      confirmed_at = EXCLUDED.confirmed_at,

      approved_by = EXCLUDED.approved_by,
      approved_at = EXCLUDED.approved_at,
      approve_comment = EXCLUDED.approve_comment,

      file_name = EXCLUDED.file_name,

      raw_data = EXCLUDED.raw_data
    `,
    [
      x.id,
      x.code,
      x.createdAt,
      x.updatedAt,

      x.employeeId,
      x.employeeName,
      x.nhanVienThucHien,
      x.mi,

      x.khuVuc,
      x.line,
      x.may,

      x.tenDeXuat,
      x.vanDe,
      x.yTuong,
      x.loiIch,
      x.chiPhi,

      x.problemPhoto,
      x.ideaPhoto,
      x.problemPhotos,
      x.ideaPhotos,
      x.resultPhotos,

      x.status,

      x.confirmedBy,
      x.confirmedAt,

      x.approvedBy,
      x.approvedAt,
      x.approveComment,

      x.fileName,

      JSON.stringify(x.rawData || {}),
    ]
  );
}

async function replaceAllPgImprovements(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeImprovement)
    .filter((x) => x.id)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM improvements");

    for (const row of list) {
      await upsertPgImprovement(row, client);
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
async function readImprovements() {
  const mode = getImprovementStorageMode();

  if (mode === "postgres") {
    return readPgImprovements();
  }

  return readLegacyImprovements();
}

async function writeImprovements(rows) {
  const mode = getImprovementStorageMode();

  if (mode === "excel") {
    writeLegacyImprovements(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyImprovements(rows);
    await replaceAllPgImprovements(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgImprovements(rows);

    if (shouldMirrorXlsx()) {
      writeLegacyImprovements(rows);
    }

    return true;
  }

  throw new Error(`IMPROVEMENT_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const rows = readLegacyImprovements();
  return replaceAllPgImprovements(rows);
}

module.exports = {
  IMPROVEMENTS_XLSX,
  SHEET,

  readImprovements,
  writeImprovements,

  readLegacyImprovements,
  readPgImprovements,

  migrateLegacyToPg,

  normalizeImprovement,
  normalizeForOutput,
  normalizeDateTimeText,
};