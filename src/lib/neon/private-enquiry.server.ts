import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { normalizePhone, PHONE_LOCK_PREFIX, phoneMatchSql } from "../phone.js";
import {
  privateListingSearchSchema,
  privateEnquirySchema,
  type PrivateEnquiryInput,
  type PrivateEnquiryResult,
  type PrivateListingOption,
} from "./admin-write-schemas.ts";
import type { StaffAccess } from "./auth.server";
import {
  dateOrNull,
  numberOrNull,
  queryRows,
  stringOrEmpty,
  stringOrNull,
  transactionRows,
} from "./db.server";
import { canonicalListingCte } from "./public-listing-query.js";
import type { LeadStage } from "../admin/glossary.ts";
import type {
  PrivateFollowUpCompleteResult,
  PrivateFollowUpPriority,
  PrivateFollowUpRow,
  PrivateFollowUpScheduleResult,
} from "../admin/private-followups.ts";
import { staffPhoneSql } from "./staff-phone-sql.ts";
import { internalTestLeadSql } from "./lead-test-data-sql.ts";
import { notPrivateVoidedSql, staffResultNameSql } from "./private-enquiry-sql.ts";
import { leadVersionSql } from "./lead-version.ts";

export async function recordPrivateEnquiry(
  input: PrivateEnquiryInput,
  actor: StaffAccess,
): Promise<PrivateEnquiryResult> {
  if (!actor?.staffId || !actor.roles.some((role) => ["admin", "manager", "agent"].includes(role)))
    throw new Response("Forbidden", { status: 403 });
  const parsed = privateEnquirySchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid private enquiry", { status: 400 });
  const { requestId, name, channel, listingNo, dealType, note } = parsed.data;
  const phone = normalizePhone(parsed.data.phone);
  const listing = listingNo?.toUpperCase() || null;
  const source = channel === "phone" ? "private_phone" : "private_whatsapp";
  const digest = createHash("sha256")
    .update(JSON.stringify([name, phone, source, listing, dealType, note || null]))
    .digest("hex");
  const privileged = actor.roles.includes("admin") || actor.roles.includes("manager");
  const lock = (key: string) => ({
    statement: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    params: [key],
  });
  const results = await transactionRows([
    lock(`private-enquiry:${actor.staffId}:${requestId.toLowerCase()}`),
    lock(`${PHONE_LOCK_PREFIX}${phone}`),
    {
      statement: `WITH replay AS (
          SELECT id, assigned_agent_id, private_request_hash FROM crm_leads
          WHERE private_recorded_by = $1::uuid AND private_request_id = $2::uuid
          FOR UPDATE
        ), contacts AS MATERIALIZED (
          SELECT c.id, c.assigned_agent_id FROM crm_contacts c
          CROSS JOIN LATERAL (
            SELECT regexp_replace(c.phone, '[[:space:]()+.-]', '', 'g') AS digits
          ) raw_phone
          WHERE ${phoneMatchSql("c.normalized_phone", "$3")}
             OR (c.normalized_phone IS NULL AND ${phoneMatchSql("raw_phone.digits", "$3")})
          ORDER BY c.id FOR UPDATE OF c
        ), open_leads AS (
          SELECT l.id, l.assigned_agent_id, l.created_at, l.quality FROM crm_leads l
          JOIN contacts c ON c.id = l.contact_id
          WHERE l.stage NOT IN ('closed_won', 'closed_lost')
            AND ${notPrivateVoidedSql("l")}
        ), open_lead AS (
          SELECT l.id, l.assigned_agent_id FROM crm_leads l
          JOIN open_leads o ON o.id = l.id
          ORDER BY (l.assigned_agent_id = $1::uuid) DESC NULLS LAST, l.created_at DESC, l.id
          LIMIT 1 FOR UPDATE OF l
        ), listing AS (
          ${canonicalListingCte("current_offerings.public_listing_no = $4", true)}
          SELECT p.id, p.deal_type FROM eligible_groups g JOIN properties p ON p.id = g.id
          WHERE $10::text IS NULL OR p.deal_type::text = $10
        ), decision AS (
          SELECT CASE
            WHEN NOT EXISTS (SELECT 1 FROM staff_users WHERE id = $1::uuid AND active)
              THEN 'restricted'
            WHEN EXISTS (SELECT 1 FROM replay) THEN
              CASE WHEN NOT $5::boolean AND (SELECT assigned_agent_id FROM replay) IS DISTINCT FROM $1::uuid
                THEN 'restricted'
                WHEN (SELECT private_request_hash FROM replay) = $6 THEN 'replayed'
                ELSE 'conflict' END
            WHEN ${staffPhoneSql("$3::text")} THEN 'staff_number'
            WHEN EXISTS (SELECT 1 FROM open_lead) THEN
              CASE WHEN $5 OR (SELECT assigned_agent_id FROM open_lead) = $1::uuid
                THEN 'existing'
                WHEN (SELECT count(*) FROM contacts) = 1
                  AND (SELECT count(*) FROM open_leads) = 1
                  AND (SELECT assigned_agent_id FROM open_lead) IS NOT NULL
                  AND (SELECT quality FROM open_leads LIMIT 1) IS NULL
                  AND NOT EXISTS (
                    SELECT 1 FROM crm_leads l
                    JOIN crm_contacts c ON c.id = l.contact_id
                    WHERE l.id = (SELECT id FROM open_lead) AND ${internalTestLeadSql("l", "c")}
                  ) THEN 'other_owner'
                ELSE 'restricted' END
            WHEN (SELECT count(*) FROM contacts) > 1 THEN 'restricted'
            WHEN NOT $5 AND EXISTS (
              SELECT 1 FROM contacts c WHERE c.assigned_agent_id IS DISTINCT FROM $1::uuid
                AND NOT EXISTS (SELECT 1 FROM crm_leads l WHERE l.contact_id = c.id AND l.assigned_agent_id = $1::uuid)
                AND NOT EXISTS (SELECT 1 FROM whatsapp_conversations w WHERE w.contact_id = c.id AND w.assigned_agent_id = $1::uuid)
            ) THEN 'restricted'
            WHEN $4::text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM listing) THEN 'listing_not_found'
            WHEN (SELECT count(*) FROM listing) > 1 THEN 'choose_deal'
            ELSE 'created' END AS status
        ), new_contact AS (
          INSERT INTO crm_contacts (name, phone, normalized_phone, source, assigned_agent_id)
          SELECT $7, $3, $3, $8, $1::uuid FROM decision
          WHERE status = 'created' AND NOT EXISTS (SELECT 1 FROM contacts)
          RETURNING id
        ), new_lead AS (
          INSERT INTO crm_leads (contact_id, property_id, assigned_agent_id, intent, source, note,
            private_recorded_by, private_request_id, private_request_hash, private_listing_no)
          SELECT COALESCE((SELECT id FROM new_contact), (SELECT id FROM contacts)),
            (SELECT id FROM listing), $1::uuid,
            CASE (SELECT deal_type FROM listing)::text
              WHEN 'rent' THEN 'renter' WHEN 'sale' THEN 'buyer' ELSE 'unknown' END,
            $8, $9, $1::uuid, $2::uuid, $6, $4
          FROM decision WHERE status = 'created'
          RETURNING id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $1::uuid, 'lead.private.record', 'lead', id, jsonb_build_object('source', $8::text)
          FROM new_lead
        )
        SELECT status, CASE status
          WHEN 'created' THEN (SELECT id FROM new_lead)
          WHEN 'existing' THEN (SELECT id FROM open_lead)
          WHEN 'replayed' THEN (SELECT id FROM replay)
        END AS lead_id FROM decision`,
      params: [
        actor.staffId,
        requestId,
        phone,
        listing,
        privileged,
        digest,
        name,
        source,
        note || null,
        dealType ?? null,
      ],
    },
  ]);
  const result = results[2]?.[0];
  const status = result?.status;
  if (status === "created" || status === "existing" || status === "replayed") {
    if (typeof result.lead_id === "string") return { status, leadId: result.lead_id };
  }
  if (
    status === "restricted" ||
    status === "other_owner" ||
    status === "conflict" ||
    status === "staff_number" ||
    status === "choose_deal" ||
    status === "listing_not_found"
  )
    return { status };
  throw new Error("Private enquiry could not be recorded");
}

export async function searchPrivateEnquiryListings(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateListingOption[]> {
  if (
    !actor?.staffId ||
    !actor.roles?.some((role) => role === "admin" || role === "manager" || role === "agent")
  )
    throw new Response("Forbidden", { status: 403 });
  const parsed = privateListingSearchSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid listing search", { status: 400 });
  const rows = await queryRows<{
    public_listing_no: string;
    title: string | null;
    estate_name: string | null;
    deal_type: string;
  }>(
    `${canonicalListingCte("true", true)}
     SELECT g.public_listing_no,
            COALESCE(NULLIF(trim(p.title_zh), ''), NULLIF(trim(p.title_en), '')) AS title,
            COALESCE(NULLIF(trim(e.name_zh), ''), NULLIF(trim(e.name_en), '')) AS estate_name,
            p.deal_type::text AS deal_type
       FROM eligible_groups g
       JOIN properties p ON p.id = g.id
       LEFT JOIN estates e ON e.id = p.estate_id
      WHERE position(lower($1) in lower(g.public_listing_no)) > 0
         OR position(lower($1) in lower(COALESCE(p.title_zh, ''))) > 0
         OR position(lower($1) in lower(COALESCE(p.title_en, ''))) > 0
         OR position(lower($1) in lower(COALESCE(e.name_zh, ''))) > 0
         OR position(lower($1) in lower(COALESCE(e.name_en, ''))) > 0
      ORDER BY CASE WHEN upper(g.public_listing_no) = upper($1) THEN 0
                    WHEN upper(g.public_listing_no) LIKE upper($1) || '%' THEN 1 ELSE 2 END,
               p.source_updated_at DESC NULLS LAST, p.last_seen_at DESC NULLS LAST,
               p.updated_at DESC NULLS LAST, g.public_listing_no, p.deal_type, p.id
      LIMIT 8`,
    [parsed.data.query.trim()],
  );
  return rows.flatMap((row) => {
    const title = row.title?.trim();
    if (!title || (row.deal_type !== "rent" && row.deal_type !== "sale")) return [];
    return [
      {
        publicListingNo: row.public_listing_no,
        title,
        estateName: row.estate_name?.trim() || null,
        dealType: row.deal_type as "rent" | "sale",
      },
    ];
  });
}

export async function getMyPrivateFollowUps(actor: StaffAccess): Promise<PrivateFollowUpRow[]> {
  if (!actor?.staffId || !actor.roles?.includes("agent"))
    throw new Response("Forbidden", { status: 403 });
  const rows = await queryRows<{
    id: string;
    name: string | null;
    phone: string | null;
    stage: string;
    source: string;
    listing_no: string | null;
    property_title: string | null;
    recorder_name: string;
    agent_name: string | null;
    is_reassigned: boolean;
    created_at: string | Date;
    last_touched_at: string | Date;
    next_follow_up_at: string | Date | null;
    priority: string;
    version: string;
  }>(
    `WITH open_private AS (
       SELECT l.id, l.stage, l.source, l.created_at, l.updated_at,
              COALESCE(to_jsonb(l)->>'private_listing_no', p.listing_no) AS listing_no,
              p.title_zh AS property_title,
              c.name, c.phone,
              ${staffResultNameSql("recorder", "Sales")} AS recorder_name,
              ${staffResultNameSql("assignee", "Sales")} AS agent_name,
              l.private_recorded_by,
              ${leadVersionSql("l")} AS version,
              recent.last_activity_at,
              scheduled.next_follow_up_at
         FROM crm_leads l
         LEFT JOIN crm_contacts c ON c.id = l.contact_id
         LEFT JOIN properties p ON p.id = l.property_id
         LEFT JOIN staff_users recorder ON recorder.id = l.private_recorded_by
         LEFT JOIN staff_users assignee ON assignee.id = l.assigned_agent_id
         LEFT JOIN LATERAL (
           SELECT max(activity.created_at) AS last_activity_at
             FROM crm_activities activity WHERE activity.lead_id = l.id
         ) recent ON true
         LEFT JOIN LATERAL (
           SELECT follow_up.due_at AS next_follow_up_at
             FROM crm_activities follow_up
            WHERE follow_up.lead_id = l.id AND follow_up.activity_type = 'follow_up'
              AND follow_up.completed_at IS NULL AND follow_up.due_at IS NOT NULL
            ORDER BY follow_up.created_at DESC, follow_up.id DESC
            LIMIT 1
         ) scheduled ON true
        WHERE l.private_recorded_by IS NOT NULL
          AND l.assigned_agent_id = $1::uuid
          AND l.stage NOT IN ('closed_won', 'closed_lost')
          AND ${notPrivateVoidedSql("l")}
          AND l.quality IS NULL
          AND NOT ${staffPhoneSql("c.phone")}
          AND NOT ${internalTestLeadSql("l", "c")}
     ), classified AS (
       SELECT open_private.*,
              GREATEST(updated_at, COALESCE(last_activity_at, updated_at)) AS last_touched_at,
              CASE
                WHEN next_follow_up_at IS NOT NULL AND next_follow_up_at < now() THEN 'overdue'
                WHEN next_follow_up_at IS NULL THEN 'unscheduled'
                ELSE 'scheduled'
              END AS priority
         FROM open_private
     )
     SELECT id::text, name, phone, stage::text AS stage, source, listing_no, property_title, version,
            COALESCE(NULLIF(trim(recorder_name), ''), 'Sales') AS recorder_name,
            COALESCE(NULLIF(trim(agent_name), ''), 'Sales') AS agent_name,
            COALESCE(private_recorded_by <> $1::uuid, true) AS is_reassigned,
            created_at, last_touched_at, next_follow_up_at, priority
       FROM classified
      ORDER BY CASE priority WHEN 'overdue' THEN 0 WHEN 'unscheduled' THEN 1 ELSE 2 END,
               CASE WHEN priority = 'overdue' THEN next_follow_up_at END ASC,
               CASE WHEN priority = 'scheduled' THEN next_follow_up_at END ASC,
               last_touched_at ASC, id ASC`,
    [actor.staffId],
  );
  return rows.map((row) => ({
    id: row.id,
    name: stringOrNull(row.name),
    phone: stringOrNull(row.phone),
    agentName: stringOrEmpty(row.agent_name),
    stage: row.stage as LeadStage,
    source: row.source,
    listingNo: stringOrNull(row.listing_no),
    propertyTitle: stringOrNull(row.property_title),
    recorderName: stringOrEmpty(row.recorder_name),
    isReassigned: row.is_reassigned === true,
    version: row.version,
    createdAt: dateOrNull(row.created_at) ?? "",
    lastTouchedAt: dateOrNull(row.last_touched_at) ?? "",
    nextFollowUpAt: dateOrNull(row.next_follow_up_at),
    priority: row.priority as PrivateFollowUpPriority,
  }));
}

const PRIVATE_FOLLOWUP_ELIGIBLE_SQL = `
  l.private_recorded_by IS NOT NULL
  AND l.stage NOT IN ('closed_won', 'closed_lost')
  AND ${notPrivateVoidedSql("l")}
  AND l.quality IS NULL
  AND NOT ${staffPhoneSql("c.phone")}
  AND NOT ${internalTestLeadSql("l", "c")}
`;

/**
 * Record that Sales has followed up: close every open follow_up on their own
 * eligible private enquiry. Repeating the call is a no-op returning completed 0.
 * A plain Sales (agent) may only act on leads assigned to them; admin/manager
 * keep the wider scope used by recordAdminLeadViewing.
 */
export async function completePrivateFollowUp(
  input: { lead_id: string },
  actor: StaffAccess,
): Promise<PrivateFollowUpCompleteResult> {
  const roles = actor?.roles ?? [];
  const privileged = roles.includes("admin") || roles.includes("manager");
  if (!actor?.staffId || !(privileged || roles.includes("agent")))
    throw new Response("Forbidden", { status: 403 });
  const scope: string | null = privileged ? null : actor.staffId;
  const results = await transactionRows([
    {
      statement: `SELECT l.id, l.assigned_agent_id FROM crm_leads l WHERE l.id = $1::uuid FOR UPDATE`,
      params: [input.lead_id],
    },
    {
      statement: `WITH target AS (
          SELECT l.id
          FROM crm_leads l
          LEFT JOIN crm_contacts c ON c.id = l.contact_id
          WHERE l.id = $1::uuid
            AND ($2::uuid IS NULL OR l.assigned_agent_id = $2::uuid)
            AND ${PRIVATE_FOLLOWUP_ELIGIBLE_SQL}
        ), done AS (
          UPDATE crm_activities a
          SET completed_at = now()
          FROM target t
          WHERE a.lead_id = t.id AND a.activity_type = 'follow_up' AND a.completed_at IS NULL
          RETURNING a.id, a.lead_id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $3::uuid, 'lead.private.followup.complete', 'lead', done.lead_id,
            jsonb_build_object('activityId', done.id::text)
          FROM done
          RETURNING id
        )
        SELECT (SELECT count(*)::int FROM target) AS eligible,
               (SELECT count(*)::int FROM done) AS completed`,
      params: [input.lead_id, scope, actor.staffId],
    },
  ]);
  const locked = Array.isArray(results[0]) ? results[0][0] : undefined;
  if (!locked) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    throw new Response("Not found", { status: 404 });
  }
  if (scope !== null && stringOrNull(locked.assigned_agent_id) !== scope)
    throw new Response("Forbidden", { status: 403 });
  const row = Array.isArray(results[1]) ? results[1][0] : undefined;
  if (!row || numberOrNull(row.eligible) !== 1) return { ok: false, error: "NOT_ELIGIBLE" };
  return { ok: true, completed: numberOrNull(row.completed) ?? 0 };
}

/**
 * Reschedule a private follow-up. A plain Sales (agent) may only act on leads
 * assigned to them; admin/manager keep the wider scope used by
 * recordAdminLeadViewing. In one transaction (under the lead row lock) it closes
 * earlier open follow_ups and keeps/creates exactly one open follow_up at the
 * requested instant. Repeating the same instant is a no-op returning the
 * existing activity, so a lost response can be retried safely.
 */
export async function reschedulePrivateFollowUp(
  input: { lead_id: string; due_at: string },
  actor: StaffAccess,
): Promise<PrivateFollowUpScheduleResult> {
  const roles = actor?.roles ?? [];
  const privileged = roles.includes("admin") || roles.includes("manager");
  if (!actor?.staffId || !(privileged || roles.includes("agent")))
    throw new Response("Forbidden", { status: 403 });
  const scope: string | null = privileged ? null : actor.staffId;
  const due = new Date(input.due_at);
  if (!Number.isFinite(due.getTime())) throw new Response("Invalid due time", { status: 400 });
  if (due.getTime() <= Date.now()) return { ok: false, error: "DUE_IN_PAST" };
  const dueIso = due.toISOString();
  const results = await transactionRows([
    {
      statement: `SELECT l.id, l.assigned_agent_id FROM crm_leads l WHERE l.id = $1::uuid FOR UPDATE`,
      params: [input.lead_id],
    },
    {
      statement: `WITH target AS (
          SELECT l.id, l.contact_id
          FROM crm_leads l
          LEFT JOIN crm_contacts c ON c.id = l.contact_id
          WHERE l.id = $1::uuid
            AND ($2::uuid IS NULL OR l.assigned_agent_id = $2::uuid)
            AND ${PRIVATE_FOLLOWUP_ELIGIBLE_SQL}
        ), keep AS MATERIALIZED (
          SELECT a.id, a.due_at
          FROM crm_activities a
          JOIN target t ON t.id = a.lead_id
          WHERE a.activity_type = 'follow_up'
            AND a.completed_at IS NULL
            AND a.due_at = $4::timestamptz
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 1
        ), done AS (
          UPDATE crm_activities a
          SET completed_at = now()
          FROM target t
          WHERE a.lead_id = t.id
            AND a.activity_type = 'follow_up'
            AND a.completed_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM keep k WHERE k.id = a.id)
          RETURNING a.id, a.lead_id
        ), ins AS (
          INSERT INTO crm_activities (
            lead_id, contact_id, staff_user_id, activity_type, body, due_at, completed_at
          )
          SELECT t.id, t.contact_id, $3::uuid, 'follow_up', $5::text, $4::timestamptz, NULL
          FROM target t
          WHERE NOT EXISTS (SELECT 1 FROM keep)
          RETURNING id, lead_id
        ), audit_done AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $3::uuid, 'lead.private.followup.complete', 'lead', done.lead_id,
            jsonb_build_object('activityId', done.id::text, 'reason', 'rescheduled')
          FROM done
          RETURNING id
        ), audit_schedule AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $3::uuid, 'lead.private.followup.reschedule', 'lead', ins.lead_id,
            jsonb_build_object('activityId', ins.id::text, 'dueAt', $4::timestamptz)
          FROM ins
          RETURNING id
        )
        SELECT (SELECT count(*)::int FROM target) AS eligible,
               (SELECT count(*)::int FROM done) AS completed,
               (SELECT count(*)::int FROM ins) AS inserted,
               COALESCE((SELECT id::text FROM keep), (SELECT id::text FROM ins)) AS activity_id`,
      params: [input.lead_id, scope, actor.staffId, dueIso, "私人查詢跟進"],
    },
  ]);
  const locked = Array.isArray(results[0]) ? results[0][0] : undefined;
  if (!locked) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    throw new Response("Not found", { status: 404 });
  }
  if (scope !== null && stringOrNull(locked.assigned_agent_id) !== scope)
    throw new Response("Forbidden", { status: 403 });
  const row = Array.isArray(results[1]) ? results[1][0] : undefined;
  if (!row || numberOrNull(row.eligible) !== 1) return { ok: false, error: "NOT_ELIGIBLE" };
  const activityId = stringOrNull(row.activity_id);
  if (!activityId) throw new Error("Private follow-up could not be scheduled");
  return {
    ok: true,
    activityId,
    dueAt: dueIso,
    completed: numberOrNull(row.completed) ?? 0,
    alreadyScheduled: numberOrNull(row.inserted) === 0,
  };
}
