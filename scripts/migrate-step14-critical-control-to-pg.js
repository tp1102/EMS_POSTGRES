// scripts/migrate-step14-critical-control-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const criticalRepo = require("../repositories/criticalControlRepo");

async function main() {
  console.log("[MIGRATE STEP 14] Bắt đầu migrate Critical Control sang PostgreSQL...");

  const result = await criticalRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 14] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 14] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });