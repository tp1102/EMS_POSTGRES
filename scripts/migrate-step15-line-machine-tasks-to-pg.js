// scripts/migrate-step15-line-machine-tasks-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const repo = require("../repositories/lineMachineTaskRepo");

async function main() {
  console.log("[MIGRATE STEP 15] Bắt đầu migrate Checklist/TODO theo máy sang PostgreSQL...");

  const result = await repo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 15] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 15] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });