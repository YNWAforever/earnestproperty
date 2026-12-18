-- Records when a lead most recently became a won deal so the share results
-- board can attribute wins to a Hong Kong week or month. Existing closed_won
-- rows keep NULL and appear only in the all-time 累計 view; nothing is backfilled.
ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS closed_won_at TIMESTAMPTZ;
