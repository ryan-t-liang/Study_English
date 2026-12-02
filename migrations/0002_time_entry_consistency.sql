CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM time_tracker.time_entries a
      JOIN time_tracker.time_entries b
        ON a.user_id = b.user_id
       AND a.id < b.id
       AND tstzrange(a.started_at, COALESCE(a.ended_at, 'infinity'::timestamptz), '[)')
           && tstzrange(b.started_at, COALESCE(b.ended_at, 'infinity'::timestamptz), '[)')
  ) THEN
    RAISE EXCEPTION 'Cannot add overlap constraint: existing time entries overlap';
  END IF;
END $$;

ALTER TABLE time_tracker.time_entries
  ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'time_entries_no_overlap_per_user'
       AND conrelid = 'time_tracker.time_entries'::regclass
  ) THEN
    ALTER TABLE time_tracker.time_entries
      ADD CONSTRAINT time_entries_no_overlap_per_user
      EXCLUDE USING gist (
        user_id WITH =,
        tstzrange(started_at, COALESCE(ended_at, 'infinity'::timestamptz), '[)') WITH &&
      );
  END IF;
END $$;

