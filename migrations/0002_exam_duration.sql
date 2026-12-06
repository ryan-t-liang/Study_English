ALTER TABLE lingua_lab.exams
  ADD COLUMN IF NOT EXISTS duration_minutes integer NOT NULL DEFAULT 180
  CHECK (duration_minutes BETWEEN 10 AND 600);
