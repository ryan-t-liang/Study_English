import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { createPool } from "./db.ts";

const userId = z.string().uuid().parse(process.argv[2]);
const label = z.string().trim().min(1).max(120).parse(process.argv[3] ?? "macOS device");
const token = `tt_${randomBytes(32).toString("base64url")}`;
const tokenHash = createHash("sha256").update(token).digest("hex");
const pool = createPool();
try {
  const result = await pool.query(
    `INSERT INTO time_tracker.device_tokens(user_id,token_hash,label)
     SELECT id,$2,$3 FROM time_tracker.users WHERE id=$1 RETURNING id`,
    [userId, tokenHash, label],
  );
  if (!result.rowCount) throw new Error("User not found");
  // This is intentionally the only time the bearer credential is emitted.
  process.stdout.write(`${token}\n`);
} finally {
  await pool.end();
}
