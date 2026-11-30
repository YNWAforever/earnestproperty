import "@tanstack/react-start/server-only";

import { STAFF_ROLES } from "../control-plane/role-permissions.ts";
import type { StaffAccess, StaffRole } from "./auth.server.ts";
import { queryRows, type DbRow } from "./db.server.ts";
import { deriveTeamOnboarding } from "./team-onboarding-policy.ts";
import type { StaffWhatsappReadiness } from "./whatsapp-readiness.types.ts";
import type {
  AdminTeamAccountState,
  AdminTeamFilterState,
  AdminTeamInvitationState,
  AdminTeamList,
  AdminTeamListInput,
  AdminTeamMember,
  AdminTeamMemberDetail,
} from "./admin-team.types.ts";

type QueryRows = <T extends DbRow = DbRow>(statement: string, params?: unknown[]) => Promise<T[]>;
type Cursor = { createdAt: string; id: string };
type FetchStaffAccessSummary = (
  input: { staffId: string },
  actor: StaffAccess,
) => Promise<{
  owned: Record<string, number>;
  ownedTotal: number;
}>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Must track StaffRole (auth.server.ts): a role missing here is silently
// stripped from every Team projection and rejected as a filter, which is how
// members given the viewer role showed no roles at all.
const staffRoles = new Set<StaffRole>(STAFF_ROLES);
const filterStates = new Set<AdminTeamFilterState>(["active", "suspended", "invited", "attention"]);
const actionTypes = new Set([
  "invite",
  "resend_invitation",
  "password_reset",
  "session_revocation",
]);
const actionStates = new Set(["pending", "succeeded", "retryable_failure", "terminal_failure"]);
const base64urlPattern = /^[A-Za-z0-9_-]+$/;

// Internal lifecycle orchestration needs only these safe local identity fields.
// Keep this mapper here so staff-lifecycle never grows a second, incompatible
// Team-row interpretation or reaches credential/provider tables.
export function staffLifecycleMemberFromRow(row: Record<string, unknown> | undefined) {
  if (!row || typeof row.id !== "string" || !uuidPattern.test(row.id)) return null;
  if (typeof row.email !== "string" || !row.email.trim()) return null;
  return {
    id: row.id,
    email: row.email.trim().toLowerCase(),
    authUserId:
      typeof row.auth_user_id === "string" && row.auth_user_id.trim() ? row.auth_user_id : null,
    active: row.active === true,
  };
}

function invalid(message = "Invalid Team query."): never {
  throw new Response(message, { status: 400 });
}

function dateString(value: unknown) {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function requiredDate(value: unknown) {
  return dateString(value) ?? invalid("Invalid Team timestamp.");
}

function safeRoles(value: unknown): StaffRole[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (role): role is StaffRole => typeof role === "string" && staffRoles.has(role as StaffRole),
  );
}

function safeAction(value: unknown) {
  return typeof value === "string" && actionTypes.has(value) ? value : null;
}

function safeActionState(value: unknown) {
  return typeof value === "string" && actionStates.has(value) ? value : null;
}

function safeErrorCode(value: unknown) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,99}$/.test(value) ? value : null;
}

export function encodeAdminTeamCursor(cursor: Cursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function isRealUtcMicrosecondTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

export function decodeAdminTeamCursor(cursor: string | null | undefined): Cursor | null {
  if (!cursor) return null;
  try {
    if (!base64urlPattern.test(cursor)) return invalid("Invalid Team cursor.");
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.length === 0 || bytes.toString("base64url") !== cursor) {
      return invalid("Invalid Team cursor.");
    }
    const parsed = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
    if (
      !isRealUtcMicrosecondTimestamp(parsed.createdAt) ||
      typeof parsed.id !== "string" ||
      !uuidPattern.test(parsed.id)
    ) {
      return invalid("Invalid Team cursor.");
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return invalid("Invalid Team cursor.");
  }
}

function normalizedInput(input: AdminTeamListInput) {
  const q = input.q?.trim().toLowerCase();
  if (q && q.length > 200) invalid();
  if (input.role && !staffRoles.has(input.role)) invalid();
  if (input.state && !filterStates.has(input.state)) invalid();
  const limit = input.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) invalid();
  return {
    q: q || null,
    role: input.role ?? null,
    state: input.state ?? null,
    cursor: decodeAdminTeamCursor(input.cursor),
    limit,
  };
}

function invitationState(input: {
  action: string | null;
  state: string | null;
  expiresAt: string | null;
}): AdminTeamInvitationState {
  if (input.action !== "invite" && input.action !== "resend_invitation") return "none";
  if (input.state === "pending") return "pending";
  if (input.state === "retryable_failure" || input.state === "terminal_failure") return "failed";
  if (input.expiresAt && new Date(input.expiresAt).valueOf() <= Date.now()) return "expired";
  return "sent";
}

function memberFromRow(
  row: Record<string, unknown>,
  readiness: StaffWhatsappReadiness | null = null,
): AdminTeamMember {
  const expiresAt = dateString(row.latest_provider_expires_at);
  const action = safeAction(row.latest_action);
  const state = safeActionState(row.latest_action_state);
  const stateLabel = invitationState({ action, state, expiresAt });
  const authUserLinked = typeof row.auth_user_id === "string" && row.auth_user_id.length > 0;
  const registered = typeof row.neon_auth_user_id === "string" && row.neon_auth_user_id.length > 0;
  const account: AdminTeamAccountState = authUserLinked
    ? "linked"
    : !registered
      ? "unregistered"
      : row.neon_auth_email_verified === true
        ? "verified"
        : "unverified";
  const roles = safeRoles(row.roles);
  const onboarding = deriveTeamOnboarding({
    active: row.active === true,
    email: typeof row.email === "string" ? row.email : null,
    roles,
    branchId: typeof row.branch_id === "string" ? row.branch_id : null,
    account,
    emailVerified: row.neon_auth_email_verified === true ? true : registered ? false : null,
    invitation: stateLabel,
    readiness,
  });
  return {
    id:
      typeof row.id === "string" && uuidPattern.test(row.id)
        ? row.id
        : invalid("Invalid Team member."),
    name: typeof row.name === "string" ? row.name.trim() || null : null,
    email: typeof row.email === "string" ? row.email : null,
    roles,
    accessState: row.active === true ? "active" : "suspended",
    isDutyManager: row.is_duty_manager === true,
    invitationState: stateLabel,
    invitationRetryAfter: dateString(row.latest_retry_after),
    invitationExpiresAt: expiresAt,
    createdAt: requiredDate(row.created_at),
    updatedAt: requiredDate(row.updated_at),
    needsAttention: onboarding.attentionReasons.length > 0,
    onboarding,
  };
}

const latestActionSql = `
  LEFT JOIN LATERAL (
    SELECT action, state, safe_error_code, retry_after, provider_expires_at
    FROM staff_identity_actions
    WHERE target_staff_id = s.id
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  ) latest_action ON TRUE`;

export function createAdminTeamReadModel(
  dependencies: {
    queryRows?: QueryRows;
    fetchStaffAccessSummary?: FetchStaffAccessSummary;
    fetchStaffReadiness?: (actor: StaffAccess) => Promise<StaffWhatsappReadiness[]>;
  } = {},
) {
  const runQuery = dependencies.queryRows ?? queryRows;
  const readAccess = dependencies.fetchStaffAccessSummary;
  const readReadiness =
    dependencies.fetchStaffReadiness ??
    (dependencies.queryRows
      ? async () => []
      : async (actor: StaffAccess) => {
          try {
            return await (
              await import("./whatsapp-readiness.server.ts")
            ).listWhatsappStaffReadiness(actor);
          } catch {
            return [];
          }
        });

  return {
    async listAdminTeam(input: AdminTeamListInput, _actor: StaffAccess): Promise<AdminTeamList> {
      const filter = normalizedInput(input);
      const rows = await runQuery<Record<string, unknown>>(
        `WITH team_base AS (
           SELECT s.id::text AS id,
                  COALESCE(NULLIF(s.name_zh, ''), NULLIF(s.name_en, '')) AS name,
                  s.email,
                  s.auth_user_id, s.branch_id,
                  neon_user.id AS neon_auth_user_id,
                  neon_user.email_verified AS neon_auth_email_verified,
                  s.active,
                  s.is_duty_manager,
                  s.created_at,
                  s.updated_at,
                  to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor,
                  COALESCE(array_to_json(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL)), '[]'::json) AS roles,
                  COUNT(r.role) AS role_count, BOOL_OR(r.role='agent') AS agent_role,
                  latest_action.action AS latest_action,
                  latest_action.state AS latest_action_state,
                  latest_action.retry_after AS latest_retry_after,
                  latest_action.provider_expires_at AS latest_provider_expires_at
             FROM staff_users s
             LEFT JOIN staff_roles r ON r.staff_user_id = s.id
             ${latestActionSql}
             LEFT JOIN LATERAL (
               SELECT u.id::text AS id, u."emailVerified" AS email_verified
               FROM neon_auth."user" u WHERE s.email IS NOT NULL AND lower(u.email)=lower(s.email) LIMIT 1
             ) neon_user ON TRUE
            WHERE ($1::text IS NULL
                    OR COALESCE(NULLIF(s.name_zh, ''), NULLIF(s.name_en, '')) ILIKE '%' || $1 || '%'
                    OR s.email ILIKE '%' || $1 || '%')
              AND ($2::text IS NULL OR EXISTS (
                    SELECT 1 FROM staff_roles team_role
                    WHERE team_role.staff_user_id = s.id AND team_role.role::text = $2
                  ))
              AND ($3::text IS NULL
                    OR ($3 = 'active' AND s.active = true)
                    OR ($3 = 'suspended' AND s.active = false)
                    OR ($3 = 'invited' AND s.auth_user_id IS NULL
                        AND latest_action.action IN ('invite', 'resend_invitation')
                        AND latest_action.state IN ('pending', 'succeeded'))
                    OR ($3 = 'attention' AND (
                         latest_action.state IN ('retryable_failure', 'terminal_failure')
                         OR (latest_action.action IN ('invite', 'resend_invitation')
                             AND latest_action.provider_expires_at <= now())
                         OR (s.active AND (
                           NULLIF(btrim(s.email),'') IS NULL OR s.auth_user_id IS NULL
                           OR neon_user.email_verified IS DISTINCT FROM TRUE
                           OR NOT EXISTS(SELECT 1 FROM staff_roles sr WHERE sr.staff_user_id=s.id)
                           OR (s.branch_id IS NULL AND EXISTS(SELECT 1 FROM staff_roles sr WHERE sr.staff_user_id=s.id AND sr.role='agent'))
                         ))
                       )))

            GROUP BY s.id, latest_action.action, latest_action.state, latest_action.retry_after,
                     latest_action.provider_expires_at, neon_user.id, neon_user.email_verified
         ), team_counts AS (
           SELECT COUNT(*) FILTER (WHERE active) AS active_count,
                  COUNT(*) FILTER (WHERE NOT active) AS suspended_count,
                  COUNT(*) FILTER (WHERE auth_user_id IS NULL AND latest_action IN ('invite', 'resend_invitation')
                                   AND latest_action_state IN ('pending', 'succeeded')) AS invited_count,
                  COUNT(*) FILTER (WHERE latest_action_state IN ('retryable_failure', 'terminal_failure')
                                   OR (latest_action IN ('invite', 'resend_invitation')
                                       AND latest_provider_expires_at <= now())
                                   OR (active AND (NULLIF(btrim(email),'') IS NULL OR auth_user_id IS NULL
                                     OR neon_auth_email_verified IS DISTINCT FROM TRUE OR role_count=0
                                     OR (agent_role AND branch_id IS NULL)))) AS attention_count
           FROM team_base
         ), team_page AS (
           SELECT * FROM team_base
           WHERE ($4::timestamptz IS NULL OR (created_at, id::uuid) < ($4::timestamptz, $5::uuid))
           ORDER BY created_at DESC, id DESC
           LIMIT $6
         )
         SELECT team_page.*, team_counts.active_count, team_counts.invited_count,
                team_counts.suspended_count, team_counts.attention_count
         FROM team_counts
         LEFT JOIN team_page ON TRUE
         ORDER BY team_page.created_at DESC NULLS LAST, team_page.id DESC NULLS LAST`,
        [
          filter.q,
          filter.role,
          filter.state,
          filter.cursor?.createdAt ?? null,
          filter.cursor?.id ?? null,
          filter.limit + 1,
        ],
      );
      const sourceRows = rows.filter((row) => typeof row.id === "string");
      const page = sourceRows.slice(0, filter.limit);
      const countsRow = rows[0] ?? {};
      const count = (value: unknown) =>
        Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
      const last = page.at(-1);
      const readiness = new Map(
        (page.length ? await readReadiness(_actor) : []).map((item) => [item.staffId, item]),
      );
      return {
        members: page.map((row) => memberFromRow(row, readiness.get(String(row.id)) ?? null)),
        counts: {
          active: count(countsRow.active_count),
          invited: count(countsRow.invited_count),
          suspended: count(countsRow.suspended_count),
          attention: count(countsRow.attention_count),
        },
        nextCursor:
          sourceRows.length > filter.limit &&
          last &&
          typeof last.created_at_cursor === "string" &&
          typeof last.id === "string"
            ? encodeAdminTeamCursor({ createdAt: last.created_at_cursor, id: last.id })
            : null,
      };
    },

    async getAdminTeamMember(
      input: { staffId: string },
      actor: StaffAccess,
    ): Promise<AdminTeamMemberDetail> {
      if (!uuidPattern.test(input.staffId)) invalid("Invalid Team member.");
      const rows = await runQuery<Record<string, unknown>>(
        `SELECT s.id::text AS id,
                COALESCE(NULLIF(s.name_zh, ''), NULLIF(s.name_en, '')) AS name,
                s.email, s.auth_user_id, s.branch_id, s.active, s.is_duty_manager, s.created_at, s.updated_at,
                to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS version,
                COALESCE(array_to_json(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL)), '[]'::json) AS roles,
                latest_action.action AS latest_action, latest_action.state AS latest_action_state,
                latest_action.safe_error_code AS latest_safe_error_code,
                latest_action.retry_after AS latest_retry_after,
                latest_action.provider_expires_at AS latest_provider_expires_at,
                neon_user.id AS neon_auth_user_id,
                neon_user.email_verified AS neon_auth_email_verified,
                COALESCE((
                  SELECT json_agg(activity ORDER BY activity.created_at DESC, activity.id DESC)
                  FROM (
                    SELECT id::text AS id, action, outcome, created_at
                    FROM ops_audit_logs
                    WHERE resource_id = s.id::text
                    ORDER BY created_at DESC, id DESC
                    LIMIT 10
                  ) activity
                ), '[]'::json) AS activity
           FROM staff_users s
           LEFT JOIN staff_roles r ON r.staff_user_id = s.id
           ${latestActionSql}
           LEFT JOIN LATERAL (
             SELECT u.id::text AS id, u."emailVerified" AS email_verified
             FROM neon_auth."user" u
             WHERE s.email IS NOT NULL AND lower(u.email) = lower(s.email)
             LIMIT 1
           ) neon_user ON TRUE
          WHERE s.id = $1::uuid
          GROUP BY s.id, latest_action.action, latest_action.state, latest_action.safe_error_code,
                   latest_action.retry_after, latest_action.provider_expires_at,
                   neon_user.id, neon_user.email_verified`,
        [input.staffId],
      );
      const row = rows[0];
      if (!row) throw new Response("Team member not found.", { status: 404 });
      const readiness =
        (await readReadiness(actor)).find((item) => item.staffId === input.staffId) ?? null;
      const member = memberFromRow(row, readiness);
      const access = readAccess
        ? await readAccess({ staffId: input.staffId }, actor)
        : await (
            await import("./admin-data.server.ts")
          ).fetchStaffAccessSummary({ staffId: input.staffId }, actor);
      const rawActivity = Array.isArray(row.activity) ? row.activity : [];
      const recentActivity = rawActivity
        .filter(
          (item): item is Record<string, unknown> =>
            item !== null && typeof item === "object" && !Array.isArray(item),
        )
        .map((item) => ({
          id: typeof item.id === "string" ? item.id : "",
          action: typeof item.action === "string" ? item.action.slice(0, 100) : "",
          outcome: typeof item.outcome === "string" ? item.outcome.slice(0, 30) : "",
          createdAt: dateString(item.createdAt ?? item.created_at) ?? "",
        }))
        .filter((item) => item.id && item.action && item.outcome && item.createdAt);
      const authUserLinked = typeof row.auth_user_id === "string" && row.auth_user_id.length > 0;
      const registered =
        typeof row.neon_auth_user_id === "string" && row.neon_auth_user_id.length > 0;
      // The Neon Auth user id itself stays server-side: the client only needs
      // the state, and linking resolves the account again by email at write time.
      const account: AdminTeamAccountState = authUserLinked
        ? "linked"
        : !registered
          ? "unregistered"
          : row.neon_auth_email_verified === true
            ? "verified"
            : "unverified";
      return {
        member,
        identity: { authUserLinked, account },
        ownership: { counts: access.owned, total: access.ownedTotal },
        latestOperation: {
          action: safeAction(
            row.latest_action,
          ) as AdminTeamMemberDetail["latestOperation"]["action"],
          state: safeActionState(
            row.latest_action_state,
          ) as AdminTeamMemberDetail["latestOperation"]["state"],
          safeErrorCode: safeErrorCode(row.latest_safe_error_code),
          retryAfter: dateString(row.latest_retry_after),
        },
        recentActivity,
        version: typeof row.version === "string" && row.version ? row.version : member.updatedAt,
      };
    },
  };
}

const defaultReadModel = createAdminTeamReadModel();
export const listAdminTeam = defaultReadModel.listAdminTeam;
export const getAdminTeamMember = defaultReadModel.getAdminTeamMember;
