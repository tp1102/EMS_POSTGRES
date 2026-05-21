// scripts/migrate-step17-legacy-cleanup-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const repo = require("../repositories/legacyCleanupRepo");

async function main() {
  console.log("[MIGRATE STEP 17] Bắt đầu migrate legacy Excel còn lại sang PostgreSQL...");

  const result = await repo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 17] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 17] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });