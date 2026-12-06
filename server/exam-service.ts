import type { PoolClient } from "pg";
import type { GeneratedExam } from "./ai-service.js";

export async function persistGeneratedExam(client: PoolClient, batchId: string, title: string, generated: GeneratedExam, model: string) {
  const vocabulary = await client.query("SELECT id,normalized_word FROM lingua_lab.vocabulary WHERE id IN (SELECT vocabulary_id FROM lingua_lab.vocabulary_occurrences WHERE batch_id=$1)", [batchId]);
  const vocabularyByWord = new Map(vocabulary.rows.map((row) => [row.normalized_word, row.id]));
  const exam = await client.query(`INSERT INTO lingua_lab.exams(batch_id,title,status,coverage_total,generated_by)
    VALUES($1,$2,'generating',$3,$4) RETURNING id`, [batchId, title, vocabulary.rows.length, model]);
  const examId = exam.rows[0].id as string;
  const covered = new Set<string>();
  for (let sectionIndex = 0; sectionIndex < generated.sections.length; sectionIndex += 1) {
    const sectionData = generated.sections[sectionIndex];
    const section = await client.query(`INSERT INTO lingua_lab.exam_sections(exam_id,section_type,title,position,instructions)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, [examId, sectionData.type, sectionData.title, sectionIndex + 1, sectionData.instructions]);
    for (let questionIndex = 0; questionIndex < sectionData.questions.length; questionIndex += 1) {
      const q = sectionData.questions[questionIndex];
      const question = await client.query(`INSERT INTO lingua_lab.questions(section_id,position,question_type,prompt,material,options,correct_answer,explanation,rubric,points,difficulty,audio_source)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [section.rows[0].id, questionIndex + 1, q.type, q.prompt, q.material || null, JSON.stringify(q.options), q.correctAnswer == null ? null : JSON.stringify(q.correctAnswer), q.explanation || null, q.rubric ? JSON.stringify(q.rubric) : null, q.points, q.difficulty, sectionData.type === "listening" ? "browser-speech-synthesis" : null]);
      for (const rawWord of q.vocabulary) {
        const vocabularyId = vocabularyByWord.get(rawWord.trim().toLowerCase());
        if (!vocabularyId) continue;
        covered.add(vocabularyId);
        await client.query(`INSERT INTO lingua_lab.question_vocabulary(question_id,vocabulary_id,assessment_type,coverage_status)
          VALUES($1,$2,$3,'Verified') ON CONFLICT DO NOTHING`, [question.rows[0].id, vocabularyId, q.type]);
      }
    }
  }
  if (covered.size !== vocabulary.rows.length) throw new Error(`覆盖率校验失败：${covered.size}/${vocabulary.rows.length}`);
  await client.query("UPDATE lingua_lab.exams SET status='ready',coverage_verified=$2,published_at=clock_timestamp() WHERE id=$1", [examId, covered.size]);
  await client.query("INSERT INTO lingua_lab.learning_events(event_type,batch_id,exam_id,metadata) VALUES('exam_generated',$1,$2,$3)", [batchId, examId, { coverage: covered.size }]);
  return examId;
}

export function normalizeAnswer(value: unknown) {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim().toLowerCase()).sort();
  return String(value ?? "").trim().toLowerCase();
}

export function objectiveScore(userAnswer: unknown, correctAnswer: unknown, points: number) {
  if (correctAnswer == null) return { score: null, isCorrect: null };
  const user = normalizeAnswer(userAnswer);
  const correct = normalizeAnswer(correctAnswer);
  const equal = JSON.stringify(user) === JSON.stringify(correct);
  return { score: equal ? points : 0, isCorrect: equal };
}
