import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
const enabled = Boolean(connectionString);
const pool = connectionString ? new pg.Pool({ connectionString }) : null;
const userId = randomUUID();
const deviceToken = `tt_${randomBytes(32).toString("base64url")}`;
const port = 4397;
const base = `http://127.0.0.1:${port}`;
let server: ChildProcess | null = null;

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${deviceToken}`,
      ...init.headers,
    },
  });
  const body = await response.json();
  return { status: response.status, body };
}

before(async () => {
  if (!enabled || !pool) return;
  await pool.query(
    `INSERT INTO time_tracker.users(id,display_name,timezone,locale)
     VALUES($1,'V3 integration','America/New_York','en-US')`,
    [userId],
  );
  await pool.query(
    `INSERT INTO time_tracker.device_tokens(user_id,token_hash,label)
     VALUES($1,$2,'integration')`,
    [userId, createHash("sha256").update(deviceToken).digest("hex")],
  );
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TIME_TRACKER_API_PORT: String(port),
      TIME_TRACKER_AUTH_MODE: "device",
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${base}/health`, {
        headers: { "x-time-tracker-user": userId },
      });
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Integration API did not start");
});

after(async () => {
  if (!enabled || !pool) return;
  server?.kill("SIGTERM");
  await pool.query("DELETE FROM time_tracker.device_tokens WHERE user_id=$1", [userId]);
  await pool.query("DELETE FROM time_tracker.audit_events WHERE user_id=$1", [userId]);
  await pool.query("DELETE FROM time_tracker.time_entries WHERE user_id=$1", [userId]);
  await pool.query("DELETE FROM time_tracker.tasks WHERE owner_id=$1", [userId]);
  await pool.query("DELETE FROM time_tracker.projects WHERE owner_id=$1", [userId]);
  await pool.query("DELETE FROM time_tracker.users WHERE id=$1", [userId]);
  await pool.end();
});

test("real PostgreSQL enforces timer, overlap, rollback and audit invariants", { skip: !enabled }, async () => {
  assert.ok(pool);
  const forged = await fetch(`${base}/api/dashboard`, {
    headers: { "x-time-tracker-user": userId },
  });
  assert.equal(forged.status, 401, "production rejects a forged user header");
  const project = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "Concurrency", color: "#5e5ce6" }),
  });
  assert.equal(project.status, 201);
  const taskA = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ projectId: project.body.id, name: "Task A" }),
  });
  const taskB = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ projectId: project.body.id, name: "Task B" }),
  });

  const starts = await Promise.all([
    api(`/api/tasks/${taskA.body.id}/start`, { method: "POST" }),
    api(`/api/tasks/${taskB.body.id}/start`, { method: "POST" }),
  ]);
  assert.deepEqual(starts.map((item) => item.status), [200, 200]);
  const running = await pool.query(
    "SELECT * FROM time_tracker.time_entries WHERE user_id=$1 AND ended_at IS NULL",
    [userId],
  );
  assert.equal(running.rowCount, 1, "concurrent starts leave one running entry");
  const switched = await pool.query(
    `SELECT started_at,ended_at FROM time_tracker.time_entries
      WHERE user_id=$1 ORDER BY started_at,id`,
    [userId],
  );
  assert.equal(switched.rowCount, 2);
  assert.equal(
    new Date(switched.rows[0].ended_at).toISOString(),
    new Date(switched.rows[1].started_at).toISOString(),
    "switch boundary uses one database timestamp",
  );

  const currentTask = running.rows[0].task_id;
  const beforeRepeat = await pool.query(
    "SELECT count(*)::int AS count FROM time_tracker.time_entries WHERE user_id=$1",
    [userId],
  );
  const repeat = await api(`/api/tasks/${currentTask}/start`, { method: "POST" });
  assert.equal(repeat.body.idempotent, true);
  const afterRepeat = await pool.query(
    "SELECT count(*)::int AS count FROM time_tracker.time_entries WHERE user_id=$1",
    [userId],
  );
  assert.equal(afterRepeat.rows[0].count, beforeRepeat.rows[0].count);

  const otherTask = currentTask === taskA.body.id ? taskB.body.id : taskA.body.id;
  const completeOther = await api(`/api/tasks/${otherTask}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "completed" }),
  });
  assert.equal(completeOther.status, 200);
  const stillRunning = await pool.query(
    "SELECT task_id FROM time_tracker.time_entries WHERE user_id=$1 AND ended_at IS NULL",
    [userId],
  );
  assert.equal(stillRunning.rows[0].task_id, currentTask, "completing task A never stops running task B");
  await api(`/api/tasks/${currentTask}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "completed" }),
  });
  const noneRunning = await pool.query(
    "SELECT 1 FROM time_tracker.time_entries WHERE user_id=$1 AND ended_at IS NULL",
    [userId],
  );
  assert.equal(noneRunning.rowCount, 0);

  await api(`/api/tasks/${taskA.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "open" }),
  });
  const day = Date.now() + 86_400_000;
  const futureStart = new Date(day).toISOString();
  const futureEnd = new Date(day + 3_600_000).toISOString();
  const future = await api("/api/entries", {
    method: "POST",
    body: JSON.stringify({ taskId: taskA.body.id, startedAt: futureStart, endedAt: futureEnd }),
  });
  assert.equal(future.status, 201);
  const blockedOpenRange = await api(`/api/tasks/${taskA.body.id}/start`, { method: "POST" });
  assert.equal(blockedOpenRange.status, 409, "future entry conflicts with an unbounded running interval");
  const rolledBackTask = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ projectId: project.body.id, name: "Must roll back", start: true }),
  });
  assert.equal(rolledBackTask.status, 409);
  const noPartialTask = await pool.query("SELECT 1 FROM time_tracker.tasks WHERE owner_id=$1 AND name='Must roll back'", [userId]);
  assert.equal(noPartialTask.rowCount, 0, "save-and-start rolls the task back when timer creation fails");

  const adjacent = await api("/api/entries", {
    method: "POST",
    body: JSON.stringify({ taskId: taskA.body.id, startedAt: new Date(day - 3_600_000).toISOString(), endedAt: futureStart }),
  });
  assert.equal(adjacent.status, 201, "[start,end) permits adjacent entries");
  const concurrentPayload = JSON.stringify({
    taskId: taskA.body.id,
    startedAt: new Date(day + 7_200_000).toISOString(),
    endedAt: new Date(day + 10_800_000).toISOString(),
  });
  const overlaps = await Promise.all([
    api("/api/entries", { method: "POST", body: concurrentPayload }),
    api("/api/entries", { method: "POST", body: concurrentPayload }),
  ]);
  assert.deepEqual(overlaps.map((item) => item.status).sort(), [201, 409]);
  const created = overlaps.find((item) => item.status === 201)!;
  assert.equal((await api(`/api/entries/${created.body.id}`, { method: "DELETE" })).status, 200);
  const recreated = await api("/api/entries", { method: "POST", body: concurrentPayload });
  assert.equal(recreated.status, 201, "deleted range can be recorded again");
  const editPayload = JSON.stringify({ note: "first", revision: recreated.body.revision });
  const concurrentEdits = await Promise.all([
    api(`/api/entries/${recreated.body.id}`, { method: "PATCH", body: editPayload }),
    api(`/api/entries/${recreated.body.id}`, { method: "PATCH", body: JSON.stringify({ note: "second", revision: recreated.body.revision }) }),
  ]);
  assert.deepEqual(concurrentEdits.map((item) => item.status).sort(), [200, 409], "optimistic revision prevents lost updates");

  const spring = await api("/api/reports?fromDate=2026-03-08&toDate=2026-03-08");
  assert.equal((new Date(spring.body.rangeEnd).getTime() - new Date(spring.body.rangeStart).getTime()) / 3_600_000, 23, "spring DST day is 23 hours");
  const fall = await api("/api/reports?fromDate=2026-11-01&toDate=2026-11-01");
  assert.equal((new Date(fall.body.rangeEnd).getTime() - new Date(fall.body.rangeStart).getTime()) / 3_600_000, 25, "fall DST day is 25 hours");

  const archiveProject = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "Archive guard", color: "#34c759" }),
  });
  const archiveTask = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ projectId: archiveProject.body.id, name: "Running" }),
  });
  // Remove future records before starting a live open interval.
  await pool.query("DELETE FROM time_tracker.time_entries WHERE user_id=$1 AND started_at>clock_timestamp()", [userId]);
  await api(`/api/tasks/${archiveTask.body.id}/start`, { method: "POST" });
  const blockedArchive = await api(`/api/projects/${archiveProject.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "archived" }),
  });
  assert.equal(blockedArchive.status, 409);
  const unchanged = await pool.query("SELECT status FROM time_tracker.projects WHERE id=$1", [archiveProject.body.id]);
  assert.equal(unchanged.rows[0].status, "active");
  await api("/api/timer/stop", { method: "POST" });
  assert.equal((await api(`/api/projects/${archiveProject.body.id}`, { method: "PATCH", body: JSON.stringify({ status: "archived" }) })).status, 200);

  const actions = await pool.query(
    "SELECT action,count(*)::int AS count FROM time_tracker.audit_events WHERE user_id=$1 GROUP BY action",
    [userId],
  );
  const actionSet = new Set(actions.rows.map((row) => row.action));
  for (const action of ["project.create", "task.create", "timer.start", "timer.switch", "timer.stop", "task.complete", "task.reopen", "time_entry.create", "time_entry.delete", "project.archive"]) {
    assert.ok(actionSet.has(action), `audit contains ${action}`);
  }
});
