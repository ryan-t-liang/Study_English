import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { URL } from "node:url";
import { z } from "zod";
import { createPool } from "./db.ts";
import {
  createTask,
  getRunning,
  startOrSwitch,
  stopTimer,
} from "./timer-service.ts";

const pool = createPool();
const port = Number(process.env.TIME_TRACKER_API_PORT ?? 4318);
const devUser = process.env.TIME_TRACKER_DEV_USER_ID;
const id = z.string().uuid();
const bodySchema = z.record(z.string(), z.unknown());
const projectStatus = z.enum(["active", "archived"]);
const taskStatus = z.enum(["open", "completed", "archived"]);

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-headers": "content-type,x-time-tracker-user",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  });
  res.end(JSON.stringify(data));
}
async function readBody(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000)
      throw Object.assign(new Error("Body too large"), { status: 413 });
  }
  return bodySchema.parse(raw ? JSON.parse(raw) : {});
}
function userId(req: IncomingMessage) {
  return id.parse(req.headers["x-time-tracker-user"] ?? devUser);
}
async function audit(
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  before: unknown,
  after: unknown,
) {
  await pool.query(
    `INSERT INTO time_tracker.audit_events(user_id,action,entity_type,entity_id,before_value,after_value) VALUES($1,$2,$3,$4,$5,$6)`,
    [userId, action, entityType, entityId, before, after],
  );
}
async function ensureNoOverlap(
  userId: string,
  startedAt: Date,
  endedAt: Date,
  excludeId?: string,
) {
  if (endedAt <= startedAt)
    throw Object.assign(new Error("End time must be after start time"), {
      status: 400,
    });
  const overlap = await pool.query(
    `SELECT id FROM time_tracker.time_entries WHERE user_id=$1 AND started_at<$3 AND COALESCE(ended_at,now())>$2 AND ($4::uuid IS NULL OR id<>$4::uuid) LIMIT 1`,
    [userId, startedAt, endedAt, excludeId ?? null],
  );
  if (overlap.rowCount)
    throw Object.assign(new Error("Time entry overlaps another record"), {
      status: 409,
    });
}

async function route(req: IncomingMessage, res: ServerResponse) {
  if (req.method === "OPTIONS") return send(res, 204, null);
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  const uid = userId(req);
  if (url.pathname === "/health") {
    await pool.query("SELECT 1");
    return send(res, 200, { status: "ok" });
  }

  if (url.pathname === "/api/dashboard" && req.method === "GET") {
    const [projects, running, today] = await Promise.all([
      pool.query(
        `WITH bounds AS (
        SELECT date_trunc('day',now() AT TIME ZONE timezone) AT TIME ZONE timezone AS day_start,
        (date_trunc('day',now() AT TIME ZONE timezone)+interval '1 day') AT TIME ZONE timezone AS day_end FROM time_tracker.users WHERE id=$1
      ), task_stats AS (
        SELECT t.id, COALESCE(SUM(EXTRACT(EPOCH FROM (LEAST(COALESCE(e.ended_at,now()),b.day_end)-GREATEST(e.started_at,b.day_start)))) FILTER (WHERE e.started_at<b.day_end AND COALESCE(e.ended_at,now())>b.day_start),0)::int AS today_seconds,
          COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(e.ended_at,now())-e.started_at))),0)::int AS total_seconds,
          MAX(e.started_at) AS last_started_at
        FROM time_tracker.tasks t CROSS JOIN bounds b LEFT JOIN time_tracker.time_entries e ON e.task_id=t.id AND e.user_id=$1 WHERE t.owner_id=$1 GROUP BY t.id
      ) SELECT p.id,p.name,p.description,p.color,p.status,
            COALESCE(json_agg(json_build_object('id',t.id,'name',t.name,'description',t.description,'status',t.status,'todaySeconds',COALESCE(s.today_seconds,0),'totalSeconds',COALESCE(s.total_seconds,0)) ORDER BY COALESCE(s.last_started_at,t.created_at) DESC) FILTER (WHERE t.id IS NOT NULL),'[]') tasks
      FROM time_tracker.projects p LEFT JOIN time_tracker.tasks t ON t.project_id=p.id AND t.owner_id=p.owner_id LEFT JOIN task_stats s ON s.id=t.id
      WHERE p.owner_id=$1 GROUP BY p.id ORDER BY p.status,p.created_at`,
        [uid],
      ),
      getRunning(pool, uid),
      pool.query(
        `WITH bounds AS (SELECT date_trunc('day',now() AT TIME ZONE timezone) AT TIME ZONE timezone AS day_start,(date_trunc('day',now() AT TIME ZONE timezone)+interval '1 day') AT TIME ZONE timezone AS day_end FROM time_tracker.users WHERE id=$1)
      SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (LEAST(COALESCE(e.ended_at,now()),b.day_end)-GREATEST(e.started_at,b.day_start)))),0)::int AS seconds
      FROM time_tracker.time_entries e CROSS JOIN bounds b WHERE e.user_id=$1 AND e.started_at<b.day_end AND COALESCE(e.ended_at,now())>b.day_start`,
        [uid],
      ),
    ]);
    return send(res, 200, {
      projects: projects.rows,
      running,
      todaySeconds: today.rows[0].seconds,
      asOf: new Date().toISOString(),
    });
  }

  if (url.pathname === "/api/projects" && req.method === "POST") {
    const body = await readBody(req);
    const result = await pool.query(
      `INSERT INTO time_tracker.projects(owner_id,name,description,color) VALUES($1,$2,$3,$4) RETURNING *`,
      [
        uid,
        z.string().trim().min(1).max(120).parse(body.name),
        body.description ?? null,
        z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .parse(body.color ?? "#5e5ce6"),
      ],
    );
    return send(res, 201, result.rows[0]);
  }
  const projectMatch = url.pathname.match(/^\/api\/projects\/([0-9a-f-]+)$/i);
  if (projectMatch && req.method === "PATCH") {
    const projectId = id.parse(projectMatch[1]);
    const body = await readBody(req);
    const before = await pool.query(
      `SELECT * FROM time_tracker.projects WHERE id=$1 AND owner_id=$2`,
      [projectId, uid],
    );
    if (!before.rowCount) return send(res, 404, { error: "Project not found" });
    const status =
      body.status === undefined
        ? before.rows[0].status
        : projectStatus.parse(body.status);
    if (status === "archived") {
      const running = await pool.query(
        `SELECT 1 FROM time_tracker.time_entries e JOIN time_tracker.tasks t ON t.id=e.task_id WHERE e.user_id=$1 AND e.ended_at IS NULL AND t.project_id=$2 LIMIT 1`,
        [uid, projectId],
      );
      if (running.rowCount)
        throw Object.assign(
          new Error("Stop the running task before archiving this project"),
          { status: 409 },
        );
    }
    const result = await pool.query(
      `UPDATE time_tracker.projects SET name=$3,description=$4,color=$5,status=$6,updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [
        projectId,
        uid,
        z
          .string()
          .trim()
          .min(1)
          .max(120)
          .parse(body.name ?? before.rows[0].name),
        body.description === undefined
          ? before.rows[0].description
          : body.description,
        z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .parse(body.color ?? before.rows[0].color),
        status,
      ],
    );
    await audit(
      uid,
      "project.update",
      "project",
      projectId,
      before.rows[0],
      result.rows[0],
    );
    return send(res, 200, result.rows[0]);
  }

  if (url.pathname === "/api/tasks" && req.method === "POST") {
    const body = await readBody(req);
    const result = await createTask(pool, uid, {
      projectId: id.parse(body.projectId),
      name: z.string().trim().min(1).max(160).parse(body.name),
      description: body.description as string | undefined,
      start: Boolean(body.start),
    });
    return send(res, 201, result.task);
  }
  const taskMatch = url.pathname.match(/^\/api\/tasks\/([0-9a-f-]+)$/i);
  if (taskMatch && req.method === "PATCH") {
    const taskId = id.parse(taskMatch[1]);
    const body = await readBody(req);
    const before = await pool.query(
      `SELECT * FROM time_tracker.tasks WHERE id=$1 AND owner_id=$2`,
      [taskId, uid],
    );
    if (!before.rowCount) return send(res, 404, { error: "Task not found" });
    const status =
      body.status === undefined
        ? before.rows[0].status
        : taskStatus.parse(body.status);
    const running = await getRunning(pool, uid);
    if (running?.taskId === taskId && status === "archived")
      throw Object.assign(
        new Error("Stop the running task before archiving it"),
        { status: 409 },
      );
    if (running?.taskId === taskId && status === "completed")
      await stopTimer(pool, uid, "complete");
    const result = await pool.query(
      `UPDATE time_tracker.tasks SET name=$3,description=$4,status=$5::time_tracker.task_status,completed_at=CASE WHEN $5::time_tracker.task_status='completed'::time_tracker.task_status THEN COALESCE(completed_at,now()) ELSE NULL END,updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [
        taskId,
        uid,
        z
          .string()
          .trim()
          .min(1)
          .max(160)
          .parse(body.name ?? before.rows[0].name),
        body.description === undefined
          ? before.rows[0].description
          : body.description,
        status,
      ],
    );
    await audit(
      uid,
      "task.update",
      "task",
      taskId,
      before.rows[0],
      result.rows[0],
    );
    return send(res, 200, result.rows[0]);
  }
  const startMatch = url.pathname.match(/^\/api\/tasks\/([0-9a-f-]+)\/start$/i);
  if (startMatch && req.method === "POST")
    return send(
      res,
      200,
      await startOrSwitch(pool, uid, id.parse(startMatch[1])),
    );
  if (url.pathname === "/api/timer/stop" && req.method === "POST")
    return send(res, 200, { entry: await stopTimer(pool, uid) });

  if (url.pathname === "/api/entries" && req.method === "GET") {
    const from = url.searchParams.get("from"),
      to = url.searchParams.get("to");
    const result = await pool.query(
      `SELECT e.id,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.stop_reason AS "stopReason",e.note,t.id AS "taskId",t.name AS "taskName",p.id AS "projectId",p.name AS "projectName",p.color FROM time_tracker.time_entries e JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id) JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id) WHERE e.user_id=$1 AND ($2::timestamptz IS NULL OR COALESCE(e.ended_at,now())>$2::timestamptz) AND ($3::timestamptz IS NULL OR e.started_at<$3::timestamptz) ORDER BY e.started_at DESC LIMIT 5000`,
      [uid, from, to],
    );
    return send(res, 200, { entries: result.rows });
  }
  if (url.pathname === "/api/entries" && req.method === "POST") {
    const body = await readBody(req);
    const startedAt = new Date(z.string().datetime().parse(body.startedAt));
    const endedAt = new Date(z.string().datetime().parse(body.endedAt));
    await ensureNoOverlap(uid, startedAt, endedAt);
    const result = await pool.query(
      `INSERT INTO time_tracker.time_entries(task_id,user_id,started_at,ended_at,stop_reason,note) SELECT id,$1,$3,$4,'adjustment',$5 FROM time_tracker.tasks WHERE id=$2 AND owner_id=$1 RETURNING *`,
      [uid, id.parse(body.taskId), startedAt, endedAt, body.note ?? null],
    );
    if (!result.rowCount) return send(res, 404, { error: "Task not found" });
    await audit(
      uid,
      "time_entry.create",
      "time_entry",
      result.rows[0].id,
      null,
      result.rows[0],
    );
    return send(res, 201, result.rows[0]);
  }
  const entryMatch = url.pathname.match(/^\/api\/entries\/([0-9a-f-]+)$/i);
  if (entryMatch && req.method === "PATCH") {
    const entryId = id.parse(entryMatch[1]);
    const body = await readBody(req);
    const before = await pool.query(
      `SELECT * FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2`,
      [entryId, uid],
    );
    if (!before.rowCount)
      return send(res, 404, { error: "Time entry not found" });
    if (!before.rows[0].ended_at)
      throw Object.assign(
        new Error("Stop the timer before editing this entry"),
        { status: 409 },
      );
    const startedAt = body.startedAt
      ? new Date(z.string().datetime().parse(body.startedAt))
      : before.rows[0].started_at;
    const endedAt = body.endedAt
      ? new Date(z.string().datetime().parse(body.endedAt))
      : before.rows[0].ended_at;
    await ensureNoOverlap(uid, startedAt, endedAt, entryId);
    const result = await pool.query(
      `UPDATE time_tracker.time_entries SET started_at=$3,ended_at=$4,stop_reason='adjustment',note=$5,updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *`,
      [
        entryId,
        uid,
        startedAt,
        endedAt,
        body.note === undefined ? before.rows[0].note : body.note,
      ],
    );
    await audit(
      uid,
      "time_entry.update",
      "time_entry",
      entryId,
      before.rows[0],
      result.rows[0],
    );
    return send(res, 200, result.rows[0]);
  }
  if (entryMatch && req.method === "DELETE") {
    const entryId = id.parse(entryMatch[1]);
    const before = await pool.query(
      `SELECT * FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2`,
      [entryId, uid],
    );
    if (!before.rowCount)
      return send(res, 404, { error: "Time entry not found" });
    if (!before.rows[0].ended_at)
      throw Object.assign(
        new Error("Stop the timer before deleting this entry"),
        { status: 409 },
      );
    await pool.query(
      `DELETE FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2`,
      [entryId, uid],
    );
    await audit(
      uid,
      "time_entry.delete",
      "time_entry",
      entryId,
      before.rows[0],
      null,
    );
    return send(res, 200, { deleted: true });
  }
  return send(res, 404, { error: "Not found" });
}

const server = createServer((req, res) => {
  const origin = req.headers.origin;
  if (
    origin &&
    new Set([
      "http://127.0.0.1:1420",
      "tauri://localhost",
      "http://tauri.localhost",
    ]).has(origin)
  ) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
  }
  return route(req, res).catch((error) => {
    console.error(error instanceof Error ? error.message : "Request failed");
    send(res, Number(error?.status) || 400, {
      error: error instanceof Error ? error.message : "Request failed",
    });
  });
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Time Tracker API listening on http://127.0.0.1:${port}`),
);
process.on("SIGTERM", () => server.close(() => pool.end()));
