// scripts/migrate-step4-users-to-pg.js
require("dotenv").config();

const { pool } = require("../config/db");
const userRepo = require("../repositories/userRepo");

async function main() {
  console.log("[MIGRATE STEP 4] Bắt đầu migrate users.xlsx sang PostgreSQL...");

  const result = await userRepo.migrateLegacyToPg();

  console.log("[MIGRATE STEP 4] Hoàn tất:", result);
}

main()
  .catch((err) => {
    console.error("[MIGRATE STEP 4] Lỗi:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });