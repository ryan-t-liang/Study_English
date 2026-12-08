export type Page =
  | "dashboard"
  | "vocabulary"
  | "import"
  | "exams"
  | "mistakes"
  | "analytics"
  | "settings";
export type Dashboard = {
  vocabulary_count: number;
  exam_count: number;
  weak_count: number;
  week_words: number;
  latestExam: null | {
    id: string;
    title: string;
    status: string;
    coverage_total: number;
    coverage_verified: number;
    score?: number;
    max_score?: number;
    attempt_id?: string;
    attempt_status?: string;
  };
  skills: Array<{ section_type: string; score: number }>;
  batches: Array<{
    id: string;
    label: string;
    week_start: string;
    item_count: number;
    exam_count: number;
  }>;
};
export type Batch = {
  id: string;
  label: string;
  week_start: string;
  item_count: number;
  occurrences: number;
  warnings: number;
  source_type: string;
};
export type ImportRow = {
  sequence?: number;
  word: string;
  meaning: string;
  wasBold: boolean;
  suggestedWord?: string | null;
  validationStatus?: string;
  validationReason?: string | null;
};
export type Vocabulary = {
  id: string;
  canonical_word: string;
  core_meaning: string;
  part_of_speech?: string;
  ipa_uk?: string;
  topics: string[];
  difficulty: string;
  mastery_status: string;
  occurrence_count: number;
  batches: string[];
};
export type Exam = {
  id: string;
  title: string;
  status: string;
  batch_label: string;
  coverage_total: number;
  coverage_verified: number;
  generated_by?: string;
  created_at: string;
  published_at?: string;
  attempt_count: number;
  attempts: Attempt[];
};
export type Question = {
  id: string;
  position: number;
  question_type: string;
  prompt: string;
  material?: string;
  options: string[];
  points: number;
  difficulty: string;
  audio_source?: string;
  section_id: string;
  section_type: string;
  section_title: string;
  section_position: number;
  instructions: string;
};
export type ExamDetail = Exam & {
  duration_minutes: number;
  questions: Question[];
};
export type Attempt = {
  id: string;
  exam_id: string;
  status: string;
  mode: "exam" | "practice";
  current_question_id?: string;
  answers?: Answer[];
  score?: number;
  max_score?: number;
  started_at: string;
  submitted_at?: string;
  time_spent_seconds: number;
};
export type Answer = {
  id: string;
  question_id: string;
  user_answer: unknown;
  marked_for_review: boolean;
  score?: number;
  is_correct?: boolean;
};
export type Analytics = {
  summary: { attempts: number; accuracy: number };
  mistakes: Array<{
    id: string;
    canonical_word: string;
    core_meaning: string;
    wrong_count: number;
  }>;
  trend: Array<{ week: string; score: number }>;
  mastery: Array<{ mastery_status: string; count: number }>;
};

export type Health = {
  status: string;
  aiConfigured: boolean;
  aiModels: {
    examGeneration: string | null;
    subjectiveEvaluation: string | null;
    learningAnalytics: null;
  };
};
