import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptEvaluationSchema,
  filterChatModels,
  generatedExamSchema,
  normalizeGeneratedExamPayload,
  providerError,
  vocabularyAnalysisSchema,
} from "../server/ai-service.js";
import { normalizeAnswer, objectiveScore } from "../server/exam-service.js";

test("objective scoring normalizes casing and unordered multi-select answers", () => {
  assert.deepEqual(objectiveScore(" Plain ", "plain", 2), {
    score: 2,
    isCorrect: true,
  });
  assert.deepEqual(objectiveScore(["B", "a"], ["A", "b"], 3), {
    score: 3,
    isCorrect: true,
  });
  assert.deepEqual(objectiveScore("wrong", "right", 1), {
    score: 0,
    isCorrect: false,
  });
  assert.equal(objectiveScore("essay", null, 10).score, null);
  assert.deepEqual(normalizeAnswer(["B", "a"]), ["a", "b"]);
});

test("AI vocabulary and subjective evaluation schemas reject unsafe shapes", () => {
  const analysis = vocabularyAnalysisSchema.parse({
    items: [
      {
        word: "geometry",
        topics: ["Science"],
        difficulty: "PETS-4",
        validationStatus: "valid",
      },
    ],
  });
  assert.equal(analysis.items[0].topics[0], "Science");
  const evaluation = attemptEvaluationSchema.parse({
    evaluations: [
      {
        questionId: "00000000-0000-4000-8000-000000000000",
        score: 4,
        dimensions: { Grammar: 80 },
        feedback: { summary: "清晰", errors: [], improvements: ["增加连接词"] },
      },
    ],
    report: {
      summary: "继续练习",
      strengths: [],
      weaknesses: [],
      nextSteps: [],
      priorityWords: [],
    },
  });
  assert.equal(evaluation.evaluations[0].score, 4);
  assert.throws(() =>
    attemptEvaluationSchema.parse({
      evaluations: [{ questionId: "bad", score: -1 }],
      report: {},
    }),
  );
});

test("AI exam schema requires all six section types at minimum", () => {
  const section = (
    type:
      | "vocabulary"
      | "reading"
      | "listening"
      | "translation"
      | "speaking"
      | "writing",
  ) => ({
    type,
    title: type,
    instructions: "",
    questions: [
      {
        type: "input",
        prompt: "Question",
        options: [],
        correctAnswer: null,
        rubric: { criteria: "clear" },
        points: 1,
        difficulty: "PETS-4" as const,
        vocabulary: ["plain"],
      },
    ],
  });
  const result = generatedExamSchema.parse({
    sections: [
      section("vocabulary"),
      section("reading"),
      section("listening"),
      section("translation"),
      section("speaking"),
      section("writing"),
    ],
  });
  assert.equal(result.sections.length, 6);
  assert.throws(() =>
    generatedExamSchema.parse({ sections: [section("vocabulary")] }),
  );
});

test("AI exam normalization accepts common provider field aliases", () => {
  const result = generatedExamSchema.parse(
    normalizeGeneratedExamPayload({
      sections: [
        "词汇",
        "阅读",
        "听力",
        "翻译",
        "口语",
        "写作",
      ].map((title, index) => ({
        sectionType: title,
        title,
        items: [
          {
            questionType: "input",
            question: `Question ${index + 1}`,
            choices: index === 0 ? ["A", "B"] : undefined,
            answer: index === 0 ? "A" : null,
            targetWords: "plain",
            score: 2,
            rubric: index === 5 ? "语法和表达准确" : null,
          },
        ],
      })),
    }),
  );
  assert.equal(result.sections[0].type, "vocabulary");
  assert.equal(result.sections[0].questions[0].prompt, "Question 1");
  assert.deepEqual(result.sections[0].questions[0].vocabulary, ["plain"]);
  assert.equal(result.sections[5].type, "writing");
  assert.deepEqual(result.sections[5].questions[0].rubric, {
    criteria: "语法和表达准确",
  });
});

test("model catalog keeps text models and excludes incompatible modalities", () => {
  assert.deepEqual(
    filterChatModels([
      "qwen-plus",
      "qwen3.5-flash",
      "qwen-image-2.0",
      "qwen-audio-3.0-asr-flash",
      "qwen3.7-text-embedding",
      "qwen3.7-text-rerank",
    ]),
    ["qwen-plus", "qwen3.5-flash"],
  );
});

test("provider errors distinguish quota, unavailable model and rate limits", async () => {
  const quota = (await providerError(
    new Response(
      JSON.stringify({ error: { message: "insufficient quota balance" } }),
      { status: 429 },
    ),
  )) as Error & { code?: string };
  assert.equal(quota.code, "MODEL_QUOTA_EXCEEDED");
  assert.match(quota.message, /额度不足/);

  const unavailable = (await providerError(
    new Response(JSON.stringify({ error: { message: "model not found" } }), {
      status: 404,
    }),
  )) as Error & { code?: string };
  assert.equal(unavailable.code, "MODEL_NOT_AVAILABLE");

  const limited = (await providerError(
    new Response(JSON.stringify({ error: { message: "too many requests" } }), {
      status: 429,
    }),
  )) as Error & { code?: string };
  assert.equal(limited.code, "MODEL_RATE_LIMITED");
});
