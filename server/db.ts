import pg from "pg";
import { readFileSync } from "node:fs";

const { Pool } = pg;

export function createPool() {
  let connectionString = process.env.DATABASE_URL;
  if (!connectionString && process.env.DATABASE_PASSWORD_FILE) {
    const password = encodeURIComponent(readFileSync(process.env.DATABASE_PASSWORD_FILE, "utf8").trim());
    const host = process.env.DATABASE_HOST ?? "postgres";
    const port = process.env.DATABASE_PORT ?? "5432";
    const user = encodeURIComponent(process.env.DATABASE_USER ?? "projectai");
    const database = encodeURIComponent(process.env.DATABASE_NAME ?? "projectai_slim_uat");
    connectionString = `postgresql://${user}:${password}@${host}:${port}/${database}`;
  }
  if (!connectionString)
    throw new Error(
      "DATABASE_URL is required; database fallback is intentionally disabled",
    );
  return new Pool({
    connectionString,
    max: 10,
    statement_timeout: 10_000,
    application_name: "desktop-time-tracker-api",
  });
}

export type DbPool = ReturnType<typeof createPool>;
