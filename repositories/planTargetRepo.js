// repositories/planTargetRepo.js
const fs = require("fs");
const path = require("path");
const { query, tx } = require("../config/db");

const DB_FILE = path.join(__dirname, "..", "data", "plan_targets.json");

function getStorageMode() {
  return String(process.env.STORAGE_MODE || "excel").trim().toLowerCase();
}

function toBool(v) {
  if (v === true) return true;
  if (v === false) return false;

  const s = String(v || "").trim().toLowerCase();
  return ["true", "1", "yes", "y", "done", "x"].includes(s);
}

function toIntOrNull(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

function toTextOrNull(v) {
  if (v === undefined || v === null) return null;
  const s = String(v);
  return s.trim() === "" ? null : s;
}

function toDateOrNull(v) {
  if (!v) return null;
  const s = String(v).trim();
  if (!s) return null;

  // giữ định dạng YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) return null;

  return d.toISOString().slice(0, 10);
}

function toTsOrNull(v) {
  if (!v) return null;
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString();
}

function formatTs(v) {
  if (!v) return null;
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString();
}

function formatDate(v) {
  if (!v) return null;

  if (typeof v === "string") {
    return v.slice(0, 10);
  }

  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function normalizeForDb(item) {
  const now = new Date().toISOString();

  return {
    id: String(item.id || "").trim(),
    level: String(item.level || "").trim(),

    year: toIntOrNull(item.year),
    quarter: toIntOrNull(item.quarter),
    month: toIntOrNull(item.month),
    isoYear: toIntOrNull(item.isoYear),
    isoWeek: toIntOrNull(item.isoWeek),
    date: toDateOrNull(item.date),

    area: toTextOrNull(item.area),
    line: toTextOrNull(item.line),
    parentId: toTextOrNull(item.parentId),

    title: String(item.title || "").trim(),
    metric: String(item.metric || ""),
    target: item.target === undefined || item.target === null ? "" : String(item.target),
    unit: String(item.unit || ""),
    note: String(item.note || ""),

    done: toBool(item.done),
    doneAt: toTsOrNull(item.doneAt),
    doneBy: toTextOrNull(item.doneBy),

    createdBy: toTextOrNull(item.createdBy),
    createdAt: toTsOrNull(item.createdAt) || now,
    updatedAt: toTsOrNull(item.updatedAt) || now,

    rawData: item || {},
  };
}

function normalizeFromDb(row) {
  return {
    id: row.id,
    level: row.level,

    year: row.year,
    quarter: row.quarter,
    month: row.month,
    isoYear: row.isoYear,
    isoWeek: row.isoWeek,
    date: formatDate(row.date),

    area: row.area,
    line: row.line,
    parentId: row.parentId,

    title: row.title,
    metric: row.metric || "",
    target: row.target || "",
    unit: row.unit || "",
    note: row.note || "",

    done: !!row.done,
    doneAt: formatTs(row.doneAt),
    doneBy: row.doneBy,

    createdBy: row.createdBy,
    createdAt: formatTs(row.createdAt),
    updatedAt: formatTs(row.updatedAt),
  };
}

// =========================
// Legacy JSON
// =========================
function readLegacyJson() {
  try {
    if (!fs.existsSync(DB_FILE)) return [];

    const raw = fs.readFileSync(DB_FILE, "utf8");
    const data = JSON.parse(raw || "[]");

    return Array.isArray(data) ? data : [];
  } catch (e) {
    console.error("[planTargetRepo] read plan_targets.json error:", e);
    return [];
  }
}

function writeLegacyJson(list) {
  const dir = path.dirname(DB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list || [], null, 2), "utf8");
  fs.renameSync(tmp, DB_FILE);
}

// =========================
// PostgreSQL
// =========================
async function readPg() {
  const rs = await query(`
    SELECT
      id,
      level,
      year,
      quarter,
      month,
      iso_year AS "isoYear",
      iso_week AS "isoWeek",
      date,
      area,
      line,
      parent_id AS "parentId",
      title,
      metric,
      target,
      unit,
      note,
      done,
      done_at AS "doneAt",
      done_by AS "doneBy",
      created_by AS "createdBy",
      created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM plan_targets
    ORDER BY
      year NULLS LAST,
      quarter NULLS LAST,
      month NULLS LAST,
      iso_year NULLS LAST,
      iso_week NULLS LAST,
      date NULLS LAST,
      created_at ASC
  `);

  return rs.rows.map(normalizeFromDb);
}

async function upsertPg(item, client) {
  const t = normalizeForDb(item);

  if (!t.id) {
    throw new Error("planTargetRepo.upsertPg: thiếu id");
  }

  if (!t.level) {
    throw new Error(`planTargetRepo.upsertPg: thiếu level cho id=${t.id}`);
  }

  if (!t.title) {
    throw new Error(`planTargetRepo.upsertPg: thiếu title cho id=${t.id}`);
  }

  await client.query(
    `
    INSERT INTO plan_targets (
      id,
      level,
      year,
      quarter,
      month,
      iso_year,
      iso_week,
      date,
      area,
      line,
      parent_id,
      title,
      metric,
      target,
      unit,
      note,
      done,
      done_at,
      done_by,
      created_by,
      created_at,
      updated_at,
      raw_data
    )
    VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13, $14, $15, $16,
      $17, $18, $19, $20, $21, $22, $23
    )
    ON CONFLICT (id) DO UPDATE SET
      level = EXCLUDED.level,
      year = EXCLUDED.year,
      quarter = EXCLUDED.quarter,
      month = EXCLUDED.month,
      iso_year = EXCLUDED.iso_year,
      iso_week = EXCLUDED.iso_week,
      date = EXCLUDED.date,
      area = EXCLUDED.area,
      line = EXCLUDED.line,
      parent_id = EXCLUDED.parent_id,
      title = EXCLUDED.title,
      metric = EXCLUDED.metric,
      target = EXCLUDED.target,
      unit = EXCLUDED.unit,
      note = EXCLUDED.note,
      done = EXCLUDED.done,
      done_at = EXCLUDED.done_at,
      done_by = EXCLUDED.done_by,
      created_by = EXCLUDED.created_by,
      updated_at = EXCLUDED.updated_at,
      raw_data = EXCLUDED.raw_data
    `,
    [
      t.id,
      t.level,
      t.year,
      t.quarter,
      t.month,
      t.isoYear,
      t.isoWeek,
      t.date,
      t.area,
      t.line,
      t.parentId,
      t.title,
      t.metric,
      t.target,
      t.unit,
      t.note,
      t.done,
      t.doneAt,
      t.doneBy,
      t.createdBy,
      t.createdAt,
      t.updatedAt,
      JSON.stringify(t.rawData),
    ]
  );
}

async function replaceAllPg(list) {
  await tx(async (client) => {
    await client.query("DELETE FROM plan_targets");

    for (const item of list || []) {
      await upsertPg(item, client);
    }
  });
}

// =========================
// Public API cho controller
// =========================
async function readDb() {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return readPg();
  }

  // excel hoặc dual: đọc file cũ để không đổi hành vi hiện tại
  return readLegacyJson();
}

async function writeDb(list) {
  const mode = getStorageMode();

  if (mode === "excel") {
    writeLegacyJson(list);
    return;
  }

  if (mode === "dual") {
    // ghi file cũ trước để hệ thống hiện tại vẫn an toàn
    writeLegacyJson(list);

    // sau đó đồng bộ PostgreSQL
    await replaceAllPg(list);
    return;
  }

  if (mode === "postgres") {
    await replaceAllPg(list);
    return;
  }

  throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const list = readLegacyJson();
  await replaceAllPg(list);
  return {
    ok: true,
    count: list.length,
  };
}

module.exports = {
  readDb,
  writeDb,
  readLegacyJson,
  readPg,
  replaceAllPg,
  migrateLegacyToPg,
};