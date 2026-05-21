// scripts/migrate-step16-pm-pr-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const repo = require("../repositories/pmPrRepo");

async function main() {
  console.log("[MIGRATE STEP 16] Bắt đầu migrate PM Report sang PostgreSQL...");
  const pm = await repo.migratePmLegacyToPg();
  console.log("[MIGRATE STEP 16] PM Report:", pm);

  console.log("[MIGRATE STEP 16] Bắt đầu migrate PR Tracking sang PostgreSQL...");
  const pr = await repo.migratePrLegacyToPg();
  console.log("[MIGRATE STEP 16] PR Tracking:", pr);

  console.log("[MIGRATE STEP 16] Hoàn tất.");
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 16] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });