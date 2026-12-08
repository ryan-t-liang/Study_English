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
                vocabulary: z.array(z.string()).default([]),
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

const sectionTypes = [
  "vocabulary",
  "reading",
  "listening",
  "translation",
  "speaking",
  "writing",
] as const;

const sectionLabels: Record<(typeof sectionTypes)[number], string> = {
  vocabulary: "词汇",
  reading: "阅读",
  listening: "听力",
  translation: "翻译",
  speaking: "口语",
  writing: "写作",
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringArray(value: unknown) {
  if (Array.isArray(value))
    return value.map(String).map((item) => item.trim()).filter(Boolean);
  if (typeof value === "string")
    return value
      .split(/[,，;；\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  return [];
}

function normalizeSectionType(value: unknown, index: number) {
  const text = String(value || "").trim().toLowerCase();
  const aliases: Record<string, (typeof sectionTypes)[number]> = {
    vocabulary: "vocabulary",
    vocab: "vocabulary",
    词汇: "vocabulary",
    reading: "reading",
    阅读: "reading",
    listening: "listening",
    听力: "listening",
    translation: "translation",
    翻译: "translation",
    speaking: "speaking",
    口语: "speaking",
    writing: "writing",
    写作: "writing",
  };
  return aliases[text] || sectionTypes[index] || sectionTypes[0];
}

/**
 * Provider JSON occasionally uses sectionType/questionType/items instead of
 * the documented fields. Normalize only presentation keys and safe defaults;
 * semantic validation still happens in generatedExamSchema afterwards.
 */
export function normalizeGeneratedExamPayload(value: unknown): unknown {
  const root = asRecord(value);
  const rawSections = Array.isArray(root.sections)
    ? root.sections
    : Array.isArray(root.parts)
      ? root.parts
      : [];
  return {
    sections: rawSections.map((rawSection, sectionIndex) => {
      const section = asRecord(rawSection);
      const type = normalizeSectionType(
        section.type ?? section.sectionType ?? section.section_type ?? section.title,
        sectionIndex,
      );
      const rawQuestions = Array.isArray(section.questions)
        ? section.questions
        : Array.isArray(section.items)
          ? section.items
          : Array.isArray(section.tasks)
            ? section.tasks
            : [];
      return {
        type,
        title: String(section.title || sectionLabels[type]),
        instructions: String(
          section.instructions ?? section.instruction ?? section.description ?? "",
        ),
        questions: rawQuestions.map((rawQuestion) => {
          const question = asRecord(rawQuestion);
          const points = Number(question.points ?? question.score ?? 1);
          const difficulty = String(question.difficulty || "PETS-4");
          const rawRubric = question.rubric ?? question.criteria ?? null;
          return {
            type: String(
              question.type ??
                question.questionType ??
                question.question_type ??
                `${type}_input`,
            ),
            prompt: String(
              question.prompt ?? question.question ?? question.text ?? "",
            ),
            material:
              question.material ?? question.passage ?? question.context ?? null,
            options: asStringArray(question.options ?? question.choices),
            correctAnswer:
              question.correctAnswer ??
              question.correct_answer ??
              question.answer ??
              null,
            explanation:
              question.explanation ?? question.analysis ?? null,
            rubric:
              typeof rawRubric === "string"
                ? { criteria: rawRubric }
                : rawRubric &&
                    typeof rawRubric === "object" &&
                    !Array.isArray(rawRubric)
                  ? rawRubric
                  : null,
            points: Number.isFinite(points) && points > 0 ? points : 1,
            difficulty:
              difficulty === "PETS-4+" ? "PETS-4+" : "PETS-4",
            vocabulary: asStringArray(
              question.vocabulary ??
                question.words ??
                question.targetWords ??
                question.target_words,
            ),
          };
        }),
      };
    }),
  };
}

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

let modelCache: { expiresAt: number; models: string[] } | null = null;

export function filterChatModels(models: string[]) {
  const incompatible =
    /(?:audio|asr|realtime|tts|image|ocr|embedding|rerank|speech|livetranslate|mt-|gui-|deep-research|deep-search|intent-detect)/i;
  return [...new Set(models)]
    .filter((model) => model && !incompatible.test(model))
    .sort((left, right) => left.localeCompare(right));
}

export async function providerError(response: Response) {
  let providerMessage = "";
  try {
    const body = (await response.json()) as {
      error?: { message?: string; code?: string };
      message?: string;
      code?: string;
    };
    providerMessage = [
      body.error?.code,
      body.error?.message,
      body.code,
      body.message,
    ]
      .filter(Boolean)
      .join(" ");
  } catch {
    providerMessage = "";
  }
  const quota = /quota|balance|credit|insufficient|欠费|额度|余额/i.test(
    providerMessage,
  );
  if (quota)
    return Object.assign(
      new Error("所选模型额度不足或账户余额不足，请切换其他模型后重试。"),
      { status: 429, code: "MODEL_QUOTA_EXCEEDED" },
    );
  if (response.status === 429)
    return Object.assign(
      new Error("所选模型当前请求过多，请稍后重试或切换其他模型。"),
      { status: 429, code: "MODEL_RATE_LIMITED" },
    );
  if (response.status === 401 || response.status === 403)
    return Object.assign(
      new Error("AI 服务认证失败或当前业务空间无权使用该模型。"),
      { status: 502, code: "MODEL_ACCESS_DENIED" },
    );
  if (response.status === 400 || response.status === 404)
    return Object.assign(
      new Error("所选模型不可用或不支持当前任务，请切换模型后重试。"),
      { status: 400, code: "MODEL_NOT_AVAILABLE" },
    );
  return Object.assign(
    new Error("AI 模型服务暂时不可用，请稍后重试或切换模型。"),
    { status: 502, code: "MODEL_SERVICE_UNAVAILABLE" },
  );
}

function networkError(error: unknown) {
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  )
    return Object.assign(
      new Error("AI 模型响应超时，请稍后重试或切换模型。"),
      { status: 504, code: "MODEL_TIMEOUT" },
    );
  return Object.assign(
    new Error("无法连接 AI 模型服务，请检查网络后重试。"),
    { status: 502, code: "MODEL_NETWORK_ERROR" },
  );
}

export async function getAvailableAIModels() {
  if (!aiConfigured())
    throw Object.assign(new Error("AI 服务尚未配置。"), {
      status: 503,
      code: "AI_NOT_CONFIGURED",
    });
  if (modelCache && modelCache.expiresAt > Date.now()) return modelCache.models;
  let response: Response;
  try {
    response = await fetch(
      `${process.env.AI_BASE_URL!.replace(/\/$/, "")}/models`,
      {
        headers: { authorization: `Bearer ${process.env.AI_API_KEY}` },
        signal: AbortSignal.timeout(30_000),
      },
    );
  } catch (error) {
    throw networkError(error);
  }
  if (!response.ok) throw await providerError(response);
  const payload = (await response.json()) as {
    data?: Array<{ id?: string }>;
  };
  const models = filterChatModels(
    (payload.data || []).map((item) => item.id || ""),
  );
  const configured = process.env.AI_MODEL!;
  if (!models.includes(configured)) models.unshift(configured);
  modelCache = { models, expiresAt: Date.now() + 10 * 60_000 };
  return models;
}

export async function resolveAIModel(requested?: string) {
  const model = requested?.trim() || process.env.AI_MODEL!;
  const models = await getAvailableAIModels();
  if (!models.includes(model))
    throw Object.assign(
      new Error("所选模型不在当前业务空间的可用列表中，请重新选择。"),
      { status: 400, code: "MODEL_NOT_AVAILABLE" },
    );
  return model;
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
  modelOverride?: string,
): Promise<T> {
  if (!aiConfigured())
    throw Object.assign(
      new Error(
        "AI 服务尚未配置，请先设置 AI_BASE_URL、AI_API_KEY 和 AI_MODEL。",
      ),
      { status: 503, code: "AI_NOT_CONFIGURED" },
    );
  const model = modelOverride || process.env.AI_MODEL!;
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
    if (!response.ok) throw await providerError(response);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    let result: T;
    try {
      result = schema.parse(
        extractJson(payload.choices?.[0]?.message?.content || ""),
      );
    } catch {
      throw Object.assign(
        new Error("AI 返回的数据结构不完整，请重新尝试或切换模型。"),
        { status: 502, code: "AI_RESPONSE_INVALID" },
      );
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
    if (
      error instanceof Error &&
      "code" in error &&
      String((error as Error & { code?: string }).code).startsWith("MODEL_")
    )
      throw error;
    if (error instanceof TypeError) throw networkError(error);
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
  requestedModel?: string,
) {
  const model = await resolveAIModel(requestedModel);
  const promptVersion = "lingua-subjective-evaluation-v1";
  const hash = createHash("sha256")
    .update(JSON.stringify(questions))
    .digest("hex");
  const result = await requestStructured(
    db,
    "attempt_evaluation",
    `evaluation:${attemptId}:${hash}:${promptVersion}:${model}`,
    promptVersion,
    attemptEvaluationSchema,
    "你是严谨的 PETS-4 英语考官。只返回 JSON。按题目 rubric 批改翻译、口语和写作。score 不得超过题目 points。口语没有可靠转写时不得评分发音，只说明无法评估。反馈必须具体、可执行，不虚构学习记录。",
    `批改以下已提交主观题，并生成本次学习建议。返回 {"evaluations":[{"questionId":"uuid","score":0,"dimensions":{"Grammar":0},"feedback":{"summary":"","errors":[],"improvements":[],"improvedVersion":""}}],"report":{"summary":"","strengths":[],"weaknesses":[],"nextSteps":[],"priorityWords":[]}}：\n${JSON.stringify(questions)}`,
    model,
  );
  return { ...result, model };
}

export async function generateExamWithAI(
  db: DbClient,
  batchId: string,
  words: Array<{ word: string; meaning: string }>,
  requestedModel?: string,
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
  const model = await resolveAIModel(requestedModel);
  const promptVersion = process.env.AI_PROMPT_VERSION || "lingua-exam-v3";
  const requestHash = createHash("sha256")
    .update(JSON.stringify(words))
    .digest("hex");
  const idempotencyKey = `exam:${batchId}:${requestHash}:${promptVersion}:${model}`;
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
  const system = `你是 LINGUA LAB 的 PETS-4 英语考试设计师。只输出一个完整 JSON 对象，不要 Markdown。根对象必须只有 sections。sections 必须依次包含 vocabulary、reading、listening、translation、speaking、writing 六类。每个 section 只生成 2 至 3 道高质量综合题，整套最多 18 道 AI 题；服务端会自动为未覆盖词补题，不要试图逐词出题。每个 section 必须使用字段 type、title、instructions、questions。每道题必须使用字段 type、prompt、material、options、correctAnswer、explanation、rubric、points、difficulty、vocabulary；options 和 vocabulary 必须是数组。只在 vocabulary 数组中列出该题实际考查的输入词，不得虚报覆盖率。80% PETS-4，20% PETS-4+。客观题必须有 correctAnswer 和 explanation，主观题必须有 rubric。听力 material 是隐藏原文。`;
  const user = `从以下词汇中选取适合综合考查的词，生成一套可实际作答的六部分试卷。严格限制每部分 2 至 3 题，完整结束 JSON；其余词由服务端补充释义题。返回结构示例：{"sections":[{"type":"vocabulary","title":"词汇","instructions":"","questions":[{"type":"multiple_choice","prompt":"题目","material":null,"options":["A","B"],"correctAnswer":"A","explanation":"解析","rubric":null,"points":1,"difficulty":"PETS-4","vocabulary":["word"]}]}]}。\n可选词汇：\n${words.map((item) => `${item.word}: ${item.meaning}`).join("\n")}`;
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
          max_tokens: 8192,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok) throw await providerError(response);
    const payload = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string;
        message?: { content?: string };
      }>;
    };
    if (payload.choices?.[0]?.finish_reason === "length")
      throw Object.assign(
        new Error("AI 返回的试卷内容过长且被截断，请重新生成或切换模型。"),
        { status: 502, code: "AI_RESPONSE_TRUNCATED" },
      );
    let raw: unknown;
    try {
      raw = extractJson(payload.choices?.[0]?.message?.content || "");
    } catch {
      throw Object.assign(
        new Error("AI 返回的试卷内容不完整，请重新生成或切换模型。"),
        { status: 502, code: "AI_RESPONSE_INVALID" },
      );
    }
    const parsed = generatedExamSchema.safeParse(
      normalizeGeneratedExamPayload(raw),
    );
    if (!parsed.success) {
      console.error("AI exam response validation failed", parsed.error.issues);
      throw Object.assign(
        new Error("AI 返回的试卷结构不完整，请重新生成；本次结果未保存。"),
        { status: 502, code: "AI_RESPONSE_INVALID" },
      );
    }
    const result = parsed.data;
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
    if (
      error instanceof Error &&
      "code" in error &&
      String((error as Error & { code?: string }).code).startsWith("MODEL_")
    )
      throw error;
    if (error instanceof TypeError) throw networkError(error);
    throw error;
  }
}
