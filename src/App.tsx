import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Headphones,
  Home,
  Library,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { api, ApiError, fileToBase64 } from "./lib/api";
import type {
  Analytics,
  Answer,
  Batch,
  Dashboard,
  Exam,
  ExamDetail,
  ImportRow,
  Page,
  Question,
  Vocabulary,
} from "./types";

const nav: Array<{ id: Page; label: string; icon: typeof Home }> = [
  { id: "dashboard", label: "学习总览", icon: Home },
  { id: "vocabulary", label: "词汇库", icon: Library },
  { id: "import", label: "每周导入", icon: Upload },
  { id: "exams", label: "考试中心", icon: FileSpreadsheet },
  { id: "mistakes", label: "错题复习", icon: RotateCcw },
  { id: "analytics", label: "学习分析", icon: BarChart3 },
  { id: "settings", label: "系统设置", icon: Settings },
];

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [examSession, setExamSession] = useState<{
    examId: string;
    attemptId: string;
  } | null>(null);
  const [reviewAttemptId, setReviewAttemptId] = useState<string | null>(null);
  const [previewExamId, setPreviewExamId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);
  const notify = (text: string, type: "ok" | "error" = "ok") => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4200);
  };
  if (examSession)
    return (
      <ExamRunner
        {...examSession}
        close={() => {
          setExamSession(null);
          setPage("exams");
        }}
        notify={notify}
      />
    );
  if (reviewAttemptId)
    return (
      <ReviewPanel
        attemptId={reviewAttemptId}
        close={() => setReviewAttemptId(null)}
        notify={notify}
      />
    );
  if (previewExamId)
    return (
      <ExamPreview
        examId={previewExamId}
        close={() => setPreviewExamId(null)}
      />
    );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">LL</div>
          <div>
            <strong>LINGUA LAB</strong>
            <span>Personal English Assessment</span>
          </div>
        </div>
        <nav>
          {nav.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "active" : ""}
              onClick={() => setPage(item.id)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="level">PETS-4</span>
          <p>持续积累，真实评估</p>
        </div>
      </aside>
      <main className="content">
        <PageHeader page={page} />
        <PageContent
          page={page}
          notify={notify}
          startExam={setExamSession}
          reviewAttempt={setReviewAttemptId}
          previewExam={setPreviewExamId}
        />
      </main>
      {toast && (
        <div className={`toast ${toast.type}`}>
          <span>
            {toast.type === "ok" ? (
              <CheckCircle2 size={17} />
            ) : (
              <CircleAlert size={17} />
            )}
          </span>
          {toast.text}
        </div>
      )}
    </div>
  );
}

function PageHeader({ page }: { page: Page }) {
  const current = nav.find((item) => item.id === page)!;
  return (
    <header className="page-header">
      <div>
        <span className="eyebrow">
          LINGUA LAB ·{" "}
          {new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai",
            month: "long",
            day: "numeric",
            weekday: "long",
          }).format(new Date())}
        </span>
        <h1>{current.label}</h1>
      </div>
      <div className="goal">
        <span>目标</span>
        <strong>PETS-3 通过 · PETS-4 训练</strong>
      </div>
    </header>
  );
}

function PageContent({
  page,
  notify,
  startExam,
  reviewAttempt,
  previewExam,
}: {
  page: Page;
  notify: (text: string, type?: "ok" | "error") => void;
  startExam: (value: { examId: string; attemptId: string }) => void;
  reviewAttempt: (attemptId: string) => void;
  previewExam: (examId: string) => void;
}) {
  if (page === "dashboard")
    return <DashboardView startExam={startExam} notify={notify} />;
  if (page === "vocabulary") return <VocabularyView />;
  if (page === "import") return <ImportView notify={notify} />;
  if (page === "exams")
    return (
      <ExamCenter
        startExam={startExam}
        reviewAttempt={reviewAttempt}
        previewExam={previewExam}
        notify={notify}
      />
    );
  if (page === "mistakes") return <MistakesView />;
  if (page === "analytics") return <AnalyticsView />;
  return <SettingsView />;
}

function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    setError("");
    return loader()
      .then(setData)
      .catch((reason) =>
        setError(reason instanceof Error ? reason.message : "加载失败"),
      )
      .finally(() => setLoading(false));
  }, deps);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load };
}

type ModelCatalog = {
  models: string[];
  defaultModel: string;
  scope: string;
};

function useModelPreference(key: string, catalog: ModelCatalog | null) {
  const [model, setModelState] = useState(
    () => window.localStorage.getItem(key) || "",
  );
  useEffect(() => {
    if (!catalog?.models.length) return;
    if (model && catalog.models.includes(model)) return;
    const next = catalog.defaultModel || catalog.models[0];
    setModelState(next);
    window.localStorage.setItem(key, next);
  }, [catalog, key, model]);
  const setModel = (next: string) => {
    setModelState(next);
    window.localStorage.setItem(key, next);
  };
  return [model, setModel] as const;
}

function formatShanghai(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function State({
  loading,
  error,
  children,
}: {
  loading: boolean;
  error: string;
  children: React.ReactNode;
}) {
  if (loading)
    return (
      <div className="state">
        <Loader2 className="spin" />
        正在读取服务器数据
      </div>
    );
  if (error)
    return (
      <div className="state error">
        <CircleAlert />
        <span>{error}</span>
        <button onClick={() => window.location.reload()}>重新连接</button>
      </div>
    );
  return <>{children}</>;
}

function DashboardView({
  startExam,
  notify,
}: {
  startExam: (value: { examId: string; attemptId: string }) => void;
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  const { data, error, loading } = useLoad<Dashboard>(api.dashboard);
  const resume = async () => {
    if (!data?.latestExam) return;
    try {
      const attempt = data.latestExam.attempt_id
        ? { id: data.latestExam.attempt_id }
        : await api.startAttempt(data.latestExam.id, "exam");
      startExam({ examId: data.latestExam.id, attemptId: attempt.id! });
    } catch (reason) {
      notify(
        reason instanceof Error ? reason.message : "无法开始考试",
        "error",
      );
    }
  };
  return (
    <State loading={loading} error={error}>
      <div className="dashboard-grid">
        <section className="hero-card">
          <div>
            <span className="eyebrow">THIS WEEK</span>
            <h2>{data?.week_words || 0} 个新词已进入训练计划</h2>
            <p>
              {data?.latestExam
                ? `${data.latestExam.title} · 覆盖 ${data.latestExam.coverage_verified}/${data.latestExam.coverage_total}`
                : "导入本周词汇后生成第一套综合考试。"}
            </p>
          </div>
          {data?.latestExam && (
            <button className="primary" onClick={resume}>
              {data.latestExam.attempt_status === "in_progress"
                ? "继续考试"
                : "开始考试"}
              <ChevronRight size={17} />
            </button>
          )}
        </section>
        <div className="metric-row">
          <Metric
            label="累计词汇"
            value={data?.vocabulary_count || 0}
            suffix="words"
          />
          <Metric
            label="本周新增"
            value={data?.week_words || 0}
            suffix="words"
          />
          <Metric
            label="累计考试"
            value={data?.exam_count || 0}
            suffix="exams"
          />
          <Metric label="待强化" value={data?.weak_count || 0} suffix="words" />
        </div>
        <section className="panel span-2">
          <PanelTitle title="最近 8 周" subtitle="词汇输入与考试完成情况" />
          <div className="week-bars">
            {(data?.batches || [])
              .slice()
              .reverse()
              .map((batch) => (
                <div key={batch.id}>
                  <div
                    className="bar"
                    style={{
                      height: `${Math.max(12, Math.min(120, batch.item_count / 3))}px`,
                    }}
                  >
                    <span>{batch.item_count}</span>
                  </div>
                  <small>{batch.label}</small>
                </div>
              ))}
            {!data?.batches.length && <Empty text="还没有周次数据" />}
          </div>
        </section>
        <section className="panel">
          <PanelTitle title="能力概览" subtitle="来自已提交考试" />
          <div className="skills">
            {[
              "vocabulary",
              "reading",
              "listening",
              "translation",
              "speaking",
              "writing",
            ].map((skill) => {
              const score =
                data?.skills.find((item) => item.section_type === skill)
                  ?.score || 0;
              return (
                <div key={skill}>
                  <span>{labelSkill(skill)}</span>
                  <div>
                    <i style={{ width: `${score}%` }} />
                  </div>
                  <strong>{score || "—"}</strong>
                </div>
              );
            })}
          </div>
        </section>
        <section className="panel span-3">
          <PanelTitle title="历史批次" subtitle="每次导入都保留独立来源记录" />
          <div className="batch-strip">
            {data?.batches.map((batch) => (
              <article key={batch.id}>
                <span>{batch.week_start}</span>
                <strong>{batch.label}</strong>
                <p>
                  {batch.item_count} 个词 ·{" "}
                  {batch.exam_count ? "已组卷" : "待组卷"}
                </p>
              </article>
            ))}
            {!data?.batches.length && (
              <Empty text="从“每周导入”开始建立学习档案" />
            )}
          </div>
        </section>
      </div>
    </State>
  );
}

function Metric({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number;
  suffix: string;
}) {
  return (
    <article className="metric">
      <span>{label}</span>
      <strong>{value.toLocaleString()}</strong>
      <small>{suffix}</small>
    </article>
  );
}
function PanelTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="panel-title">
      <div>
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="empty">
      <FlaskConical size={23} />
      <span>{text}</span>
    </div>
  );
}
function labelSkill(value: string) {
  return (
    (
      {
        vocabulary: "词汇",
        reading: "阅读",
        listening: "听力",
        translation: "翻译",
        speaking: "口语",
        writing: "写作",
      } as Record<string, string>
    )[value] || value
  );
}

function ImportView({
  notify,
}: {
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  const [type, setType] = useState<"xlsx" | "csv" | "paste">("xlsx");
  const [paste, setPaste] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{
    rows: ImportRow[];
    total: number;
    warnings: number;
    boldCount: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastBatchId, setLastBatchId] = useState<string | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [label, setLabel] = useState(isoWeekLabel());
  const [weekStart, setWeekStart] = useState(shanghaiDate());
  const runPreview = async () => {
    setBusy(true);
    try {
      const content =
        type === "paste"
          ? paste
          : file
            ? type === "xlsx"
              ? await fileToBase64(file)
              : await file.text()
            : "";
      setPreview(await api.preview({ type, content, name: file?.name }));
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "预览失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const batch = await api.confirmImport({
        label,
        weekStart,
        sourceType: type,
        sourceName: file?.name,
        rows: preview.rows,
      });
      setLastBatchId(batch.id);
      notify(`已导入 ${preview.total} 个词条`);
      setPreview(null);
      setPaste("");
      setFile(null);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "导入失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const analyze = async () => {
    if (!lastBatchId) return;
    setAnalysisBusy(true);
    try {
      const result = await api.analyzeBatch(lastBatchId);
      notify(
        `AI 已分析 ${result.analyzed} 个词，发现 ${result.warnings} 条需确认项`,
      );
    } catch (reason) {
      notify(
        reason instanceof Error ? reason.message : "AI 词汇分析失败",
        "error",
      );
    } finally {
      setAnalysisBusy(false);
    }
  };
  return (
    <div className="stack">
      <section className="panel import-panel">
        <PanelTitle
          title="创建 Vocabulary Batch"
          subtitle="支持墨墨导出文件、现有双 Sheet Excel 和直接粘贴"
        />
        <div className="tabs">
          {(["xlsx", "csv", "paste"] as const).map((item) => (
            <button
              className={type === item ? "active" : ""}
              onClick={() => {
                setType(item);
                setPreview(null);
              }}
              key={item}
            >
              {item === "xlsx"
                ? "Excel 文件"
                : item === "csv"
                  ? "CSV 文件"
                  : "粘贴列表"}
            </button>
          ))}
        </div>
        <div className="import-meta">
          <label>
            批次名称
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label>
            周开始日期
            <input
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
            />
          </label>
        </div>
        {type === "paste" ? (
          <textarea
            className="paste-area"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={"每行一个单词，可用 Tab 或逗号分隔释义\nexample\t例子"}
          />
        ) : (
          <label className="dropzone">
            <Upload />
            <strong>
              {file ? file.name : `选择 ${type.toUpperCase()} 文件`}
            </strong>
            <span>
              {type === "xlsx"
                ? "自动识别“默写回顾”和“答案对照”，保留加粗标记"
                : "自动识别英文和释义列名"}
            </span>
            <input
              type="file"
              accept={type === "xlsx" ? ".xlsx,.xls" : ".csv,text/csv"}
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>
        )}
        <button
          className="primary"
          disabled={busy || (type === "paste" ? !paste.trim() : !file)}
          onClick={runPreview}
        >
          {busy ? <Loader2 className="spin" /> : <Search />}导入前预览
        </button>
      </section>
      {preview && (
        <section className="panel">
          <div className="preview-head">
            <div>
              <h3>导入预览</h3>
              <p>
                {preview.total} 条 · {preview.warnings} 条需确认 ·{" "}
                {preview.boldCount} 条原始加粗
              </p>
            </div>
            <button className="primary" disabled={busy} onClick={confirm}>
              确认写入服务器
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>原始单词</th>
                  <th>原始释义</th>
                  <th>来源</th>
                  <th>质量检查</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, 100).map((row, index) => (
                  <tr key={`${row.word}-${index}`}>
                    <td>{row.sequence}</td>
                    <td>
                      <input
                        value={row.word}
                        onChange={(e) =>
                          setPreview({
                            ...preview,
                            rows: preview.rows.map((item, i) =>
                              i === index
                                ? { ...item, word: e.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </td>
                    <td>
                      <input
                        value={row.meaning}
                        onChange={(e) =>
                          setPreview({
                            ...preview,
                            rows: preview.rows.map((item, i) =>
                              i === index
                                ? { ...item, meaning: e.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </td>
                    <td>
                      {row.wasBold ? (
                        <span className="badge amber">原始加粗</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {row.validationStatus === "warning" ? (
                        <span className="warning">{row.validationReason}</span>
                      ) : (
                        <span className="good">通过</span>
                      )}
                    </td>
                    <td>
                      <button
                        className="icon"
                        onClick={() =>
                          setPreview({
                            ...preview,
                            total: preview.total - 1,
                            rows: preview.rows.filter((_, i) => i !== index),
                          })
                        }
                      >
                        <X size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.rows.length > 100 && (
              <p className="table-note">
                预览前 100 条，确认时将导入全部 {preview.rows.length} 条。
              </p>
            )}
          </div>
        </section>
      )}
      {lastBatchId && !preview && (
        <section className="panel analysis-cta">
          <div>
            <h3>批次已安全写入</h3>
            <p>
              原始单词与释义已保留。你可以让 AI
              补充词性、音标、主题和质量建议；AI 不会直接覆盖原始内容。
            </p>
          </div>
          <button className="primary" disabled={analysisBusy} onClick={analyze}>
            {analysisBusy ? <Loader2 className="spin" /> : <Brain />}AI
            分析这个批次
          </button>
        </section>
      )}
    </div>
  );
}

function VocabularyView() {
  const [search, setSearch] = useState("");
  const { data, error, loading } = useLoad(
    () => api.vocabulary(search),
    [search],
  );
  return (
    <State loading={loading} error={error}>
      <section className="panel">
        <div className="toolbar">
          <div className="search">
            <Search />
            <input
              placeholder="搜索单词或中文释义"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <span>{data?.total || 0} 个标准词条</span>
        </div>
        <div className="vocab-grid">
          {data?.items.map((word) => (
            <article className="word-card" key={word.id}>
              <div>
                <span
                  className={`mastery ${word.mastery_status.toLowerCase()}`}
                >
                  {word.mastery_status}
                </span>
                <strong>{word.canonical_word}</strong>
                <p>{word.core_meaning || "暂无释义"}</p>
              </div>
              <div className="word-meta">
                <span>{word.difficulty}</span>
                <span>出现 {word.occurrence_count} 次</span>
                <span>{word.batches?.join(" · ")}</span>
              </div>
            </article>
          ))}
          {!data?.items.length && <Empty text="没有匹配的词汇" />}
        </div>
      </section>
    </State>
  );
}

function ExamCenter({
  startExam,
  reviewAttempt,
  previewExam,
  notify,
}: {
  startExam: (value: { examId: string; attemptId: string }) => void;
  reviewAttempt: (attemptId: string) => void;
  previewExam: (examId: string) => void;
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  const exams = useLoad<Exam[]>(api.exams);
  const batches = useLoad<Batch[]>(api.batches);
  const models = useLoad<ModelCatalog>(api.models);
  const [selectedModel, setSelectedModel] = useModelPreference(
    "lingua-exam-model",
    models.data,
  );
  const [batchId, setBatchId] = useState("");
  const [title, setTitle] = useState("本周综合英语能力考试");
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    setBusy(true);
    try {
      await api.generateExam(batchId, title, selectedModel);
      notify("考试生成完成，覆盖率已验证为 100%");
      await exams.reload();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "生成失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const enter = async (exam: Exam, mode: "exam" | "practice") => {
    try {
      const running = exam.attempts.find(
        (attempt) => attempt.status === "in_progress",
      );
      const attempt =
        running
          ? running
          : await api.startAttempt(exam.id, mode);
      startExam({ examId: exam.id, attemptId: attempt.id! });
    } catch (reason) {
      notify(
        reason instanceof Error ? reason.message : "无法开始考试",
        "error",
      );
    }
  };
  return (
    <div className="stack">
      <section className="panel generator">
        <div>
          <span className="eyebrow">AI EXAM GENERATOR</span>
          <h2>从词汇批次生成完整综合考试</h2>
          <p>
            生成前执行质量检查和覆盖映射；只有每个有效词均已关联题目时才能发布。
          </p>
          <div className="model-line">
            <Brain size={14} />
            组卷模型：
            <strong>
              {selectedModel || "正在读取可用模型"}
            </strong>
          </div>
        </div>
        <div className="generator-form">
          <label className="model-select">
            <span>组卷模型（当前业务空间可用文本模型）</span>
            <select
              value={selectedModel}
              disabled={models.loading || !models.data?.models.length}
              onChange={(event) => setSelectedModel(event.target.value)}
            >
              {models.data?.models.map((model) => (
                <option value={model} key={model}>
                  {model}
                </option>
              ))}
            </select>
          </label>
          {models.error && <small className="inline-error">{models.error}</small>}
          <select value={batchId} onChange={(e) => setBatchId(e.target.value)}>
            <option value="">选择词汇批次</option>
            {batches.data?.map((batch) => (
              <option value={batch.id} key={batch.id}>
                {batch.label} · {batch.item_count} 词
              </option>
            ))}
          </select>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
          <button
            className="primary"
            disabled={!batchId || !selectedModel || busy}
            onClick={generate}
          >
            {busy ? <Loader2 className="spin" /> : <Sparkles />}生成考试
          </button>
        </div>
      </section>
      <State loading={exams.loading} error={exams.error}>
        <section className="exam-library">
          <div className="library-heading">
            <div>
              <span className="eyebrow">GENERATED QUESTION BANK</span>
              <h2>已生成题库</h2>
              <p>每张试卷永久保留；重复作答会新建记录，不覆盖历史成绩。</p>
            </div>
            <strong>{exams.data?.length || 0} 套</strong>
          </div>
          {exams.data?.map((exam) => {
            const running = exam.attempts.find(
              (attempt) => attempt.status === "in_progress",
            );
            return (
              <article className="exam-record" key={exam.id}>
                <div className="exam-record-main">
                  <div className="exam-icon">
                    <BookOpen />
                  </div>
                  <div className="exam-info">
                    <div>
                      <span className="badge">{exam.batch_label}</span>
                      <span className={`badge ${exam.status}`}>
                        {exam.status}
                      </span>
                    </div>
                    <h3>{exam.title}</h3>
                    <p>
                      生成于 {formatShanghai(exam.created_at)} · 模型 {" "}
                      {exam.generated_by || "未记录"} · 词汇覆盖 {" "}
                      {exam.coverage_verified}/{exam.coverage_total}
                    </p>
                  </div>
                  <div className="exam-actions">
                    <button onClick={() => previewExam(exam.id)}>
                      <BookOpen size={14} />查看题库
                    </button>
                    <button onClick={() => enter(exam, "practice")}>
                      练习模式
                    </button>
                    <button
                      className="primary"
                      onClick={() => enter(exam, "exam")}
                    >
                      {running
                        ? "继续作答"
                        : exam.attempt_count > 0
                          ? "重新考试"
                          : "开始考试"}
                    </button>
                  </div>
                </div>
                <div className="attempt-history">
                  <div className="attempt-history-title">
                    <strong>作答记录</strong>
                    <span>{exam.attempt_count} 次</span>
                  </div>
                  {exam.attempts.map((attempt, index) => (
                    <div className="attempt-row" key={attempt.id}>
                      <span>
                        第 {exam.attempts.length - index} 次 · {" "}
                        {attempt.mode === "practice" ? "练习" : "考试"}
                      </span>
                      <time>{formatShanghai(attempt.started_at)}</time>
                      <em className={`attempt-status ${attempt.status}`}>
                        {attempt.status === "in_progress"
                          ? "进行中"
                          : attempt.status === "scored"
                            ? "已完成"
                            : "已提交"}
                      </em>
                      <strong>
                        {attempt.score == null
                          ? "—"
                          : `${Number(attempt.score)}/${Number(attempt.max_score || 0)}`}
                      </strong>
                      {attempt.status === "in_progress" ? (
                        <button
                          onClick={() =>
                            startExam({
                              examId: exam.id,
                              attemptId: attempt.id,
                            })
                          }
                        >
                          继续
                        </button>
                      ) : (
                        <button onClick={() => reviewAttempt(attempt.id)}>
                          查看记录
                        </button>
                      )}
                    </div>
                  ))}
                  {!exam.attempts.length && (
                    <p className="no-attempts">尚无作答记录</p>
                  )}
                </div>
              </article>
            );
          })}
          {!exams.data?.length && (
            <Empty text="尚未生成考试；未配置 AI 时系统会明确提示，不会创建伪考试" />
          )}
        </section>
      </State>
    </div>
  );
}

function ExamPreview({ examId, close }: { examId: string; close: () => void }) {
  const state = useLoad<ExamDetail>(() => api.exam(examId), [examId]);
  const sections = useMemo(() => {
    const grouped = new Map<string, { title: string; questions: Question[] }>();
    for (const question of state.data?.questions || []) {
      const current = grouped.get(question.section_id) || {
        title: question.section_title,
        questions: [],
      };
      current.questions.push(question);
      grouped.set(question.section_id, current);
    }
    return [...grouped.values()];
  }, [state.data]);
  return (
    <div className="preview-shell">
      <header className="preview-header">
        <button className="icon" onClick={close}>
          <ChevronLeft />
        </button>
        <div>
          <span className="eyebrow">QUESTION BANK PREVIEW</span>
          <h1>{state.data?.title || "题库预览"}</h1>
          {state.data && (
            <p>
              生成模型 {state.data.generated_by || "未记录"} · {" "}
              {state.data.questions.length} 道题 · 覆盖 {" "}
              {state.data.coverage_verified}/{state.data.coverage_total}
            </p>
          )}
        </div>
        <span className="preview-note">预览不显示参考答案</span>
      </header>
      <State loading={state.loading} error={state.error}>
        <main className="preview-sections">
          {sections.map((section, sectionIndex) => (
            <section key={`${section.title}-${sectionIndex}`}>
              <div className="preview-section-title">
                <span>{String(sectionIndex + 1).padStart(2, "0")}</span>
                <h2>{section.title}</h2>
                <em>{section.questions.length} 题</em>
              </div>
              {section.questions.map((question, questionIndex) => (
                <article key={question.id}>
                  <strong>{questionIndex + 1}</strong>
                  <div>
                    <h3>{question.prompt}</h3>
                    {question.material && <p>{question.material}</p>}
                    {question.options?.length ? (
                      <ol type="A">
                        {question.options.map((option) => (
                          <li key={option}>{option}</li>
                        ))}
                      </ol>
                    ) : null}
                  </div>
                  <span>{question.points} 分</span>
                </article>
              ))}
            </section>
          ))}
        </main>
      </State>
    </div>
  );
}

function ReviewPanel({
  attemptId,
  close,
  notify,
}: {
  attemptId: string;
  close: () => void;
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  const state = useLoad(() => api.results(attemptId), [attemptId]);
  const feedback = useLoad(() => api.feedback(attemptId), [attemptId]);
  const models = useLoad<ModelCatalog>(api.models);
  const [selectedModel, setSelectedModel] = useModelPreference(
    "lingua-analysis-model",
    models.data,
  );
  const [evaluating, setEvaluating] = useState(false);
  const evaluate = async () => {
    setEvaluating(true);
    try {
      const result = await api.evaluate(attemptId, selectedModel);
      await Promise.all([state.reload(), feedback.reload()]);
      notify(`AI 主观题批改与学习建议已保存 · ${result.model}`);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "AI 批改失败", "error");
    } finally {
      setEvaluating(false);
    }
  };
  const report = feedback.data?.find(
    (item) => item.feedback_type === "learning_report",
  )?.content as
    | {
        summary?: string;
        strengths?: string[];
        weaknesses?: string[];
        nextSteps?: string[];
        priorityWords?: string[];
      }
    | undefined;
  return (
    <div className="review-shell">
      <header className="review-header">
        <button className="icon" onClick={close}>
          <ChevronLeft />
        </button>
        <div>
          <span className="eyebrow">EXAM REVIEW</span>
          <h1>考试结果与逐题解析</h1>
        </div>
        {state.data && (
          <div className="review-score">
            <strong>{Number(state.data.attempt.score || 0)}</strong>
            <span>/ {Number(state.data.attempt.max_score || 0)} 客观题分</span>
          </div>
        )}
        <div className="review-ai-controls">
          <label>
            <span>批改与学习建议模型</span>
            <select
              value={selectedModel}
              disabled={models.loading || evaluating}
              onChange={(event) => setSelectedModel(event.target.value)}
            >
              {models.data?.models.map((model) => (
                <option value={model} key={model}>
                  {model}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={evaluating || !selectedModel}
            onClick={evaluate}
          >
            {evaluating ? <Loader2 className="spin" /> : <Sparkles />}
            AI 批改主观题
          </button>
        </div>
      </header>
      <State loading={state.loading} error={state.error}>
        <main className="review-list">
          {report && (
            <section className="review-report">
              <span className="eyebrow">PERSONALIZED REVIEW</span>
              <h2>本次学习建议</h2>
              <p className="model-line">
                生成模型：
                {feedback.data?.find(
                  (item) => item.feedback_type === "learning_report",
                )?.model_name || "未记录"}
              </p>
              <p>{report.summary}</p>
              <div>
                <article>
                  <strong>优势</strong>
                  <ul>
                    {report.strengths?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
                <article>
                  <strong>薄弱点</strong>
                  <ul>
                    {report.weaknesses?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
                <article>
                  <strong>下一步</strong>
                  <ul>
                    {report.nextSteps?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
              </div>
              {report.priorityWords?.length ? (
                <p>优先复习：{report.priorityWords.join(" · ")}</p>
              ) : null}
            </section>
          )}
          {state.data?.items.map((item, index) => (
            <article
              className={`review-item ${item.is_correct === true ? "correct" : item.is_correct === false ? "incorrect" : "subjective"}`}
              key={item.id}
            >
              <div className="review-number">{index + 1}</div>
              <div>
                <div className="review-meta">
                  <span>{item.section_title}</span>
                  <span>{item.points} 分</span>
                  {item.is_correct == null ? (
                    <span className="badge amber">待 AI / 人工批改</span>
                  ) : item.is_correct ? (
                    <span className="good">回答正确</span>
                  ) : (
                    <span className="warning">回答错误</span>
                  )}
                </div>
                <h3>{item.prompt}</h3>
                <dl>
                  <div>
                    <dt>你的答案</dt>
                    <dd>{formatAnswer(item.user_answer) || "未作答"}</dd>
                  </div>
                  {item.correct_answer != null && (
                    <div>
                      <dt>参考答案</dt>
                      <dd>{formatAnswer(item.correct_answer)}</dd>
                    </div>
                  )}
                  {item.explanation && (
                    <div>
                      <dt>解析</dt>
                      <dd>{item.explanation}</dd>
                    </div>
                  )}
                </dl>
              </div>
            </article>
          ))}
        </main>
      </State>
    </div>
  );
}

function formatAnswer(value: unknown) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
function formatClock(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}
function shanghaiDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function isoWeekLabel() {
  const today = new Date(`${shanghaiDate()}T00:00:00+08:00`);
  const date = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `Week ${date.getUTCFullYear()}-${String(week).padStart(2, "0")}`;
}

function MistakesView() {
  const state = useLoad<Analytics>(api.analytics);
  return (
    <State loading={state.loading} error={state.error}>
      <section className="panel">
        <PanelTitle
          title="高频错误词汇"
          subtitle="只统计服务器中真实提交且判定错误的答案"
        />
        <div className="mistake-list">
          {state.data?.mistakes.map((item, index) => (
            <article key={item.id}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <div>
                <strong>{item.canonical_word}</strong>
                <p>{item.core_meaning}</p>
              </div>
              <em>{item.wrong_count} 次错误</em>
            </article>
          ))}
          {!state.data?.mistakes.length && <Empty text="还没有已提交的错题" />}
        </div>
      </section>
    </State>
  );
}
function AnalyticsView() {
  const state = useLoad<Analytics>(api.analytics);
  const models = useLoad<ModelCatalog>(api.models);
  const [selectedModel, setSelectedModel] = useModelPreference(
    "lingua-analysis-model",
    models.data,
  );
  return (
    <State loading={state.loading} error={state.error}>
      <div className="analytics-grid">
        <section className="panel span-3 analytics-provenance">
          <div>
            <Brain />
            <div>
              <h3>学习分析计算方式</h3>
              <p>
                成绩、趋势和掌握度由 PostgreSQL 根据真实作答记录计算，不调用大模型。
              </p>
            </div>
          </div>
          <label className="model-select">
            <span>主观题批改与个性化学习建议模型</span>
            <select
              value={selectedModel}
              disabled={models.loading || !models.data?.models.length}
              onChange={(event) => setSelectedModel(event.target.value)}
            >
              {models.data?.models.map((model) => (
                <option value={model} key={model}>
                  {model}
                </option>
              ))}
            </select>
          </label>
        </section>
        <Metric
          label="已完成考试"
          value={state.data?.summary.attempts || 0}
          suffix="attempts"
        />
        <Metric
          label="客观题正确率"
          value={state.data?.summary.accuracy || 0}
          suffix="percent"
        />
        <section className="panel span-2">
          <PanelTitle title="成绩趋势" subtitle="按北京时间自然周聚合" />
          <div className="trend">
            {state.data?.trend.map((item) => (
              <div key={item.week}>
                <i style={{ height: `${Math.max(4, item.score)}%` }} />
                <strong>{item.score}</strong>
                <span>{item.week}</span>
              </div>
            ))}
            {!state.data?.trend.length && (
              <Empty text="完成第一套考试后显示趋势" />
            )}
          </div>
        </section>
        <section className="panel span-2">
          <PanelTitle
            title="词汇掌握分布"
            subtitle="掌握状态不会因一次答对直接变为 Mastered"
          />
          <div className="mastery-list">
            {state.data?.mastery.map((item) => (
              <div key={item.mastery_status}>
                <span
                  className={`mastery ${item.mastery_status.toLowerCase()}`}
                >
                  {item.mastery_status}
                </span>
                <strong>{item.count}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>
    </State>
  );
}

function SettingsView() {
  const state = useLoad(api.health);
  const download = async (format: "csv" | "json") => {
    const response = await fetch(`${api.base}/api/export/${format}`, {
      headers: import.meta.env.VITE_PERSONAL_TOKEN
        ? { "x-lingua-token": import.meta.env.VITE_PERSONAL_TOKEN }
        : {},
    });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `lingua-lab.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <State loading={state.loading} error={state.error}>
      <div className="settings-grid">
        <section className="panel setting">
          <Brain />
          <div>
            <h3>AI 服务</h3>
            <p>
              {state.data?.aiConfigured
                ? `已配置 · 默认模型 ${state.data.aiModels.examGeneration || "未指定"}`
                : "尚未配置；系统不会伪造 AI 结果"}
            </p>
          </div>
          <span
            className={`status-dot ${state.data?.aiConfigured ? "online" : "offline"}`}
          />
        </section>
        <section className="panel setting">
          <FlaskConical />
          <div>
            <h3>API 与数据库</h3>
            <p>连接正常 · 数据写入 PostgreSQL</p>
          </div>
          <span className="status-dot online" />
        </section>
        <section className="panel export">
          <div>
            <h3>学习数据导出</h3>
            <p>导出词汇来源、验证状态和掌握状态，供后续分析。</p>
          </div>
          <button onClick={() => download("csv")}>
            <Download />
            CSV
          </button>
          <button onClick={() => download("json")}>
            <Download />
            JSON
          </button>
        </section>
        <section className="panel disclosure">
          <h3>隐私与能力边界</h3>
          <ul>
            <li>AI Key 仅在服务端环境变量中保存。</li>
            <li>
              组卷与主观题批改默认使用 {state.data?.aiModels.examGeneration || "未配置"}
              ，可在对应页面从当前业务空间可用模型中手动切换。
            </li>
            <li>学习分析中的成绩、趋势和掌握度由数据库计算，不调用大模型。</li>
            <li>
              口语录音保存到服务端 DATA_DIR；未配置可靠
              STT/发音评估时不生成虚假分数。
            </li>
            <li>听力默认使用浏览器语音合成，并在考试中明确标记来源。</li>
            <li>所有业务时间按 Asia/Shanghai 展示，数据库使用 timestamptz。</li>
          </ul>
        </section>
      </div>
    </State>
  );
}

function ExamRunner({
  examId,
  attemptId,
  close,
  notify,
}: {
  examId: string;
  attemptId: string;
  close: () => void;
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  const examState = useLoad<ExamDetail>(() => api.exam(examId), [examId]);
  const attemptState = useLoad(() => api.attempt(attemptId), [attemptId]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [practiceFeedback, setPracticeFeedback] = useState<Answer | null>(null);
  const started = useRef(Date.now());
  useEffect(() => {
    const update = () => {
      const began = attemptState.data?.started_at
        ? new Date(attemptState.data.started_at).getTime()
        : Date.now();
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - began) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [attemptState.data?.started_at]);
  useEffect(() => {
    if (attemptState.data?.answers)
      setAnswers(
        Object.fromEntries(
          attemptState.data.answers.map((answer: Answer) => [
            answer.question_id,
            answer.user_answer,
          ]),
        ),
      );
  }, [attemptState.data]);
  const questions = examState.data?.questions || [];
  const question = questions[index];
  useEffect(() => setPracticeFeedback(null), [question?.id]);
  const save = async (nextIndex?: number) => {
    if (!question) return;
    setSaving(true);
    try {
      const saved = await api.saveAnswer(attemptId, question.id, {
        answer: answers[question.id] ?? "",
        timeSpentSeconds: Math.round((Date.now() - started.current) / 1000),
        marked: marked.has(question.id),
      });
      if (attemptState.data?.mode === "practice") setPracticeFeedback(saved);
      started.current = Date.now();
      if (nextIndex != null) setIndex(nextIndex);
    } catch (reason) {
      notify(
        reason instanceof Error ? reason.message : "自动保存失败",
        "error",
      );
    } finally {
      setSaving(false);
    }
  };
  const submit = async () => {
    if (
      !confirm(
        `确认提交？仍有 ${questions.filter((q) => answers[q.id] == null || answers[q.id] === "").length} 道未作答。`,
      )
    )
      return;
    await save();
    try {
      const result = await api.submit(attemptId);
      notify(
        `考试已提交，客观题得分 ${result.score || 0}/${result.max_score || 0}`,
      );
      close();
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "提交失败", "error");
    }
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input,textarea,select,[contenteditable=true]"))
        return;
      if (event.key === "ArrowLeft" && index > 0) void save(index - 1);
      if (event.key === "ArrowRight" && index < questions.length - 1)
        void save(index + 1);
      if (event.key.toLowerCase() === "m" && question)
        setMarked((value) => {
          const next = new Set(value);
          next.has(question.id)
            ? next.delete(question.id)
            : next.add(question.id);
          return next;
        });
      const optionIndex = Number(event.key) - 1;
      if (question?.options?.[optionIndex])
        setAnswers((value) => ({
          ...value,
          [question.id]: question.options[optionIndex],
        }));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [index, question, questions.length, answers, marked]);
  if (examState.loading || attemptState.loading)
    return (
      <div className="exam-loading">
        <Loader2 className="spin" />
        恢复考试进度
      </div>
    );
  if (examState.error || attemptState.error || !question)
    return (
      <div className="exam-loading error">
        {examState.error || attemptState.error || "试卷没有题目"}
        <button onClick={close}>返回</button>
      </div>
    );
  const sectionQuestions = questions.filter(
    (item) => item.section_id === question.section_id,
  );
  const sectionIndex = sectionQuestions.findIndex(
    (item) => item.id === question.id,
  );
  return (
    <div className="exam-shell">
      <header className="exam-header">
        <button className="icon" onClick={close}>
          <X />
        </button>
        <div>
          <strong>{examState.data?.title}</strong>
          <span>
            {question.section_title} · {sectionIndex + 1}/
            {sectionQuestions.length}
          </span>
        </div>
        <div className="progress">
          <i style={{ width: `${(100 * (index + 1)) / questions.length}%` }} />
        </div>
        <span className="exam-timer" title="剩余时间">
          <Clock3 size={14} />
          {formatClock(
            Math.max(
              0,
              (examState.data?.duration_minutes || 180) * 60 - elapsedSeconds,
            ),
          )}
        </span>
        <span className="save-state">
          {saving ? "正在保存…" : "已自动保存"}
        </span>
        <button className="submit" onClick={submit}>
          提交考试
        </button>
      </header>
      <div className="exam-body">
        <aside className="question-nav">
          {questions.map((item, i) => (
            <button
              key={item.id}
              className={`${i === index ? "current" : ""} ${answers[item.id] != null && answers[item.id] !== "" ? "answered" : ""} ${marked.has(item.id) ? "marked" : ""}`}
              onClick={() => void save(i)}
            >
              {i + 1}
            </button>
          ))}
        </aside>
        <main className="question-stage">
          <div className="question-meta">
            <span>{labelSkill(question.section_type)}</span>
            <span>{question.difficulty}</span>
            <span>{question.points} 分</span>
          </div>
          <h2>{question.prompt}</h2>
          {question.section_type === "listening" && (
            <Listening material={question.material || ""} />
          )}{" "}
          {question.section_type === "reading" && question.material && (
            <article className="reading-material">{question.material}</article>
          )}
          <AnswerArea
            question={question}
            value={answers[question.id]}
            onChange={(value) =>
              setAnswers({ ...answers, [question.id]: value })
            }
            attemptId={attemptId}
            notify={notify}
          />
          {practiceFeedback && practiceFeedback.is_correct != null && (
            <div
              className={`practice-feedback ${practiceFeedback.is_correct ? "correct" : "incorrect"}`}
            >
              <strong>
                {practiceFeedback.is_correct ? "回答正确" : "回答错误"}
              </strong>
              <span>练习模式已即时判定；详细解析可在提交后查看。</span>
            </div>
          )}
          <footer>
            <button
              disabled={index === 0 || saving}
              onClick={() => void save(index - 1)}
            >
              <ChevronLeft />
              上一题
            </button>
            <button
              className={marked.has(question.id) ? "marked" : ""}
              onClick={() =>
                setMarked((value) => {
                  const next = new Set(value);
                  next.has(question.id)
                    ? next.delete(question.id)
                    : next.add(question.id);
                  return next;
                })
              }
            >
              标记待检查
            </button>
            <button
              className="primary"
              disabled={saving}
              onClick={() =>
                index === questions.length - 1
                  ? void submit()
                  : void save(index + 1)
              }
            >
              {index === questions.length - 1 ? "完成并提交" : "保存并下一题"}
              <ChevronRight />
            </button>
          </footer>
        </main>
      </div>
    </div>
  );
}

function AnswerArea({
  question,
  value,
  onChange,
  attemptId,
  notify,
}: {
  question: Question;
  value: unknown;
  onChange: (value: unknown) => void;
  attemptId: string;
  notify: (text: string, type?: "ok" | "error") => void;
}) {
  if (question.options?.length)
    return (
      <div className="options">
        {question.options.map((option, index) => (
          <button
            className={value === option ? "selected" : ""}
            key={option}
            onClick={() => onChange(option)}
          >
            <span>{String.fromCharCode(65 + index)}</span>
            {option}
          </button>
        ))}
      </div>
    );
  if (question.section_type === "speaking")
    return (
      <SpeakingRecorder
        question={question}
        attemptId={attemptId}
        notify={notify}
        onChange={onChange}
      />
    );
  return (
    <textarea
      className="long-answer"
      value={String(value || "")}
      onChange={(e) => onChange(e.target.value)}
      placeholder={
        question.section_type === "writing"
          ? "在这里完成英文写作。系统会持续自动保存。"
          : "输入你的答案；提交前不会显示参考答案。"
      }
    />
  );
}

function Listening({ material }: { material: string }) {
  const [playing, setPlaying] = useState(false);
  const [count, setCount] = useState(0);
  const play = () => {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(material);
    utterance.lang = "en-GB";
    utterance.rate = 0.92;
    utterance.onend = () => setPlaying(false);
    speechSynthesis.speak(utterance);
    setPlaying(true);
    setCount(count + 1);
  };
  return (
    <div className="listening">
      <Headphones />
      <div>
        <strong>听力材料</strong>
        <span>浏览器语音合成 · 已播放 {count} 次 · 完成该部分后才显示原文</span>
      </div>
      <button
        onClick={() =>
          playing ? (speechSynthesis.cancel(), setPlaying(false)) : play()
        }
      >
        {playing ? <Pause /> : <Play />}
        {playing ? "暂停" : "播放"}
      </button>
    </div>
  );
}
function SpeakingRecorder({
  question,
  attemptId,
  notify,
  onChange,
}: {
  question: Question;
  attemptId: string;
  notify: (text: string, type?: "ok" | "error") => void;
  onChange: (value: unknown) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const began = useRef(0);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks.current = [];
      const media = new MediaRecorder(stream);
      media.ondataavailable = (e) => chunks.current.push(e.data);
      media.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks.current, { type: media.mimeType });
        setUploading(true);
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 0x8000)
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          await api.recording(attemptId, {
            questionId: question.id,
            mimeType: media.mimeType,
            audioBase64: btoa(binary),
            durationSeconds: Math.max(
              1,
              Math.round((Date.now() - began.current) / 1000),
            ),
          });
          onChange({ recorded: true, size: blob.size });
          notify("口语录音已保存到服务器");
        } catch (reason) {
          notify(
            reason instanceof Error ? reason.message : "录音上传失败",
            "error",
          );
        } finally {
          setUploading(false);
        }
      };
      media.start();
      recorder.current = media;
      began.current = Date.now();
      setRecording(true);
    } catch {
      notify("无法使用麦克风，请检查系统权限", "error");
    }
  };
  return (
    <div className="speaking">
      <Mic />
      <h3>录制口语回答</h3>
      <p>{question.prompt}</p>
      <button
        disabled={uploading}
        className={recording ? "danger" : "primary"}
        onClick={() =>
          recording
            ? (recorder.current?.stop(), setRecording(false))
            : void start()
        }
      >
        {uploading ? (
          <>
            <Loader2 className="spin" />
            正在保存
          </>
        ) : recording ? (
          <>
            <Pause />
            停止录音
          </>
        ) : (
          <>
            <Mic />
            开始录音
          </>
        )}
      </button>
      <small>
        未配置可靠语音识别或发音评估时，系统只保存录音，不伪造自动评分。
      </small>
    </div>
  );
}
