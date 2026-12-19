import "@tanstack/react-start/server-only";
import { normalizePhone, PHONE_LOCK_PREFIX, phoneMatchSql } from "../phone.js";
import { canonicalListingCte } from "./public-listing-query.js";
import {
  privateCorrectionRequestSchema,
  privateDirectCorrectionSchema,
  privateHandoffRequestSchema,
  privateRequestDecisionSchema,
  privateVoidSchema,
  type PrivateHandoffRequestResult,
  type PrivateMutationResult,
} from "./admin-write-schemas.ts";
import type {
  ManagedPrivateEnquiryRow,
  MyPrivateRequestRow,
  PrivateEnquiryReviewData,
  PrivateEnquiryRequestKind,
  PrivateEnquiryRequestRow,
  PrivateEnquiryRequestStatus,
  PrivateEnquiryRevisionRow,
} from "../admin/private-followups.ts";
import type { LeadStage } from "../admin/glossary.ts";
import type { StaffAccess } from "./auth.server.ts";
import {
  dateOrNull,
  queryRows,
  stringOrEmpty,
  stringOrNull,
  transactionRows,
} from "./db.server.ts";
import { staffPhoneSql } from "./staff-phone-sql.ts";
import { internalTestLeadSql } from "./lead-test-data-sql.ts";
import { leadVersionSql } from "./lead-version.ts";
import { notPrivateVoidedSql, staffResultNameSql } from "./private-enquiry-sql.ts";

const lock = (key: string) => ({
  statement: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
  params: [key],
});

function isManager(actor: StaffAccess) {
  return Boolean(
    actor?.staffId && actor.roles?.some((role) => role === "admin" || role === "manager"),
  );
}

function requireAgent(actor: StaffAccess) {
  if (!actor?.staffId || !actor.roles?.includes("agent"))
    throw new Response("Forbidden", { status: 403 });
}

function requireManager(actor: StaffAccess) {
  if (!isManager(actor)) throw new Response("Forbidden", { status: 403 });
}

async function resolveActiveListing(
  listingNo: string | undefined,
  dealType: "rent" | "sale" | undefined,
) {
  if (!listingNo) return { propertyId: null, publicListingNo: null, dealType: null };
  const rows = await queryRows<{ id: string; public_listing_no: string; deal_type: string }>(
    `${canonicalListingCte("current_offerings.public_listing_no = $1", true)}
     SELECT p.id, g.public_listing_no, p.deal_type::text AS deal_type
       FROM eligible_groups g JOIN properties p ON p.id = g.id
      WHERE $2::text IS NULL OR p.deal_type::text = $2
      LIMIT 2`,
    [listingNo.trim().toUpperCase(), dealType ?? null],
  );
  if (rows.length !== 1) return null;
  return {
    propertyId: rows[0].id,
    publicListingNo: rows[0].public_listing_no,
    dealType: rows[0].deal_type as "rent" | "sale",
  };
}

function mutationFailure(
  error: Extract<PrivateMutationResult, { ok: false }>["error"],
): PrivateMutationResult {
  return { ok: false, error };
}

export async function requestPrivateEnquiryHandoff(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateHandoffRequestResult> {
  requireAgent(actor);
  const parsed = privateHandoffRequestSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid handoff request", { status: 400 });
  const phone = normalizePhone(parsed.data.phone);
  const { requestId } = parsed.data;
  const results = await transactionRows([
    lock(`private-enquiry:${actor.staffId}:${requestId.toLowerCase()}`),
    lock(`${PHONE_LOCK_PREFIX}${phone}`),
    {
      statement: `WITH replay AS (
          SELECT request_id, status, kind, lead_id
            FROM crm_private_enquiry_requests
           WHERE requester_id = $1::uuid AND request_id = $2::uuid
           FOR UPDATE
        ), actor AS (
          SELECT id FROM staff_users WHERE id = $1::uuid AND active
        ), contacts AS MATERIALIZED (
          SELECT c.id FROM crm_contacts c
          CROSS JOIN LATERAL (
            SELECT regexp_replace(c.phone, '[[:space:]()+.-]', '', 'g') AS digits
          ) raw_phone
          WHERE ${phoneMatchSql("c.normalized_phone", "$3")}
             OR (c.normalized_phone IS NULL AND ${phoneMatchSql("raw_phone.digits", "$3")})
          ORDER BY c.id FOR UPDATE OF c
        ), open_leads AS (
          SELECT l.id, l.assigned_agent_id, l.created_at
            FROM crm_leads l
            JOIN contacts c ON c.id = l.contact_id
            LEFT JOIN crm_contacts contact ON contact.id = l.contact_id
           WHERE l.stage NOT IN ('closed_won', 'closed_lost')
             AND ${notPrivateVoidedSql("l")}
             AND l.quality IS NULL
             AND NOT ${internalTestLeadSql("l", "contact")}
        ), target AS (
          SELECT id, assigned_agent_id FROM open_leads
           ORDER BY created_at DESC, id DESC LIMIT 1
        ), locked AS (
          SELECT l.id, l.assigned_agent_id, ${leadVersionSql("l")} AS version
            FROM crm_leads l JOIN target t ON t.id = l.id
           FOR UPDATE OF l
        ), pending_same AS (
          SELECT request_id FROM crm_private_enquiry_requests
           WHERE requester_id = $1::uuid AND lead_id = (SELECT id FROM locked)
             AND kind = 'handoff' AND status = 'pending'
           LIMIT 1
        ), replay_phone AS (
          SELECT 1 FROM crm_leads l
            JOIN crm_contacts c ON c.id = l.contact_id
            CROSS JOIN LATERAL (
              SELECT regexp_replace(c.phone, '[[:space:]()+.-]', '', 'g') AS digits
            ) raw_phone
           WHERE l.id = (SELECT lead_id FROM replay)
             AND (
               ${phoneMatchSql("c.normalized_phone", "$3")}
               OR (c.normalized_phone IS NULL AND ${phoneMatchSql("raw_phone.digits", "$3")})
             )
        ), decision AS (
          SELECT CASE
            WHEN NOT EXISTS (SELECT 1 FROM actor) THEN 'not_applicable'
            WHEN EXISTS (SELECT 1 FROM replay) THEN
              CASE
                WHEN (SELECT kind FROM replay) <> 'handoff' OR NOT EXISTS (SELECT 1 FROM replay_phone)
                  THEN 'not_applicable'
                ELSE (SELECT status FROM replay)
              END
            WHEN ${staffPhoneSql("$3::text")} THEN 'not_applicable'
            WHEN (SELECT count(*) FROM contacts) <> 1 OR (SELECT count(*) FROM open_leads) <> 1
              THEN 'not_applicable'
            WHEN (SELECT assigned_agent_id FROM locked) IS NULL THEN 'not_applicable'
            WHEN (SELECT assigned_agent_id FROM locked) = $1::uuid THEN 'already_owned'
            WHEN EXISTS (SELECT 1 FROM pending_same) THEN 'pending_existing'
            ELSE 'create'
          END AS status
        ), ins AS (
          INSERT INTO crm_private_enquiry_requests (
            kind, requester_id, request_id, lead_id, prior_owner_id, expected_version
          )
          SELECT 'handoff', $1::uuid, $2::uuid, locked.id, locked.assigned_agent_id, locked.version
            FROM decision, locked
           WHERE decision.status = 'create'
          RETURNING request_id, lead_id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $1::uuid, 'lead.private.handoff.request', 'lead', lead_id,
            jsonb_build_object('requestId', request_id::text, 'kind', 'handoff')
            FROM ins
        )
        SELECT decision.status,
          COALESCE(
            (SELECT request_id::text FROM ins),
            (SELECT request_id::text FROM replay),
            (SELECT request_id::text FROM pending_same)
          ) AS request_id,
          CASE
            WHEN decision.status = 'already_owned' THEN (SELECT id::text FROM locked)
            WHEN decision.status = 'approved'
              AND EXISTS (
                SELECT 1 FROM crm_leads l
                 WHERE l.id = (SELECT lead_id FROM replay)
                   AND l.assigned_agent_id = $1::uuid
                   AND ${notPrivateVoidedSql("l")}
              )
              THEN (SELECT lead_id::text FROM replay)
          END AS lead_id
        FROM decision`,
      params: [actor.staffId, requestId, phone],
    },
  ]);
  const row = results[2]?.[0];
  const status = row?.status;
  if (status === "already_owned" && typeof row.lead_id === "string")
    return { status, leadId: row.lead_id };
  if (status === "approved")
    return {
      status,
      requestId: stringOrEmpty(row.request_id),
      leadId: typeof row.lead_id === "string" ? row.lead_id : null,
    };
  if (status === "create" || status === "pending" || status === "pending_existing")
    return { status: "pending", requestId: stringOrEmpty(row.request_id) };
  if (status === "declined" || status === "superseded")
    return { status, requestId: stringOrEmpty(row.request_id) };
  if (status === "not_applicable") return { status };
  throw new Error("Private handoff request could not be saved");
}

export async function requestPrivateEnquiryCorrection(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateMutationResult> {
  requireAgent(actor);
  const parsed = privateCorrectionRequestSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid correction request", { status: 400 });
  const { requestId, leadId, expectedVersion, channel, listingNo, dealType, reason } = parsed.data;
  const listing = await resolveActiveListing(listingNo, dealType);
  if (listing === null) return mutationFailure("LISTING_UNAVAILABLE");
  const source = channel === "phone" ? "private_phone" : "private_whatsapp";
  const results = await transactionRows([
    lock(`private-enquiry:${actor.staffId}:${requestId.toLowerCase()}`),
    {
      statement: "SELECT id FROM crm_leads WHERE id = $1::uuid FOR UPDATE",
      params: [leadId],
    },
    {
      statement: `WITH replay AS (
          SELECT request_id, status, lead_id, kind FROM crm_private_enquiry_requests
           WHERE requester_id = $1::uuid AND request_id = $2::uuid
        ), target AS (
          SELECT l.id, l.source, l.property_id, l.assigned_agent_id,
                 ${leadVersionSql("l")} AS version,
                 COALESCE(l.private_listing_no, p.listing_no) AS listing_no
            FROM crm_leads l
            LEFT JOIN properties p ON p.id = l.property_id
           WHERE l.id = $3::uuid AND l.private_recorded_by IS NOT NULL
             AND l.assigned_agent_id = $1::uuid AND ${notPrivateVoidedSql("l")}
        ), pending AS (
          SELECT request_id FROM crm_private_enquiry_requests
           WHERE requester_id = $1::uuid AND lead_id = $3::uuid
             AND kind = 'correction' AND status = 'pending'
           LIMIT 1
        ), decision AS (
          SELECT CASE
            WHEN EXISTS (SELECT 1 FROM replay) THEN
              CASE WHEN (SELECT kind FROM replay) = 'correction' AND (SELECT lead_id FROM replay) = $3::uuid
                THEN 'replay' ELSE 'ALREADY_RESOLVED' END
            WHEN NOT EXISTS (SELECT 1 FROM target) THEN 'NOT_FOUND'
            WHEN (SELECT version FROM target) <> $4 THEN 'SUPERSEDED'
            WHEN EXISTS (SELECT 1 FROM pending) THEN 'pending'
            WHEN (SELECT source FROM target) = $5
              AND ($6::uuid IS NULL OR (
                (SELECT property_id FROM target) IS NOT DISTINCT FROM $6::uuid
                AND (SELECT listing_no FROM target) IS NOT DISTINCT FROM $7
              )) THEN 'NO_CHANGES'
            ELSE 'create'
          END AS status
        ), ins AS (
          INSERT INTO crm_private_enquiry_requests (
            kind, requester_id, request_id, lead_id, prior_owner_id, expected_version,
            requested_channel, requested_property_id, requested_listing_no, requested_deal_type, reason
          )
          SELECT 'correction', $1::uuid, $2::uuid, $3::uuid, $1::uuid, $4, $8, $6::uuid, $7, $9, $10
            FROM decision WHERE status = 'create'
          RETURNING request_id, lead_id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $1::uuid, 'lead.private.correction.request', 'lead', lead_id,
            jsonb_build_object('requestId', request_id::text, 'kind', 'correction')
            FROM ins
        )
        SELECT decision.status,
          COALESCE(
            (SELECT request_id::text FROM ins),
            (SELECT request_id::text FROM replay),
            (SELECT request_id::text FROM pending),
            $2::text
          ) AS request_id,
          COALESCE((SELECT status FROM replay), 'pending') AS replay_status
        FROM decision`,
      params: [
        actor.staffId,
        requestId,
        leadId,
        expectedVersion,
        source,
        listing.propertyId,
        listing.publicListingNo,
        channel,
        listing.dealType,
        reason,
      ],
    },
  ]);
  const row = results[2]?.[0];
  if (row?.status === "replay")
    return {
      ok: true,
      requestId: stringOrEmpty(row.request_id),
      status: row.replay_status as PrivateEnquiryRequestStatus,
    };
  if (row?.status === "create" || row?.status === "pending")
    return { ok: true, requestId: stringOrEmpty(row.request_id), status: "pending" };
  if (
    row?.status === "NOT_FOUND" ||
    row?.status === "NO_CHANGES" ||
    row?.status === "SUPERSEDED" ||
    row?.status === "ALREADY_RESOLVED"
  )
    return mutationFailure(row.status);
  throw new Error("Private correction request could not be saved");
}

export async function getMyPrivateEnquiryRequests(
  actor: StaffAccess,
): Promise<MyPrivateRequestRow[]> {
  requireAgent(actor);
  const rows = await queryRows<{
    id: string;
    kind: string;
    status: string;
    lead_id: string | null;
    created_at: string | Date;
    decided_at: string | Date | null;
  }>(
    `SELECT r.id::text, r.kind, r.status,
            CASE
              WHEN r.status = 'approved' AND l.assigned_agent_id = $1::uuid
                AND ${notPrivateVoidedSql("l")} THEN r.lead_id::text
            END AS lead_id,
            r.created_at, r.decided_at
       FROM crm_private_enquiry_requests r
       JOIN crm_leads l ON l.id = r.lead_id
      WHERE r.requester_id = $1::uuid
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 20`,
    [actor.staffId],
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as PrivateEnquiryRequestKind,
    status: row.status as PrivateEnquiryRequestStatus,
    leadId: stringOrNull(row.lead_id),
    createdAt: dateOrNull(row.created_at) ?? "",
    decidedAt: dateOrNull(row.decided_at),
  }));
}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function revisionSide(value: unknown): PrivateEnquiryRevisionRow["before"] {
  const record = jsonRecord(value);
  return {
    channel: record.channel === "whatsapp" || record.channel === "phone" ? record.channel : null,
    propertyId: stringOrNull(record.propertyId),
    listingNo: stringOrNull(record.listingNo),
    intent: stringOrNull(record.intent),
    stage: stringOrNull(record.stage),
  };
}

export async function getPrivateEnquiryReview(
  actor: StaffAccess,
  input: { q?: string } = {},
): Promise<PrivateEnquiryReviewData> {
  requireManager(actor);
  const query = typeof input?.q === "string" ? input.q.trim().slice(0, 80) : "";
  const phoneQuery = query ? normalizePhone(query) : null;
  const requestRows = await queryRows<{
    id: string;
    kind: string;
    requester_name: string;
    lead_id: string;
    lead_name: string | null;
    lead_phone: string | null;
    owner_name: string;
    current_source: string;
    current_listing_no: string | null;
    current_property_title: string | null;
    requested_channel: string | null;
    requested_listing_no: string | null;
    requested_property_title: string | null;
    reason: string | null;
    created_at: string | Date;
  }>(
    `SELECT r.id::text, r.kind,
            COALESCE(${staffResultNameSql("requester", "Sales")}, requester.email, 'Sales') AS requester_name,
            r.lead_id::text, c.name AS lead_name, c.phone AS lead_phone,
            COALESCE(${staffResultNameSql("owner", "未指派")}, owner.email, '未指派') AS owner_name,
            l.source AS current_source,
            COALESCE(l.private_listing_no, current_property.listing_no) AS current_listing_no,
            current_property.title_zh AS current_property_title,
            r.requested_channel, r.requested_listing_no,
            requested_property.title_zh AS requested_property_title, r.reason, r.created_at
       FROM crm_private_enquiry_requests r
       JOIN staff_users requester ON requester.id = r.requester_id
       JOIN crm_leads l ON l.id = r.lead_id
       LEFT JOIN crm_contacts c ON c.id = l.contact_id
       LEFT JOIN staff_users owner ON owner.id = l.assigned_agent_id
       LEFT JOIN properties current_property ON current_property.id = l.property_id
       LEFT JOIN properties requested_property ON requested_property.id = r.requested_property_id
      WHERE r.status = 'pending'
      ORDER BY r.created_at ASC, r.id ASC`,
  );
  const recordRows = await queryRows<{
    id: string;
    name: string | null;
    phone: string | null;
    stage: string;
    source: string;
    listing_no: string | null;
    property_title: string | null;
    assigned_name: string;
    recorded_name: string;
    version: string;
    created_at: string | Date;
  }>(
    `SELECT l.id::text, c.name, c.phone, l.stage::text AS stage, l.source,
            COALESCE(l.private_listing_no, p.listing_no) AS listing_no,
            p.title_zh AS property_title,
            COALESCE(${staffResultNameSql("owner", "未指派")}, owner.email, '未指派') AS assigned_name,
            COALESCE(${staffResultNameSql("recorder", "Sales")}, recorder.email, 'Sales') AS recorded_name,
            ${leadVersionSql("l")} AS version,
            l.created_at
       FROM crm_leads l
       LEFT JOIN crm_contacts c ON c.id = l.contact_id
       LEFT JOIN properties p ON p.id = l.property_id
       LEFT JOIN staff_users owner ON owner.id = l.assigned_agent_id
       LEFT JOIN staff_users recorder ON recorder.id = l.private_recorded_by
      WHERE l.private_recorded_by IS NOT NULL AND ${notPrivateVoidedSql("l")} AND l.quality IS NULL
        AND NOT ${staffPhoneSql("c.phone")} AND NOT ${internalTestLeadSql("l", "c")}
        AND (
          $1::text IS NULL
          OR position(lower($1::text) in lower(
            COALESCE(c.name, '') || ' ' || COALESCE(c.phone, '') || ' ' ||
            COALESCE(l.private_listing_no, p.listing_no, '') || ' ' || COALESCE(p.title_zh, '')
          )) > 0
          OR ($2::text IS NOT NULL AND position($2::text in COALESCE(c.normalized_phone, '')) > 0)
        )
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 100`,
    [query || null, phoneQuery],
  );
  const revisionRows = await queryRows<{
    id: string;
    lead_id: string;
    lead_name: string | null;
    lead_phone: string | null;
    actor_name: string;
    action: string;
    before_data: unknown;
    after_data: unknown;
    reason: string;
    created_at: string | Date;
  }>(
    `SELECT rev.id::text, rev.lead_id::text, c.name AS lead_name, c.phone AS lead_phone,
            COALESCE(${staffResultNameSql("actor", "管理員")}, actor.email, '管理員') AS actor_name,
            rev.action, rev.before_data, rev.after_data, rev.reason, rev.created_at
       FROM crm_private_enquiry_revisions rev
       JOIN crm_leads l ON l.id = rev.lead_id
       LEFT JOIN crm_contacts c ON c.id = l.contact_id
       LEFT JOIN staff_users actor ON actor.id = rev.actor_id
      ORDER BY rev.created_at DESC, rev.id DESC
      LIMIT 20`,
  );
  return {
    requests: requestRows.map((row) => ({
      id: row.id,
      kind: row.kind as PrivateEnquiryRequestKind,
      requesterName: stringOrEmpty(row.requester_name),
      leadId: row.lead_id,
      leadName: stringOrNull(row.lead_name),
      leadPhone: stringOrNull(row.lead_phone),
      currentOwnerName: stringOrEmpty(row.owner_name),
      currentSource: row.current_source,
      currentListingNo: stringOrNull(row.current_listing_no),
      currentPropertyTitle: stringOrNull(row.current_property_title),
      requestedChannel: (row.requested_channel as "whatsapp" | "phone" | null) ?? null,
      requestedListingNo: stringOrNull(row.requested_listing_no),
      requestedPropertyTitle: stringOrNull(row.requested_property_title),
      reason: stringOrNull(row.reason),
      createdAt: dateOrNull(row.created_at) ?? "",
    })),
    records: recordRows.map((row) => ({
      id: row.id,
      name: stringOrNull(row.name),
      phone: stringOrNull(row.phone),
      stage: row.stage as LeadStage,
      source: row.source,
      listingNo: stringOrNull(row.listing_no),
      propertyTitle: stringOrNull(row.property_title),
      assignedAgentName: stringOrEmpty(row.assigned_name),
      recordedByName: stringOrEmpty(row.recorded_name),
      version: row.version,
      createdAt: dateOrNull(row.created_at) ?? "",
    })),
    revisions: revisionRows.map((row) => ({
      id: row.id,
      leadId: row.lead_id,
      leadName: stringOrNull(row.lead_name),
      leadPhone: stringOrNull(row.lead_phone),
      actorName: stringOrEmpty(row.actor_name),
      action: row.action === "void" ? "void" : "correct",
      before: revisionSide(row.before_data),
      after: {
        ...revisionSide(row.after_data),
        voided: jsonRecord(row.after_data).voided === true,
      },
      reason: stringOrEmpty(row.reason),
      createdAt: dateOrNull(row.created_at) ?? "",
    })),
  };
}

export async function resolvePrivateEnquiryRequest(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateMutationResult> {
  requireManager(actor);
  const parsed = privateRequestDecisionSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid request decision", { status: 400 });
  const { id, action } = parsed.data;
  const results = await transactionRows([
    {
      statement:
        "SELECT id, lead_id FROM crm_private_enquiry_requests WHERE id = $1::uuid FOR UPDATE",
      params: [id],
    },
    {
      statement:
        "SELECT id FROM crm_leads WHERE id = (SELECT lead_id FROM crm_private_enquiry_requests WHERE id = $1::uuid) FOR UPDATE",
      params: [id],
    },
    {
      statement: `WITH req AS (
          SELECT * FROM crm_private_enquiry_requests WHERE id = $1::uuid
        ), locked_lead AS (
          SELECT l.*, ${leadVersionSql("l")} AS version,
                 COALESCE(l.private_listing_no, p.listing_no) AS effective_listing_no
            FROM crm_leads l
            LEFT JOIN properties p ON p.id = l.property_id
           WHERE l.id = (SELECT lead_id FROM req)
        ), decision AS (
          SELECT req.*, locked_lead.id AS lead_exists, locked_lead.assigned_agent_id, locked_lead.stage, locked_lead.source,
                 locked_lead.property_id, locked_lead.private_listing_no, locked_lead.effective_listing_no, locked_lead.intent,
                 locked_lead.private_recorded_by, locked_lead.version,
                 to_jsonb(locked_lead)->>'private_voided_at' AS private_voided_at,
                 EXISTS (
                   SELECT 1 FROM staff_users requester
                    WHERE requester.id = req.requester_id AND requester.active
                 ) AS requester_active,
                 (
                   req.requested_listing_no IS NULL
                   OR EXISTS (
                     SELECT 1 FROM properties p
                     JOIN property_public_members ppm ON ppm.property_id = p.id
                      WHERE p.id = req.requested_property_id
                        AND p.status = 'active'
                        AND ppm.public_listing_no = req.requested_listing_no
                        AND (req.requested_deal_type IS NULL OR p.deal_type::text = req.requested_deal_type)
                   )
                 ) AS listing_ok,
                 req.requested_property_id AS canonical_property_id,
                 req.requested_listing_no AS canonical_listing_no,
                 req.requested_deal_type AS canonical_deal_type
            FROM req LEFT JOIN locked_lead ON true
        ), chosen AS (
          SELECT d.*, CASE
            WHEN d.id IS NULL THEN 'NOT_FOUND'
            WHEN d.status <> 'pending' THEN d.status
            WHEN $2::text = 'decline' THEN 'decline'
            WHEN d.kind = 'handoff' AND (
              d.lead_exists IS NULL OR d.private_voided_at IS NOT NULL
              OR d.stage IN ('closed_won', 'closed_lost') OR NOT d.requester_active
              OR d.assigned_agent_id IS DISTINCT FROM d.prior_owner_id
            ) THEN 'supersede'
            WHEN d.kind = 'handoff' THEN 'approve_handoff'
            WHEN d.lead_exists IS NULL OR d.private_voided_at IS NOT NULL
              OR d.private_recorded_by IS NULL
              OR d.assigned_agent_id IS DISTINCT FROM d.requester_id
              OR d.version IS DISTINCT FROM d.expected_version THEN 'supersede'
            WHEN NOT d.listing_ok THEN 'LISTING_UNAVAILABLE'
            ELSE 'approve_correction'
          END AS decision
          FROM decision d
        ), updated_request AS (
          UPDATE crm_private_enquiry_requests r SET
            status = CASE
              WHEN c.decision IN ('approve_handoff', 'approve_correction') THEN 'approved'
              WHEN c.decision = 'decline' THEN 'declined'
              WHEN c.decision = 'supersede' THEN 'superseded'
              ELSE r.status END,
            decided_by = CASE WHEN c.decision IN ('approve_handoff', 'approve_correction', 'decline', 'supersede')
              THEN $3::uuid ELSE r.decided_by END,
            decided_at = CASE WHEN c.decision IN ('approve_handoff', 'approve_correction', 'decline', 'supersede')
              THEN now() ELSE r.decided_at END
          FROM chosen c
          WHERE r.id = c.id
            AND c.decision IN ('approve_handoff', 'approve_correction', 'decline', 'supersede')
          RETURNING r.id
        ), updated_lead AS (
          UPDATE crm_leads l SET
            assigned_agent_id = CASE WHEN c.decision = 'approve_handoff' THEN c.requester_id ELSE l.assigned_agent_id END,
            source = CASE WHEN c.decision = 'approve_correction'
              THEN CASE c.requested_channel WHEN 'phone' THEN 'private_phone' ELSE 'private_whatsapp' END
              ELSE l.source END,
            property_id = CASE WHEN c.decision = 'approve_correction' AND c.requested_listing_no IS NOT NULL
              THEN c.canonical_property_id ELSE l.property_id END,
            private_listing_no = CASE WHEN c.decision = 'approve_correction' AND c.requested_listing_no IS NOT NULL
              THEN c.canonical_listing_no ELSE l.private_listing_no END,
            intent = CASE WHEN c.decision = 'approve_correction' AND c.requested_listing_no IS NOT NULL
              AND l.intent = 'unknown' THEN
              CASE c.canonical_deal_type WHEN 'rent' THEN 'renter' WHEN 'sale' THEN 'buyer' ELSE l.intent END
              ELSE l.intent END,
            updated_at = GREATEST(now(), l.updated_at + interval '1 microsecond')
          FROM chosen c
          WHERE l.id = c.lead_id AND c.decision IN ('approve_handoff', 'approve_correction')
          RETURNING l.id
        ), superseded_others AS (
          UPDATE crm_private_enquiry_requests other SET
            status = 'superseded', decided_by = $3::uuid, decided_at = now()
          FROM chosen c
          WHERE c.decision = 'approve_handoff' AND other.lead_id = c.lead_id
            AND other.id <> c.id AND other.status = 'pending' AND other.kind = 'handoff'
          RETURNING other.id
        ), revision AS (
          INSERT INTO crm_private_enquiry_revisions (
            lead_id, actor_id, request_id, source_request_id, action, before_data, after_data, reason
          )
          SELECT c.lead_id, $3::uuid, c.request_id, c.id, 'correct',
            jsonb_build_object(
              'channel', CASE c.source WHEN 'private_phone' THEN 'phone' ELSE 'whatsapp' END,
              'propertyId', c.property_id::text,
              'listingNo', c.effective_listing_no,
              'intent', c.intent
            ),
            jsonb_build_object(
              'channel', c.requested_channel,
              'propertyId', CASE WHEN c.requested_listing_no IS NOT NULL THEN c.canonical_property_id::text ELSE c.property_id::text END,
              'listingNo', CASE WHEN c.requested_listing_no IS NOT NULL THEN c.canonical_listing_no ELSE c.effective_listing_no END,
              'intent', CASE WHEN c.requested_listing_no IS NOT NULL AND c.intent = 'unknown'
                THEN CASE c.canonical_deal_type WHEN 'rent' THEN 'renter' WHEN 'sale' THEN 'buyer' ELSE c.intent END
                ELSE c.intent END
            ),
            c.reason
          FROM chosen c
          WHERE c.decision = 'approve_correction'
          RETURNING id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $3::uuid,
            CASE c.decision
              WHEN 'approve_handoff' THEN 'lead.private.handoff.approve'
              WHEN 'approve_correction' THEN 'lead.private.correction.approve'
              WHEN 'decline' THEN 'lead.private.request.decline'
              ELSE 'lead.private.request.supersede' END,
            'lead', c.lead_id,
            jsonb_build_object('requestId', c.id::text, 'requestKind', c.kind)
          FROM chosen c
          WHERE c.decision IN ('approve_handoff', 'approve_correction', 'decline', 'supersede')
        )
        SELECT decision, request_id::text AS request_id, status FROM chosen`,
      params: [id, action, actor.staffId],
    },
  ]);
  if (!results[0]?.[0]) return mutationFailure("NOT_FOUND");
  const row = results[2]?.[0];
  if (row?.decision === "LISTING_UNAVAILABLE") return mutationFailure("LISTING_UNAVAILABLE");
  if (row?.decision === "NOT_FOUND") return mutationFailure("NOT_FOUND");
  if (row?.decision === "approve_handoff" || row?.decision === "approve_correction")
    return { ok: true, requestId: stringOrEmpty(row.request_id), status: "approved" };
  if (row?.decision === "decline")
    return { ok: true, requestId: stringOrEmpty(row.request_id), status: "declined" };
  if (row?.decision === "supersede")
    return { ok: true, requestId: stringOrEmpty(row.request_id), status: "superseded" };
  if (row?.status === "approved" || row?.status === "declined" || row?.status === "superseded")
    return {
      ok: true,
      requestId: stringOrEmpty(row.request_id),
      status: row.status as PrivateEnquiryRequestStatus,
    };
  return mutationFailure("ALREADY_RESOLVED");
}

async function applyPrivateRevision(
  actor: StaffAccess,
  input: {
    requestId: string;
    leadId: string;
    expectedVersion: string;
    action: "correct" | "void";
    channel?: "whatsapp" | "phone";
    listingNo?: string;
    dealType?: "rent" | "sale";
    reason: string;
  },
): Promise<PrivateMutationResult> {
  const listing =
    input.action === "correct"
      ? await resolveActiveListing(input.listingNo, input.dealType)
      : { propertyId: null, publicListingNo: null, dealType: null };
  if (listing === null) return mutationFailure("LISTING_UNAVAILABLE");
  const source = input.channel === "phone" ? "private_phone" : "private_whatsapp";
  const results = await transactionRows([
    lock(`private-revision:${actor.staffId}:${input.requestId.toLowerCase()}`),
    {
      statement: "SELECT id FROM crm_leads WHERE id = $1::uuid FOR UPDATE",
      params: [input.leadId],
    },
    {
      statement: `WITH replay AS (
          SELECT lead_id, action FROM crm_private_enquiry_revisions
           WHERE actor_id = $1::uuid AND request_id = $2::uuid
        ), target AS (
          SELECT l.*, ${leadVersionSql("l")} AS version,
                 COALESCE(l.private_listing_no, p.listing_no) AS effective_listing_no
            FROM crm_leads l
            LEFT JOIN properties p ON p.id = l.property_id
           WHERE l.id = $3::uuid AND l.private_recorded_by IS NOT NULL
        ), decision AS (
          SELECT CASE
            WHEN EXISTS (SELECT 1 FROM replay) THEN
              CASE WHEN (SELECT lead_id FROM replay) = $3::uuid AND (SELECT action FROM replay) = $4
                THEN 'replay' ELSE 'ALREADY_RESOLVED' END
            WHEN NOT EXISTS (SELECT 1 FROM target) THEN 'NOT_FOUND'
            WHEN (SELECT version FROM target) <> $5 THEN 'SUPERSEDED'
            WHEN $4 = 'void' AND (SELECT private_voided_at FROM target) IS NOT NULL THEN 'ALREADY_VOIDED'
            WHEN $4 = 'correct' AND (SELECT private_voided_at FROM target) IS NOT NULL THEN 'NOT_FOUND'
            WHEN $4 = 'correct' AND (SELECT source FROM target) = $6
              AND ($7::uuid IS NULL OR (
                (SELECT property_id FROM target) IS NOT DISTINCT FROM $7::uuid
                AND (SELECT effective_listing_no FROM target) IS NOT DISTINCT FROM $8
              )) THEN 'NO_CHANGES'
            ELSE 'apply'
          END AS status
        ), updated AS (
          UPDATE crm_leads l SET
            source = CASE WHEN $4 = 'correct' THEN $6 ELSE l.source END,
            property_id = CASE WHEN $4 = 'correct' AND $7::uuid IS NOT NULL THEN $7::uuid ELSE l.property_id END,
            private_listing_no = CASE WHEN $4 = 'correct' AND $7::uuid IS NOT NULL THEN $8 ELSE l.private_listing_no END,
            intent = CASE WHEN $4 = 'correct' AND $7::uuid IS NOT NULL AND l.intent = 'unknown'
              THEN CASE $9::text WHEN 'rent' THEN 'renter' WHEN 'sale' THEN 'buyer' ELSE l.intent END
              ELSE l.intent END,
            private_voided_at = CASE WHEN $4 = 'void' THEN now() ELSE l.private_voided_at END,
            private_voided_by = CASE WHEN $4 = 'void' THEN $1::uuid ELSE l.private_voided_by END,
            private_void_reason = CASE WHEN $4 = 'void' THEN $10 ELSE l.private_void_reason END,
            updated_at = GREATEST(now(), l.updated_at + interval '1 microsecond')
          FROM target o, decision d
          WHERE l.id = o.id AND d.status = 'apply'
          RETURNING l.id, l.stage, l.closed_won_at, l.private_voided_at, l.source, l.property_id,
                    l.private_listing_no, l.intent
        ), superseded AS (
          UPDATE crm_private_enquiry_requests r SET
            status = 'superseded', decided_by = $1::uuid, decided_at = now()
          FROM decision d
          WHERE d.status = 'apply' AND $4 = 'void' AND r.lead_id = $3::uuid AND r.status = 'pending'
          RETURNING r.id
        ), revision AS (
          INSERT INTO crm_private_enquiry_revisions (
            lead_id, actor_id, request_id, action, before_data, after_data, reason
          )
          SELECT o.id, $1::uuid, $2::uuid, $4,
            jsonb_build_object(
              'channel', CASE o.source WHEN 'private_phone' THEN 'phone' ELSE 'whatsapp' END,
              'propertyId', o.property_id::text,
              'listingNo', o.effective_listing_no,
              'stage', o.stage::text,
              'closedWonAt', o.closed_won_at
            ),
            CASE WHEN $4 = 'void' THEN jsonb_build_object(
              'voided', true, 'reason', $10::text, 'stage', u.stage::text, 'closedWonAt', u.closed_won_at
            ) ELSE jsonb_build_object(
              'channel', CASE u.source WHEN 'private_phone' THEN 'phone' ELSE 'whatsapp' END,
              'propertyId', u.property_id::text,
              'listingNo', COALESCE(u.private_listing_no, o.effective_listing_no),
              'intent', u.intent
            ) END,
            $10
          FROM target o JOIN updated u ON u.id = o.id
          RETURNING id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $1::uuid,
            CASE WHEN $4 = 'void' THEN 'lead.private.void' ELSE 'lead.private.correct' END,
            'lead', u.id, jsonb_build_object('requestId', $2::text)
          FROM updated u
        )
        SELECT status FROM decision`,
      params: [
        actor.staffId,
        input.requestId,
        input.leadId,
        input.action,
        input.expectedVersion,
        source,
        listing.propertyId,
        listing.publicListingNo,
        listing.dealType,
        input.reason,
      ],
    },
  ]);
  const status = results[2]?.[0]?.status;
  if (status === "apply" || status === "replay")
    return { ok: true, requestId: input.requestId, status: "approved" };
  if (
    status === "NOT_FOUND" ||
    status === "NO_CHANGES" ||
    status === "SUPERSEDED" ||
    status === "ALREADY_RESOLVED" ||
    status === "ALREADY_VOIDED"
  )
    return mutationFailure(status);
  throw new Error("Private enquiry revision could not be saved");
}

export async function correctPrivateEnquiryRecord(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateMutationResult> {
  requireManager(actor);
  const parsed = privateDirectCorrectionSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid correction", { status: 400 });
  return applyPrivateRevision(actor, { ...parsed.data, action: "correct" });
}

export async function voidPrivateEnquiryRecord(
  input: unknown,
  actor: StaffAccess,
): Promise<PrivateMutationResult> {
  requireManager(actor);
  const parsed = privateVoidSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid private void", { status: 400 });
  return applyPrivateRevision(actor, { ...parsed.data, action: "void" });
}
