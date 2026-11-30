-- Branded share links already attribute a lead through assigned_agent_id, but that
-- column cannot answer "was this lead branded?" once listings start carrying their
-- own assigned agent -- both paths write the same column. Record the share-link
-- agent separately so reporting can distinguish branded from organic enquiries
-- without parsing free-text notes. Organic enquiries leave it NULL.
--
-- Additive and idempotent: apply-migrations.mjs runs statements one at a time with
-- no transaction, so every statement must be safe to re-run.
ALTER TABLE inquiries
  ADD COLUMN IF NOT EXISTS share_agent_id UUID REFERENCES staff_users(id) ON DELETE SET NULL;

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS share_agent_id UUID REFERENCES staff_users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_inquiries_share_agent_id
  ON inquiries (share_agent_id)
  WHERE share_agent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_leads_share_agent_id
  ON crm_leads (share_agent_id)
  WHERE share_agent_id IS NOT NULL;
