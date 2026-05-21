// scripts/migrate-step13-line-reports-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const reportLineRepo = require("../repositories/reportLineRepo");

async function main() {
  console.log("[MIGRATE STEP 13] Bắt đầu migrate report-l*.xlsx sang PostgreSQL...");

  const result = await reportLineRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 13] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 13] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });