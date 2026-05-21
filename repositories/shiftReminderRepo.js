// repositories/shiftReminderRepo.js
const fs = require("fs");
const path = require("path");
const { query, tx } = require("../config/db");

const REMINDER_FILE = path.join(__dirname, "..", "data", "shift_reminders.json");

function getStorageMode() {
  return String(process.env.STORAGE_MODE || "excel").trim().toLowerCase();
}

function normalizeDate(v) {
  const s = String(v || "").trim();
  if (!s) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) return "";

  return d.toISOString().slice(0, 10);
}

function normalizeRow(row) {
  return {
    employeeId: String(row?.employeeId || "").trim(),
    date: normalizeDate(row?.date),
    shiftId: String(row?.shiftId || row?.shiftName || "").trim(),
  };
}

// =====================
// Legacy JSON
// =====================
function readLegacyReminderLog() {
  try {
    if (!fs.existsSync(REMINDER_FILE)) return [];

    const raw = fs.readFileSync(REMINDER_FILE, "utf8");
    const arr = JSON.parse(raw || "[]");

    return (Array.isArray(arr) ? arr : [])
      .map(normalizeRow)
      .filter((x) => x.employeeId && x.date && x.shiftId);
  } catch {
    return [];
  }
}

function writeLegacyReminderLog(list) {
  fs.mkdirSync(path.dirname(REMINDER_FILE), { recursive: true });

  const clean = [];
  const seen = new Set();

  (Array.isArray(list) ? list : [])
    .map(normalizeRow)
    .filter((x) => x.employeeId && x.date && x.shiftId)
    .forEach((x) => {
      const key = `${x.employeeId}||${x.date}||${x.shiftId}`;
      if (seen.has(key)) return;
      seen.add(key);
      clean.push(x);
    });

  const tmp = REMINDER_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), "utf8");
  fs.renameSync(tmp, REMINDER_FILE);
}

// =====================
// PostgreSQL
// =====================
async function readPgReminderLog() {
  const rs = await query(`
    SELECT
      employee_id AS "employeeId",
      to_char(date, 'YYYY-MM-DD') AS date,
      shift_id AS "shiftId"
    FROM shift_reminder_logs
    ORDER BY date DESC, created_at DESC
  `);

  return rs.rows.map(normalizeRow);
}

async function replaceAllPgReminderLog(list) {
  const rows = (Array.isArray(list) ? list : [])
    .map(normalizeRow)
    .filter((x) => x.employeeId && x.date && x.shiftId);

  await tx(async (client) => {
    await client.query("DELETE FROM shift_reminder_logs");

    for (const r of rows) {
      await client.query(
        `
        INSERT INTO shift_reminder_logs (
          employee_id,
          date,
          shift_id
        )
        VALUES ($1, $2, $3)
        ON CONFLICT (employee_id, date, shift_id) DO NOTHING
        `,
        [r.employeeId, r.date, r.shiftId]
      );
    }
  });

  return {
    ok: true,
    count: rows.length,
  };
}

// =====================
// Public API
// =====================
async function loadReminderLog() {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return readPgReminderLog();
  }

  return readLegacyReminderLog();
}

async function saveReminderLog(list) {
  const mode = getStorageMode();

  if (mode === "excel") {
    writeLegacyReminderLog(list);
    return true;
  }

  if (mode === "dual") {
    writeLegacyReminderLog(list);
    await replaceAllPgReminderLog(list);
    return true;
  }

  if (mode === "postgres") {
    await replaceAllPgReminderLog(list);
    return true;
  }

  throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  const list = readLegacyReminderLog();
  return replaceAllPgReminderLog(list);
}

module.exports = {
  REMINDER_FILE,
  loadReminderLog,
  saveReminderLog,
  migrateLegacyToPg,
};