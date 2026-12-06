# 数据字典

所有表位于 `lingua_lab` Schema。

| 表                       | 用途                      | 关键字段                                                              |
| ------------------------ | ------------------------- | --------------------------------------------------------------------- |
| `vocabulary_batches`     | 每周独立导入批次          | label, source_type, week_start, item_count                            |
| `vocabulary`             | 去重后的标准词条          | canonical_word, normalized_word, topics, mastery_status               |
| `vocabulary_occurrences` | 每次出现的原始证据        | original_word, original_meaning, was_bold, suggestion, user_confirmed |
| `exams`                  | 不可变版本的试卷头        | batch_id, status, coverage_total, coverage_verified, content_version  |
| `exam_sections`          | 六个能力模块              | section_type, position, instructions                                  |
| `questions`              | 题干、材料、答案和 Rubric | question_type, options, correct_answer, explanation, rubric           |
| `question_vocabulary`    | 词汇覆盖图                | vocabulary_id, question_id, assessment_type, coverage_status          |
| `exam_attempts`          | 一次正式或练习作答        | status, current_question_id, score, time_spent_seconds                |
| `answer_records`         | 每题答案与评分            | user_answer, correct_answer, is_correct, score, attempt_count         |
| `speaking_recordings`    | 口语原始文件和可选转写    | storage_path, duration_seconds, transcript, evaluation                |
| `ai_feedback`            | 主观题与整场建议          | feedback_type, dimensions, content, model_name, prompt_version        |
| `learning_events`        | 有意义的业务事件          | event_type, 关联 ID, metadata, created_at                             |
| `ai_generation_logs`     | AI 幂等、审计和快照       | capability, idempotency_key, request_hash, response_snapshot, status  |
| `migrations`             | Migration ledger          | id, applied_at                                                        |

掌握度规则使用已提交的真实客观题记录：少量记录为 Learning；至少 2 次且正确率低于 50% 为 Weak；至少 2 次且正确率达到 70% 为 Familiar；至少 3 次且正确率达到 85% 才可 Mastered。
