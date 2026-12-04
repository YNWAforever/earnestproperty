import "@tanstack/react-start/server-only";
import { queryRows } from "../neon/db.server.ts";
import { LEAD_COPY_STAFF_ID } from "../neon/lead-default-assignee.js";
import { dispatchStatus, listingDetails } from "./dispatch-details.ts";

/** Only compare attempts from the same intake and delivery path. A timeout may still have sent. */
export async function receptionStatus(attemptId: string, query = queryRows) {
  const rows = await query(
    `SELECT DISTINCT ON (CASE WHEN a.routing_snapshot->>'recipientKind'='sales' THEN 'sales' ELSE a.id::text END)
     CASE WHEN a.safe_error='legacy_sales_reservation' THEN coalesce(wa_property_legacy_phone_attempt(a.forwarding_inquiry_id,
       (a.routing_snapshot->>'staffId')::uuid,a.routing_snapshot->>'recipientPhone'),'suppressed') ELSE a.dispatch_state END AS dispatch_state,
     coalesce(a.routing_snapshot->>'recipientKind',CASE WHEN l.enquiry_routing_context->>'scope'='estate' THEN 'manager' END) AS kind,
    COALESCE(NULLIF(s.name_zh,''),s.name_en) AS staff_name,
    owner.id AS owner_id,coalesce(nullif(owner.name_zh,''),owner.name_en) AS owner_name
    FROM staff_notification_attempts copy
    LEFT JOIN crm_leads l ON l.id=copy.lead_id
    LEFT JOIN inquiries i ON i.id=copy.forwarding_inquiry_id
    LEFT JOIN whatsapp_conversations w ON w.id=i.conversation_id
    LEFT JOIN staff_users owner ON owner.id=coalesce(l.assigned_agent_id,i.enquiry_owner_staff_id,i.assigned_agent_id,w.confirmed_staff_id)
    LEFT JOIN staff_notification_attempts a ON a.id<>copy.id AND (
      (copy.routing_snapshot->>'purpose'='enquiry_forward' AND a.routing_snapshot->>'purpose'='enquiry_forward'
        AND (a.lead_id=copy.lead_id OR a.forwarding_inquiry_id=copy.forwarding_inquiry_id)
        AND a.routing_snapshot->>'recipientKind' IN ('manager','sales')
        AND (coalesce(copy.routing_snapshot->>'kind','')<>'followup'
          OR a.routing_snapshot->>'followupBatchKey'=copy.routing_snapshot->>'followupBatchKey')) OR
      (copy.attempt_key LIKE 'website-phone:%' AND a.lead_id=copy.lead_id AND a.attempt_key LIKE 'website-phone:%'
        AND split_part(a.attempt_key,':',3)<>$2))
    LEFT JOIN staff_users s ON s.id::text=COALESCE(a.routing_snapshot->>'staffId',split_part(a.attempt_key,':',3))
    WHERE copy.id=$1::uuid
    ORDER BY CASE WHEN a.routing_snapshot->>'recipientKind'='sales' THEN 'sales' ELSE a.id::text END,a.created_at DESC,a.id DESC`,
    [attemptId, LEAD_COPY_STAFF_ID],
  );
  const owner = rows[0];
  const assignment = owner?.owner_id
    ? `系統跟進人：${String(owner.owner_name || "已指派同事")}`
    : "";
  return [assignment, dispatchStatus(rows.filter((row) => row.dispatch_state))]
    .filter(Boolean)
    .join(" · ");
}

/** The link identifies an attempt. Its recipient must independently authenticate on every read. */
export async function readDispatchDetail(attemptId: string, staffId: string, query = queryRows) {
  const [row] = await query(
    `SELECT t.routing_snapshot->>'recipientKind'='copy' OR ep.staff_id=$3::uuid AS is_copy,
      t.routing_snapshot->>'listingDetails' AS listing_details,
      coalesce(t.routing_snapshot->>'propertyNo',i.public_listing_no,pm.public_listing_no,p.listing_no) AS listing_no,
      p.title_zh,coalesce(e.name_zh,form_estate.name_zh) AS estate_name,p.saleable_area,p.gross_area,p.deal_type,p.price,p.rent,
      CASE WHEN t.routing_snapshot->>'kind'='followup' THEN t.routing_snapshot->>'followupText'
        WHEN i.source='whatsapp' THEN m.text ELSE i.message END AS customer_message
    FROM staff_notification_attempts t
    LEFT JOIN enquiry_notification_recipients r ON r.id=t.forwarding_recipient_id AND r.enabled AND r.retired_at IS NULL AND r.permission_granted
    LEFT JOIN staff_notification_endpoints ep ON ep.id=t.endpoint_id AND ep.enabled AND ep.retired_at IS NULL AND ep.permission_granted
    JOIN LATERAL (SELECT i.* FROM inquiries i WHERE
      (i.source='whatsapp' AND i.id=t.forwarding_inquiry_id) OR (i.source='website' AND i.crm_lead_id=t.lead_id)
      ORDER BY i.created_at,i.id LIMIT 1) i ON true
    LEFT JOIN whatsapp_conversations w ON w.id=i.conversation_id
    LEFT JOIN whatsapp_property_enquiry_events pe ON pe.inquiry_id=i.id AND pe.event_id=(t.routing_snapshot->>'triggerEventId')::uuid
    LEFT JOIN whatsapp_enquiry_events event ON event.id=pe.event_id
    LEFT JOIN whatsapp_messages m ON m.id=CASE WHEN t.routing_snapshot ? 'triggerEventId' THEN event.message_id ELSE i.intake_message_id END
      AND m.direction='inbound' AND m.conversation_id=w.id
      AND m.channel_id=w.channel_id AND m.woztell_member_id=w.woztell_member_id
    LEFT JOIN properties p ON p.id=CASE WHEN t.routing_snapshot->>'purpose'='enquiry_forward' THEN (t.routing_snapshot->>'propertyId')::uuid ELSE i.property_id END
    LEFT JOIN property_public_members pm ON pm.property_id=p.id LEFT JOIN estates e ON e.id=p.estate_id
    LEFT JOIN crm_leads l ON l.id=t.lead_id
    LEFT JOIN estates form_estate ON l.property_id IS NULL AND form_estate.slug=l.enquiry_routing_context->>'requestedEstateSlug'
    WHERE t.id=$1::uuid AND t.transport='staff_whatsapp' AND t.dispatch_state IN ('dispatching','accepted','delivered','unknown') AND (
      (t.routing_snapshot->>'purpose'='enquiry_forward' AND r.staff_id=$2::uuid AND t.routing_snapshot->>'staffId'=r.staff_id::text
        AND r.destination_reference=t.destination_reference_snapshot AND r.phone=t.routing_snapshot->>'recipientPhone'
         AND r.channel_id=t.channel_id_snapshot AND r.version=t.recipient_version) OR
      (t.attempt_key='website-phone:'||t.lead_id::text||':'||$2::text AND ep.staff_id=$2::uuid AND ep.transport='website_lead_phone'
        AND ep.version=t.endpoint_version AND ep.channel_id=t.channel_id_snapshot AND ep.destination_reference=t.destination_reference_snapshot))`,
    [attemptId, staffId, LEAD_COPY_STAFF_ID],
  );
  if (!row) throw new Response("此查詢只供指定收件同事查看。", { status: 404 });
  return {
    message: String(row.customer_message ?? ""),
    listing: [row.listing_no, row.listing_details ?? listingDetails(row)]
      .filter(Boolean)
      .join(" · "),
    status: row.is_copy ? await receptionStatus(attemptId, query) : "",
  };
}
