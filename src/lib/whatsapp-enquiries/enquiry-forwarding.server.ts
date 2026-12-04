import "@tanstack/react-start/server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { resolveSiteOrigin } from "../../../scripts/site-origin.mjs";
import { queryRows, transactionRows, type DbRow } from "../neon/db.server.ts";
import {
  enquiryInfoLockStatements,
  enquiryInfoSchemaAvailable,
} from "../neon/enquiry-info-decisions.server.ts";
import { retryableJobError } from "../control-plane/job-handlers.server.ts";
import {
  createEnquiryInfoTemplateTransport,
  enquiryInfoTemplateDigest,
  type EnquiryInfoSendBinding,
  type EnquiryInfoSendResult,
} from "../woztell/enquiry-info-template-transport.server.ts";
import {
  buildStaffTemplateResponse,
  formatCustomerPhone,
} from "../woztell/staff-alert-template.ts";
import { LEAD_COPY_STAFF_ID } from "../neon/lead-default-assignee.js";
import { normalizePhone } from "../phone.js";
import {
  staffWhatsappAlertRuntime,
  type StaffNotificationRuntime,
} from "./staff-notifications.server.ts";
import { companyPhone, providerChannelId } from "./wa-config.server.ts";
import {
  ENQUIRY_FORWARD_JOB,
  ENQUIRY_FORWARD_PURPOSE,
  forwardingPhone,
  forwardingSourceLabel,
  forwardingSubjectKey,
  uniqueForwardingRecipients,
} from "./enquiry-forwarding-policy.mjs";
import { dispatchDetailLink, dispatchSource } from "./dispatch-details.ts";
import { receptionStatus } from "./dispatch-detail.server.ts";
import { resolveEnquiryFollowup, resolveEnquiryForwarding } from "./enquiry-routing.server.ts";
import { forwardingSchemaAvailable } from "./enquiry-forwarding-coverage.server.ts";
import {
  enquiryInfoSourceWitnessParams,
  enquiryInfoSourceWitnessSql,
  parseEnquiryInfoSourceWitness,
  resolveEnquiryInfoSource,
  type EnquiryInfoSourceWitness,
} from "./enquiry-info-source-witness.server.ts";
import {
  enquiryInfoCausalReceiptSql,
  enquiryInfoDispatchEvidenceSql,
  enquiryInfoEvidenceHash,
  loadEnquiryInfoDispatchContext,
  loadEnquiryInfoPhoneEvidence,
  parseEnquiryInfoDispatchEvidence,
  type EnquiryInfoDispatchEvidence,
} from "./enquiry-info-dispatch-guards.server.ts";

export const enquiryForwardPayload = z
  .object({
    source: z.enum(["website", "whatsapp"]),
    subjectId: z.string().uuid(),
    triggerEventId: z.string().uuid().optional(),
    followup: z.literal(true).optional(),
  })
  .strict()
  .refine((payload) => payload.followup !== true || payload.source === "whatsapp", {
    message: "A follow-up forward only exists for a WhatsApp enquiry",
  })
  .refine((payload) => payload.followup !== true || !!payload.triggerEventId, {
    message: "A follow-up forward names the customer message that started its batch",
  });
export type EnquiryForwardPayload = z.infer<typeof enquiryForwardPayload>;
export type FollowupBatch = { batchKey: string; eventIds: string[]; text: string };
export type ForwardRecipient = {
  key: string;
  kind: "copy" | "manager" | "sales";
  staffId: string | null;
  phone: string;
  displayName?: string;
};
export type ForwardRoute = {
  source: "website" | "whatsapp";
  subjectId: string;
  createdAt: string | Date;
  customerName: string | null;
  customerPhone: string | null;
  summary: string | null;
  customerMessage: string;
  listingDetails?: string;
  propertyId?: string | null;
  propertyNo?: string | null;
  dealType?: string | null;
  conversationId?: string | null;
  routingKind: "property" | "estate" | "general" | "review";
  reason?: string | null;
  routingVersion: string;
  routeKey?: string;
  routeRevision?: number;
  recipients: ForwardRecipient[];
  channelId?: string | null;
  followup?: boolean;
};
type Context = { jobId: string; workerId: string; checkpoint: () => Promise<void> };
type Deps = {
  query?: typeof queryRows;
  transaction?: typeof transactionRows;
  runtime?: () => StaffNotificationRuntime;
  transport?: typeof createEnquiryInfoTemplateTransport;
  env?: NodeJS.ProcessEnv;
  resolve?: (
    query: typeof queryRows,
    payload: EnquiryForwardPayload,
  ) => Promise<ForwardRoute | null>;
  resolveFollowup?: (
    query: typeof queryRows,
    payload: EnquiryForwardPayload,
    batch: FollowupBatch,
  ) => Promise<ForwardRoute | null>;
};
type Summary = { accepted: number; unknown: number; blocked: number; alreadySent: number };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const subjectColumn = (source: string) =>
  source === "website" ? "lead_id" : "forwarding_inquiry_id";
// A permit may wait on policy locks past its lease; now() would retain BEGIN's time.
const lease = (job = "j") =>
  `${job}.status='running' AND ${job}.lease_owner=$3 AND ${job}.lease_expires_at>clock_timestamp()`;
const purpose = "t.routing_snapshot->>'purpose'='enquiry_forward'";
function jobPayloadSql(payload: EnquiryForwardPayload, source: string, subject: string, job = "j") {
  if (payload.followup === true)
    return `${job}.payload_version=3 AND ${job}.payload=${source}::jsonb AND ${job}.payload->>'subjectId'=${subject}::text`;
  return payload.triggerEventId
    ? `${job}.payload_version=2 AND ${job}.payload=${source}::jsonb AND ${job}.payload->>'subjectId'=${subject}::text`
    : `${job}.payload_version=1 AND ${job}.payload=jsonb_build_object('source',${source}::text,'subjectId',${subject}::text)`;
}
function sourceArgument(payload: EnquiryForwardPayload) {
  return payload.triggerEventId || payload.followup === true
    ? JSON.stringify(payload)
    : payload.source;
}
const recipientReady = `r.enabled AND r.retired_at IS NULL AND r.permission_granted AND r.permission_ref IS NOT NULL AND r.verified_at IS NOT NULL AND r.verification_ref IS NOT NULL AND r.channel_id=$4 AND r.destination_type='recipient_id' AND r.destination_reference=r.phone AND ((r.kind='copy' AND EXISTS(SELECT 1 FROM enquiry_forwarding_copy_contact() c WHERE c.staff_id=r.staff_id AND c.phone=r.phone)) OR (r.kind<>'copy' AND EXISTS(SELECT 1 FROM staff_users current_staff WHERE current_staff.id=r.staff_id AND current_staff.active AND COALESCE((to_jsonb(current_staff)->>'show_on_website')::boolean,false) AND (enquiry_notification_phone(current_staff.whatsapp)=r.phone OR (r.kind='manager' AND enquiry_notification_phone(current_staff.phone)=r.phone)))))`;
export {
  forwardingCoversSubject,
  forwardingSchemaAvailable,
} from "./enquiry-forwarding-coverage.server.ts";
function templateHash(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const t = value as Record<string, unknown>;
  return hash([t.name, t.language, t.params]);
}
function contentHash(route: ForwardRoute) {
  return hash([
    route.customerName,
    route.customerPhone,
    route.summary,
    route.propertyId ?? null,
    route.propertyNo ?? null,
    route.dealType ?? null,
  ]);
}
function runtimeBlock(runtime: StaffNotificationRuntime, origin: string | null | undefined) {
  if (!runtime.enabled) return "notifications_disabled";
  if (!runtime.template) return "template_not_configured";
  if (!runtime.channelId || runtime.channelId !== providerChannelId()) return "channel_unverified";
  if (!origin?.startsWith("https://")) return "work_origin_unconfigured";
  return null;
}
function snapshot(
  route: ForwardRoute,
  recipient: ForwardRecipient,
  runtime: StaffNotificationRuntime,
  info: EnquiryInfoDispatchEvidence | null,
  sourceWitness: EnquiryInfoSourceWitness,
  batch?: FollowupBatch,
) {
  return {
    purpose: ENQUIRY_FORWARD_PURPOSE,
    source: route.source,
    subjectId: route.subjectId,
    routingKind: route.routingKind,
    routingVersion: route.routingVersion,
    reason: route.reason ?? null,
    propertyId: route.propertyId ?? null,
    routeKey: route.routeKey ?? null,
    routeRevision: route.routeRevision ?? null,
    recipientKey: recipient.key,
    recipientKind: recipient.kind,
    recipientPhone: recipient.phone,
    staffId: recipient.staffId,
    contentHash: contentHash(route),
    propertyNo: route.propertyNo ?? null,
    listingDetails: route.listingDetails ?? "",
    template: runtime.template,
    info,
    sourceWitness,
    frozenEvidenceHash: info ? enquiryInfoEvidenceHash(info, sourceWitness) : null,
    ...(batch
      ? {
          kind: "followup",
          followupBatchKey: batch.batchKey,
          followupEventIds: batch.eventIds,
          followupText: batch.text,
        }
      : {}),
  };
}
function routeMatches(route: ForwardRoute | null, frozen: Record<string, unknown>) {
  return (
    !!route &&
    route.source === frozen.source &&
    route.subjectId === frozen.subjectId &&
    contentHash(route) === frozen.contentHash &&
    route.routingKind === frozen.routingKind &&
    route.routingVersion === frozen.routingVersion &&
    (route.propertyId ?? null) === frozen.propertyId &&
    (route.routeKey ?? null) === frozen.routeKey &&
    (route.routeRevision ?? null) === frozen.routeRevision &&
    uniqueForwardingRecipients(route.recipients).some(
      (r) =>
        r.key === frozen.recipientKey &&
        r.kind === frozen.recipientKind &&
        r.phone === frozen.recipientPhone &&
        r.staffId === frozen.staffId,
    )
  );
}
function privateValues(env: NodeJS.ProcessEnv) {
  return [
    ...new Set(
      Object.entries(env)
        .filter(
          ([key, value]) =>
            /TOKEN|SECRET|PASSWORD|SIGNATURE|API_KEY|ACCESS_KEY|DATABASE_URL|VERIFICATION_REF|REVIEW_REF/.test(
              key,
            ) &&
            typeof value === "string" &&
            value.trim(),
        )
        .flatMap(([, value]) => [value!, value!.trim()]),
    ),
  ];
}

export async function reconcileEnquiryForwarding(
  input: unknown,
  context?: Pick<Context, "jobId" | "workerId">,
  query = queryRows,
) {
  const payload = enquiryForwardPayload.parse(input);
  if (!(await forwardingSchemaAvailable(query))) return { unknown: 0 };
  const rows = await query(
    `UPDATE staff_notification_attempts t SET dispatch_state='unknown',safe_error='dispatch_outcome_unknown',finished_at=now(),updated_at=now()
    WHERE t.${subjectColumn(payload.source)}=$1::uuid AND ${purpose} AND t.dispatch_state='dispatching'
    AND ((t.job_id=$2::uuid AND EXISTS(SELECT 1 FROM ops_jobs current_job WHERE current_job.id=$2::uuid AND current_job.status='running' AND current_job.lease_owner=$3 AND current_job.lease_expires_at>now() AND current_job.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$4", "$1", "current_job")})) OR NOT EXISTS(SELECT 1 FROM ops_jobs j WHERE j.id=t.job_id AND j.status='running' AND j.lease_expires_at>now())) RETURNING t.id`,
    [payload.subjectId, context?.jobId ?? null, context?.workerId ?? null, sourceArgument(payload)],
  );
  return { unknown: rows.length };
}

/** Claim every message that arrived before this job was due, so a burst becomes one notice.
 * The claim is stored on the events, which keeps a retry on exactly the same batch. */
async function claimFollowupBatch(
  query: typeof queryRows,
  subjectId: string,
  triggerEventId: string,
  jobId: string,
  runAfter: string,
): Promise<FollowupBatch | "rate_limited" | null> {
  const claim = hash([subjectId, jobId]);
  const [row] = await query(
    "SELECT batch_key,rate_limited,event_ids FROM wa_claim_enquiry_followup_batch($1::uuid,$2::uuid,$3,$4::timestamptz)",
    [subjectId, triggerEventId, claim, runAfter],
  );
  if (!row) return null;
  if (row.rate_limited === true) return "rate_limited";
  const eventIds = (Array.isArray(row.event_ids) ? row.event_ids : []).map(String);
  if (!eventIds.length) return null;
  const messages = await query(
    `SELECT coalesce(nullif(btrim(m.text),''),'［非文字訊息］') AS text
    FROM whatsapp_enquiry_events e JOIN whatsapp_messages m ON m.id=e.message_id
    WHERE e.id=ANY(string_to_array($1::text,',')::uuid[]) ORDER BY e.received_at,e.id`,
    [eventIds.join(",")],
  );
  if (!messages.length) return null;
  const joined = messages.map((message) => String(message.text)).join("\n");
  const characters = Array.from(joined);
  return {
    batchKey: String(row.batch_key),
    eventIds,
    text: characters.length > 2000 ? characters.slice(0, 1999).join("").trimEnd() + "…" : joined,
  };
}

/** A leased job sends each frozen destination at most once, under a one-use DB permit. */
export async function dispatchEnquiryForwarding(input: unknown, context: Context, deps: Deps = {}) {
  const payload = enquiryForwardPayload.parse(input);
  if (deps.query && !deps.transaction) throw Error("ENQUIRY_FORWARD_TRANSACTION_REQUIRED");
  const transaction = deps.transaction ?? transactionRows;
  const query =
    deps.query ??
    (deps.transaction
      ? ((async (statement: string, params: unknown[] = []) =>
          (await transaction([{ statement, params }], { isolationLevel: "ReadCommitted" }))[0] ??
          []) as typeof queryRows)
      : queryRows);
  const runtimeOf = deps.runtime ?? staffWhatsappAlertRuntime;
  const transportFactory = deps.transport ?? createEnquiryInfoTemplateTransport;
  const env = deps.env ?? process.env;
  const resolve = deps.resolve ?? resolveEnquiryForwarding;
  const resolveFollowup = deps.resolveFollowup ?? resolveEnquiryFollowup;
  const summary: Summary = { accepted: 0, unknown: 0, blocked: 0, alreadySent: 0 };
  await context.checkpoint();
  const followup = payload.followup === true;
  const propertyEvent = !!payload.triggerEventId && !followup;
  const paused = () =>
    (propertyEvent && env.EP_WA_PROPERTY_FOLLOWUP_ENABLED !== "true") ||
    (followup && env.EP_WA_ENQUIRY_FOLLOWUP_ENABLED !== "true");
  const samePayload = `j.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$6", "$7")}`;
  const mine = await query(
    `SELECT j.id,j.run_after FROM ops_jobs j WHERE j.id=$1::uuid AND j.status='running' AND j.lease_owner=$2 AND j.lease_expires_at>now() AND j.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$3", "$4")}`,
    [context.jobId, context.workerId, sourceArgument(payload), payload.subjectId],
  );
  if (!mine.length)
    throw Object.assign(new Error("Forwarding job ownership lost"), { code: "JOB_OWNERSHIP_LOST" });
  if (paused()) return { summary: { ...summary, blocked: 1 } };
  if (!(await forwardingSchemaAvailable(query)) || !(await enquiryInfoSchemaAvailable(query)))
    return { summary: { ...summary, blocked: 1 } };
  await reconcileEnquiryForwarding(payload, context, query);
  let batch: FollowupBatch | null = null;
  if (followup) {
    const scheduled = mine[0]?.run_after;
    const claimed = await claimFollowupBatch(
      query,
      payload.subjectId,
      String(payload.triggerEventId),
      context.jobId,
      scheduled instanceof Date ? scheduled.toISOString() : String(scheduled),
    );
    if (claimed === "rate_limited" || !claimed) return { summary: { ...summary, blocked: 1 } };
    batch = claimed;
  }
  const witnessSubject = followup
    ? { source: payload.source, subjectId: payload.subjectId }
    : payload;
  const resolveFor = followup
    ? (currentQuery: typeof queryRows) =>
        resolveFollowup(currentQuery, payload, batch as FollowupBatch)
    : resolve;
  const resolved = await resolveEnquiryInfoSource(witnessSubject, resolveFor, query);
  const route = resolved?.route;
  // A batch that could not be prepared is released, so the next message (or settle retry) can
  // claim it again instead of leaving the customer's text attached but never delivered.
  const failedFollowup = async () => {
    if (followup && batch)
      await query(
        `UPDATE whatsapp_enquiry_followup_events fe SET batch_key=NULL
        WHERE fe.inquiry_id=$1::uuid AND fe.batch_key=$2
          AND NOT EXISTS(SELECT 1 FROM staff_notification_attempts t
            WHERE t.forwarding_inquiry_id=$1::uuid AND t.routing_snapshot->>'followupBatchKey'=$2)`,
        [payload.subjectId, batch.batchKey],
      );
    return { summary: { ...summary, blocked: 1 } };
  };
  if (
    !resolved ||
    !route ||
    route.source !== payload.source ||
    route.subjectId !== payload.subjectId
  )
    return failedFollowup();
  const resolveCurrent = async (frozen: Record<string, unknown>) => {
    const current = await resolveEnquiryInfoSource(witnessSubject, resolveFor, query);
    const captured = parseEnquiryInfoSourceWitness(frozen.sourceWitness);
    return (
      !!current &&
      !!captured &&
      current.witness.hash === captured.hash &&
      (frozen.recipientKind !== "sales" || current.witness.salesHash === captured.salesHash) &&
      routeMatches(current.route, frozen)
    );
  };
  let runtime = runtimeOf();
  const origin = resolveSiteOrigin();
  const key = forwardingSubjectKey(payload.source, payload.subjectId),
    column = subjectColumn(payload.source);
  const [copy] = await query(
    "SELECT enabled,enabled_since,channel_id,staff_id,phone FROM enquiry_notification_recipients WHERE recipient_key='copy'",
  );
  if (
    !copy?.enabled ||
    !copy.enabled_since ||
    !Number.isFinite(Date.parse(String(route.createdAt))) ||
    Date.parse(String(route.createdAt)) < Date.parse(String(copy.enabled_since))
  )
    return failedFollowup();
  const recipients = uniqueForwardingRecipients(route.recipients);
  if (
    !recipients.some(
      (r) =>
        r.kind === "copy" &&
        r.staffId === LEAD_COPY_STAFF_ID &&
        r.staffId === copy.staff_id &&
        r.phone === copy.phone,
    )
  )
    throw Error("ENQUIRY_FORWARD_COPY_REQUIRED");
  const existing = await query(
    `SELECT id FROM staff_notification_attempts t WHERE t.${column}=$1::uuid AND ${purpose}
     ${
       followup
         ? "AND t.routing_snapshot->>'kind'='followup' AND t.routing_snapshot->>'followupBatchKey'=$2"
         : propertyEvent
           ? "AND t.routing_snapshot->>'triggerEventId'=$2"
           : ""
     } LIMIT 1`,
    propertyEvent || followup
      ? [payload.subjectId, batch?.batchKey ?? payload.triggerEventId]
      : [payload.subjectId],
  );
  if (!existing.length) {
    const appId = env.WOZTELL_APP_ID,
      sender = normalizePhone(companyPhone());
    const infoContext =
      typeof appId === "string" &&
      /^[A-Za-z0-9_-]{1,128}$/.test(appId) &&
      runtime.channelId &&
      runtime.template &&
      sender
        ? await loadEnquiryInfoDispatchContext(
            {
              appId,
              channelId: runtime.channelId,
              companySenderPhone: sender,
              template: runtime.template,
            },
            query,
          )
        : null;
    const desired = await Promise.all(
      recipients.map(async (recipient) => ({
        key: recipient.key,
        kind: recipient.kind,
        phone: recipient.phone,
        staff_id: recipient.staffId,
        attempt_key: hash(
          followup
            ? [key, recipient.phone, batch!.batchKey]
            : propertyEvent
              ? [key, recipient.phone, payload.triggerEventId]
              : [key, recipient.phone],
        ),
        snapshot: {
          ...(payload.triggerEventId ? { triggerEventId: payload.triggerEventId } : {}),
          ...snapshot(
            route,
            recipient,
            runtime,
            infoContext
              ? await loadEnquiryInfoPhoneEvidence(infoContext, recipient.phone, query)
              : null,
            resolved.witness,
            followup ? (batch as FollowupBatch) : undefined,
          ),
        },
      })),
    );
    // All candidates for one receipt are reserved together under the subject lock.
    // A retry keeps that set even if Sales changes. A new receipt also checks all earlier sends.
    const propertyCoverage = propertyEvent
      ? `AND (t.routing_snapshot->>'triggerEventId'=d.snapshot->>'triggerEventId' OR (
         wa_property_destination_covered($1::uuid,t.dispatch_state,t.safe_error,t.routing_snapshot)
         AND (t.forwarding_recipient_id=r.id OR t.routing_snapshot->>'recipientPhone'=d.phone OR t.routing_snapshot->>'staffId'=d.staff_id::text
           OR (d.kind='sales' AND t.routing_snapshot->>'recipientKind'='sales'))))`
      : followup
        ? // Only this batch covers a recipient. Earlier batches were separate messages.
          `AND t.routing_snapshot->>'kind'='followup'
         AND t.routing_snapshot->>'followupBatchKey'=d.snapshot->>'followupBatchKey'
         AND wa_property_destination_covered($1::uuid,t.dispatch_state,t.safe_error,t.routing_snapshot)`
        : "";
    const originalJobKey = `enquiry-forward:whatsapp:${payload.subjectId}`;
    const predecessor = propertyEvent
      ? [
          {
            statement: "SELECT status FROM ops_jobs WHERE idempotency_key=$1 FOR NO KEY UPDATE",
            params: [originalJobKey],
          },
          {
            // An older worker can still claim its own queued attempts. Transfer only unclaimed
            // reservations after that job has finished, while holding its row through this insert.
            statement: `UPDATE staff_notification_attempts t SET dispatch_state='suppressed',safe_error='superseded_by_fresh_enquiry',finished_at=now(),updated_at=now()
          WHERE t.forwarding_inquiry_id=$1::uuid AND ${purpose} AND t.dispatch_state='queued' AND NOT (t.routing_snapshot ? 'triggerEventId')
            AND EXISTS(SELECT 1 FROM ops_jobs WHERE idempotency_key=$5 AND status IN ('succeeded','failed','cancelled'))
            AND EXISTS(SELECT 1 FROM ops_jobs j JOIN whatsapp_property_forward_sources f ON f.inquiry_id=$1::uuid AND f.event_id=(j.payload->>'triggerEventId')::uuid AND f.approved_by IS NULL
              WHERE j.id=$2::uuid AND ${lease()} AND j.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$4", "$1")})`,
            params: [
              payload.subjectId,
              context.jobId,
              context.workerId,
              sourceArgument(payload),
              originalJobKey,
            ],
          },
        ]
      : followup
        ? [
            {
              // The opening enquiry must reach its recipients first, so the conversation stays in
              // order. A deferred job retries once that delivery has settled.
              statement: "SELECT status FROM ops_jobs WHERE idempotency_key=$1 FOR NO KEY UPDATE",
              params: [originalJobKey],
            },
          ]
        : [];
    const reservations = await transaction(
      [
        { statement: "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", params: [key] },
        ...predecessor,
        {
          statement: `WITH candidates AS MATERIALIZED (
        SELECT r.id,r.version,r.destination_reference,d.attempt_key,d.snapshot||jsonb_build_object('destinationType',r.destination_type) AS snapshot,
          CASE ${propertyEvent ? "WHEN legacy.state IS NOT NULL THEN 'legacy_sales_reservation'" : ""}
            WHEN r.id IS NULL THEN 'recipient_not_configured' WHEN r.phone IS DISTINCT FROM d.phone THEN 'recipient_phone_changed'
            WHEN enquiry_forwarding_is_enabled($4) IS NOT TRUE THEN 'forwarding_disabled'
            WHEN d.snapshot->'info' IS NULL OR d.snapshot->'info'='null'::jsonb THEN 'info_policy_unavailable'
            WHEN (${enquiryInfoCausalReceiptSql("d.snapshot", propertyEvent, followup)}) IS NOT TRUE THEN 'receipt_not_in_current_cutover'
            WHEN (${enquiryInfoDispatchEvidenceSql("d.snapshot")}) IS NOT TRUE THEN 'recipient_identity_review_required'
            WHEN (${recipientReady}) IS NOT TRUE OR r.kind IS DISTINCT FROM d.kind OR r.staff_id IS DISTINCT FROM d.staff_id THEN 'recipient_not_ready' END AS reason
        FROM jsonb_to_recordset($5::jsonb) AS d(key text,kind text,phone text,staff_id uuid,attempt_key text,snapshot jsonb)
        LEFT JOIN enquiry_notification_recipients r ON r.recipient_key=d.key
        ${propertyEvent ? "CROSS JOIN LATERAL (SELECT wa_property_legacy_phone_attempt($1::uuid,d.staff_id,d.phone) AS state) legacy" : ""}
        WHERE EXISTS(SELECT 1 FROM ops_jobs j WHERE j.id=$2::uuid AND ${lease()} AND j.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$6", "$1")})
          ${
            propertyEvent
              ? `AND NOT EXISTS(SELECT 1 FROM ops_jobs WHERE idempotency_key='enquiry-forward:whatsapp:'||$1::text AND status IN ('queued','running'))
            AND (d.kind='sales' OR legacy.state IS NULL)`
              : ""
          }
          AND NOT EXISTS(SELECT 1 FROM staff_notification_attempts t WHERE t.${column}=$1::uuid AND ${purpose} ${propertyCoverage})
      ) INSERT INTO staff_notification_attempts(${column},transport,forwarding_recipient_id,recipient_version,destination_reference_snapshot,channel_id_snapshot,attempt_key,dispatch_state,safe_error,finished_at,routing_snapshot)
      SELECT $1::uuid,'staff_whatsapp',id,version,destination_reference,$4,attempt_key,
        CASE WHEN reason IS NULL THEN 'queued' ELSE 'suppressed' END,reason,CASE WHEN reason IS NOT NULL THEN now() END,snapshot
      FROM candidates ON CONFLICT(attempt_key) DO NOTHING RETURNING id`,
          params: [
            payload.subjectId,
            context.jobId,
            context.workerId,
            runtime.channelId ?? copy.channel_id ?? null,
            JSON.stringify(desired),
            sourceArgument(payload),
          ],
        },
      ],
      { isolationLevel: "ReadCommitted" },
    );
    if (
      (propertyEvent || followup) &&
      ["queued", "running"].includes(String(reservations[1]?.[0]?.status))
    )
      throw Object.assign(Error("Waiting for the original enquiry delivery"), {
        code: "JOB_DEFERRED",
      });
  }
  const attempts = await query(
    followup
      ? `SELECT t.* FROM staff_notification_attempts t WHERE t.${column}=$1::uuid AND ${purpose}
        AND t.routing_snapshot->>'kind'='followup' AND t.routing_snapshot->>'followupBatchKey'=$2
        ORDER BY (t.routing_snapshot->>'recipientKind'='copy'),t.created_at,t.id`
      : `SELECT t.* FROM staff_notification_attempts t WHERE t.${column}=$1::uuid AND ${purpose}
        AND coalesce(t.routing_snapshot->>'kind','')<>'followup'
        ORDER BY (t.routing_snapshot->>'recipientKind'='copy'),t.created_at,t.id`,
    followup ? [payload.subjectId, batch!.batchKey] : [payload.subjectId],
  );
  const blocked = runtimeBlock(runtime, origin);
  if (blocked && attempts.some((t) => t.dispatch_state === "queued")) {
    await query(
      `UPDATE staff_notification_attempts t SET safe_error=$2,updated_at=now() WHERE t.${column}=$1::uuid AND ${purpose} AND t.dispatch_state='queued'
      ${followup ? "AND t.routing_snapshot->>'kind'='followup' AND t.routing_snapshot->>'followupBatchKey'=$3" : "AND coalesce(t.routing_snapshot->>'kind','')<>'followup'"}`,
      followup ? [payload.subjectId, blocked, batch!.batchKey] : [payload.subjectId, blocked],
    );
    throw retryableJobError(
      "ENQUIRY_FORWARD_NOT_READY",
      "查詢通知設定未就緒，目的地及原因已保存。",
    );
  }
  for (const attempt of attempts) {
    if (["accepted", "delivered"].includes(String(attempt.dispatch_state))) {
      summary.alreadySent++;
      continue;
    }
    if (["unknown", "dispatching"].includes(String(attempt.dispatch_state))) {
      summary.unknown++;
      continue;
    }
    if (attempt.dispatch_state !== "queued") {
      summary.blocked++;
      continue;
    }
    await context.checkpoint();
    const claim = randomUUID();
    let ownedClaim = claim;
    const frozen = attempt.routing_snapshot as Record<string, unknown>;
    if (followup ? frozen.kind !== "followup" : frozen.kind === "followup") continue;
    if (!followup && (frozen.triggerEventId ?? undefined) !== payload.triggerEventId) continue;
    const copyStatus =
      frozen.recipientKind === "copy" ? await receptionStatus(String(attempt.id), query) : "";
    const info = parseEnquiryInfoDispatchEvidence(frozen.info);
    const sourceWitness = parseEnquiryInfoSourceWitness(frozen.sourceWitness);
    const snapshotValid =
      info &&
      sourceWitness &&
      enquiryInfoEvidenceHash(info, sourceWitness) === frozen.frozenEvidenceHash &&
      frozen.source === payload.source &&
      frozen.subjectId === payload.subjectId &&
      info.channelId === runtime.channelId &&
      info.appId === env.WOZTELL_APP_ID &&
      info.companySenderPhone === normalizePhone(companyPhone());
    const eligibleSql = `r.id=t.forwarding_recipient_id AND r.version=t.recipient_version AND r.destination_reference=t.destination_reference_snapshot AND r.destination_type=t.routing_snapshot->>'destinationType' AND r.channel_id=t.channel_id_snapshot AND r.phone=t.routing_snapshot->>'recipientPhone' AND ${recipientReady} AND ${enquiryInfoDispatchEvidenceSql("t.routing_snapshot")} AND ${enquiryInfoCausalReceiptSql("t.routing_snapshot", propertyEvent, followup)} AND enquiry_forwarding_is_enabled($4)`;
    const args = [
      attempt.id,
      context.jobId,
      context.workerId,
      runtime.channelId,
      claim,
      sourceArgument(payload),
      payload.subjectId,
    ];
    const reserved = snapshotValid
      ? await query(
          `UPDATE staff_notification_attempts t SET dispatch_state='dispatching',claim_id=$5::uuid,job_id=$2::uuid,dispatch_started_at=now(),safe_error=NULL,updated_at=now()
      FROM enquiry_notification_recipients r,ops_jobs j WHERE t.id=$1::uuid AND t.dispatch_state='queued' AND ${eligibleSql} AND j.id=$2::uuid AND ${lease()} AND ${samePayload} RETURNING t.id`,
          args,
        )
      : [];
    if (!reserved.length) {
      await query(
        `UPDATE staff_notification_attempts SET dispatch_state='suppressed',safe_error='dispatch_eligibility_changed',finished_at=now(),updated_at=now() WHERE id=$1::uuid AND dispatch_state='queued' AND EXISTS(SELECT 1 FROM ops_jobs j WHERE j.id=$2::uuid AND j.status='running' AND j.lease_owner=$3 AND j.lease_expires_at>now() AND j.job_type='woztell.enquiry.forward' AND ${jobPayloadSql(payload, "$4", "$5")})`,
        [attempt.id, context.jobId, context.workerId, sourceArgument(payload), payload.subjectId],
      );
      summary.blocked++;
      continue;
    }
    let boundaryPassed = false,
      boundaryFailed = false,
      permitConsumed = false,
      sourceMismatch = false;
    const beforeSend = async () => {
      try {
        await context.checkpoint();
        runtime = runtimeOf();
        if (
          paused() ||
          runtimeBlock(runtime, origin) ||
          templateHash(runtime.template) !== templateHash(frozen.template) ||
          !(await resolveCurrent(frozen))
        )
          throw Error("runtime_or_routing_changed");
        const live = await query(
          `SELECT t.id FROM staff_notification_attempts t JOIN enquiry_notification_recipients r ON r.id=t.forwarding_recipient_id JOIN ops_jobs j ON j.id=t.job_id WHERE t.id=$1::uuid AND t.claim_id=$5::uuid AND t.dispatch_state='dispatching' AND t.job_id=$2::uuid AND ${eligibleSql} AND ${lease()} AND ${samePayload}`,
          args,
        );
        if (!live.length) throw Error("dispatch_eligibility_changed");
      } catch (error) {
        boundaryFailed = true;
        throw error;
      }
      boundaryPassed = true;
    };
    let result: EnquiryInfoSendResult | { state: "suppressed" } = { state: "unknown" };
    try {
      const staffTemplate = runtime.template!;
      const template = buildStaffTemplateResponse(staffTemplate, {
        name: String(route.customerName ?? ""),
        source: dispatchSource(
          staffTemplate,
          forwardingSourceLabel({ source: route.source, propertyNo: route.propertyNo, followup }),
          String(frozen.listingDetails ?? route.listingDetails ?? ""),
          copyStatus,
          route.customerMessage,
        ),
        context: route.customerMessage,
        phone: formatCustomerPhone(route.customerPhone),
        link: dispatchDetailLink(origin!, String(attempt.id)),
      });
      const binding: EnquiryInfoSendBinding = {
        purpose: "enq_forward_info",
        version: 1,
        appId: info!.appId,
        channelId: info!.channelId,
        companySenderPhone: info!.companySenderPhone,
        recipientPhone: String(frozen.recipientPhone),
        attemptId: String(attempt.id),
        operationId: claim,
        armId: info!.armId,
        providerProofAuditId: info!.providerProofAuditId,
        recipientVersion: Number(attempt.recipient_version),
        frozenEvidenceHash: String(frozen.frozenEvidenceHash),
        templateDigest: enquiryInfoTemplateDigest(runtime.template!, template),
      };
      const transport = transportFactory({
        privateValues: privateValues(env),
        resolvePermit: async (request) => {
          if (
            paused() ||
            permitConsumed ||
            Object.keys(request).length !== Object.keys(binding).length ||
            !Object.entries(binding).every(
              ([key, value]) => request[key as keyof EnquiryInfoSendBinding] === value,
            ) ||
            !(await resolveCurrent(frozen))
          )
            return null;
          const consumedClaim = randomUUID();
          const statements = enquiryInfoLockStatements(
            { appId: info!.appId, channelId: info!.channelId },
            [{ kind: "recipient_phone", phone: binding.recipientPhone }],
            [`woztell-phone:${binding.recipientPhone}`],
          );
          const rows = await transaction(
            [
              ...statements,
              {
                // CAS transfers this one reserved claim into its consumed permit. A second
                // process with the original operation id cannot cross the I/O boundary.
                statement: `WITH source_check AS MATERIALIZED (
                  SELECT ${enquiryInfoSourceWitnessSql("t.routing_snapshot", propertyEvent, followup)} AS matches
                  FROM staff_notification_attempts t WHERE t.id=$1::uuid
                ), permit AS (
                  UPDATE staff_notification_attempts t SET claim_id=$8::uuid,updated_at=now()
                  FROM enquiry_notification_recipients r,ops_jobs j
                  WHERE t.id=$1::uuid AND t.claim_id=$5::uuid AND t.dispatch_state='dispatching'
                    AND t.job_id=$2::uuid AND ${eligibleSql} AND j.id=t.job_id AND ${lease()} AND ${samePayload}
                    AND (SELECT matches FROM source_check) RETURNING t.id
                ) SELECT (SELECT id FROM permit) AS id,(SELECT matches FROM source_check) AS source_matches`,
                params: [...args, consumedClaim, ...enquiryInfoSourceWitnessParams],
              },
            ],
            { isolationLevel: "ReadCommitted" },
          );
          const checked = rows[rows.length - 1]?.[0];
          if (!checked?.id) {
            sourceMismatch = checked?.source_matches === false;
            return null;
          }
          ownedClaim = consumedClaim;
          permitConsumed = true;
          return paused() ? null : Object.freeze({ ...binding });
        },
      });
      result = await transport.sendTemplateByPhone({
        binding,
        templateContract: runtime.template!,
        template,
        beforeSend,
      });
      if (result.state === "accepted" && (!boundaryPassed || !permitConsumed))
        result = { state: "unknown" };
    } catch (error) {
      const preflight =
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "STAFF_NOTIFICATION_PREFLIGHT_BLOCKED";
      // The informational factory guarantees this code means no provider fetch,
      // including permit denial after beforeSend has already succeeded.
      if (preflight || (!boundaryPassed && boundaryFailed)) result = { state: "suppressed" };
    }
    await query(
      "UPDATE staff_notification_attempts SET dispatch_state=$3,evidence_kind=$4,provider_operation_id=$5,provider_accepted_at=CASE WHEN $3='accepted' THEN COALESCE(provider_accepted_at,now()) ELSE provider_accepted_at END,provider_acceptance_source=CASE WHEN $3='accepted' THEN COALESCE(provider_acceptance_source,'woztell_send_responses') ELSE provider_acceptance_source END,safe_error=CASE WHEN $3='unknown' THEN 'provider_outcome_unknown' WHEN $3='failed' THEN 'provider_refused' WHEN $3='suppressed' THEN CASE WHEN $6::boolean THEN 'source_witness_mismatch' ELSE 'dispatch_eligibility_changed' END ELSE NULL END,finished_at=now(),updated_at=now() WHERE id=$1::uuid AND claim_id=$2::uuid AND dispatch_state IN ('dispatching','unknown')",
      [
        attempt.id,
        ownedClaim,
        result.state,
        "evidenceKind" in result ? (result.evidenceKind ?? null) : null,
        "providerOperationId" in result ? (result.providerOperationId ?? null) : null,
        sourceMismatch,
      ],
    );
    if (result.state === "accepted") summary.accepted++;
    else if (result.state === "unknown") summary.unknown++;
    else summary.blocked++;
  }
  return { summary };
}
export { ENQUIRY_FORWARD_JOB, forwardingPhone };
export type { DbRow };
