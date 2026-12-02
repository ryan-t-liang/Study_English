import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { URL } from "node:url";
import { z } from "zod";
import { createPool } from "./db.ts";
import { getRunning, startOrSwitch, stopTimer } from "./timer-service.ts";

const pool = createPool();
const port = Number(process.env.TIME_TRACKER_API_PORT ?? 4318);
const devUser = process.env.TIME_TRACKER_DEV_USER_ID;
const id = z.string().uuid();
const bodySchema = z.record(z.string(), z.unknown());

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
           SELECT date_trunc('day', now() AT TIME ZONE timezone) AT TIME ZONE timezone AS day_start,
                  (date_trunc('day', now() AT TIME ZONE timezone) + interval '1 day') AT TIME ZONE timezone AS day_end
             FROM time_tracker.users WHERE id = $1
         ), task_stats AS (
           SELECT t.id,
                  COALESCE(SUM(EXTRACT(EPOCH FROM (
                    LEAST(COALESCE(e.ended_at, now()), b.day_end) - GREATEST(e.started_at, b.day_start)
                  ))) FILTER (WHERE e.started_at < b.day_end AND COALESCE(e.ended_at, now()) > b.day_start), 0)::int AS today_seconds,
                  COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(e.ended_at, now()) - e.started_at))), 0)::int AS total_seconds
             FROM time_tracker.tasks t CROSS JOIN bounds b
             LEFT JOIN time_tracker.time_entries e ON e.task_id = t.id AND e.user_id = $1
            WHERE t.owner_id = $1 GROUP BY t.id
         )
         SELECT p.id,p.name,p.description,p.color,p.status,
                COALESCE(json_agg(json_build_object(
                  'id',t.id,'name',t.name,'description',t.description,'status',t.status,
                  'todaySeconds',COALESCE(s.today_seconds,0),'totalSeconds',COALESCE(s.total_seconds,0)
                ) ORDER BY t.created_at) FILTER (WHERE t.id IS NOT NULL),'[]') tasks
           FROM time_tracker.projects p
           LEFT JOIN time_tracker.tasks t ON t.project_id=p.id AND t.owner_id=p.owner_id
           LEFT JOIN task_stats s ON s.id=t.id
          WHERE p.owner_id=$1 GROUP BY p.id ORDER BY p.status,p.created_at`,
        [uid],
      ),
      getRunning(pool, uid),
      pool.query(
        `WITH bounds AS (
           SELECT date_trunc('day', now() AT TIME ZONE timezone) AT TIME ZONE timezone AS day_start,
                  (date_trunc('day', now() AT TIME ZONE timezone) + interval '1 day') AT TIME ZONE timezone AS day_end
             FROM time_tracker.users WHERE id = $1
         )
         SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (
                  LEAST(COALESCE(e.ended_at, now()), b.day_end) - GREATEST(e.started_at, b.day_start)
                ))), 0)::int AS seconds
           FROM time_tracker.time_entries e CROSS JOIN bounds b
          WHERE e.user_id=$1 AND e.started_at < b.day_end AND COALESCE(e.ended_at,now()) > b.day_start`,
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
    const b = await readBody(req);
    const name = z.string().trim().min(1).max(120).parse(b.name);
    const color = z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .parse(b.color ?? "#6c5ce7");
    const result = await pool.query(
      `INSERT INTO time_tracker.projects(owner_id,name,description,color) VALUES($1,$2,$3,$4) RETURNING *`,
      [uid, name, b.description ?? null, color],
    );
    return send(res, 201, result.rows[0]);
  }
  if (url.pathname === "/api/tasks" && req.method === "POST") {
    const b = await readBody(req);
    const taskName = z.string().trim().min(1).max(160).parse(b.name);
    const projectId = id.parse(b.projectId);
    const start = Boolean(b.start);
    const result = await pool.query(
      `INSERT INTO time_tracker.tasks(project_id,owner_id,name,description) SELECT id,$1,$2,$3 FROM time_tracker.projects WHERE id=$4 AND owner_id=$1 AND status='active' RETURNING *`,
      [uid, taskName, b.description ?? null, projectId],
    );
    if (!result.rowCount)
      throw Object.assign(new Error("Project not found or archived"), {
        status: 404,
      });
    if (start) await startOrSwitch(pool, uid, result.rows[0].id);
    return send(res, 201, result.rows[0]);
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
  const completeMatch = url.pathname.match(
    /^\/api\/tasks\/([0-9a-f-]+)\/complete$/i,
  );
  if (completeMatch && req.method === "POST") {
    const taskId = id.parse(completeMatch[1]);
    const running = await getRunning(pool, uid);
    if (running?.taskId === taskId) await stopTimer(pool, uid, "complete");
    const q = await pool.query(
      `UPDATE time_tracker.tasks SET status='completed',completed_at=now(),updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [taskId, uid],
    );
    return send(
      res,
      q.rowCount ? 200 : 404,
      q.rows[0] ?? { error: "Not found" },
    );
  }
  if (url.pathname === "/api/entries" && req.method === "GET") {
    const result = await pool.query(
      `SELECT e.id,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.stop_reason AS "stopReason",e.note,t.id AS "taskId",t.name AS "taskName",p.id AS "projectId",p.name AS "projectName",p.color FROM time_tracker.time_entries e JOIN time_tracker.tasks t ON (t.id,t.owner_id)=(e.task_id,e.user_id) JOIN time_tracker.projects p ON (p.id,p.owner_id)=(t.project_id,t.owner_id) WHERE e.user_id=$1 ORDER BY e.started_at DESC LIMIT 500`,
      [uid],
    );
    return send(res, 200, { entries: result.rows });
  }
  return send(res, 404, { error: "Not found" });
}

const server = createServer((req, res) =>
  {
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
  },
);
server.listen(port, "127.0.0.1", () =>
  console.log(`Time Tracker API listening on http://127.0.0.1:${port}`),
);
process.on("SIGTERM", () => server.close(() => pool.end()));
