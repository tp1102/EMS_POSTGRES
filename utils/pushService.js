// utils/pushService.js
const webpush = require("web-push");
const {
  getSubscriptionsForUser,
  removeSubscription,
} = require("../repositories/pushSubscriptionRepo");

let _webpushReady = false;

function ensureWebpush() {
  if (_webpushReady) return true;

  const publicKey = process.env.VAPID_PUBLIC;
  const privateKey = process.env.VAPID_PRIVATE;
  const subject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

  if (!publicKey || !privateKey) {
    console.warn("[pushService] Thiếu VAPID_PUBLIC hoặc VAPID_PRIVATE trong .env");
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  _webpushReady = true;
  return true;
}

function normalizePayload(payloadOrTitle, body) {
  if (payloadOrTitle && typeof payloadOrTitle === "object") {
    return {
      icon: "/public/icons/ems-logo.png",
      badge: "/public/icons/ems-logo.png",
      ...payloadOrTitle,
    };
  }

  return {
    title: String(payloadOrTitle || "Thông báo"),
    body: String(body || ""),
    icon: "/public/icons/ems-logo.png",
    badge: "/public/icons/ems-logo.png",
  };
}

async function sendPushToUser(userId, payloadOrTitle, body) {
  try {
    const uid = String(userId || "").trim();
    if (!uid) return { ok: false, reason: "missing_user_id" };

    if (!ensureWebpush()) {
      return { ok: false, reason: "missing_vapid" };
    }

    const subs = await getSubscriptionsForUser(uid);
    if (!subs.length) {
      return { ok: false, reason: "no_subs" };
    }

    const payload = JSON.stringify(normalizePayload(payloadOrTitle, body));

    let sent = 0;
    let expired = 0;

    for (const sub of subs) {
      try {
        await webpush.sendNotification(sub, payload);
        sent++;
      } catch (err) {
        const code = err?.statusCode;

        if (code === 404 || code === 410) {
          expired++;
          console.log("[pushService] Xoá subscription hết hạn:", sub.endpoint);
          await removeSubscription(uid, sub.endpoint);
        } else {
          console.error("[pushService] PUSH ERROR:", err);
        }
      }
    }

    return {
      ok: true,
      sent,
      expired,
    };
  } catch (e) {
    console.error("[pushService] sendPushToUser error:", e);
    return {
      ok: false,
      reason: e.message,
    };
  }
}

module.exports = {
  sendPushToUser,
};