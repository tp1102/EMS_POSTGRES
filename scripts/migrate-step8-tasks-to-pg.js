// scripts/migrate-step8-tasks-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const taskRepo = require("../repositories/taskRepo");

async function main() {
  console.log("[MIGRATE STEP 8] Bắt đầu migrate tasks.xlsx sang PostgreSQL...");

  const result = await taskRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 8] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 8] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });