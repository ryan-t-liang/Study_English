import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createPool } from "./db.ts";

const pool = createPool();
const here = dirname(fileURLToPath(import.meta.url));
const sql = await readFile(
  join(here, "../migrations/0001_time_tracker.sql"),
  "utf8",
);
try {
  await pool.query(sql);
  console.log("Applied time tracker migration 0001");
} finally {
  await pool.end();
}
