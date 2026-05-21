// scripts/migrate-step11-follow-job-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const followJobRepo = require("../repositories/followJobRepo");

async function main() {
  console.log("[MIGRATE STEP 11] Bắt đầu migrate Follow_Job.xlsx sang PostgreSQL...");

  const result = await followJobRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 11] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 11] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });