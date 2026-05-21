// scripts/migrate-step7-handovers-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const handoverRepo = require("../repositories/handoverRepo");

async function main() {
  console.log("[MIGRATE STEP 7] Bắt đầu migrate handovers.xlsx sang PostgreSQL...");

  const result = await handoverRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 7] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 7] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });