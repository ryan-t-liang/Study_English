CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS lingua_lab;

CREATE TABLE IF NOT EXISTS lingua_lab.migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS lingua_lab.vocabulary_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('xlsx','csv','paste')),
  source_name text,
  week_start date NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('preview','confirmed','failed')),
  item_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(label)
);

CREATE TABLE IF NOT EXISTS lingua_lab.vocabulary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_word text NOT NULL,
  normalized_word text NOT NULL UNIQUE,
  core_meaning text NOT NULL DEFAULT '',
  part_of_speech text,
  ipa_uk text,
  ipa_us text,
  collocations jsonb NOT NULL DEFAULT '[]',
  example_en text,
  example_zh text,
  synonyms jsonb NOT NULL DEFAULT '[]',
  antonyms jsonb NOT NULL DEFAULT '[]',
  derivatives jsonb NOT NULL DEFAULT '[]',
  roots text,
  topics jsonb NOT NULL DEFAULT '[]',
  difficulty text NOT NULL DEFAULT 'PETS-4',
  mastery_status text NOT NULL DEFAULT 'New' CHECK (mastery_status IN ('New','Learning','Familiar','Weak','Mastered')),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  occurrence_count integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS lingua_lab.vocabulary_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES lingua_lab.vocabulary_batches(id) ON DELETE CASCADE,
  vocabulary_id uuid NOT NULL REFERENCES lingua_lab.vocabulary(id) ON DELETE CASCADE,
  sequence_no integer,
  original_word text NOT NULL,
  original_meaning text NOT NULL DEFAULT '',
  was_bold boolean NOT NULL DEFAULT false,
  suggested_word text,
  suggested_meaning text,
  validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending','valid','warning','confirmed','rejected')),
  validation_reason text,
  user_confirmed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(batch_id, sequence_no, original_word)
);

CREATE TABLE IF NOT EXISTS lingua_lab.exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES lingua_lab.vocabulary_batches(id),
  title text NOT NULL,
  mode text NOT NULL DEFAULT 'exam' CHECK (mode IN ('exam','practice')),
  difficulty text NOT NULL DEFAULT 'PETS-4',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('generating','draft','ready','in_progress','completed','failed')),
  coverage_total integer NOT NULL DEFAULT 0,
  coverage_verified integer NOT NULL DEFAULT 0,
  content_version integer NOT NULL DEFAULT 1,
  generated_by text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz
);

CREATE TABLE IF NOT EXISTS lingua_lab.exam_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL REFERENCES lingua_lab.exams(id) ON DELETE CASCADE,
  section_type text NOT NULL CHECK (section_type IN ('vocabulary','reading','listening','translation','speaking','writing')),
  title text NOT NULL,
  position integer NOT NULL,
  instructions text NOT NULL DEFAULT '',
  UNIQUE(exam_id, position)
);

CREATE TABLE IF NOT EXISTS lingua_lab.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id uuid NOT NULL REFERENCES lingua_lab.exam_sections(id) ON DELETE CASCADE,
  position integer NOT NULL,
  question_type text NOT NULL,
  prompt text NOT NULL,
  material text,
  options jsonb NOT NULL DEFAULT '[]',
  correct_answer jsonb,
  explanation text,
  rubric jsonb,
  points numeric(8,2) NOT NULL DEFAULT 1,
  difficulty text NOT NULL DEFAULT 'PETS-4',
  audio_source text,
  UNIQUE(section_id, position)
);

CREATE TABLE IF NOT EXISTS lingua_lab.question_vocabulary (
  question_id uuid NOT NULL REFERENCES lingua_lab.questions(id) ON DELETE CASCADE,
  vocabulary_id uuid NOT NULL REFERENCES lingua_lab.vocabulary(id) ON DELETE CASCADE,
  assessment_type text NOT NULL,
  coverage_status text NOT NULL DEFAULT 'Assigned' CHECK (coverage_status IN ('Pending','Assigned','Generated','Verified','Tested','Reviewed')),
  PRIMARY KEY(question_id, vocabulary_id)
);

CREATE TABLE IF NOT EXISTS lingua_lab.exam_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL REFERENCES lingua_lab.exams(id),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','scored')),
  current_question_id uuid,
  mode text NOT NULL DEFAULT 'exam',
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  submitted_at timestamptz,
  score numeric(8,2),
  max_score numeric(8,2),
  time_spent_seconds integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS lingua_lab.answer_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES lingua_lab.exam_attempts(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES lingua_lab.questions(id),
  user_answer jsonb,
  correct_answer jsonb,
  is_correct boolean,
  score numeric(8,2),
  time_spent_seconds integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 1,
  confidence_level integer CHECK (confidence_level BETWEEN 1 AND 5),
  marked_for_review boolean NOT NULL DEFAULT false,
  submitted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS lingua_lab.speaking_recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_id uuid NOT NULL REFERENCES lingua_lab.answer_records(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  duration_seconds integer NOT NULL DEFAULT 0,
  transcript text,
  evaluation jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS lingua_lab.ai_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid REFERENCES lingua_lab.exam_attempts(id) ON DELETE CASCADE,
  answer_id uuid REFERENCES lingua_lab.answer_records(id) ON DELETE CASCADE,
  feedback_type text NOT NULL,
  dimensions jsonb NOT NULL DEFAULT '{}',
  content jsonb NOT NULL,
  model_name text NOT NULL,
  prompt_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS lingua_lab.learning_events (
  id bigserial PRIMARY KEY,
  event_type text NOT NULL,
  batch_id uuid,
  exam_id uuid,
  attempt_id uuid,
  question_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS lingua_lab.ai_generation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capability text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  model_name text NOT NULL,
  prompt_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('started','succeeded','failed')),
  request_hash text NOT NULL,
  response_snapshot jsonb,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS vocabulary_occurrence_batch_idx ON lingua_lab.vocabulary_occurrences(batch_id);
CREATE INDEX IF NOT EXISTS answer_attempt_idx ON lingua_lab.answer_records(attempt_id);
CREATE INDEX IF NOT EXISTS event_created_idx ON lingua_lab.learning_events(created_at DESC);
CREATE INDEX IF NOT EXISTS question_vocab_vocab_idx ON lingua_lab.question_vocabulary(vocabulary_id);
