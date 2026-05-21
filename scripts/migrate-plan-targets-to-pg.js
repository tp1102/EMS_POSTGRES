// scripts/migrate-plan-targets-to-pg.js
require("dotenv").config();

const { migrateLegacyToPg } = require("../repositories/planTargetRepo");
const { pool } = require("../config/db");

async function main() {
  console.log("[MIGRATE PLAN] Bắt đầu migrate data/plan_targets.json sang PostgreSQL...");

  const result = await migrateLegacyToPg();

  console.log("[MIGRATE PLAN] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE PLAN] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });