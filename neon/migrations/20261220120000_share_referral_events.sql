-- Additive aggregate engagement ledger for personal Sales links.
-- Staff sharing actions stay in share_events; visitor opens and contact CTA
-- clicks live here and store no visitor id, IP, phone, message, or URL.
CREATE TABLE IF NOT EXISTS share_referral_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  agent_staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('link_open', 'whatsapp_click', 'phone_click')),
  entity_type text NOT NULL CHECK (entity_type IN ('listing', 'shortlist', 'agent_hub')),
  listing_no text,
  CONSTRAINT share_referral_events_listing_ref CHECK (
    (entity_type = 'listing' AND listing_no IS NOT NULL AND length(listing_no) BETWEEN 1 AND 64)
    OR (entity_type <> 'listing' AND listing_no IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS share_referral_events_agent_time
  ON share_referral_events (agent_staff_id, occurred_at DESC);
