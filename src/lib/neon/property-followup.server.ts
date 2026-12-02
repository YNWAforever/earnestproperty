import "@tanstack/react-start/server-only";
import { wakeAfterCommit } from "../control-plane/job-wake.server.ts";
import { queryRows } from "./db.server";

/** Preview is read-only. Approval repeats these checks inside the queue transaction. */
export async function previewPropertyFollowup(inquiryId: string, actorId: string) {
  const [row] = await queryRows(
    `SELECT i.public_listing_no, c.name_zh, f.event_id, i.property_id, r.id AS recipient_id, f.arm_id, f.copy_version, f.listing_no,
    CASE WHEN a.dispatch_state='dispatching' AND NOT EXISTS(SELECT 1 FROM ops_jobs owner WHERE owner.id=a.job_id AND owner.status='running' AND owner.lease_expires_at>clock_timestamp()) THEN 'unknown'
      ELSE coalesce(a.dispatch_state,wa_property_legacy_phone_attempt(i.id,r.staff_id,r.phone)) END AS dispatch_state,
    CASE WHEN a.property_attempt OR (a.dispatch_state='queued' AND job.status IN ('queued','running') AND original.status IN ('succeeded','failed','cancelled')) THEN job.status
      WHEN NOT a.property_attempt THEN original.status END AS attempt_job_status,
    a.safe_error, q.inquiry_id IS NOT NULL AS requested, coalesce(job.status,original.status) AS job_status, original.status IN ('queued','running') AS pending
    FROM inquiries i JOIN enquiry_notification_recipients r ON r.recipient_key='copy' JOIN staff_users c ON c.id=r.staff_id
    LEFT JOIN whatsapp_property_forward_requests q ON q.inquiry_id=i.id
    LEFT JOIN ops_jobs job ON job.idempotency_key='property-forward:'||q.inquiry_id
    LEFT JOIN ops_jobs original ON original.idempotency_key='enquiry-forward:whatsapp:'||i.id
    LEFT JOIN LATERAL (SELECT t.job_id,t.dispatch_state,t.safe_error,t.routing_snapshot ? 'triggerEventId' AS property_attempt FROM staff_notification_attempts t
      WHERE t.forwarding_inquiry_id=i.id AND t.forwarding_recipient_id=r.id
        AND (t.dispatch_state NOT IN ('suppressed','failed') OR q.inquiry_id IS NULL OR t.routing_snapshot->>'triggerEventId'=q.event_id::text
          OR (t.dispatch_state='failed' AND wa_property_attempt_covers(t.dispatch_state,t.safe_error,t.routing_snapshot)))
      ORDER BY (t.dispatch_state NOT IN ('suppressed','failed')) DESC,t.created_at DESC,t.id LIMIT 1) a ON true
    LEFT JOIN LATERAL (
      SELECT e.id AS event_id, evidence.* FROM (
        SELECT ev.id FROM whatsapp_enquiry_events ev WHERE ev.message_id=i.intake_message_id AND ev.inquiry_id=i.id
        UNION SELECT pe.event_id FROM whatsapp_property_enquiry_events pe WHERE pe.inquiry_id=i.id
      ) candidate JOIN whatsapp_enquiry_events e ON e.id=candidate.id
      CROSS JOIN LATERAL wa_property_forward_evidence(i.id,e.id) evidence
      WHERE enquiry_info_recipient_allowed(e.app_id,e.channel_id,r.phone)
      ORDER BY e.received_at,e.id LIMIT 1
    ) f ON true
    WHERE i.id=$1::uuid AND i.source='whatsapp' AND i.property_id IS NOT NULL
      AND wa_can_read_enquiry($2::uuid,i.id)
      AND EXISTS(SELECT 1 FROM staff_roles role WHERE role.staff_user_id=$2::uuid AND role.role IN ('admin','manager'))`,
    [inquiryId, actorId],
  );
  const listing = String(row?.listing_no ?? row?.public_listing_no ?? "");
  const target =
    row?.arm_id && !row?.requested && !row?.pending && !row?.dispatch_state
      ? {
          eventId: String(row.event_id),
          recipientId: String(row.recipient_id),
          propertyId: String(row.property_id),
          armId: String(row.arm_id),
          version: Number(row.copy_version),
          listing,
        }
      : null;
  const jobStates: Record<string, string> = {
    queued: "queued",
    running: "queued",
    failed: "failed",
    cancelled: "cancelled",
    succeeded: "unsent",
  };
  const attemptState =
    row?.dispatch_state === "queued" && row.attempt_job_status
      ? jobStates[String(row.attempt_job_status)]
      : row?.dispatch_state;
  return {
    listing,
    recipient: String(row?.name_zh ?? ""),
    target,
    state: attemptState
      ? String(attemptState)
      : row?.requested
        ? (jobStates[String(row.job_status)] ?? "unavailable")
        : row?.pending
          ? "queued"
          : target
            ? "ready"
            : "unavailable",
    reason: row?.safe_error ? String(row.safe_error) : null,
  };
}
export async function approvePropertyFollowup(
  inquiryId: string,
  actor: string,
  target: {
    eventId: string;
    armId: string;
    version: number;
    listing: string;
    recipientId: string;
    propertyId: string;
  },
) {
  const [row] = await queryRows(
    "SELECT wa_queue_property_forward($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::uuid,$8::uuid) AS queued",
    [
      inquiryId,
      target.eventId,
      actor,
      target.armId,
      target.version,
      target.listing,
      target.recipientId,
      target.propertyId,
    ],
  );
  if (row?.queued !== true) return false;
  wakeAfterCommit("service");
  return true;
}
