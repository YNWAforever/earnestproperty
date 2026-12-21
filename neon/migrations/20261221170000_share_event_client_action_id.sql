-- Makes retries of one browser share action idempotent without rewriting
-- existing rows. Legacy rows keep a null action id; only new events supply it.
ALTER TABLE share_events
  ADD COLUMN IF NOT EXISTS client_action_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'share_events'::regclass
      AND conname = 'share_events_actor_action_id_key'
  ) THEN
    ALTER TABLE share_events
      ADD CONSTRAINT share_events_actor_action_id_key
      UNIQUE (actor_staff_id, client_action_id);
  END IF;
END $$;
