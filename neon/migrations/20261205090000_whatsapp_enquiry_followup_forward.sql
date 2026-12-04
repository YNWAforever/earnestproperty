-- An ongoing WhatsApp enquiry is a conversation, not one message. After the opening enquiry has
-- reached its recipients, every later customer message about the same enquiry is forwarded again
-- so Sales does not have to watch the panel for the conversation to continue.
--
-- Follow-ups reuse the v1/v2 forwarding guarantees: one durable attempt per recipient per batch,
-- a frozen template and routing snapshot, a one-use permit, and receipt correlation. They never
-- reuse the opening attempt, so the opening enquiry keeps exactly one delivery per recipient.
CREATE TABLE whatsapp_enquiry_followup_events (
  event_id uuid NOT NULL REFERENCES whatsapp_enquiry_events(id),
  inquiry_id uuid NOT NULL REFERENCES inquiries(id),
  property_id uuid REFERENCES properties(id),
  -- NULL until a dispatch claims the message into a batch. A claimed batch is retried as-is.
  batch_key text CHECK (batch_key IS NULL OR length(batch_key)<=120),
  received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(event_id,inquiry_id)
);
CREATE INDEX whatsapp_enquiry_followup_pending ON whatsapp_enquiry_followup_events(inquiry_id,received_at)
  WHERE batch_key IS NULL;
CREATE INDEX whatsapp_enquiry_followup_batch ON whatsapp_enquiry_followup_events(inquiry_id,batch_key)
  WHERE batch_key IS NOT NULL;

-- The opening enquiry reached at least one recipient. A legacy staff reservation may have reached
-- the phone even when the old job reported a failure, so it counts exactly like a v1 attempt.
CREATE FUNCTION wa_enquiry_forward_covered(subject uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM staff_notification_attempts t
  WHERE t.forwarding_inquiry_id=subject AND t.routing_snapshot->>'purpose'='enquiry_forward'
    AND coalesce(t.routing_snapshot->>'kind','')<>'followup'
    AND wa_property_destination_covered(subject,t.dispatch_state,t.safe_error,t.routing_snapshot))
$$;

-- The opening job exists even if it has not written an attempt yet. A customer who types three
-- lines in a row must not lose the second line while the first delivery is still in flight.
CREATE FUNCTION wa_enquiry_forward_started(subject uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM ops_jobs WHERE idempotency_key IN
   ('enquiry-forward:whatsapp:'||subject::text,'property-forward:'||subject::text))
$$;

-- The same strict identity, receipt and phone checks as the opening enquiry. The message must be a
-- later, live, identity-verified customer message already associated with this enquiry, and the
-- channel policy must still be armed. Staff and customer phone collisions block the forward.
CREATE FUNCTION wa_enquiry_followup_eligible(subject uuid, trigger_event uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM inquiries i
  JOIN whatsapp_enquiry_events e ON e.id=trigger_event
    AND (e.inquiry_id IS NULL OR e.inquiry_id=i.id)
  JOIN whatsapp_messages m ON m.id=e.message_id AND m.conversation_id=i.conversation_id AND m.contact_id=i.crm_contact_id
  JOIN whatsapp_conversations w ON w.id=i.conversation_id AND w.contact_id=m.contact_id
    AND w.channel_id=e.channel_id AND w.woztell_member_id=e.member_id
  JOIN crm_contacts c ON c.id=m.contact_id
  JOIN whatsapp_inbound_receipts receipt ON receipt.app_id=e.app_id AND receipt.channel_id=e.channel_id
    AND receipt.member_id=e.member_id
    AND ((receipt.event_kind='customer_message' AND receipt.identity_key=e.external_message_id)
      OR (receipt.event_kind='unsupported' AND receipt.normalized_event->>'externalMessageId'=e.external_message_id))
  WHERE i.id=subject AND i.source='whatsapp' AND i.status NOT IN ('closed','resolved','spam')
    AND e.id<>i.intake_message_id
    AND e.origin='live_webhook' AND e.kind='customer_message' AND e.timing='fresh'
    AND e.identity_quality='provider_id' AND e.capture_mode IN ('active','observe')
    AND e.processing_state<>'suppressed' AND NOT e.association_review
    AND e.occurred_at BETWEEN e.received_at-interval '15 minutes' AND e.received_at+interval '1 minute'
    AND m.direction::text='inbound' AND m.channel_id=e.channel_id AND m.woztell_member_id=e.member_id
    AND receipt.normalized_event->>'text' IS NOT DISTINCT FROM m.text
    AND receipt.provider='woztell' AND receipt.origin='live_webhook'
    AND receipt.body_digest~'^[a-f0-9]{64}$'
    AND receipt.projection_state IN ('projected','pending') AND receipt.block_reason IS NULL
    AND enquiry_forwarding_is_enabled(e.channel_id)
    AND (wa_enquiry_forward_covered(subject) OR wa_enquiry_forward_started(subject))
    AND NOT EXISTS(SELECT 1 FROM enquiry_notification_recipients r WHERE r.phone IN (
        enquiry_notification_phone(e.member_id),enquiry_notification_phone(c.normalized_phone),
        enquiry_notification_phone(c.phone))
      OR (r.channel_id=e.channel_id AND r.destination_reference=e.member_id))
    AND NOT EXISTS(SELECT 1 FROM staff_users s WHERE s.active AND ARRAY[
        enquiry_notification_phone(e.member_id),enquiry_notification_phone(c.normalized_phone),
        enquiry_notification_phone(c.phone)] && ARRAY[
        enquiry_notification_phone(s.phone),enquiry_notification_phone(s.whatsapp)])
    AND NOT EXISTS(SELECT 1 FROM staff_notification_internal_events x
      WHERE x.channel_id=e.channel_id AND x.member_id=e.member_id)
 )$$;

-- Batch keys are per claim and stable across retries. A failed batch releases only the events that
-- never produced an attempt; a claimed batch with attempts is retried as-is.
CREATE FUNCTION wa_claim_enquiry_followup_batch(subject uuid, trigger_event uuid, claim text,
  cutoff timestamptz) RETURNS TABLE(batch_key text, rate_limited boolean, event_ids uuid[])
LANGUAGE plpgsql AS $$
DECLARE existing text; recent integer;
BEGIN
 PERFORM 1 FROM whatsapp_enquiry_followup_events fe
  WHERE fe.inquiry_id=subject AND fe.event_id=trigger_event FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT fe.batch_key INTO existing FROM whatsapp_enquiry_followup_events fe
  WHERE fe.inquiry_id=subject AND fe.event_id=trigger_event;
 IF existing IS NOT NULL THEN
  RETURN QUERY SELECT existing,false,array_agg(fe.event_id ORDER BY fe.received_at,fe.event_id)
    FROM whatsapp_enquiry_followup_events fe WHERE fe.inquiry_id=subject AND fe.batch_key=existing;
  RETURN;
 END IF;
 SELECT count(DISTINCT fe.batch_key)::int INTO recent FROM whatsapp_enquiry_followup_events fe
  WHERE fe.inquiry_id=subject AND fe.batch_key IS NOT NULL
    AND fe.batch_key NOT LIKE 'rate_limited:%' AND fe.created_at>now()-interval '24 hours';
 IF recent>=20 THEN
  UPDATE whatsapp_enquiry_followup_events fe SET batch_key='rate_limited:'||claim
   WHERE fe.inquiry_id=subject AND fe.batch_key IS NULL AND fe.received_at<=cutoff;
  RETURN QUERY SELECT 'rate_limited'::text,true,ARRAY[]::uuid[];
  RETURN;
 END IF;
 UPDATE whatsapp_enquiry_followup_events fe SET batch_key=claim
  WHERE fe.inquiry_id=subject AND fe.batch_key IS NULL AND fe.received_at<=cutoff;
 RETURN QUERY SELECT claim,false,array_agg(fe.event_id ORDER BY fe.received_at,fe.event_id)
  FROM whatsapp_enquiry_followup_events fe WHERE fe.inquiry_id=subject AND fe.batch_key=claim;
END $$;

-- Insert a pending follow-up and queue one coalescing job per enquiry. A burst of messages inside
-- the window becomes one notification; the next window is queued by the settle trigger.
CREATE FUNCTION wa_queue_enquiry_followup(subject uuid, trigger_event uuid) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM inquiries WHERE id=subject FOR UPDATE;
 IF NOT FOUND OR NOT wa_enquiry_followup_eligible(subject,trigger_event) THEN RETURN false; END IF;
 INSERT INTO whatsapp_enquiry_followup_events(event_id,inquiry_id,property_id,received_at)
 SELECT e.id,subject,i.property_id,e.received_at
 FROM whatsapp_enquiry_events e JOIN inquiries i ON i.id=subject WHERE e.id=trigger_event
 ON CONFLICT(event_id,inquiry_id) DO NOTHING;
 IF EXISTS(SELECT 1 FROM ops_jobs WHERE idempotency_key LIKE 'followup-forward:'||subject::text||':%'
   AND status IN ('queued','running')) THEN RETURN false; END IF;
 INSERT INTO ops_jobs(job_type,payload_version,payload,status,max_attempts,run_after,idempotency_key)
 VALUES('woztell.enquiry.forward',3,jsonb_build_object('source','whatsapp','subjectId',subject,
   'triggerEventId',trigger_event,'followup',true),'queued',3,now()+interval '45 seconds',
   'followup-forward:'||subject::text||':'||trigger_event::text)
 ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN true;
END $$;

-- An unscoped message joins the one open enquiry in the conversation. Anything ambiguous keeps the
-- existing review path: no fabricated association and no notification.
CREATE FUNCTION wa_associate_enquiry_followup(trigger_event uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE e whatsapp_enquiry_events; m whatsapp_messages; candidates uuid[]; picked uuid;
BEGIN
 SELECT * INTO e FROM whatsapp_enquiry_events WHERE id=trigger_event FOR UPDATE;
 IF NOT FOUND OR e.origin<>'live_webhook' OR e.kind<>'customer_message'
   OR e.capture_mode NOT IN ('active','observe') OR e.processing_state='suppressed'
   OR e.inquiry_id IS NOT NULL OR e.association_review THEN RETURN NULL; END IF;
 SELECT * INTO m FROM whatsapp_messages WHERE id=e.message_id;
 IF NOT FOUND OR m.direction::text<>'inbound' OR m.channel_id<>e.channel_id
   OR m.woztell_member_id<>e.member_id OR m.contact_id IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM whatsapp_conversations WHERE id=m.conversation_id AND contact_id=m.contact_id
   AND channel_id=e.channel_id AND woztell_member_id=e.member_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT array_agg(id) INTO candidates FROM inquiries
  WHERE source='whatsapp' AND conversation_id=m.conversation_id
    AND status NOT IN ('closed','resolved','spam');
 IF cardinality(candidates)<>1 THEN RETURN NULL; END IF;
 picked:=candidates[1];
 IF NOT (wa_enquiry_forward_covered(picked) OR wa_enquiry_forward_started(picked)) THEN RETURN NULL; END IF;
 IF NOT wa_enquiry_followup_eligible(picked,e.id) THEN RETURN NULL; END IF;
 INSERT INTO whatsapp_enquiry_messages(message_id,event_id,inquiry_id,association_review)
 VALUES(m.id,e.id,picked,false)
 ON CONFLICT(message_id) DO UPDATE SET inquiry_id=EXCLUDED.inquiry_id,association_review=false
  WHERE whatsapp_enquiry_messages.inquiry_id IS NULL;
 -- Queue before publishing the association: the intake trigger checks this table and must not
 -- enqueue the legacy opening job for a message that is already a follow-up.
 PERFORM wa_queue_enquiry_followup(picked,e.id);
 UPDATE whatsapp_enquiry_events SET inquiry_id=picked,association_review=false WHERE id=e.id;
 RETURN picked;
END $$;

-- A follow-up already queues its own job. Publishing its association must not also re-enqueue the
-- legacy opening job, which would hand the enquiry to the older sender.
CREATE OR REPLACE FUNCTION enquiry_forwarding_intake_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='crm_leads' THEN
   IF NEW.source='website' THEN PERFORM enquiry_enqueue_forward('website',NEW.id); END IF;
 ELSIF NEW.inquiry_id IS NOT NULL AND NEW.inquiry_id IS DISTINCT FROM OLD.inquiry_id
   AND NOT EXISTS(SELECT 1 FROM whatsapp_property_enquiry_events q WHERE q.inquiry_id=NEW.inquiry_id AND q.event_id=NEW.id)
   AND NOT EXISTS(SELECT 1 FROM whatsapp_enquiry_followup_events f WHERE f.inquiry_id=NEW.inquiry_id AND f.event_id=NEW.id) THEN
   PERFORM enquiry_enqueue_forward('whatsapp',NEW.inquiry_id,NEW.channel_id);
 END IF;
 RETURN NEW;
END $$;

-- A claimed batch that never produced an attempt is released, and the next pending batch is
-- queued exactly once, so a transient job failure cannot strand the customer's message.
CREATE FUNCTION wa_settle_enquiry_followup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject uuid:=(NEW.payload->>'subjectId')::uuid; next_event uuid;
BEGIN
 IF subject IS NULL OR NEW.payload->>'followup'<>'true' THEN RETURN NULL; END IF;
 IF NEW.status='failed' THEN
  UPDATE whatsapp_enquiry_followup_events fe SET batch_key=NULL
   WHERE fe.inquiry_id=subject AND fe.batch_key IS NOT NULL AND fe.batch_key NOT LIKE 'rate_limited:%'
    AND NOT EXISTS(SELECT 1 FROM staff_notification_attempts t
      WHERE t.forwarding_inquiry_id=subject
        AND t.routing_snapshot->>'followupBatchKey'=fe.batch_key);
 END IF;
 SELECT fe.event_id INTO next_event FROM whatsapp_enquiry_followup_events fe
  WHERE fe.inquiry_id=subject AND fe.batch_key IS NULL
  ORDER BY fe.received_at,fe.event_id LIMIT 1;
 IF next_event IS NULL THEN RETURN NULL; END IF;
 INSERT INTO ops_jobs(job_type,payload_version,payload,status,max_attempts,run_after,idempotency_key)
 VALUES('woztell.enquiry.forward',3,jsonb_build_object('source','whatsapp','subjectId',subject,
   'triggerEventId',next_event,'followup',true),'queued',3,now()+interval '45 seconds',
   'followup-forward:'||subject::text||':'||next_event::text||':settle')
 ON CONFLICT(idempotency_key) DO NOTHING;
 RETURN NULL;
END $$;
CREATE TRIGGER wa_settle_enquiry_followup AFTER UPDATE OF status ON ops_jobs FOR EACH ROW
 WHEN (NEW.job_type='woztell.enquiry.forward' AND NEW.payload_version=3
   AND NEW.status IN ('succeeded','failed') AND OLD.status IS DISTINCT FROM NEW.status)
 EXECUTE FUNCTION wa_settle_enquiry_followup();

-- The opening delivery must ignore follow-up attempts when it decides whether anything is missing.
CREATE OR REPLACE FUNCTION wa_property_forward_has_miss(subject uuid, copy_only boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH attempts AS MATERIALIZED (
   SELECT t.forwarding_recipient_id,t.routing_snapshot->>'recipientKind' AS kind,
     t.routing_snapshot->>'reason' AS reason,
     t.dispatch_state<>'queued' AND wa_property_destination_covered(subject,t.dispatch_state,t.safe_error,t.routing_snapshot) AS covered
    FROM staff_notification_attempts t
    WHERE t.forwarding_inquiry_id=subject AND t.routing_snapshot->>'purpose'='enquiry_forward'
      AND coalesce(t.routing_snapshot->>'kind','')<>'followup'
 ) SELECT EXISTS(SELECT 1 FROM enquiry_notification_recipients r WHERE r.recipient_key='copy'
     AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.covered AND a.forwarding_recipient_id=r.id)
     AND wa_property_legacy_phone_attempt(subject,r.staff_id,r.phone) IS NULL)
   OR (NOT copy_only AND (NOT EXISTS(SELECT 1 FROM attempts)
       OR EXISTS(SELECT 1 FROM attempts WHERE kind='sales' OR reason='property_sales_unavailable'))
     AND NOT EXISTS(SELECT 1 FROM attempts WHERE kind='sales' AND covered))
$$;

-- A later message that repeats an already-notified offering is a conversation follow-up, not a new
-- offering. Anything still missing keeps the existing repair path; a first enquiry keeps the v2 path.
CREATE OR REPLACE FUNCTION wa_queue_property_forward(subject uuid, trigger_event uuid,
  reviewer uuid DEFAULT NULL, expected_arm uuid DEFAULT NULL, expected_version integer DEFAULT NULL,
  expected_listing text DEFAULT NULL, expected_recipient uuid DEFAULT NULL,
  expected_property uuid DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql AS $$
 DECLARE evidence record; original_status text; stopped_at timestamptz;
 BEGIN
  PERFORM 1 FROM inquiries WHERE id=subject FOR UPDATE;
  IF reviewer IS NULL
    AND EXISTS(SELECT 1 FROM inquiries i JOIN whatsapp_enquiry_events e ON e.id=trigger_event
      WHERE i.id=subject AND e.id<>i.intake_message_id)
    AND NOT wa_property_forward_has_miss(subject) THEN
    IF wa_queue_enquiry_followup(subject,trigger_event) THEN RETURN true; END IF;
  END IF;
  SELECT status,CASE WHEN status='cancelled' THEN updated_at END INTO original_status,stopped_at
  FROM ops_jobs WHERE idempotency_key='enquiry-forward:whatsapp:'||subject FOR NO KEY UPDATE;
  IF EXISTS(SELECT 1 FROM whatsapp_property_forward_requests WHERE inquiry_id=subject) THEN
    IF reviewer IS NOT NULL THEN RETURN false; END IF;
    RETURN wa_recover_property_forward(subject,trigger_event);
  END IF;
  SELECT * INTO evidence FROM wa_property_forward_evidence(subject,trigger_event);
  IF NOT FOUND THEN RETURN false; END IF;
  IF reviewer IS NULL THEN
    IF NOT evidence.automatic OR (stopped_at IS NOT NULL AND evidence.receipt_at<=stopped_at) THEN RETURN false; END IF;
  ELSIF evidence.arm_id IS DISTINCT FROM expected_arm OR evidence.copy_version IS DISTINCT FROM expected_version OR evidence.listing_no IS DISTINCT FROM expected_listing
    OR evidence.copy_id IS DISTINCT FROM expected_recipient OR NOT EXISTS(SELECT 1 FROM inquiries i WHERE i.id=subject AND i.property_id=expected_property)
    OR NOT EXISTS(SELECT 1 FROM whatsapp_enquiry_events e JOIN enquiry_notification_recipients r ON r.id=evidence.copy_id WHERE e.id=trigger_event AND enquiry_info_recipient_allowed(e.app_id,e.channel_id,r.phone))
    OR EXISTS(SELECT 1 FROM enquiry_notification_recipients r WHERE r.id=evidence.copy_id AND wa_property_legacy_phone_attempt(subject,r.staff_id,r.phone) IS NOT NULL)
    OR NOT wa_can_read_enquiry(reviewer,subject)
    OR NOT EXISTS(SELECT 1 FROM staff_roles r WHERE r.staff_user_id=reviewer AND r.role IN ('admin','manager')) THEN RETURN false; END IF;
  IF reviewer IS NOT NULL THEN
    IF original_status IN ('queued','running') OR EXISTS(SELECT 1 FROM staff_notification_attempts
      WHERE forwarding_inquiry_id=subject AND forwarding_recipient_id=evidence.copy_id) THEN RETURN false; END IF;
  ELSIF original_status IS NOT NULL THEN
    -- Only a distinct qualifying customer receipt can follow the original intake job.
    IF NOT EXISTS(SELECT 1 FROM inquiries i JOIN whatsapp_enquiry_events root ON root.message_id=i.intake_message_id AND root.inquiry_id=i.id
      JOIN whatsapp_enquiry_events fresh ON fresh.id=trigger_event AND fresh.id<>root.id AND fresh.received_at>=root.received_at WHERE i.id=subject) THEN RETURN false; END IF;
    IF original_status NOT IN ('queued','running') AND NOT wa_property_forward_has_miss(subject) THEN RETURN false; END IF;
  END IF;
  INSERT INTO whatsapp_property_enquiry_events(inquiry_id,event_id,property_id,link_open_id)
  SELECT id,trigger_event,property_id,evidence.link_open_id FROM inquiries WHERE id=subject ON CONFLICT DO NOTHING;
  INSERT INTO whatsapp_property_forward_requests(inquiry_id,event_id,arm_id,approved_by,approved_recipient,recipient_version,approved_event_id)
  VALUES(subject,trigger_event,evidence.arm_id,reviewer,CASE WHEN reviewer IS NOT NULL THEN evidence.copy_id END,
    CASE WHEN reviewer IS NOT NULL THEN evidence.copy_version END,CASE WHEN reviewer IS NOT NULL THEN trigger_event END) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR original_status IN ('queued','running') THEN RETURN false; END IF;
  RETURN wa_enqueue_property_request(subject);
 END $$;

-- One message per recipient per follow-up batch. The opening enquiry keeps its own index, so it
-- still delivers exactly once per recipient.
DROP INDEX staff_attempts_forward_inquiry_recipient;
CREATE UNIQUE INDEX staff_attempts_forward_inquiry_recipient
 ON staff_notification_attempts(forwarding_inquiry_id,forwarding_recipient_id)
 WHERE forwarding_inquiry_id IS NOT NULL AND forwarding_recipient_id IS NOT NULL
   AND wa_property_attempt_covers(dispatch_state,safe_error,routing_snapshot)
   AND coalesce(routing_snapshot->>'kind','')<>'followup';
CREATE UNIQUE INDEX staff_attempts_followup_inquiry_recipient_batch
 ON staff_notification_attempts(forwarding_inquiry_id,forwarding_recipient_id,
   (routing_snapshot->>'followupBatchKey'))
 WHERE forwarding_inquiry_id IS NOT NULL AND forwarding_recipient_id IS NOT NULL
   AND routing_snapshot->>'kind'='followup'
   AND wa_property_attempt_covers(dispatch_state,safe_error,routing_snapshot);
