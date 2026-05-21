// scripts/migrate-step5-shifts-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const shiftRepo = require("../repositories/shiftRepo");

async function main() {
  console.log("[MIGRATE STEP 5] Bắt đầu migrate shifts.xlsx sang PostgreSQL...");

  const result = await shiftRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 5] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 5] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });