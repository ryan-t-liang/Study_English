import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import { z } from "zod";
import { pool, tx } from "./db.js";
import {
  aiConfigured,
  analyzeVocabularyWithAI,
  evaluateAttemptWithAI,
  getAvailableAIModels,
  generateExamWithAI,
} from "./ai-service.js";
import {
  parseCsv,
  parsePaste,
  parseWorkbook,
  validateRow,
  importRowSchema,
} from "./import-service.js";
import { objectiveScore, persistGeneratedExam } from "./exam-service.js";

const app = express();
const port = Number(process.env.PORT || 4320);
const dataDir = resolve(process.env.DATA_DIR || "data");
await mkdir(dataDir, { recursive: true });
app.use(cors({ origin: true }));
app.use(express.json({ limit: "35mb" }));

type ApiError = Error & { status?: number; code?: string };
const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    void handler(req, res).catch(next);

app.use((req, res, next) => {
  if (req.path === "/health") return next();
  const configured = process.env.LINGUA_PERSONAL_TOKEN;
  if (configured && req.header("x-lingua-token") !== configured)
    return res
      .status(401)
      .json({ error: { code: "UNAUTHORIZED", message: "个人访问令牌无效" } });
  next();
});

app.get(
  "/health",
  asyncRoute(async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({
      status: "ok",
      aiConfigured: aiConfigured(),
      aiModels: {
        examGeneration: process.env.AI_MODEL || null,
        subjectiveEvaluation: process.env.AI_MODEL || null,
        learningAnalytics: null,
      },
      time: new Date().toISOString(),
    });
  }),
);

app.get(
  "/api/ai/models",
  asyncRoute(async (_req, res) => {
    const models = await getAvailableAIModels();
    res.json({
      models,
      defaultModel: process.env.AI_MODEL || null,
      scope: "当前业务空间可用于文本生成的模型",
    });
  }),
);

app.get(
  "/api/dashboard",
  asyncRoute(async (_req, res) => {
    const [totals, latest, skills, batches] = await Promise.all([
      pool.query(`SELECT (SELECT count(*) FROM lingua_lab.vocabulary)::int vocabulary_count,
      (SELECT count(*) FROM lingua_lab.exams)::int exam_count,
      (SELECT count(*) FROM lingua_lab.vocabulary WHERE mastery_status='Weak')::int weak_count,
      (SELECT count(*) FROM lingua_lab.vocabulary_occurrences o JOIN lingua_lab.vocabulary_batches b ON b.id=o.batch_id WHERE b.week_start=date_trunc('week',now() AT TIME ZONE 'Asia/Shanghai')::date)::int week_words`),
      pool.query(`SELECT e.id,e.title,e.status,e.coverage_total,e.coverage_verified,a.score,a.max_score,a.status attempt_status,a.id attempt_id
      FROM lingua_lab.exams e LEFT JOIN LATERAL (SELECT * FROM lingua_lab.exam_attempts WHERE exam_id=e.id ORDER BY started_at DESC LIMIT 1) a ON true ORDER BY e.created_at DESC LIMIT 1`),
      pool.query(`SELECT s.section_type,coalesce(round(100*sum(a.score)/nullif(sum(q.points),0)),0)::int score
      FROM lingua_lab.answer_records a JOIN lingua_lab.questions q ON q.id=a.question_id JOIN lingua_lab.exam_sections s ON s.id=q.section_id
      WHERE a.score IS NOT NULL GROUP BY s.section_type`),
      pool.query(
        `SELECT b.id,b.label,b.week_start,b.item_count,count(e.id)::int exam_count FROM lingua_lab.vocabulary_batches b LEFT JOIN lingua_lab.exams e ON e.batch_id=b.id GROUP BY b.id ORDER BY b.week_start DESC LIMIT 8`,
      ),
    ]);
    res.json({
      ...totals.rows[0],
      latestExam: latest.rows[0] || null,
      skills: skills.rows,
      batches: batches.rows,
    });
  }),
);

app.post(
  "/api/import/preview",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        type: z.enum(["xlsx", "csv", "paste"]),
        content: z.string().min(1),
        name: z.string().optional(),
      })
      .parse(req.body);
    const rows =
      body.type === "xlsx"
        ? parseWorkbook(Buffer.from(body.content, "base64"))
        : body.type === "csv"
          ? parseCsv(body.content)
          : parsePaste(body.content);
    const validated = rows.map(validateRow);
    res.json({
      rows: validated,
      total: validated.length,
      warnings: validated.filter((row) => row.validationStatus === "warning")
        .length,
      boldCount: validated.filter((row) => row.wasBold).length,
    });
  }),
);

app.post(
  "/api/import/confirm",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        label: z.string().min(1).max(100),
        weekStart: z.string().date(),
        sourceType: z.enum(["xlsx", "csv", "paste"]),
        sourceName: z.string().optional(),
        rows: z
          .array(
            importRowSchema.extend({
              suggestedWord: z.string().nullable().optional(),
              validationStatus: z.string().optional(),
              validationReason: z.string().nullable().optional(),
            }),
          )
          .min(1)
          .max(5000),
      })
      .parse(req.body);
    const batch = await tx(async (client) => {
      const created = await client.query(
        `INSERT INTO lingua_lab.vocabulary_batches(label,source_type,source_name,week_start,item_count) VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [
          body.label,
          body.sourceType,
          body.sourceName || null,
          body.weekStart,
          body.rows.length,
        ],
      );
      for (const raw of body.rows) {
        const checked = validateRow(raw);
        const standardWord = raw.word.trim();
        const normalized = standardWord.toLowerCase();
        const vocabulary = await client.query(
          `INSERT INTO lingua_lab.vocabulary(canonical_word,normalized_word,core_meaning)
        VALUES($1,$2,$3) ON CONFLICT(normalized_word) DO UPDATE SET occurrence_count=lingua_lab.vocabulary.occurrence_count+1,updated_at=clock_timestamp(),core_meaning=CASE WHEN lingua_lab.vocabulary.core_meaning='' THEN excluded.core_meaning ELSE lingua_lab.vocabulary.core_meaning END RETURNING id`,
          [standardWord, normalized, raw.meaning],
        );
        await client.query(
          `INSERT INTO lingua_lab.vocabulary_occurrences(batch_id,vocabulary_id,sequence_no,original_word,original_meaning,was_bold,suggested_word,validation_status,validation_reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            created.rows[0].id,
            vocabulary.rows[0].id,
            raw.sequence || null,
            raw.word,
            raw.meaning,
            raw.wasBold,
            checked.suggestedWord,
            checked.validationStatus,
            checked.validationReason,
          ],
        );
      }
      await client.query(
        "INSERT INTO lingua_lab.learning_events(event_type,batch_id,metadata) VALUES('vocabulary_imported',$1,$2)",
        [
          created.rows[0].id,
          { count: body.rows.length, sourceType: body.sourceType },
        ],
      );
      return created.rows[0];
    });
    res.status(201).json(batch);
  }),
);

app.get(
  "/api/batches",
  asyncRoute(async (_req, res) => {
    const result = await pool.query(
      `SELECT b.*,count(o.id)::int occurrences,count(*) FILTER(WHERE o.validation_status='warning')::int warnings FROM lingua_lab.vocabulary_batches b LEFT JOIN lingua_lab.vocabulary_occurrences o ON o.batch_id=b.id GROUP BY b.id ORDER BY b.week_start DESC`,
    );
    res.json(result.rows);
  }),
);

app.post(
  "/api/batches/:id/analyze",
  asyncRoute(async (req, res) => {
    const words = await pool.query(
      `SELECT v.id,v.canonical_word word,v.core_meaning meaning FROM lingua_lab.vocabulary v JOIN lingua_lab.vocabulary_occurrences o ON o.vocabulary_id=v.id WHERE o.batch_id=$1 GROUP BY v.id ORDER BY v.canonical_word`,
      [req.params.id],
    );
    if (!words.rowCount)
      throw Object.assign(new Error("词汇批次不存在或没有词条"), {
        status: 404,
      });
    const analysis = await analyzeVocabularyWithAI(
      pool,
      String(req.params.id),
      words.rows,
    );
    const sourceByWord = new Map(
      words.rows.map((row) => [String(row.word).toLowerCase(), row]),
    );
    const unique = new Set(
      analysis.items.map((item) => item.word.toLowerCase()),
    );
    if (
      unique.size !== words.rowCount ||
      [...unique].some((word) => !sourceByWord.has(word))
    )
      throw Object.assign(
        new Error("AI 词汇分析结果与原批次不一致，未写入数据库"),
        { status: 502, code: "AI_RESULT_MISMATCH" },
      );
    await tx(async (client) => {
      for (const item of analysis.items) {
        const source = sourceByWord.get(item.word.toLowerCase())!;
        await client.query(
          `UPDATE lingua_lab.vocabulary SET part_of_speech=coalesce($2,part_of_speech),ipa_uk=coalesce($3,ipa_uk),ipa_us=coalesce($4,ipa_us),topics=$5,difficulty=$6,updated_at=clock_timestamp() WHERE id=$1`,
          [
            source.id,
            item.partOfSpeech || null,
            item.ipaUk || null,
            item.ipaUs || null,
            JSON.stringify(item.topics),
            item.difficulty,
          ],
        );
        await client.query(
          `UPDATE lingua_lab.vocabulary_occurrences SET suggested_meaning=$3,validation_status=CASE WHEN $4='warning' THEN 'warning' ELSE validation_status END,validation_reason=CASE WHEN $4='warning' THEN concat_ws('；',nullif(validation_reason,''),$5) ELSE validation_reason END WHERE batch_id=$1 AND vocabulary_id=$2`,
          [
            req.params.id,
            source.id,
            item.suggestedMeaning || null,
            item.validationStatus,
            item.validationReason || null,
          ],
        );
      }
      await client.query(
        "INSERT INTO lingua_lab.learning_events(event_type,batch_id,metadata) VALUES('vocabulary_analyzed',$1,$2)",
        [req.params.id, { count: analysis.items.length }],
      );
    });
    res.json({
      analyzed: analysis.items.length,
      warnings: analysis.items.filter(
        (item) => item.validationStatus === "warning",
      ).length,
    });
  }),
);

app.get(
  "/api/vocabulary",
  asyncRoute(async (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(
      200,
      Math.max(20, Number(req.query.pageSize || 50)),
    );
    const search = String(req.query.search || "").trim();
    const params: unknown[] = [];
    const where = search
      ? (params.push(`%${search}%`),
        `WHERE v.canonical_word ILIKE $1 OR v.core_meaning ILIKE $1`)
      : "";
    const list = await pool.query(
      `SELECT v.*,array_remove(array_agg(DISTINCT b.label),NULL) batches,count(o.id)::int occurrence_rows FROM lingua_lab.vocabulary v LEFT JOIN lingua_lab.vocabulary_occurrences o ON o.vocabulary_id=v.id LEFT JOIN lingua_lab.vocabulary_batches b ON b.id=o.batch_id ${where} GROUP BY v.id ORDER BY v.canonical_word LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    const count = await pool.query(
      `SELECT count(*)::int total FROM lingua_lab.vocabulary v ${where}`,
      params,
    );
    res.json({ items: list.rows, total: count.rows[0].total, page, pageSize });
  }),
);

app.patch(
  "/api/vocabulary/:id/validation",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        occurrenceId: z.string().uuid(),
        acceptSuggestion: z.boolean(),
        canonicalWord: z.string().optional(),
        meaning: z.string().optional(),
      })
      .parse(req.body);
    const result = await tx(async (client) => {
      const occurrence = await client.query(
        "SELECT * FROM lingua_lab.vocabulary_occurrences WHERE id=$1 AND vocabulary_id=$2 FOR UPDATE",
        [body.occurrenceId, req.params.id],
      );
      if (!occurrence.rowCount)
        throw Object.assign(new Error("词汇记录不存在"), { status: 404 });
      const word =
        body.canonicalWord ||
        (body.acceptSuggestion
          ? occurrence.rows[0].suggested_word
          : occurrence.rows[0].original_word);
      if (word)
        await client.query(
          "UPDATE lingua_lab.vocabulary SET canonical_word=$2,normalized_word=lower($2),core_meaning=coalesce($3,core_meaning),updated_at=clock_timestamp() WHERE id=$1",
          [req.params.id, word, body.meaning || null],
        );
      await client.query(
        "UPDATE lingua_lab.vocabulary_occurrences SET validation_status=$2,user_confirmed=true WHERE id=$1",
        [body.occurrenceId, body.acceptSuggestion ? "confirmed" : "rejected"],
      );
      return { ok: true };
    });
    res.json(result);
  }),
);

app.post(
  "/api/exams/generate",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        batchId: z.string().uuid(),
        title: z.string().min(1).max(200),
        model: z.string().min(1).max(120).optional(),
      })
      .parse(req.body);
    const words = await pool.query(
      `SELECT v.canonical_word word,v.core_meaning meaning FROM lingua_lab.vocabulary v JOIN lingua_lab.vocabulary_occurrences o ON o.vocabulary_id=v.id WHERE o.batch_id=$1 AND o.validation_status<>'rejected' GROUP BY v.id ORDER BY v.canonical_word`,
      [body.batchId],
    );
    if (!words.rowCount)
      throw Object.assign(new Error("该批次没有可组卷的有效词汇"), {
        status: 400,
      });
    const generated = await generateExamWithAI(
      pool,
      body.batchId,
      words.rows,
      body.model,
    );
    const examId = await tx((client) =>
      persistGeneratedExam(
        client,
        body.batchId,
        body.title,
        generated,
        body.model || process.env.AI_MODEL!,
      ),
    );
    res.status(201).json({ id: examId });
  }),
);

app.get(
  "/api/exams",
  asyncRoute(async (_req, res) => {
    const result = await pool.query(
      `SELECT e.*,b.label batch_label,
        coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.started_at DESC)
          FILTER (WHERE a.id IS NOT NULL),'[]'::jsonb) attempts,
        count(a.id)::int attempt_count
      FROM lingua_lab.exams e
      JOIN lingua_lab.vocabulary_batches b ON b.id=e.batch_id
      LEFT JOIN lingua_lab.exam_attempts a ON a.exam_id=e.id
      GROUP BY e.id,b.label
      ORDER BY e.created_at DESC`,
    );
    res.json(result.rows);
  }),
);

app.get(
  "/api/exams/:id",
  asyncRoute(async (req, res) => {
    const exam = await pool.query(
      `SELECT e.*,b.label batch_label FROM lingua_lab.exams e
      JOIN lingua_lab.vocabulary_batches b ON b.id=e.batch_id WHERE e.id=$1`,
      [req.params.id],
    );
    if (!exam.rowCount)
      throw Object.assign(new Error("考试不存在"), { status: 404 });
    const questions = await pool.query(
      `SELECT q.id,q.position,q.question_type,q.prompt,q.material,q.options,q.points,q.difficulty,q.audio_source,s.id section_id,s.section_type,s.title section_title,s.position section_position,s.instructions FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id WHERE s.exam_id=$1 ORDER BY s.position,q.position`,
      [req.params.id],
    );
    res.json({ ...exam.rows[0], questions: questions.rows });
  }),
);

app.post(
  "/api/exams/:id/attempts",
  asyncRoute(async (req, res) => {
    const mode = z
      .object({ mode: z.enum(["exam", "practice"]).default("exam") })
      .parse(req.body).mode;
    const existing = await pool.query(
      "SELECT * FROM lingua_lab.exam_attempts WHERE exam_id=$1 AND status='in_progress' ORDER BY started_at DESC LIMIT 1",
      [req.params.id],
    );
    if (existing.rowCount) return res.json(existing.rows[0]);
    const result = await pool.query(
      "INSERT INTO lingua_lab.exam_attempts(exam_id,mode) VALUES($1,$2) RETURNING *",
      [req.params.id, mode],
    );
    await pool.query(
      "UPDATE lingua_lab.exams SET status='in_progress' WHERE id=$1",
      [req.params.id],
    );
    await pool.query(
      "INSERT INTO lingua_lab.learning_events(event_type,exam_id,attempt_id) VALUES('exam_started',$1,$2)",
      [req.params.id, result.rows[0].id],
    );
    res.status(201).json(result.rows[0]);
  }),
);

app.get(
  "/api/attempts/:id",
  asyncRoute(async (req, res) => {
    const attempt = await pool.query(
      "SELECT * FROM lingua_lab.exam_attempts WHERE id=$1",
      [req.params.id],
    );
    if (!attempt.rowCount)
      throw Object.assign(new Error("作答记录不存在"), { status: 404 });
    const answers = await pool.query(
      "SELECT * FROM lingua_lab.answer_records WHERE attempt_id=$1",
      [req.params.id],
    );
    res.json({ ...attempt.rows[0], answers: answers.rows });
  }),
);

app.get(
  "/api/attempts/:id/results",
  asyncRoute(async (req, res) => {
    const attempt = await pool.query(
      "SELECT * FROM lingua_lab.exam_attempts WHERE id=$1 AND status IN ('submitted','scored')",
      [req.params.id],
    );
    if (!attempt.rowCount)
      throw Object.assign(new Error("考试尚未提交"), { status: 409 });
    const items = await pool.query(
      `SELECT q.id,q.prompt,q.question_type,q.correct_answer,q.explanation,q.points,s.title section_title,s.section_type,a.user_answer,a.is_correct,a.score,a.marked_for_review
    FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id LEFT JOIN lingua_lab.answer_records a ON a.question_id=q.id AND a.attempt_id=$1 WHERE s.exam_id=$2 ORDER BY s.position,q.position`,
      [req.params.id, attempt.rows[0].exam_id],
    );
    res.json({ attempt: attempt.rows[0], items: items.rows });
  }),
);

app.put(
  "/api/attempts/:attemptId/answers/:questionId",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        answer: z.unknown().optional(),
        timeSpentSeconds: z.number().int().min(0).default(0),
        confidence: z.number().int().min(1).max(5).optional(),
        marked: z.boolean().default(false),
      })
      .parse(req.body);
    const question = await pool.query(
      "SELECT q.*,s.exam_id FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id WHERE q.id=$1",
      [req.params.questionId],
    );
    if (!question.rowCount)
      throw Object.assign(new Error("题目不存在"), { status: 404 });
    const attempt = await pool.query(
      "SELECT exam_id,status FROM lingua_lab.exam_attempts WHERE id=$1",
      [req.params.attemptId],
    );
    if (
      !attempt.rowCount ||
      attempt.rows[0].exam_id !== question.rows[0].exam_id
    )
      throw Object.assign(new Error("作答记录不存在"), { status: 404 });
    if (attempt.rows[0].status !== "in_progress")
      throw Object.assign(new Error("考试已提交，不能继续修改答案"), {
        status: 409,
        code: "ATTEMPT_CLOSED",
      });
    const scored = objectiveScore(
      body.answer,
      question.rows[0].correct_answer,
      Number(question.rows[0].points),
    );
    const result = await pool.query(
      `INSERT INTO lingua_lab.answer_records(attempt_id,question_id,user_answer,correct_answer,is_correct,score,time_spent_seconds,confidence_level,marked_for_review)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(attempt_id,question_id) DO UPDATE SET user_answer=excluded.user_answer,is_correct=excluded.is_correct,score=excluded.score,time_spent_seconds=excluded.time_spent_seconds,confidence_level=excluded.confidence_level,marked_for_review=excluded.marked_for_review,attempt_count=lingua_lab.answer_records.attempt_count+1,updated_at=clock_timestamp() RETURNING *`,
      [
        req.params.attemptId,
        req.params.questionId,
        JSON.stringify(body.answer ?? null),
        question.rows[0].correct_answer,
        scored.isCorrect,
        scored.score,
        body.timeSpentSeconds,
        body.confidence || null,
        body.marked,
      ],
    );
    await pool.query(
      "UPDATE lingua_lab.exam_attempts SET current_question_id=$2 WHERE id=$1",
      [req.params.attemptId, req.params.questionId],
    );
    await pool.query(
      "INSERT INTO lingua_lab.learning_events(event_type,exam_id,attempt_id,question_id,metadata) VALUES('answer_saved',$1,$2,$3,$4)",
      [
        question.rows[0].exam_id,
        req.params.attemptId,
        req.params.questionId,
        { timeSpentSeconds: body.timeSpentSeconds, marked: body.marked },
      ],
    );
    res.json(result.rows[0]);
  }),
);

app.post(
  "/api/attempts/:id/recordings",
  asyncRoute(async (req, res) => {
    const body = z
      .object({
        questionId: z.string().uuid(),
        mimeType: z.string(),
        audioBase64: z.string().min(1),
        durationSeconds: z.number().int().min(0),
      })
      .parse(req.body);
    const relation = await pool.query(
      `SELECT a.status FROM lingua_lab.exam_attempts a JOIN lingua_lab.exam_sections s ON s.exam_id=a.exam_id JOIN lingua_lab.questions q ON q.section_id=s.id WHERE a.id=$1 AND q.id=$2`,
      [req.params.id, body.questionId],
    );
    if (!relation.rowCount)
      throw Object.assign(new Error("作答记录不存在"), { status: 404 });
    if (relation.rows[0].status !== "in_progress")
      throw Object.assign(new Error("考试已提交，不能继续上传录音"), {
        status: 409,
        code: "ATTEMPT_CLOSED",
      });
    const answer = await pool.query(
      `INSERT INTO lingua_lab.answer_records(attempt_id,question_id,user_answer)
    VALUES($1,$2,$3) ON CONFLICT(attempt_id,question_id) DO UPDATE SET user_answer=excluded.user_answer,updated_at=clock_timestamp() RETURNING id`,
      [req.params.id, body.questionId, { recorded: true }],
    );
    const answerId = answer.rows[0].id as string;
    const extension = body.mimeType.includes("mp4") ? "m4a" : "webm";
    const file = `${req.params.id}-${answerId}.${extension}`;
    await writeFile(
      resolve(dataDir, file),
      Buffer.from(body.audioBase64, "base64"),
    );
    const result = await pool.query(
      "INSERT INTO lingua_lab.speaking_recordings(answer_id,storage_path,duration_seconds) VALUES($1,$2,$3) RETURNING *",
      [answerId, file, body.durationSeconds],
    );
    await pool.query(
      "INSERT INTO lingua_lab.learning_events(event_type,attempt_id,metadata) VALUES('speaking_recorded',$1,$2)",
      [
        req.params.id,
        { recordingId: result.rows[0].id, duration: body.durationSeconds },
      ],
    );
    res.status(201).json({ ...result.rows[0], evaluationAvailable: false });
  }),
);

app.post(
  "/api/attempts/:id/submit",
  asyncRoute(async (req, res) => {
    const result = await tx(async (client) => {
      const attempt = await client.query(
        "SELECT * FROM lingua_lab.exam_attempts WHERE id=$1 FOR UPDATE",
        [req.params.id],
      );
      if (!attempt.rowCount)
        throw Object.assign(new Error("作答记录不存在"), { status: 404 });
      const totals = await client.query(
        `SELECT coalesce(sum(a.score),0)::numeric score,coalesce(sum(q.points) FILTER(WHERE q.correct_answer IS NOT NULL),0)::numeric max_score FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id LEFT JOIN lingua_lab.answer_records a ON a.question_id=q.id AND a.attempt_id=$1 WHERE s.exam_id=$2`,
        [req.params.id, attempt.rows[0].exam_id],
      );
      if (attempt.rows[0].status !== "in_progress") return attempt.rows[0];
      const time = await client.query(
        "SELECT coalesce(sum(time_spent_seconds),0)::int total FROM lingua_lab.answer_records WHERE attempt_id=$1",
        [req.params.id],
      );
      const updated = await client.query(
        "UPDATE lingua_lab.exam_attempts SET status='scored',score=$2,max_score=$3,time_spent_seconds=$4,submitted_at=clock_timestamp() WHERE id=$1 RETURNING *",
        [
          req.params.id,
          totals.rows[0].score,
          totals.rows[0].max_score,
          time.rows[0].total,
        ],
      );
      await client.query(
        "UPDATE lingua_lab.exams SET status='completed' WHERE id=$1",
        [attempt.rows[0].exam_id],
      );
      await client.query(
        "UPDATE lingua_lab.answer_records SET submitted_at=clock_timestamp() WHERE attempt_id=$1",
        [req.params.id],
      );
      await client.query(`WITH performance AS (
      SELECT qv.vocabulary_id,count(*) FILTER(WHERE a.is_correct IS NOT NULL)::int tested,
        avg(CASE WHEN a.is_correct THEN 1.0 ELSE 0.0 END) FILTER(WHERE a.is_correct IS NOT NULL) accuracy
      FROM lingua_lab.answer_records a JOIN lingua_lab.question_vocabulary qv ON qv.question_id=a.question_id
      WHERE a.submitted_at IS NOT NULL GROUP BY qv.vocabulary_id)
      UPDATE lingua_lab.vocabulary v SET mastery_status=CASE
        WHEN p.tested>=3 AND p.accuracy>=0.85 THEN 'Mastered'
        WHEN p.tested>=2 AND p.accuracy>=0.70 THEN 'Familiar'
        WHEN p.tested>=2 AND p.accuracy<0.50 THEN 'Weak'
        ELSE 'Learning' END,updated_at=clock_timestamp()
      FROM performance p WHERE v.id=p.vocabulary_id`);
      await client.query(
        "INSERT INTO lingua_lab.learning_events(event_type,exam_id,attempt_id,metadata) VALUES('exam_completed',$1,$2,$3)",
        [attempt.rows[0].exam_id, req.params.id, totals.rows[0]],
      );
      return updated.rows[0];
    });
    res.json(result);
  }),
);

app.post(
  "/api/attempts/:id/evaluate",
  asyncRoute(async (req, res) => {
    const body = z
      .object({ model: z.string().min(1).max(120).optional() })
      .parse(req.body || {});
    const attempt = await pool.query(
      "SELECT * FROM lingua_lab.exam_attempts WHERE id=$1 AND status='scored'",
      [req.params.id],
    );
    if (!attempt.rowCount)
      throw Object.assign(new Error("考试尚未提交"), { status: 409 });
    const subjective = await pool.query(
      `SELECT q.id question_id,s.section_type,q.prompt,q.rubric,q.points,a.user_answer,r.transcript
    FROM lingua_lab.answer_records a JOIN lingua_lab.questions q ON q.id=a.question_id JOIN lingua_lab.exam_sections s ON s.id=q.section_id
    LEFT JOIN lingua_lab.speaking_recordings r ON r.answer_id=a.id
    WHERE a.attempt_id=$1 AND q.correct_answer IS NULL AND a.user_answer IS NOT NULL AND (s.section_type<>'speaking' OR r.transcript IS NOT NULL)`,
      [req.params.id],
    );
    if (!subjective.rowCount)
      throw Object.assign(
        new Error("没有可由 AI 批改的文字主观题；无转写的口语录音不会伪造评分"),
        { status: 409, code: "NO_EVALUABLE_ANSWERS" },
      );
    const items = subjective.rows.map((row) => ({
      questionId: row.question_id,
      sectionType: row.section_type,
      prompt: row.prompt,
      rubric: row.rubric,
      points: Number(row.points),
      answer: row.transcript || row.user_answer,
    }));
    const evaluation = await evaluateAttemptWithAI(
      pool,
      String(req.params.id),
      items,
      body.model,
    );
    const byId = new Map(items.map((item) => [item.questionId, item]));
    if (
      evaluation.evaluations.some(
        (item) =>
          !byId.has(item.questionId) ||
          item.score > byId.get(item.questionId)!.points,
      )
    )
      throw Object.assign(new Error("AI 批改结果与题目不一致，未写入数据库"), {
        status: 502,
        code: "AI_RESULT_MISMATCH",
      });
    await tx(async (client) => {
      for (const item of evaluation.evaluations) {
        const answer = await client.query(
          "UPDATE lingua_lab.answer_records SET score=$3,updated_at=clock_timestamp() WHERE attempt_id=$1 AND question_id=$2 RETURNING id",
          [req.params.id, item.questionId, item.score],
        );
        if (answer.rowCount)
          await client.query(
            `INSERT INTO lingua_lab.ai_feedback(attempt_id,answer_id,feedback_type,dimensions,content,model_name,prompt_version) VALUES($1,$2,'subjective_evaluation',$3,$4,$5,'lingua-subjective-evaluation-v1')`,
            [
              req.params.id,
              answer.rows[0].id,
              item.dimensions,
              item.feedback,
              evaluation.model,
            ],
          );
      }
      await client.query(
        `INSERT INTO lingua_lab.ai_feedback(attempt_id,feedback_type,content,model_name,prompt_version) VALUES($1,'learning_report',$2,$3,'lingua-subjective-evaluation-v1')`,
        [req.params.id, evaluation.report, evaluation.model],
      );
      const totals = await client.query(
        `SELECT coalesce(sum(a.score),0)::numeric score,coalesce(sum(q.points),0)::numeric max_score FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id LEFT JOIN lingua_lab.answer_records a ON a.question_id=q.id AND a.attempt_id=$1 WHERE s.exam_id=$2`,
        [req.params.id, attempt.rows[0].exam_id],
      );
      await client.query(
        "UPDATE lingua_lab.exam_attempts SET score=$2,max_score=$3 WHERE id=$1",
        [req.params.id, totals.rows[0].score, totals.rows[0].max_score],
      );
      await client.query(
        "INSERT INTO lingua_lab.learning_events(event_type,exam_id,attempt_id,metadata) VALUES('ai_evaluation_completed',$1,$2,$3)",
        [
          attempt.rows[0].exam_id,
          req.params.id,
          { evaluated: evaluation.evaluations.length },
        ],
      );
    });
    res.json(evaluation);
  }),
);

app.get(
  "/api/attempts/:id/feedback",
  asyncRoute(async (req, res) => {
    const result = await pool.query(
      "SELECT feedback_type,dimensions,content,model_name,prompt_version,created_at FROM lingua_lab.ai_feedback WHERE attempt_id=$1 ORDER BY created_at",
      [req.params.id],
    );
    res.json(result.rows);
  }),
);

app.get(
  "/api/analytics",
  asyncRoute(async (_req, res) => {
    const [summary, mistakes, trend, mastery] = await Promise.all([
      pool.query(
        `SELECT count(DISTINCT a.id)::int attempts,coalesce(round(100*sum(r.score)/nullif(sum(q.points),0)),0)::int accuracy FROM lingua_lab.exam_attempts a LEFT JOIN lingua_lab.answer_records r ON r.attempt_id=a.id LEFT JOIN lingua_lab.questions q ON q.id=r.question_id WHERE a.status='scored' AND q.correct_answer IS NOT NULL`,
      ),
      pool.query(
        `SELECT v.id,v.canonical_word,v.core_meaning,count(*)::int wrong_count FROM lingua_lab.answer_records a JOIN lingua_lab.question_vocabulary qv ON qv.question_id=a.question_id JOIN lingua_lab.vocabulary v ON v.id=qv.vocabulary_id WHERE a.is_correct=false GROUP BY v.id ORDER BY wrong_count DESC,v.canonical_word LIMIT 30`,
      ),
      pool.query(
        `SELECT to_char(date_trunc('week',submitted_at AT TIME ZONE 'Asia/Shanghai'),'MM-DD') week,round(100*sum(score)/nullif(sum(max_score),0))::int score FROM lingua_lab.exam_attempts WHERE status='scored' GROUP BY date_trunc('week',submitted_at AT TIME ZONE 'Asia/Shanghai') ORDER BY min(submitted_at) DESC LIMIT 8`,
      ),
      pool.query(
        "SELECT mastery_status,count(*)::int count FROM lingua_lab.vocabulary GROUP BY mastery_status ORDER BY mastery_status",
      ),
    ]);
    res.json({
      summary: summary.rows[0],
      mistakes: mistakes.rows,
      trend: trend.rows.reverse(),
      mastery: mastery.rows,
    });
  }),
);

app.get(
  "/api/export/:format",
  asyncRoute(async (req, res) => {
    const vocabulary = await pool.query(
      `SELECT b.label batch,v.canonical_word word,v.core_meaning meaning,v.mastery_status,o.original_word,o.original_meaning,o.was_bold,o.validation_status,o.validation_reason FROM lingua_lab.vocabulary_occurrences o JOIN lingua_lab.vocabulary v ON v.id=o.vocabulary_id JOIN lingua_lab.vocabulary_batches b ON b.id=o.batch_id ORDER BY b.week_start,v.canonical_word`,
    );
    if (req.params.format === "json")
      return res.json({
        exportedAt: new Date().toISOString(),
        vocabulary: vocabulary.rows,
        exams: (
          await pool.query("SELECT * FROM lingua_lab.exams ORDER BY created_at")
        ).rows,
        attempts: (
          await pool.query(
            "SELECT * FROM lingua_lab.exam_attempts ORDER BY started_at",
          )
        ).rows,
        answers: (
          await pool.query(
            `SELECT a.*,q.question_type,s.section_type FROM lingua_lab.answer_records a JOIN lingua_lab.questions q ON q.id=a.question_id JOIN lingua_lab.exam_sections s ON s.id=q.section_id ORDER BY a.updated_at`,
          )
        ).rows,
        feedback: (
          await pool.query(
            "SELECT * FROM lingua_lab.ai_feedback ORDER BY created_at",
          )
        ).rows,
        learningEvents: (
          await pool.query(
            "SELECT * FROM lingua_lab.learning_events ORDER BY created_at",
          )
        ).rows,
      });
    if (req.params.format !== "csv")
      throw Object.assign(new Error("不支持的导出格式"), { status: 400 });
    const answers =
      await pool.query(`SELECT e.title exam,s.title section,q.question_type,a.user_answer,a.score,a.is_correct,a.time_spent_seconds,a.submitted_at
      FROM lingua_lab.answer_records a JOIN lingua_lab.questions q ON q.id=a.question_id JOIN lingua_lab.exam_sections s ON s.id=q.section_id JOIN lingua_lab.exams e ON e.id=s.exam_id ORDER BY a.updated_at`);
    const rows: Array<Record<string, unknown>> = [
      ...vocabulary.rows.map((row) => ({ record_type: "vocabulary", ...row })),
      ...answers.rows.map((row) => ({
        record_type: "answer",
        ...row,
        user_answer:
          typeof row.user_answer === "string"
            ? row.user_answer
            : JSON.stringify(row.user_answer),
      })),
    ];
    const escape = (value: unknown) =>
      `"${String(value ?? "")
        .replace(/^([=+\-@\t\r\n])/, "'$1")
        .replace(/"/g, '""')}"`;
    const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    res
      .type("text/csv")
      .setHeader("content-disposition", "attachment; filename=lingua-lab.csv")
      .send(
        `\uFEFF${[headers, ...rows.map((row) => headers.map((key) => row[key]))].map((line) => line.map(escape).join(",")).join("\r\n")}`,
      );
  }),
);

app.use(
  (error: ApiError, _req: Request, res: Response, _next: NextFunction) => {
    const status = error instanceof z.ZodError ? 400 : error.status || 500;
    const code =
      error instanceof z.ZodError
        ? "INVALID_REQUEST"
        : error.code || (status === 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED");
    if (status >= 500) console.error(error);
    res.status(status).json({
      error: {
        code,
        message: status === 500 ? "服务暂时无法完成请求" : error.message,
        details: error instanceof z.ZodError ? error.issues : undefined,
      },
    });
  },
);

const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () =>
  console.log(`LINGUA LAB API listening on http://${host}:${port}`),
);
