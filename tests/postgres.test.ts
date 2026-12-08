import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import { persistGeneratedExam } from "../server/exam-service.js";
import type { GeneratedExam } from "../server/ai-service.js";

const databaseUrl = process.env.DATABASE_URL;
test(
  "PostgreSQL enforces batch occurrence history and answer idempotency",
  { skip: !databaseUrl },
  async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    const suffix = Date.now().toString(36);
    try {
      await client.query("BEGIN");
      const batch = await client.query(
        "INSERT INTO lingua_lab.vocabulary_batches(label,source_type,week_start) VALUES($1,'paste',current_date) RETURNING id",
        [`Test ${suffix}`],
      );
      const vocab = await client.query(
        "INSERT INTO lingua_lab.vocabulary(canonical_word,normalized_word,core_meaning) VALUES($1,$2,'测试') RETURNING id",
        [`word-${suffix}`, `word-${suffix}`],
      );
      await client.query(
        "INSERT INTO lingua_lab.vocabulary_occurrences(batch_id,vocabulary_id,sequence_no,original_word) VALUES($1,$2,1,$3)",
        [batch.rows[0].id, vocab.rows[0].id, `word-${suffix}`],
      );
      const occurrences = await client.query(
        "SELECT count(*)::int count FROM lingua_lab.vocabulary_occurrences WHERE vocabulary_id=$1",
        [vocab.rows[0].id],
      );
      assert.equal(occurrences.rows[0].count, 1);
      const section = (type: GeneratedExam["sections"][number]["type"]) => ({
        type,
        title: type,
        instructions: "",
        questions: [
          {
            type: "meaning_input",
            prompt: `Define word-${suffix}`,
            material: null,
            options: [],
            correctAnswer: "测试",
            explanation: "测试",
            rubric: null,
            points: 1,
            difficulty: "PETS-4" as const,
            vocabulary: [`word-${suffix}`],
          },
        ],
      });
      const generated: GeneratedExam = {
        sections: [
          section("vocabulary"),
          section("reading"),
          section("listening"),
          section("translation"),
          section("speaking"),
          section("writing"),
        ],
      };
      const examId = await persistGeneratedExam(
        client,
        batch.rows[0].id,
        "Integration Exam",
        generated,
        "fake-test-model",
      );
      const coverage = await client.query(
        "SELECT status,coverage_total,coverage_verified FROM lingua_lab.exams WHERE id=$1",
        [examId],
      );
      assert.deepEqual(coverage.rows[0], {
        status: "ready",
        coverage_total: 1,
        coverage_verified: 1,
      });
      const attempt = await client.query(
        "INSERT INTO lingua_lab.exam_attempts(exam_id,mode) VALUES($1,'exam') RETURNING id",
        [examId],
      );
      const question = await client.query(
        "SELECT q.id,q.correct_answer FROM lingua_lab.questions q JOIN lingua_lab.exam_sections s ON s.id=q.section_id WHERE s.exam_id=$1 ORDER BY s.position,q.position LIMIT 1",
        [examId],
      );
      for (const answer of ["wrong", "测试"]) {
        const correct =
          JSON.stringify(answer).toLowerCase() ===
          JSON.stringify(question.rows[0].correct_answer).toLowerCase();
        await client.query(
          `INSERT INTO lingua_lab.answer_records(attempt_id,question_id,user_answer,correct_answer,is_correct,score)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(attempt_id,question_id) DO UPDATE SET user_answer=excluded.user_answer,is_correct=excluded.is_correct,score=excluded.score,attempt_count=lingua_lab.answer_records.attempt_count+1`,
          [
            attempt.rows[0].id,
            question.rows[0].id,
            JSON.stringify(answer),
          JSON.stringify(question.rows[0].correct_answer),
            correct,
            correct ? 1 : 0,
          ],
        );
      }
      const answer = await client.query(
        "SELECT count(*)::int count,max(attempt_count)::int attempts,max(is_correct::int)::int correct FROM lingua_lab.answer_records WHERE attempt_id=$1",
        [attempt.rows[0].id],
      );
      assert.deepEqual(answer.rows[0], { count: 1, attempts: 2, correct: 1 });
      await client.query(
        "UPDATE lingua_lab.exam_attempts SET status='scored',submitted_at=clock_timestamp() WHERE id=$1",
        [attempt.rows[0].id],
      );
      await client.query(
        "INSERT INTO lingua_lab.exam_attempts(exam_id,mode,status,submitted_at) VALUES($1,'practice','scored',clock_timestamp())",
        [examId],
      );
      const history = await client.query(
        `SELECT count(*)::int count,array_agg(mode ORDER BY started_at) modes
        FROM lingua_lab.exam_attempts WHERE exam_id=$1`,
        [examId],
      );
      assert.equal(history.rows[0].count, 2);
      assert.deepEqual(history.rows[0].modes.sort(), ["exam", "practice"]);
      await client.query("ROLLBACK");
    } finally {
      client.release();
      await pool.end();
    }
  },
);
