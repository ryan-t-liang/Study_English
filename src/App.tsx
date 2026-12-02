import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { duration, entryOverlapSeconds, formatDuration } from "./lib/time";
import type { Dashboard, Entry, Project, Running, Task } from "./types";

type Page = "today" | "projects" | "entries" | "reports";
type Modal =
  | { type: "project"; project?: Project }
  | { type: "task"; projectId?: string; task?: Task }
  | { type: "entry"; entry?: Entry }
  | null;
const nav = [
  { id: "today" as const, label: "今日", icon: Clock3 },
  { id: "projects" as const, label: "项目", icon: FolderKanban },
  { id: "entries" as const, label: "记录", icon: History },
  { id: "reports" as const, label: "统计", icon: BarChart3 },
];

export default function App() {
  const [page, setPage] = useState<Page>("today");
  const [settings, setSettings] = useState(false);
  const [data, setData] = useState<Dashboard | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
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
      const [dashboard, history] = await Promise.all([
        api.dashboard(),
        api.entries(),
      ]);
      setData(dashboard);
      setEntries(history.entries);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法连接工时服务");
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
  const action = async (work: () => Promise<unknown>) => {
    try {
      setError("");
      await work();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作失败");
    }
  };
  const title = settings ? "设置" : nav.find((item) => item.id === page)?.label;
  return (
    <div className="desktop-app">
      <header className="titlebar">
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
              aria-label="设置"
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
              新建
            </button>
          )}
          {settings && (
            <button className="plain-button" onClick={() => setSettings(false)}>
              完成
            </button>
          )}
        </div>
      </header>
      {error && (
        <div className="inline-error">
          <span>{error}</span>
          <button onClick={load}>重试</button>
        </div>
      )}
      <main className="viewport">
        {loading ? (
          <div className="loading-state">正在同步…</div>
        ) : (
          data &&
          (settings ? (
            <SettingsView theme={theme} setTheme={setTheme} />
          ) : (
            <>
              {page === "today" && (
                <Today
                  data={data}
                  searchRef={searchRef}
                  onStart={(taskId) => action(() => api.start(taskId))}
                  onStop={() => action(api.stop)}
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
                  entries={entries}
                  onNew={() => setModal({ type: "entry" })}
                  onEdit={(entry) => setModal({ type: "entry", entry })}
                  onDelete={(entry) =>
                    confirm(`删除「${entry.taskName}」的这条工时？`) &&
                    action(() => api.deleteEntry(entry.id))
                  }
                />
              )}
              {page === "reports" && (
                <Reports entries={entries} projects={data.projects} />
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
              <span>{item.label}</span>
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
            });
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
          <span>今日累计</span>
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
          placeholder="搜索项目或任务"
        />
        <kbd>⌘K</kbd>
      </label>
      <section className="tree">
        <div className="section-heading">
          <span>项目与任务</span>
          <button onClick={onNewProject}>
            <Plus size={14} />
            项目
          </button>
        </div>
        {!projects.length ? (
          <div className="compact-empty">没有匹配的项目或任务</div>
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
                      <div className="no-task">暂无进行中的任务</div>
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
          <strong>尚未开始计时</strong>
          <span>从任务列表选择一项开始</span>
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
          {new Date(running.startedAt).toLocaleTimeString("zh-CN", {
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
                  title={task.status === "completed" ? "重新打开" : "完成"}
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
                  title="归档"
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

function EntriesView({
  entries,
  onNew,
  onEdit,
  onDelete,
}: {
  entries: Entry[];
  onNew: () => void;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
}) {
  return (
    <div className="list-page">
      <div className="page-actions">
        <span>{entries.length} 条工时记录</span>
        <button onClick={onNew}>
          <Plus size={14} />
          补录
        </button>
      </div>
      <div className="entry-list">
        {entries.map((entry) => (
          <article className="entry-row" key={entry.id}>
            <span className="entry-color" style={{ background: entry.color }} />
            <div className="entry-main">
              <strong>{entry.taskName}</strong>
              <span>
                {entry.projectName} ·{" "}
                {new Date(entry.startedAt).toLocaleDateString("zh-CN", {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            </div>
            <div className="entry-time">
              <strong>{formatDuration(duration(entry))}</strong>
              <span>{timeRange(entry)}</span>
            </div>
            {entry.endedAt && (
              <div className="entry-actions">
                <button aria-label="编辑工时" onClick={() => onEdit(entry)}>
                  <Pencil size={13} />
                </button>
                <button aria-label="删除工时" onClick={() => onDelete(entry)}>
                  <Trash2 size={13} />
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function Reports({
  entries,
  projects,
}: {
  entries: Entry[];
  projects: Project[];
}) {
  const [range, setRange] = useState<"day" | "week" | "month" | "custom">(
    "week",
  );
  const [customFrom, setCustomFrom] = useState(
    toDateInput(new Date(Date.now() - 6 * 864e5)),
  );
  const [customTo, setCustomTo] = useState(toDateInput(new Date()));
  const bounds = reportBounds(range, customFrom, customTo);
  const scoped = entries.filter(
    (entry) => entryOverlapSeconds(entry, bounds.start, bounds.end) > 0,
  );
  const total = scoped.reduce(
    (sum, entry) => sum + entryOverlapSeconds(entry, bounds.start, bounds.end),
    0,
  );
  const projectTotals = projects
    .map((project) => ({
      project,
      seconds: scoped
        .filter((entry) => entry.projectId === project.id)
        .reduce(
          (sum, entry) =>
            sum + entryOverlapSeconds(entry, bounds.start, bounds.end),
          0,
        ),
    }))
    .filter((item) => item.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds);
  const exportCsv = () => {
    const rows = [
      ["日期", "项目", "任务", "开始", "结束", "秒数", "备注"],
      ...scoped.map((entry) => [
        new Date(entry.startedAt).toLocaleDateString("zh-CN"),
        entry.projectName,
        entry.taskName,
        entry.startedAt,
        entry.endedAt ?? "",
        String(entryOverlapSeconds(entry, bounds.start, bounds.end)),
        entry.note ?? "",
      ]),
    ];
    const csv =
      "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `time-entry-${toDateInput(new Date())}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="reports-page">
      <div className="range-tabs">
        {(["day", "week", "month", "custom"] as const).map((item) => (
          <button
            className={range === item ? "active" : ""}
            key={item}
            onClick={() => setRange(item)}
          >
            {{ day: "日", week: "周", month: "月", custom: "自定义" }[item]}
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
          <span>至</span>
          <input
            type="date"
            value={customTo}
            onChange={(event) => setCustomTo(event.target.value)}
          />
        </div>
      )}
      <section className="report-total">
        <span>总工时</span>
        <strong>{formatDuration(total)}</strong>
        <button onClick={exportCsv}>
          <Download size={14} />
          CSV
        </button>
      </section>
      <section className="report-section">
        <h2>项目分布</h2>
        {projectTotals.length ? (
          projectTotals.map(({ project, seconds }) => (
            <div className="distribution" key={project.id}>
              <div>
                <span
                  className="color-dot"
                  style={{ background: project.color }}
                />
                <strong>{project.name}</strong>
                <time>{formatShort(seconds)}</time>
              </div>
              <div className="bar">
                <i
                  style={{
                    background: project.color,
                    width: `${total ? (seconds / total) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          ))
        ) : (
          <div className="compact-empty">这个范围还没有工时</div>
        )}
      </section>
    </div>
  );
}

function SettingsView({
  theme,
  setTheme,
}: {
  theme: string;
  setTheme: (theme: "light" | "dark") => void;
}) {
  return (
    <div className="settings-view">
      <section>
        <label>外观</label>
        <div className="theme-picker">
          <button
            className={theme === "light" ? "active" : ""}
            onClick={() => setTheme("light")}
          >
            浅色
          </button>
          <button
            className={theme === "dark" ? "active" : ""}
            onClick={() => setTheme("dark")}
          >
            深色
          </button>
        </div>
      </section>
      <section>
        <label>统计时区</label>
        <span>Asia/Shanghai (UTC+8)</span>
      </section>
      <section>
        <label>快捷键</label>
        <span>⌘K 搜索 · ⌘N 新建任务</span>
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
      ? toLocalDateTime(
          modal.entry?.startedAt
            ? new Date(modal.entry.startedAt)
            : new Date(Date.now() - 3600_000),
        )
      : "",
  );
  const [endedAt, setEndedAt] = useState(
    modal.type === "entry"
      ? toLocalDateTime(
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
          startedAt: new Date(startedAt).toISOString(),
          endedAt: new Date(endedAt).toISOString(),
          note: description,
        });
    } finally {
      setBusy(false);
    }
  };
  const title =
    modal.type === "project"
      ? `${editing ? "编辑" : "新建"}项目`
      : modal.type === "task"
        ? `${editing ? "编辑" : "新建"}任务`
        : `${editing ? "编辑" : "补录"}工时`;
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
            <span>名称</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={isProject ? "项目名称" : "任务名称"}
            />
          </label>
        )}
        {(isTask || modal.type === "entry") && !editing && (
          <label className="form-field">
            <span>项目</span>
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
            <span>任务</span>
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
              <span>开始</span>
              <input
                type="datetime-local"
                value={startedAt}
                onChange={(event) => setStartedAt(event.target.value)}
              />
            </label>
            <label className="form-field">
              <span>结束</span>
              <input
                type="datetime-local"
                value={endedAt}
                onChange={(event) => setEndedAt(event.target.value)}
              />
            </label>
          </div>
        )}
        <label className="form-field">
          <span>{modal.type === "entry" ? "备注" : "描述"}</span>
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
            取消
          </button>
          {isTask && !editing && (
            <button
              className="plain-button"
              disabled={busy || !name || !projectId}
              onClick={() => submit(false)}
            >
              保存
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
            {isTask && !editing ? "保存并开始" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}

function dateLabel(date: Date) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(date);
}
function formatShort(seconds: number) {
  const hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}
function timeRange(entry: Entry) {
  const format = (value: string) =>
    new Date(value).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  return `${format(entry.startedAt)}–${entry.endedAt ? format(entry.endedAt) : "进行中"}`;
}
function toDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function toLocalDateTime(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
function reportBounds(
  range: "day" | "week" | "month" | "custom",
  from: string,
  to: string,
) {
  const now = new Date();
  let start = new Date(now),
    end = new Date(now);
  start.setHours(0, 0, 0, 0);
  end.setHours(24, 0, 0, 0);
  if (range === "week") start = new Date(start.getTime() - 6 * 864e5);
  if (range === "month") start = new Date(now.getFullYear(), now.getMonth(), 1);
  if (range === "custom") {
    start = new Date(`${from}T00:00:00`);
    end = new Date(`${to}T00:00:00`);
    end.setDate(end.getDate() + 1);
  }
  return { start: start.getTime(), end: end.getTime() };
}
function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}
