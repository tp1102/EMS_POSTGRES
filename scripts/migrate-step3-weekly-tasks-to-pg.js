// scripts/migrate-step3-weekly-tasks-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const weeklyTaskRepo = require("../repositories/weeklyTaskRepo");

async function main() {
  console.log("[MIGRATE STEP 3] Bắt đầu migrate weekly_tasks.xlsx sang PostgreSQL...");

  const result = await weeklyTaskRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 3] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 3] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });