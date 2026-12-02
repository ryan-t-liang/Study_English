import pg from "pg";

const { Pool } = pg;

export function createPool() {
  const connectionString = process.env.DATABASE_URL;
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
