// scripts/migrate-step6-checkins-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const checkinRepo = require("../repositories/checkinRepo");

async function main() {
  console.log("[MIGRATE STEP 6] Bắt đầu migrate checkins.xlsx sang PostgreSQL...");

  const result = await checkinRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 6] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 6] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });