-- Additional phone cards are lead sources, not notification senders. Enquiries from a registered,
-- enabled card channel are forwarded by the company line, which already has the armed policy, the
-- provider proof and the verified copy recipient. A card channel therefore reuses the primary
-- channel's policy arm; it never needs its own template approval.
--
-- The customer's message still carries its own channel (receipt, conversation, enquiry, link open).
-- Only the notification target stays the company channel.

-- Policy lookups fall back to the primary channel's armed policy when the channel is a registered,
-- enabled source and has no policy row of its own. Identity decisions (recipient phone, sender
-- member, receipt review) are never shared across channels.
CREATE OR REPLACE FUNCTION enquiry_info_head(app text,channel text,kind text,key text)
RETURNS enquiry_forwarding_decisions LANGUAGE sql STABLE AS $$
 SELECT * FROM enquiry_forwarding_decisions d
 WHERE d.app_id=app AND d.subject_kind=kind AND d.subject_key=key
   AND (d.channel_id=channel
     OR (kind='policy' AND key='policy'
       AND d.channel_id=(SELECT c.channel_id FROM whatsapp_channels c WHERE c.is_primary AND c.app_id=app LIMIT 1)
       AND EXISTS(SELECT 1 FROM whatsapp_channels s WHERE s.channel_id=channel AND s.app_id=app AND s.enabled)
       AND NOT EXISTS(SELECT 1 FROM enquiry_forwarding_decisions x
         WHERE x.app_id=app AND x.channel_id=channel AND x.subject_kind=kind AND x.subject_key=key)))
 ORDER BY d.revision DESC LIMIT 1
$$;

-- The latest armed policy: the channel's own when it has one (a later disarm still leaves the
-- historical arm usable for receipts already admitted under it), else the primary channel's arm for
-- a registered, enabled card channel that has no policy row of its own.
CREATE OR REPLACE FUNCTION enquiry_info_latest_arm(app text,channel text) RETURNS uuid
LANGUAGE sql STABLE AS $$
 WITH scoped AS (
  SELECT d.id,d.revision,0 AS source_rank FROM enquiry_forwarding_decisions d
   WHERE d.app_id=app AND d.channel_id=channel AND d.subject_kind='policy' AND d.subject_key='policy'
     AND d.decision='armed'
  UNION ALL
  SELECT d.id,d.revision,1 FROM enquiry_forwarding_decisions d
   WHERE d.app_id=app AND d.subject_kind='policy' AND d.subject_key='policy' AND d.decision='armed'
     AND d.channel_id=(SELECT c.channel_id FROM whatsapp_channels c WHERE c.is_primary AND c.app_id=app LIMIT 1)
     AND EXISTS(SELECT 1 FROM whatsapp_channels s WHERE s.channel_id=channel AND s.app_id=app AND s.enabled)
     AND NOT EXISTS(SELECT 1 FROM enquiry_forwarding_decisions x
       WHERE x.app_id=app AND x.channel_id=channel AND x.subject_kind='policy' AND x.subject_key='policy')
 )
 SELECT id FROM scoped ORDER BY source_rank, revision DESC LIMIT 1
$$;

-- A receipt on a card channel may carry the primary channel's arm; its app and source channel still
-- have to match, so a receipt can never borrow another app's or an unregistered channel's policy.
CREATE OR REPLACE FUNCTION enquiry_info_receipt_arm_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.enquiry_forwarding_arm_id IS DISTINCT FROM OLD.enquiry_forwarding_arm_id THEN RAISE EXCEPTION 'ENQUIRY_INFO_RECEIPT_ARM_IMMUTABLE'; END IF;
 IF NEW.enquiry_forwarding_arm_id IS NOT NULL AND (NEW.origin<>'live_webhook' OR NEW.body_digest !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'ENQUIRY_INFO_RECEIPT_ADMISSION_INVALID'; END IF;
 IF NEW.enquiry_forwarding_arm_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM enquiry_forwarding_decisions d
   WHERE d.id=NEW.enquiry_forwarding_arm_id AND d.purpose='enq_forward_info' AND d.subject_kind='policy' AND d.decision='armed'
     AND d.app_id=NEW.app_id
     AND (d.channel_id=NEW.channel_id
       OR (d.channel_id=(SELECT c.channel_id FROM whatsapp_channels c WHERE c.is_primary AND c.app_id=NEW.app_id LIMIT 1)
         AND EXISTS(SELECT 1 FROM whatsapp_channels s WHERE s.channel_id=NEW.channel_id AND s.app_id=NEW.app_id AND s.enabled))))
 THEN RAISE EXCEPTION 'ENQUIRY_INFO_RECEIPT_ARM_SCOPE_MISMATCH'; END IF;
 RETURN NEW;
END $$;

-- Forwarding needs one ready copy recipient and a channel that is either the recipient's channel or
-- a registered, enabled source on the same app. The card channel has no recipients of its own.
CREATE OR REPLACE FUNCTION enquiry_forwarding_is_enabled(channel text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM enquiry_notification_recipients r
  WHERE r.recipient_key='copy' AND r.kind='copy'
    AND EXISTS(SELECT 1 FROM enquiry_forwarding_copy_contact() c WHERE c.staff_id=r.staff_id AND c.phone=r.phone)
    AND r.enabled AND r.retired_at IS NULL AND r.permission_granted AND r.permission_ref IS NOT NULL
    AND r.verification_ref IS NOT NULL AND r.verified_at<=now() AND r.enabled_since<=now()
    AND NULLIF(trim(r.channel_id),'') IS NOT NULL AND NULLIF(trim(r.destination_reference),'') IS NOT NULL
    AND (channel IS NULL OR r.channel_id=channel
      OR EXISTS(SELECT 1 FROM whatsapp_channels s JOIN whatsapp_channels own ON own.channel_id=r.channel_id
        WHERE s.channel_id=channel AND s.app_id=own.app_id AND s.enabled)))
$$;

-- A held card-channel receipt relates to the primary arm, so the related-scope check accepts the
-- primary policy for a registered, enabled source channel (identity decisions stay per channel).
CREATE OR REPLACE FUNCTION enquiry_info_decision_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous enquiry_forwarding_decisions; related enquiry_forwarding_decisions; current_member enquiry_forwarding_decisions; snapshot jsonb; r whatsapp_inbound_receipts; authority jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('enq-info:policy:'||NEW.app_id||':'||NEW.channel_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('enq-info:subject:'||NEW.app_id||':'||NEW.channel_id||':'||NEW.subject_kind||':'||NEW.subject_key,0));
 previous:=enquiry_info_head(NEW.app_id,NEW.channel_id,NEW.subject_kind,NEW.subject_key);
 IF NEW.revision<>COALESCE(previous.revision,0)+1 OR NEW.previous_decision_id IS DISTINCT FROM previous.id THEN RAISE EXCEPTION 'ENQUIRY_INFO_REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
 IF NEW.authority_kind='staff_session' THEN
  IF NOT EXISTS(SELECT 1 FROM staff_users s JOIN staff_roles reviewer_role ON reviewer_role.staff_user_id=s.id WHERE s.id=NEW.actor_staff_id AND s.active AND reviewer_role.role IN ('admin','manager')) THEN RAISE EXCEPTION 'ENQUIRY_INFO_REVIEWER_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSIF NEW.authority_kind='owner_instruction' THEN
  authority:=NEW.evidence->'ownerInstruction';
  IF NEW.actor_staff_id IS NOT NULL OR jsonb_typeof(authority) IS DISTINCT FROM 'object' OR length(COALESCE(authority->>'goalId','')) NOT BETWEEN 5 AND 160
   OR length(COALESCE(authority->>'sourceReference','')) NOT BETWEEN 3 AND 500 OR COALESCE(authority->>'sourceSha256','') !~ '^[a-f0-9]{64}$'
   OR length(COALESCE(authority->>'statement','')) NOT BETWEEN 3 AND 4000 OR length(COALESCE(authority->>'recorderReference','')) NOT BETWEEN 3 AND 300
   OR authority->>'receivedAt' IS NULL OR (authority->>'receivedAt')::timestamptz>clock_timestamp() THEN RAISE EXCEPTION 'ENQUIRY_INFO_OWNER_AUTHORITY_REQUIRED'; END IF;
  IF NEW.decision IN ('customer_confirmed','released_customer','released_staff','held') THEN RAISE EXCEPTION 'ENQUIRY_INFO_OWNER_IMPORT_SCOPE_INVALID'; END IF;
 ELSIF NEW.authority_kind='system_policy' THEN
  IF NEW.actor_staff_id IS NOT NULL OR NOT COALESCE(((NEW.subject_kind='receipt' AND NEW.decision='held') OR (NEW.subject_kind='sender_member' AND NEW.decision='staff_bound' AND NEW.evidence->>'derived'='true' AND NEW.evidence->'memberEvidence'->>'kind'='accepted_ingress')),false) THEN RAISE EXCEPTION 'ENQUIRY_INFO_SYSTEM_APPROVAL_FORBIDDEN'; END IF;
 END IF;
 IF NEW.subject_kind='policy' AND NEW.decision='armed' THEN
  IF NEW.authority_kind='owner_instruction' AND COALESCE(NEW.evidence->'ownerInstruction'->>'photoSha256','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'ENQUIRY_INFO_OWNER_PHOTO_AUTHORITY_REQUIRED'; END IF;
  IF NEW.authority_kind NOT IN ('staff_session','owner_instruction') OR NOT EXISTS(
   SELECT 1 FROM enquiry_notification_recipients c JOIN audit_logs a ON a.id=(NEW.evidence->>'providerProofAuditId')::uuid
   WHERE c.recipient_key='copy' AND c.enabled AND c.channel_id=NEW.channel_id AND c.version=(NEW.evidence->>'copyVersion')::integer
    AND c.xmin::text::bigint=(txid_current()%4294967296)
    AND a.action='whatsapp.enquiry_forwarding.provider_checked' AND a.created_at>now()-interval '24 hours'
    AND a.metadata->'channel'->>'configuredChannelId'=NEW.channel_id
    AND a.metadata->'infoForwarding'->>'ready'='true' AND a.metadata->'infoForwarding'->>'purpose'='enq_forward_info'
    AND a.metadata->'infoForwarding'->>'appId'=NEW.app_id AND a.metadata->'infoForwarding'->>'channelId'=NEW.channel_id
  ) THEN RAISE EXCEPTION 'ENQUIRY_INFO_ATOMIC_ARM_CONTEXT_REQUIRED'; END IF;
 END IF;
 IF NEW.related_decision_id IS NOT NULL THEN
  SELECT * INTO related FROM enquiry_forwarding_decisions WHERE id=NEW.related_decision_id;
  -- A held receipt on a card channel relates to the primary channel's arm. Identity decisions
  -- keep the same-channel requirement.
  IF NOT FOUND OR related.app_id<>NEW.app_id OR related.purpose<>NEW.purpose
   OR NOT (related.channel_id=NEW.channel_id
     OR (related.subject_kind='policy' AND NEW.subject_kind='receipt' AND related.decision='armed'
       AND related.channel_id=(SELECT c.channel_id FROM whatsapp_channels c WHERE c.is_primary AND c.app_id=NEW.app_id LIMIT 1)
       AND EXISTS(SELECT 1 FROM whatsapp_channels s WHERE s.channel_id=NEW.channel_id AND s.app_id=NEW.app_id AND s.enabled)))
  THEN RAISE EXCEPTION 'ENQUIRY_INFO_RELATED_SCOPE_MISMATCH'; END IF;
 END IF;
 IF NEW.subject_kind='recipient_phone' THEN
  snapshot:=enquiry_info_phone_snapshot(NEW.app_id,NEW.channel_id,NEW.phone);
  IF NEW.decision='approved' AND (NOT (snapshot->>'eligible')::boolean OR NEW.profile_hash IS DISTINCT FROM snapshot->>'profileHash' OR NEW.conflict_hash IS DISTINCT FROM snapshot->>'conflictHash') THEN RAISE EXCEPTION 'ENQUIRY_INFO_IDENTITY_CHANGED' USING ERRCODE='40001'; END IF;
  NEW.profile_hash:=snapshot->>'profileHash'; NEW.conflict_hash:=snapshot->>'conflictHash'; NEW.identity_snapshot:=snapshot->'identitySnapshot';
  IF NEW.staff_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'identitySnapshot'->'recipients') p WHERE p->>'staffId'=NEW.staff_id::text) THEN RAISE EXCEPTION 'ENQUIRY_INFO_STAFF_PHONE_MISMATCH'; END IF;
 ELSIF NEW.subject_kind='sender_member' AND NEW.decision='staff_bound' THEN
  IF related.subject_kind IS DISTINCT FROM 'recipient_phone' OR related.phone IS DISTINCT FROM NEW.phone OR NOT enquiry_info_phone_approval_valid(related.id)
   OR NOT enquiry_info_member_proof_valid(NEW.evidence->'memberEvidence',NEW.app_id,NEW.channel_id,NEW.phone,NEW.member_id) THEN RAISE EXCEPTION 'ENQUIRY_INFO_MEMBER_BINDING_UNPROVED'; END IF;
  IF NEW.staff_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(related.identity_snapshot->'recipients') p WHERE p->>'staffId'=NEW.staff_id::text) THEN RAISE EXCEPTION 'ENQUIRY_INFO_STAFF_PHONE_MISMATCH'; END IF;
  NEW.profile_hash:=related.profile_hash; NEW.conflict_hash:=related.conflict_hash; NEW.identity_snapshot:=related.identity_snapshot;
 ELSIF NEW.subject_kind='sender_member' AND NEW.decision='customer_confirmed' THEN
  IF previous.decision='staff_bound' AND enquiry_info_phone_approval_valid(previous.related_decision_id) THEN RAISE EXCEPTION 'ENQUIRY_INFO_ACTIVE_STAFF_BINDING'; END IF;
 ELSIF NEW.subject_kind='receipt' THEN
  SELECT * INTO r FROM whatsapp_inbound_receipts WHERE id=NEW.receipt_id;
  IF NOT FOUND OR r.app_id<>NEW.app_id OR r.channel_id<>NEW.channel_id OR r.enquiry_forwarding_arm_id IS NULL THEN RAISE EXCEPTION 'ENQUIRY_INFO_RECEIPT_SCOPE_MISMATCH'; END IF;
  NEW.member_id:=r.member_id;
  IF NEW.decision='held' THEN
   IF previous.id IS NOT NULL THEN RAISE EXCEPTION 'ENQUIRY_INFO_RECEIPT_ALREADY_DECIDED'; END IF;
   NEW.related_decision_id:=r.enquiry_forwarding_arm_id;
  ELSE
   current_member:=enquiry_info_head(NEW.app_id,NEW.channel_id,'sender_member',r.member_id);
   IF previous.decision IS DISTINCT FROM 'held' OR NEW.related_decision_id IS DISTINCT FROM current_member.id
    OR (NEW.decision='released_staff' AND (current_member.decision IS DISTINCT FROM 'staff_bound' OR NOT enquiry_info_phone_approval_valid(current_member.related_decision_id)))
    OR (NEW.decision='released_customer' AND current_member.decision IS DISTINCT FROM 'customer_confirmed') THEN RAISE EXCEPTION 'ENQUIRY_INFO_RELEASE_REVIEW_REQUIRED'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
