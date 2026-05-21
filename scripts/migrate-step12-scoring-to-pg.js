// scripts/migrate-step12-scoring-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const scoringRepo = require("../repositories/scoringRepo");

async function main() {
  console.log("[MIGRATE STEP 12] Bắt đầu migrate EMS_DATA.xlsx / SCORING sang PostgreSQL...");

  const result = await scoringRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 12] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 12] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });