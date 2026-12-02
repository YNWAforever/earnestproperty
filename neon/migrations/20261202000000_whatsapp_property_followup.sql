-- One transcript event can identify several offerings. Keep the primary intake pointer for
-- existing inbox/service consumers. Additional offerings share the event through this table.
CREATE TABLE whatsapp_property_enquiry_events (
  inquiry_id uuid NOT NULL REFERENCES inquiries(id),
  event_id uuid NOT NULL REFERENCES whatsapp_enquiry_events(id),
  property_id uuid NOT NULL REFERENCES properties(id),
  link_open_id uuid REFERENCES whatsapp_link_opens(id),
  -- Association holds the conversation lock. This breaks ties between distinct receipts
  -- captured in the same millisecond without ordering them by random provider-event UUID.
  link_order bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY(event_id,property_id), UNIQUE(inquiry_id,event_id)
);
CREATE TABLE whatsapp_property_forward_requests (
  inquiry_id uuid PRIMARY KEY REFERENCES inquiries(id), event_id uuid NOT NULL,
  arm_id uuid NOT NULL REFERENCES enquiry_forwarding_decisions(id),
  approved_by uuid REFERENCES staff_users(id), approved_recipient uuid REFERENCES enquiry_notification_recipients(id),
  -- Keep the reviewed event and approval time when a later live receipt recovers this copy.
  recipient_version integer, approved_event_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((approved_by IS NULL)=(approved_recipient IS NULL) AND (approved_by IS NULL)=(recipient_version IS NULL)
    AND (approved_by IS NULL)=(approved_event_id IS NULL)),
  FOREIGN KEY(inquiry_id,event_id) REFERENCES whatsapp_property_enquiry_events(inquiry_id,event_id),
  FOREIGN KEY(inquiry_id,approved_event_id) REFERENCES whatsapp_property_enquiry_events(inquiry_id,event_id)
);

-- Legacy notification intents use a different attempt key. Serialize their phone
-- reservation on the same enquiry row used by wa_queue_property_forward.
CREATE FUNCTION wa_property_legacy_phone_attempt(subject uuid,staff uuid,phone text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN t.dispatch_state='failed' THEN 'unknown' ELSE t.dispatch_state END
 FROM staff_notification_intents n JOIN staff_notification_attempts t ON t.notification_id=n.id
 WHERE n.inquiry_id=subject AND t.transport='staff_whatsapp' AND (t.dispatch_state IN ('queued','dispatching','accepted','delivered','unknown')
   OR (t.dispatch_state='failed' AND t.safe_error IS DISTINCT FROM 'provider_refused'))
 AND (n.recipient_staff_id=staff OR enquiry_notification_phone(t.destination_reference_snapshot)=phone)
 ORDER BY t.created_at,t.id LIMIT 1
$$;
CREATE FUNCTION wa_check_legacy_property_forward() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject uuid; recipient_staff uuid;
BEGIN
 SELECT i.id,n.recipient_staff_id INTO subject,recipient_staff FROM inquiries i JOIN staff_notification_intents n ON n.inquiry_id=i.id WHERE n.id=NEW.notification_id FOR UPDATE OF i;
 IF EXISTS(SELECT 1 FROM whatsapp_property_forward_requests q
   LEFT JOIN enquiry_notification_recipients r ON r.id=q.approved_recipient
   LEFT JOIN staff_notification_endpoints ep ON ep.id=NEW.endpoint_id
   WHERE q.inquiry_id=subject AND (q.approved_by IS NULL OR r.staff_id=recipient_staff OR r.phone=enquiry_notification_phone(ep.destination_reference))) THEN
   NEW.dispatch_state:='suppressed'; NEW.safe_error:='property_forwarding_owns_phone'; NEW.finished_at:=now();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wa_legacy_property_forward BEFORE INSERT ON staff_notification_attempts FOR EACH ROW
 WHEN (NEW.notification_id IS NOT NULL AND NEW.transport='staff_whatsapp') EXECUTE FUNCTION wa_check_legacy_property_forward();

-- Parse standalone numbers in prose, excluding URL paths, parameters and tracking tokens.
CREATE FUNCTION wa_property_prose(body text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT regexp_replace(body,'(https?://|www[.])[^[:space:]<>，。！？「」『』]+',' ','gi')
$$;
CREATE FUNCTION wa_property_listing_codes(prose text) RETURNS TABLE(listing_no text,deal text) LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT DISTINCT code[1],CASE WHEN code[2] IN ('出售','放售','SALE') THEN 'sale' WHEN code[2] IS NOT NULL THEN 'rent' END
 FROM regexp_matches(upper(regexp_replace(prose,'EPWA[[:space:]]*:[^[:space:]]+',' ','gi')),
   '(?<![A-Z0-9])([A-Z][0-9]{6})(?![A-Z0-9])(?:[[:space:]]*[（(]?(出售|出租|放售|放租|SALE|RENT)[）)]?)?','g') code
$$;

-- A legacy failure without a recorded provider refusal may have reached the phone.
CREATE FUNCTION wa_property_attempt_covers(state text, reason text, snapshot jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT state<>'suppressed' AND (state<>'failed' OR (NOT (snapshot ? 'triggerEventId') AND reason IS DISTINCT FROM 'provider_refused'))
$$;
-- A Sales reservation ceded to an older staff notification follows that notification's
-- live outcome. The frozen staff and phone identify who covered the role before reassignment.
CREATE FUNCTION wa_property_destination_covered(subject uuid, state text, reason text, snapshot jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN state='suppressed' AND reason='legacy_sales_reservation' AND snapshot->>'recipientKind'='sales'
    THEN wa_property_legacy_phone_attempt(subject,(snapshot->>'staffId')::uuid,snapshot->>'recipientPhone') IS NOT NULL
    ELSE wa_property_attempt_covers(state,reason,snapshot) END
$$;
-- Keep v1 reservations and every possibly accepted send unique across both payload versions.
CREATE UNIQUE INDEX staff_attempts_forward_v1_inquiry_recipient ON staff_notification_attempts(forwarding_inquiry_id,forwarding_recipient_id)
 WHERE forwarding_inquiry_id IS NOT NULL AND forwarding_recipient_id IS NOT NULL AND NOT (routing_snapshot ? 'triggerEventId');
DROP INDEX staff_attempts_forward_inquiry_recipient;
CREATE UNIQUE INDEX staff_attempts_forward_inquiry_recipient ON staff_notification_attempts(forwarding_inquiry_id,forwarding_recipient_id)
 WHERE forwarding_inquiry_id IS NOT NULL AND forwarding_recipient_id IS NOT NULL AND wa_property_attempt_covers(dispatch_state,safe_error,routing_snapshot);

-- Re-read the scoped evidence on every dispatch, including when approving an old intake.
CREATE FUNCTION wa_property_references(subject_event uuid)
RETURNS TABLE(property_id uuid,listing_no text,link_open_id uuid) LANGUAGE sql STABLE AS $$
  WITH message AS (SELECT e.id,e.channel_id,wa_property_prose(m.text) AS prose FROM whatsapp_enquiry_events e JOIN whatsapp_messages m ON m.id=e.message_id
    WHERE e.id=subject_event AND m.direction::text='inbound' AND m.channel_id=e.channel_id
    AND m.woztell_member_id=e.member_id AND length(m.text)<=16000
    AND m.text !~* '(staff_ref|requested_staff_id|endpoint_id|routing_node_id)\s*[:=]'),
  refs(id,public_listing_no,link_open_id,requested_staff) AS (
    SELECT p.id,pm.public_listing_no,o.id,o.context_snapshot->>'requestedStaffId' FROM message
    CROSS JOIN LATERAL regexp_matches(message.prose,'EPWA:([^\s]+)','g') token
    JOIN whatsapp_link_opens o ON o.channel_id=message.channel_id
      AND token[1]~'^[A-Za-z0-9_-]{32}$' AND o.reference_hash=encode(digest(token[1],'sha256'),'hex')
    JOIN properties p ON p.id::text=o.context_snapshot->>'propertyId' AND p.status::text='active'
    JOIN property_public_members pm ON pm.property_id=p.id AND pm.public_listing_no=o.context_snapshot->>'publicListingNo'
    WHERE (o.context_snapshot->>'dealType' IS NULL OR o.context_snapshot->>'dealType'=p.deal_type::text)
    UNION ALL
    SELECT p.id,pm.public_listing_no,NULL::uuid,l.resolution->>'requestedStaffId' FROM message JOIN whatsapp_enquiry_reference_links l ON l.event_id=message.id
    JOIN whatsapp_portal_source_scopes scope ON scope.scope_id=l.scope_id AND scope.channel_id=message.channel_id AND scope.enabled AND scope.verified_at<=now()
      AND scope.source=CASE WHEN l.source='28hse' THEN '28hse_agent_540' ELSE 'propertyhk' END
    JOIN mls_source_state s ON s.scope_id=l.scope_id AND s.source=scope.source AND s.external_listing_id=l.external_listing_id
      AND s.property_id=l.property_id AND s.deal_type::text=l.deal_type AND s.source_status='active' AND s.last_accepted_at>=now()-interval '30 days'
    JOIN listing_source_observations obs ON obs.id=s.observation_id AND obs.validation_state='valid'
    JOIN property_source_links publication ON publication.property_id=s.property_id AND publication.source=s.source AND publication.external_listing_id=s.external_listing_id AND publication.deal_type=s.deal_type AND publication.status='active'
    JOIN properties p ON p.id=l.property_id AND p.deal_type::text=l.deal_type AND p.status::text='active'
    JOIN property_public_members pm ON pm.property_id=p.id WHERE l.resolution->>'status'='resolved' AND l.resolution->'reasons'='[]'::jsonb
    UNION ALL
    SELECT choice.id,choice.public_listing_no,NULL::uuid,NULL::text FROM message
    CROSS JOIN LATERAL wa_property_listing_codes(message.prose) code
    CROSS JOIN LATERAL (SELECT ranked.*,count(*) OVER() AS candidates FROM (
      SELECT DISTINCT ON(p.deal_type) p.id,p.status,p.deal_type,pm.public_listing_no
      FROM property_public_members pm JOIN properties p ON p.id=pm.property_id WHERE pm.public_listing_no=code.listing_no
      ORDER BY p.deal_type,CASE WHEN p.source_authority='28hse' THEN 0 ELSE 1 END,p.source_updated_at DESC NULLS LAST,p.last_seen_at DESC NULLS LAST,p.updated_at DESC NULLS LAST,p.created_at DESC,p.id
    ) ranked WHERE ranked.status::text='active' AND (code.deal IS NULL OR ranked.deal_type::text=code.deal)) choice
    WHERE choice.candidates=1
  ), consistent AS (SELECT id FROM refs GROUP BY id HAVING count(DISTINCT lower(requested_staff))<=1)
  SELECT DISTINCT ON(refs.id) refs.id,refs.public_listing_no,refs.link_open_id FROM refs JOIN consistent USING(id)
  ORDER BY refs.id,refs.requested_staff IS NULL,refs.link_open_id
$$;

-- Also used for a historical preview before any write. All paths check the original inbound
-- identity, customer/contact, verified listing and the currently armed policy. The strict
-- table function keeps this per-enquiry lookup out of the enclosing permit query's join plan.
CREATE FUNCTION wa_property_forward_evidence(subject uuid, trigger_event uuid)
RETURNS TABLE(arm_id uuid, automatic boolean, listing_no text, copy_id uuid, copy_version integer, copy_name text, link_open_id uuid, receipt_at timestamptz) LANGUAGE sql STABLE STRICT ROWS 1 AS $$
 SELECT policy.id,coalesce(receipt.enquiry_forwarding_arm_id=policy.id AND e.received_at>=copy.enabled_since,false),
        ref.listing_no,copy.id,copy.version,staff.name_zh,ref.link_open_id,receipt.received_at
 FROM inquiries i JOIN whatsapp_enquiry_events e ON e.id=trigger_event
 JOIN whatsapp_messages m ON m.id=e.message_id AND m.conversation_id=i.conversation_id AND m.contact_id=i.crm_contact_id
 JOIN whatsapp_conversations w ON w.id=i.conversation_id AND w.contact_id=m.contact_id AND w.channel_id=e.channel_id AND w.woztell_member_id=e.member_id
 JOIN crm_contacts c ON c.id=m.contact_id
 JOIN whatsapp_inbound_receipts receipt ON receipt.app_id=e.app_id AND receipt.channel_id=e.channel_id AND receipt.member_id=e.member_id AND ((receipt.event_kind='customer_message' AND receipt.identity_key=e.external_message_id) OR (receipt.event_kind='unsupported' AND receipt.normalized_event->>'externalMessageId'=e.external_message_id))
 JOIN enquiry_forwarding_decisions policy ON policy.id=(enquiry_info_head(e.app_id,e.channel_id,'policy','policy')).id AND policy.decision='armed'
 JOIN enquiry_notification_recipients copy ON copy.recipient_key='copy' AND copy.channel_id=e.channel_id
 JOIN enquiry_forwarding_copy_contact() directory ON directory.staff_id=copy.staff_id AND directory.phone=copy.phone
 JOIN staff_users staff ON staff.id=copy.staff_id AND staff.active
 JOIN wa_property_references(trigger_event) ref ON ref.property_id=i.property_id
 WHERE i.id=subject AND i.source='whatsapp' AND i.status NOT IN ('closed','resolved','spam') AND (i.public_listing_no IS NULL OR i.public_listing_no=ref.listing_no)
 AND (EXISTS(SELECT 1 FROM whatsapp_property_enquiry_events pe WHERE pe.inquiry_id=i.id AND pe.event_id=e.id AND pe.property_id=i.property_id)
      OR (i.intake_message_id=m.id AND e.inquiry_id=i.id AND NOT i.association_review AND NOT e.association_review))
 AND m.direction::text='inbound' AND m.channel_id=e.channel_id AND m.woztell_member_id=e.member_id
 AND e.origin='live_webhook' AND e.kind='customer_message' AND e.timing='fresh' AND e.identity_quality='provider_id' AND e.capture_mode IN ('active','observe') AND e.processing_state<>'suppressed'
 AND e.occurred_at BETWEEN e.received_at-interval '15 minutes' AND e.received_at+interval '1 minute'
 AND receipt.normalized_event->>'text'=m.text AND receipt.event_kind IN ('customer_message','unsupported') AND receipt.provider='woztell' AND receipt.origin='live_webhook' AND receipt.body_digest~'^[a-f0-9]{64}$'
 AND receipt.projection_state IN ('projected','pending') AND receipt.block_reason IS NULL AND enquiry_forwarding_is_enabled(e.channel_id)
 AND NOT EXISTS(SELECT 1 FROM enquiry_notification_recipients r WHERE r.phone IN (enquiry_notification_phone(e.member_id),enquiry_notification_phone(c.normalized_phone),enquiry_notification_phone(c.phone)) OR (r.channel_id=e.channel_id AND r.destination_reference=e.member_id))
 AND NOT EXISTS(SELECT 1 FROM staff_users s WHERE s.active AND ARRAY[enquiry_notification_phone(e.member_id),enquiry_notification_phone(c.normalized_phone),enquiry_notification_phone(c.phone)] && ARRAY[enquiry_notification_phone(s.phone),enquiry_notification_phone(s.whatsapp)])
 AND NOT EXISTS(SELECT 1 FROM staff_notification_internal_events x WHERE x.channel_id=e.channel_id AND x.member_id=e.member_id)
$$;

-- A terminal job can hand off reservations that never reached the provider. A missing
-- Sales contact leaves its reason on the copy attempt, even when Sales had no attempt row.
CREATE FUNCTION wa_property_forward_has_miss(subject uuid, copy_only boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH attempts AS MATERIALIZED (
   SELECT t.forwarding_recipient_id,t.routing_snapshot->>'recipientKind' AS kind,t.routing_snapshot->>'reason' AS reason,
     t.dispatch_state<>'queued' AND wa_property_destination_covered(subject,t.dispatch_state,t.safe_error,t.routing_snapshot) AS covered
   FROM staff_notification_attempts t WHERE t.forwarding_inquiry_id=subject AND t.routing_snapshot->>'purpose'='enquiry_forward'
 ) SELECT EXISTS(SELECT 1 FROM enquiry_notification_recipients r WHERE r.recipient_key='copy'
     AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.covered AND a.forwarding_recipient_id=r.id)
     AND wa_property_legacy_phone_attempt(subject,r.staff_id,r.phone) IS NULL)
   OR (NOT copy_only AND (NOT EXISTS(SELECT 1 FROM attempts) OR EXISTS(SELECT 1 FROM attempts WHERE kind='sales' OR reason='property_sales_unavailable'))
     AND NOT EXISTS(SELECT 1 FROM attempts WHERE kind='sales' AND covered))
$$;

-- Intake and job settlement serialize on the job row. A running worker keeps its lease
-- and payload. Its terminal transition can use receipts already linked while it worked.
CREATE FUNCTION wa_recover_property_forward(subject uuid, candidate_event uuid DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE previous record; evidence record; candidate uuid; job_state text; original_state text;
  stopped_at timestamptz; job_key text:='property-forward:'||subject;
BEGIN
 SELECT status,CASE WHEN status='cancelled' THEN updated_at END INTO job_state,stopped_at
 FROM ops_jobs WHERE idempotency_key=job_key AND job_type='woztell.enquiry.forward' AND payload_version=2 FOR NO KEY UPDATE;
 IF NOT FOUND THEN
   -- The intake caller holds the original job lock until it commits the new receipt.
   IF candidate_event IS NULL THEN RETURN false; END IF;
   SELECT status,CASE WHEN status='cancelled' THEN updated_at END INTO original_state,stopped_at
   FROM ops_jobs WHERE idempotency_key='enquiry-forward:whatsapp:'||subject;
   IF NOT FOUND THEN RETURN false; END IF;
 ELSIF job_state='running' OR (job_state='cancelled' AND candidate_event IS NULL) THEN RETURN false; END IF;
 -- Read the request after acquiring the job lock. Another transaction may have advanced it.
 SELECT q.event_id,q.arm_id,q.approved_recipient,q.recipient_version,e.received_at,pe.link_order INTO previous
 FROM whatsapp_property_forward_requests q JOIN whatsapp_enquiry_events e ON e.id=q.event_id
 JOIN whatsapp_property_enquiry_events pe ON pe.inquiry_id=q.inquiry_id AND pe.event_id=q.event_id
 WHERE q.inquiry_id=subject;
 IF NOT FOUND THEN RETURN false; END IF;
 FOR candidate IN SELECT pe.event_id FROM whatsapp_property_enquiry_events pe
   JOIN whatsapp_enquiry_events e ON e.id=pe.event_id WHERE pe.inquiry_id=subject
   AND (candidate_event IS NULL OR pe.event_id=candidate_event)
   AND (e.received_at,pe.link_order)>(previous.received_at,previous.link_order)
   ORDER BY e.received_at DESC,pe.link_order DESC LOOP
   SELECT f.arm_id INTO evidence FROM wa_property_forward_evidence(subject,candidate) f WHERE f.automatic
     AND (stopped_at IS NULL OR f.receipt_at>stopped_at)
     AND (previous.approved_recipient IS NULL OR (f.arm_id=previous.arm_id AND f.copy_id=previous.approved_recipient AND f.copy_version=previous.recipient_version));
   IF NOT FOUND THEN CONTINUE; END IF;
   IF original_state IN ('queued','running') THEN
     UPDATE whatsapp_property_forward_requests SET event_id=candidate,arm_id=evidence.arm_id,created_at=now() WHERE inquiry_id=subject;
     RETURN false;
   END IF;
   IF job_state='queued' AND previous.arm_id=evidence.arm_id THEN RETURN false; END IF;
   IF NOT wa_property_forward_has_miss(subject,previous.approved_recipient IS NOT NULL) THEN RETURN false; END IF;
   UPDATE staff_notification_attempts SET dispatch_state='suppressed',safe_error='superseded_by_fresh_enquiry',finished_at=now(),updated_at=now()
     WHERE forwarding_inquiry_id=subject AND routing_snapshot->>'triggerEventId'=previous.event_id::text AND dispatch_state='queued';
   UPDATE whatsapp_property_forward_requests SET event_id=candidate,arm_id=evidence.arm_id,
     created_at=CASE WHEN approved_by IS NULL THEN now() ELSE created_at END WHERE inquiry_id=subject;
   IF job_state IS NULL THEN RETURN wa_enqueue_property_request(subject); END IF;
   UPDATE ops_jobs SET payload=jsonb_set(payload,'{triggerEventId}',to_jsonb(candidate)),status='queued',run_after=now(),
     max_attempts=greatest(max_attempts,attempt_count+3),lease_owner=NULL,lease_expires_at=NULL,last_error_code=NULL,last_error_summary=NULL,updated_at=now() WHERE idempotency_key=job_key;
   RETURN true;
 END LOOP;
 RETURN false;
END $$;

CREATE FUNCTION wa_enqueue_property_request(subject uuid) RETURNS boolean LANGUAGE sql AS $$
 WITH queued AS (INSERT INTO ops_jobs(job_type,payload_version,payload,status,max_attempts,run_after,idempotency_key)
   SELECT 'woztell.enquiry.forward',2,jsonb_build_object('source','whatsapp','subjectId',subject,'triggerEventId',q.event_id),'queued',3,now(),'property-forward:'||subject
   FROM whatsapp_property_forward_requests q WHERE q.inquiry_id=subject
   ON CONFLICT(idempotency_key) DO NOTHING RETURNING id)
 SELECT EXISTS(SELECT 1 FROM queued)
$$;
CREATE FUNCTION wa_settle_property_forward() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject uuid:=(NEW.payload->>'subjectId')::uuid;
BEGIN
 IF NEW.payload_version=2 THEN PERFORM wa_recover_property_forward(subject);
 -- Intake already stored the request under the original job lock. Settlement reads it without
 -- taking the enquiry lock, so a concurrent intake can safely wait on this job row.
 ELSIF EXISTS(SELECT 1 FROM whatsapp_property_forward_requests q WHERE q.inquiry_id=subject AND q.approved_by IS NULL)
   AND wa_property_forward_has_miss(subject) THEN PERFORM wa_enqueue_property_request(subject); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER wa_settle_property_forward AFTER UPDATE OF status ON ops_jobs FOR EACH ROW
 WHEN (NEW.job_type='woztell.enquiry.forward' AND NEW.status IN ('succeeded','failed') AND OLD.status IS DISTINCT FROM NEW.status
   AND (NEW.payload_version=2 OR (NEW.payload_version=1 AND NEW.idempotency_key='enquiry-forward:whatsapp:'||(NEW.payload->>'subjectId'))))
 EXECUTE FUNCTION wa_settle_property_forward();

CREATE FUNCTION wa_queue_property_forward(subject uuid, trigger_event uuid, reviewer uuid DEFAULT NULL, expected_arm uuid DEFAULT NULL, expected_version integer DEFAULT NULL, expected_listing text DEFAULT NULL, expected_recipient uuid DEFAULT NULL, expected_property uuid DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE evidence record; original_status text; stopped_at timestamptz;
BEGIN
 PERFORM 1 FROM inquiries WHERE id=subject FOR UPDATE;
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

CREATE VIEW whatsapp_property_forward_sources AS
 SELECT q.inquiry_id,q.event_id,q.approved_by,q.approved_recipient,q.recipient_version,q.created_at,q.arm_id,f.listing_no,f.link_open_id
 FROM whatsapp_property_forward_requests q CROSS JOIN LATERAL wa_property_forward_evidence(q.inquiry_id,q.event_id) f
 WHERE f.arm_id=q.arm_id AND (f.automatic OR q.approved_event_id=q.event_id)
   AND (q.approved_by IS NULL OR (q.approved_recipient=f.copy_id AND q.recipient_version=f.copy_version));

CREATE FUNCTION wa_associate_property_event(trigger_event uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE e whatsapp_enquiry_events; m whatsapp_messages; ref record; matches uuid[]; picked uuid; primary_id uuid; needs_review boolean;
BEGIN
 SELECT * INTO e FROM whatsapp_enquiry_events WHERE id=trigger_event FOR UPDATE;
 IF NOT FOUND OR e.origin<>'live_webhook' OR e.kind<>'customer_message' OR e.capture_mode NOT IN ('active','observe') OR e.processing_state='suppressed' THEN RETURN NULL; END IF;
 SELECT * INTO m FROM whatsapp_messages WHERE id=e.message_id;
 PERFORM 1 FROM whatsapp_conversations WHERE id=m.conversation_id AND contact_id=m.contact_id AND channel_id=e.channel_id AND woztell_member_id=e.member_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 primary_id:=e.inquiry_id;
 needs_review:=EXISTS(SELECT 1 FROM regexp_matches(wa_property_prose(m.text),'EPWA:([^\s]+)','g') token WHERE NOT EXISTS(
    SELECT 1 FROM whatsapp_link_opens o JOIN wa_property_references(e.id) verified ON verified.property_id::text=o.context_snapshot->>'propertyId'
    WHERE o.reference_hash=encode(digest(token[1],'sha256'),'hex') AND o.channel_id=e.channel_id))
    OR EXISTS(SELECT 1 FROM wa_property_listing_codes(wa_property_prose(m.text)) code WHERE NOT EXISTS(SELECT 1 FROM wa_property_references(e.id) verified JOIN properties p ON p.id=verified.property_id WHERE verified.listing_no=code.listing_no AND (code.deal IS NULL OR p.deal_type::text=code.deal)))
    OR EXISTS(SELECT 1 FROM whatsapp_enquiry_reference_links l WHERE l.event_id=e.id AND NOT EXISTS(SELECT 1 FROM wa_property_references(e.id) verified WHERE verified.property_id=l.property_id));
 FOR ref IN SELECT * FROM wa_property_references(e.id) LOOP
   SELECT inquiry_id INTO picked FROM whatsapp_property_enquiry_events WHERE event_id=e.id AND property_id=ref.property_id;
   IF NOT FOUND THEN
     SELECT array_agg(id) INTO matches FROM inquiries WHERE source='whatsapp' AND conversation_id=m.conversation_id AND property_id=ref.property_id AND status NOT IN ('closed','resolved','spam');
     IF cardinality(matches)>1 THEN needs_review:=true; CONTINUE; END IF;
     picked:=matches[1];
     IF picked IS NULL THEN
       INSERT INTO inquiries(source,name,crm_contact_id,conversation_id,intake_message_id,property_id,public_listing_no,entry_point_type,placement_source,attribution_method,link_open_id,tracking_link_id,requested_staff_id,customer_message_at,webhook_received_at,service_state,association_review,effects_eligible,activation_id)
       SELECT 'whatsapp',c.name,c.id,m.conversation_id,CASE WHEN primary_id IS NULL THEN m.id END,ref.property_id,ref.listing_no,coalesce(o.context_snapshot->>'entryPointType','reception'),coalesce(o.context_snapshot->>'placementSource',CASE WHEN portal.source='28hse' THEN '28hse' ELSE 'other' END),CASE WHEN o.id IS NULL THEN 'explicit_customer_statement' ELSE 'reference' END,o.id,o.link_id,coalesce((o.context_snapshot->>'requestedStaffId')::uuid,(portal.resolution->>'requestedStaffId')::uuid),e.occurred_at,e.received_at,'unmeasured',false,e.effects_eligible AND portal.source IS NULL,e.activation_id FROM crm_contacts c LEFT JOIN whatsapp_link_opens o ON o.id=ref.link_open_id LEFT JOIN LATERAL (SELECT l.source,l.resolution FROM whatsapp_enquiry_reference_links l WHERE l.event_id=e.id AND l.property_id=ref.property_id AND l.resolution->>'status'='resolved' AND l.resolution->'reasons'='[]'::jsonb ORDER BY (l.resolution->>'requestedStaffId') IS NULL,l.ref_index LIMIT 1) portal ON true WHERE c.id=m.contact_id RETURNING id INTO picked;
     END IF;
     INSERT INTO whatsapp_property_enquiry_events(inquiry_id,event_id,property_id,link_open_id) VALUES(picked,e.id,ref.property_id,ref.link_open_id);
     UPDATE whatsapp_enquiry_reference_links SET inquiry_id=picked,association_review=false WHERE event_id=e.id AND property_id=ref.property_id AND resolution->>'status'='resolved' AND resolution->'reasons'='[]'::jsonb;
   END IF;
   primary_id:=coalesce(primary_id,picked);
   PERFORM wa_queue_property_forward(picked,e.id);
 END LOOP;
 IF primary_id IS NOT NULL AND e.inquiry_id IS NULL THEN
   INSERT INTO whatsapp_enquiry_messages(message_id,event_id,inquiry_id,association_review) VALUES(m.id,e.id,primary_id,coalesce(needs_review,false)) ON CONFLICT DO NOTHING;
   UPDATE whatsapp_enquiry_events SET inquiry_id=primary_id,association_review=coalesce(needs_review,false) WHERE id=e.id;
 END IF;
 IF needs_review THEN UPDATE whatsapp_enquiry_events SET association_review=true WHERE id=e.id; END IF;
 RETURN primary_id;
END $$;

-- A queued property job owns forwarding for its enquiry. Legacy producers continue using
-- the previous intake path whenever no property job exists.
CREATE OR REPLACE FUNCTION enquiry_forwarding_intake_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='crm_leads' THEN
   IF NEW.source='website' THEN PERFORM enquiry_enqueue_forward('website',NEW.id); END IF;
 ELSIF NEW.inquiry_id IS NOT NULL AND NEW.inquiry_id IS DISTINCT FROM OLD.inquiry_id
   AND NOT EXISTS(SELECT 1 FROM whatsapp_property_enquiry_events q WHERE q.inquiry_id=NEW.inquiry_id AND q.event_id=NEW.id) THEN
   PERFORM enquiry_enqueue_forward('whatsapp',NEW.inquiry_id,NEW.channel_id);
 END IF;
 RETURN NEW;
END $$;

-- Record the existing portal interpreter's evidence before resolving all offerings by
-- property. This also allows links from two portals to reuse the same open enquiry.
CREATE FUNCTION wa_associate_property_portal(trigger_event uuid,receipt uuid,p_interpretation uuid,refs jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE primary_id uuid; conversation uuid;
BEGIN
 SELECT m.conversation_id INTO conversation FROM whatsapp_enquiry_events e JOIN whatsapp_messages m ON m.id=e.message_id
 JOIN whatsapp_inbound_receipts r ON r.id=receipt AND r.channel_id=e.channel_id AND r.member_id=e.member_id AND r.app_id=e.app_id AND r.identity_key=e.external_message_id
 JOIN whatsapp_portal_interpretations pi ON pi.id=p_interpretation AND pi.receipt_id=r.id
 WHERE e.id=trigger_event AND e.origin='live_webhook' AND e.kind='customer_message' AND m.direction::text='inbound' AND m.woztell_member_id=e.member_id AND m.channel_id=e.channel_id FOR UPDATE OF e;
 IF NOT FOUND OR jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs) NOT BETWEEN 1 AND 1000 THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM whatsapp_enquiry_reference_links WHERE event_id=trigger_event) THEN
    RETURN wa_associate_property_event(trigger_event);
 END IF;
 BEGIN
   INSERT INTO whatsapp_enquiry_reference_links(event_id,ref_index,receipt_id,interpretation_id,conversation_id,reference_key,source,scope_id,external_listing_id,deal_type,property_id,association_review,resolution)
   SELECT trigger_event,ordinality-1,receipt,p_interpretation,conversation,item->>'referenceKey',item->>'source',item->>'scopeId',item->>'externalListingId',item->>'dealType',(item->>'propertyId')::uuid,true,item
   FROM jsonb_array_elements(refs) WITH ORDINALITY AS items(item,ordinality);
   primary_id:=wa_associate_property_event(trigger_event);
   IF primary_id IS NOT NULL THEN RETURN primary_id; END IF;
   RAISE EXCEPTION USING ERRCODE='PWR01',MESSAGE='no verified offering';
 EXCEPTION WHEN SQLSTATE 'PWR01' THEN
   RETURN wa_associate_no_link(trigger_event,receipt,p_interpretation,refs);
 END;
END $$;
