import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool | PoolClient, "query">;

export async function withUserTransaction<T>(pool: Pool, userId: string, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [userId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function databaseNow(client: Queryable) {
  const result = await client.query("SELECT clock_timestamp() AS now");
  return result.rows[0].now as Date;
}

export async function writeAudit(client: Queryable, userId: string, action: string, entityType: string, entityId: string, before: unknown, after: unknown) {
  await client.query(
    `INSERT INTO time_tracker.audit_events
       (user_id,action,entity_type,entity_id,before_value,after_value,created_at)
     VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())`,
    [userId, action, entityType, entityId, before, after],
  );
}

async function getRunningLocked(client: PoolClient, userId: string) {
  const result = await client.query(
    `SELECT e.*,t.name AS task_name,p.id AS project_id,p.name AS project_name,p.color
       FROM time_tracker.time_entries e
       JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id)
       JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id)
      WHERE e.user_id=$1 AND e.ended_at IS NULL FOR UPDATE OF e`,
    [userId],
  );
  return result.rows[0] ?? null;
}

async function startOrSwitchLocked(client: PoolClient, userId: string, taskId: string) {
  const target = await client.query(
    `SELECT t.id,t.status,p.status AS project_status
       FROM time_tracker.tasks t
       JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id)
      WHERE t.id=$1 AND t.owner_id=$2 FOR UPDATE OF t,p`,
    [taskId, userId],
  );
  if (!target.rowCount) throw Object.assign(new Error("Task not found"), { status: 404 });
  if (target.rows[0].status !== "open" || target.rows[0].project_status !== "active") {
    throw Object.assign(new Error("Only open tasks in active projects can be started"), { status: 409 });
  }
  const current = await getRunningLocked(client, userId);
  if (current?.task_id === taskId) {
    return { running: await getRunning(client, userId), switched: false, idempotent: true };
  }
  // T is captured exactly once from PostgreSQL after all user/row locks are held.
  const switchedAt = await databaseNow(client);
  let closed = null;
  if (current) {
    const result = await client.query(
      `UPDATE time_tracker.time_entries
          SET ended_at=$1,stop_reason='switch',updated_at=$1,revision=revision+1
        WHERE id=$2 AND ended_at IS NULL RETURNING *`,
      [switchedAt, current.id],
    );
    closed = result.rows[0];
  }
  const inserted = await client.query(
    `INSERT INTO time_tracker.time_entries(task_id,user_id,started_at)
     VALUES($1,$2,$3) RETURNING *`,
    [taskId, userId, switchedAt],
  );
  await writeAudit(client, userId, current ? "timer.switch" : "timer.start", "time_entry", inserted.rows[0].id, closed, inserted.rows[0]);
  return { running: await getRunning(client, userId), switched: Boolean(current), idempotent: false };
}

export async function getRunning(db: Queryable, userId: string) {
  const result = await db.query(
    `SELECT e.id,e.task_id AS "taskId",e.started_at AS "startedAt",
            t.name AS "taskName",p.id AS "projectId",p.name AS "projectName",p.color
       FROM time_tracker.time_entries e
       JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id)
       JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id)
      WHERE e.user_id=$1 AND e.ended_at IS NULL`,
    [userId],
  );
  return result.rows[0] ?? null;
}

export function startOrSwitch(pool: Pool, userId: string, taskId: string) {
  return withUserTransaction(pool, userId, (client) => startOrSwitchLocked(client, userId, taskId));
}

export function createTask(pool: Pool, userId: string, input: { projectId: string; name: string; description?: string | null; start: boolean }) {
  return withUserTransaction(pool, userId, async (client) => {
    const result = await client.query(
      `INSERT INTO time_tracker.tasks(project_id,owner_id,name,description)
       SELECT id,$1,$2,$3 FROM time_tracker.projects
        WHERE id=$4 AND owner_id=$1 AND status='active' RETURNING *`,
      [userId, input.name, input.description ?? null, input.projectId],
    );
    if (!result.rowCount) throw Object.assign(new Error("Project not found or archived"), { status: 404 });
    await writeAudit(client, userId, "task.create", "task", result.rows[0].id, null, result.rows[0]);
    const timer = input.start ? await startOrSwitchLocked(client, userId, result.rows[0].id) : null;
    return { task: result.rows[0], timer };
  });
}

export function stopTimer(pool: Pool, userId: string, reason: "manual" | "complete" = "manual") {
  return withUserTransaction(pool, userId, async (client) => {
    const current = await getRunningLocked(client, userId);
    if (!current) return null;
    const endedAt = await databaseNow(client);
    const result = await client.query(
      `UPDATE time_tracker.time_entries
          SET ended_at=$1,stop_reason=$2,updated_at=$1,revision=revision+1
        WHERE id=$3 AND ended_at IS NULL RETURNING *`,
      [endedAt, reason, current.id],
    );
    await writeAudit(client, userId, "timer.stop", "time_entry", current.id, current, result.rows[0]);
    return result.rows[0];
  });
}

export function completeTask(pool: Pool, userId: string, taskId: string) {
  return withUserTransaction(pool, userId, async (client) => {
    const before = await client.query(
      `SELECT * FROM time_tracker.tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
      [taskId, userId],
    );
    if (!before.rowCount) throw Object.assign(new Error("Task not found"), { status: 404 });
    if (before.rows[0].status === "archived") throw Object.assign(new Error("Archived task cannot be completed"), { status: 409 });
    if (before.rows[0].status === "completed") return before.rows[0];
    // Only this task's running row is stopped. A running task B is untouched.
    const running = await client.query(
      `SELECT * FROM time_tracker.time_entries
        WHERE user_id=$1 AND task_id=$2 AND ended_at IS NULL FOR UPDATE`,
      [userId, taskId],
    );
    const completedAt = await databaseNow(client);
    if (running.rowCount) {
      const stopped = await client.query(
        `UPDATE time_tracker.time_entries
            SET ended_at=$1,stop_reason='complete',updated_at=$1,revision=revision+1
          WHERE id=$2 AND ended_at IS NULL RETURNING *`,
        [completedAt, running.rows[0].id],
      );
      await writeAudit(client, userId, "timer.stop", "time_entry", running.rows[0].id, running.rows[0], stopped.rows[0]);
    }
    const result = await client.query(
      `UPDATE time_tracker.tasks
          SET status='completed',completed_at=$3,updated_at=$3
        WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [taskId, userId, completedAt],
    );
    await writeAudit(client, userId, "task.complete", "task", taskId, before.rows[0], result.rows[0]);
    return result.rows[0];
  });
}

export function overlapSeconds(start: Date, end: Date | null, rangeStart: Date, rangeEnd: Date, now = new Date()) {
  const effectiveEnd = end ?? now;
  return Math.max(0, Math.floor((Math.min(effectiveEnd.getTime(), rangeEnd.getTime()) - Math.max(start.getTime(), rangeStart.getTime())) / 1000));
}
