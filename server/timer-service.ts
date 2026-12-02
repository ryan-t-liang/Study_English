import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool | PoolClient, "query">;

async function startOrSwitchLocked(
  client: PoolClient,
  userId: string,
  taskId: string,
  switchedAt = new Date(),
) {
  const target = await client.query(
    `SELECT t.id, t.status, p.status AS project_status
       FROM time_tracker.tasks t
       JOIN time_tracker.projects p ON (p.id, p.owner_id) = (t.project_id, t.owner_id)
      WHERE t.id = $1 AND t.owner_id = $2 FOR UPDATE`,
    [taskId, userId],
  );
  if (!target.rowCount)
    throw Object.assign(new Error("Task not found"), { status: 404 });
  if (
    target.rows[0].status !== "open" ||
    target.rows[0].project_status !== "active"
  ) {
    throw Object.assign(
      new Error("Only open tasks in active projects can be started"),
      { status: 409 },
    );
  }
  const current = await getRunning(client, userId);
  if (current?.taskId === taskId) {
    return { running: current, switched: false, idempotent: true };
  }
  if (current) {
    await client.query(
      `UPDATE time_tracker.time_entries SET ended_at=$1, stop_reason='switch', updated_at=$1 WHERE id=$2 AND ended_at IS NULL`,
      [switchedAt, current.id],
    );
  }
  await client.query(
    `INSERT INTO time_tracker.time_entries(task_id,user_id,started_at) VALUES ($1,$2,$3)`,
    [taskId, userId, switchedAt],
  );
  return {
    running: await getRunning(client, userId),
    switched: Boolean(current),
    idempotent: false,
  };
}

export async function getRunning(db: Queryable, userId: string) {
  const result = await db.query(
    `
    SELECT e.id, e.task_id AS "taskId", e.started_at AS "startedAt",
           t.name AS "taskName", p.id AS "projectId", p.name AS "projectName", p.color
      FROM time_tracker.time_entries e
      JOIN time_tracker.tasks t ON (t.id, t.owner_id) = (e.task_id, e.user_id)
      JOIN time_tracker.projects p ON (p.id, p.owner_id) = (t.project_id, t.owner_id)
     WHERE e.user_id = $1 AND e.ended_at IS NULL`,
    [userId],
  );
  return result.rows[0] ?? null;
}

export async function startOrSwitch(
  pool: Pool,
  userId: string,
  taskId: string,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [userId],
    );
    const result = await startOrSwitchLocked(client, userId, taskId);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function createTask(
  pool: Pool,
  userId: string,
  input: {
    projectId: string;
    name: string;
    description?: string | null;
    start: boolean;
  },
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [userId],
    );
    const result = await client.query(
      `INSERT INTO time_tracker.tasks(project_id,owner_id,name,description)
       SELECT id,$1,$2,$3 FROM time_tracker.projects
        WHERE id=$4 AND owner_id=$1 AND status='active' RETURNING *`,
      [userId, input.name, input.description ?? null, input.projectId],
    );
    if (!result.rowCount)
      throw Object.assign(new Error("Project not found or archived"), {
        status: 404,
      });
    const timer = input.start
      ? await startOrSwitchLocked(client, userId, result.rows[0].id)
      : null;
    await client.query("COMMIT");
    return { task: result.rows[0], timer };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function stopTimer(
  pool: Pool,
  userId: string,
  reason: "manual" | "complete" = "manual",
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [userId],
    );
    const endedAt = new Date();
    const result = await client.query(
      `UPDATE time_tracker.time_entries SET ended_at=$1, stop_reason=$2, updated_at=$1 WHERE user_id=$3 AND ended_at IS NULL RETURNING *`,
      [endedAt, reason, userId],
    );
    await client.query("COMMIT");
    return result.rows[0] ?? null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function overlapSeconds(
  start: Date,
  end: Date | null,
  rangeStart: Date,
  rangeEnd: Date,
  now = new Date(),
) {
  const effectiveEnd = end ?? now;
  return Math.max(
    0,
    Math.floor(
      (Math.min(effectiveEnd.getTime(), rangeEnd.getTime()) -
        Math.max(start.getTime(), rangeStart.getTime())) /
        1000,
    ),
  );
}
