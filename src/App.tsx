import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  Download,
  FolderKanban,
  History,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import { duration, entryOverlapSeconds, formatDuration } from "./lib/time";
import type { Dashboard, Entry, Project } from "./types";
type Page = "today" | "projects" | "entries" | "reports" | "settings";
const labels: { id: Page; label: string; icon: typeof Clock3 }[] = [
  { id: "today", label: "今日", icon: Clock3 },
  { id: "projects", label: "项目", icon: FolderKanban },
  { id: "entries", label: "工时记录", icon: History },
  { id: "reports", label: "统计报表", icon: BarChart3 },
  { id: "settings", label: "设置", icon: Settings },
];
export default function App() {
  const [page, setPage] = useState<Page>("today"),
    [data, setData] = useState<Dashboard | null>(null),
    [entries, setEntries] = useState<Entry[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [tick, setTick] = useState(Date.now()),
    [modal, setModal] = useState<"project" | "task" | null>(null),
    [theme, setTheme] = useState<"light" | "dark">(
      (localStorage.getItem("tt-theme") as any) || "light",
    );
  const load = useCallback(async () => {
    try {
      setError("");
      const [d, e] = await Promise.all([api.dashboard(), api.entries()]);
      setData(d);
      setEntries(e.entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法连接数据库服务");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const r = setInterval(load, 30000),
      t = setInterval(() => setTick(Date.now()), 1000);
    return () => {
      clearInterval(r);
      clearInterval(t);
    };
  }, [load]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tt-theme", theme);
  }, [theme]);
  const action = async (fn: () => Promise<unknown>) => {
    try {
      setError("");
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    }
  };
  const runningSeconds = data?.running
    ? Math.floor((tick - new Date(data.running.startedAt).getTime()) / 1000)
    : 0;
  const liveDelta = data?.running
    ? Math.max(0, Math.floor((tick - new Date(data.asOf).getTime()) / 1000))
    : 0;
  return (
    <div className="app-shell">
      <aside>
        <div className="brand">
          <div className="brand-mark">
            <Clock3 size={21} />
          </div>
          <span>时光</span>
        </div>
        <nav>
          {labels.map((x) => (
            <button
              key={x.id}
              className={page === x.id ? "active" : ""}
              onClick={() => setPage(x.id)}
            >
              <x.icon size={18} />
              <span>{x.label}</span>
            </button>
          ))}
        </nav>
        <div className="aside-footer">
          <div className="profile">
            <div className="avatar">R</div>
            <div>
              <strong>个人工作区</strong>
              <small>本地账户</small>
            </div>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <div className="mobile-menu">
            <Menu />
          </div>
          <div>
            <h1>{labels.find((x) => x.id === page)?.label}</h1>
            <p>
              {new Intl.DateTimeFormat("zh-CN", {
                year: "numeric",
                month: "long",
                day: "numeric",
                weekday: "long",
              }).format(new Date())}
            </p>
          </div>
          <div className="header-actions">
            <button
              className="icon-btn"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            {(page === "today" || page === "projects") && (
              <button className="primary" onClick={() => setModal("task")}>
                <Plus size={17} />
                新建任务
              </button>
            )}
          </div>
        </header>
        {error && (
          <div className="error-banner">
            <span>
              <b>数据未同步</b> · {error}
            </span>
            <button onClick={load}>重新连接</button>
          </div>
        )}
        {loading ? (
          <div className="loading">正在连接工时数据库…</div>
        ) : (
          data && (
            <div className="content">
              {page === "today" && (
                <Today
                  data={data}
                  runningSeconds={runningSeconds}
                  liveDelta={liveDelta}
                  onStart={(id) => action(() => api.start(id))}
                  onStop={() => action(api.stop)}
                  onNewProject={() => setModal("project")}
                />
              )}{" "}
              {page === "projects" && (
                <Projects
                  data={data}
                  onNew={() => setModal("project")}
                  onStart={(id) => action(() => api.start(id))}
                />
              )}{" "}
              {page === "entries" && <Entries entries={entries} tick={tick} />}{" "}
              {page === "reports" && <Reports entries={entries} data={data} />}{" "}
              {page === "settings" && (
                <SettingsPage theme={theme} setTheme={setTheme} />
              )}
            </div>
          )
        )}
        {modal && (
          <CreateModal
            type={modal}
            projects={data?.projects ?? []}
            close={() => setModal(null)}
            save={async (body) => {
              await action(() =>
                modal === "project"
                  ? api.createProject(body as any)
                  : api.createTask(body as any),
              );
              setModal(null);
            }}
          />
        )}
      </main>
    </div>
  );
}

function Today({
  data,
  runningSeconds,
  liveDelta,
  onStart,
  onStop,
  onNewProject,
}: {
  data: Dashboard;
  runningSeconds: number;
  liveDelta: number;
  onStart: (id: string) => void;
  onStop: () => void;
  onNewProject: () => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(data.projects.map((p) => [p.id, true])),
  );
  return (
    <>
      <section className="timer-hero">
        {data.running ? (
          <>
            <div className="running-label">
              <span className="pulse" />
              正在计时
            </div>
            <div className="running-context">
              <span style={{ background: data.running.color }} />
              <b>{data.running.projectName}</b>
              <ChevronRight size={14} />
              <strong>{data.running.taskName}</strong>
            </div>
            <div className="timer-digits">{formatDuration(runningSeconds)}</div>
            <div className="timer-meta">
              开始于{" "}
              {new Date(data.running.startedAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
            <button className="stop" onClick={onStop}>
              <Pause size={18} fill="currentColor" />
              停止计时
            </button>
          </>
        ) : (
          <div className="empty-timer">
            <div className="empty-icon">
              <Play size={25} fill="currentColor" />
            </div>
            <h2>准备好开始了吗？</h2>
            <p>从下方选择一个任务开始记录你的专注时间</p>
          </div>
        )}
      </section>
      <div className="metric-row">
        <div className="metric">
          <span>今日总工时</span>
          <b>
            {formatDuration(data.todaySeconds + liveDelta)}
          </b>
          <small>实时统计</small>
        </div>
        <div className="metric">
          <span>当前项目</span>
          <b className="metric-text">{data.running?.projectName ?? "—"}</b>
          <small>{data.running ? "专注进行中" : "尚未开始"}</small>
        </div>
        <div className="metric">
          <span>今日记录</span>
          <b>
            {data.projects.reduce(
              (s, p) => s + p.tasks.filter((t) => t.todaySeconds > 0).length,
              0,
            )}
          </b>
          <small>个活跃任务</small>
        </div>
      </div>
      <section className="panel">
        <div className="panel-title">
          <div>
            <h2>项目与任务</h2>
            <p>点击开始会自动切换当前计时</p>
          </div>
          <button className="secondary" onClick={onNewProject}>
            <Plus size={16} />
            新建项目
          </button>
        </div>
        {data.projects.filter((p) => p.status === "active").length === 0 ? (
          <div className="blank">
            <FolderKanban />
            <b>还没有项目</b>
            <span>新建项目后即可添加任务并开始计时</span>
          </div>
        ) : (
          data.projects
            .filter((p) => p.status === "active")
            .map((p) => (
              <div className="project-block" key={p.id}>
                <button
                  className="project-head"
                  onClick={() => setOpen({ ...open, [p.id]: !open[p.id] })}
                >
                  {open[p.id] ? (
                    <ChevronDown size={17} />
                  ) : (
                    <ChevronRight size={17} />
                  )}
                  <span
                    className="project-dot"
                    style={{ background: p.color }}
                  />
                  <b>{p.name}</b>
                  <em>
                    {p.tasks.filter((t) => t.status === "open").length} 个任务
                  </em>
                  <span className="project-time">
                    {formatDuration(
                      p.tasks.reduce(
                        (s, t) => s + Number(t.todaySeconds || 0),
                        0,
                      ),
                    )}
                  </span>
                </button>
                {open[p.id] && (
                  <div>
                    {p.tasks
                      .filter((t) => t.status === "open")
                      .map((t) => {
                        const active = data.running?.taskId === t.id;
                        return (
                          <div
                            className={`task-row ${active ? "is-active" : ""}`}
                            key={t.id}
                          >
                            <div className="task-state">
                              {active ? <span className="pulse" /> : <span />}
                            </div>
                            <div className="task-info">
                              <b>{t.name}</b>
                              <small>
                                今日{" "}
                                {formatDuration(
                                  Number(t.todaySeconds || 0) +
                                    (active ? liveDelta : 0),
                                )}
                              </small>
                            </div>
                            <button
                              className={active ? "mini-stop" : "mini-play"}
                              onClick={() =>
                                active ? onStop() : onStart(t.id)
                              }
                            >
                              {active ? (
                                <Pause size={15} fill="currentColor" />
                              ) : (
                                <Play size={15} fill="currentColor" />
                              )}
                              {active ? "停止" : "开始"}
                            </button>
                            <button className="ghost">
                              <MoreHorizontal size={18} />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            ))
        )}
      </section>
    </>
  );
}

function Projects({
  data,
  onNew,
  onStart,
}: {
  data: Dashboard;
  onNew: () => void;
  onStart: (id: string) => void;
}) {
  return (
    <>
      <div className="page-intro">
        <div>
          <h2>全部项目</h2>
          <p>管理项目、任务与累计工时</p>
        </div>
        <button className="primary" onClick={onNew}>
          <Plus size={17} />
          新建项目
        </button>
      </div>
      <div className="project-grid">
        {data.projects.map((p) => (
          <article className="project-card" key={p.id}>
            <div className="card-color" style={{ background: p.color }} />
            <div className="card-top">
              <div>
                <small>{p.status === "active" ? "进行中" : "已归档"}</small>
                <h3>{p.name}</h3>
              </div>
              <button className="ghost">
                <MoreHorizontal />
              </button>
            </div>
            <p>{p.description || "暂无项目描述"}</p>
            <div className="card-stats">
              <span>
                <b>{p.tasks.length}</b> 任务
              </span>
              <span>
                <b>
                  {formatDuration(
                    p.tasks.reduce(
                      (s, t) => s + Number(t.totalSeconds || 0),
                      0,
                    ),
                  )}
                </b>{" "}
                累计
              </span>
            </div>
            <div className="card-tasks">
              {p.tasks.slice(0, 3).map((t) => (
                <button
                  key={t.id}
                  onClick={() => t.status === "open" && onStart(t.id)}
                >
                  <span>{t.name}</span>
                  <Play size={14} />
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

function Entries({ entries, tick }: { entries: Entry[]; tick: number }) {
  const [q, setQ] = useState("");
  const filtered = entries.filter((e) =>
    (e.projectName + e.taskName).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <section className="panel table-panel">
      <div className="panel-title">
        <div>
          <h2>工时明细</h2>
          <p>所有记录均来自数据库真实时间戳</p>
        </div>
        <div className="toolbar">
          <label>
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索项目或任务"
            />
          </label>
          <button className="secondary">
            <Download size={16} />
            导出 CSV
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>日期</th>
              <th>项目 / 任务</th>
              <th>开始</th>
              <th>结束</th>
              <th>时长</th>
              <th>结束原因</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.startedAt).toLocaleDateString("zh-CN")}</td>
                <td>
                  <div className="entry-title">
                    <span style={{ background: e.color }} />
                    <div>
                      <b>{e.taskName}</b>
                      <small>{e.projectName}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {new Date(e.startedAt).toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </td>
                <td>
                  {e.endedAt ? (
                    new Date(e.endedAt).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  ) : (
                    <em className="live">进行中</em>
                  )}
                </td>
                <td className="mono">{formatDuration(duration(e, tick))}</td>
                <td>
                  {(
                    {
                      manual: "手动停止",
                      switch: "任务切换",
                      complete: "完成任务",
                      adjustment: "手动调整",
                    } as any
                  )[e.stopReason ?? ""] ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Reports({ entries, data }: { entries: Entry[]; data: Dashboard }) {
  const now = Date.now();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const rangeStart = today.getTime() - 6 * 864e5;
  const rangeEnd = today.getTime() + 864e5;
  const week = entries.filter(
    (entry) =>
      new Date(entry.startedAt).getTime() < rangeEnd &&
      (entry.endedAt ? new Date(entry.endedAt).getTime() : now) > rangeStart,
  );
  const total = week.reduce(
    (sum, entry) =>
      sum + entryOverlapSeconds(entry, rangeStart, rangeEnd, now),
    0,
  );
  const byProject = Object.values(
    week.reduce<
      Record<string, { name: string; color: string; seconds: number }>
    >((accumulator, entry) => {
      accumulator[entry.projectId] ??= {
        name: entry.projectName,
        color: entry.color,
        seconds: 0,
      };
      accumulator[entry.projectId].seconds += entryOverlapSeconds(
        entry,
        rangeStart,
        rangeEnd,
        now,
      );
      return accumulator;
    }, {}),
  ).sort((a, b) => b.seconds - a.seconds);
  const days = Array.from({ length: 7 }, (_, index) => {
      const dayStart = rangeStart + index * 864e5;
      const dayEnd = dayStart + 864e5;
      return {
        label: new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(
          new Date(dayStart),
        ),
        value: week.reduce(
          (sum, entry) =>
            sum + entryOverlapSeconds(entry, dayStart, dayEnd, now),
          0,
        ),
      };
    }),
    max = Math.max(...days.map((d) => d.value), 1);
  return (
    <>
      <div className="metric-row report-metrics">
        <div className="metric">
          <span>本周总工时</span>
          <b>{formatDuration(total)}</b>
          <small>最近 7 天</small>
        </div>
        <div className="metric">
          <span>日均工时</span>
          <b>{formatDuration(Math.floor(total / 7))}</b>
          <small>按自然日计算</small>
        </div>
        <div className="metric">
          <span>活跃项目</span>
          <b>{byProject.length}</b>
          <small>共 {data.projects.length} 个项目</small>
        </div>
      </div>
      <div className="report-grid">
        <section className="panel chart">
          <div className="panel-title">
            <div>
              <h2>每日趋势</h2>
              <p>近 7 天工时分布</p>
            </div>
          </div>
          <div className="bars">
            {days.map((d) => (
              <div className="bar-item" key={d.label}>
                <span>
                  {d.value ? formatDuration(d.value).slice(0, 5) : ""}
                </span>
                <div
                  style={{
                    height: `${Math.max((d.value / max) * 180, d.value ? 8 : 2)}px`,
                  }}
                />
                <small>{d.label}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="panel-title">
            <div>
              <h2>项目占比</h2>
              <p>按本周工时</p>
            </div>
          </div>
          <div className="breakdown">
            {byProject.map((p) => (
              <div key={p.name}>
                <div>
                  <span style={{ background: p.color }} />
                  <b>{p.name}</b>
                  <em>{total ? Math.round((p.seconds / total) * 100) : 0}%</em>
                </div>
                <div className="progress">
                  <span
                    style={{
                      background: p.color,
                      width: `${total ? (p.seconds / total) * 100 : 0}%`,
                    }}
                  />
                </div>
                <small>{formatDuration(p.seconds)}</small>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

function SettingsPage({
  theme,
  setTheme,
}: {
  theme: string;
  setTheme: (x: "light" | "dark") => void;
}) {
  return (
    <section className="panel settings-panel">
      <div className="setting-row">
        <div>
          <b>外观主题</b>
          <p>选择最适合你的界面外观</p>
        </div>
        <select value={theme} onChange={(e) => setTheme(e.target.value as any)}>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
        </select>
      </div>
      <div className="setting-row">
        <div>
          <b>统计时区</b>
          <p>工时按此时区的自然日统计</p>
        </div>
        <select>
          <option>Asia/Shanghai (UTC+8)</option>
        </select>
      </div>
      <div className="setting-row">
        <div>
          <b>开机自动启动</b>
          <p>登录 macOS 后自动在菜单栏运行</p>
        </div>
        <label className="switch">
          <input type="checkbox" />
          <span />
        </label>
      </div>
      <div className="setting-row">
        <div>
          <b>长时间运行提醒</b>
          <p>连续计时 4 小时后提醒核对</p>
        </div>
        <label className="switch">
          <input type="checkbox" defaultChecked />
          <span />
        </label>
      </div>
    </section>
  );
}

function CreateModal({
  type,
  projects,
  close,
  save,
}: {
  type: "project" | "task";
  projects: Project[];
  close: () => void;
  save: (x: any) => Promise<void>;
}) {
  const [name, setName] = useState(""),
    [desc, setDesc] = useState(""),
    [projectId, setProjectId] = useState(
      projects.find((p) => p.status === "active")?.id ?? "",
    ),
    [color, setColor] = useState("#6c5ce7"),
    [busy, setBusy] = useState(false);
  const submit = async (start = false) => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await save(
        type === "project"
          ? { name, description: desc, color }
          : { name, description: desc, projectId, start },
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="modal">
        <div className="modal-head">
          <div>
            <h2>{type === "project" ? "新建项目" : "新建任务"}</h2>
            <p>
              {type === "project"
                ? "用项目组织相关任务与工时"
                : "创建后可立即开始计时"}
            </p>
          </div>
          <button className="icon-btn" onClick={close}>
            <X />
          </button>
        </div>
        {type === "task" && (
          <label className="field">
            <span>所属项目</span>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              {projects
                .filter((p) => p.status === "active")
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>{type === "project" ? "项目" : "任务"}名称</span>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={
              type === "project" ? "例如：官网改版" : "例如：整理需求文档"
            }
          />
        </label>
        <label className="field">
          <span>
            描述 <em>可选</em>
          </span>
          <textarea
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="补充一些上下文…"
          />
        </label>
        {type === "project" && (
          <label className="field">
            <span>标识颜色</span>
            <div className="colors">
              {[
                "#6c5ce7",
                "#0984e3",
                "#00b894",
                "#e17055",
                "#e84393",
                "#2d3436",
              ].map((c) => (
                <button
                  key={c}
                  className={color === c ? "selected" : ""}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </label>
        )}
        <div className="modal-actions">
          <button className="secondary" onClick={close}>
            取消
          </button>
          <button
            className="secondary"
            disabled={busy || !name.trim() || (type === "task" && !projectId)}
            onClick={() => submit(false)}
          >
            保存
          </button>
          {type === "task" && (
            <button
              className="primary"
              disabled={busy || !name.trim() || !projectId}
              onClick={() => submit(true)}
            >
              <Play size={15} fill="currentColor" />
              保存并开始
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
