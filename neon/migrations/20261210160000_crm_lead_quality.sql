-- 「標為垃圾／測試」 on a CRM lead. Bot form submissions and staff test enquiries were counted as
-- real customers. inquiry_quality_revisions cannot hold the mark: it is keyed by inquiry, and many
-- WhatsApp-created leads have no linked inquiries row. The mark lives on the lead itself.
--
-- Marking also closes the lead (stage closed_lost) so it leaves every open-lead count; the stage it
-- had is kept in quality_prior_stage so 取消標記 can put it back. Who marked what and when is also
-- written to audit_logs ('lead.quality'). Nothing is deleted.
--
-- Additive and idempotent: apply-migrations.mjs runs statements one at a time with no transaction,
-- so every statement must be safe to re-run.
ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS quality TEXT;

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS quality_marked_at TIMESTAMPTZ;

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS quality_marked_by UUID REFERENCES staff_users(id) ON DELETE SET NULL;

ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS quality_prior_stage crm_lead_stage;

ALTER TABLE crm_leads DROP CONSTRAINT IF EXISTS crm_leads_quality_check;

ALTER TABLE crm_leads ADD CONSTRAINT crm_leads_quality_check CHECK (
  (quality IS NULL AND quality_marked_at IS NULL AND quality_marked_by IS NULL
    AND quality_prior_stage IS NULL)
  OR (quality IN ('spam', 'test') AND quality_marked_at IS NOT NULL
    AND quality_prior_stage IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_crm_leads_quality
  ON crm_leads (quality)
  WHERE quality IS NOT NULL;
