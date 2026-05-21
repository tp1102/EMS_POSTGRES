const webpush = require('web-push');
const fs = require("fs");
const path = require("path");

// LẤY KEY TỪ .env
require('dotenv').config();

const VAPID_PUBLIC = process.env.VAPID_PUBLIC;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE;

webpush.setVapidDetails(
  "mailto:test@example.com",
  VAPID_PUBLIC,
  VAPID_PRIVATE
);

const file = path.join(__dirname, "data", "push_subs.json");
const list = JSON.parse(fs.readFileSync(file));

const target = list.find(x => x.userId === 201001); // ⚠ ĐÚNG USER

if (!target) {
  console.log("Không tìm thấy user subscription");
  process.exit();
}

webpush.sendNotification(
  target.sub,
  JSON.stringify({
    title: "🔔 Test Push",
    body: "Push notification đang hoạt động!",
    icon: "/public/img/icon.png"
  })
).catch(err => console.error(err));
