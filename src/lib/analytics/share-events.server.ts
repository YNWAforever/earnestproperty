import "@tanstack/react-start/server-only";
import { parseAnalyticsDateRange } from "./reporting.ts";
import {
  mergeChannelOutcomes,
  mergeShareAnalyticsRows,
  parseShareEventInput,
  summarizeShareAnalytics,
  type ShareEventAttemptResult,
  type ShareAnalyticsReport,
} from "./share-events.ts";

type StaffActor = {
  staffId: string;
  roles: readonly string[];
};

type Ports = {
  requireAccess: (
    request: Request,
    roles: Array<"admin" | "manager">,
  ) => Promise<{ roles: readonly string[] }>;
  query: (statement: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>;
};

const MAX_REPORT_ROWS = 100;

function isMissingShareTableError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "");
  return (
    code === "42P01" ||
    (code === "42703" && message.includes("client_action_id")) ||
    message.includes('relation "share_events" does not exist') ||
    message.includes('column "client_action_id" does not exist')
  );
}

const SHARE_EVENT_ROWS_SQL = `
SELECT
  COALESCE(e.agent_staff_id::text, '') AS agent_id,
  COALESCE(s.name_zh, s.name_en, s.public_slug, '未命名代理') AS agent_name,
  count(*)::integer AS total,
  count(*) FILTER (WHERE e.entity_type = 'listing')::integer AS listing_shares,
  count(*) FILTER (WHERE e.entity_type = 'shortlist')::integer AS shortlist_shares,
  count(*) FILTER (WHERE e.entity_type = 'agent_hub')::integer AS hub_shares,
  count(*) FILTER (WHERE e.channel = 'copy')::integer AS copy_shares,
  count(*) FILTER (WHERE e.channel = 'whatsapp')::integer AS whatsapp_shares,
  count(*) FILTER (WHERE e.channel = 'native')::integer AS native_shares,
  count(*) FILTER (WHERE e.channel = 'poster')::integer AS poster_shares,
  count(*) FILTER (WHERE e.channel = 'print')::integer AS print_shares,
  count(*) FILTER (WHERE e.channel = 'qr')::integer AS qr_shares
FROM share_events e
LEFT JOIN staff_users s ON s.id = e.agent_staff_id
WHERE e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  AND e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
GROUP BY e.agent_staff_id, s.name_zh, s.name_en, s.public_slug
ORDER BY total DESC, agent_name ASC
LIMIT ${MAX_REPORT_ROWS}`;

const SHARE_OUTCOME_ROWS_SQL = `
WITH inquiry_counts AS (
  SELECT share_agent_id, count(*)::integer AS inquiries
  FROM inquiries
  WHERE share_agent_id IS NOT NULL
    AND created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
    AND created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  GROUP BY share_agent_id
),
lead_counts AS (
  SELECT share_agent_id, count(*)::integer AS leads
  FROM crm_leads
  WHERE share_agent_id IS NOT NULL
    AND created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
    AND created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  GROUP BY share_agent_id
),
agents AS (
  SELECT share_agent_id FROM inquiry_counts
  UNION
  SELECT share_agent_id FROM lead_counts
)
SELECT
  a.share_agent_id::text AS agent_id,
  COALESCE(s.name_zh, s.name_en, s.public_slug, '未命名代理') AS agent_name,
  COALESCE(i.inquiries, 0)::integer AS inquiries,
  COALESCE(l.leads, 0)::integer AS leads
FROM agents a
LEFT JOIN staff_users s ON s.id = a.share_agent_id
LEFT JOIN inquiry_counts i ON i.share_agent_id = a.share_agent_id
LEFT JOIN lead_counts l ON l.share_agent_id = a.share_agent_id
ORDER BY inquiries DESC, leads DESC, agent_name ASC
LIMIT ${MAX_REPORT_ROWS}`;

const CHANNEL_OUTCOME_ROWS_SQL = `
SELECT channel, sum(inquiries)::integer AS inquiries, sum(leads)::integer AS leads
FROM (
  SELECT to_jsonb(i)->>'share_channel' AS channel, count(*) AS inquiries, 0 AS leads
  FROM inquiries i
  WHERE i.share_agent_id IS NOT NULL
    AND i.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
    AND i.created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  GROUP BY 1
  UNION ALL
  SELECT to_jsonb(l)->>'share_channel' AS channel, 0 AS inquiries, count(*) AS leads
  FROM crm_leads l
  WHERE l.share_agent_id IS NOT NULL
    AND l.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
    AND l.created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  GROUP BY 1
) AS outcomes
GROUP BY channel
ORDER BY channel`;

const REFERRAL_EVENT_ROWS_SQL = `
SELECT
  COALESCE(e.agent_staff_id::text, '') AS agent_id,
  COALESCE(s.name_zh, s.name_en, s.public_slug, '未命名代理') AS agent_name,
  count(*) FILTER (WHERE e.event_type = 'link_open')::integer AS link_opens,
  count(*) FILTER (WHERE e.event_type = 'whatsapp_click')::integer AS whatsapp_clicks,
  count(*) FILTER (WHERE e.event_type = 'phone_click')::integer AS phone_clicks
FROM share_referral_events e
LEFT JOIN staff_users s ON s.id = e.agent_staff_id
WHERE e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  AND e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Hong_Kong')
  AND e.tracking_version = 2
GROUP BY e.agent_staff_id, s.name_zh, s.name_en, s.public_slug
ORDER BY link_opens DESC, agent_name ASC
LIMIT ${MAX_REPORT_ROWS}`;

export async function recordAdminShareEvent(
  actor: StaffActor,
  input: unknown,
  injected?: { query?: Ports["query"] },
): Promise<ShareEventAttemptResult> {
  const parsed = parseShareEventInput(input);
  const canShareForOthers = actor.roles.includes("admin") || actor.roles.includes("manager");
  if (!canShareForOthers && parsed.agentStaffId !== actor.staffId) {
    throw new Response("Forbidden", { status: 403 });
  }
  const query = injected?.query ?? (await import("../neon/db.server.ts")).queryRows;
  try {
    const inserted = await query(
      `INSERT INTO share_events(
         actor_staff_id, agent_staff_id, entity_type, channel, listing_no, item_count, client_action_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (actor_staff_id, client_action_id) DO NOTHING
       RETURNING id`,
      [
        actor.staffId,
        parsed.agentStaffId,
        parsed.entityType,
        parsed.channel,
        parsed.listingNo ?? null,
        parsed.itemCount,
        parsed.clientActionId,
      ],
    );
    return inserted.length > 0
      ? { status: "recorded", recorded: true, available: true }
      : { status: "duplicate", recorded: true, available: true };
  } catch (error) {
    if (isMissingShareTableError(error)) {
      return { status: "failed", recorded: false, available: false, reason: "schema" };
    }
    throw error;
  }
}

export async function fetchShareAnalyticsReport(
  input: unknown,
  request: Request,
  injected?: Ports,
): Promise<ShareAnalyticsReport> {
  const requireAccess =
    injected?.requireAccess ?? (await import("../neon/auth.server.ts")).requireStaffAccess;
  const actor = await requireAccess(request, ["admin", "manager"]);
  if (!actor.roles.some((role) => role === "admin" || role === "manager")) {
    throw new Response("Forbidden", { status: 403 });
  }
  let range;
  try {
    range = parseAnalyticsDateRange(input);
  } catch {
    throw new Response("請選擇有效日期，最多 90 日。", { status: 400 });
  }
  const query = injected?.query ?? (await import("../neon/db.server.ts")).queryRows;
  let shareEventsAvailable = true;
  let shareRows: Array<Record<string, unknown>> = [];
  try {
    const [availability] = await query(
      `SELECT to_regclass('share_events') IS NOT NULL AS available`,
      [],
    );
    shareEventsAvailable = availability?.available === true;
    if (shareEventsAvailable) {
      shareRows = await query(SHARE_EVENT_ROWS_SQL, [range.start, range.end]);
    }
  } catch (error) {
    if (isMissingShareTableError(error)) shareEventsAvailable = false;
    else throw new Response("未能載入分享統計，請稍後再試。", { status: 503 });
  }
  let referralEventsAvailable = true;
  let referralRows: Array<Record<string, unknown>> = [];
  try {
    const [availability] = await query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'share_referral_events' AND column_name = 'tracking_version'
       ) AS available`,
      [],
    );
    referralEventsAvailable = availability?.available === true;
    if (referralEventsAvailable) {
      referralRows = await query(REFERRAL_EVENT_ROWS_SQL, [range.start, range.end]);
    }
  } catch {
    referralEventsAvailable = false;
    referralRows = [];
  }
  try {
    const params = [range.start, range.end];
    const [outcomeRows, channelRows] = await Promise.all([
      query(SHARE_OUTCOME_ROWS_SQL, params),
      query(CHANNEL_OUTCOME_ROWS_SQL, params),
    ]);
    const agents = mergeShareAnalyticsRows(shareRows, outcomeRows, referralRows);
    const channels = mergeChannelOutcomes(channelRows);
    return {
      range,
      shareEventsAvailable,
      referralEventsAvailable,
      agents,
      channels,
      summary: {
        ...summarizeShareAnalytics(agents),
        inquiries: channels.reduce((total, channel) => total + channel.inquiries, 0),
        leads: channels.reduce((total, channel) => total + channel.leads, 0),
      },
    };
  } catch {
    throw new Response("未能載入分享統計，請稍後再試。", { status: 503 });
  }
}
