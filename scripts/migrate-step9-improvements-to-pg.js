// scripts/migrate-step9-improvements-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const improvementRepo = require("../repositories/improvementRepo");

async function main() {
  console.log("[MIGRATE STEP 9] Bắt đầu migrate improvements.xlsx sang PostgreSQL...");

  const result = await improvementRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 9] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 9] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });