import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "./db.js";

const dir = resolve("migrations");
const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
for (const file of files) {
  const exists = await pool.query("SELECT to_regclass('lingua_lab.migrations') AS table_name");
  if (exists.rows[0]?.table_name) {
    const applied = await pool.query("SELECT 1 FROM lingua_lab.migrations WHERE id=$1", [file]);
    if (applied.rowCount) continue;
  }
  const sql = await readFile(resolve(dir, file), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("INSERT INTO lingua_lab.migrations(id) VALUES($1) ON CONFLICT DO NOTHING", [file]);
    await client.query("COMMIT");
    console.log(`Applied ${file}`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
await pool.end();
