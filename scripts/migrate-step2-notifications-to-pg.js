// scripts/migrate-step2-notifications-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");

const pushRepo = require("../repositories/pushSubscriptionRepo");
const notificationRepo = require("../repositories/notificationRepo");
const shiftReminderRepo = require("../repositories/shiftReminderRepo");

async function main() {
  console.log("[MIGRATE STEP 2] Bắt đầu migrate Push + Notifications + Shift Reminders...");

  const pushResult = await pushRepo.migrateLegacyToPg();
  console.log("[MIGRATE STEP 2] Push subscriptions:", pushResult);

  const notificationResult = await notificationRepo.migrateLegacyToPg();
  console.log("[MIGRATE STEP 2] App notifications:", notificationResult);

  const reminderResult = await shiftReminderRepo.migrateLegacyToPg();
  console.log("[MIGRATE STEP 2] Shift reminders:", reminderResult);

  console.log("[MIGRATE STEP 2] Hoàn tất.");
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 2] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });