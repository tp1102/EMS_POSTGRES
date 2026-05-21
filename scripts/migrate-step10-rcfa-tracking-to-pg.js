// scripts/migrate-step10-rcfa-tracking-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const rcfaTrackingRepo = require("../repositories/rcfaTrackingRepo");

async function main() {
  console.log("[MIGRATE STEP 10] Bắt đầu migrate RCFA_Tracking.xlsx sang PostgreSQL...");

  const result = await rcfaTrackingRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 10] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 10] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });