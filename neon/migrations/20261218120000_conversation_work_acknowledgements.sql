CREATE TABLE IF NOT EXISTS conversation_work_acknowledgements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,
  actor_staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  reason text NOT NULL,
  note text,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reason IN ('private_phone','private_whatsapp','viewing','later','manager_help','not_needed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS conversation_work_ack_active
  ON conversation_work_acknowledgements(conversation_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS conversation_work_ack_active_time
  ON conversation_work_acknowledgements(conversation_id, acknowledged_at DESC) WHERE undone_at IS NULL;
