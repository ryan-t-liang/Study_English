import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { URL } from "node:url";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createPool } from "./db.ts";
import {
  completeTask,
  createTask,
  databaseNow,
  getRunning,
  startOrSwitch,
  stopTimer,
  withUserTransaction,
  writeAudit,
} from "./timer-service.ts";

const pool = createPool();
const port = Number(process.env.TIME_TRACKER_API_PORT ?? 4318);
const host = process.env.TIME_TRACKER_API_HOST ?? "127.0.0.1";
const devUser = process.env.TIME_TRACKER_DEV_USER_ID;
const authMode = process.env.TIME_TRACKER_AUTH_MODE ?? "device";
const id = z.string().uuid();
const bodySchema = z.record(z.string(), z.unknown());
const projectStatus = z.enum(["active", "archived"]);
const taskStatus = z.enum(["open", "completed", "archived"]);

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-headers": "authorization,content-type,x-time-tracker-user",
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
async function userId(req: IncomingMessage) {
  if (authMode === "development") {
    if (process.env.NODE_ENV === "production")
      throw Object.assign(new Error("Development identity is disabled in production"), { status: 500 });
    if (!devUser)
      throw Object.assign(new Error("Development identity is not configured"), { status: 500 });
    return id.parse(devUser);
  }
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith("Bearer tt_"))
    throw Object.assign(new Error("Authentication required"), { status: 401 });
  const tokenHash = createHash("sha256").update(authorization.slice(7)).digest("hex");
  const result = await pool.query(
    `UPDATE time_tracker.device_tokens
        SET last_used_at=clock_timestamp()
      WHERE token_hash=$1 AND revoked_at IS NULL
      RETURNING user_id`,
    [tokenHash],
  );
  if (!result.rowCount)
    throw Object.assign(new Error("Invalid or revoked device credential"), { status: 401 });
  return result.rows[0].user_id as string;
}
async function route(req: IncomingMessage, res: ServerResponse) {
  if (req.method === "OPTIONS") return send(res, 204, null);
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.pathname === "/health") {
    await pool.query("SELECT 1");
    return send(res, 200, { status: "ok", authMode });
  }
  const uid = await userId(req);

  if (url.pathname === "/api/profile" && req.method === "GET") {
    const result = await pool.query(
      `SELECT id,display_name AS "displayName",timezone,locale
         FROM time_tracker.users WHERE id=$1`,
      [uid],
    );
    if (!result.rowCount) return send(res, 404, { error: "User not found" });
    return send(res, 200, result.rows[0]);
  }
  if (url.pathname === "/api/profile" && req.method === "PATCH") {
    const body = await readBody(req);
    const timezone = z.string().min(1).max(80).parse(body.timezone);
    try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(); }
    catch { throw Object.assign(new Error("Invalid IANA timezone"), { status: 400 }); }
    const locale = z.enum(["zh-CN", "en-US"]).parse(body.locale);
    const profile = await withUserTransaction(pool, uid, async (client) => {
      const before = await client.query(`SELECT * FROM time_tracker.users WHERE id=$1 FOR UPDATE`, [uid]);
      const changedAt = await databaseNow(client);
      const result = await client.query(
        `UPDATE time_tracker.users SET timezone=$2,locale=$3,updated_at=$4 WHERE id=$1 RETURNING id,display_name AS "displayName",timezone,locale`,
        [uid, timezone, locale, changedAt],
      );
      await writeAudit(client, uid, "profile.update", "user", uid, before.rows[0], result.rows[0]);
      return result.rows[0];
    });
    return send(res, 200, profile);
  }

  if (url.pathname === "/api/dashboard" && req.method === "GET") {
    const [projects, running, today, clock] = await Promise.all([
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
      pool.query("SELECT clock_timestamp() AS now"),
    ]);
    return send(res, 200, {
      projects: projects.rows,
      running,
      todaySeconds: today.rows[0].seconds,
      asOf: clock.rows[0].now,
    });
  }

  if (url.pathname === "/api/projects" && req.method === "POST") {
    const body = await readBody(req);
    const project = await withUserTransaction(pool, uid, async (client) => {
      const result = await client.query(
        `INSERT INTO time_tracker.projects(owner_id,name,description,color)
         VALUES($1,$2,$3,$4) RETURNING *`,
        [uid,z.string().trim().min(1).max(120).parse(body.name),body.description ?? null,z.string().regex(/^#[0-9a-f]{6}$/i).parse(body.color ?? "#5e5ce6")],
      );
      await writeAudit(client, uid, "project.create", "project", result.rows[0].id, null, result.rows[0]);
      return result.rows[0];
    });
    return send(res, 201, project);
  }
  const projectMatch = url.pathname.match(/^\/api\/projects\/([0-9a-f-]+)$/i);
  if (projectMatch && req.method === "PATCH") {
    const projectId = id.parse(projectMatch[1]);
    const body = await readBody(req);
    const project = await withUserTransaction(pool, uid, async (client) => {
      const before = await client.query(`SELECT * FROM time_tracker.projects WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [projectId, uid]);
      if (!before.rowCount) throw Object.assign(new Error("Project not found"), { status: 404 });
      const status = body.status === undefined ? before.rows[0].status : projectStatus.parse(body.status);
      if (status === "archived") {
        const running = await client.query(
          `SELECT 1 FROM time_tracker.time_entries e
            JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id)
           WHERE e.user_id=$1 AND e.ended_at IS NULL AND t.project_id=$2 LIMIT 1 FOR UPDATE OF e`,
          [uid, projectId],
        );
        if (running.rowCount) throw Object.assign(new Error("Stop the running task before archiving this project"), { status: 409 });
      }
      const changedAt = await databaseNow(client);
      const result = await client.query(
        `UPDATE time_tracker.projects SET name=$3,description=$4,color=$5,status=$6,updated_at=$7
          WHERE id=$1 AND owner_id=$2 RETURNING *`,
        [projectId,uid,z.string().trim().min(1).max(120).parse(body.name ?? before.rows[0].name),body.description === undefined ? before.rows[0].description : body.description,z.string().regex(/^#[0-9a-f]{6}$/i).parse(body.color ?? before.rows[0].color),status,changedAt],
      );
      await writeAudit(client, uid, status === "archived" ? "project.archive" : status === "active" && before.rows[0].status === "archived" ? "project.restore" : "project.update", "project", projectId, before.rows[0], result.rows[0]);
      return result.rows[0];
    });
    return send(res, 200, project);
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
    if (body.status === "completed") return send(res, 200, await completeTask(pool, uid, taskId));
    const task = await withUserTransaction(pool, uid, async (client) => {
      const before = await client.query(`SELECT * FROM time_tracker.tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE`, [taskId, uid]);
      if (!before.rowCount) throw Object.assign(new Error("Task not found"), { status: 404 });
      const status = body.status === undefined ? before.rows[0].status : taskStatus.parse(body.status);
      if (status === "archived") {
        const running = await client.query(`SELECT 1 FROM time_tracker.time_entries WHERE user_id=$1 AND task_id=$2 AND ended_at IS NULL FOR UPDATE`, [uid, taskId]);
        if (running.rowCount) throw Object.assign(new Error("Stop the running task before archiving it"), { status: 409 });
      }
      const changedAt = await databaseNow(client);
      const result = await client.query(
        `UPDATE time_tracker.tasks
            SET name=$3,description=$4,status=$5::time_tracker.task_status,
                completed_at=CASE WHEN $5::time_tracker.task_status='completed'::time_tracker.task_status THEN COALESCE(completed_at,$6) ELSE NULL END,
                updated_at=$6
          WHERE id=$1 AND owner_id=$2 RETURNING *`,
        [taskId,uid,z.string().trim().min(1).max(160).parse(body.name ?? before.rows[0].name),body.description === undefined ? before.rows[0].description : body.description,status,changedAt],
      );
      const action = status === "archived" ? "task.archive" : before.rows[0].status === "completed" && status === "open" ? "task.reopen" : "task.update";
      await writeAudit(client, uid, action, "task", taskId, before.rows[0], result.rows[0]);
      return result.rows[0];
    });
    return send(res, 200, task);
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
    const projectId = url.searchParams.get("projectId");
    const taskId = url.searchParams.get("taskId");
    const state = url.searchParams.get("state");
    const reason = url.searchParams.get("reason");
    if (projectId) id.parse(projectId);
    if (taskId) id.parse(taskId);
    if (state && !["running", "ended"].includes(state)) throw Object.assign(new Error("Invalid entry state"), { status: 400 });
    if (reason) z.enum(["manual", "switch", "adjustment", "complete"]).parse(reason);
    const result = await pool.query(
      `SELECT e.id,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.stop_reason AS "stopReason",e.note,e.revision,t.id AS "taskId",t.name AS "taskName",p.id AS "projectId",p.name AS "projectName",p.color
         FROM time_tracker.time_entries e
         JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id)
         JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id)
        WHERE e.user_id=$1
          AND ($2::timestamptz IS NULL OR COALESCE(e.ended_at,clock_timestamp())>$2::timestamptz)
          AND ($3::timestamptz IS NULL OR e.started_at<$3::timestamptz)
          AND ($4::uuid IS NULL OR p.id=$4::uuid)
          AND ($5::uuid IS NULL OR t.id=$5::uuid)
          AND ($6::text IS NULL OR ($6='running' AND e.ended_at IS NULL) OR ($6='ended' AND e.ended_at IS NOT NULL))
          AND ($7::text IS NULL OR e.stop_reason::text=$7)
        ORDER BY e.started_at DESC LIMIT 5000`,
      [uid, from, to, projectId, taskId, state, reason],
    );
    return send(res, 200, { entries: result.rows });
  }

  if (url.pathname === "/api/reports" && req.method === "GET") {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const fromDate = date.parse(url.searchParams.get("fromDate"));
    const toDate = date.parse(url.searchParams.get("toDate"));
    if (fromDate > toDate) throw Object.assign(new Error("Invalid report range"), { status: 400 });
    const projectId = url.searchParams.get("projectId");
    if (projectId) id.parse(projectId);
    const result = await pool.query(
      `WITH profile AS (
         SELECT timezone FROM time_tracker.users WHERE id=$1
       ), bounds AS (
         SELECT ($2::date)::timestamp without time zone AT TIME ZONE timezone AS range_start,
                (($3::date + 1)::timestamp without time zone) AT TIME ZONE timezone AS range_end,
                timezone FROM profile
       ), scoped AS (
         SELECT e.*,t.name AS task_name,p.id AS project_id,p.name AS project_name,p.color,
                GREATEST(e.started_at,b.range_start) AS clipped_start,
                LEAST(COALESCE(e.ended_at,clock_timestamp()),b.range_end) AS clipped_end
           FROM time_tracker.time_entries e
           JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id)
           JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id)
           CROSS JOIN bounds b
          WHERE e.user_id=$1 AND e.started_at<b.range_end
            AND COALESCE(e.ended_at,clock_timestamp())>b.range_start
            AND ($4::uuid IS NULL OR p.id=$4::uuid)
       ), days AS (
         SELECT day::date,
                (day::date)::timestamp without time zone AT TIME ZONE b.timezone AS day_start,
                ((day::date+1)::timestamp without time zone) AT TIME ZONE b.timezone AS day_end
           FROM bounds b,generate_series($2::date,$3::date,'1 day'::interval) day
       ), daily AS (
         SELECT d.day,
                COALESCE(SUM(EXTRACT(EPOCH FROM (LEAST(s.clipped_end,d.day_end)-GREATEST(s.clipped_start,d.day_start)))) FILTER (WHERE s.clipped_start<d.day_end AND s.clipped_end>d.day_start),0)::int AS seconds
           FROM days d LEFT JOIN scoped s ON s.clipped_start<d.day_end AND s.clipped_end>d.day_start
          GROUP BY d.day ORDER BY d.day
       ), projects AS (
         SELECT project_id AS id,project_name AS name,color,
                SUM(EXTRACT(EPOCH FROM (clipped_end-clipped_start)))::int AS seconds
           FROM scoped GROUP BY project_id,project_name,color
       ), tasks AS (
         SELECT task_id AS id,task_name AS name,project_id,project_name,
                SUM(EXTRACT(EPOCH FROM (clipped_end-clipped_start)))::int AS seconds
           FROM scoped GROUP BY task_id,task_name,project_id,project_name
       )
       SELECT b.range_start AS "rangeStart",b.range_end AS "rangeEnd",b.timezone,
              COALESCE((SELECT SUM(seconds) FROM daily),0)::int AS "totalSeconds",
              (SELECT count(*)::int FROM daily WHERE seconds>0) AS "workDays",
              COALESCE((SELECT MAX(seconds) FROM daily),0)::int AS "maxDaySeconds",
              (SELECT count(*)::int FROM projects) AS "projectCount",
              (SELECT count(*)::int FROM tasks) AS "taskCount",
              (SELECT COALESCE(json_agg(json_build_object('date',day,'seconds',seconds) ORDER BY day),'[]') FROM daily) AS daily,
              (SELECT COALESCE(json_agg(projects ORDER BY seconds DESC),'[]') FROM projects) AS projects,
              (SELECT COALESCE(json_agg(tasks ORDER BY seconds DESC),'[]') FROM tasks) AS tasks
         FROM bounds b`,
      [uid, fromDate, toDate, projectId],
    );
    return send(res, 200, result.rows[0]);
  }
  if (url.pathname === "/api/entries" && req.method === "POST") {
    const body = await readBody(req);
    const startedAt = new Date(z.string().datetime().parse(body.startedAt));
    const endedAt = new Date(z.string().datetime().parse(body.endedAt));
    if (endedAt <= startedAt) throw Object.assign(new Error("End time must be after start time"), { status: 400 });
    const entry = await withUserTransaction(pool, uid, async (client) => {
      const result = await client.query(
        `INSERT INTO time_tracker.time_entries(task_id,user_id,started_at,ended_at,stop_reason,note)
         SELECT id,$1,$3,$4,'adjustment',$5 FROM time_tracker.tasks
          WHERE id=$2 AND owner_id=$1 RETURNING *`,
        [uid, id.parse(body.taskId), startedAt, endedAt, body.note ?? null],
      );
      if (!result.rowCount) throw Object.assign(new Error("Task not found"), { status: 404 });
      await writeAudit(client, uid, "time_entry.create", "time_entry", result.rows[0].id, null, result.rows[0]);
      return result.rows[0];
    });
    return send(res, 201, entry);
  }
  const entryMatch = url.pathname.match(/^\/api\/entries\/([0-9a-f-]+)$/i);
  if (entryMatch && req.method === "PATCH") {
    const entryId = id.parse(entryMatch[1]);
    const body = await readBody(req);
    const entry = await withUserTransaction(pool, uid, async (client) => {
      const before = await client.query(`SELECT * FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2 FOR UPDATE`, [entryId, uid]);
      if (!before.rowCount) throw Object.assign(new Error("Time entry not found"), { status: 404 });
      if (!before.rows[0].ended_at) throw Object.assign(new Error("Stop the timer before editing this entry"), { status: 409 });
      if (body.revision !== undefined && Number(body.revision) !== Number(before.rows[0].revision)) throw Object.assign(new Error("Time entry was changed by another request"), { status: 409 });
      const startedAt = body.startedAt ? new Date(z.string().datetime().parse(body.startedAt)) : before.rows[0].started_at;
      const endedAt = body.endedAt ? new Date(z.string().datetime().parse(body.endedAt)) : before.rows[0].ended_at;
      if (endedAt <= startedAt) throw Object.assign(new Error("End time must be after start time"), { status: 400 });
      const changedAt = await databaseNow(client);
      const result = await client.query(
        `UPDATE time_tracker.time_entries
            SET started_at=$3,ended_at=$4,stop_reason='adjustment',note=$5,updated_at=$6,revision=revision+1
          WHERE id=$1 AND user_id=$2 RETURNING *`,
        [entryId,uid,startedAt,endedAt,body.note === undefined ? before.rows[0].note : body.note,changedAt],
      );
      await writeAudit(client, uid, "time_entry.update", "time_entry", entryId, before.rows[0], result.rows[0]);
      return result.rows[0];
    });
    return send(res, 200, entry);
  }
  if (entryMatch && req.method === "DELETE") {
    const entryId = id.parse(entryMatch[1]);
    await withUserTransaction(pool, uid, async (client) => {
      const before = await client.query(`SELECT * FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2 FOR UPDATE`, [entryId, uid]);
      if (!before.rowCount) throw Object.assign(new Error("Time entry not found"), { status: 404 });
      if (!before.rows[0].ended_at) throw Object.assign(new Error("Stop the timer before deleting this entry"), { status: 409 });
      await client.query(`DELETE FROM time_tracker.time_entries WHERE id=$1 AND user_id=$2`, [entryId, uid]);
      await writeAudit(client, uid, "time_entry.delete", "time_entry", entryId, before.rows[0], null);
    });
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
    const overlap = error?.code === "23P01";
    send(res, overlap ? 409 : Number(error?.status) || 400, {
      error: overlap ? "Time entry overlaps another record" : error instanceof Error ? error.message : "Request failed",
    });
  });
});
server.listen(port, host, () =>
  console.log(`Time Tracker API listening on ${host}:${port}`),
);
process.on("SIGTERM", () => server.close(() => pool.end()));
