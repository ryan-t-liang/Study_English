import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbClient } from "./db.js";

export const generatedExamSchema = z
  .object({
    sections: z
      .array(
        z.object({
          type: z.enum([
            "vocabulary",
            "reading",
            "listening",
            "translation",
            "speaking",
            "writing",
          ]),
          title: z.string().min(1),
          instructions: z.string().default(""),
          questions: z
            .array(
              z.object({
                type: z.string().min(1),
                prompt: z.string().min(1),
                material: z.string().nullable().optional(),
                options: z.array(z.string()).default([]),
                correctAnswer: z
                  .union([z.string(), z.array(z.string())])
                  .nullable()
                  .optional(),
                explanation: z.string().nullable().optional(),
                rubric: z.record(z.string(), z.unknown()).nullable().optional(),
                points: z.number().positive().default(1),
                difficulty: z.enum(["PETS-4", "PETS-4+"]).default("PETS-4"),
                vocabulary: z.array(z.string()).min(1),
              }),
            )
            .min(1),
        }),
      )
      .min(6),
  })
  .superRefine((value, context) => {
    const types = new Set(value.sections.map((section) => section.type));
    for (const required of [
      "vocabulary",
      "reading",
      "listening",
      "translation",
      "speaking",
      "writing",
    ] as const) {
      if (!types.has(required))
        context.addIssue({
          code: "custom",
          message: `缺少 ${required} section`,
          path: ["sections"],
        });
    }
  });
export type GeneratedExam = z.infer<typeof generatedExamSchema>;

export const vocabularyAnalysisSchema = z.object({
  items: z.array(
    z.object({
      word: z.string().min(1),
      suggestedMeaning: z.string().nullable().optional(),
      partOfSpeech: z.string().nullable().optional(),
      ipaUk: z.string().nullable().optional(),
      ipaUs: z.string().nullable().optional(),
      topics: z.array(z.string()).max(6).default([]),
      difficulty: z.enum(["PETS-4", "PETS-4+"]).default("PETS-4"),
      validationStatus: z.enum(["valid", "warning"]),
      validationReason: z.string().nullable().optional(),
    }),
  ),
});

export const attemptEvaluationSchema = z.object({
  evaluations: z.array(
    z.object({
      questionId: z.string().uuid(),
      score: z.number().min(0),
      dimensions: z.record(z.string(), z.number().min(0).max(100)),
      feedback: z.object({
        summary: z.string(),
        errors: z.array(z.string()),
        improvements: z.array(z.string()),
        improvedVersion: z.string().optional(),
      }),
    }),
  ),
  report: z.object({
    summary: z.string(),
    strengths: z.array(z.string()),
    weaknesses: z.array(z.string()),
    nextSteps: z.array(z.string()),
    priorityWords: z.array(z.string()),
  }),
});

export function aiConfigured() {
  return Boolean(
    process.env.AI_BASE_URL && process.env.AI_API_KEY && process.env.AI_MODEL,
  );
}

function extractJson(text: string) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  return JSON.parse(
    fenced || text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1),
  );
}

async function requestStructured<T>(
  db: DbClient,
  capability: string,
  idempotencyKey: string,
  promptVersion: string,
  schema: z.ZodType<T>,
  system: string,
  user: string,
): Promise<T> {
  if (!aiConfigured())
    throw Object.assign(
      new Error(
        "AI 服务尚未配置，请先设置 AI_BASE_URL、AI_API_KEY 和 AI_MODEL。",
      ),
      { status: 503, code: "AI_NOT_CONFIGURED" },
    );
  const model = process.env.AI_MODEL!;
  const requestHash = createHash("sha256").update(user).digest("hex");
  const existing = await db.query(
    "SELECT response_snapshot FROM lingua_lab.ai_generation_logs WHERE idempotency_key=$1 AND status='succeeded'",
    [idempotencyKey],
  );
  if (existing.rows[0]?.response_snapshot)
    return schema.parse(existing.rows[0].response_snapshot);
  await db.query(
    `INSERT INTO lingua_lab.ai_generation_logs(capability,idempotency_key,model_name,prompt_version,status,request_hash)
    VALUES($1,$2,$3,$4,'started',$5) ON CONFLICT(idempotency_key) DO UPDATE SET status='started',error_code=NULL`,
    [capability, idempotencyKey, model, promptVersion, requestHash],
  );
  try {
    const response = await fetch(
      `${process.env.AI_BASE_URL!.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.AI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok) throw new Error(`AI 服务返回 ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const result = schema.parse(
      extractJson(payload.choices?.[0]?.message?.content || ""),
    );
    await db.query(
      "UPDATE lingua_lab.ai_generation_logs SET status='succeeded',response_snapshot=$2,completed_at=clock_timestamp() WHERE idempotency_key=$1",
      [idempotencyKey, result],
    );
    return result;
  } catch (error) {
    await db.query(
      "UPDATE lingua_lab.ai_generation_logs SET status='failed',error_code=$2,completed_at=clock_timestamp() WHERE idempotency_key=$1",
      [
        idempotencyKey,
        error instanceof Error ? error.message.slice(0, 200) : "UNKNOWN",
      ],
    );
    throw error;
  }
}

export async function analyzeVocabularyWithAI(
  db: DbClient,
  batchId: string,
  words: Array<{ word: string; meaning: string }>,
) {
  const promptVersion = "lingua-vocabulary-analysis-v1";
  const hash = createHash("sha256").update(JSON.stringify(words)).digest("hex");
  return requestStructured(
    db,
    "vocabulary_analysis",
    `vocabulary:${batchId}:${hash}:${promptVersion}`,
    promptVersion,
    vocabularyAnalysisSchema,
    "你是英语词汇质量审核员。只返回 JSON。不得改写原始数据；只提出建议并给出主题分类。发现拼写、释义不匹配、词性缺失、混淆风险时标 warning。topics 使用简短英文主题名。",
    `分析以下词汇并返回 {"items":[{"word":"...","suggestedMeaning":null,"partOfSpeech":null,"ipaUk":null,"ipaUs":null,"topics":[],"difficulty":"PETS-4","validationStatus":"valid","validationReason":null}]}。每个输入词必须恰好返回一次：\n${words.map((item) => `${item.word}\t${item.meaning}`).join("\n")}`,
  );
}

export async function evaluateAttemptWithAI(
  db: DbClient,
  attemptId: string,
  questions: Array<{
    questionId: string;
    sectionType: string;
    prompt: string;
    rubric: unknown;
    points: number;
    answer: unknown;
  }>,
) {
  const promptVersion = "lingua-subjective-evaluation-v1";
  const hash = createHash("sha256")
    .update(JSON.stringify(questions))
    .digest("hex");
  return requestStructured(
    db,
    "attempt_evaluation",
    `evaluation:${attemptId}:${hash}:${promptVersion}`,
    promptVersion,
    attemptEvaluationSchema,
    "你是严谨的 PETS-4 英语考官。只返回 JSON。按题目 rubric 批改翻译、口语和写作。score 不得超过题目 points。口语没有可靠转写时不得评分发音，只说明无法评估。反馈必须具体、可执行，不虚构学习记录。",
    `批改以下已提交主观题，并生成本次学习建议。返回 {"evaluations":[{"questionId":"uuid","score":0,"dimensions":{"Grammar":0},"feedback":{"summary":"","errors":[],"improvements":[],"improvedVersion":""}}],"report":{"summary":"","strengths":[],"weaknesses":[],"nextSteps":[],"priorityWords":[]}}：\n${JSON.stringify(questions)}`,
  );
}

export async function generateExamWithAI(
  db: DbClient,
  batchId: string,
  words: Array<{ word: string; meaning: string }>,
) {
  if (!aiConfigured()) {
    const error = new Error(
      "AI 服务尚未配置。请在设置中配置 AI_BASE_URL、AI_API_KEY 和 AI_MODEL 后再生成考试。",
    );
    (error as Error & { status?: number; code?: string }).status = 503;
    (error as Error & { status?: number; code?: string }).code =
      "AI_NOT_CONFIGURED";
    throw error;
  }
  const model = process.env.AI_MODEL!;
  const promptVersion = process.env.AI_PROMPT_VERSION || "lingua-exam-v1";
  const requestHash = createHash("sha256")
    .update(JSON.stringify(words))
    .digest("hex");
  const idempotencyKey = `exam:${batchId}:${requestHash}:${promptVersion}`;
  const existing = await db.query(
    "SELECT response_snapshot FROM lingua_lab.ai_generation_logs WHERE idempotency_key=$1 AND status='succeeded'",
    [idempotencyKey],
  );
  if (existing.rows[0]?.response_snapshot)
    return generatedExamSchema.parse(existing.rows[0].response_snapshot);
  await db.query(
    `INSERT INTO lingua_lab.ai_generation_logs(capability,idempotency_key,model_name,prompt_version,status,request_hash)
    VALUES('exam_generation',$1,$2,$3,'started',$4) ON CONFLICT(idempotency_key) DO UPDATE SET status='started',error_code=NULL`,
    [idempotencyKey, model, promptVersion, requestHash],
  );
  const system = `你是 LINGUA LAB 的 PETS-4 英语考试设计师。输出严格 JSON。必须生成 vocabulary、reading、listening、translation、speaking、writing 六个 section。尽可能在自然语境中考查输入词，并在每道题的 vocabulary 数组中准确列出被考查词；不得虚报覆盖率。80% PETS-4，20% PETS-4+。客观题必须有 correctAnswer 和 explanation，主观题必须有 rubric。听力 material 是隐藏原文。不要使用 Markdown。`;
  const user = `为以下词汇生成一套可实际作答的综合试卷。优先生成高质量综合能力题，服务端会为尚未覆盖的词自动补充明确的释义题以保证全覆盖：\n${words.map((item) => `${item.word}: ${item.meaning}`).join("\n")}\n返回 {"sections":[...]}。`;
  try {
    const response = await fetch(
      `${process.env.AI_BASE_URL!.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.AI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.35,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok) throw new Error(`AI 服务返回 ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const result = generatedExamSchema.parse(
      extractJson(payload.choices?.[0]?.message?.content || ""),
    );
    const covered = new Set(
      result.sections.flatMap((section) =>
        section.questions.flatMap((question) =>
          question.vocabulary.map((word) => word.toLowerCase()),
        ),
      ),
    );
    const missing = words.filter(
      (item) => !covered.has(item.word.toLowerCase()),
    );
    const vocabularySection = result.sections.find(
      (section) => section.type === "vocabulary",
    );
    if (!vocabularySection) throw new Error("AI 结果缺少词汇部分");
    for (const item of missing) {
      vocabularySection.questions.push({
        type: "meaning_input",
        prompt: `请写出 “${item.word}” 的中文核心释义。`,
        material: null,
        options: [],
        correctAnswer: item.meaning,
        explanation: `${item.word}：${item.meaning}`,
        rubric: null,
        points: 1,
        difficulty: "PETS-4",
        vocabulary: [item.word],
      });
    }
    await db.query(
      "UPDATE lingua_lab.ai_generation_logs SET status='succeeded',response_snapshot=$2,completed_at=clock_timestamp() WHERE idempotency_key=$1",
      [idempotencyKey, result],
    );
    return result;
  } catch (error) {
    await db.query(
      "UPDATE lingua_lab.ai_generation_logs SET status='failed',error_code=$2,completed_at=clock_timestamp() WHERE idempotency_key=$1",
      [
        idempotencyKey,
        error instanceof Error ? error.message.slice(0, 200) : "UNKNOWN",
      ],
    );
    throw error;
  }
}
