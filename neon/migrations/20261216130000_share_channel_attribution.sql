ALTER TABLE inquiries
  ADD COLUMN IF NOT EXISTS share_channel TEXT;

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS share_channel TEXT;

CREATE INDEX IF NOT EXISTS idx_inquiries_share_channel
  ON inquiries (share_channel)
  WHERE share_channel IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_leads_share_channel
  ON crm_leads (share_channel)
  WHERE share_channel IS NOT NULL;
