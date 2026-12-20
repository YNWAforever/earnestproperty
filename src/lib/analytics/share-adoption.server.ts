import "@tanstack/react-start/server-only";

import type { StaffAccess } from "../neon/auth.server.ts";
import { queryRows as defaultQueryRows } from "../neon/db.server.ts";
import { internalTestLeadSql } from "../neon/lead-test-data-sql";
import { notPrivateVoidedSql } from "../neon/private-enquiry-sql";
import { staffPhoneSql } from "../neon/staff-phone-sql";
import { parseAnalyticsDateRange, type AnalyticsDateRange } from "./reporting.ts";
import {
  summarizeShareAdoptionRows,
  type ShareAdoptionBoardData,
  type ShareAdoptionRow,
} from "./share-adoption.ts";

type QueryRows = (statement: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

function assertManager(actor: StaffAccess) {
  if (!actor.roles.some((role) => role === "admin" || role === "manager"))
    throw new Response("Forbidden", { status: 403 });
}

function shareAdoptionRangeSql(column: string) {
  if (!/^(?:l|viewing)\.[a-z_]+$/.test(column))
    throw new Error("shareAdoptionRangeSql: unsafe column");
  return `(${column} >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
    AND ${column} < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong'))`;
}

const IN_RANGE_LEAD = shareAdoptionRangeSql("l.created_at");
const IN_RANGE_VIEWING = shareAdoptionRangeSql("viewing.created_at");
const IN_RANGE_WON = shareAdoptionRangeSql("l.closed_won_at");

const HAS_NEXT_STEP_SQL = `EXISTS (
  SELECT 1 FROM crm_activities next_step
   WHERE next_step.lead_id = l.id
     AND (next_step.activity_type = 'viewing'
       OR (next_step.activity_type = 'follow_up' AND next_step.due_at IS NOT NULL))
)`;

const LATEST_INCOMPLETE_FOLLOW_UP_SQL = `COALESCE((
  SELECT current_follow_up.due_at
    FROM crm_activities current_follow_up
   WHERE current_follow_up.lead_id = l.id
     AND current_follow_up.activity_type = 'follow_up'
     AND current_follow_up.completed_at IS NULL
     AND current_follow_up.due_at IS NOT NULL
   ORDER BY current_follow_up.created_at DESC, current_follow_up.id DESC
   LIMIT 1
), 'infinity'::timestamptz)`;

const BASE_ROWS_SQL = `
WITH roster AS (
  SELECT
    s.id,
    s.display_order,
    COALESCE(
      NULLIF(trim(s.name_zh), ''),
      NULLIF(trim(s.name_en), ''),
      NULLIF(trim(s.public_slug), ''),
      'Sales'
    ) AS name,
    NULLIF(trim(s.public_slug), '') AS public_slug,
    (s.show_on_website IS TRUE AND NULLIF(trim(s.public_slug), '') IS NOT NULL) AS public_page_ready,
    COALESCE(s.created_at > now() - interval '7 days', false) AS new_joiner
  FROM staff_users s
  WHERE s.active = true
    AND EXISTS (
      SELECT 1 FROM staff_roles r
       WHERE r.staff_user_id = s.id AND r.role = 'agent'
    )
),
verified_share AS (
  SELECT
    l.share_agent_id AS staff_id,
    count(*) FILTER (WHERE ${IN_RANGE_LEAD})::int AS verified_share_enquiries,
    count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM crm_activities viewing
       WHERE viewing.lead_id = l.id
         AND viewing.activity_type = 'viewing'
         AND ${IN_RANGE_VIEWING}
    ))::int AS verified_viewings,
    count(*) FILTER (WHERE l.stage = 'closed_won' AND ${IN_RANGE_WON})::int AS verified_closed_won
  FROM crm_leads l
  LEFT JOIN crm_contacts c ON c.id = l.contact_id
  WHERE l.share_agent_id IS NOT NULL
    AND l.private_recorded_by IS NULL
    AND l.quality IS NULL
    AND ${notPrivateVoidedSql("l")}
    AND NOT ${staffPhoneSql("c.phone")}
    AND NOT ${internalTestLeadSql("l", "c")}
  GROUP BY l.share_agent_id
),
private_recorded AS (
  SELECT
    l.private_recorded_by AS staff_id,
    count(*) FILTER (WHERE ${IN_RANGE_LEAD})::int AS private_enquiries,
    count(*) FILTER (WHERE ${IN_RANGE_LEAD} AND ${HAS_NEXT_STEP_SQL})::int AS private_with_next_step
  FROM crm_leads l
  LEFT JOIN crm_contacts c ON c.id = l.contact_id
  WHERE l.private_recorded_by IS NOT NULL
    AND l.quality IS NULL
    AND ${notPrivateVoidedSql("l")}
    AND NOT ${staffPhoneSql("c.phone")}
    AND NOT ${internalTestLeadSql("l", "c")}
  GROUP BY l.private_recorded_by
),
private_overdue AS (
  SELECT
    l.assigned_agent_id AS staff_id,
    count(*)::int AS overdue_private_followups
  FROM crm_leads l
  LEFT JOIN crm_contacts c ON c.id = l.contact_id
  WHERE l.private_recorded_by IS NOT NULL
    AND l.assigned_agent_id IS NOT NULL
    AND l.stage NOT IN ('closed_won', 'closed_lost')
    AND l.quality IS NULL
    AND ${notPrivateVoidedSql("l")}
    AND NOT ${staffPhoneSql("c.phone")}
    AND NOT ${internalTestLeadSql("l", "c")}
    AND ${LATEST_INCOMPLETE_FOLLOW_UP_SQL} < now()
  GROUP BY l.assigned_agent_id
)
SELECT
  r.id::text AS staff_id,
  r.name,
  r.public_slug,
  r.public_page_ready,
  r.new_joiner,
  COALESCE(v.verified_share_enquiries, 0)::int AS verified_share_enquiries,
  COALESCE(v.verified_viewings, 0)::int AS verified_viewings,
  COALESCE(v.verified_closed_won, 0)::int AS verified_closed_won,
  COALESCE(p.private_enquiries, 0)::int AS private_enquiries,
  COALESCE(p.private_with_next_step, 0)::int AS private_with_next_step,
  COALESCE(o.overdue_private_followups, 0)::int AS overdue_private_followups
FROM roster r
LEFT JOIN verified_share v ON v.staff_id = r.id
LEFT JOIN private_recorded p ON p.staff_id = r.id
LEFT JOIN private_overdue o ON o.staff_id = r.id
ORDER BY r.display_order ASC, r.name ASC, r.id ASC`;

const SHARE_EVENTS_AVAILABLE_SQL = `SELECT to_regclass('share_events') IS NOT NULL AS available`;
const REFERRAL_EVENTS_AVAILABLE_SQL = `SELECT EXISTS (
  SELECT 1 FROM information_schema.columns
   WHERE table_name = 'share_referral_events' AND column_name = 'tracking_version'
) AS available`;
const SHARE_ACTIONS_SQL = `
SELECT
  e.agent_staff_id::text AS staff_id,
  count(*) FILTER (WHERE e.actor_staff_id = e.agent_staff_id)::int AS self_share_actions,
  count(*) FILTER (
    WHERE e.actor_staff_id IS NOT NULL AND e.actor_staff_id <> e.agent_staff_id
  )::int AS assisted_share_actions
FROM share_events e
WHERE e.agent_staff_id IS NOT NULL
  AND e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  AND e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
GROUP BY e.agent_staff_id`;
const REFERRAL_ACTIONS_SQL = `
SELECT
  e.agent_staff_id::text AS staff_id,
  count(*) FILTER (WHERE e.event_type = 'link_open')::int AS session_opens,
  count(*) FILTER (WHERE e.event_type = 'whatsapp_click')::int AS whatsapp_clicks,
  count(*) FILTER (WHERE e.event_type = 'phone_click')::int AS phone_clicks
FROM share_referral_events e
WHERE e.agent_staff_id IS NOT NULL
  AND e.tracking_version = 2
  AND e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  AND e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
GROUP BY e.agent_staff_id`;

function count(value: unknown, field: string): number {
  if (value === null || value === undefined) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 1e9)
    throw new Error(`INVALID_SHARE_ADOPTION_AGGREGATE:${field}`);
  return value;
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function indexByStaff(rows: readonly Record<string, unknown>[]) {
  const byStaff = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const staffId = typeof row.staff_id === "string" ? row.staff_id : null;
    if (staffId) byStaff.set(staffId, row);
  }
  return byStaff;
}

async function readOptional(
  query: QueryRows,
  available: boolean,
  statement: string,
  params: unknown[],
) {
  if (!available) return { available: false, rows: [] as Array<Record<string, unknown>> };
  try {
    return { available: true, rows: await query(statement, params) };
  } catch {
    return { available: false, rows: [] as Array<Record<string, unknown>> };
  }
}

export async function getShareAdoptionBoard(
  input: AnalyticsDateRange,
  actor: StaffAccess,
  injectedQuery?: QueryRows,
): Promise<ShareAdoptionBoardData> {
  assertManager(actor);
  const range = parseAnalyticsDateRange(input);
  const query: QueryRows =
    injectedQuery ??
    ((statement, params) =>
      defaultQueryRows(statement, params) as Promise<Array<Record<string, unknown>>>);
  const params = [range.start, range.end];
  const [shareProbeRows, referralProbeRows] = await Promise.all([
    query(SHARE_EVENTS_AVAILABLE_SQL),
    query(REFERRAL_EVENTS_AVAILABLE_SQL),
  ]);
  const shareAvailableProbe = shareProbeRows[0]?.available === true;
  const referralAvailableProbe = referralProbeRows[0]?.available === true;
  const [baseRows, shareResult, referralResult] = await Promise.all([
    query(BASE_ROWS_SQL, params),
    readOptional(query, shareAvailableProbe, SHARE_ACTIONS_SQL, params),
    readOptional(query, referralAvailableProbe, REFERRAL_ACTIONS_SQL, params),
  ]);
  const shareByStaff = indexByStaff(shareResult.rows);
  const referralByStaff = indexByStaff(referralResult.rows);
  const rows: ShareAdoptionRow[] = baseRows.map((raw) => {
    const staffId = typeof raw.staff_id === "string" ? raw.staff_id : "";
    if (!staffId) throw new Error("INVALID_SHARE_ADOPTION_ROW");
    const share = shareByStaff.get(staffId);
    const referral = referralByStaff.get(staffId);
    return {
      staffId,
      name: nullableText(raw.name) ?? "Sales",
      publicSlug: nullableText(raw.public_slug),
      publicPageReady: raw.public_page_ready === true,
      newJoiner: raw.new_joiner === true,
      selfShareActions: shareResult.available
        ? count(share?.self_share_actions, "self_share_actions")
        : null,
      assistedShareActions: shareResult.available
        ? count(share?.assisted_share_actions, "assisted_share_actions")
        : null,
      sessionOpens: referralResult.available
        ? count(referral?.session_opens, "session_opens")
        : null,
      whatsappClicks: referralResult.available
        ? count(referral?.whatsapp_clicks, "whatsapp_clicks")
        : null,
      phoneClicks: referralResult.available ? count(referral?.phone_clicks, "phone_clicks") : null,
      verifiedShareEnquiries: count(raw.verified_share_enquiries, "verified_share_enquiries"),
      verifiedViewings: count(raw.verified_viewings, "verified_viewings"),
      verifiedClosedWon: count(raw.verified_closed_won, "verified_closed_won"),
      privateEnquiries: count(raw.private_enquiries, "private_enquiries"),
      privateWithNextStep: count(raw.private_with_next_step, "private_with_next_step"),
      overduePrivateFollowUps: count(raw.overdue_private_followups, "overdue_private_followups"),
    };
  });
  const availability = {
    shareEventsAvailable: shareResult.available,
    referralEventsAvailable: referralResult.available,
  };
  return {
    range,
    generatedAt: new Date().toISOString(),
    ...availability,
    rows,
    summary: summarizeShareAdoptionRows(rows, availability),
  };
}
