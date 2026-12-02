import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  Archive,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlay,
  Clock3,
  Download,
  FolderKanban,
  History,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "./lib/i18n";
import { createCsv } from "./lib/csv";
import { beijingDate, beijingDateTimeInput, beijingDayStart, beijingMonthEnd, beijingMonthStart, beijingWeekEnd, beijingWeekStart, formatBeijing, formatBeijingCsv, nextBeijingDayStart, parseBeijingDateTime, shiftBeijingDate } from "./lib/beijing-time";
import { duration, formatDuration } from "./lib/time";
import type { Dashboard, Entry, Project, ReportData, Running, Task } from "./types";

type Page = "today" | "projects" | "entries" | "reports";
type Modal =
  | { type: "project"; project?: Project }
  | { type: "task"; projectId?: string; task?: Task }
  | { type: "entry"; entry?: Entry }
  | null;
const nav = [
  { id: "today" as const, icon: Clock3 },
  { id: "projects" as const, icon: FolderKanban },
  { id: "entries" as const, icon: History },
  { id: "reports" as const, icon: BarChart3 },
];

function startWindowDrag(event: ReactMouseEvent<HTMLElement>) {
  if (
    event.button !== 0 ||
    (event.target as HTMLElement).closest("button, input, select, textarea, a")
  ) return;
  if ("__TAURI_INTERNALS__" in window) {
    event.preventDefault();
    void getCurrentWindow().startDragging().catch((error) => {
      console.error("Unable to start native window dragging", error);
    });
  }
}

export default function App() {
  const [page, setPage] = useState<Page>("today");
  const [settings, setSettings] = useState(false);
  const [data, setData] = useState<Dashboard | null>(null);
  const [recordsRefresh, setRecordsRefresh] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<Modal>(null);
  const [theme, setTheme] = useState<"light" | "dark">(
    (localStorage.getItem("tt-theme") as "light" | "dark") || "light",
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try {
      setError("");
      const dashboard = await api.dashboard();
      setData(dashboard);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("state.offline"));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const refresh = setInterval(load, 30_000);
    return () => clearInterval(refresh);
  }, [load]);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let unlisten: (() => void) | undefined;
    void listen("timer-state-changed", () => void load()).then((dispose) => {
      unlisten = dispose;
    });
    return () => unlisten?.();
  }, [load]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tt-theme", theme);
  }, [theme]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.metaKey) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSettings(false);
        setPage("today");
        requestAnimationFrame(() => searchRef.current?.focus());
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        setModal({ type: "task" });
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const action = async (work: () => Promise<unknown>, syncMenu = false) => {
    try {
      setError("");
      await work();
      if (syncMenu && "__TAURI_INTERNALS__" in window) await api.requestMenuSync().catch(() => undefined);
      await load();
      setRecordsRefresh((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("state.failed"));
    }
  };
  const title = settings ? t("common.settings") : t(`nav.${page}` as "nav.today");
  return (
    <div className="desktop-app">
      <header className="titlebar" onMouseDown={startWindowDrag}>
        <div>
          <h1>{title}</h1>
          {page === "today" && !settings && (
            <span>{dateLabel(new Date())}</span>
          )}
        </div>
        <div className="header-tools">
          {!settings && (
            <button
              className="icon-button"
              aria-label={t("common.settings")}
              onClick={() => setSettings(true)}
            >
              <Settings size={17} />
            </button>
          )}
          {(page === "today" || page === "projects") && !settings && (
            <button
              className="accent-button"
              onClick={() => setModal({ type: "task" })}
            >
              <Plus size={16} />
              {t("common.new")}
            </button>
          )}
          {settings && (
            <button className="plain-button" onClick={() => setSettings(false)}>
              {t("common.done")}
            </button>
          )}
        </div>
      </header>
      {error && (
        <div className="inline-error">
          <span>{error}</span>
          <button onClick={load}>{t("common.retry")}</button>
        </div>
      )}
      <main className="viewport">
        {loading ? (
          <div className="loading-state">{t("state.syncing")}</div>
        ) : (
          (settings ? (
            <SettingsView theme={theme} setTheme={setTheme} onSaved={load} />
          ) : (
            data &&
            <>
              {page === "today" && (
                <Today
                  data={data}
                  searchRef={searchRef}
                  onStart={(taskId) => action(() => api.start(taskId), true)}
                  onStop={() => action(api.stop, true)}
                  onNewProject={() => setModal({ type: "project" })}
                  onNewTask={(projectId) =>
                    setModal({ type: "task", projectId })
                  }
                  onEditTask={(task) => setModal({ type: "task", task })}
                />
              )}
              {page === "projects" && (
                <Projects
                  data={data}
                  onEditProject={(project) =>
                    setModal({ type: "project", project })
                  }
                  onNewProject={() => setModal({ type: "project" })}
                  onNewTask={(projectId) =>
                    setModal({ type: "task", projectId })
                  }
                  onEditTask={(task) => setModal({ type: "task", task })}
                  onUpdate={(kind, itemId, body) =>
                    action(() =>
                      kind === "project"
                        ? api.updateProject(itemId, body)
                        : api.updateTask(itemId, body),
                    )
                  }
                />
              )}
              {page === "entries" && (
                <EntriesView
                  projects={data.projects}
                  refreshKey={recordsRefresh}
                  onNew={() => setModal({ type: "entry" })}
                  onEdit={(entry) => setModal({ type: "entry", entry })}
                  onDelete={(entry) =>
                    confirm(`删除「${entry.taskName}」的这条工时？`) &&
                    action(() => api.deleteEntry(entry.id))
                  }
                />
              )}
              {page === "reports" && (
                <Reports />
              )}
            </>
          ))
        )}
      </main>
      {!settings && (
        <nav className="bottom-nav">
          {nav.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "active" : ""}
              onClick={() => setPage(item.id)}
            >
              <item.icon size={19} />
              <span>{t(`nav.${item.id}` as "nav.today")}</span>
            </button>
          ))}
        </nav>
      )}
      {modal && data && (
        <EditorModal
          modal={modal}
          projects={data.projects}
          close={() => setModal(null)}
          save={async (body) => {
            await action(() => {
              if (modal.type === "project")
                return modal.project
                  ? api.updateProject(modal.project.id, body)
                  : api.createProject(
                      body as {
                        name: string;
                        description?: string;
                        color: string;
                      },
                    );
              if (modal.type === "task")
                return modal.task
                  ? api.updateTask(modal.task.id, body)
                  : api.createTask(
                      body as {
                        projectId: string;
                        name: string;
                        description?: string;
                        start: boolean;
                      },
                    );
              return modal.entry
                ? api.updateEntry(modal.entry.id, body)
                : api.createEntry(body);
            }, modal.type === "task" && body.start === true);
            setModal(null);
          }}
        />
      )}
    </div>
  );
}

function LiveDuration({
  startedAt,
  offset = 0,
}: {
  startedAt: string;
  offset?: number;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      {formatDuration(
        offset +
          Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000)),
      )}
    </>
  );
}

function Today({
  data,
  searchRef,
  onStart,
  onStop,
  onNewProject,
  onNewTask,
  onEditTask,
}: {
  data: Dashboard;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onStart: (id: string) => void;
  onStop: () => void;
  onNewProject: () => void;
  onNewTask: (id: string) => void;
  onEditTask: (task: Task) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    JSON.parse(localStorage.getItem("tt-expanded") || "{}"),
  );
  const toggle = (projectId: string) =>
    setExpanded((current) => {
      const next = { ...current, [projectId]: current[projectId] === false };
      localStorage.setItem("tt-expanded", JSON.stringify(next));
      return next;
    });
  const projects = useMemo(
    () =>
      data.projects
        .filter((project) => project.status === "active")
        .map((project) => ({
          ...project,
          tasks: project.tasks.filter(
            (task) =>
              task.status !== "archived" &&
              `${project.name} ${task.name}`
                .toLowerCase()
                .includes(query.toLowerCase()),
          ),
        }))
        .filter(
          (project) =>
            !query ||
            project.name.toLowerCase().includes(query.toLowerCase()) ||
            project.tasks.length,
        ),
    [data.projects, query],
  );
  return (
    <div className="today-page">
      <section className="today-summary">
        <div>
          <span>{t("today.total")}</span>
          <strong>
            {data.running ? (
              <LiveDuration startedAt={data.asOf} offset={data.todaySeconds} />
            ) : (
              formatDuration(data.todaySeconds)
            )}
          </strong>
        </div>
        <CalendarDays size={21} />
      </section>
      <TimerCard
        running={data.running}
        projects={data.projects}
        asOf={data.asOf}
        onStop={onStop}
      />
      <label className="search-field">
        <Search size={15} />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("today.search")}
        />
        <kbd>⌘K</kbd>
      </label>
      <section className="tree">
        <div className="section-heading">
          <span>{t("today.tree")}</span>
          <button onClick={onNewProject}>
            <Plus size={14} />
            项目
          </button>
        </div>
        {!projects.length ? (
          <div className="compact-empty">{t("today.noMatch")}</div>
        ) : (
          projects.map((project) => {
            const open = expanded[project.id] !== false;
            const projectToday = project.tasks.reduce(
              (sum, task) => sum + Number(task.todaySeconds || 0),
              0,
            );
            return (
              <div className="project-group" key={project.id}>
                <div className="project-line">
                  <button
                    className="disclosure"
                    onClick={() => toggle(project.id)}
                  >
                    {open ? (
                      <ChevronDown size={15} />
                    ) : (
                      <ChevronRight size={15} />
                    )}
                  </button>
                  <span
                    className="color-dot"
                    style={{ background: project.color }}
                  />
                  <button
                    className="project-name"
                    onClick={() => toggle(project.id)}
                  >
                    {project.name}
                  </button>
                  <time>{formatShort(projectToday)}</time>
                  <button
                    className="row-icon"
                    aria-label={`在 ${project.name} 新建任务`}
                    onClick={() => onNewTask(project.id)}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                {open && (
                  <div className="task-list">
                    {project.tasks
                      .filter((task) => task.status === "open")
                      .map((task) => (
                        <TaskLine
                          key={task.id}
                          task={task}
                          running={data.running}
                          asOf={data.asOf}
                          onStart={onStart}
                          onStop={onStop}
                          onEdit={onEditTask}
                        />
                      ))}
                    {!project.tasks.some((task) => task.status === "open") && (
                      <div className="no-task">{t("today.noTasks")}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}

function TimerCard({
  running,
  projects,
  asOf,
  onStop,
}: {
  running: Running | null;
  projects: Project[];
  asOf: string;
  onStop: () => void;
}) {
  if (!running)
    return (
      <section className="timer-card idle">
        <div className="timer-symbol">
          <CirclePlay size={20} />
        </div>
        <div>
          <strong>{t("timer.idle")}</strong>
          <span>{t("timer.idleHint")}</span>
        </div>
      </section>
    );
  const task = projects
    .flatMap((project) => project.tasks)
    .find((item) => item.id === running.taskId);
  return (
    <section className="timer-card running">
      <div className="timer-top">
        <div>
          <span className="eyebrow">
            <i style={{ background: running.color }} />
            {running.projectName}
          </span>
          <strong>{running.taskName}</strong>
        </div>
        <button className="stop-button" onClick={onStop}>
          <Square size={13} fill="currentColor" />
          停止
        </button>
      </div>
      <div className="live-time">
        <LiveDuration startedAt={running.startedAt} />
      </div>
      <div className="timer-meta">
        <span>
          开始于{" "}
          {formatBeijing(running.startedAt, {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
        <span>
          任务今日{" "}
          <LiveDuration
            startedAt={asOf}
            offset={Number(task?.todaySeconds || 0)}
          />
        </span>
      </div>
    </section>
  );
}

function TaskLine({
  task,
  running,
  asOf,
  onStart,
  onStop,
  onEdit,
}: {
  task: Task;
  running: Running | null;
  asOf: string;
  onStart: (id: string) => void;
  onStop: () => void;
  onEdit: (task: Task) => void;
}) {
  const active = running?.taskId === task.id;
  return (
    <div className={`task-line ${active ? "active" : ""}`}>
      <span className="status-ring">{active && <i />}</span>
      <button className="task-title" onDoubleClick={() => onEdit(task)}>
        {task.name}
      </button>
      <time>
        {active ? (
          <LiveDuration
            startedAt={asOf}
            offset={Number(task.todaySeconds || 0)}
          />
        ) : (
          formatShort(Number(task.todaySeconds || 0))
        )}
      </time>
      <button
        className={`task-control ${active ? "stop" : "play"}`}
        aria-label={active ? `停止 ${task.name}` : `开始 ${task.name}`}
        onClick={() => (active ? onStop() : onStart(task.id))}
      >
        {active ? (
          <Pause size={13} fill="currentColor" />
        ) : (
          <Play size={13} fill="currentColor" />
        )}
      </button>
    </div>
  );
}

function Projects({
  data,
  onEditProject,
  onNewProject,
  onNewTask,
  onEditTask,
  onUpdate,
}: {
  data: Dashboard;
  onEditProject: (project: Project) => void;
  onNewProject: () => void;
  onNewTask: (id: string) => void;
  onEditTask: (task: Task) => void;
  onUpdate: (
    kind: "project" | "task",
    id: string,
    body: Record<string, unknown>,
  ) => void;
}) {
  return (
    <div className="list-page">
      <div className="page-actions">
        <span>
          {
            data.projects.filter((project) => project.status === "active")
              .length
          }{" "}
          个进行中项目
        </span>
        <button onClick={onNewProject}>
          <Plus size={14} />
          新建项目
        </button>
      </div>
      {data.projects.map((project) => (
        <section className={`manage-card ${project.status}`} key={project.id}>
          <div className="manage-header">
            <span className="color-dot" style={{ background: project.color }} />
            <div>
              <strong>{project.name}</strong>
              <span>
                {project.tasks.length} 个任务 ·{" "}
                {formatShort(
                  project.tasks.reduce(
                    (sum, task) => sum + Number(task.totalSeconds || 0),
                    0,
                  ),
                )}
              </span>
            </div>
            <button
              className="row-icon"
              onClick={() => onNewTask(project.id)}
              disabled={project.status === "archived"}
            >
              <Plus size={15} />
            </button>
            <button className="row-icon" onClick={() => onEditProject(project)}>
              <Pencil size={14} />
            </button>
            <button
              className="row-icon"
              onClick={() =>
                onUpdate("project", project.id, {
                  status: project.status === "active" ? "archived" : "active",
                })
              }
            >
              {project.status === "active" ? (
                <Archive size={14} />
              ) : (
                <RotateCcw size={14} />
              )}
            </button>
          </div>
          <div className="manage-tasks">
            {project.tasks.map((task) => (
              <div className="manage-task" key={task.id}>
                <span className={`task-status ${task.status}`} />{" "}
                <span>{task.name}</span>
                <time>{formatShort(Number(task.totalSeconds || 0))}</time>
                <button onClick={() => onEditTask(task)}>
                  <Pencil size={13} />
                </button>
                <button
                  title={task.status === "completed" ? t("task.reopen") : t("task.complete")}
                  onClick={() =>
                    onUpdate("task", task.id, {
                      status:
                        task.status === "completed" ? "open" : "completed",
                    })
                  }
                >
                  {task.status === "completed" ? (
                    <RotateCcw size={13} />
                  ) : (
                    <Check size={13} />
                  )}
                </button>
                <button
                  title={t("common.archive")}
                  onClick={() =>
                    onUpdate("task", task.id, {
                      status: task.status === "archived" ? "open" : "archived",
                    })
                  }
                >
                  <Archive size={13} />
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function EntriesView({ projects, refreshKey, onNew, onEdit, onDelete }: {
  projects: Project[];
  refreshKey: number;
  onNew: () => void;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [projectId, setProjectId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState("");
  const [group, setGroup] = useState<"none" | "date" | "project" | "task">("date");
  const [pageSize, setPageSize] = useState<50 | 100 | 200>(50);
  const [page, setPage] = useState<import("./types").EntryPage | null>(null);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [detail, setDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const filters = useMemo(() => {
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (from) params.set("from", beijingDayStart(from));
    if (to) params.set("to", nextBeijingDayStart(to));
    if (projectId) params.set("projectId", projectId);
    if (taskId) params.set("taskId", taskId);
    if (reason) params.set("reason", reason);
    if (state) params.set("state", state);
    return params;
  }, [from, to, projectId, taskId, reason, state, pageSize]);
  const loadPage = useCallback(async (cursor: string | null, snapshot?: string) => {
    const params = new URLSearchParams(filters);
    if (cursor) params.set("cursor", cursor);
    if (snapshot) params.set("snapshot", snapshot);
    setBusy(true);
    try { setPage(await api.entries(`?${params}`)); } finally { setBusy(false); }
  }, [filters]);
  useEffect(() => { setCursors([null]); void loadPage(null); }, [loadPage, refreshKey]);
  const availableTasks = projects.find((project) => project.id === projectId)?.tasks ?? projects.flatMap((project) => project.tasks);
  const grouped = (page?.entries ?? []).reduce<Record<string, Entry[]>>((result, entry) => {
    const key = group === "date" ? formatBeijing(entry.startedAt, { year: "numeric", month: "2-digit", day: "2-digit" }) : group === "project" ? entry.projectName : group === "task" ? entry.taskName : t("entries.all");
    (result[key] ??= []).push(entry); return result;
  }, {});
  const exportCsv = async () => {
    setBusy(true);
    try {
      const params = new URLSearchParams(filters); params.delete("pageSize");
      const all = await api.allEntries(`?${params}`);
      downloadCsv(
        [t("entries.date"),t("entries.projectName"),t("entries.taskName"),t("entries.startTime"),t("entries.endTime"),t("entries.seconds"),t("entries.formatted"),t("entries.reason"),t("common.note")],
        all.map((entry) => [beijingDate(entry.startedAt),entry.projectName,entry.taskName,formatBeijingCsv(entry.startedAt),entry.endedAt ? formatBeijingCsv(entry.endedAt) : "",String(duration(entry)),formatDuration(duration(entry)),entry.stopReason ?? "",entry.note ?? ""]),
        `time-entry-${beijingDate()}.csv`,
      );
    } finally { setBusy(false); }
  };
  const currentPage = cursors.length;
  return <div className="list-page">
    <div className="page-actions">
      <span>{page?.totalCount ?? 0} 条 · {formatDuration(page?.totalSeconds ?? 0)}</span>
      <button disabled={busy} onClick={exportCsv}><Download size={14} />导出全部</button>
      <button onClick={onNew}><Plus size={14} />{t("entries.add")}</button>
    </div>
    <div className="entry-filters">
      <input type="date" aria-label={t("entries.startDate")} value={from} onChange={(event) => setFrom(event.target.value)} />
      <input type="date" aria-label={t("entries.endDate")} value={to} onChange={(event) => setTo(event.target.value)} />
      <select value={projectId} onChange={(event) => { setProjectId(event.target.value); setTaskId(""); }}><option value="">{t("entries.allProjects")}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
      <select value={taskId} onChange={(event) => setTaskId(event.target.value)}><option value="">{t("entries.allTasks")}</option>{availableTasks.map((task) => <option key={task.id} value={task.id}>{task.name}</option>)}</select>
      <select value={reason} onChange={(event) => setReason(event.target.value)}><option value="">{t("entries.allReasons")}</option><option value="manual">{t("entries.manual")}</option><option value="switch">{t("entries.switch")}</option><option value="complete">{t("entries.complete")}</option><option value="adjustment">{t("entries.adjustment")}</option></select>
      <select value={state} onChange={(event) => setState(event.target.value)}><option value="">{t("entries.allStates")}</option><option value="running">{t("entries.running")}</option><option value="ended">{t("entries.ended")}</option></select>
      <select value={group} onChange={(event) => setGroup(event.target.value as typeof group)}><option value="date">{t("entries.byDate")}</option><option value="project">{t("entries.byProject")}</option><option value="task">{t("entries.byTask")}</option><option value="none">{t("entries.noGroup")}</option></select>
      <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value) as 50 | 100 | 200)}><option value="50">每页 50 条</option><option value="100">每页 100 条</option><option value="200">每页 200 条</option></select>
    </div>
    <div className="entry-list">
      {busy && !page ? <div className="loading-state">正在加载…</div> : Object.entries(grouped).map(([label, items]) => <section className="entry-group" key={label}>
        <h3>{label}<span>{formatDuration(items.reduce((sum, item) => sum + duration(item), 0))}</span></h3>
        {items.map((entry) => <article className="entry-row" key={entry.id} onClick={() => setDetail(detail === entry.id ? null : entry.id)}>
          <span className="entry-color" style={{ background: entry.color }} />
          <div className="entry-main"><strong>{entry.taskName}</strong><span>{entry.projectName} · {formatBeijing(entry.startedAt, { month: "short", day: "numeric" })}</span></div>
          <div className="entry-time"><strong>{formatDuration(duration(entry))}</strong><span>{timeRange(entry)}</span></div>
          {entry.endedAt && <div className="entry-actions"><button aria-label="编辑工时" onClick={(event) => { event.stopPropagation(); onEdit(entry); }}><Pencil size={13} /></button><button aria-label="删除工时" onClick={(event) => { event.stopPropagation(); onDelete(entry); }}><Trash2 size={13} /></button></div>}
          {detail === entry.id && <div className="entry-detail"><span>开始：{formatBeijingCsv(entry.startedAt)}</span><span>结束：{entry.endedAt ? formatBeijingCsv(entry.endedAt) : "进行中"}</span><span>原因：{entry.stopReason ?? "—"}</span><span>备注：{entry.note || "—"}</span></div>}
        </article>)}
      </section>)}
    </div>
    <div className="pagination"><button disabled={currentPage === 1 || busy} onClick={() => { const next = cursors.slice(0, -1); setCursors(next); void loadPage(next[next.length - 1] ?? null, page?.snapshotAt); }}>上一页</button><span>第 {currentPage} 页</span><button disabled={!page?.nextCursor || busy} onClick={() => { const next = [...cursors, page!.nextCursor]; setCursors(next); void loadPage(page!.nextCursor, page!.snapshotAt); }}>下一页</button></div>
  </div>;
}

function Reports() {
  const [range, setRange] = useState<"day" | "week" | "month" | "custom">(
    "week",
  );
  const [customFrom, setCustomFrom] = useState(
    shiftBeijingDate(beijingDate(), -6),
  );
  const [customTo, setCustomTo] = useState(beijingDate());
  const [report, setReport] = useState<ReportData | null>(null);
  const [selectedProject, setSelectedProject] = useState("");
  const dates = reportDateBounds(range, customFrom, customTo);
  useEffect(() => {
    const params = new URLSearchParams({ fromDate: dates.from, toDate: dates.to });
    if (selectedProject) params.set("projectId", selectedProject);
    api.reports(params.toString()).then(setReport).catch(() => setReport(null));
  }, [dates.from, dates.to, selectedProject]);
  const maxDay = Math.max(1, ...(report?.daily.map((item) => item.seconds) ?? []));
  const gradient = report?.projects.reduce<{ parts: string[]; cursor: number }>((acc, item) => { const next = acc.cursor + (report.totalSeconds ? item.seconds / report.totalSeconds * 100 : 0); acc.parts.push(`${item.color} ${acc.cursor}% ${next}%`); acc.cursor = next; return acc; }, { parts: [], cursor: 0 }).parts.join(",") ?? "var(--surface-2) 0 100%";
  return (
    <div className="reports-page">
      <div className="range-tabs">
        {(["day", "week", "month", "custom"] as const).map((item) => (
          <button
            className={range === item ? "active" : ""}
            key={item}
            onClick={() => setRange(item)}
          >
            {{ day: t("reports.day"), week: t("reports.week"), month: t("reports.month"), custom: t("reports.custom") }[item]}
          </button>
        ))}
      </div>
      {range === "custom" && (
        <div className="custom-range">
          <input
            type="date"
            value={customFrom}
            onChange={(event) => setCustomFrom(event.target.value)}
          />
          <span>{t("reports.to")}</span>
          <input
            type="date"
            value={customTo}
            onChange={(event) => setCustomTo(event.target.value)}
          />
        </div>
      )}
      <section className="report-total">
        <span>{t("reports.total")}</span>
        <strong>{formatDuration(report?.totalSeconds ?? 0)}</strong>
      </section>
      <section className="summary-grid">
        <div><span>{t("reports.workDays")}</span><strong>{report?.workDays ?? 0}</strong></div><div><span>{t("reports.average")}</span><strong>{formatShort(report?.workDays ? (report.totalSeconds / report.workDays) : 0)}</strong></div><div><span>{t("reports.maximum")}</span><strong>{formatShort(report?.maxDaySeconds ?? 0)}</strong></div><div><span>{t("reports.counts")}</span><strong>{report?.projectCount ?? 0} / {report?.taskCount ?? 0}</strong></div>
      </section>
      <section className="report-section"><h2>{t("reports.trend")}</h2><div className="trend-chart">{report?.daily.map((item) => <div key={item.date} title={`${item.date} · ${formatDuration(item.seconds)}`}><i style={{ height: `${Math.max(3, item.seconds / maxDay * 100)}%` }} /><span>{item.date.slice(5)}</span></div>)}</div></section>
      <section className="report-section">
        <h2>{t("reports.distribution")}{selectedProject && <button onClick={() => setSelectedProject("")}>{t("reports.all")}</button>}</h2>
        {report?.projects.length ? (<div className="project-distribution"><div className="donut" style={{ background: `conic-gradient(${gradient})` }}><span>{report.projects.length}</span></div><div>
          {report.projects.map((project) => (
            <button className="distribution" key={project.id} onClick={() => setSelectedProject(project.id)}>
              <div>
                <span
                  className="color-dot"
                  style={{ background: project.color }}
                />
                <strong>{project.name}</strong>
                <time>{formatShort(project.seconds)} · {Math.round(project.seconds / report.totalSeconds * 100)}%</time>
              </div>
            </button>
          ))}</div></div>
        ) : (
          <div className="compact-empty">{t("reports.empty")}</div>
        )}
      </section>
      <section className="report-section"><h2>{t("reports.ranking")}</h2><div className="ranking">{report?.tasks.slice(0, 12).map((task, index) => <div key={task.id}><b>{index + 1}</b><span><strong>{task.name}</strong><small>{task.project_name}</small></span><time>{formatShort(task.seconds)}</time></div>)}</div></section>
    </div>
  );
}

function SettingsView({
  theme,
  setTheme,
  onSaved,
}: {
  theme: string;
  setTheme: (theme: "light" | "dark") => void;
  onSaved: () => Promise<void>;
}) {
  const [autostart, setAutostart] = useState(false);
  const [connection, setConnection] = useState<{ configured: boolean; apiBase?: string } | null>(null);
  const [device, setDevice] = useState<import("./types").DeviceInfo | null>(null);
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const [apiBase, setApiBase] = useState("https://gridworks.cn/time-entry-api");
  const [token, setToken] = useState("");
  const [resetStatus, setResetStatus] = useState<import("./types").ResetDeviceAuthResult | null>(null);
  const reconnect = async () => { try { setDevice(await api.device()); setApiOnline(true); } catch { setApiOnline(false); } };
  useEffect(() => { if (!("__TAURI_INTERNALS__" in window)) return; Promise.all([import("@tauri-apps/plugin-autostart").then((item) => item.isEnabled()), api.connectionInfo()]).then(async ([enabled, info]) => { setAutostart(enabled); setConnection(info); if (info.apiBase) setApiBase(info.apiBase); if (info.configured) await reconnect(); }).catch(() => setApiOnline(false)); }, []);
  const toggleAutostart = async () => { const plugin = await import("@tauri-apps/plugin-autostart"); if (autostart) await plugin.disable(); else await plugin.enable(); setAutostart(!autostart); };
  return (
    <div className="settings-view">
      <section>
        <label>{t("settings.appearance")}</label>
        <div className="theme-picker">
          <button
            className={theme === "light" ? "active" : ""}
            onClick={() => setTheme("light")}
          >
            {t("settings.light")}
          </button>
          <button
            className={theme === "dark" ? "active" : ""}
            onClick={() => setTheme("dark")}
          >
            {t("settings.dark")}
          </button>
        </div>
      </section>
      <section><label>业务时区</label><span>{t("settings.timezoneFixed")}</span></section>
      <section><label>{t("settings.autostart")}</label><button className="plain-button" onClick={toggleAutostart}>{autostart ? t("settings.enabled") : t("settings.disabled")}</button></section>
      {"__TAURI_INTERNALS__" in window && <section className="connection-settings">
        <label>{t("settings.connection")}</label>
        <span>{connection?.configured ? `${t("settings.connected")} · ${device?.label ?? "当前 Mac"}` : t("settings.notConnected")}</span>
        <span>{apiOnline === true ? t("settings.apiOnline") : apiOnline === false ? t("settings.apiOffline") : connection?.configured ? "正在检查 API…" : "等待重新配对"}</span>
        {resetStatus && <div className="reset-status"><span>本地清除：{resetStatus.localCleared ? "成功" : "失败"}</span><span>服务端撤销：{resetStatus.serverRevoked ? "成功" : "失败"}</span><small>{resetStatus.message}</small></div>}
        {connection?.configured ? <div className="connection-actions">
          <button className="plain-button" onClick={reconnect}>{t("settings.reconnect")}</button>
          <button className="danger-button" onClick={async () => {
            if (!confirm("将尝试撤销服务端令牌，并清除本地 Keychain 令牌。即使网络异常，本地清除仍会继续。确定重置？")) return;
            const result = await api.resetDeviceAuth();
            setResetStatus(result);
            if (result.localCleared) { setConnection({ configured: false }); setDevice(null); setApiOnline(null); }
          }}>{t("settings.reset")}</button>
        </div> : <>
          <input value={apiBase} onChange={(event) => setApiBase(event.target.value)} placeholder={t("settings.api")} />
          <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={t("settings.token")} />
          <button className="plain-button" onClick={async () => { const info = await api.configureConnection(apiBase, token); setConnection(info); setToken(""); setResetStatus(null); await reconnect(); await onSaved(); }}>{t("settings.connect")}</button>
        </>}
      </section>}
      <section>
        <label>{t("settings.shortcuts")}</label>
        <span>{t("settings.shortcutText")}</span>
      </section>
    </div>
  );
}

function EditorModal({
  modal,
  projects,
  close,
  save,
}: {
  modal: NonNullable<Modal>;
  projects: Project[];
  close: () => void;
  save: (body: Record<string, unknown>) => Promise<void>;
}) {
  const isProject = modal.type === "project",
    isTask = modal.type === "task",
    editing = isProject ? modal.project : isTask ? modal.task : modal.entry;
  const [name, setName] = useState(
    isProject
      ? (modal.project?.name ?? "")
      : isTask
        ? (modal.task?.name ?? "")
        : "",
  );
  const [description, setDescription] = useState(
    isProject
      ? (modal.project?.description ?? "")
      : isTask
        ? (modal.task?.description ?? "")
        : (modal.entry?.note ?? ""),
  );
  const [projectId, setProjectId] = useState(
    isTask
      ? (modal.projectId ??
          projects.find((project) => project.status === "active")?.id ??
          "")
      : modal.type === "entry"
        ? (modal.entry?.projectId ??
          projects.find((project) => project.status === "active")?.id ??
          "")
        : "",
  );
  const tasks =
    projects
      .find((project) => project.id === projectId)
      ?.tasks.filter((task) => task.status !== "archived") ?? [];
  const [taskId, setTaskId] = useState(
    modal.type === "entry" ? (modal.entry?.taskId ?? tasks[0]?.id ?? "") : "",
  );
  const [color, setColor] = useState(
    isProject ? (modal.project?.color ?? "#5e5ce6") : "#5e5ce6",
  );
  const [startedAt, setStartedAt] = useState(
    modal.type === "entry"
      ? beijingDateTimeInput(
          modal.entry?.startedAt
            ? new Date(modal.entry.startedAt)
            : new Date(Date.now() - 3600_000),
        )
      : "",
  );
  const [endedAt, setEndedAt] = useState(
    modal.type === "entry"
      ? beijingDateTimeInput(
          modal.entry?.endedAt ? new Date(modal.entry.endedAt) : new Date(),
        )
      : "",
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (modal.type === "entry" && !modal.entry) setTaskId(tasks[0]?.id ?? "");
  }, [projectId]);
  const submit = async (start = false) => {
    setBusy(true);
    try {
      if (isProject) await save({ name, description, color });
      else if (isTask) await save({ name, description, projectId, start });
      else
        await save({
          taskId,
          startedAt: parseBeijingDateTime(startedAt).toISOString(),
          endedAt: parseBeijingDateTime(endedAt).toISOString(),
          note: description,
          revision: modal.entry?.revision,
        });
    } finally {
      setBusy(false);
    }
  };
  const title = modal.type === "project"
    ? t(editing ? "editor.editProject" : "editor.newProject")
    : modal.type === "task"
      ? t(editing ? "editor.editTask" : "editor.newTask")
      : t(editing ? "editor.editEntry" : "editor.addEntry");
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <div className="sheet">
        <div className="sheet-title">
          <h2>{title}</h2>
          <button onClick={close}>
            <X size={17} />
          </button>
        </div>
        {(isProject || isTask) && (
          <label className="form-field">
            <span>{t("common.name")}</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={isProject ? t("editor.projectName") : t("editor.taskName")}
            />
          </label>
        )}
        {(isTask || modal.type === "entry") && !editing && (
          <label className="form-field">
            <span>{t("common.project")}</span>
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {projects
                .filter((project) => project.status === "active")
                .map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {modal.type === "entry" && !editing && (
          <label className="form-field">
            <span>{t("common.task")}</span>
            <select
              value={taskId}
              onChange={(event) => setTaskId(event.target.value)}
            >
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {modal.type === "entry" && (
          <div className="time-fields">
            <label className="form-field">
              <span>{t("common.start")}</span>
              <input
                type="datetime-local"
                value={startedAt}
                onChange={(event) => setStartedAt(event.target.value)}
              />
            </label>
            <label className="form-field">
              <span>{t("common.end")}</span>
              <input
                type="datetime-local"
                value={endedAt}
                onChange={(event) => setEndedAt(event.target.value)}
              />
            </label>
          </div>
        )}
        <label className="form-field">
          <span>{modal.type === "entry" ? t("common.note") : t("common.description")}</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {isProject && (
          <div className="color-picker">
            {[
              "#5e5ce6",
              "#007aff",
              "#34c759",
              "#ff9500",
              "#ff2d55",
              "#8e8e93",
            ].map((item) => (
              <button
                key={item}
                className={color === item ? "active" : ""}
                style={{ background: item }}
                onClick={() => setColor(item)}
              />
            ))}
          </div>
        )}
        <div className="sheet-actions">
          <button className="plain-button" onClick={close}>
            {t("common.cancel")}
          </button>
          {isTask && !editing && (
            <button
              className="plain-button"
              disabled={busy || !name || !projectId}
              onClick={() => submit(false)}
            >
              {t("common.save")}
            </button>
          )}
          <button
            className="accent-button"
            disabled={
              busy ||
              (modal.type !== "entry" && !name) ||
              (modal.type === "entry" && (!taskId || !startedAt || !endedAt))
            }
            onClick={() => submit(isTask && !editing)}
          >
            {isTask && !editing ? t("editor.saveStart") : t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

function dateLabel(date: Date) {
  return formatBeijing(date, {
    month: "long",
    day: "numeric",
    weekday: "short",
  });
}
function formatShort(seconds: number) {
  const hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}
function timeRange(entry: Entry) {
  const format = (value: string) =>
    formatBeijing(value, {
      hour: "2-digit",
      minute: "2-digit",
    });
  return `${format(entry.startedAt)}–${entry.endedAt ? format(entry.endedAt) : t("entries.running")}`;
}
function reportDateBounds(
  range: "day" | "week" | "month" | "custom",
  customFrom: string,
  customTo: string,
) {
  if (range === "custom") return { from: customFrom, to: customTo };
  const to = beijingDate();
  if (range === "day") return { from: to, to };
  if (range === "month") return { from: beijingMonthStart(to), to: beijingMonthEnd(to) };
  return { from: beijingWeekStart(to), to: beijingWeekEnd(to) };
}
function downloadCsv(header: string[], rows: string[][], filename: string) {
  const csv = createCsv(header, rows);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
