ALTER TABLE crm_leads
  ADD COLUMN IF NOT EXISTS private_recorded_by UUID REFERENCES staff_users(id),
  ADD COLUMN IF NOT EXISTS private_listing_no TEXT,
  ADD COLUMN IF NOT EXISTS private_request_id UUID,
  ADD COLUMN IF NOT EXISTS private_request_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS crm_private_enquiry_request
  ON crm_leads (private_recorded_by, private_request_id)
  WHERE private_recorded_by IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'crm_leads'::regclass AND conname = 'crm_private_enquiry_provenance'
  ) THEN
    ALTER TABLE crm_leads ADD CONSTRAINT crm_private_enquiry_provenance CHECK (
      CASE WHEN source IN ('private_phone', 'private_whatsapp') THEN
        private_recorded_by IS NOT NULL AND private_request_id IS NOT NULL
        AND private_request_hash IS NOT NULL AND share_agent_id IS NULL AND share_channel IS NULL
      ELSE
        private_recorded_by IS NULL AND private_request_id IS NULL AND private_request_hash IS NULL
        AND private_listing_no IS NULL
      END
    );
  END IF;
END $$;
