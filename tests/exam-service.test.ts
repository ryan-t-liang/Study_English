import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptEvaluationSchema,
  generatedExamSchema,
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
