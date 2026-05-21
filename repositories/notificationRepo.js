// repositories/notificationRepo.js
const fs = require("fs");
const path = require("path");
const dayjs = require("dayjs");
const { v4: uuidv4 } = require("uuid");
const { query, tx } = require("../config/db");

const NOTIFICATIONS_FILE = path.join(
  __dirname,
  "..",
  "data",
  "REPORT",
  "report_notifications.json"
);

function getStorageMode() {
  return String(process.env.STORAGE_MODE || "excel").trim().toLowerCase();
}

function readJsonFileSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, "utf8");
    const parsed = raw ? JSON.parse(raw) : fallback;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonFileSafe(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    console.error("[notificationRepo] writeJsonFileSafe error:", e);
    return false;
  }
}

function normalizeNotification(n) {
  return {
    id: String(n?.id || uuidv4()),
    userId: String(n?.userId || n?.user_id || "").trim(),
    title: String(n?.title || "Thông báo"),
    body: String(n?.body || ""),
    meta: n?.meta && typeof n.meta === "object" ? n.meta : {},
    createdAt: String(n?.createdAt || n?.created_at || dayjs().format("YYYY-MM-DD HH:mm:ss")),
    read: !!(n?.read || n?.is_read),
  };
}

function readLegacyNotifications() {
  const arr = readJsonFileSafe(NOTIFICATIONS_FILE, []);
  return (Array.isArray(arr) ? arr : [])
    .map(normalizeNotification)
    .filter((n) => n.userId);
}

function writeLegacyNotifications(list) {
  const trimmed = list.length > 2000 ? list.slice(list.length - 2000) : list;
  return writeJsonFileSafe(NOTIFICATIONS_FILE, trimmed);
}

async function insertPgNotification(n, client) {
  const row = normalizeNotification(n);
  if (!row.userId) return null;

  const db = client || { query };

  await db.query(
    `
    INSERT INTO app_notifications (
      id,
      user_id,
      title,
      body,
      meta,
      is_read,
      created_at
    )
    VALUES (
      $1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now())
    )
    ON CONFLICT (id) DO UPDATE SET
      user_id = EXCLUDED.user_id,
      title = EXCLUDED.title,
      body = EXCLUDED.body,
      meta = EXCLUDED.meta,
      is_read = EXCLUDED.is_read
    `,
    [
      row.id,
      row.userId,
      row.title,
      row.body,
      JSON.stringify(row.meta || {}),
      !!row.read,
      row.createdAt || null,
    ]
  );

  return row;
}

async function getPgNotificationsForUser(userId, { limit = 50 } = {}) {
  const uid = String(userId || "").trim();
  const lim = Math.max(1, Math.min(1000, Number(limit) || 50));

  if (!uid) return [];

  const rs = await query(
    `
    SELECT
      id,
      user_id AS "userId",
      title,
      body,
      meta,
      is_read AS read,
      to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI:SS') AS "createdAt"
    FROM app_notifications
    WHERE user_id = $1
    ORDER BY created_at DESC
    LIMIT $2
    `,
    [uid, lim]
  );

  return rs.rows.map(normalizeNotification);
}

async function markPgNotificationsReadForUser(userId, { ids = [], all = false } = {}) {
  const uid = String(userId || "").trim();
  if (!uid) return false;

  if (all) {
    await query(
      `
      UPDATE app_notifications
      SET is_read = TRUE
      WHERE user_id = $1 AND is_read = FALSE
      `,
      [uid]
    );
    return true;
  }

  const cleanIds = (Array.isArray(ids) ? ids : [])
    .map(String)
    .map((x) => x.trim())
    .filter(Boolean);

  if (!cleanIds.length) return false;

  await query(
    `
    UPDATE app_notifications
    SET is_read = TRUE
    WHERE user_id = $1 AND id = ANY($2::text[])
    `,
    [uid, cleanIds]
  );

  return true;
}

async function replaceAllPgFromLegacy() {
  const list = readLegacyNotifications();

  await tx(async (client) => {
    await client.query("DELETE FROM app_notifications");

    for (const n of list) {
      await insertPgNotification(n, client);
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
async function addNotificationRecord(userId, notif = {}) {
  try {
    const row = normalizeNotification({
      id: uuidv4(),
      userId: String(userId || "").trim(),
      title: notif?.title || "Thông báo",
      body: notif?.body || "",
      meta: notif?.meta || {},
      createdAt: dayjs().format("YYYY-MM-DD HH:mm:ss"),
      read: false,
    });

    if (!row.userId) return null;

    const mode = getStorageMode();

    if (mode === "excel") {
      const list = readLegacyNotifications();
      list.push(row);
      writeLegacyNotifications(list);
      return row;
    }

    if (mode === "dual") {
      const list = readLegacyNotifications();
      list.push(row);
      writeLegacyNotifications(list);
      await insertPgNotification(row);
      return row;
    }

    if (mode === "postgres") {
      await insertPgNotification(row);
      return row;
    }

    throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
  } catch (e) {
    console.error("[notificationRepo] addNotificationRecord error:", e);
    return null;
  }
}

async function getNotificationsForUser(userId, { limit = 50 } = {}) {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return getPgNotificationsForUser(userId, { limit });
  }

  const uid = String(userId || "");
  return readLegacyNotifications()
    .filter((n) => String(n.userId) === uid)
    .sort((a, b) => {
      const ta = dayjs(String(a.createdAt || "")).valueOf() || 0;
      const tb = dayjs(String(b.createdAt || "")).valueOf() || 0;
      return tb - ta;
    })
    .slice(0, Math.max(1, Number(limit) || 50));
}

async function getUnreadCountForUser(userId) {
  const list = await getNotificationsForUser(userId, { limit: 1000 });
  return list.filter((n) => !n.read).length;
}

async function markNotificationsReadForUser(userId, { ids = [], all = false } = {}) {
  const mode = getStorageMode();
  const uid = String(userId || "");

  if (mode === "excel" || mode === "dual") {
    const idSet = new Set((Array.isArray(ids) ? ids : []).map(String));
    const list = readLegacyNotifications();

    let changed = false;

    list.forEach((n) => {
      if (String(n.userId) !== uid) return;

      if (all || idSet.has(String(n.id))) {
        if (!n.read) {
          n.read = true;
          changed = true;
        }
      }
    });

    if (changed) writeLegacyNotifications(list);
  }

  if (mode === "dual" || mode === "postgres") {
    await markPgNotificationsReadForUser(userId, { ids, all });
  }

  return true;
}

async function migrateLegacyToPg() {
  return replaceAllPgFromLegacy();
}

module.exports = {
  NOTIFICATIONS_FILE,
  readJsonFileSafe,
  writeJsonFileSafe,
  addNotificationRecord,
  getNotificationsForUser,
  getUnreadCountForUser,
  markNotificationsReadForUser,
  migrateLegacyToPg,
};