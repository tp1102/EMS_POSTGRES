// repositories/userRepo.js
const path = require("path");
const dayjs = require("dayjs");

const { readSheet, writeSheet } = require("../utils/excel");
const { normalizeLines } = require("../utils/lines");
const { query, tx } = require("../config/db");

const USERS_XLSX = path.join(__dirname, "..", "data", "users.xlsx");
const SHEET = "users";

function getUserStorageMode() {
  return String(process.env.USER_STORAGE_MODE || process.env.STORAGE_MODE || "excel")
    .trim()
    .toLowerCase();
}

function shouldMirrorXlsx() {
  return String(process.env.USERS_MIRROR_XLSX ?? "1").trim() !== "0";
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function normalizeLinesStr(v) {
  return normalizeLines(v ?? "").join(",");
}

function normalizeImagePath(v) {
  const s = safeStr(v);
  if (!s) return "";
  return s.replace(/\\/g, "/");
}

function normalizeBool(v, fallback = true) {
  if (v === true) return true;
  if (v === false) return false;

  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return fallback;

  if (["true", "1", "yes", "y", "active", "on"].includes(s)) return true;
  if (["false", "0", "no", "n", "inactive", "off"].includes(s)) return false;

  return fallback;
}

function normalizeUser(row) {
  const now = dayjs().format("YYYY-MM-DD HH:mm:ss");

  const id = safeStr(row?.id);
  const username = safeStr(row?.username) || id;

  const personalImage =
    row?.["Personal Image"] !== undefined
      ? row["Personal Image"]
      : row?.personalImage !== undefined
        ? row.personalImage
        : row?.image;

  const linesRaw =
    row?.lines !== undefined
      ? row.lines
      : row?.line !== undefined
        ? row.line
        : "";

  return {
    id,
    username,

    // giữ tên field password để tương thích code cũ
    password: safeStr(row?.password ?? row?.password_legacy),

    fullName: safeStr(row?.fullName ?? row?.full_name ?? row?.name),
    role: safeStr(row?.role) || "employee",
    email: safeStr(row?.email),

    lines: normalizeLinesStr(linesRaw),

    "Personal Image": normalizeImagePath(personalImage),
    image: normalizeImagePath(row?.image || personalImage),

    isActive: normalizeBool(row?.isActive ?? row?.is_active, true),

    createdAt: safeStr(row?.createdAt ?? row?.created_at) || now,
    updatedAt: safeStr(row?.updatedAt ?? row?.updated_at) || now,

    rawData: row || {},
  };
}

function normalizeForOutput(row) {
  const raw =
    row?.rawData && typeof row.rawData === "object" && !Array.isArray(row.rawData)
      ? row.rawData
      : {};

  const n = normalizeUser({
    ...raw,
    ...row,
  });

  const out = {
    ...raw,

    id: n.id,
    username: n.username,
    password: n.password,

    role: n.role,
    fullName: n.fullName,
    lines: n.lines,
    email: n.email,

    "Personal Image": n["Personal Image"],
  };

  // Nếu file cũ có image thì giữ image, nếu không thì lấy Personal Image
  if (raw.image !== undefined || n.image) {
    out.image = n.image || n["Personal Image"];
  }

  if (raw.isActive !== undefined || raw.is_active !== undefined) {
    out.isActive = n.isActive;
  }

  return out;
}

// =========================
// Legacy Excel
// =========================
function readLegacyUsers() {
  try {
    return (readSheet(USERS_XLSX, SHEET) || [])
      .map(normalizeUser)
      .filter((u) => u.id)
      .map(normalizeForOutput);
  } catch (err) {
    console.error("[userRepo] readLegacyUsers error:", err);
    return [];
  }
}

function writeLegacyUsers(rows) {
  const out = (Array.isArray(rows) ? rows : [])
    .map(normalizeUser)
    .filter((u) => u.id)
    .map(normalizeForOutput);

  writeSheet(USERS_XLSX, SHEET, out);
}

// =========================
// PostgreSQL
// =========================
async function upsertPgUser(row, client) {
  const u = normalizeUser(row);
  if (!u.id) throw new Error("upsertPgUser: thiếu id");
  if (!u.username) throw new Error(`upsertPgUser: thiếu username cho id=${u.id}`);

  const db = client || { query };

  await db.query(
    `
    INSERT INTO users (
      id,
      username,
      password_legacy,
      full_name,
      role,
      email,
      lines,
      personal_image,
      is_active,
      created_at,
      updated_at,
      raw_data
    )
    VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9,
      COALESCE($10::timestamptz, now()),
      COALESCE($11::timestamptz, now()),
      $12::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      username = EXCLUDED.username,
      password_legacy = EXCLUDED.password_legacy,
      full_name = EXCLUDED.full_name,
      role = EXCLUDED.role,
      email = EXCLUDED.email,
      lines = EXCLUDED.lines,
      personal_image = EXCLUDED.personal_image,
      is_active = EXCLUDED.is_active,
      updated_at = now(),
      raw_data = EXCLUDED.raw_data
    `,
    [
      u.id,
      u.username,
      u.password,
      u.fullName,
      u.role,
      u.email,
      u.lines,
      u["Personal Image"],
      u.isActive,
      u.createdAt || null,
      u.updatedAt || null,
      JSON.stringify(u.rawData || {}),
    ]
  );

  await db.query(
    `
    DELETE FROM user_lines
    WHERE user_id = $1
    `,
    [u.id]
  );

  const lineArr = normalizeLines(u.lines);

  for (const line of lineArr) {
    await db.query(
      `
      INSERT INTO user_lines (user_id, line)
      VALUES ($1, $2)
      ON CONFLICT (user_id, line) DO NOTHING
      `,
      [u.id, line]
    );
  }

  return normalizeForOutput(u);
}

async function readPgUsers() {
  const rs = await query(`
    SELECT
      id,
      username,
      password_legacy AS password,
      full_name AS "fullName",
      role,
      email,
      lines,
      personal_image AS "Personal Image",
      is_active AS "isActive",
      to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS') AS "createdAt",
      to_char(updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt",
      raw_data AS "rawData"
    FROM users
    WHERE is_active = TRUE
    ORDER BY role, full_name, id
  `);

  return rs.rows.map(normalizeForOutput);
}

async function readPgUsersAll() {
  const rs = await query(`
    SELECT
      id,
      username,
      password_legacy AS password,
      full_name AS "fullName",
      role,
      email,
      lines,
      personal_image AS "Personal Image",
      is_active AS "isActive",
      to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS') AS "createdAt",
      to_char(updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt",
      raw_data AS "rawData"
    FROM users
    ORDER BY role, full_name, id
  `);

  return rs.rows.map(normalizeForOutput);
}

async function replaceAllPgUsers(rows) {
  const list = (Array.isArray(rows) ? rows : [])
    .map(normalizeUser)
    .filter((u) => u.id)
    .map(normalizeForOutput);

  await tx(async (client) => {
    await client.query("DELETE FROM user_lines");
    await client.query("DELETE FROM users");

    for (const row of list) {
      await upsertPgUser(row, client);
    }
  });

  return {
    ok: true,
    count: list.length,
  };
}

async function findPgUserByUsername(username) {
  const name = safeStr(username);
  if (!name) return null;

  const rs = await query(
    `
    SELECT
      id,
      username,
      password_legacy AS password,
      full_name AS "fullName",
      role,
      email,
      lines,
      personal_image AS "Personal Image",
      is_active AS "isActive",
      raw_data AS "rawData"
    FROM users
    WHERE LOWER(username) = LOWER($1)
      AND is_active = TRUE
    LIMIT 1
    `,
    [name]
  );

  return rs.rows[0] ? normalizeForOutput(rs.rows[0]) : null;
}

async function findPgUserById(id) {
  const uid = safeStr(id);
  if (!uid) return null;

  const rs = await query(
    `
    SELECT
      id,
      username,
      password_legacy AS password,
      full_name AS "fullName",
      role,
      email,
      lines,
      personal_image AS "Personal Image",
      is_active AS "isActive",
      raw_data AS "rawData"
    FROM users
    WHERE id = $1
      AND is_active = TRUE
    LIMIT 1
    `,
    [uid]
  );

  return rs.rows[0] ? normalizeForOutput(rs.rows[0]) : null;
}

// =========================
// Public API
// =========================
async function readUsers({ includeInactive = false } = {}) {
  const mode = getUserStorageMode();

  if (mode === "postgres") {
    return includeInactive ? readPgUsersAll() : readPgUsers();
  }

  // excel / dual: đọc Excel để giữ hành vi cũ
  return readLegacyUsers();
}

async function writeUsers(rows) {
  const mode = getUserStorageMode();

  if (mode === "excel") {
    writeLegacyUsers(rows);
    return true;
  }

  if (mode === "dual") {
    writeLegacyUsers(rows);
    await replaceAllPgUsers(rows);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgUsers(rows);

    // Quan trọng: nhiều module chưa migrate vẫn đọc users.xlsx trực tiếp
    if (shouldMirrorXlsx()) {
      writeLegacyUsers(rows);
    }

    return true;
  }

  throw new Error(`USER_STORAGE_MODE không hợp lệ: ${mode}`);
}

async function findUserByUsername(username) {
  const mode = getUserStorageMode();

  if (mode === "postgres") {
    return findPgUserByUsername(username);
  }

  const name = safeStr(username).toLowerCase();

  return readLegacyUsers().find(
    (u) => safeStr(u.username).toLowerCase() === name
  ) || null;
}

async function findUserById(id) {
  const mode = getUserStorageMode();

  if (mode === "postgres") {
    return findPgUserById(id);
  }

  const uid = safeStr(id);

  return readLegacyUsers().find(
    (u) => safeStr(u.id) === uid
  ) || null;
}

async function changePassword(userId, oldPassword, newPassword) {
  const rows = await readUsers({ includeInactive: true });
  const idx = rows.findIndex((u) => safeStr(u.id) === safeStr(userId));

  if (idx < 0) {
    return {
      ok: false,
      status: 404,
      error: "Không tìm thấy người dùng",
    };
  }

  const current = safeStr(rows[idx].password);
  const old = safeStr(oldPassword);

  if (current !== old) {
    return {
      ok: false,
      status: 403,
      error: "Mật khẩu cũ không đúng",
    };
  }

  rows[idx] = {
    ...rows[idx],
    password: safeStr(newPassword),
    updatedAt: dayjs().format("YYYY-MM-DD HH:mm:ss"),
  };

  await writeUsers(rows);

  return {
    ok: true,
  };
}

async function migrateLegacyToPg() {
  const rows = readLegacyUsers();
  return replaceAllPgUsers(rows);
}

module.exports = {
  USERS_XLSX,
  SHEET,

  readUsers,
  writeUsers,
  findUserByUsername,
  findUserById,
  changePassword,

  readLegacyUsers,
  readPgUsers,
  migrateLegacyToPg,

  normalizeUser,
  normalizeForOutput,
  normalizeLinesStr,
};