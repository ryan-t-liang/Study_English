import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createPool } from "./db.ts";

const pool = createPool();
const here = dirname(fileURLToPath(import.meta.url));
try {
  await pool.query("CREATE SCHEMA IF NOT EXISTS time_tracker");
  await pool.query(`CREATE TABLE IF NOT EXISTS time_tracker.schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
  )`);
  const migrationDir = join(here, "../migrations");
  const names = (await readdir(migrationDir))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  const existing = await pool.query(
    "SELECT name FROM time_tracker.schema_migrations",
  );
  const applied = new Set(existing.rows.map((row) => row.name as string));
  if (!applied.has("0001_time_tracker.sql")) {
    const baseline = await pool.query(
      "SELECT to_regclass('time_tracker.users') AS users_table",
    );
    if (baseline.rows[0].users_table) {
      await pool.query(
        "INSERT INTO time_tracker.schema_migrations(name) VALUES($1)",
        ["0001_time_tracker.sql"],
      );
      applied.add("0001_time_tracker.sql");
      console.log("Baselined existing migration 0001_time_tracker.sql");
    }
  }
  for (const name of names) {
    if (applied.has(name)) continue;
    const source = await readFile(join(migrationDir, name), "utf8");
    const sql = source
      .replace(/^\s*BEGIN\s*;/i, "")
      .replace(/COMMIT\s*;\s*$/i, "");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        "INSERT INTO time_tracker.schema_migrations(name) VALUES($1)",
        [name],
      );
      await client.query("COMMIT");
      console.log(`Applied time tracker migration ${name}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
