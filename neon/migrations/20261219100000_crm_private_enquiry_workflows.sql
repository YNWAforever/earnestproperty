-- Private-enquiry exception handoffs, manager-approved corrections and append-only history.
-- Additive only: existing records are not backfilled and retain their original provenance.
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS private_voided_at TIMESTAMPTZ;
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS private_voided_by UUID REFERENCES staff_users(id);
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS private_void_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'crm_leads'::regclass AND conname = 'crm_private_enquiry_void_provenance'
  ) THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_private_enquiry_void_provenance CHECK (
      (private_voided_at IS NULL AND private_voided_by IS NULL AND private_void_reason IS NULL)
      OR (
        private_recorded_by IS NOT NULL
        AND private_voided_at IS NOT NULL AND private_voided_by IS NOT NULL
        AND private_void_reason IN (
          'duplicate_or_wrong_customer', 'wrong_channel', 'wrong_listing', 'test_internal', 'other'
        )
      )
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS crm_private_enquiry_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('handoff', 'correction')),
  requester_id UUID NOT NULL REFERENCES staff_users(id),
  request_id UUID NOT NULL,
  lead_id UUID NOT NULL REFERENCES crm_leads(id) ON DELETE RESTRICT,
  prior_owner_id UUID REFERENCES staff_users(id),
  expected_version TEXT NOT NULL CHECK (expected_version ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$'),
  requested_channel TEXT CHECK (requested_channel IS NULL OR requested_channel IN ('whatsapp', 'phone')),
  requested_property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  requested_listing_no TEXT,
  requested_deal_type TEXT CHECK (requested_deal_type IS NULL OR requested_deal_type IN ('rent', 'sale')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'superseded')),
  decided_by UUID REFERENCES staff_users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (requester_id, request_id),
  CHECK (
    (kind = 'handoff' AND prior_owner_id IS NOT NULL AND requested_channel IS NULL
      AND requested_property_id IS NULL AND requested_listing_no IS NULL
      AND requested_deal_type IS NULL AND reason IS NULL)
    OR
    (kind = 'correction' AND prior_owner_id = requester_id AND requested_channel IS NOT NULL
      AND reason IS NOT NULL AND length(trim(reason)) > 0)
  ),
  CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS crm_private_enquiry_one_pending_request
  ON crm_private_enquiry_requests (kind, requester_id, lead_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_crm_private_enquiry_requests_status
  ON crm_private_enquiry_requests (status, created_at);
CREATE INDEX IF NOT EXISTS idx_crm_private_enquiry_requests_lead
  ON crm_private_enquiry_requests (lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS crm_private_enquiry_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES crm_leads(id) ON DELETE RESTRICT,
  actor_id UUID NOT NULL REFERENCES staff_users(id),
  request_id UUID NOT NULL,
  source_request_id UUID REFERENCES crm_private_enquiry_requests(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('correct', 'void')),
  before_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_private_enquiry_revisions_lead
  ON crm_private_enquiry_revisions (lead_id, created_at DESC);

CREATE OR REPLACE FUNCTION crm_private_enquiry_revisions_append_only() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'crm_private_enquiry_revisions is append-only';
END $$;
DROP TRIGGER IF EXISTS crm_private_enquiry_revisions_no_rewrite ON crm_private_enquiry_revisions;
CREATE TRIGGER crm_private_enquiry_revisions_no_rewrite
  BEFORE UPDATE OR DELETE ON crm_private_enquiry_revisions
  FOR EACH ROW EXECUTE FUNCTION crm_private_enquiry_revisions_append_only();
