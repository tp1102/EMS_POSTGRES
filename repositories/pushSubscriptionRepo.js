// repositories/pushSubscriptionRepo.js
const fs = require("fs");
const path = require("path");
const { query, tx } = require("../config/db");

const PUSH_FILE = path.join(__dirname, "..", "data", "push_subs.json");

function getStorageMode() {
  return String(process.env.STORAGE_MODE || "excel").trim().toLowerCase();
}

function normalizeSub(sub) {
  if (!sub || typeof sub !== "object") return null;
  if (!sub.endpoint) return null;

  return {
    endpoint: String(sub.endpoint),
    expirationTime: sub.expirationTime ?? null,
    keys: {
      p256dh: String(sub?.keys?.p256dh || ""),
      auth: String(sub?.keys?.auth || ""),
    },
  };
}

function dedupSubs(subs) {
  const map = new Map();

  (Array.isArray(subs) ? subs : []).forEach((s) => {
    const n = normalizeSub(s);
    if (n?.endpoint) map.set(n.endpoint, n);
  });

  return Array.from(map.values());
}

// =======================
// Legacy JSON
// =======================
function readLegacyPushFile() {
  try {
    if (!fs.existsSync(PUSH_FILE)) return [];

    const raw = fs.readFileSync(PUSH_FILE, "utf8");
    const arr = JSON.parse(raw || "[]");

    if (!Array.isArray(arr)) return [];

    return arr.map((entry) => {
      const userId = String(entry?.userId || "").trim();
      let subs = Array.isArray(entry?.subs) ? entry.subs : [];

      // hỗ trợ format cũ: { userId, sub }
      if (entry?.sub) subs.push(entry.sub);

      return {
        userId,
        subs: dedupSubs(subs),
      };
    }).filter((x) => x.userId);
  } catch (e) {
    console.error("[pushSubscriptionRepo] readLegacyPushFile error:", e);
    return [];
  }
}

function writeLegacyPushFile(list) {
  fs.mkdirSync(path.dirname(PUSH_FILE), { recursive: true });
  const tmp = PUSH_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list || [], null, 2), "utf8");
  fs.renameSync(tmp, PUSH_FILE);
}

function getLegacySubsForUser(userId) {
  const uid = String(userId || "").trim();
  const list = readLegacyPushFile();
  const entry = list.find((x) => String(x.userId) === uid);
  return entry?.subs || [];
}

function saveLegacySubscription(userId, sub) {
  const uid = String(userId || "").trim();
  const n = normalizeSub(sub);
  if (!uid || !n) return false;

  const list = readLegacyPushFile();
  let entry = list.find((x) => String(x.userId) === uid);

  if (!entry) {
    entry = { userId: uid, subs: [] };
    list.push(entry);
  }

  entry.subs = dedupSubs([
    ...(Array.isArray(entry.subs) ? entry.subs : []),
    n,
  ]);

  writeLegacyPushFile(list);
  return true;
}

function removeLegacySubscription(userId, endpoint) {
  const uid = String(userId || "").trim();
  const ep = String(endpoint || "").trim();
  if (!uid || !ep) return false;

  const list = readLegacyPushFile();
  const entry = list.find((x) => String(x.userId) === uid);

  if (!entry) return false;

  entry.subs = (Array.isArray(entry.subs) ? entry.subs : [])
    .filter((s) => String(s.endpoint || "") !== ep);

  writeLegacyPushFile(list);
  return true;
}

// =======================
// PostgreSQL
// =======================
async function getPgSubsForUser(userId) {
  const uid = String(userId || "").trim();
  if (!uid) return [];

  const rs = await query(
    `
    SELECT subscription
    FROM push_subscriptions
    WHERE user_id = $1
    ORDER BY updated_at DESC
    `,
    [uid]
  );

  return rs.rows
    .map((r) => r.subscription)
    .map(normalizeSub)
    .filter(Boolean);
}

async function upsertPgSubscription(userId, sub, client) {
  const uid = String(userId || "").trim();
  const n = normalizeSub(sub);
  if (!uid || !n) return false;

  const db = client || { query };

  await db.query(
    `
    INSERT INTO push_subscriptions (
      user_id,
      endpoint,
      p256dh,
      auth,
      subscription,
      updated_at
    )
    VALUES ($1, $2, $3, $4, $5, now())
    ON CONFLICT (endpoint) DO UPDATE SET
      user_id = EXCLUDED.user_id,
      p256dh = EXCLUDED.p256dh,
      auth = EXCLUDED.auth,
      subscription = EXCLUDED.subscription,
      updated_at = now()
    `,
    [
      uid,
      n.endpoint,
      n.keys.p256dh,
      n.keys.auth,
      JSON.stringify(n),
    ]
  );

  return true;
}

async function removePgSubscription(userId, endpoint) {
  const uid = String(userId || "").trim();
  const ep = String(endpoint || "").trim();

  if (!uid || !ep) return false;

  await query(
    `
    DELETE FROM push_subscriptions
    WHERE user_id = $1 AND endpoint = $2
    `,
    [uid, ep]
  );

  return true;
}

async function replaceAllPgFromLegacy() {
  const list = readLegacyPushFile();

  await tx(async (client) => {
    await client.query("DELETE FROM push_subscriptions");

    for (const entry of list) {
      const userId = String(entry.userId || "").trim();
      const subs = Array.isArray(entry.subs) ? entry.subs : [];

      for (const sub of subs) {
        await upsertPgSubscription(userId, sub, client);
      }
    }
  });

  return {
    ok: true,
    users: list.length,
    subscriptions: list.reduce((sum, x) => sum + (x.subs?.length || 0), 0),
  };
}

// =======================
// Public API
// =======================
async function getSubscriptionsForUser(userId) {
  const mode = getStorageMode();

  if (mode === "postgres") {
    return getPgSubsForUser(userId);
  }

  return getLegacySubsForUser(userId);
}

async function saveSubscription(userId, sub) {
  const mode = getStorageMode();

  if (mode === "excel") {
    return saveLegacySubscription(userId, sub);
  }

  if (mode === "dual") {
    saveLegacySubscription(userId, sub);
    return upsertPgSubscription(userId, sub);
  }

  if (mode === "postgres") {
    return upsertPgSubscription(userId, sub);
  }

  throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
}

async function removeSubscription(userId, endpoint) {
  const mode = getStorageMode();

  if (mode === "excel") {
    return removeLegacySubscription(userId, endpoint);
  }

  if (mode === "dual") {
    removeLegacySubscription(userId, endpoint);
    return removePgSubscription(userId, endpoint);
  }

  if (mode === "postgres") {
    return removePgSubscription(userId, endpoint);
  }

  throw new Error(`STORAGE_MODE không hợp lệ: ${mode}`);
}

async function migrateLegacyToPg() {
  return replaceAllPgFromLegacy();
}

module.exports = {
  PUSH_FILE,
  readLegacyPushFile,
  getSubscriptionsForUser,
  saveSubscription,
  removeSubscription,
  migrateLegacyToPg,
};