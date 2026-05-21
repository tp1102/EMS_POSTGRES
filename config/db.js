// config/db.js
const { Pool } = require("pg");

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn("[DB] DATABASE_URL chưa được cấu hình. Nếu STORAGE_MODE=excel thì có thể bỏ qua.");
}

const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

async function query(text, params = []) {
  const start = Date.now();

  try {
    return await pool.query(text, params);
  } catch (err) {
    console.error("[PG ERROR]", {
      message: err.message,
      query: text,
      params,
    });
    throw err;
  } finally {
    const ms = Date.now() - start;
    if (ms > 1000) {
      console.warn("[PG SLOW QUERY]", { ms, query: text });
    }
  }
}

async function tx(fn) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (_) {}
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  query,
  tx,
};