-- Additive share-action ledger. Records aggregate marketing activity only:
-- staff/agent ids, entity type, channel and listing count. No customer data,
-- phone numbers, free text or URLs are stored. The table is safe to create
-- independently and readers degrade gracefully before it is applied.
CREATE TABLE IF NOT EXISTS share_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  agent_staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('listing', 'shortlist', 'agent_hub')),
  channel text NOT NULL CHECK (channel IN ('copy', 'whatsapp', 'native', 'poster', 'print', 'qr')),
  listing_no text,
  item_count integer NOT NULL DEFAULT 1 CHECK (item_count BETWEEN 0 AND 20),
  CONSTRAINT share_events_listing_ref CHECK (
    (entity_type = 'listing' AND listing_no IS NOT NULL AND length(listing_no) BETWEEN 1 AND 64)
    OR (entity_type <> 'listing' AND listing_no IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS share_events_agent_time
  ON share_events (agent_staff_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS share_events_actor_time
  ON share_events (actor_staff_id, occurred_at DESC);
