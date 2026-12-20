-- Keep legacy referral rows for audit. New browser-session opens and contact
-- clicks write tracking_version 2; reports ignore version 1.
ALTER TABLE share_referral_events
  ADD COLUMN IF NOT EXISTS tracking_version smallint NOT NULL DEFAULT 1;

ALTER TABLE share_referral_events
  DROP CONSTRAINT IF EXISTS share_referral_events_tracking_version_check;

ALTER TABLE share_referral_events
  ADD CONSTRAINT share_referral_events_tracking_version_check
  CHECK (tracking_version IN (1, 2));
