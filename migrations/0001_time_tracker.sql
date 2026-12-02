BEGIN;

CREATE SCHEMA IF NOT EXISTS time_tracker;
CREATE TYPE time_tracker.project_status AS ENUM ('active', 'archived');
CREATE TYPE time_tracker.task_status AS ENUM ('open', 'completed', 'archived');
CREATE TYPE time_tracker.stop_reason AS ENUM ('manual', 'switch', 'adjustment', 'complete');

CREATE TABLE time_tracker.users (
  id uuid PRIMARY KEY,
  display_name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  locale text NOT NULL DEFAULT 'zh-CN',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE time_tracker.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES time_tracker.users(id),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  description text,
  color text NOT NULL DEFAULT '#6c5ce7' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  status time_tracker.project_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id)
);

CREATE TABLE time_tracker.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_id uuid NOT NULL REFERENCES time_tracker.users(id),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description text,
  status time_tracker.task_status NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (id, owner_id),
  FOREIGN KEY (project_id, owner_id) REFERENCES time_tracker.projects(id, owner_id)
);

CREATE TABLE time_tracker.time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES time_tracker.users(id),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  stop_reason time_tracker.stop_reason,
  note text CHECK (note IS NULL OR length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK ((ended_at IS NULL AND stop_reason IS NULL) OR (ended_at IS NOT NULL AND stop_reason IS NOT NULL)),
  FOREIGN KEY (task_id, user_id) REFERENCES time_tracker.tasks(id, owner_id)
);

CREATE UNIQUE INDEX time_entries_one_running_per_user
  ON time_tracker.time_entries(user_id) WHERE ended_at IS NULL;
CREATE INDEX time_entries_user_range ON time_tracker.time_entries(user_id, started_at, ended_at);
CREATE INDEX tasks_project_status ON time_tracker.tasks(project_id, status);

CREATE TABLE time_tracker.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES time_tracker.users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
