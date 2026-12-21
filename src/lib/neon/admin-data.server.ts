import "@tanstack/react-start/server-only";
export {
  recordPrivateEnquiry,
  searchPrivateEnquiryListings,
  getMyPrivateFollowUps,
  completePrivateFollowUp,
  reschedulePrivateFollowUp,
} from "./private-enquiry.server.ts";
import { getMyPrivateFollowUps } from "./private-enquiry.server.ts";
export {
  requestPrivateEnquiryHandoff,
  requestPrivateEnquiryCorrection,
  getMyPrivateEnquiryRequests,
  getPrivateEnquiryReview,
  resolvePrivateEnquiryRequest,
  correctPrivateEnquiryRecord,
  voidPrivateEnquiryRecord,
} from "./private-enquiry-review.server.ts";
import { conversationDeadline } from "@/lib/admin/ai-result-presentation";

import {
  addParam,
  booleanOrFalse,
  dateOrNull,
  getSql,
  numberOrNull,
  queryRows,
  stringOrEmpty,
  stringOrNull,
  transactionRows,
} from "./db.server";
import { leadBudgetError } from "../admin/lead-budget";
import { commandCenterKpis } from "../admin/command-center-queues.js";
import { reviewAudienceRows, resolveAudienceSelection } from "../admin/blast-review";
import { getPublicInventoryCounts } from "./public-inventory-counts.server";
import { isMissingCmsVideosTableError } from "./cms-videos-schema";
import { isMissingBranchesTableError } from "./branches-schema";
import type { StaffAccess } from "./auth.server";
import { staffPhoneSql } from "./staff-phone-sql";
import { notPrivateVoidedSql, staffResultNameSql } from "./private-enquiry-sql";
import { markedContactSql } from "./lead-quality-sql";
import { internalTestContactSql, internalTestLeadSql } from "./lead-test-data-sql";
import { compareDailyTasks, URGENT_REPLY_MS, waitingBucket } from "../admin/daily-work";
import { followUpWrite, type FollowUpAction } from "../admin/follow-up-actions";
import {
  DIRECT_SHARE_ROW_KEY,
  isShareResultsPeriod,
  normalizePrivateResultsRows,
  normalizeShareResultsRows,
  type PrivateUsageSummary,
  type SalesResultsData,
  type ShareResultRow,
  type ShareResultsData,
  type ShareResultsPeriod,
} from "../admin/share-results";
import { sharePeriodConditionSql, shareResultOutcomeSql } from "./share-results-sql";
import {
  actionableAwaitingHumanReplySql,
  actionableHandoffConditionsSql,
  conversationAwaitingHumanReplySql,
  conversationWaitingSinceSql,
  todayFollowupCutoffSql,
} from "./conversation-work-sql";
import {
  decideAgentProfileMutation,
  type AgentProfileIdentityInput,
  type AgentProfileMutationDecision,
  type AgentProfileSecurityTarget,
} from "./staff-security-policy";
import type { ShareAgentProfile } from "@/lib/property-share.js";
import type { WebsiteInquiryInput } from "./admin-data";
import type {
  AgentShareLinkContext,
  AdminAgentProfileInput,
  AdminAgentProfileMutationInput,
  AdminAgentProfileRow,
  AdminBranchOption,
  AdminLeadAiProfile,
  AdminCmsVideoInput,
  AdminAudienceInput,
  AdminCampaignInput,
  AdminCampaignFinishResult,
  AdminCampaignRequeueResult,
  AdminCampaignRetryPreview,
  AdminCampaignSendPreview,
  AdminCampaignRow,
  AdminConversationAiAssist,
  AdminConversationRow,
  AdminConversationUpdateInput,
  AdminDailyTasks,
  AdminFaqInput,
  AdminLeadActivityInput,
  AdminLeadViewingResult,
  AdminLeadRow,
  AdminLeadUpdateInput,
  AdminListingFiltersInput,
  AdminTransactionFiltersInput,
  AdminTransactionInput,
  AdminTransactionRow,
  AdminTodayTask,
  AdminAudiencePreview,
  AdminAiKnowledgeRebuildResult,
  AdminAiKnowledgeStatus,
  AdminCrmSegmentPreview,
  AdminCrmSegmentRow,
  CommandCenterData,
  CommandCenterKpis,
  CommandCenterRow,
  StaffAccessRole,
  StaffAccessSummary,
  StaffOwnedCounts,
} from "./admin-data.types";
import { getAiServerConfig } from "../ai/config.server.ts";
import { analyzeCrmLead, approveCrmAiTag, fetchCrmAiProfile } from "../ai/crm-enrichment.server.ts";
import { cancelCrmAnalysisRun } from "../ai/crm-analysis-runs.server";
import type { CrmSegmentFilters } from "../ai/ai-types";
import { isYouTubeVideoUrl } from "../youtube-video-url.js";
import {
  CMS_ROW_CHANGED,
  CMS_ROW_VERSION_REQUIRED,
  FAQ_ARCHIVED,
  FAQ_ARCHIVED_DUPLICATE,
  FAQ_RESTORE_CONFLICT,
  cmsRowFieldsJsonSql,
  cmsRowVersionSql,
  isCmsRowVersion,
} from "./cms-row-version";
import {
  listCrmSegments,
  materializeCrmSegment,
  previewCrmSegment,
  saveCrmSegment,
} from "../ai/segments.server.ts";
import {
  canPrepareAdminCampaignQueue,
  canQueueAdminCampaign,
  classifyCampaignDeliveryStatus,
  normalizeAdminPhone,
} from "./admin-workflow";
import {
  COMMAND_CENTER_ROW_LIMIT,
  HANDOFF_RECENT_HOURS,
  WHATSAPP_ACTIVE_HOURS,
  compareCommandCenterRows,
  computeLeadPriority,
  resolveWhatsappStatus,
} from "./command-center";
import { campaignRecipientPrimarySql, marketingIdentitySafeSql } from "./phone-identity.ts";
import {
  CAMPAIGN_FINISHED_NOT_SENDABLE,
  CAMPAIGN_REQUEUE_AUDIT_ACTION,
  CAMPAIGN_RETRY_CONTACT_CHANGED,
  CAMPAIGN_RETRY_STATUSES,
  campaignContactIdentityDigestSql,
  campaignDispatchableQueuedSql,
  campaignHasDeliveryHistorySql,
  campaignRetryBusySql,
  campaignRetryConsentSql,
  campaignRetryContactUnchangedSql,
  campaignRetryEligibleSql,
  campaignRetryStatusSql,
  retryableFailedRecipientSql,
} from "./campaign-retry.ts";
import { providerChannelId } from "../whatsapp-enquiries/wa-config.server";
import { estateRegistry } from "@/content/estate-registry";
import { estateManagerContact, managerRotationForEstate } from "@/content/estate-manager-rotation";
import {
  isMissingShareAttributionColumnError,
  isValidWebsiteListingNo,
  persistWebsiteInquiry,
} from "./website-inquiry.js";
import {
  persistListingAlert,
  LISTING_ALERT_CONSENT_TEXT,
  LISTING_ALERT_CONSENT_VERSION,
} from "./listing-alerts.js";
import {
  persistValuationLead,
  VALUATION_CONSENT_TEXT,
  VALUATION_CONSENT_VERSION,
} from "./valuation-leads.js";
import { woztellEnabled } from "../woztell/woztell.server";
import { UNKNOWN_RESOLUTION_MIN_AGE_MINUTES } from "../woztell/outbound-resolution.server";
import { readOptOutNearMiss } from "./whatsapp-opt-out-near-miss.server";
import { optOutVersionSql } from "./whatsapp-opt-out.server";
import { wakeAfterCommit } from "../control-plane/job-wake.server";
import { STAFF_ROLES } from "../control-plane/role-permissions";
import { canVerifyTransactions } from "./transaction-verify-policy";
import { LEAD_QUALITIES, isLeadQuality, type LeadQuality } from "./lead-quality";

/**
 * Row-ownership scope for the acting staff member.
 *
 * The Supabase -> Neon migration dropped the RLS policies that scoped agents to
 * their own rows (auth.uid() = agent_id / assigned_agent_id). This helper
 * restores that boundary in application code: admins and managers get
 * unrestricted access (null), while a plain agent is restricted to rows they
 * own. `properties.agent_id` and `crm_leads.assigned_agent_id` both reference
 * `staff_users.id`, which is `actor.staffId`.
 */
/** Upper bound on one bulk lead mutation. Keeps a mis-click or a runaway client
 * from rewriting the entire CRM in a single statement. */
export const BULK_LEAD_UPDATE_LIMIT = 200;

/**
 * The row-visibility scope for an actor: null means "all rows" (admin/manager),
 * otherwise the agent's own staff id. Exported because API routes outside this
 * module enforce the same scoping -- see api.admin.woztell.send.ts, which sends
 * real WhatsApp messages and must not let an agent act on another agent's
 * conversation. Keep one definition; a second copy is how they drift apart.
 */
export function agentScope(actor: StaffAccess): string | null {
  if (actor.roles.includes("admin") || actor.roles.includes("manager")) return null;
  return actor.roles.includes("agent") ? actor.staffId : null;
}

/**
 * Roles, active flag, per-table owned counts, AND the raw other-admin count
 * for one staff member.
 *
 * The raw count is internal-only: `updateStaffRoles` and `setStaffActive`
 * both need it (as an input to their own fresh decideStaffRoleChange /
 * decideStaffDeactivation calls, not this call's already-computed
 * `isLastAdmin`), and previously each re-ran this exact query themselves --
 * a third round-trip for a number this function already had in hand. Kept
 * out of the public `StaffAccessSummary` type deliberately: nothing else
 * needs it, and widening a public type to serve two internal callers is the
 * wrong direction.
 */
async function fetchStaffAccessSummaryWithCounts(
  input: { staffId: string },
  actor: StaffAccess,
): Promise<{ summary: StaffAccessSummary; otherAdminCount: number }> {
  const { STAFF_OWNERSHIP_COLUMNS, staffOwnershipCountSql } = await import("./staff-ownership");

  const { isProtectedStaffEmail } = await import("./auth.server");

  const roleRows = await queryRows(
    `SELECT s.active,
            s.email,
            COALESCE(
              array_to_json(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL)),
              '[]'::json
            ) AS roles,
            (
              SELECT count(*)::int
              FROM staff_roles other
              JOIN staff_users os ON os.id = other.staff_user_id
              WHERE other.role = 'admin'
                AND other.staff_user_id <> $1::uuid
                AND os.active = true
            ) AS other_admin_count
       FROM staff_users s
       LEFT JOIN staff_roles r ON r.staff_user_id = s.id
      WHERE s.id = $1::uuid
      GROUP BY s.id`,
    [input.staffId],
  );
  const row = roleRows[0];
  if (!row) throw new Response("Staff member not found.", { status: 404 });

  const roles = (Array.isArray(row.roles) ? row.roles : []).map(String) as StaffAccessRole[];
  const otherAdminCount = Number(row.other_admin_count ?? 0);

  const count = staffOwnershipCountSql(input.staffId);
  const countRows = await queryRows(count.statement, count.params);
  const countRow = countRows[0] ?? {};
  const owned = Object.fromEntries(
    STAFF_OWNERSHIP_COLUMNS.map(({ table }) => [table, Number(countRow[table] ?? 0)]),
  ) as StaffOwnedCounts;

  return {
    summary: {
      staffId: input.staffId,
      roles,
      active: row.active === true,
      isSelf: actor.staffId === input.staffId,
      isLastAdmin: roles.includes("admin") && otherAdminCount < 1,
      isProtected: isProtectedStaffEmail(stringOrNull(row.email)),
      owned,
      ownedTotal: Object.values(owned).reduce((total, value) => total + value, 0),
    },
    otherAdminCount,
  };
}

/**
 * Roles, active flag and per-table owned counts for one staff member.
 *
 * `isLastAdmin` is computed here rather than on the client: it decides whether
 * a privilege change is allowed, so it must come from the database at decision
 * time.
 */
export async function fetchStaffAccessSummary(
  input: { staffId: string },
  actor: StaffAccess,
): Promise<StaffAccessSummary> {
  const { summary } = await fetchStaffAccessSummaryWithCounts(input, actor);
  return summary;
}

const STAFF_ROLE_NAMES: readonly StaffAccessRole[] = STAFF_ROLES;

/**
 * True when a driver error is the division-by-zero that updateStaffRoles and
 * setStaffActive deliberately trigger inside a guarded SQL statement
 * (SQLSTATE 22012 -- see the comments on both functions). Postgres aborts the
 * whole transaction when this fires, so nothing else sent in the same
 * transactionRows() call -- an earlier DELETE, a later INSERT, an ownership
 * handover -- is left half-applied.
 *
 * The guard is deliberately NOT `CASE WHEN <safe> THEN true ELSE (1/0=0) END`
 * ANDed alongside the row-identifying predicate: verified empirically (throwaway
 * Postgres 17 container, EXPLAIN + actual execution under both the normal
 * planner and a forced sequential scan) that this obvious-looking form is
 * broken two different ways --
 *   1. `1/0` is a pure-literal subexpression. Postgres's constant folder
 *      simplifies it eagerly during planning, INSIDE the CASE branch,
 *      independent of whether that branch would ever be selected at runtime --
 *      it errors even during a plain EXPLAIN, on rows that don't need the
 *      guard at all, including the intended-safe path.
 *   2. Even once the divisor is replaced with something non-constant (so it
 *      can't be folded), if the guard predicate references only the bind
 *      parameter and not a column of the row being scanned, Postgres treats it
 *      as row-independent and hoists it into a one-time InitPlan/filter that
 *      runs once, unconditionally -- before the scan even determines whether a
 *      matching row exists. That fires the guard even when zero rows would
 *      ever match the DELETE/UPDATE at all.
 * The fix verified to behave correctly in every tested case (safe path, zero
 * rows to touch, real last-admin block, real safe removal, forced seq scan):
 * make the risky division's divisor a CASE whose WHEN condition redundantly
 * re-tests the row's own column (e.g. `target.role = 'admin'`), so Postgres
 * cannot fold it at plan time and cannot treat it as independent of the
 * specific row being examined -- it is only ever evaluated, and can only ever
 * fire, for the one row (if any) that both statements below actually target.
 */
function isZeroAdminGuardTrip(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return String((error as { code?: unknown }).code ?? "") === "22012";
}

/**
 * True when Postgres itself detected and refused a write-skew race
 * (SQLSTATE 40001), rather than our own guard tripping. This is why these two
 * transactions run at Serializable isolation: the guard's `EXISTS (... some
 * OTHER active admin ...)` reads a row this statement does not write, and the
 * other side's transaction writes that exact row while reading this one's --
 * two admins demoting each other at the same moment. Under the default Read
 * Committed isolation, each transaction's guard can see the other admin as
 * still "active" (neither has committed yet), so both pass and both commit --
 * this is the classic write-skew anomaly Postgres's Serializable mode exists
 * to catch. It catches it by aborting one side with 40001. This can also fire
 * for a conflict that has nothing to do with the admin invariant (e.g. two
 * concurrent ownership reassignments), so the message we surface for it stays
 * conflict-neutral rather than claiming it was specifically an admin change.
 */
function isSerializationConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return String((error as { code?: unknown }).code ?? "") === "40001";
}

const CONCURRENT_STAFF_ACCESS_CONFLICT_MESSAGE =
  "This change conflicted with another concurrent staff-access update. Please retry.";

/**
 * Replace a staff member's role set.
 *
 * Roles were previously writable only by the first-admin bootstrap, so
 * promoting someone required SQL against production. The guards are re-run here
 * against freshly-read state: the client's view of who is an admin can be stale
 * or forged.
 *
 * decideStaffRoleChange() is a pure, fast, specific guard, but it reads
 * otherAdminCount a moment before this function writes -- so two concurrent
 * requests can each read "someone else is still admin" and both proceed. The
 * DELETE below re-checks that live, inside the same transaction as the write:
 * when this change drops 'admin' from the role set, the row is only removed
 * if some OTHER active admin still exists at the instant the statement runs.
 * A failed check forces a genuine Postgres error (division by zero) instead
 * of quietly matching zero rows while the rest of the transaction commits
 * anyway -- see isZeroAdminGuardTrip. The pure guard above stays in place
 * unchanged: it is what gives a normal caller a fast, specific 400 without
 * ever reaching the database.
 *
 * A live re-check alone is not enough: two admins demoting each other at the
 * same instant can each read the other as still active before either has
 * committed (classic write skew), so the transaction also runs at
 * Serializable isolation whenever this write can drop admin -- see
 * isSerializationConflict -- which is what makes Postgres itself refuse the
 * anomaly rather than just narrowing the window.
 *
 * Whether the guarded DELETE is even included is decided by whether `admin`
 * is absent from the REQUESTED next role set (`nextRoles`), never by what the
 * `summary` snapshot said the target currently holds. A snapshot-based gate
 * is unsound in one direction: if the snapshot said "not admin" but a
 * concurrent grant lands before this write, omitting the guarded DELETE would
 * let that grant survive silently, while writeAudit and the return value
 * would still claim the requested (admin-less) role set -- a false audit
 * record on a privilege change. Including it unconditionally whenever
 * `nextRoles` excludes admin is safe and self-correcting either way: the
 * statement's own row-identifying predicate means it only ever matches (and
 * therefore only ever evaluates its guard) against the target's actual
 * 'admin' row, if one exists at write time -- see isZeroAdminGuardTrip for
 * how that is verified, not assumed.
 */
export async function updateStaffRoles(
  input: { staffId: string; roles: StaffAccessRole[] },
  actor: StaffAccess,
) {
  const { decideStaffRoleChange } = await import("./staff-security-policy");

  // Membership is checked against the ORIGINAL array, before deduping: a
  // Set collapses duplicates first, so checking length-after-dedupe against
  // length-before conflated "has an unknown role" with "has a repeat of a
  // valid one" -- `{ roles: ["admin","admin"] }` was rejected as "Unknown
  // staff role" even though every entry was valid. Duplicates are fine and
  // should just collapse; only an actually-unrecognised role is an error.
  if (input.roles.some((role) => !STAFF_ROLE_NAMES.includes(role))) {
    throw new Response("Unknown staff role.", { status: 400 });
  }
  const nextRoles = Array.from(new Set(input.roles));

  const { summary, otherAdminCount } = await fetchStaffAccessSummaryWithCounts(
    { staffId: input.staffId },
    actor,
  );

  const decision = decideStaffRoleChange({
    actorRoles: actor.roles,
    actorStaffId: actor.staffId,
    targetStaffId: input.staffId,
    currentRoles: summary.roles,
    nextRoles,
    otherAdminCount,
    targetIsProtected: summary.isProtected,
  });
  if (!decision.allowed) {
    const status =
      decision.reason === "not-admin" || decision.reason === "protected-account" ? 403 : 400;
    throw new Response(decision.reason, { status });
  }

  // Whether the write COULD drop 'admin' -- decided from the request, not the
  // (possibly stale) summary snapshot. See the doc comment above.
  const dropsAdmin = !nextRoles.includes("admin");

  // Delete-then-insert inside one transaction: a role set is replaced whole, and
  // a half-applied change could leave someone with no roles at all.
  //
  // Non-admin roles are always safe to drop outright -- dropping 'manager' or
  // 'agent' carries no lockout risk. The admin row is only ever touched by the
  // second statement, and only when dropsAdmin is true; that statement's own
  // WHERE clause is what makes it a safe no-op when the target turns out not
  // to hold admin at all.
  //
  // The guard's shape is load-bearing, not stylistic -- see isZeroAdminGuardTrip
  // for what was verified and why the obvious `AND (CASE WHEN <safe> THEN
  // true ELSE (1/0=0) END)` form is broken. Concretely: the divisor is a CASE
  // (not a bare literal, so it cannot be constant-folded at plan time), and
  // that CASE's WHEN redundantly re-tests `target.role = 'admin'` -- a column
  // of the scanned row, not just the bind parameter -- so Postgres cannot
  // treat the guard as row-independent and hoist it ahead of the scan. Both
  // properties were required; either alone still misfired in testing.
  //
  // The final SELECT is part of THIS transaction, not a separate call after
  // it: appended as the last statement in the same array and read off the
  // same transactionRows() result, it sees exactly this transaction's own
  // writes and nothing committed after it -- there is no window between
  // commit and read for a third party's change to land and be misattributed
  // to this call in the audit trail / return value.
  let results;
  try {
    results = await transactionRows(
      [
        {
          statement: `DELETE FROM staff_roles WHERE staff_user_id = $1::uuid AND role <> 'admin'::staff_role`,
          params: [input.staffId],
        },
        ...(dropsAdmin
          ? [
              {
                statement: `
                DELETE FROM staff_roles AS target
                WHERE target.staff_user_id = $1::uuid
                  AND target.role = 'admin'::staff_role
                  AND (
                    1 / (
                      CASE
                        WHEN target.role = 'admin'::staff_role AND EXISTS (
                          SELECT 1
                          FROM staff_roles other
                          JOIN staff_users os ON os.id = other.staff_user_id
                          WHERE other.role = 'admin'::staff_role
                            AND other.staff_user_id <> target.staff_user_id
                            AND os.active = true
                        ) THEN 1
                        ELSE 0
                      END
                    ) = 1
                  )
              `,
                params: [input.staffId] as unknown[],
              },
            ]
          : []),
        ...nextRoles.map((role) => ({
          statement: `INSERT INTO staff_roles (staff_user_id, role) VALUES ($1::uuid, $2::staff_role)
          ON CONFLICT (staff_user_id, role) DO NOTHING`,
          params: [input.staffId, role] as unknown[],
        })),
        {
          statement: `SELECT COALESCE(array_to_json(array_agg(role)), '[]'::json) AS roles
                         FROM staff_roles WHERE staff_user_id = $1::uuid`,
          params: [input.staffId] as unknown[],
        },
      ],
      // Only the admin-dropping path needs Serializable: it is the only case
      // where this transaction's guard reads a row it does not write while
      // depending on another transaction not writing it concurrently.
      dropsAdmin ? { isolationLevel: "Serializable" } : {},
    );
  } catch (error) {
    if (dropsAdmin && isZeroAdminGuardTrip(error)) {
      throw new Response("last-admin", { status: 400 });
    }
    if (dropsAdmin && isSerializationConflict(error)) {
      throw new Response(CONCURRENT_STAFF_ACCESS_CONFLICT_MESSAGE, { status: 409 });
    }
    throw error;
  }

  const rolesAfterRow = results[results.length - 1]?.[0];
  const rolesAfter = (Array.isArray(rolesAfterRow?.roles) ? rolesAfterRow.roles : []).map(
    String,
  ) as StaffAccessRole[];

  await writeAudit(actor.staffId, "staff.roles.update", "staff_user", input.staffId, {
    before: summary.roles,
    after: rolesAfter,
  });
  return { ok: true as const, roles: rolesAfter };
}

/**
 * Deactivate or reactivate a staff member.
 *
 * Deactivating also hands over everything they own. agentScope() hides rows
 * assigned to another agent, so leaving assignments behind makes a departing
 * colleague's leads and live WhatsApp threads invisible to everyone who should
 * now be working them.
 *
 * The reassignment and the active flag go in ONE transaction: a partial
 * handover would leave work stranded on a disabled account with no record of
 * what moved.
 *
 * decideStaffDeactivation() reads otherAdminCount a moment before this
 * function writes -- the same TOCTOU window as updateStaffRoles above. The
 * deactivation UPDATE re-checks live, inside the same transaction as the
 * write and the handover: it only takes effect when the target isn't an
 * admin, or some OTHER active admin still exists at the instant it runs. A
 * failed check forces a genuine Postgres error (division by zero, see
 * isZeroAdminGuardTrip) rather than quietly matching zero rows -- which would
 * otherwise let the ownership handover commit while the account stayed
 * active and admin, silently stranding the very work it was meant to protect.
 *
 * Every deactivation runs at Serializable isolation (see isSerializationConflict
 * on updateStaffRoles for why a live re-check alone still allows write skew
 * between two admins deactivating each other at the same instant). This is
 * unconditional rather than gated on "is the target currently an admin",
 * because that flag would itself come from a read taken moments earlier and
 * so could be stale for the one case that matters most: a concurrent grant of
 * admin to this exact target in between.
 */
export async function setStaffActive(
  input: { staffId: string; active: boolean; reassignToStaffId?: string | null },
  actor: StaffAccess,
) {
  const { decideStaffDeactivation } = await import("./staff-security-policy");
  const { STAFF_OWNERSHIP_COLUMNS, staffOwnershipCountSql, staffReassignStatements } =
    await import("./staff-ownership");

  if (input.active) {
    if (input.reassignToStaffId) {
      throw new Response("Reactivation does not take a successor.", { status: 400 });
    }
    // RETURNING id, not a bare UPDATE: the reactivate branch skips
    // fetchStaffAccessSummary (no lockout risk in gaining active status, so
    // no need for its 404-on-missing check) -- but that meant a nonexistent
    // staffId matched zero rows here and STILL audited "staff.reactivate" and
    // returned { ok: true }, same as a real success. A write path auditing a
    // change that never happened is exactly the kind of false record item 5
    // exists to catch.
    const reactivateRows = await queryRows(
      `UPDATE staff_users SET active = true, updated_at = now() WHERE id = $1::uuid RETURNING id`,
      [input.staffId],
    );
    if (!reactivateRows[0]) {
      throw new Response("Staff member not found.", { status: 404 });
    }
    await writeAudit(actor.staffId, "staff.reactivate", "staff_user", input.staffId, {});
    return { ok: true as const, reassigned: null };
  }

  const { summary, otherAdminCount } = await fetchStaffAccessSummaryWithCounts(
    { staffId: input.staffId },
    actor,
  );
  const reassignToStaffId = input.reassignToStaffId?.trim() || null;

  const decision = decideStaffDeactivation({
    actorRoles: actor.roles,
    actorStaffId: actor.staffId,
    targetStaffId: input.staffId,
    targetRoles: summary.roles,
    otherAdminCount,
    ownedTotal: summary.ownedTotal,
    reassignToStaffId,
    targetIsProtected: summary.isProtected,
  });
  if (!decision.allowed) {
    const status =
      decision.reason === "not-admin" || decision.reason === "protected-account" ? 403 : 400;
    throw new Response(decision.reason, { status });
  }

  if (reassignToStaffId) {
    const successorRows = await queryRows(
      `SELECT id FROM staff_users WHERE id = $1::uuid AND active = true`,
      [reassignToStaffId],
    );
    if (!successorRows[0]) {
      throw new Response("The successor must be an active staff member.", { status: 400 });
    }
  }

  // Same guarded, forced-error technique as updateStaffRoles' admin-role
  // DELETE -- see isZeroAdminGuardTrip for what was verified and why. This
  // UPDATE always targets the row (`target.id = $1`, not `AND role =
  // 'admin'`), so it is not naturally a no-op when the target turns out not
  // to be admin the way the DELETE's `role = 'admin'` predicate is; the first
  // WHEN branch below (`NOT EXISTS admin role for target`) is what makes the
  // non-admin case safe instead. The risky division's divisor is a CASE that
  // redundantly re-tests `target.id = $1::uuid` in every branch -- a column
  // of the scanned row, not just the bind parameter -- for the same reason as
  // updateStaffRoles: without that, Postgres can (and in testing, did) treat
  // the guard as independent of which row is being examined and evaluate it
  // before the scan even determines there is a matching row at all.
  //
  // Gating Serializable on summary.roles (read a moment earlier) would reopen
  // exactly the staleness gap this function exists to close -- a concurrent
  // grant of admin to this target, between that read and this write, would
  // run the deactivation at plain Read Committed. So Serializable is
  // unconditional here, for every deactivation, not just ones summary.roles
  // already knew were admins.
  //
  // The ownership-count SELECT below is the first statement, not a read of
  // `summary.owned` from before this transaction: `summary` can be stale by
  // the time this write runs (new work could have been assigned to the
  // target in between), and because this whole transaction is Serializable,
  // every statement in it shares ONE fixed snapshot -- so a count taken here,
  // before the reassignment UPDATEs run, is exactly what those UPDATEs are
  // about to move, not an approximation of it. It has to run before the
  // reassignment, not after: after, the rows have already been rewritten to
  // point at the successor, so counting the target's ownership at that point
  // would just count zero.
  const countSql = staffOwnershipCountSql(input.staffId);
  let results;
  try {
    results = await transactionRows(
      [
        { statement: countSql.statement, params: countSql.params },
        ...(reassignToStaffId ? staffReassignStatements(input.staffId, reassignToStaffId) : []),
        {
          statement: `
          UPDATE staff_users AS target
          SET active = false, updated_at = now()
          WHERE target.id = $1::uuid
            AND (
              1 / (
                CASE
                  WHEN target.id = $1::uuid AND NOT EXISTS (
                    SELECT 1 FROM staff_roles r
                    WHERE r.staff_user_id = target.id AND r.role = 'admin'::staff_role
                  ) THEN 1
                  WHEN target.id = $1::uuid AND EXISTS (
                    SELECT 1
                    FROM staff_roles other
                    JOIN staff_users os ON os.id = other.staff_user_id
                    WHERE other.role = 'admin'::staff_role
                      AND other.staff_user_id <> target.id
                      AND os.active = true
                  ) THEN 1
                  ELSE 0
                END
              ) = 1
            )
        `,
          params: [input.staffId],
        },
      ],
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (isZeroAdminGuardTrip(error)) {
      throw new Response("last-admin", { status: 400 });
    }
    if (isSerializationConflict(error)) {
      throw new Response(CONCURRENT_STAFF_ACCESS_CONFLICT_MESSAGE, { status: 409 });
    }
    throw error;
  }

  const countRow = results[0]?.[0] ?? {};
  const reassignedCounts = Object.fromEntries(
    STAFF_OWNERSHIP_COLUMNS.map(({ table }) => [table, Number(countRow[table] ?? 0)]),
  ) as StaffOwnedCounts;

  await writeAudit(actor.staffId, "staff.deactivate", "staff_user", input.staffId, {
    successorStaffId: reassignToStaffId,
    counts: reassignedCounts,
  });
  return { ok: true as const, reassigned: reassignedCounts };
}

function normalizeAgentPublicSlug(value: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) throw new Error("Public slug must contain letters or numbers.");
  return slug;
}

function agentProfileSlugConflictError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const dbError = error as { code?: unknown; constraint?: unknown };
  return (
    String(dbError.code ?? "") === "23505" &&
    String(dbError.constraint ?? "") === "staff_users_public_slug_unique"
  );
}

function assertAgentProfileEditor(actor: StaffAccess) {
  if (actor.roles.includes("admin") || actor.roles.includes("manager")) return;
  throw new Response("Forbidden", { status: 403 });
}

async function fetchAgentProfileSecurityTarget(
  id: string,
): Promise<AgentProfileSecurityTarget | null> {
  const rows = await queryRows(
    `
    SELECT
      s.auth_user_id,
      s.email,
      s.active,
      COALESCE(array_to_json(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL)), '[]'::json) AS roles
    FROM staff_users s
    LEFT JOIN staff_roles r ON r.staff_user_id = s.id
    WHERE s.id = $1
    GROUP BY s.id
    LIMIT 1
    `,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    authUserId: stringOrNull(row.auth_user_id),
    email: stringOrNull(row.email),
    active: row.active === true,
    roles: Array.isArray(row.roles) ? row.roles.map(String) : [],
  };
}

async function agentProfileMutationDecision(
  input: AdminAgentProfileMutationInput,
  actor: StaffAccess,
): Promise<{
  decision: Extract<AgentProfileMutationDecision, { allowed: true }>;
  identity: AgentProfileIdentityInput;
} | null> {
  assertAgentProfileEditor(actor);
  const target = input.id ? await fetchAgentProfileSecurityTarget(input.id) : null;
  if (input.id && !target) return null;
  const hasOwn = (key: "auth_user_id" | "email" | "active") =>
    Object.prototype.hasOwnProperty.call(input, key);
  const identity: AgentProfileIdentityInput = {
    auth_user_id: hasOwn("auth_user_id")
      ? (input.auth_user_id ?? null)
      : (target?.authUserId ?? null),
    email: hasOwn("email") ? (input.email ?? null) : (target?.email ?? null),
    active: hasOwn("active") ? input.active === true : (target?.active ?? true),
  };
  const decision = decideAgentProfileMutation(actor.roles, identity, target);
  if (!decision.allowed) throw new Response("Forbidden", { status: 403 });
  return { decision, identity };
}

function nullableTrim(value: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function mapAdminAgentProfile(row: Record<string, unknown>): AdminAgentProfileRow {
  return {
    id: stringOrEmpty(row.id),
    auth_user_id: stringOrNull(row.auth_user_id),
    email: stringOrNull(row.email),
    name_zh: stringOrNull(row.name_zh),
    name_en: stringOrNull(row.name_en),
    job_title: stringOrNull(row.job_title),
    phone: stringOrNull(row.phone),
    whatsapp: stringOrNull(row.whatsapp),
    licence_no: stringOrNull(row.licence_no),
    avatar_url: stringOrNull(row.avatar_url),
    branch: stringOrNull(row.branch),
    branch_id: stringOrNull(row.branch_id),
    bio: stringOrNull(row.bio),
    specialties: Array.isArray(row.specialties) ? row.specialties.map(String) : [],
    served_estate_slugs: Array.isArray(row.served_estate_slugs)
      ? row.served_estate_slugs.map(String)
      : [],
    public_slug: stringOrNull(row.public_slug),
    show_on_website: row.show_on_website === true,
    display_order: numberOrNull(row.display_order) ?? 0,
    active: row.active === true,
    created_at: dateOrNull(row.created_at),
    updated_at: dateOrNull(row.updated_at),
  };
}

export type AdminPropertyInput = {
  id?: string;
  listing_no: string;
  title_zh: string;
  title_en: string | null;
  deal_type: "sale" | "rent";
  estate_id: string | null;
  district_slug: string;
  address: string | null;
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floor: string | null;
  description: string | null;
  features: string[];
  status: "draft" | "active" | "sold" | "rented" | "offline";
  featured: boolean;
  images: string[];
  agent_id: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  video_url?: string | null;
};

type AdminListingInput = AdminListingFiltersInput & { limit?: number };
type AudienceFilters = AdminAudienceInput["filters"];
type AudienceSummary = {
  total: number;
  eligible: number;
  optedOut: number;
  missingPhone: number;
  notOptedIn: number;
  uniqueExcluded: number;
  identityUnsafe: number;
  duplicatePhone: number;
};

// Extended to carry the same filter vocabulary as fetchSegmentContacts
// (segments.server.ts) -- budget range, recency, opt-in requirement, multiple
// estates, district -- so a segment's filters translate onto an audience
// without silently dropping the ones an audience previously had no field for.
// See createAdminAudienceFromSegment.
const RECIPIENT_ELIGIBILITY_SQL = `
SELECT DISTINCT ON (c.id) c.id, c.normalized_phone, c.whatsapp_member_id, c.opt_in_whatsapp,
  c.opted_out_whatsapp, ${marketingIdentitySafeSql("c")} AS identity_safe
FROM crm_contacts c
LEFT JOIN crm_leads l ON l.contact_id = c.id
LEFT JOIN properties p ON p.id = l.property_id
LEFT JOIN estates estate ON estate.id = p.estate_id
WHERE ($1::text IS NULL OR l.intent = $1)
  AND ($2::text IS NULL OR c.source = $2)
  AND ($3::uuid IS NULL OR c.assigned_agent_id = $3::uuid OR l.assigned_agent_id = $3::uuid)
  AND ($4::text[] IS NULL OR l.preferred_estates && $4::text[] OR estate.slug = ANY($4::text[]))
  AND ($5::text IS NULL OR p.district_slug = $5 OR estate.district_slug = $5)
  AND ($6::numeric IS NULL OR l.budget_max IS NULL OR l.budget_max >= $6)
  AND ($7::numeric IS NULL OR l.budget_min IS NULL OR l.budget_min <= $7)
  AND ($8::int IS NULL OR l.updated_at >= now() - ($8::text || ' days')::interval)
  AND ($9::boolean = false OR c.opt_in_whatsapp = true)
ORDER BY c.id, l.updated_at DESC NULLS LAST, l.created_at DESC NULLS LAST
`;

function rowDate(value: unknown) {
  return dateOrNull(value) ?? new Date().toISOString();
}

function requireNonEmpty(value: string | null | undefined, label: string) {
  if (!value?.trim()) throw new Error(`${label} is required`);
}

function optionalText(value: unknown) {
  const text = stringOrNull(value)?.trim();
  return text || undefined;
}

function normalizeAudienceFilters(filters: AudienceFilters | null | undefined): AudienceFilters {
  // An empty array must become undefined, not `[]`: `$4::text[] IS NULL` would
  // be false for `[]`, and `preferred_estates && ARRAY[]` is always false --
  // silently excluding every contact instead of matching "any estate".
  const estates = Array.isArray(filters?.estates)
    ? filters.estates.map((value) => String(value).trim()).filter(Boolean)
    : [];
  return {
    intent: optionalText(filters?.intent),
    source: optionalText(filters?.source),
    estates: estates.length ? estates : undefined,
    district_slug: optionalText(filters?.district_slug),
    assigned_agent_id: optionalText(filters?.assigned_agent_id),
    budget_min: numberOrNull(filters?.budget_min) ?? undefined,
    budget_max: numberOrNull(filters?.budget_max) ?? undefined,
    last_activity_days: numberOrNull(filters?.last_activity_days) ?? undefined,
    require_whatsapp_opt_in: filters?.require_whatsapp_opt_in === true ? true : undefined,
  };
}

function audienceFiltersFromRecord(value: Record<string, unknown>): AudienceFilters {
  // `estate` (singular string) is the pre-migration shape stored by any
  // audience saved before estates became an array; still parsed so an old row
  // doesn't silently lose its filter.
  const legacyEstate = optionalText(value.estate);
  const estates = Array.isArray(value.estates)
    ? value.estates
    : legacyEstate
      ? [legacyEstate]
      : undefined;
  return normalizeAudienceFilters({
    intent: optionalText(value.intent),
    source: optionalText(value.source),
    estates,
    district_slug: optionalText(value.district_slug),
    assigned_agent_id: optionalText(value.assigned_agent_id),
    budget_min: numberOrNull(value.budget_min) ?? undefined,
    budget_max: numberOrNull(value.budget_max) ?? undefined,
    last_activity_days: numberOrNull(value.last_activity_days) ?? undefined,
    require_whatsapp_opt_in: value.require_whatsapp_opt_in === true ? true : undefined,
  });
}

function parseAudienceFilters(value: unknown): AudienceFilters {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      return audienceFiltersFromRecord(parsed);
    } catch {
      return {};
    }
  }
  if (typeof value === "object") return audienceFiltersFromRecord(value as Record<string, unknown>);
  return {};
}

function audienceFilterParams(filters: AudienceFilters) {
  const normalized = normalizeAudienceFilters(filters);
  return [
    normalized.intent ?? null,
    normalized.source ?? null,
    normalized.assigned_agent_id ?? null,
    normalized.estates?.length ? normalized.estates : null,
    normalized.district_slug ?? null,
    normalized.budget_min ?? null,
    normalized.budget_max ?? null,
    normalized.last_activity_days ?? null,
    normalized.require_whatsapp_opt_in === true,
  ];
}

function isEligibleAudienceRow(row: Record<string, unknown>) {
  return (
    Boolean(row.normalized_phone) &&
    row.opt_in_whatsapp === true &&
    row.opted_out_whatsapp === false &&
    row.identity_safe !== false
  );
}

/**
 * FX-12 fix round 1 (I-3): within one phone, keep the contact WhatsApp knows (it has
 * a member id), then the canonical stored spelling, then the lowest id. Without this
 * a member-less 00852 or 8-digit duplicate could win and the real customer would
 * get nothing.
 */
function audienceKeepOrder(row: Record<string, unknown>) {
  const member = typeof row.whatsapp_member_id === "string" && row.whatsapp_member_id !== "";
  const stored = typeof row.normalized_phone === "string" ? row.normalized_phone : null;
  const canonical = stored !== null && normalizeAdminPhone(stored) === stored;
  return [member ? 0 : 1, canonical ? 0 : 1, String(row.id ?? "")] as const;
}

function compareAudienceKeepOrder(a: Record<string, unknown>, b: Record<string, unknown>) {
  const left = audienceKeepOrder(a);
  const right = audienceKeepOrder(b);
  if (left[0] !== right[0]) return left[0] - right[0];
  if (left[1] !== right[1]) return left[1] - right[1];
  return left[2] < right[2] ? -1 : left[2] > right[2] ? 1 : 0;
}

function uniqueEligibleAudienceRows(rows: Record<string, unknown>[]) {
  const seenPhones = new Set<string>();
  return [...rows].sort(compareAudienceKeepOrder).filter((row) => {
    if (!isEligibleAudienceRow(row)) return false;
    const phone = normalizeAdminPhone(row.normalized_phone);
    if (!phone || seenPhones.has(phone)) return false;
    seenPhones.add(phone);
    return true;
  });
}
function summarizeAudienceRows(rows: Record<string, unknown>[]): AudienceSummary {
  return reviewAudienceRows(rows, normalizeAdminPhone);
}

async function fetchAudienceRecipientRows(filters: AudienceFilters) {
  return queryRows(RECIPIENT_ELIGIBILITY_SQL, audienceFilterParams(filters));
}

async function resolveAudienceFilters(input: { audience_id?: string; filters?: AudienceFilters }) {
  const selected = await resolveAudienceSelection(input, async (audienceId) => {
    const rows = await queryRows(
      "SELECT filters FROM whatsapp_audiences WHERE id = $1::uuid LIMIT 1",
      [audienceId],
    );
    return rows[0]?.filters ?? null;
  });
  return parseAudienceFilters(selected);
}

async function assertAudienceFilterChoices(filters: AudienceFilters) {
  const estates = filters.estates ?? [];
  if (estates.length) {
    const rows = await queryRows<{ slug: string }>(
      "SELECT slug FROM estates WHERE slug = ANY($1::text[])",
      [estates],
    );
    if (new Set(rows.map((row) => row.slug)).size !== new Set(estates).size)
      throw new Error("INVALID_ESTATE_SELECTION");
  }
  if (filters.district_slug) {
    const rows = await queryRows("SELECT 1 FROM districts WHERE slug=$1 LIMIT 1", [
      filters.district_slug,
    ]);
    if (!rows.length) throw new Error("INVALID_DISTRICT_SELECTION");
  }
  if (filters.assigned_agent_id) {
    const rows = await queryRows(
      "SELECT 1 FROM staff_users WHERE id=$1::uuid AND active=true LIMIT 1",
      [filters.assigned_agent_id],
    );
    if (!rows.length) throw new Error("INVALID_AGENT_SELECTION");
  }
}

export async function getAdminOverview(actor: StaffAccess) {
  if (!actor) throw new Response("Forbidden", { status: 403 });
  const { readAdminPage } = await import("./admin-pagination.server");
  const isManager = actor.roles.some((role) => role === "admin" || role === "manager");
  const isAgent = Boolean(actor.staffId) && actor.roles.includes("agent");
  const [inventory, leads, contacts, conversations, managerCounts, privateFollowUps] =
    await Promise.all([
      getPublicInventoryCounts(),
      readAdminPage({ resource: "leads", stage: "open", limit: 1 }, actor),
      readAdminPage({ resource: "contacts", limit: 1 }, actor),
      readAdminPage({ resource: "conversations", status: "open", limit: 1 }, actor),
      isManager
        ? queryRows(
            `SELECT
             (SELECT count(*)::int FROM whatsapp_campaigns
               WHERE status IN ('draft', 'review', 'queued', 'sending')) AS active_campaigns,
             (SELECT count(*)::int FROM crm_private_enquiry_requests
               WHERE status = 'pending') AS pending_private_requests`,
          )
        : Promise.resolve(null),
      isAgent ? getMyPrivateFollowUps(actor) : Promise.resolve(null),
    ]);
  const counts = managerCounts?.[0] ?? {};
  const myPrivateFollowUps = privateFollowUps
    ? {
        open: privateFollowUps.length,
        unscheduled: privateFollowUps.filter((row) => row.priority === "unscheduled").length,
        overdue: privateFollowUps.filter((row) => row.priority === "overdue").length,
      }
    : null;
  return {
    publicProperties: inventory.publicProperties,
    publicOffers: inventory.publicOffers,
    inventoryCheckedAt: inventory.checkedAt,
    openLeads: leads.total,
    contacts: contacts.total,
    openConversations: conversations.total,
    activeCampaigns: isManager ? Number(counts.active_campaigns ?? 0) : null,
    pendingPrivateRequests: isManager ? Number(counts.pending_private_requests ?? 0) : null,
    myPrivateFollowUps,
    scope: agentScope(actor) ? ("own" as const) : ("all" as const),
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Waiting work for the nav badges, overview workbench, and inbox chips, in one read-only
 * statement. $1 is the caller's staff id and $2 is agentScope(actor): conversations follow the
 * inbox rule (an agent's own, and only what wa_can_read_conversation allows), leads follow the
 * leads list rule (an agent's own).
 * - unanswered: a conversation awaiting a system-recorded human reply, using the same rule as
 *   the inbox (an active WhatsApp enquiry without first_human_response_at wins over last speaker);
 * - urgent/backlog: awaiting conversations with under 2h left / over 24h waited;
 * - unassigned: an open lead with no assignee (always 0 for an agent);
 * - stale new: a `new` lead with no activity of any kind for 2 hours;
 * - leads needing attention: distinct open leads that are unassigned OR stale new, so the
 *   客戶查詢 badge never counts one lead twice;
 * - awaiting handoff: the signed-in staff member's actionable unacknowledged handoffs;
 * - today followups: open leads with an uncompleted non-note activity due by the end of today
 *   in Hong Kong (including overdue).
 */
export async function getAdminAttentionCounts(actor: StaffAccess) {
  if (!actor) throw new Response("Forbidden", { status: 403 });
  const rows = await queryRows(
    `WITH awaiting AS (
       SELECT w.id, ${conversationWaitingSinceSql("w")} AS waiting_since
       FROM whatsapp_conversations w
       LEFT JOIN crm_contacts c ON c.id = w.contact_id
       WHERE ($2::uuid IS NULL OR w.assigned_agent_id = $2::uuid)
         AND wa_can_read_conversation($1::uuid, w.id)
         AND NOT ${staffPhoneSql("c.phone")}
         AND NOT ${markedContactSql("w.contact_id")}
         AND NOT ${internalTestContactSql("c")}
         AND ${actionableAwaitingHumanReplySql("w")}
     )
     SELECT
       (SELECT count(*)::int FROM whatsapp_conversations raw_w
          LEFT JOIN crm_contacts raw_c ON raw_c.id = raw_w.contact_id
         WHERE ($2::uuid IS NULL OR raw_w.assigned_agent_id = $2::uuid)
           AND wa_can_read_conversation($1::uuid, raw_w.id)
           AND NOT ${staffPhoneSql("raw_c.phone")}
           AND NOT ${markedContactSql("raw_w.contact_id")}
           AND NOT ${internalTestContactSql("raw_c")}
           AND ${conversationAwaitingHumanReplySql("raw_w")}) AS unanswered_conversations,
       (SELECT count(*)::int FROM awaiting) AS actionable_unanswered_conversations,
       (SELECT count(*)::int FROM awaiting
         WHERE waiting_since <= now() - interval '22 hours'
           AND waiting_since > now() - interval '24 hours') AS urgent_conversations,
       (SELECT count(*)::int FROM awaiting
         WHERE waiting_since <= now() - interval '24 hours') AS backlog_conversations,
       count(*) FILTER (WHERE open_leads.unassigned)::int AS unassigned_leads,
       count(*) FILTER (WHERE open_leads.stale_new)::int AS stale_new_leads,
       count(*) FILTER (WHERE open_leads.unassigned OR open_leads.stale_new)::int AS leads_needing_attention,
       CASE WHEN $3::boolean THEN (SELECT count(*)::int FROM crm_contact_identity_reviews
         WHERE status = 'open') ELSE 0 END AS identity_reviews_open,
       (SELECT count(DISTINCT handoff_n.conversation_id)::int
          FROM staff_notification_intents handoff_n
          JOIN inquiries handoff_i ON handoff_i.id = handoff_n.inquiry_id
          JOIN whatsapp_conversations handoff_w ON handoff_w.id = handoff_n.conversation_id
          LEFT JOIN crm_contacts handoff_c ON handoff_c.id = handoff_w.contact_id
         WHERE handoff_n.recipient_staff_id = $1::uuid
           AND wa_can_read_conversation($1::uuid, handoff_w.id)
           AND ($2::uuid IS NULL OR handoff_w.assigned_agent_id = $2::uuid)
           AND NOT ${staffPhoneSql("handoff_c.phone")}
           AND NOT ${markedContactSql("handoff_w.contact_id")}
           AND NOT ${internalTestContactSql("handoff_c")}
           AND ${actionableHandoffConditionsSql({
             w: "handoff_w",
             n: "handoff_n",
             i: "handoff_i",
           })}) AS awaiting_handoff,
       (SELECT count(DISTINCT l.id)::int
          FROM crm_leads l
          LEFT JOIN crm_contacts c ON c.id = l.contact_id
         WHERE l.stage NOT IN ('closed_won', 'closed_lost')
           AND ($2::uuid IS NULL OR l.assigned_agent_id = $2::uuid)
           AND l.quality IS NULL
           AND NOT ${staffPhoneSql("c.phone")}
           AND NOT ${internalTestLeadSql("l", "c")}
           AND EXISTS(SELECT 1 FROM crm_activities a
             WHERE a.lead_id = l.id AND a.completed_at IS NULL AND a.due_at IS NOT NULL
           AND a.activity_type <> 'note' AND a.due_at < ${todayFollowupCutoffSql()})
           AND ${notPrivateVoidedSql("l")}) AS today_followups
     FROM (
       SELECT l.assigned_agent_id IS NULL AS unassigned,
         l.stage = 'new' AND COALESCE(
           (SELECT max(a.created_at) FROM crm_activities a WHERE a.lead_id = l.id),
           l.created_at
         ) <= now() - interval '2 hours' AS stale_new
       FROM crm_leads l
       LEFT JOIN crm_contacts c ON c.id = l.contact_id
       WHERE l.stage NOT IN ('closed_won', 'closed_lost')
         AND ($2::uuid IS NULL OR l.assigned_agent_id = $2::uuid)
         AND NOT ${staffPhoneSql("c.phone")}
         AND l.quality IS NULL
         AND NOT ${internalTestLeadSql("l", "c")}
         AND ${notPrivateVoidedSql("l")}
     ) open_leads`,
    [
      actor.staffId,
      agentScope(actor),
      actor.roles.some((role) => role === "admin" || role === "manager"),
    ],
  );
  const row = rows[0] ?? {};
  return {
    unansweredConversations: numberOrNull(row.unanswered_conversations) ?? 0,
    actionableUnansweredConversations: numberOrNull(row.actionable_unanswered_conversations) ?? 0,
    urgentConversations: numberOrNull(row.urgent_conversations) ?? 0,
    backlogConversations: numberOrNull(row.backlog_conversations) ?? 0,
    awaitingHandoff: numberOrNull(row.awaiting_handoff) ?? 0,
    todayFollowups: numberOrNull(row.today_followups) ?? 0,
    unassignedLeads: numberOrNull(row.unassigned_leads) ?? 0,
    staleNewLeads: numberOrNull(row.stale_new_leads) ?? 0,
    leadsNeedingAttention: numberOrNull(row.leads_needing_attention) ?? 0,
    // FX-12: the 可能重複客戶 count. Admin and manager only; always 0 for anyone else.
    identityReviewsOpen: numberOrNull(row.identity_reviews_open) ?? 0,
  };
}

/**
 * 今日待辦: the same waiting work as getAdminAttentionCounts in the same scope, plus actionable
 * handoffs and due follow-ups. Returns priority and older backlog separately; rendering caps the
 * lists, not the SQL (each source has a generous safety cap).
 */
export async function getAdminDailyTasks(actor: StaffAccess): Promise<AdminDailyTasks> {
  if (!actor) throw new Response("Forbidden", { status: 403 });
  const scope = agentScope(actor);
  const isManager = actor.roles.some((role) => role === "admin" || role === "manager");
  const conversationRows = await queryRows(
    `SELECT w.id,
         COALESCE(NULLIF(c.name,''), NULLIF(c.phone,''), 'WhatsApp 客戶') AS title,
         ${conversationWaitingSinceSql("w")} AS waiting_since,
         (SELECT li.public_listing_no FROM inquiries li
           WHERE li.conversation_id = w.id AND li.source = 'whatsapp'
             AND li.status NOT IN ('closed','resolved','spam')
           ORDER BY li.created_at DESC LIMIT 1) AS listing_no
       FROM whatsapp_conversations w
       LEFT JOIN crm_contacts c ON c.id = w.contact_id
       WHERE ($2::uuid IS NULL OR w.assigned_agent_id = $2::uuid)
         AND wa_can_read_conversation($1::uuid, w.id)
         AND NOT ${staffPhoneSql("c.phone")}
         AND NOT ${markedContactSql("w.contact_id")}
         AND NOT ${internalTestContactSql("c")}
         AND ${actionableAwaitingHumanReplySql("w")}
       ORDER BY waiting_since ASC NULLS LAST, w.id ASC
       LIMIT 300`,
    [actor.staffId, scope],
  );
  const leadRows = await queryRows(
    `SELECT l.id,
         COALESCE(NULLIF(c.name,''), NULLIF(c.phone,''), '未命名客戶') AS title,
         COALESCE(la.last_activity_at, l.created_at) AS waiting_since,
         CASE WHEN l.assigned_agent_id IS NULL THEN '未指派' ELSE '逾 2 小時未跟進' END AS detail
       FROM crm_leads l
       LEFT JOIN crm_contacts c ON c.id = l.contact_id
       LEFT JOIN LATERAL (
         SELECT max(a.created_at) AS last_activity_at FROM crm_activities a WHERE a.lead_id = l.id
       ) la ON true
       WHERE l.stage NOT IN ('closed_won', 'closed_lost')
         AND ($1::uuid IS NULL OR l.assigned_agent_id = $1::uuid)
         AND l.quality IS NULL
         AND NOT ${staffPhoneSql("c.phone")}
         AND NOT ${internalTestLeadSql("l", "c")}
         AND ${notPrivateVoidedSql("l")}
         AND (l.assigned_agent_id IS NULL OR (l.stage = 'new'
           AND COALESCE(la.last_activity_at, l.created_at) <= now() - interval '2 hours'))
       ORDER BY waiting_since ASC, l.id ASC
       LIMIT 200`,
    [scope],
  );
  const followupRows = await queryRows(
    `WITH due AS (
         SELECT DISTINCT ON (l.id)
           a.id AS activity_id, l.id AS lead_id, a.body, a.due_at,
           COALESCE(NULLIF(c.name,''), NULLIF(c.phone,''), '未命名客戶') AS title
         FROM crm_activities a
         JOIN crm_leads l ON l.id = a.lead_id
         LEFT JOIN crm_contacts c ON c.id = l.contact_id
         WHERE a.completed_at IS NULL AND a.due_at IS NOT NULL AND a.activity_type <> 'note'
           AND a.due_at < ${todayFollowupCutoffSql()}
           AND l.stage NOT IN ('closed_won', 'closed_lost')
           AND ($1::uuid IS NULL OR l.assigned_agent_id = $1::uuid)
           AND l.quality IS NULL
           AND NOT ${staffPhoneSql("c.phone")}
           AND NOT ${internalTestLeadSql("l", "c")}
           AND ${notPrivateVoidedSql("l")}
         ORDER BY l.id, a.due_at ASC, a.created_at ASC, a.id ASC
       )
       SELECT activity_id, lead_id, title, body, due_at
       FROM due ORDER BY due_at ASC, activity_id ASC LIMIT 200`,
    [scope],
  );
  const handoffRows = await queryRows(
    `SELECT DISTINCT ON (n.conversation_id)
         n.id AS notification_id, n.inquiry_id, n.conversation_id, n.created_at,
         i.public_listing_no,
         COALESCE(NULLIF(c.name,''), NULLIF(i.public_listing_no,''), 'WhatsApp 查詢') AS title
       FROM staff_notification_intents n
       JOIN inquiries i ON i.id = n.inquiry_id
       JOIN whatsapp_conversations w ON w.id = n.conversation_id
       LEFT JOIN crm_contacts c ON c.id = w.contact_id
       WHERE n.recipient_staff_id = $1::uuid
         AND wa_can_read_conversation($1::uuid, w.id)
         AND NOT ${staffPhoneSql("c.phone")}
         AND NOT ${markedContactSql("w.contact_id")}
         AND NOT ${internalTestContactSql("c")}
         AND ${actionableHandoffConditionsSql({ w: "w", n: "n", i: "i" })}
       ORDER BY n.conversation_id, n.created_at ASC, n.id ASC
       LIMIT 100`,
    [actor.staffId],
  );
  const privateRequestRows = isManager
    ? await queryRows(
        `SELECT r.id::text, r.kind, r.created_at,
                COALESCE(NULLIF(trim(c.name), ''), NULLIF(trim(c.phone), ''), '私人查詢') AS title,
                COALESCE(${staffResultNameSql("requester", "Sales")}, requester.email, 'Sales') AS requester_name
           FROM crm_private_enquiry_requests r
           JOIN crm_leads l ON l.id = r.lead_id
           LEFT JOIN crm_contacts c ON c.id = l.contact_id
           LEFT JOIN staff_users requester ON requester.id = r.requester_id
          WHERE r.status = 'pending'
          ORDER BY r.created_at ASC, r.id ASC
          LIMIT 100`,
      )
    : [];
  const now = new Date();
  const tasks: AdminTodayTask[] = [];
  for (const row of conversationRows) {
    const waitingSince = dateOrNull(row.waiting_since) ?? "";
    const listing = stringOrNull(row.listing_no);
    tasks.push({
      kind: "conversation",
      id: String(row.id),
      conversationId: String(row.id),
      title: stringOrNull(row.title)?.trim() || "WhatsApp 客戶",
      waitingSince,
      bucket: waitingBucket(waitingSince, now),
      detail: listing ? `樓盤 ${listing}` : null,
    });
  }
  for (const row of leadRows) {
    const waitingSince = dateOrNull(row.waiting_since) ?? "";
    tasks.push({
      kind: "lead",
      id: String(row.id),
      leadId: String(row.id),
      title: stringOrNull(row.title)?.trim() || "未命名客戶",
      waitingSince,
      bucket: waitingBucket(waitingSince, now),
      detail: stringOrNull(row.detail),
    });
  }
  for (const row of followupRows) {
    const due = dateOrNull(row.due_at) ?? "";
    const dueMs = Date.parse(due);
    const dueSoon = Number.isFinite(dueMs) && dueMs <= now.getTime() + URGENT_REPLY_MS;
    const body = stringOrNull(row.body)?.trim();
    tasks.push({
      kind: "follow_up",
      id: String(row.activity_id),
      leadId: String(row.lead_id),
      title: stringOrNull(row.title)?.trim() || "未命名客戶",
      waitingSince: due,
      bucket: dueSoon ? "urgent" : "recent",
      detail: body ? `今日跟進：${body}` : "今日跟進到期",
    });
  }
  for (const row of handoffRows) {
    const waitingSince = dateOrNull(row.created_at) ?? "";
    const listing = stringOrNull(row.public_listing_no);
    tasks.push({
      kind: "handoff",
      id: String(row.notification_id),
      notificationId: String(row.notification_id),
      conversationId: String(row.conversation_id),
      inquiryId: String(row.inquiry_id),
      title: stringOrNull(row.title)?.trim() || "WhatsApp 查詢",
      waitingSince,
      bucket: waitingBucket(waitingSince, now),
      detail: listing ? `樓盤 ${listing} · 待確認接手` : "已指派，待確認接手",
    });
  }
  for (const row of privateRequestRows) {
    const waitingSince = dateOrNull(row.created_at) ?? "";
    const requestKind = stringOrNull(row.kind) === "handoff" ? "接手" : "更正";
    tasks.push({
      kind: "private_request",
      id: String(row.id),
      title: stringOrNull(row.title)?.trim() || "私人查詢",
      waitingSince,
      bucket: waitingBucket(waitingSince, now),
      detail: `${requestKind} · ${stringOrNull(row.requester_name) || "Sales"}`,
    });
  }
  const priority = tasks.filter((task) => task.bucket !== "backlog").sort(compareDailyTasks);
  const backlog = tasks
    .filter((task) => task.bucket === "backlog")
    .sort((a, b) => {
      const at = Date.parse(a.waitingSince);
      const bt = Date.parse(b.waitingSince);
      if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return at - bt;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  return {
    priority,
    backlog,
    backlogTotal: backlog.length,
    checkedAt: now.toISOString(),
    scope: scope ? "own" : "all",
  };
}

export async function listAdminListings(input: AdminListingInput = {}, actor?: StaffAccess) {
  const params: unknown[] = [];
  const where: string[] = [];

  const scope = actor ? agentScope(actor) : null;
  if (scope !== null) {
    where.push(`p.agent_id = ${addParam(params, scope)}::uuid`);
  }

  if (input.q?.trim()) {
    const param = addParam(params, `%${input.q.trim()}%`);
    where.push(
      `(p.listing_no ILIKE ${param} OR p.title_zh ILIKE ${param} OR e.name_zh ILIKE ${param} OR s.name_zh ILIKE ${param} OR s.name_en ILIKE ${param})`,
    );
  }
  if (input.status && input.status !== "all") {
    where.push(`p.status = ${addParam(params, input.status)}::property_status`);
  }
  if (input.deal_type && input.deal_type !== "all") {
    where.push(`p.deal_type = ${addParam(params, input.deal_type)}::deal_type`);
  }
  if (input.estate_id && input.estate_id !== "all") {
    where.push(`p.estate_id = ${addParam(params, input.estate_id)}::uuid`);
  }
  if (input.featured && input.featured !== "all") {
    where.push(`p.featured = ${addParam(params, input.featured === "yes")}`);
  }
  if (input.agent_id && input.agent_id !== "all") {
    where.push(`p.agent_id = ${addParam(params, input.agent_id)}::uuid`);
  }

  const requestedLimit = Number(input.limit ?? 80);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 200) : 80;
  const limitParam = addParam(params, limit);
  const rows = await queryRows(
    `
    SELECT
      p.id,
      p.listing_no,
      p.title_zh,
      p.deal_type,
      p.price,
      p.rent,
      p.saleable_area,
      p.status,
      p.featured,
      p.images,
      p.updated_at,
      e.name_zh AS estate_name_zh,
      s.name_zh AS agent_name_zh,
      s.name_en AS agent_name_en
    FROM properties p
    LEFT JOIN estates e ON e.id = p.estate_id
    LEFT JOIN staff_users s ON s.id = p.agent_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY p.updated_at DESC NULLS LAST, p.created_at DESC
    LIMIT ${limitParam}
    `,
    params,
  );
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    listing_no: stringOrEmpty(row.listing_no),
    title_zh: stringOrEmpty(row.title_zh),
    deal_type: stringOrEmpty(row.deal_type),
    price: numberOrNull(row.price),
    rent: numberOrNull(row.rent),
    saleable_area: numberOrNull(row.saleable_area),
    status: stringOrEmpty(row.status),
    featured: row.featured === true,
    images: Array.isArray(row.images) ? row.images.map(String) : [],
    updated_at: rowDate(row.updated_at),
    estate_name_zh: stringOrNull(row.estate_name_zh),
    agent_name: stringOrNull(row.agent_name_zh) ?? stringOrNull(row.agent_name_en),
  }));
}

/** `SELECT *` on `properties`, as the edit form consumes it. */
export type AdminPropertyRecord = Partial<AdminPropertyInput> & { id: string };

// The four list/get helpers below declare their row types rather than leaking
// `DbRow` (= Record<string, unknown>). TanStack Start rejects `unknown` values
// in a server function's return type -- it cannot prove them serializable -- and
// every call site was casting to these exact types anyway, so the cast was
// hiding the contract instead of expressing it.
export async function getAdminProperty(
  id: string,
  actor?: StaffAccess,
): Promise<AdminPropertyRecord | null> {
  // listAdminListings and updateAdminPropertyStatus restrict agents to
  // p.agent_id = actor.staffId, and saveAdminProperty is create-only (edits go
  // through saveAdminPropertyManagement). This single-row read took no actor at
  // all, so an agent could SELECT * any listing -- including drafts and internal
  // columns the scoped list view withholds -- by supplying its UUID.
  const scope = actor ? agentScope(actor) : null;
  const rows = await queryRows<AdminPropertyRecord>(
    `SELECT * FROM properties WHERE id = $1${scope !== null ? " AND agent_id = $2" : ""} LIMIT 1`,
    scope !== null ? [id, scope] : [id],
  );
  return rows[0] ?? null;
}

export async function listAdminEstateOptions() {
  const rows = await queryRows(
    "SELECT id, name_zh, district_slug FROM estates ORDER BY name_zh ASC",
  );
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    name_zh: stringOrEmpty(row.name_zh),
    district_slug: stringOrEmpty(row.district_slug),
  }));
}

export async function listAdminDistrictOptions() {
  const rows = await queryRows("SELECT id, slug, name_zh FROM districts ORDER BY name_zh ASC");
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    slug: stringOrEmpty(row.slug),
    name_zh: stringOrEmpty(row.name_zh),
  }));
}

export async function saveAdminProperty(input: AdminPropertyInput, actor: StaffAccess) {
  // Create-only. Edits go through the versioned workspace
  // (saveAdminPropertyManagement); this path has no version check.
  if (input.id) throw new Response("PROPERTY_EDIT_USE_WORKSPACE", { status: 400 });

  const validRequiredText = (value: unknown, max: number) =>
    typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
  const validOptionalAmount = (value: number | null) =>
    value === null || (Number.isFinite(value) && value >= 0);
  const validOptionalCount = (value: number | null, max = Number.MAX_SAFE_INTEGER) =>
    value === null || (Number.isSafeInteger(value) && value >= 0 && value <= max);

  // The browser form is not the only way to call this server function. Keep
  // malformed public listings out of the database even with a forged payload.
  if (
    !validRequiredText(input.listing_no, 40) ||
    !validRequiredText(input.title_zh, 200) ||
    !validRequiredText(input.district_slug, 60) ||
    (input.deal_type !== "sale" && input.deal_type !== "rent") ||
    !["draft", "active", "sold", "rented", "offline"].includes(input.status) ||
    !validOptionalAmount(input.price) ||
    !validOptionalAmount(input.rent) ||
    !validOptionalCount(input.saleable_area) ||
    !validOptionalCount(input.bedrooms, 20) ||
    !validOptionalCount(input.bathrooms, 20) ||
    typeof input.featured !== "boolean" ||
    !Array.isArray(input.images) ||
    !input.images.every((image) => typeof image === "string") ||
    !Array.isArray(input.features) ||
    !input.features.every((feature) => typeof feature === "string")
  ) {
    throw new Response("Invalid property", { status: 400 });
  }

  const scope = agentScope(actor);
  // Scoped agents may only ever own their own rows: ignore any caller-supplied
  // agent_id on insert and force themselves as the owner.
  const agentId = scope !== null ? actor.staffId : (input.agent_id ?? null);
  const params = [
    input.listing_no,
    input.title_zh,
    input.deal_type,
    input.estate_id,
    input.district_slug,
    input.address,
    input.price,
    input.rent,
    input.saleable_area,
    input.bedrooms,
    input.bathrooms,
    input.floor,
    input.description,
    input.status,
    input.featured,
    input.images,
    input.seo_title ?? null,
    input.seo_description ?? null,
    input.video_url ?? null,
    agentId,
    input.title_en ?? null,
    input.features ?? [],
  ];

  // The audit row is part of the same statement: a failed audit insert rolls the
  // listing back with it (FX-18a C-16).
  const rows = await queryRows(
    `
        WITH ins AS (
          INSERT INTO properties (
            listing_no, title_zh, deal_type, estate_id, district_slug, address, price, rent,
            saleable_area, bedrooms, bathrooms, floor, description, status, featured, images,
            seo_title, seo_description, video_url, agent_id, title_en, features
          )
          VALUES ($1, $2, $3::deal_type, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::property_status, $15, $16::text[], $17, $18, $19, $20, $21, $22::text[])
          RETURNING id, listing_no, status
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $23::uuid, 'property.create', 'property', i.id,
            jsonb_build_object('after', jsonb_build_object('listing_no', i.listing_no, 'status', i.status))
          FROM ins i
          RETURNING id
        )
        SELECT id FROM ins
        `,
    [...params, actor.staffId],
  );

  const id = stringOrEmpty(rows[0]?.id);
  return { id };
}

export async function updateAdminPropertyStatus(
  id: string,
  status: AdminPropertyInput["status"],
  actor: StaffAccess,
) {
  const scope = agentScope(actor);
  // old/upd/audit in one statement: no status change commits without its audit row (C-16).
  const actorParam = scope !== null ? "$4" : "$3";
  const rows = await queryRows(
    `WITH old AS (
       SELECT p.id, p.status FROM properties p
       WHERE p.id = $2${scope !== null ? " AND p.agent_id = $3" : ""}
       FOR UPDATE
     ), upd AS (
       UPDATE properties p SET status = $1::property_status, updated_at = now()
       FROM old o WHERE p.id = o.id
       RETURNING p.id, p.status
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT ${actorParam}::uuid, 'property.status', 'property', u.id,
         jsonb_build_object(
           'before', jsonb_build_object('status', o.status),
           'after', jsonb_build_object('status', u.status))
       FROM upd u JOIN old o ON o.id = u.id
       RETURNING id
     )
     SELECT id FROM upd`,
    scope !== null ? [status, id, scope, actor.staffId] : [status, id, actor.staffId],
  );
  if (!rows[0]) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    return { ok: false, error: "Not found" };
  }
  return { ok: true };
}

export async function listAdminTransactions(
  input: AdminTransactionFiltersInput = {},
  actor?: StaffAccess,
): Promise<AdminTransactionRow[]> {
  const params: unknown[] = [];
  const where: string[] = [];

  const scope = actor ? agentScope(actor) : null;
  if (scope !== null) {
    where.push(`t.agent_id = ${addParam(params, scope)}`);
  }
  const financeScope =
    !actor || actor.roles.includes("admin")
      ? "TRUE"
      : actor.roles.includes("manager")
        ? `EXISTS (SELECT 1 FROM staff_users finance_manager JOIN staff_users finance_owner ON finance_owner.id=t.agent_id WHERE finance_manager.id=${addParam(params, actor.staffId)}::uuid AND finance_manager.branch_id IS NOT NULL AND finance_manager.branch_id=finance_owner.branch_id)`
        : "FALSE";
  if (input.attribution_status && input.attribution_status !== "all") {
    if (financeScope === "FALSE") throw new Response("Forbidden", { status: 403 });
    where.push(financeScope);
    where.push(
      input.attribution_status === "missing"
        ? "perf.attribution_status IS NULL"
        : `perf.attribution_status = ${addParam(params, input.attribution_status)}`,
    );
  }

  if (input.q?.trim()) {
    where.push(`e.name_zh ILIKE ${addParam(params, `%${input.q.trim()}%`)}`);
  }
  if (input.deal_type && input.deal_type !== "all") {
    where.push(`t.deal_type = ${addParam(params, input.deal_type)}::deal_type`);
  }
  if (input.estate_id && input.estate_id !== "all") {
    where.push(`t.estate_id = ${addParam(params, input.estate_id)}`);
  }
  if (input.verification_state && input.verification_state !== "all") {
    where.push(
      `t.verification_state = ${addParam(params, input.verification_state)}::transaction_verification_state`,
    );
  }

  const rows = await queryRows(
    `
    SELECT
      t.id, t.estate_id, t.deal_type, t.price, t.saleable_area, t.saleable_psf,
      t.deal_date::text AS deal_date, t.unit, t.block, t.floor_band, t.source, t.source_url,
      t.verification_state, t.published, t.agent_id,
      e.name_zh AS estate_name_zh,
      s.name_zh AS agent_name_zh,
      s.name_en AS agent_name_en,
      perf.attribution_status, ${financeScope} AS finance_visible
    FROM transactions t
    LEFT JOIN estates e ON e.id = t.estate_id
    LEFT JOIN staff_users s ON s.id = t.agent_id
    LEFT JOIN transaction_performance perf ON perf.transaction_id=t.id AND ${financeScope}
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY t.deal_date DESC NULLS LAST, t.created_at DESC
    LIMIT 200
    `,
    params,
  );
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    estate_id: stringOrNull(row.estate_id),
    estate_name_zh: stringOrNull(row.estate_name_zh),
    deal_type: stringOrEmpty(row.deal_type),
    price: numberOrNull(row.price),
    saleable_area: numberOrNull(row.saleable_area),
    saleable_psf: numberOrNull(row.saleable_psf),
    deal_date: stringOrNull(row.deal_date),
    unit: stringOrNull(row.unit),
    block: stringOrNull(row.block),
    floor_band: stringOrNull(row.floor_band),
    source: stringOrNull(row.source),
    source_url: stringOrNull(row.source_url),
    verification_state: stringOrEmpty(row.verification_state),
    published: booleanOrFalse(row.published),
    agent_id: stringOrNull(row.agent_id),
    agent_name: stringOrNull(row.agent_name_zh) ?? stringOrNull(row.agent_name_en),
    attribution_status: stringOrNull(row.attribution_status),
    finance_visible: row.finance_visible === true,
  }));
}

export async function getAdminTransaction(
  id: string,
  actor?: StaffAccess,
): Promise<AdminTransactionRow | null> {
  const scope = actor ? agentScope(actor) : null;
  const rows = await queryRows(
    `
    SELECT
      t.id, t.estate_id, t.deal_type, t.price, t.saleable_area, t.saleable_psf,
      t.deal_date::text AS deal_date, t.unit, t.block, t.floor_band, t.source, t.source_url,
      t.verification_state, t.published, t.agent_id,
      e.name_zh AS estate_name_zh,
      s.name_zh AS agent_name_zh,
      s.name_en AS agent_name_en
    FROM transactions t
    LEFT JOIN estates e ON e.id = t.estate_id
    LEFT JOIN staff_users s ON s.id = t.agent_id
    WHERE t.id = $1${scope !== null ? " AND t.agent_id = $2" : ""}
    LIMIT 1
    `,
    scope !== null ? [id, scope] : [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: stringOrEmpty(row.id),
    estate_id: stringOrNull(row.estate_id),
    estate_name_zh: stringOrNull(row.estate_name_zh),
    deal_type: stringOrEmpty(row.deal_type),
    price: numberOrNull(row.price),
    saleable_area: numberOrNull(row.saleable_area),
    saleable_psf: numberOrNull(row.saleable_psf),
    deal_date: stringOrNull(row.deal_date),
    unit: stringOrNull(row.unit),
    block: stringOrNull(row.block),
    floor_band: stringOrNull(row.floor_band),
    source: stringOrNull(row.source),
    source_url: stringOrNull(row.source_url),
    verification_state: stringOrEmpty(row.verification_state),
    published: booleanOrFalse(row.published),
    agent_id: stringOrNull(row.agent_id),
    agent_name: stringOrNull(row.agent_name_zh) ?? stringOrNull(row.agent_name_en),
    attribution_status: null,
    finance_visible: false,
  };
}

export async function saveAdminTransaction(input: AdminTransactionInput, actor: StaffAccess) {
  // Server functions can be called without the browser form. Reject forged
  // values before computing psf or writing a published transaction.
  if (
    !Number.isFinite(input.price) ||
    input.price <= 0 ||
    !Number.isSafeInteger(input.saleable_area) ||
    input.saleable_area <= 0 ||
    typeof input.verified !== "boolean" ||
    (input.published !== undefined && typeof input.published !== "boolean") ||
    (input.published === true && !input.verified)
  ) {
    throw new Response("Invalid transaction", { status: 400 });
  }
  // B-04: checked before any SQL, so an agent's verified/published never reaches the database.
  const canVerify = canVerifyTransactions(actor.roles);
  if (!canVerify && (input.verified === true || input.published === true)) {
    throw new Response("TRANSACTION_VERIFY_FORBIDDEN", { status: 403 });
  }
  const scope = agentScope(actor);
  const saleablePsf =
    input.saleable_area > 0 ? Math.round(input.price / input.saleable_area) : null;
  const verificationState = input.verified ? "verified" : "unverified";
  const published = input.published ?? input.verified;

  // Shared by both branches -- but agent_id is deliberately NOT one of them.
  // Unlike saveAdminProperty, AdminTransactionInput has no agent_id field at
  // all (no form control to assign a transaction to someone else): on
  // INSERT it's set once to whoever is creating it; on UPDATE it must stay
  // untouched, or an admin/manager editing another agent's transaction
  // would silently reassign authorship to themselves.
  const params = [
    input.estate_id,
    input.deal_type,
    input.price,
    input.saleable_area,
    saleablePsf,
    input.deal_date,
    input.unit,
    input.block,
    input.floor_band,
    input.source,
    input.source_url,
    verificationState,
    published,
  ];

  const rows = input.id
    ? await queryRows(
        `
        WITH old AS (
          SELECT t.id, t.verification_state, t.published, t.price, t.deal_date, t.deal_type
          FROM transactions t
          -- A scoped agent locks only its own row, never a colleague's.
          WHERE t.id = $14${scope !== null ? " AND t.agent_id = $15" : ""}
          FOR UPDATE
        ), upd AS (
        UPDATE transactions SET
          estate_id = $1,
          deal_type = $2::deal_type,
          price = $3,
          saleable_area = $4,
          saleable_psf = $5,
          deal_date = $6,
          unit = $7,
          block = $8,
          floor_band = $9,
          source = $10,
          source_url = $11,
          verification_state = $12::transaction_verification_state,
          published = $13,
          verified_at = CASE WHEN $12::transaction_verification_state = 'verified' THEN COALESCE(verified_at, now()) ELSE NULL END
        FROM old o
        WHERE transactions.id = o.id${scope !== null ? " AND transactions.agent_id = $15" : ""}
          ${
            // B-04 row-state guard: a non-manager UPDATE can never match a verified or
            // published row, so a race or a bypass of the TS check still cannot write it.
            canVerify
              ? ""
              : "AND transactions.verification_state <> 'verified' AND transactions.published = false"
          }
          AND NOT EXISTS (
            SELECT 1 FROM transaction_performance performance
            WHERE performance.transaction_id = transactions.id
              AND performance.attribution_status IN ('verified_attributed', 'verified_unattributed')
              AND (
                transactions.deal_type IS DISTINCT FROM $2::deal_type OR
                transactions.price IS DISTINCT FROM $3::numeric OR
                transactions.deal_date IS DISTINCT FROM $6::date OR
                $12::transaction_verification_state <> 'verified'
              )
          )
        RETURNING transactions.id, transactions.verification_state, transactions.published,
          transactions.price, transactions.deal_date, transactions.deal_type
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT ${scope !== null ? "$16" : "$15"}::uuid, 'transaction.update', 'transaction', u.id,
            jsonb_build_object(
              'before', jsonb_build_object(
                'verification_state', o.verification_state, 'published', o.published,
                'price', o.price, 'deal_date', o.deal_date, 'deal_type', o.deal_type),
              'after', jsonb_build_object(
                'verification_state', u.verification_state, 'published', u.published,
                'price', u.price, 'deal_date', u.deal_date, 'deal_type', u.deal_type))
          FROM upd u JOIN old o ON o.id = u.id
          RETURNING id
        )
        SELECT id FROM upd
        `,
        scope !== null
          ? [...params, input.id, scope, actor.staffId]
          : [...params, input.id, actor.staffId],
      )
    : await queryRows(
        `
        WITH ins AS (
          INSERT INTO transactions (
            estate_id, deal_type, price, saleable_area, saleable_psf, deal_date,
            unit, block, floor_band, source, source_url, verification_state,
            published, verified_at, agent_id
          )
          VALUES ($1, $2::deal_type, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::transaction_verification_state, $13, CASE WHEN $12::transaction_verification_state = 'verified' THEN now() ELSE NULL END, $14)
          RETURNING id, verification_state, published, price, deal_date, deal_type
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $14::uuid, 'transaction.create', 'transaction', i.id,
            jsonb_build_object('after', jsonb_build_object(
              'verification_state', i.verification_state, 'published', i.published,
              'price', i.price, 'deal_date', i.deal_date, 'deal_type', i.deal_type))
          FROM ins i
          RETURNING id
        )
        SELECT id FROM ins
        `,
        [...params, actor.staffId],
      );

  if (input.id && !rows[0]) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    const existing = await queryRows("SELECT id FROM transactions WHERE id = $1", [input.id]);
    if (existing[0]) {
      throw new Response("Verified attribution requires a reasoned correction", { status: 409 });
    }
    return { id: "", error: "Not found" };
  }
  const id = stringOrEmpty(rows[0]?.id);
  return { id };
}

export async function fetchAdminAgents() {
  const rows = await queryRows(`
    SELECT
      s.id,
      COALESCE(s.name_zh, s.name_en) AS name,
      s.email,
      s.branch,
      s.active,
      COALESCE(array_to_json(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL)), '[]'::json) AS roles
    FROM staff_users s
    LEFT JOIN staff_roles r ON r.staff_user_id = s.id
    GROUP BY s.id
    ORDER BY s.active DESC, name ASC NULLS LAST, s.email ASC NULLS LAST
  `);
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    name: stringOrNull(row.name),
    email: stringOrNull(row.email),
    branch: stringOrNull(row.branch),
    active: row.active === true,
    roles: Array.isArray(row.roles) ? row.roles.map(String) : [],
  }));
}

// One batch lookup per rendered listing screen; more rows than this are paged out
// anyway, and the cap keeps a hostile client from forcing a giant `= ANY(...)`.
/**
 * The staff profiles an admin share link may be branded with.
 *
 * `me` is resolved from `actor.staffId` -- the staff row behind the request's
 * verified JWT -- and never from client input, so an agent cannot mint a link
 * that credits another agent. Both queries require the profile to be active and
 * publicly listed: a hidden or unpublished salesman has no public page to link
 * to, so `property-share.js` reports the specific reason instead.
 *
 * `selectableAgents` is built for admin/manager only, because those are the roles
 * that may act on another agent's behalf elsewhere in the admin panel.
 *
 * The column list is deliberately the public identity only: no email, no
 * `auth_user_id`. A share link is a marketing asset handed to strangers, so it
 * must not be derived from private staff data.
 */
function mapAgentShareProfile(row: Record<string, unknown>): ShareAgentProfile {
  return {
    id: stringOrEmpty(row.id),
    public_slug: stringOrNull(row.public_slug),
    name_zh: stringOrNull(row.name_zh),
    name_en: stringOrNull(row.name_en),
    phone: stringOrNull(row.phone),
    whatsapp: stringOrNull(row.whatsapp),
    licence_no: stringOrNull(row.licence_no),
    avatar_url: stringOrNull(row.avatar_url),
    branch: stringOrNull(row.branch),
  };
}

export async function fetchAgentShareLinkContext(
  actor: StaffAccess,
): Promise<AgentShareLinkContext> {
  const meRows = await queryRows(
    `
    SELECT
      s.id,
      s.public_slug,
      s.name_zh,
      s.name_en,
      s.phone,
      s.whatsapp,
      s.licence_no,
      s.avatar_url,
      s.branch
    FROM staff_users s
    WHERE s.id = $1
      AND s.active = true
      AND s.show_on_website = true
    LIMIT 1
    `,
    [actor.staffId],
  );

  const canPickAnyAgent = actor.roles.includes("admin") || actor.roles.includes("manager");
  let selectableAgents: ShareAgentProfile[] = [];
  if (canPickAnyAgent) {
    const rows = await queryRows(`
      SELECT
        s.id,
        s.public_slug,
        s.name_zh,
        s.name_en,
        s.phone,
        s.whatsapp,
        s.licence_no,
        s.avatar_url,
        s.branch
      FROM staff_users s
      WHERE s.active = true
        AND s.show_on_website = true
        AND s.public_slug IS NOT NULL
      ORDER BY s.display_order ASC, COALESCE(s.name_zh, s.name_en) ASC NULLS LAST, s.id ASC
    `);
    selectableAgents = rows.map(mapAgentShareProfile);
  }

  return {
    roles: actor.roles.filter((role) => role !== "viewer"),
    me: meRows[0] ? mapAgentShareProfile(meRows[0]) : null,
    selectableAgents,
  };
}

export async function fetchAdminAgentProfiles(): Promise<AdminAgentProfileRow[]> {
  const rows = await queryRows(`
    SELECT
      s.id,
      s.auth_user_id,
      s.email,
      s.name_zh,
      s.name_en,
      s.job_title,
      s.phone,
      s.whatsapp,
      s.licence_no,
      s.avatar_url,
      s.branch,
      s.branch_id,
      s.bio,
      s.specialties,
      s.served_estate_slugs,
      s.public_slug,
      s.show_on_website,
      s.display_order,
      s.active,
      s.created_at,
      s.updated_at
    FROM staff_users s
    ORDER BY s.display_order ASC, COALESCE(s.name_zh, s.name_en) ASC NULLS LAST, s.id ASC
  `);
  return rows.map(mapAdminAgentProfile);
}

export async function fetchAdminAgentProfile(id: string): Promise<AdminAgentProfileRow | null> {
  const rows = await queryRows(
    `
    SELECT
      s.id,
      s.auth_user_id,
      s.email,
      s.name_zh,
      s.name_en,
      s.job_title,
      s.phone,
      s.whatsapp,
      s.licence_no,
      s.avatar_url,
      s.branch,
      s.branch_id,
      s.bio,
      s.specialties,
      s.served_estate_slugs,
      s.public_slug,
      s.show_on_website,
      s.display_order,
      s.active,
      s.created_at,
      s.updated_at
    FROM staff_users s
    WHERE s.id = $1
    LIMIT 1
    `,
    [id],
  );
  return rows[0] ? mapAdminAgentProfile(rows[0]) : null;
}

/**
 * Options for the agent-profile form's 分行 dropdown (AgentProfileForm.tsx).
 * Degrades to [] rather than erroring if `branches` hasn't been migrated yet
 * (see 20260830160000_branches_entity.sql) -- the dropdown just offers only
 * "未連結" and the free-text `branch` field still works, exactly as before
 * this table existed.
 */
export async function fetchAdminBranches(): Promise<AdminBranchOption[]> {
  try {
    const rows = await queryRows("SELECT id, slug, name FROM branches ORDER BY name ASC");
    return rows.map((row) => ({
      id: stringOrEmpty(row.id),
      slug: stringOrEmpty(row.slug),
      name: stringOrEmpty(row.name),
    }));
  } catch (error) {
    if (isMissingBranchesTableError(error)) return [];
    throw error;
  }
}

export async function saveAdminAgentProfile(
  input: AdminAgentProfileMutationInput,
  actor: StaffAccess,
) {
  const authorization = await agentProfileMutationDecision(input, actor);
  if (!authorization) return { id: "", error: "Not found" };
  const { decision, identity } = authorization;

  let publicSlug: string | null;
  try {
    publicSlug = normalizeAgentPublicSlug(input.public_slug);
  } catch (error) {
    return { id: "", error: error instanceof Error ? error.message : "Invalid public slug." };
  }

  // Resolved here rather than in SQL: the two branches below use different
  // positional-parameter offsets, so a subquery inline in the statements would be
  // one off-by-one away from writing a value into the wrong column.
  let displayOrder: number;
  if (Number.isInteger(input.display_order)) {
    displayOrder = input.display_order as number;
  } else if (input.id) {
    // Blank on an existing profile means "leave it alone".
    const [current] = await queryRows("SELECT display_order FROM staff_users WHERE id = $1", [
      input.id,
    ]);
    displayOrder = Number(current?.display_order ?? 0);
  } else {
    // Blank on a new profile means "append", so a new hire never displaces one of
    // the client-approved 23. The column is NOT NULL DEFAULT 0, so without this a
    // new agent ties with Kenneth Chang at the top of the roster.
    const [max] = await queryRows(
      "SELECT COALESCE(MAX(display_order), -1) + 1 AS next FROM staff_users",
    );
    displayOrder = Number(max?.next ?? 0);
  }
  const specialties = Array.isArray(input.specialties) ? input.specialties : [];
  const servedEstateSlugs = Array.isArray(input.served_estate_slugs)
    ? input.served_estate_slugs
    : [];
  // Empty string (the form's "未連結" option) means the same as null here --
  // nullableTrim already treats "" as null for every other optional column.
  const branchId = nullableTrim(input.branch_id ?? null);
  const identityAndProfileParams = [
    nullableTrim(identity.auth_user_id),
    nullableTrim(identity.email),
    nullableTrim(input.name_zh),
    nullableTrim(input.name_en),
    nullableTrim(input.job_title),
    nullableTrim(input.phone),
    nullableTrim(input.whatsapp),
    nullableTrim(input.licence_no),
    nullableTrim(input.avatar_url),
    nullableTrim(input.branch),
    nullableTrim(input.bio),
    publicSlug,
    input.show_on_website === true,
    displayOrder,
    identity.active,
    specialties,
    servedEstateSlugs,
    branchId,
  ];
  // Appended after identity.active rather than inserted mid-array so the
  // existing .slice(2, 14) below (name_zh..display_order, excluding the
  // identity-only auth_user_id/email/active fields) keeps working unchanged;
  // both new fields (and branch_id) are profile-level like job_title/bio, so
  // they belong in publicProfileParams too.
  const publicProfileParams = [
    ...identityAndProfileParams.slice(2, 14),
    specialties,
    servedEstateSlugs,
    branchId,
  ];

  try {
    let rows;
    if (decision.mode === "identity-and-profile") {
      rows = input.id
        ? await queryRows(
            `
          UPDATE staff_users SET
            auth_user_id = $1,
            email = $2,
            name_zh = $3,
            name_en = $4,
            job_title = $5,
            phone = $6,
            whatsapp = $7,
            licence_no = $8,
            avatar_url = $9,
            branch = $10,
            bio = $11,
            public_slug = $12,
            show_on_website = $13,
            display_order = $14,
            active = $15,
            specialties = $16::text[],
            served_estate_slugs = $17::text[],
            branch_id = $18,
            updated_at = now()
          WHERE id = $19
          RETURNING id
          `,
            [...identityAndProfileParams, input.id],
          )
        : await queryRows(
            `
          INSERT INTO staff_users (
            auth_user_id, email, name_zh, name_en, job_title, phone, whatsapp, licence_no,
            avatar_url, branch, bio, public_slug, show_on_website, display_order, active,
            specialties, served_estate_slugs, branch_id
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
            $16::text[], $17::text[], $18
          )
          RETURNING id
          `,
            identityAndProfileParams,
          );
    } else {
      rows = input.id
        ? await queryRows(
            `
            UPDATE staff_users AS target SET
              name_zh = $1,
              name_en = $2,
              job_title = $3,
              phone = $4,
              whatsapp = $5,
              licence_no = $6,
              avatar_url = $7,
              branch = $8,
              bio = $9,
              public_slug = $10,
              show_on_website = $11,
              display_order = $12,
              specialties = $13::text[],
              served_estate_slugs = $14::text[],
              branch_id = $15,
              updated_at = now()
            WHERE target.id = $16
              AND NOT EXISTS (
                SELECT 1
                FROM staff_roles privileged_role
                WHERE privileged_role.staff_user_id = target.id
                  AND privileged_role.role = 'admin'
              )
            RETURNING target.id
            `,
            [...publicProfileParams, input.id],
          )
        : await queryRows(
            `
            INSERT INTO staff_users (
              name_zh, name_en, job_title, phone, whatsapp, licence_no,
              avatar_url, branch, bio, public_slug, show_on_website, display_order,
              specialties, served_estate_slugs, branch_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::text[], $14::text[], $15)
            RETURNING id
            `,
            publicProfileParams,
          );
    }

    if (input.id && !rows[0]) return { id: "", error: "Not found" };
    const id = stringOrEmpty(rows[0]?.id);
    await writeAudit(
      actor.staffId,
      input.id ? "agent-profile.update" : "agent-profile.create",
      "staff_user",
      id,
    );
    return { id };
  } catch (error) {
    if (agentProfileSlugConflictError(error)) {
      return { id: "", error: "An agent already uses this public slug." };
    }
    throw error;
  }
}

export async function fetchAdminAiKnowledgeStatus(
  actor: StaffAccess,
): Promise<AdminAiKnowledgeStatus> {
  void actor;
  const config = getAiServerConfig();
  const rows = await queryRows(
    `SELECT
       (SELECT count(*)::int FROM ai_knowledge_sources) AS sources,
       (SELECT count(*)::int FROM ai_knowledge_chunks) AS chunks,
       (SELECT count(*)::int
        FROM ai_knowledge_chunks c
        JOIN ai_knowledge_sources s ON s.id = c.source_id
        WHERE c.visibility = 'public'
          AND s.public_visibility = 'public'
          AND c.stale = false
          AND s.published = true) AS public_chunks,
       (SELECT count(*)::int FROM ai_knowledge_chunks WHERE stale = true) AS stale_chunks,
       (SELECT max(last_indexed_at) FROM ai_knowledge_sources) AS last_indexed_at`,
  );
  const row = rows[0] ?? {};
  return {
    enabled: config.enabled,
    sources: numberOrNull(row.sources) ?? 0,
    chunks: numberOrNull(row.chunks) ?? 0,
    publicChunks: numberOrNull(row.public_chunks) ?? 0,
    staleChunks: numberOrNull(row.stale_chunks) ?? 0,
    lastIndexedAt: dateOrNull(row.last_indexed_at),
  };
}

export async function rebuildAdminAiKnowledge(
  actor: StaffAccess,
): Promise<AdminAiKnowledgeRebuildResult> {
  // FX-11a (E-10): the rebuild runs as the ai.knowledge.rebuild background job, the
  // same job and 5-minute idempotency window as POST /api/admin/ai/rebuild-knowledge.
  const { enqueueJob } = await import("../control-plane/jobs.server");
  const activeWindow = Math.floor(Date.now() / (5 * 60 * 1_000));
  const job = await enqueueJob({
    jobType: "ai.knowledge.rebuild",
    payloadVersion: 1,
    payload: { requestedByStaffId: actor.staffId },
    idempotencyKey: `ai.knowledge.rebuild:${activeWindow}`,
    actorStaffId: actor.staffId,
  });
  await writeAudit(actor.staffId, "ai.knowledge.rebuild.queued", "ai_knowledge", undefined, {
    jobId: job.id,
  });
  return { jobId: job.id, status: job.status };
}

export async function fetchAdminCrmSegments(actor: StaffAccess): Promise<AdminCrmSegmentRow[]> {
  void actor;
  return listCrmSegments();
}

export async function previewAdminCrmSegment(
  input: { prompt: string },
  actor: StaffAccess,
): Promise<AdminCrmSegmentPreview> {
  void actor;
  return previewCrmSegment({ prompt: input.prompt });
}

export async function saveAdminCrmSegment(
  input: {
    id?: string;
    name: string;
    description: string | null;
    natural_language_prompt: string;
    structured_filters: CrmSegmentFilters;
    status: "draft" | "active" | "archived";
  },
  actor: StaffAccess,
) {
  const id = await saveCrmSegment({
    ...input,
    staffId: actor.staffId,
  });
  await writeAudit(
    actor.staffId,
    input.id ? "ai.segment.update" : "ai.segment.create",
    "crm_segment",
    id,
  );
  return id;
}

export async function materializeAdminCrmSegment(input: { segmentId: string }, actor: StaffAccess) {
  const result = await materializeCrmSegment({ segmentId: input.segmentId });
  await writeAudit(actor.staffId, "ai.segment.materialize", "crm_segment", input.segmentId, result);
  return result;
}

/**
 * Builds a whatsapp_audiences row from a saved segment's filters, so a
 * segment built in 客戶分群 becomes an actual selectable audience in 推廣活動
 * instead of being a dead end -- the two features previously shared no data
 * path at all, despite sitting next to each other in the nav and both talking
 * about "合資格" customers. Reuses the exact filter vocabulary
 * fetchSegmentContacts already validates, so nothing about the segment (its
 * budget range, recency, opt-in requirement) is silently dropped in
 * translation the way a lossy field-by-field mapping would.
 *
 * Idempotent per segment via source_segment_id: re-running this (a
 * double-click, or re-syncing after the segment's prompt changed) UPDATEs the
 * one linked audience instead of INSERTing a duplicate every time. Verified
 * live that the naive insert-only version does exactly that -- two identical
 * "WhatsApp Segment" audiences from what was meant to be a single click.
 */
export async function createAdminAudienceFromSegment(
  input: { segmentId: string },
  actor: StaffAccess,
) {
  const { getSegmentForAudience } = await import("../ai/segments.server");
  const segment = await getSegmentForAudience(input.segmentId);
  if (!segment) throw new Error("Segment not found");

  const filters = normalizeAudienceFilters({
    intent: segment.filters.intent,
    source: segment.filters.source,
    estates: segment.filters.preferred_estates,
    district_slug: segment.filters.district_slug,
    assigned_agent_id: segment.filters.assigned_agent_id,
    budget_min: segment.filters.budget?.min ?? undefined,
    budget_max: segment.filters.budget?.max ?? undefined,
    last_activity_days: segment.filters.last_activity_days,
    require_whatsapp_opt_in: segment.filters.require_whatsapp_opt_in,
  });
  const description = `從客戶分群「${segment.name}」建立`;

  const existingRows = await queryRows<{ id: unknown }>(
    `SELECT id FROM whatsapp_audiences WHERE source_segment_id = $1 LIMIT 1`,
    [input.segmentId],
  );
  const existingId = stringOrNull(existingRows[0]?.id);

  const rows = existingId
    ? await queryRows(
        `UPDATE whatsapp_audiences SET name=$1, description=$2, filters=$3::jsonb, updated_at=now()
         WHERE id=$4 RETURNING id`,
        [segment.name, description, JSON.stringify(filters), existingId],
      )
    : await queryRows(
        `INSERT INTO whatsapp_audiences (name, description, filters, created_by, source_segment_id)
         VALUES ($1,$2,$3::jsonb,$4,$5)
         RETURNING id`,
        [segment.name, description, JSON.stringify(filters), actor.staffId, input.segmentId],
      );

  const id = stringOrEmpty(rows[0]?.id);
  await writeAudit(
    actor.staffId,
    existingId ? "audience.update_from_segment" : "audience.create_from_segment",
    "audience",
    id,
    { segmentId: input.segmentId },
  );
  return { id };
}

export async function listAdminCms() {
  const [estates, articles, faqGroups, faqs] = await Promise.all([
    queryRows(
      `SELECT id, slug, name_zh, name_en, district_slug, developer, year_completed, phases,
        total_units, area_min, area_max, description, hero_image, facilities,
        seo_title, seo_description, updated_at
       FROM estates
       ORDER BY updated_at DESC
       LIMIT 40`,
    ),
    queryRows(
      `SELECT id, slug, title, excerpt, content, cover_image, category, reading_minutes,
        published, published_at, seo_title, seo_description, updated_at
       FROM articles
       ORDER BY updated_at DESC
       LIMIT 40`,
    ),
    queryRows(
      `SELECT scope, (count(*) FILTER (WHERE published))::int AS total,
        (count(*) FILTER (WHERE NOT published))::int AS archived
       FROM faqs GROUP BY scope ORDER BY scope ASC LIMIT 80`,
    ),
    queryRows(
      `SELECT id, scope, question, answer, sort_order, created_at, published,
        ${cmsRowVersionSql("faq", "faqs")} AS version
       FROM faqs
       ORDER BY scope ASC, sort_order ASC, created_at ASC
       LIMIT 120`,
    ),
  ]);
  return {
    estates: estates.map((row) => ({
      id: stringOrEmpty(row.id),
      slug: stringOrEmpty(row.slug),
      name_zh: stringOrEmpty(row.name_zh),
      name_en: stringOrNull(row.name_en),
      district_slug: stringOrEmpty(row.district_slug),
      developer: stringOrNull(row.developer),
      year_completed: numberOrNull(row.year_completed),
      phases: numberOrNull(row.phases),
      total_units: numberOrNull(row.total_units),
      area_min: numberOrNull(row.area_min),
      area_max: numberOrNull(row.area_max),
      description: stringOrNull(row.description),
      hero_image: stringOrNull(row.hero_image),
      facilities: Array.isArray(row.facilities) ? row.facilities.map(String) : [],
      seo_title: stringOrNull(row.seo_title),
      seo_description: stringOrNull(row.seo_description),
      updated_at: rowDate(row.updated_at),
    })),
    articles: articles.map((row) => ({
      id: stringOrEmpty(row.id),
      slug: stringOrEmpty(row.slug),
      title: stringOrEmpty(row.title),
      excerpt: stringOrNull(row.excerpt),
      content: stringOrNull(row.content),
      cover_image: stringOrNull(row.cover_image),
      category: stringOrNull(row.category),
      reading_minutes: numberOrNull(row.reading_minutes),
      published: row.published === true,
      published_at: dateOrNull(row.published_at),
      seo_title: stringOrNull(row.seo_title),
      seo_description: stringOrNull(row.seo_description),
      updated_at: rowDate(row.updated_at),
    })),
    faqGroups: faqGroups.map((row) => ({
      scope: stringOrEmpty(row.scope),
      total: numberOrNull(row.total) ?? 0,
      archived: numberOrNull(row.archived) ?? 0,
    })),
    faqs: faqs.map((row) => ({
      id: stringOrEmpty(row.id),
      scope: stringOrEmpty(row.scope),
      question: stringOrEmpty(row.question),
      answer: stringOrEmpty(row.answer),
      sort_order: numberOrNull(row.sort_order) ?? 0,
      created_at: dateOrNull(row.created_at),
      published: row.published === true,
      version: stringOrEmpty(row.version),
    })),
  };
}

export async function fetchAdminCmsVideos() {
  let rows;
  try {
    rows = await queryRows(
      `
    SELECT id, title, video_url, description, sort_order, published, created_at, updated_at, category,
      ${cmsRowVersionSql("video", "cms_videos")} AS version
    FROM cms_videos
    ORDER BY sort_order ASC, created_at DESC, id DESC LIMIT 50
    `,
    );
  } catch (error) {
    if (isMissingCmsVideosTableError(error)) return [];
    throw error;
  }

  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    title: stringOrEmpty(row.title),
    video_url: stringOrEmpty(row.video_url),
    description: stringOrNull(row.description),
    sort_order: Number(row.sort_order ?? 0),
    published: booleanOrFalse(row.published),
    created_at: dateOrNull(row.created_at),
    updated_at: dateOrNull(row.updated_at),
    category: stringOrNull(row.category),
    version: stringOrEmpty(row.version),
  }));
}

export async function saveAdminCmsVideo(input: AdminCmsVideoInput, actor: StaffAccess) {
  if (
    typeof input.title !== "string" ||
    !input.title.trim() ||
    !Number.isSafeInteger(input.sort_order) ||
    typeof input.published !== "boolean"
  ) {
    throw new Response("Invalid CMS video", { status: 400 });
  }
  if (!isYouTubeVideoUrl(input.video_url)) {
    return { id: "", error: "請輸入有效 YouTube 連結" };
  }
  // An edit without a version (a pre-deploy bundle, a fixture) must not be a
  // blind overwrite of a colleague's save.
  if (input.id && !isCmsRowVersion(input.expected_version)) {
    throw new Response(CMS_ROW_VERSION_REQUIRED, { status: 400 });
  }

  const params: unknown[] = [
    input.title,
    input.video_url,
    input.description,
    input.sort_order,
    input.published,
    input.category,
  ];

  // Version check, write and audit row are one statement (C-12, C-16): a stale
  // tab writes nothing, and a failed audit insert rolls the write back. The
  // version hashes staff fields only, so a YouTube sync run that rewrites the
  // same title and URL (and updated_at) does not 409 the next staff save.
  let rows: Array<{
    id?: string;
    version?: string;
    current_version?: string;
    new_version?: string | null;
  }>;
  try {
    rows = input.id
      ? await queryRows(
          `
        WITH old AS (
          SELECT v.*, ${cmsRowVersionSql("video", "v")} AS version
          FROM cms_videos v
          WHERE v.id = $7::uuid
          FOR UPDATE
        ), upd AS (
          UPDATE cms_videos v SET
            title = $1,
            video_url = $2,
            description = $3,
            sort_order = $4,
            published = $5,
            category = $6,
            updated_at = now()
          FROM old o
          WHERE v.id = o.id AND o.version = $8
            AND (o.title, o.video_url, o.description, o.sort_order, o.published, o.category)
              IS DISTINCT FROM ($1::text, $2::text, $3::text, $4::integer, $5::boolean, $6::text)
          RETURNING v.*, ${cmsRowVersionSql("video", "v")} AS version
        ), diff AS (
          SELECT b.k, b.v AS before, a.v AS after
          FROM upd u, old o,
            LATERAL jsonb_each(${cmsRowFieldsJsonSql("video", "o")}) b(k, v)
            JOIN LATERAL jsonb_each(${cmsRowFieldsJsonSql("video", "u")}) a(k, v) ON a.k = b.k
          WHERE a.v IS DISTINCT FROM b.v
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $9::uuid, 'cms_video.update', 'cms_video', u.id, jsonb_build_object(
            'changed', (SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM diff),
            'before', (SELECT COALESCE(jsonb_object_agg(k, before), '{}'::jsonb) FROM diff),
            'after', (SELECT COALESCE(jsonb_object_agg(k, after), '{}'::jsonb) FROM diff),
            'expectedVersion', $8::text,
            'version', u.version)
          FROM upd u
          RETURNING id
        )
        SELECT o.id, o.version AS current_version, (SELECT version FROM upd) AS new_version
        FROM old o
        `,
          [...params, input.id, input.expected_version, actor.staffId],
        )
      : await queryRows(
          `
        WITH ins AS (
          INSERT INTO cms_videos AS v (title, video_url, description, sort_order, published, category)
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING v.*, ${cmsRowVersionSql("video", "v")} AS version
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $7::uuid, 'cms_video.create', 'cms_video', i.id, jsonb_build_object(
            'after', ${cmsRowFieldsJsonSql("video", "i")},
            'version', i.version)
          FROM ins i
          RETURNING id
        )
        SELECT i.id, i.version FROM ins i
        `,
          [...params, actor.staffId],
        );
  } catch (error) {
    if (isMissingCmsVideosTableError(error)) {
      return { id: "", error: "影片資料表尚未建立，請先執行資料庫 migration" };
    }
    throw error;
  }

  const row = rows[0];
  if (!input.id) return { id: stringOrEmpty(row?.id), version: stringOrEmpty(row?.version) };
  if (!row) return { id: "", error: "Not found" };
  if (row.current_version !== input.expected_version) {
    throw new Response(CMS_ROW_CHANGED, { status: 409 });
  }
  return { id: input.id, version: row.new_version ?? row.current_version };
}

export async function saveAdminFaq(input: AdminFaqInput, actor: StaffAccess) {
  requireNonEmpty(input.scope, "scope");
  requireNonEmpty(input.question, "question");
  requireNonEmpty(input.answer, "answer");
  // An edit without a version (a pre-deploy bundle, a fixture) must not be a
  // blind overwrite of a colleague's save.
  if (input.id && !isCmsRowVersion(input.expected_version)) {
    throw new Response(CMS_ROW_VERSION_REQUIRED, { status: 400 });
  }
  const values = [input.scope, input.question, input.answer, input.sort_order];

  // Each branch is one statement: version check, write and audit row commit
  // together (C-12, C-16).
  if (input.id) {
    const rows = await queryRows<{
      current_version: string;
      published: boolean;
      new_version: string | null;
    }>(
      `WITH old AS (
         SELECT f.*, ${cmsRowVersionSql("faq", "f")} AS version
         FROM faqs f
         WHERE f.id = $5::uuid
         FOR UPDATE
       ), upd AS (
         UPDATE faqs f SET scope = $1, question = $2, answer = $3, sort_order = $4
         FROM old o
         WHERE f.id = o.id AND o.version = $6 AND o.published
           AND (o.scope, o.question, o.answer, o.sort_order)
             IS DISTINCT FROM ($1::text, $2::text, $3::text, $4::integer)
         RETURNING f.*, ${cmsRowVersionSql("faq", "f")} AS version
       ), diff AS (
         SELECT b.k, b.v AS before, a.v AS after
         FROM upd u, old o,
           LATERAL jsonb_each(${cmsRowFieldsJsonSql("faq", "o")}) b(k, v)
           JOIN LATERAL jsonb_each(${cmsRowFieldsJsonSql("faq", "u")}) a(k, v) ON a.k = b.k
         WHERE a.v IS DISTINCT FROM b.v
       ), audit AS (
         INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
         SELECT $7::uuid, 'faq.update', 'faq', u.id, jsonb_build_object(
           'changed', (SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM diff),
           'before', (SELECT COALESCE(jsonb_object_agg(k, before), '{}'::jsonb) FROM diff),
           'after', (SELECT COALESCE(jsonb_object_agg(k, after), '{}'::jsonb) FROM diff),
           'expectedVersion', $6::text,
           'version', u.version)
         FROM upd u
         RETURNING id
       )
       SELECT o.version AS current_version, o.published, (SELECT version FROM upd) AS new_version
       FROM old o`,
      [...values, input.id, input.expected_version, actor.staffId],
    );
    const row = rows[0];
    if (!row) return { id: "", error: "Not found" };
    if (row.published !== true) throw new Response(FAQ_ARCHIVED, { status: 409 });
    if (row.current_version !== input.expected_version) {
      throw new Response(CMS_ROW_CHANGED, { status: 409 });
    }
    // An unchanged save (a double click) keeps the version and writes no audit row.
    return { id: input.id, inserted: false, version: row.new_version ?? row.current_version };
  }

  if (input.upsert) {
    // Bulk import updates a live match in place. An archived match is left
    // alone (DO UPDATE ... WHERE f.published returns no row) and reported, so
    // an import never rewrites a hidden answer while claiming success. A
    // re-import of the same answer writes no audit row.
    // prior locks the live match before ins writes it, so the audit `before`
    // is the committed answer a racing import left, not this snapshot's. ins
    // reads prior through an InitPlan to force that order: read only by audit,
    // prior would run after ins and FOR UPDATE would skip the row ins changed.
    const rows = await queryRows<{ id: string; inserted: boolean; version: string }>(
      `WITH prior AS (
         SELECT f.* FROM faqs f WHERE f.scope = $1 AND f.question = $2 FOR UPDATE
       ), ins AS (
         INSERT INTO faqs AS f (scope, question, answer, sort_order)
         SELECT $1::text, $2::text, $3::text, $4::integer
         WHERE (SELECT count(*) FROM prior) >= 0
         ON CONFLICT (scope, question) DO UPDATE
           SET answer = EXCLUDED.answer
           WHERE f.published
         RETURNING f.*, (f.xmax = 0) AS inserted, ${cmsRowVersionSql("faq", "f")} AS version
       ), audit AS (
         INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
         SELECT $5::uuid,
           CASE WHEN i.inserted THEN 'faq.create' ELSE 'faq.update' END,
           'faq', i.id,
           CASE WHEN i.inserted
             THEN jsonb_build_object('after', ${cmsRowFieldsJsonSql("faq", "i")}, 'version', i.version)
             ELSE jsonb_build_object(
               'changed', '["answer"]'::jsonb,
               'before', jsonb_build_object('answer', p.answer),
               'after', jsonb_build_object('answer', i.answer),
               'version', i.version)
           END
         FROM ins i LEFT JOIN prior p ON p.id = i.id
         WHERE i.inserted OR p.answer IS DISTINCT FROM i.answer
         RETURNING id
       )
       SELECT i.id, i.inserted, i.version FROM ins i`,
      [...values, actor.staffId],
    );
    const row = rows[0];
    if (!row) return { id: "", error: FAQ_ARCHIVED };
    return { id: stringOrEmpty(row.id), inserted: row.inserted !== false, version: row.version };
  }

  // The single-FAQ form must not silently replace a different row's answer and
  // report it as a create. DO NOTHING returns no row on conflict, which becomes
  // a refusal below; an archived match is named so staff can restore it.
  const rows = await queryRows<{
    id: string | null;
    version: string | null;
    existing_published: boolean | null;
  }>(
    `WITH ins AS (
       INSERT INTO faqs AS f (scope, question, answer, sort_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (scope, question) DO NOTHING
       RETURNING f.*, ${cmsRowVersionSql("faq", "f")} AS version
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $5::uuid, 'faq.create', 'faq', i.id, jsonb_build_object(
         'after', ${cmsRowFieldsJsonSql("faq", "i")},
         'version', i.version)
       FROM ins i
       RETURNING id
     )
     SELECT (SELECT id FROM ins) AS id, (SELECT version FROM ins) AS version,
       (SELECT f.published FROM faqs f WHERE f.scope = $1 AND f.question = $2) AS existing_published`,
    [...values, actor.staffId],
  );
  const row = rows[0];
  if (!row?.id) {
    return {
      id: "",
      error:
        row?.existing_published === false
          ? FAQ_ARCHIVED_DUPLICATE
          : "此範圍已有相同問題，請改用編輯。",
    };
  }
  return { id: stringOrEmpty(row.id), inserted: true, version: stringOrEmpty(row.version) };
}

// FX-18a Task 2 (C-12). Same advisory identity cms_mutate takes (re-entrant).
const FAQ_CMS_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('cms:faq:' || $1::uuid::text, 0))`;

/** cms_mutate raises FORBIDDEN for a non-admin/manager actor. */
function faqCmsMutateError(error: unknown): never {
  if (error instanceof Error && /\bFORBIDDEN\b/.test(error.message)) {
    throw new Response("Forbidden", { status: 403 });
  }
  throw error;
}

/** Delete is a soft delete: cms_mutate('archive') sets published=false, writes the
 *  archived revision and the cms_archived audit row. FAQ edits bypass the revision
 *  engine, so the live row is snapshotted as the published revision first, in the
 *  same transaction; restore then brings back the answer it had when archived. */
export async function deleteAdminFaq(
  id: string,
  actor: StaffAccess,
): Promise<{ ok: true } | { ok: false; error: "Not found" }> {
  let results: unknown[][];
  try {
    results = (await transactionRows([
      { statement: FAQ_CMS_LOCK_SQL, params: [id] },
      {
        // saveAdminFaq and reorderAdminFaqs take this row lock, not the advisory
        // one: hold it before the snapshot so no save can land between the
        // snapshot and the archive. A racing save waits, then gets FAQ_ARCHIVED.
        statement: `SELECT id FROM faqs WHERE id = $1::uuid FOR UPDATE`,
        params: [id],
      },
      {
        // A stale publication (the July snapshot, or an older one) gives way to
        // the live row. Only while the FAQ is live: an archived FAQ is untouched.
        statement: `UPDATE cms_content_revisions SET state = 'superseded'
          WHERE resource_type = 'faq' AND resource_id = $1::uuid AND state = 'published'
            AND EXISTS (SELECT 1 FROM faqs f WHERE f.id = $1::uuid AND f.published)
            AND payload IS DISTINCT FROM (
              SELECT to_jsonb(f) - 'created_at' - 'updated_at' FROM faqs f
              WHERE f.id = $1::uuid AND f.published)`,
        params: [id],
      },
      {
        statement: `INSERT INTO cms_content_revisions
            (resource_type, resource_id, version_number, state, payload, created_by, published_at)
          SELECT 'faq', f.id,
            (SELECT COALESCE(MAX(version_number), 0) + 1 FROM cms_content_revisions
             WHERE resource_type = 'faq' AND resource_id = $1::uuid),
            'published', to_jsonb(f) - 'created_at' - 'updated_at', $2::uuid, now()
          FROM faqs f
          WHERE f.id = $1::uuid AND f.published
            AND NOT EXISTS (SELECT 1 FROM cms_content_revisions
              WHERE resource_type = 'faq' AND resource_id = $1::uuid AND state = 'published')`,
        params: [id, actor.staffId],
      },
      {
        statement: `SELECT cms_mutate('archive', 'faq', f.id, $2::uuid) AS revision
          FROM faqs f WHERE f.id = $1::uuid AND f.published`,
        params: [id, actor.staffId],
      },
    ])) as unknown[][];
  } catch (error) {
    faqCmsMutateError(error);
  }
  if (!results[4]?.[0]) return { ok: false, error: "Not found" };
  return { ok: true };
}

/** Restore an archived FAQ to the answer it had when archived: cms_mutate('restore')
 *  makes a draft from the newest archived revision, then cms_mutate('publish')
 *  publishes only that draft. One transaction; admin/manager only (cms_mutate). */
export async function restoreAdminFaq(
  id: string,
  actor: StaffAccess,
): Promise<{ ok: true; version: string } | { ok: false; error: "Not found" }> {
  let results: unknown[][];
  try {
    results = (await transactionRows([
      { statement: FAQ_CMS_LOCK_SQL, params: [id] },
      {
        statement: `SELECT cms_mutate('restore', 'faq', f.id, $2::uuid, NULL, NULL, NULL,
            (SELECT r.id FROM cms_content_revisions r
             WHERE r.resource_type = 'faq' AND r.resource_id = $1::uuid AND r.state = 'archived'
             ORDER BY r.version_number DESC LIMIT 1)) AS revision
          FROM faqs f WHERE f.id = $1::uuid AND NOT f.published`,
        params: [id, actor.staffId],
      },
      {
        // Publish only the draft this transaction just made (created_at = now()).
        // Whenever the restore above ran (the FAQ is still unpublished), publish
        // is called; with no such draft it gets a NULL revision and raises, so a
        // restore draft and its audit row never commit unpublished.
        statement: `SELECT cms_mutate('publish', 'faq', $1::uuid, $2::uuid, NULL,
            d.base_published_version, 1, d.id) AS revision
          FROM faqs f
          LEFT JOIN LATERAL (
            SELECT r.id, r.base_published_version FROM cms_content_revisions r
            WHERE r.resource_type = 'faq' AND r.resource_id = $1::uuid AND r.state = 'draft'
              AND r.draft_retired_at IS NULL AND r.created_by = $2::uuid
              AND r.restored_from_revision_id IS NOT NULL AND r.created_at = now()
            ORDER BY r.version_number DESC LIMIT 1
          ) d ON true
          WHERE f.id = $1::uuid AND NOT f.published`,
        params: [id, actor.staffId],
      },
      {
        statement: `SELECT ${cmsRowVersionSql("faq", "f")} AS version
          FROM faqs f WHERE f.id = $1::uuid AND f.published`,
        params: [id],
      },
    ])) as unknown[][];
  } catch (error) {
    const dbError = error as { code?: unknown; constraint?: unknown; message?: unknown };
    if (
      String(dbError?.code ?? "") === "23505" &&
      String(dbError?.constraint ?? "") === "faqs_scope_question_key"
    ) {
      throw new Response(FAQ_RESTORE_CONFLICT, { status: 409 });
    }
    // Unpublished but never archived through the revision engine: nothing to restore.
    if (error instanceof Error && /\bCMS_REVISION_NOT_FOUND\b/.test(error.message)) {
      return { ok: false, error: "Not found" };
    }
    faqCmsMutateError(error);
  }
  const row = results[3]?.[0] as { version?: unknown } | undefined;
  if (!results[1]?.[0] || !row) return { ok: false, error: "Not found" };
  return { ok: true, version: stringOrEmpty(row.version) };
}

/** Which of the supplied (scope, question) pairs already exist.
 *
 * The import preview used to diff against `listAdminCms()`'s FAQ page, which is
 * capped at 120 rows. On a site with more FAQs than that -- exactly the site
 * that needs bulk import -- every unloaded question showed as 新增 and the
 * confirm asserted 「全部為新增，不會覆寫現有 FAQ。」 while the write path's
 * ON CONFLICT DO UPDATE overwrote live answers in place. The diff has to be
 * resolved against the whole table, so it belongs here. */
export async function checkAdminFaqConflicts(
  keys: Array<{ scope: string; question: string }>,
  _actor: StaffAccess,
): Promise<{ existing: FaqKey[]; archived: FaqKey[] }> {
  if (!keys.length) return { existing: [], archived: [] };

  const scopes = keys.map((key) => key.scope);
  const questions = keys.map((key) => key.question);
  const rows = await queryRows(
    `SELECT scope, question, published
     FROM faqs
     WHERE (scope, question) IN (
       SELECT UNNEST($1::text[]), UNNEST($2::text[])
     )`,
    [scopes, questions],
  );

  // An archived match is not overwritten: the import skips it (FX-18a Task 2).
  const key = (row: Record<string, unknown>) => ({
    scope: stringOrEmpty(row.scope),
    question: stringOrEmpty(row.question),
  });
  return {
    existing: rows.filter((row) => row.published === true).map(key),
    archived: rows.filter((row) => row.published !== true).map(key),
  };
}

type FaqKey = { scope: string; question: string };

export async function reorderAdminFaqs(orderedIds: string[], actor: StaffAccess) {
  // The CMS read model exposes at most 120 FAQs for reordering.
  if (!Array.isArray(orderedIds) || orderedIds.length > 120) {
    throw new Response("Invalid FAQ order.", { status: 400 });
  }
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (
      typeof id !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
      seen.has(id.toLowerCase())
    ) {
      throw new Response("Invalid FAQ order.", { status: 400 });
    }
    seen.add(id.toLowerCase());
  }
  if (orderedIds.length === 0) return { ok: true };

  // NOTE: the faqs table has no updated_at column in this schema, so the
  // batched UPDATE only sets sort_order (matching the previous per-row loop).
  const rows = await queryRows(
    `
    UPDATE faqs SET sort_order = d.ord
    FROM (
      SELECT id, ordinality AS ord
      FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, ordinality)
    ) AS d
    WHERE faqs.id = d.id
      AND faqs.sort_order IS DISTINCT FROM d.ord
    RETURNING faqs.id
    `,
    [orderedIds],
  );
  if (rows.length === 0) return { ok: true };
  await writeAudit(actor.staffId, "faq.reorder", "faq", undefined, { orderedIds });
  return { ok: true };
}

export async function fetchAdminMediaAssets() {
  const rows = await queryRows(
    `SELECT id, url, pathname, content_type, size_bytes, alt_text, owner_type, owner_id, created_at
     FROM media_assets
     ORDER BY created_at DESC, id DESC LIMIT 50`,
  );
  return rows.map((row) => ({
    id: stringOrEmpty(row.id),
    url: stringOrEmpty(row.url),
    pathname: stringOrEmpty(row.pathname),
    content_type: stringOrNull(row.content_type),
    size_bytes: numberOrNull(row.size_bytes),
    alt_text: stringOrNull(row.alt_text),
    owner_type: stringOrEmpty(row.owner_type),
    owner_id: stringOrNull(row.owner_id),
    created_at: rowDate(row.created_at),
  }));
}

export async function updateAdminMediaAsset(
  input: { id: string; alt_text: string | null; owner_type: string; owner_id: string | null },
  actor: StaffAccess,
) {
  const rows = await queryRows(
    "UPDATE media_assets SET alt_text = $1, owner_type = $2, owner_id = $3 WHERE id = $4 RETURNING id",
    [input.alt_text, input.owner_type, input.owner_id, input.id],
  );
  if (!rows[0]) return { ok: false, error: "Not found" };
  await writeAudit(actor.staffId, "media.update", "media", input.id);
  return { ok: true };
}

export async function listAdminLeads(actor?: StaffAccess): Promise<AdminLeadRow[]> {
  const scope = actor ? agentScope(actor) : null;
  const params: unknown[] = [];
  const where =
    scope !== null ? `WHERE l.assigned_agent_id = ${addParam(params, scope)}::uuid` : "";

  // Share attribution is a later migration: when it is missing the list still has to
  // render, so the columns are projected as NULL and the joiner is omitted.
  const leadsQuery = (withShareAttribution: boolean) => `
    SELECT
      l.id,
      l.stage,
      l.intent,
      l.budget_min,
      l.budget_max,
      l.source,
      l.note,
      l.created_at,
      l.assigned_agent_id,
      to_jsonb(l)->>'share_channel' AS share_channel,
      ${
        withShareAttribution
          ? "l.share_agent_id,\n      COALESCE(sharer.name_zh, sharer.name_en) AS share_agent_name,"
          : "NULL::uuid AS share_agent_id,\n      NULL::text AS share_agent_name,"
      }
      c.name,
      c.phone,
      c.email,
      c.opt_in_whatsapp,
      COALESCE(to_jsonb(l)->>'private_listing_no', p.listing_no) AS listing_no,
      p.title_zh AS property_title
    FROM crm_leads l
    LEFT JOIN crm_contacts c ON c.id = l.contact_id
    LEFT JOIN properties p ON p.id = l.property_id
    ${withShareAttribution ? "LEFT JOIN staff_users sharer ON sharer.id = l.share_agent_id" : ""}
    ${where}
    ORDER BY l.updated_at DESC, l.created_at DESC
    LIMIT 50
    `;
  try {
    return await queryRows<AdminLeadRow>(leadsQuery(true), params);
  } catch (error) {
    if (!isMissingShareAttributionColumnError(error)) throw error;
    return queryRows<AdminLeadRow>(leadsQuery(false), params);
  }
}

export async function fetchAdminLead(id: string, actor?: StaffAccess) {
  const scope = actor ? agentScope(actor) : null;
  const { leadVersionSql } = await import("./lead-version");
  const rows = await queryRows(
    `
    SELECT
      l.id,
      l.stage,
      l.intent,
      l.budget_min,
      l.budget_max,
      l.source,
      l.note,
      l.created_at,
      l.contact_id,
      l.assigned_agent_id,
      to_jsonb(l)->>'share_agent_id' AS share_agent_id,
      COALESCE(sharer.name_zh, sharer.name_en) AS share_agent_name,
      to_jsonb(l)->>'share_channel' AS share_channel,
      ${staffPhoneSql("c.phone")} AS staff_phone,
      l.preferred_estates,
      ${leadVersionSql("l")} AS version,
      l.quality,
      l.quality_marked_at,
      COALESCE(qm.name_zh, qm.name_en) AS quality_marked_by_name,
      c.name,
      c.phone,
      c.email,
      c.opt_in_whatsapp,
      -- C-15: an enquiry about an unknown listing still shows the number it was about.
      COALESCE(
        to_jsonb(l)->>'private_listing_no',
        p.listing_no,
        (SELECT i.public_listing_no FROM inquiries i
          WHERE i.crm_lead_id = l.id AND i.public_listing_no IS NOT NULL
          ORDER BY i.created_at DESC LIMIT 1)
      ) AS listing_no,
      p.title_zh AS property_title
    FROM crm_leads l
    LEFT JOIN crm_contacts c ON c.id = l.contact_id
    LEFT JOIN properties p ON p.id = l.property_id
    LEFT JOIN staff_users sharer ON sharer.id = (to_jsonb(l)->>'share_agent_id')::uuid
    LEFT JOIN staff_users qm ON qm.id = l.quality_marked_by
    WHERE l.id = $1${scope !== null ? " AND l.assigned_agent_id = $2" : ""}
    LIMIT 1
    `,
    scope !== null ? [id, scope] : [id],
  );
  const lead = rows[0];
  if (!lead) return null;

  const activities = await queryRows(
    `
    SELECT
      a.id,
      a.activity_type,
      a.body,
      a.due_at,
      a.completed_at,
      a.created_at,
      COALESCE(s.name_zh, s.name_en) AS staff_name
    FROM crm_activities a
    LEFT JOIN staff_users s ON s.id = a.staff_user_id
    WHERE a.lead_id = $1
    ORDER BY a.created_at DESC
    `,
    [id],
  );

  return {
    id: stringOrEmpty(lead.id),
    stage: stringOrEmpty(lead.stage),
    intent: stringOrEmpty(lead.intent),
    budget_min: numberOrNull(lead.budget_min),
    budget_max: numberOrNull(lead.budget_max),
    source: stringOrEmpty(lead.source),
    note: stringOrNull(lead.note),
    created_at: rowDate(lead.created_at),
    name: stringOrNull(lead.name),
    phone: stringOrNull(lead.phone),
    email: stringOrNull(lead.email),
    opt_in_whatsapp: lead.opt_in_whatsapp === true,
    assigned_agent_id: stringOrNull(lead.assigned_agent_id),
    share_agent_id: stringOrNull(lead.share_agent_id),
    share_agent_name: stringOrNull(lead.share_agent_name),
    share_channel: stringOrNull(lead.share_channel),
    staff_phone: lead.staff_phone === true,
    listing_no: stringOrNull(lead.listing_no),
    property_title: stringOrNull(lead.property_title),
    contact_id: stringOrNull(lead.contact_id),
    quality: isLeadQuality(lead.quality) ? lead.quality : null,
    quality_marked_at: dateOrNull(lead.quality_marked_at),
    quality_marked_by_name: stringOrNull(lead.quality_marked_by_name),
    // Opaque SQL-generated token: a string, never a Date (FX-09, FX-05b lesson).
    version: stringOrEmpty(lead.version),
    preferred_estates: Array.isArray(lead.preferred_estates)
      ? lead.preferred_estates.map(String)
      : [],
    activities: activities.map((activity) => ({
      id: stringOrEmpty(activity.id),
      activity_type: stringOrEmpty(activity.activity_type),
      body: stringOrNull(activity.body),
      due_at: dateOrNull(activity.due_at),
      completed_at: dateOrNull(activity.completed_at),
      created_at: rowDate(activity.created_at),
      staff_name: stringOrNull(activity.staff_name),
    })),
  };
}

/**
 * Throw 403 unless the actor may act on this lead.
 *
 * fetchAdminLead and updateAdminLead have always scoped agents to their own
 * rows, but the AI surface around them did not: it took a lead id straight from
 * the client and never joined back to assigned_agent_id. An agent who kept a
 * UUID after reassignment (or read one off a crm_ai_tags id) could pull another
 * agent's enriched profile, overwrite it, and burn a paid LLM call doing it.
 *
 * Null scope means admin/manager, who legitimately see every lead.
 */
async function assertLeadInScope(leadId: string, actor: StaffAccess) {
  const scope = agentScope(actor);
  if (scope === null) return;
  const rows = await queryRows(
    `SELECT 1 FROM crm_leads WHERE id = $1::uuid AND assigned_agent_id = $2::uuid LIMIT 1`,
    [leadId, scope],
  );
  if (!rows[0]) throw new Response("Forbidden", { status: 403 });
}

/** Same, reached through the tag's owning lead. */
async function assertAiTagInScope(tagId: string, actor: StaffAccess) {
  const scope = agentScope(actor);
  if (scope === null) return;
  const rows = await queryRows(
    `SELECT 1
       FROM crm_ai_tags t
       JOIN crm_leads l ON l.id = t.lead_id
      WHERE t.id = $1::uuid AND l.assigned_agent_id = $2::uuid
      LIMIT 1`,
    [tagId, scope],
  );
  if (!rows[0]) throw new Response("Forbidden", { status: 403 });
}

export async function fetchAdminLeadAiProfile(
  input: { leadId: string },
  actor: StaffAccess,
): Promise<AdminLeadAiProfile> {
  await assertLeadInScope(input.leadId, actor);
  return fetchCrmAiProfile({ leadId: input.leadId });
}

export async function analyzeAdminLeadAiProfile(
  input: { leadId: string; requestId?: string },
  actor: StaffAccess,
): Promise<AdminLeadAiProfile> {
  await assertLeadInScope(input.leadId, actor);
  const result = await analyzeCrmLead(input.leadId, actor, { requestId: input.requestId });
  await writeAudit(
    actor.staffId,
    result.analysis?.status === "completed"
      ? "ai.lead.analyze"
      : "ai.lead." + (result.analysis?.status ?? "failed"),
    "lead",
    input.leadId,
  );
  return result;
}

export async function approveAdminAiTag(input: { tagId: string }, actor: StaffAccess) {
  await assertAiTagInScope(input.tagId, actor);
  const result = await approveCrmAiTag(
    {
      tagId: input.tagId,
      staffId: actor.staffId,
      approve: true,
    },
    actor,
  );
  await writeAudit(actor.staffId, "ai.tag.approve", "ai_tag", input.tagId);
  return result;
}

export async function cancelAdminLeadAiAnalysis(
  input: { leadId: string; runId: string },
  actor: StaffAccess,
) {
  return cancelCrmAnalysisRun(input.leadId, input.runId, actor);
}

export async function rejectAdminAiTag(input: { tagId: string }, actor: StaffAccess) {
  await assertAiTagInScope(input.tagId, actor);
  const result = await approveCrmAiTag(
    {
      tagId: input.tagId,
      staffId: actor.staffId,
      approve: false,
    },
    actor,
  );
  await writeAudit(actor.staffId, "ai.tag.reject", "ai_tag", input.tagId);
  return result;
}

/**
 * Save one lead with optimistic concurrency (FX-09).
 *
 * One statement locks the row, compares the caller's expected_version with the
 * current one, checks that a newly chosen assignee is active, writes only when
 * at least one field differs, and inserts the audit row with the before and
 * after values of the changed fields. A repeat save at the current version
 * with no edits writes nothing and returns that version. A save at a stale
 * version always 409s, even when it would change nothing, so a stale draft can
 * never pick up a fresh version.
 */
export async function updateAdminLead(
  input: AdminLeadUpdateInput,
  actor: StaffAccess,
): Promise<import("./admin-data.types").AdminLeadUpdateResult> {
  const budgetProblem = leadBudgetError(input.budget_min, input.budget_max);
  if (budgetProblem) throw new Response(budgetProblem, { status: 400 });
  const { leadVersionSql, isLeadVersion, LEAD_CHANGED, LEAD_VERSION_REQUIRED, ASSIGNEE_INACTIVE } =
    await import("./lead-version");
  // A client without a version (a pre-deploy bundle, a fixture) must not be
  // treated as a blind overwrite.
  if (!isLeadVersion(input.expected_version)) {
    throw new Response(LEAD_VERSION_REQUIRED, { status: 400 });
  }
  const scope = agentScope(actor);
  const params: unknown[] = [
    input.stage,
    input.intent,
    input.budget_min,
    input.budget_max,
    input.preferred_estates,
    input.assigned_agent_id,
    input.note,
    input.id,
    input.expected_version,
    actor.staffId,
  ];
  if (scope !== null) params.push(scope);
  const fields = (alias: string) =>
    `'stage',${alias}.stage,'intent',${alias}.intent,'budget_min',${alias}.budget_min,` +
    `'budget_max',${alias}.budget_max,'preferred_estates',${alias}.preferred_estates,` +
    `'assigned_agent_id',${alias}.assigned_agent_id,'note',${alias}.note`;
  const rows = await queryRows<{
    current_version: string;
    assignee_ok: boolean;
    new_version: string | null;
    changed: import("./admin-data.types").AdminLeadField[];
  }>(
    `WITH old AS (
       SELECT l.*, ${leadVersionSql("l")} AS version
       FROM crm_leads l
       WHERE l.id = $8::uuid${scope !== null ? " AND l.assigned_agent_id = $11::uuid" : ""}
         AND ${notPrivateVoidedSql("l")}
       FOR UPDATE
     ), assignee AS (
       SELECT ($6::uuid IS NULL OR $6::uuid IS NOT DISTINCT FROM o.assigned_agent_id
         OR EXISTS (SELECT 1 FROM staff_users s WHERE s.id = $6::uuid AND s.active)) AS ok
       FROM old o
     ), upd AS (
       UPDATE crm_leads l SET
         stage = $1::crm_lead_stage,
         closed_won_at = CASE
           WHEN $1::crm_lead_stage = 'closed_won' AND o.stage IS DISTINCT FROM 'closed_won' THEN now()
           WHEN $1::crm_lead_stage <> 'closed_won' THEN NULL
           ELSE o.closed_won_at END,
         intent = $2,
         budget_min = $3,
         budget_max = $4,
         preferred_estates = $5::text[],
         assigned_agent_id = $6::uuid,
         note = $7,
         updated_at = GREATEST(now(), o.updated_at + interval '1 microsecond')
       FROM old o, assignee a
       WHERE l.id = o.id AND o.version = $9 AND a.ok
         AND (o.stage, o.intent, o.budget_min, o.budget_max, o.preferred_estates, o.assigned_agent_id, o.note)
           IS DISTINCT FROM ($1::crm_lead_stage, $2, $3::numeric, $4::numeric, $5::text[], $6::uuid, $7)
       RETURNING l.*, ${leadVersionSql("l")} AS version
     ), diff AS (
       SELECT b.k, b.v AS before, a.v AS after
       FROM upd u, old o,
         LATERAL jsonb_each(jsonb_build_object(${fields("o")})) b(k, v)
         JOIN LATERAL jsonb_each(jsonb_build_object(${fields("u")})) a(k, v) ON a.k = b.k
       WHERE a.v IS DISTINCT FROM b.v
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $10::uuid, 'lead.update', 'lead', u.id, jsonb_build_object(
         'changed', (SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM diff),
         'before', (SELECT COALESCE(jsonb_object_agg(k, before), '{}'::jsonb) FROM diff),
         'after', (SELECT COALESCE(jsonb_object_agg(k, after), '{}'::jsonb) FROM diff),
         'expectedVersion', $9::text,
         'version', u.version)
       FROM upd u
       RETURNING id
     )
     SELECT o.version AS current_version, a.ok AS assignee_ok,
       (SELECT version FROM upd) AS new_version,
       (SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM diff) AS changed
     FROM old o CROSS JOIN assignee a`,
    params,
  );
  const row = rows[0];
  if (!row) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    return { ok: false, error: "Not found" };
  }
  if (row.current_version !== input.expected_version) {
    // Id only, no PII: gives the canary a conflict rate.
    console.warn("LEAD_CHANGED", { leadId: input.id });
    throw new Response(LEAD_CHANGED, { status: 409 });
  }
  if (!row.assignee_ok) throw new Response(ASSIGNEE_INACTIVE, { status: 400 });
  return {
    ok: true,
    version: row.new_version ?? row.current_version,
    changed: Array.isArray(row.changed) ? row.changed : [],
  };
}

/** Re-stage or reassign many leads in one statement.
 *
 * The alternative the UI had was no bulk workflow at all: reassigning 30 leads
 * meant 30 open -> save -> refetch cycles, each re-fetching the whole list. A
 * client-side loop over updateAdminLead would not have fixed that -- it would
 * have moved the serial round-trips around and, because AdminLeadUpdateInput has
 * no partial-update path, each iteration would rewrite every field of a lead
 * from a draft the operator never opened.
 *
 * Only the fields explicitly supplied are written. `assigned_agent_id` is
 * nullable and null means "unassign", so presence is signalled by a separate
 * flag rather than by null-checking the value.
 *
 * Returns how many rows actually changed alongside how many were asked for, so
 * the caller can be honest when agent scoping silently excluded some.
 */
export async function bulkUpdateAdminLeads(
  input: {
    ids: string[];
    stage?: string;
    assigned_agent_id?: string | null;
    assignAgent?: boolean;
  },
  actor: StaffAccess,
) {
  const ids = Array.from(new Set(input.ids.filter((id) => typeof id === "string" && id.trim())));
  if (!ids.length) return { ok: false as const, error: "NO_LEADS_SELECTED" };
  if (ids.length > BULK_LEAD_UPDATE_LIMIT) {
    return { ok: false as const, error: "TOO_MANY_LEADS_SELECTED" };
  }

  const setStage = typeof input.stage === "string" && input.stage.length > 0;
  const setAgent = input.assignAgent === true;
  if (!setStage && !setAgent) return { ok: false as const, error: "NO_CHANGES_REQUESTED" };

  const scope = agentScope(actor);
  const params: unknown[] = [
    ids,
    setStage,
    setStage ? input.stage : null,
    setAgent,
    setAgent ? (input.assigned_agent_id ?? null) : null,
  ];
  if (scope !== null) params.push(scope);

  const { ASSIGNEE_INACTIVE } = await import("./lead-version");
  // The version only moves when a row really changes, so re-staging to the
  // value a lead already has cannot 409 a colleague who has it open. Unchanged
  // rows are still counted as updated: they are in the requested state.
  const rows = await queryRows<{ assignee_ok: boolean; ids: string[] }>(
    `WITH assignee AS (
       SELECT (NOT $4::boolean OR $5::uuid IS NULL
               OR EXISTS(SELECT 1 FROM staff_users s WHERE s.id=$5::uuid AND s.active)) AS ok
     ), updated AS (
       UPDATE crm_leads SET
         stage = CASE WHEN $2::boolean THEN $3::crm_lead_stage ELSE stage END,
         closed_won_at = CASE
           WHEN $2::boolean THEN
             CASE
               WHEN $3::crm_lead_stage = 'closed_won' AND stage IS DISTINCT FROM 'closed_won' THEN now()
               WHEN $3::crm_lead_stage <> 'closed_won' THEN NULL
               ELSE closed_won_at END
           ELSE closed_won_at END,
         assigned_agent_id = CASE WHEN $4::boolean THEN $5::uuid ELSE assigned_agent_id END,
         updated_at = CASE WHEN (stage, assigned_agent_id) IS DISTINCT FROM (
             CASE WHEN $2::boolean THEN $3::crm_lead_stage ELSE stage END,
             CASE WHEN $4::boolean THEN $5::uuid ELSE assigned_agent_id END)
           THEN GREATEST(now(), updated_at + interval '1 microsecond')
           ELSE updated_at END
       WHERE id = ANY($1::uuid[])${scope !== null ? " AND assigned_agent_id = $6" : ""} AND (SELECT ok FROM assignee)
         AND ${notPrivateVoidedSql("crm_leads")}
       RETURNING id::text AS id
     )
     SELECT (SELECT ok FROM assignee) AS assignee_ok, COALESCE(array_agg(id), '{}') AS ids FROM updated`,
    params,
  );
  // A new assignment to inactive staff is refused before anything is audited.
  if (rows[0]?.assignee_ok === false) throw new Response(ASSIGNEE_INACTIVE, { status: 400 });
  const updatedIds = rows[0]?.ids ?? [];

  await writeAudit(actor.staffId, "lead.bulk_update", "lead", undefined, {
    requested: ids.length,
    updated: updatedIds.length,
    ...(setStage ? { stage: input.stage } : {}),
    ...(setAgent ? { assigned_agent_id: input.assigned_agent_id ?? null } : {}),
  });

  return { ok: true as const, updated: updatedIds.length, requested: ids.length };
}

/**
 * 「標為垃圾／測試」 (admin and manager; the server fn enforces the roles). `quality: null` is
 * 取消標記. Marking closes the lead so it leaves every open-lead count, and keeps the stage it had
 * so unmarking can put it back -- unless someone moved it off closed_lost while it was marked.
 * Versioned like updateAdminLead: a mark on a lead a colleague just saved is a 409, not a blind
 * overwrite. Switching spam <-> test keeps the original prior stage.
 */
export async function markAdminLeadQuality(
  input: { id: string; quality: LeadQuality | null; expected_version: string },
  actor: StaffAccess,
): Promise<{ ok: true; version: string; changed: boolean } | { ok: false; error: string }> {
  const { leadVersionSql, isLeadVersion, LEAD_CHANGED, LEAD_VERSION_REQUIRED } =
    await import("./lead-version");
  if (!isLeadVersion(input.expected_version)) {
    throw new Response(LEAD_VERSION_REQUIRED, { status: 400 });
  }
  if (input.quality !== null && !LEAD_QUALITIES.includes(input.quality)) {
    throw new Response("Invalid quality", { status: 400 });
  }
  const rows = await queryRows<{ current_version: string; new_version: string | null }>(
    `WITH old AS (
       SELECT l.*, ${leadVersionSql("l")} AS version FROM crm_leads l
       WHERE l.id = $1::uuid AND ${notPrivateVoidedSql("l")} FOR UPDATE
     ), upd AS (
       UPDATE crm_leads l SET
         quality = $2::text,
         quality_marked_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END,
         quality_marked_by = CASE WHEN $2::text IS NULL THEN NULL ELSE $4::uuid END,
         quality_prior_stage = CASE WHEN $2::text IS NULL THEN NULL
           ELSE COALESCE(o.quality_prior_stage, o.stage) END,
         stage = CASE WHEN $2::text IS NOT NULL THEN 'closed_lost'::crm_lead_stage
           WHEN o.stage = 'closed_lost' THEN COALESCE(o.quality_prior_stage, o.stage)
           ELSE o.stage END,
         closed_won_at = CASE WHEN $2::text IS NOT NULL THEN NULL ELSE o.closed_won_at END,
         updated_at = GREATEST(now(), o.updated_at + interval '1 microsecond')
       FROM old o
       WHERE l.id = o.id AND o.version = $3 AND o.quality IS DISTINCT FROM $2::text
       RETURNING l.*, ${leadVersionSql("l")} AS version
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $4::uuid, 'lead.quality', 'lead', u.id, jsonb_build_object(
         'before', jsonb_build_object('quality', o.quality, 'stage', o.stage),
         'after', jsonb_build_object('quality', u.quality, 'stage', u.stage),
         'expectedVersion', $3::text, 'version', u.version)
       FROM upd u, old o
       RETURNING id
     )
     SELECT o.version AS current_version, (SELECT version FROM upd) AS new_version
     FROM old o`,
    [input.id, input.quality, input.expected_version, actor.staffId],
  );
  const row = rows[0];
  if (!row) return { ok: false, error: "Not found" };
  if (row.current_version !== input.expected_version) {
    console.warn("LEAD_CHANGED", { leadId: input.id });
    throw new Response(LEAD_CHANGED, { status: 409 });
  }
  return {
    ok: true,
    version: row.new_version ?? row.current_version,
    changed: row.new_version !== null,
  };
}

export async function createAdminLeadActivity(input: AdminLeadActivityInput, actor: StaffAccess) {
  if (input.activity_type === "viewing")
    return { id: (await recordAdminLeadViewing({ lead_id: input.lead_id }, actor)).id };
  // Every sibling lead mutation scopes agents to their own rows; this one wrote
  // notes, calls and due-dated follow-ups against any lead_id the client sent.
  // The rows then surfaced in the real owner's timeline and in the Command
  // Center's overdue KPI.
  await assertLeadInScope(input.lead_id, actor);
  // The contact is the lead's own customer (FX-12, B-10), never the client's
  // contact_id, which goes stale when a phone correction relinks the lead. An
  // activity does not bump the lead version. The audit row is part of the same
  // statement (C-16): if it fails, the note is not saved, so a retry cannot
  // duplicate it.
  const rows = await queryRows(
    `WITH ins AS (
       INSERT INTO crm_activities (
         lead_id, contact_id, staff_user_id, activity_type, body, due_at, completed_at
       )
       SELECT l.id, l.contact_id, $2::uuid, $3, $4, $5, $6 FROM crm_leads l WHERE l.id = $1::uuid AND ${notPrivateVoidedSql("l")}
       RETURNING id, lead_id
     ),
     audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $2::uuid, 'lead.activity', 'lead', ins.lead_id,
         jsonb_build_object('activityId', ins.id::text, 'activity_type', $3::text)
       FROM ins
       RETURNING id
     )
     SELECT id FROM ins`,
    [
      input.lead_id,
      actor.staffId,
      input.activity_type,
      input.body,
      input.due_at,
      input.completed_at,
    ],
  );
  if (!rows[0]) throw new Response("Not found", { status: 404 });
  const id = stringOrEmpty(rows[0]?.id);
  return { id };
}

/**
 * Record the single 已約睇樓 fact for one lead. The row lock serializes two
 * quick clicks or two tabs, so the second call sees the first viewing and
 * returns it without writing another. It never changes lead fields or sends a
 * message. Only a scoped owner (or admin/manager) can write.
 */
export async function recordAdminLeadViewing(
  input: { lead_id: string },
  actor: StaffAccess,
): Promise<AdminLeadViewingResult> {
  if (
    !actor?.roles ||
    !actor.roles.some((role) => role === "admin" || role === "manager" || role === "agent")
  )
    throw new Response("Forbidden", { status: 403 });
  const scope = agentScope(actor);
  const results = await transactionRows([
    {
      statement: `SELECT l.id, l.assigned_agent_id
        FROM crm_leads l
        WHERE l.id = $1::uuid
        FOR UPDATE`,
      params: [input.lead_id],
    },
    {
      statement: `WITH target AS (
          SELECT l.id, l.contact_id
          FROM crm_leads l
          WHERE l.id = $1::uuid
            AND ($4::uuid IS NULL OR l.assigned_agent_id = $4::uuid)
            AND ${notPrivateVoidedSql("l")}
        ), existing AS (
          SELECT a.id
          FROM crm_activities a
          JOIN target t ON t.id = a.lead_id
          WHERE a.activity_type = 'viewing'
          ORDER BY a.created_at ASC, a.id ASC
          LIMIT 1
        ), ins AS (
          INSERT INTO crm_activities (
            lead_id, contact_id, staff_user_id, activity_type, body, due_at, completed_at
          )
          SELECT t.id, t.contact_id, $2::uuid, 'viewing', $3, NULL, NULL
          FROM target t
          WHERE NOT EXISTS (SELECT 1 FROM existing)
          RETURNING id, lead_id
        ), audit AS (
          INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
          SELECT $2::uuid, 'lead.viewing.record', 'lead', ins.lead_id,
            jsonb_build_object('activityId', ins.id::text, 'activity_type', 'viewing')
          FROM ins
          RETURNING id
        )
        SELECT id, false AS already_recorded FROM ins
        UNION ALL
        SELECT id, true AS already_recorded FROM existing
        LIMIT 1`,
      params: [input.lead_id, actor.staffId, "已約睇樓", scope],
    },
  ]);
  const locked = Array.isArray(results[0]) ? results[0][0] : undefined;
  if (!locked) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    throw new Response("Not found", { status: 404 });
  }
  if (scope !== null && stringOrNull(locked.assigned_agent_id) !== scope)
    throw new Response("Forbidden", { status: 403 });
  const recorded = Array.isArray(results[1]) ? results[1][0] : undefined;
  if (!recorded) throw new Response("Not found", { status: 404 });
  return {
    ok: true,
    id: stringOrEmpty(recorded.id),
    alreadyRecorded: recorded.already_recorded === true,
  };
}

export async function completeAdminLeadActivity(
  input: { activity_id: string; lead_id: string },
  actor: StaffAccess,
) {
  // The wrapper is admin/manager-only, so scope is null today; checking it here
  // too keeps an agent off another agent's follow-ups if the wrapper ever widens.
  await assertLeadInScope(input.lead_id, actor);
  // The audit row names the stored lead and is part of the same statement
  // (C-16): a failed audit insert leaves the follow-up open.
  const rows = await queryRows<{ id: string; lead_id: string }>(
    `WITH done AS (
       UPDATE crm_activities SET completed_at = now()
       WHERE id = $1::uuid AND lead_id = $2::uuid AND completed_at IS NULL
       RETURNING id, lead_id
     ),
     audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $3::uuid, 'lead.activity.complete', 'lead', done.lead_id,
         jsonb_build_object('activityId', $1::text)
       FROM done
       RETURNING id
     )
     SELECT id, lead_id FROM done`,
    [input.activity_id, input.lead_id, actor.staffId],
  );
  if (!rows[0]) return { ok: false as const, error: "Not found or already complete" };
  return { ok: true as const };
}

export async function listCommandCenter(actor: StaffAccess): Promise<CommandCenterData> {
  void actor; // admin/manager only; agentScope(actor) is null, so no row scoping needed
  const enabled = woztellEnabled();
  const rows = await queryRows(
    `
    SELECT
      l.id AS lead_id,
      l.stage,
      l.intent,
      l.budget_min,
      l.budget_max,
      l.preferred_estates,
      l.assigned_agent_id,
      l.created_at,
      l.updated_at,
      c.id AS contact_id,
      c.name,
      c.phone,
      c.email,
      c.opt_in_whatsapp,
      c.opted_out_whatsapp,
      ap.lead_score,
      ap.urgency,
      ap.timeline,
      ap.budget_band,
      ap.summary,
      ap.next_best_action,
      ap.last_analyzed_at,
      COALESCE(sa.name_zh, sa.name_en) AS assigned_agent_name,
      fa.next_followup_due_at,
      la.last_activity_at,
      las.session_status AS handoff_status,
      las.session_created_at AS handoff_at,
      wc.id AS conversation_id,
      wc.status AS conversation_status,
      wc.last_inbound_at,
      wc.woztell_member_id,
      wc.channel_id,
      wm.direction AS last_direction
    FROM crm_leads l
    LEFT JOIN crm_contacts c ON c.id = l.contact_id
    LEFT JOIN staff_users sa ON sa.id = l.assigned_agent_id
    LEFT JOIN LATERAL (
      SELECT lead_score, urgency, timeline, budget_band, summary, next_best_action, last_analyzed_at
      FROM crm_ai_profiles
      WHERE lead_id = l.id
      ORDER BY updated_at DESC
      LIMIT 1
    ) ap ON true
    LEFT JOIN LATERAL (
      SELECT min(due_at) AS next_followup_due_at
      FROM crm_activities
      WHERE lead_id = l.id AND completed_at IS NULL AND due_at < now()
    ) fa ON true
    LEFT JOIN LATERAL (
      SELECT max(created_at) AS last_activity_at
      FROM crm_activities
      WHERE lead_id = l.id
    ) la ON true
    LEFT JOIN LATERAL (
      SELECT status AS session_status, created_at AS session_created_at
      FROM live_agent_sessions
      WHERE lead_id = l.id
      ORDER BY created_at DESC
      LIMIT 1
    ) las ON true
    LEFT JOIN LATERAL (
      SELECT id, status, last_inbound_at, woztell_member_id, channel_id
      FROM whatsapp_conversations
      WHERE contact_id = c.id
      ORDER BY last_message_at DESC NULLS LAST
      LIMIT 1
    ) wc ON true
    LEFT JOIN LATERAL (
      SELECT direction
      FROM whatsapp_messages
      WHERE conversation_id = wc.id
      ORDER BY created_at DESC
      LIMIT 1
    ) wm ON true
    WHERE NOT ${staffPhoneSql("c.phone")} AND l.quality IS NULL
    ORDER BY l.updated_at DESC, l.created_at DESC
    LIMIT ${COMMAND_CENTER_ROW_LIMIT}
    `,
    [],
  );

  const now = new Date();
  const handoffWindowMs = HANDOFF_RECENT_HOURS * 60 * 60 * 1000;
  const whatsappWindowMs = WHATSAPP_ACTIVE_HOURS * 60 * 60 * 1000;

  const mapped = rows.map((row) => {
    const analyzed = row.last_analyzed_at != null;
    const leadScore = analyzed ? numberOrNull(row.lead_score) : null;
    const overdueDue = dateOrNull(row.next_followup_due_at);
    const lastActivity = dateOrNull(row.last_activity_at);
    const handoffAt = dateOrNull(row.handoff_at);
    const lastInbound = dateOrNull(row.last_inbound_at);

    const recentHandoff =
      (row.handoff_status === "handoff_requested" || row.handoff_status === "handoff_completed") &&
      handoffAt != null &&
      now.getTime() - new Date(handoffAt).getTime() <= handoffWindowMs;

    const activeWhatsapp =
      row.conversation_id != null &&
      lastInbound != null &&
      now.getTime() - new Date(lastInbound).getTime() <= whatsappWindowMs;

    const whatsapp = resolveWhatsappStatus({
      conversation: row.conversation_id
        ? {
            id: stringOrEmpty(row.conversation_id),
            status: stringOrEmpty(row.conversation_status),
            lastInboundAt: lastInbound,
            lastDirection:
              row.last_direction === "inbound" || row.last_direction === "outbound"
                ? row.last_direction
                : null,
            woztellMemberId: stringOrNull(row.woztell_member_id),
            channelId: stringOrNull(row.channel_id),
          }
        : null,
      phone: stringOrNull(row.phone),
      optInWhatsapp: row.opt_in_whatsapp === true,
      optedOutWhatsapp: row.opted_out_whatsapp === true,
      woztellEnabled: enabled,
      now,
    });

    const priority = computeLeadPriority({
      leadScore,
      analyzed,
      hasOverdueFollowup: overdueDue != null,
      recentHandoff,
      isUnassigned: row.assigned_agent_id == null,
      activeWhatsapp,
    });

    const mappedRow: CommandCenterRow = {
      lead_id: stringOrEmpty(row.lead_id),
      contact_id: stringOrNull(row.contact_id),
      name: stringOrNull(row.name),
      phone: stringOrNull(row.phone),
      email: stringOrNull(row.email),
      stage: stringOrEmpty(row.stage),
      intent: stringOrNull(row.intent),
      budget_min: numberOrNull(row.budget_min),
      budget_max: numberOrNull(row.budget_max),
      preferred_estates: Array.isArray(row.preferred_estates)
        ? row.preferred_estates.map(String)
        : [],
      assigned_agent_id: stringOrNull(row.assigned_agent_id),
      assigned_agent_name: stringOrNull(row.assigned_agent_name),
      lead_score: leadScore,
      urgency: stringOrNull(row.urgency),
      timeline: stringOrNull(row.timeline),
      budget_band: stringOrNull(row.budget_band),
      summary: stringOrNull(row.summary),
      next_best_action: stringOrNull(row.next_best_action),
      last_analyzed_at: dateOrNull(row.last_analyzed_at),
      has_overdue_followup: overdueDue != null,
      next_followup_due_at: overdueDue,
      last_activity_at: lastActivity,
      handoff_status: stringOrNull(row.handoff_status),
      handoff_at: handoffAt,
      whatsapp,
      priority,
    };

    const sortKey = {
      id: mappedRow.lead_id,
      bucket: priority.bucket,
      leadScore,
      overdueMs: overdueDue ? now.getTime() - new Date(overdueDue).getTime() : 0,
      lastActivityMs: lastActivity ? new Date(lastActivity).getTime() : 0,
    };

    return { row: mappedRow, sortKey, recentHandoff };
  });

  mapped.sort((a, b) => compareCommandCenterRows(a.sortKey, b.sortKey));

  const kpis: CommandCenterKpis = commandCenterKpis(mapped.map((m) => m.row));

  return {
    rows: mapped.map((m) => m.row),
    kpis,
    generated_at: now.toISOString(),
    woztell_enabled: enabled,
  };
}

export async function listAdminConversations(actor?: StaffAccess): Promise<AdminConversationRow[]> {
  if (!actor) throw new Response("Forbidden", { status: 403 });
  const params: unknown[] = [actor.staffId];
  const where = "WHERE wa_can_read_conversation($1::uuid,wc.id)";
  const rows = await queryRows<AdminConversationRow>(
    `
    SELECT
      wc.id,
      wc.status,
      wc.last_message_at,
      wc.last_inbound_at,
      c.name,
      c.phone,
      c.opted_out_whatsapp,
      m.text AS last_text,
      m.direction AS last_direction
    FROM whatsapp_conversations wc
    LEFT JOIN crm_contacts c ON c.id = wc.contact_id
    LEFT JOIN LATERAL (
      SELECT text, direction
      FROM whatsapp_messages
      WHERE conversation_id = wc.id
      ORDER BY created_at DESC
      LIMIT 1
    ) m ON true
    ${where}
    ORDER BY wc.last_message_at DESC NULLS LAST, wc.updated_at DESC
    LIMIT 50
    `,
    params,
  );
  return rows;
}

export async function fetchAdminConversation(
  id: string,
  actor?: StaffAccess,
  includeMessages = true,
) {
  if (!actor) throw new Response("Forbidden", { status: 403 });
  const params: unknown[] = [
    id,
    actor.staffId,
    UNKNOWN_RESOLUTION_MIN_AGE_MINUTES,
    actor.roles.includes("admin") || actor.roles.includes("manager"),
  ];
  const scopeClause = " AND wa_can_read_conversation($2::uuid,wc.id)";
  const rows = await queryRows(
    `
    SELECT
      wc.id,
      wc.contact_id,
      wc.woztell_member_id,
      wc.status,
      wc.last_message_at,
      wc.last_inbound_at,
      wc.assigned_agent_id,
      c.name,
      c.phone,
      c.opted_out_whatsapp,
      c.opted_out_at,
      ${optOutVersionSql("c")} AS opted_out_version,
      c.opted_out_text,
      c.opted_out_source,
      c.opted_out_cleared_at,
      m.text AS last_text,
      m.direction AS last_direction,
      u.id AS unknown_id,
      u.kind AS unknown_kind,
      u.actor_type AS unknown_actor_type,
      u.dispatch_started_at AS unknown_dispatch_started_at,
      u.error AS unknown_error,
      u.resolvable AS unknown_resolvable,
      -- FX-12: the open 「身分待核對」 review on this conversation, for every reader of it.
      (SELECT idr.id FROM crm_contact_identity_reviews idr WHERE idr.conversation_id = wc.id
        AND idr.reason = 'whatsapp_identity_conflict' AND idr.status = 'open' LIMIT 1) AS identity_review_id
    FROM whatsapp_conversations wc
    LEFT JOIN crm_contacts c ON c.id = wc.contact_id
    LEFT JOIN LATERAL (
      SELECT text, direction
      FROM whatsapp_messages
      WHERE conversation_id = wc.id
      ORDER BY created_at DESC
      LIMIT 1
    ) m ON true
    -- FX-08: the oldest unconfirmed send, for managers only (agents never see or get a null).
    LEFT JOIN LATERAL (
      SELECT i.id, i.kind, i.actor_type, i.dispatch_started_at, i.error,
        (COALESCE(i.dispatch_started_at, i.updated_at)
          <= now() - make_interval(mins => $3::int)) AS resolvable
      FROM whatsapp_outbound_intents i
      WHERE i.conversation_id = wc.id AND i.state = 'unknown' AND $4::boolean
      ORDER BY i.dispatch_started_at ASC NULLS FIRST, i.id
      LIMIT 1
    ) u ON true
    WHERE wc.id = $1${scopeClause}
    LIMIT 1
    `,
    params,
  );
  const conversation = rows[0];
  if (!conversation) return null;
  // Same role rule as the requireStaff(["admin","manager"]) gates on the clear, the near-miss
  // dismissal and the unknown-send resolution; those server fns enforce it again.
  const isManager = actor.roles.includes("admin") || actor.roles.includes("manager");
  // The near-miss is only derived behind the conversation read above (wa_can_read_conversation).
  const contactId = stringOrNull(conversation.contact_id);
  const optOutNearMiss =
    contactId && conversation.opted_out_whatsapp !== true
      ? await readOptOutNearMiss({ conversationId: id, contactId })
      : null;

  const messages = includeMessages
    ? await queryRows(
        `
    SELECT id, direction, message_type, text, status, error, created_at
    FROM (
      SELECT id, direction, message_type, text, status, error, created_at
      FROM whatsapp_messages
      WHERE conversation_id = $1 AND wa_can_read_conversation($2::uuid,$1::uuid)
      ORDER BY created_at DESC, id DESC
      LIMIT 50
    ) latest
    ORDER BY created_at ASC, id ASC
    `,
        [id, actor.staffId],
      )
    : [];

  return {
    id: stringOrEmpty(conversation.id),
    status: stringOrEmpty(conversation.status),
    last_message_at: dateOrNull(conversation.last_message_at),
    last_inbound_at: dateOrNull(conversation.last_inbound_at),
    name: stringOrNull(conversation.name),
    phone: stringOrNull(conversation.phone),
    opted_out_whatsapp: conversation.opted_out_whatsapp === true,
    opted_out_at: dateOrNull(conversation.opted_out_at),
    opted_out_version: stringOrNull(conversation.opted_out_version),
    opted_out_text: stringOrNull(conversation.opted_out_text)?.slice(0, 200) ?? null,
    opted_out_source: stringOrNull(conversation.opted_out_source) as
      | "customer_message"
      | "staff_recorded"
      | "legacy"
      | null,
    opt_out_near_miss: optOutNearMiss,
    last_text: stringOrNull(conversation.last_text),
    last_direction: stringOrNull(conversation.last_direction),
    contact_id: stringOrNull(conversation.contact_id),
    assigned_agent_id: stringOrNull(conversation.assigned_agent_id),
    woztell_member_id: stringOrNull(conversation.woztell_member_id),
    // Mirrors the requireStaff(["admin","manager"]) gate on
    // setWhatsappMarketingConsent -- this only decides whether the control is
    // rendered; the server fn enforces it for real. No actor means an internal
    // unscoped call with no UI behind it, so deny rather than assume.
    can_clear_opt_out: isManager,
    can_resolve_unknown_outbound: isManager,
    identity_review_id: stringOrNull(conversation.identity_review_id),
    // Only managers and admins resolve; the assigned agent sees the badge and alert only.
    can_resolve_identity_review: isManager,
    unknown_outbound:
      isManager && conversation.unknown_id
        ? {
            id: stringOrEmpty(conversation.unknown_id),
            kind: (conversation.unknown_kind === "template" ? "template" : "text") as
              | "text"
              | "template",
            actor_type: (conversation.unknown_actor_type === "service" ? "service" : "staff") as
              | "staff"
              | "service",
            dispatch_started_at: dateOrNull(conversation.unknown_dispatch_started_at),
            error: stringOrNull(conversation.unknown_error),
            resolvable: conversation.unknown_resolvable === true,
          }
        : null,
    messages: messages.map((message) => ({
      id: stringOrEmpty(message.id),
      direction: stringOrEmpty(message.direction) as "inbound" | "outbound",
      message_type: stringOrEmpty(message.message_type),
      text: stringOrNull(message.text),
      status: stringOrEmpty(message.status),
      error: stringOrNull(message.error),
      created_at: rowDate(message.created_at),
    })),
  };
}

export async function fetchAdminConversationAiAssist(
  input: { conversationId: string },
  actor: StaffAccess,
): Promise<AdminConversationAiAssist> {
  const params: unknown[] = [input.conversationId, actor.staffId];
  const scopeClause = " AND wa_can_read_conversation($2::uuid,wc.id)";
  const rows = await queryRows<{
    id: unknown;
    name: unknown;
    opted_out_whatsapp: unknown;
    messages: unknown;
  }>(
    `SELECT
       wc.id,
       c.name,
       c.opted_out_whatsapp,
       COALESCE(
         json_agg(
           json_build_object(
             'direction', m.direction,
             'text', m.text,
             'created_at', m.created_at
           )
           ORDER BY m.created_at DESC, m.id DESC
         ) FILTER (WHERE m.id IS NOT NULL),
         '[]'::json
       ) AS messages
     FROM whatsapp_conversations wc
     LEFT JOIN crm_contacts c ON c.id = wc.contact_id
     LEFT JOIN LATERAL (
       SELECT id,direction,text,created_at FROM whatsapp_messages
       WHERE conversation_id=wc.id
       ORDER BY created_at DESC,id DESC
       LIMIT 10
     ) m ON true
     WHERE wc.id = $1${scopeClause}
     GROUP BY wc.id, c.name, c.opted_out_whatsapp
     LIMIT 1`,
    params,
  );
  const row = rows[0];
  if (!row) throw new Error("Conversation not found");

  const messages = parseConversationAiMessages(row.messages);
  const latestInbound = messages.find((message) => message.direction === "inbound");
  const latestInboundText = latestInbound?.text ?? "";
  // Values are picked to match AI_INTENT_LABELS/AI_URGENCY_LABELS in
  // admin.whatsapp.tsx exactly -- "renter"/"active" used to be sent here and
  // silently fell through both maps, showing raw English to a Cantonese-only
  // agent on every rental inquiry and every conversation with 3+ messages.
  const detectedIntent = /租|rent/i.test(latestInboundText)
    ? "tenant"
    : /估價|放盤|sell|valuation/i.test(latestInboundText)
      ? "seller"
      : /買樓|買盤|睇樓|buy|purchase/i.test(latestInboundText)
        ? "buyer"
        : null;
  const optedOut = row.opted_out_whatsapp === true;
  const urgencyEvidence = conversationDeadline(latestInboundText);

  return {
    method: "deterministic_rules",
    checkedAt: new Date().toISOString(),
    urgencyEvidence,
    summary: messages.length
      ? `最近 ${messages.length} 則 WhatsApp 訊息，客戶需要跟進。`
      : "未有足夠訊息。",
    detectedIntent,
    urgency: urgencyEvidence ? "high" : "normal",
    suggestedReply: optedOut ? null : "你好，多謝查詢。請問你想了解買樓、租樓，還是放盤估價？",
    handoffNote: stringOrNull(row.name)
      ? `${stringOrNull(row.name)} 由 WhatsApp 查詢，請查看最近訊息。`
      : "WhatsApp 查詢，請查看最近訊息。",
  };
}

export async function updateAdminConversation(
  input: AdminConversationUpdateInput,
  actor: StaffAccess,
) {
  const scope = agentScope(actor);
  const [access] = await queryRows(
    "SELECT wa_can_read_conversation($1::uuid,$2::uuid) AS allowed",
    [actor.staffId, input.id],
  );
  if (access?.allowed !== true) throw new Response("Forbidden", { status: 403 });
  const assignments = await import("../whatsapp-enquiries/assignment.server");
  if (await assignments.assignmentSchemaAvailable()) {
    const [current] = await queryRows(
      `SELECT assigned_agent_id FROM whatsapp_conversations WHERE id=$1::uuid AND wa_can_read_conversation($2::uuid,id)`,
      [input.id, actor.staffId],
    );
    if (!current) throw new Response("Forbidden", { status: 403 });
    if ((current.assigned_agent_id ?? null) !== input.assigned_agent_id) {
      await assignments.requestConversationAssignment(
        { conversationId: input.id, staffId: input.assigned_agent_id, reason: "manual" },
        actor,
      );
    }
    await queryRows(
      `UPDATE whatsapp_conversations SET status=$2,updated_at=now() WHERE id=$1::uuid AND wa_can_read_conversation($3::uuid,id)`,
      [input.id, input.status, actor.staffId],
    );
    return { ok: true };
  }
  const rows = await queryRows(
    `UPDATE whatsapp_conversations SET status = $1, assigned_agent_id = $2, updated_at = now() WHERE id = $3 AND wa_can_read_conversation($4::uuid,id) RETURNING id`,
    [input.status, input.assigned_agent_id, input.id, actor.staffId],
  );
  if (!rows[0]) {
    if (scope !== null) throw new Response("Forbidden", { status: 403 });
    return { ok: false, error: "Not found" };
  }
  await writeAudit(actor.staffId, "conversation.update", "conversation", input.id, {
    status: input.status,
    assigned_agent_id: input.assigned_agent_id,
  });
  return { ok: true };
}

/** Legacy clients must use the evidence workflow; never reset retained marketing flags here. */
export async function clearContactWhatsappOptOut(
  _input: { contactId: string; reason: string },
  actor: StaffAccess,
) {
  const { rejectLegacyWhatsappOptOutReset } = await import("./whatsapp-consent.server");
  return rejectLegacyWhatsappOptOutReset(actor);
}

function parseConversationAiMessages(value: unknown) {
  const parsed =
    typeof value === "string"
      ? (() => {
          try {
            return JSON.parse(value) as unknown;
          } catch {
            return [];
          }
        })()
      : value;

  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    return [
      {
        direction: stringOrEmpty(row.direction),
        text: stringOrNull(row.text),
        created_at: dateOrNull(row.created_at),
      },
    ];
  });
}

export async function listAdminCampaigns(): Promise<AdminCampaignRow[]> {
  const rows = await queryRows<AdminCampaignRow>(
    `
    SELECT
      c.id,
      c.name,
      c.status,
      c.scheduled_at,
      c.created_at,
      c.template_id,
      c.audience_id,
      t.element_name,
      t.language_code,
      t.status AS template_status,
      a.name AS audience_name,
      count(r.id)::int AS recipients,
      count(r.id) FILTER (WHERE r.status = 'sent')::int AS sent,
      count(r.id) FILTER (WHERE r.status = 'failed' AND r.error IS DISTINCT FROM 'WOZTELL_DELIVERY_UNKNOWN')::int AS failed,
      count(r.id) FILTER (WHERE r.error = 'WOZTELL_DELIVERY_UNKNOWN')::int AS unknown,
      count(r.id) FILTER (WHERE r.status = 'cancelled')::int AS cancelled,
      count(r.id) FILTER (WHERE r.status = 'sending' AND r.dispatch_started_at IS NOT NULL)::int AS dispatching,
      count(r.id) FILTER (WHERE r.status = 'blocked')::int AS blocked,
      count(r.id) FILTER (WHERE r.status IN ('queued', 'sending') AND r.dispatch_started_at IS NULL)::int AS pending,
      -- Exactly the preview's retryable (FX-10b Task 4 fix round 1, I3): the
      -- same eligibility, status and busy gates, so the row's （N） is the number
      -- the re-queue would move now.
      CASE WHEN ${campaignRetryStatusSql("c")} AND NOT ${campaignRetryBusySql("c.id")}
        THEN count(r.id) FILTER (WHERE ${campaignRetryEligibleSql("r", "rc")})
        ELSE 0 END::int AS retryable_failed,
      count(r.id) FILTER (WHERE r.status = 'queued' AND r.error = 'WOZTELL_CAMPAIGN_PAUSED')::int AS paused,
      ${campaignHasDeliveryHistorySql("c")} AS delivery_started,
      -- FX-10b I2: nothing 「發送…」 could send, counted without the audience
      -- (so never true while the finish action would refuse).
      (c.status = 'review' AND ${campaignHasDeliveryHistorySql("c")}
        AND NOT ${campaignRetryBusySql("c.id")}
        AND (t.id IS NULL OR t.status NOT LIKE 'active%' OR a.id IS NULL
          OR count(r.id) FILTER (WHERE ${campaignDispatchableQueuedSql("r", "rc")}) = 0)
      ) AS finishable
    FROM whatsapp_campaigns c
    LEFT JOIN whatsapp_templates t ON t.id = c.template_id
    LEFT JOIN whatsapp_audiences a ON a.id = c.audience_id
    LEFT JOIN whatsapp_campaign_recipients r ON r.campaign_id = c.id
    LEFT JOIN crm_contacts rc ON rc.id = r.contact_id
    GROUP BY c.id, t.id, t.element_name, t.language_code, t.status, a.id, a.name
    ORDER BY c.updated_at DESC, c.created_at DESC
    LIMIT 100
    `,
  );
  return rows;
}

export async function fetchAdminBlastOptions() {
  const [templates, audiences, estates, districts, agents] = await Promise.all([
    queryRows(
      // category/description/components are selected so the send confirmation can
      // show staff everything this system knows about the template. The approved
      // body text is held by Woztell and is deliberately not mirrored here.
      "SELECT id, element_name, language_code, status, category, description, components FROM whatsapp_templates ORDER BY element_name ASC",
    ),
    queryRows(
      "SELECT id, name, description, filters, updated_at FROM whatsapp_audiences ORDER BY name ASC, created_at DESC",
    ),
    queryRows("SELECT slug, name_zh, district_slug FROM estates ORDER BY name_zh ASC"),
    queryRows("SELECT slug, name_zh FROM districts ORDER BY name_zh ASC"),
    queryRows(
      "SELECT id, COALESCE(name_zh, name_en, email) AS name, branch FROM staff_users WHERE active=true ORDER BY name ASC",
    ),
  ]);
  return {
    templates: templates.map((row) => ({
      id: stringOrEmpty(row.id),
      element_name: stringOrEmpty(row.element_name),
      language_code: stringOrEmpty(row.language_code),
      status: stringOrEmpty(row.status),
      category: stringOrEmpty(row.category),
      description: stringOrNull(row.description),
      components: Array.isArray(row.components) ? row.components : [],
    })),
    audiences: audiences.map((row) => ({
      id: stringOrEmpty(row.id),
      name: stringOrEmpty(row.name),
      description: stringOrNull(row.description),
      updated_at: dateOrNull(row.updated_at),
      // Needed to reopen an audience in the editor; without it "edit" could only
      // ever rename, silently blanking the filters on save.
      filters: normalizeAudienceFilters(parseAudienceFilters(row.filters)),
    })),
    estates: estates.map((row) => ({
      slug: stringOrEmpty(row.slug),
      name: stringOrEmpty(row.name_zh),
      district_slug: stringOrEmpty(row.district_slug),
    })),
    districts: districts.map((row) => ({
      slug: stringOrEmpty(row.slug),
      name: stringOrEmpty(row.name_zh),
    })),
    agents: agents.map((row) => ({
      id: stringOrEmpty(row.id),
      name: stringOrEmpty(row.name),
      branch: stringOrNull(row.branch),
    })),
  };
}

/**
 * Active, approved templates an agent can send from the WhatsApp inbox once
 * the 24-hour reply window has closed. Unlike fetchAdminBlastOptions this is
 * available to the "agent" role too -- the inbox itself is agent-usable, and
 * gating template listing to admin/manager would leave every agent stuck at
 * the same dead end the raw window-closed message used to be.
 */
export async function fetchAdminWhatsappTemplates() {
  const templates = await queryRows(
    `SELECT id, element_name, language_code, category, description, components
     FROM whatsapp_templates
     WHERE status LIKE 'active%'
     ORDER BY element_name ASC`,
  );
  return templates.map((row) => ({
    id: stringOrEmpty(row.id),
    element_name: stringOrEmpty(row.element_name),
    language_code: stringOrEmpty(row.language_code),
    category: stringOrEmpty(row.category),
    description: stringOrNull(row.description),
    components: Array.isArray(row.components) ? row.components : [],
  }));
}

export async function saveAdminAudience(input: AdminAudienceInput, actor: StaffAccess) {
  requireNonEmpty(input.name, "name");
  const filters = normalizeAudienceFilters(input.filters);
  await assertAudienceFilterChoices(filters);
  const params = [input.name, input.description, JSON.stringify(filters)];

  const rows = input.id
    ? await queryRows(
        `UPDATE whatsapp_audiences SET name=$1, description=$2, filters=$3::jsonb, updated_at=now()
         WHERE id=$4 RETURNING id`,
        [...params, input.id],
      )
    : await queryRows(
        `INSERT INTO whatsapp_audiences (name, description, filters, created_by)
         VALUES ($1,$2,$3::jsonb,$4)
         RETURNING id`,
        [...params, actor.staffId],
      );

  if (input.id && !rows[0]) return { id: "", error: "Not found" };
  const id = stringOrEmpty(rows[0]?.id);
  await writeAudit(actor.staffId, input.id ? "audience.update" : "audience.create", "audience", id);
  return { id };
}

/** Deletes an audience, refusing while a live campaign still points at it.
 *
 * whatsapp_campaigns.audience_id is ON DELETE SET NULL, so an unguarded delete
 * would silently strip the audience off a draft/review/scheduled campaign and
 * leave it looking configured while having nobody to send to. Historical
 * campaigns (completed/cancelled/failed) are allowed to lose the reference, but
 * the count is returned so the caller can say so rather than deleting quietly.
 */
export async function deleteAdminAudience(id: string, actor: StaffAccess) {
  const blocking = await queryRows<{ count: number; names: string[] }>(
    `SELECT count(*)::int AS count, array_agg(name ORDER BY name) AS names
     FROM whatsapp_campaigns
     WHERE audience_id = $1::uuid
       AND status IN ('draft', 'review', 'scheduled', 'queued', 'sending')`,
    [id],
  );
  const blockingCount = blocking[0]?.count ?? 0;
  if (blockingCount > 0) {
    return {
      ok: false as const,
      error: "AUDIENCE_IN_USE",
      campaigns: (blocking[0]?.names ?? []).filter(Boolean).slice(0, 10),
    };
  }

  const historical = await queryRows<{ count: number }>(
    `SELECT count(*)::int AS count FROM whatsapp_campaigns WHERE audience_id = $1::uuid`,
    [id],
  );

  const rows = await queryRows("DELETE FROM whatsapp_audiences WHERE id = $1 RETURNING id", [id]);
  if (!rows[0]) return { ok: false as const, error: "NOT_FOUND" };

  await writeAudit(actor.staffId, "audience.delete", "audience", id, {
    detachedCampaigns: historical[0]?.count ?? 0,
  });
  return { ok: true as const, detachedCampaigns: historical[0]?.count ?? 0 };
}

export async function previewAdminAudience(input: {
  audience_id?: string;
  filters?: AudienceFilters;
}): Promise<AdminAudiencePreview> {
  const filters = await resolveAudienceFilters(input);
  await assertAudienceFilterChoices(filters);
  const rows = await fetchAudienceRecipientRows(filters);
  return summarizeAudienceRows(rows);
}

export async function saveAdminCampaign(input: AdminCampaignInput, actor: StaffAccess) {
  if (!input || !["draft", "review", "scheduled"].includes(input.status)) {
    return { id: "", error: "INVALID_CAMPAIGN_STATUS" };
  }

  // FX-17a D-13: 已排期 is never chosen. A new campaign cannot start in it and
  // an existing one can keep it but not move into it (mirrors the form).
  if (!input.id && input.status === "scheduled") {
    return { id: "", error: "INVALID_CAMPAIGN_STATUS" };
  }

  requireNonEmpty(input.name, "name");
  // There is no schedule field: a save that omits scheduled_at (or sends "")
  // keeps the stored value instead of clearing it.
  const scheduledAt =
    typeof input.scheduled_at === "string" && input.scheduled_at.trim() ? input.scheduled_at : null;
  const params = [input.name, input.template_id, input.audience_id, input.status, scheduledAt];

  // Once any recipient may have reached WhatsApp, the template and audience
  // are frozen (FX-10b): a paused or retried campaign must resume as the same
  // message to the same people. Renames and status moves stay allowed.
  const rows = input.id
    ? await queryRows(
        `UPDATE whatsapp_campaigns SET name=$1, template_id=$2, audience_id=$3,
          status=$4::whatsapp_campaign_status,
          scheduled_at=COALESCE($5::timestamptz, whatsapp_campaigns.scheduled_at), updated_at=now()
         WHERE id=$6 AND status IN ('draft', 'review', 'scheduled')
           AND ($4::whatsapp_campaign_status <> 'scheduled' OR status = 'scheduled')
           AND (NOT ${campaignHasDeliveryHistorySql("whatsapp_campaigns")}
             OR (template_id IS NOT DISTINCT FROM $2 AND audience_id IS NOT DISTINCT FROM $3))
         RETURNING id`,
        [...params, input.id],
      )
    : await queryRows(
        `INSERT INTO whatsapp_campaigns (name, template_id, audience_id, status, scheduled_at, created_by)
         VALUES ($1,$2,$3,$4::whatsapp_campaign_status,$5,$6)
         RETURNING id`,
        [...params, actor.staffId],
      );

  if (input.id && !rows[0]) {
    const editable = await queryRows(
      `SELECT c.status, ${campaignHasDeliveryHistorySql("c")} AS has_history
       FROM whatsapp_campaigns c
       WHERE c.id=$1 AND c.status IN ('draft', 'review', 'scheduled')`,
      [input.id],
    );
    if (input.status === "scheduled" && editable[0] && editable[0].status !== "scheduled") {
      return { id: "", error: "INVALID_CAMPAIGN_STATUS" };
    }
    if (editable[0]?.has_history === true) {
      return { id: "", error: "CAMPAIGN_HAS_DELIVERY_HISTORY" };
    }
    return { id: "", error: "Not found" };
  }
  const id = stringOrEmpty(rows[0]?.id);
  await writeAudit(actor.staffId, input.id ? "campaign.update" : "campaign.create", "campaign", id);
  return { id };
}

export async function materializeCampaignRecipients(campaignId: string, actor: StaffAccess) {
  const validation = await validateAdminCampaignQueueability(campaignId);
  if (!validation.ok) return validation;

  const campaigns = await queryRows(
    `
    SELECT c.id, a.id AS resolved_audience_id, a.filters,
      ${campaignHasDeliveryHistorySql("c")} AS has_history
    FROM whatsapp_campaigns c
    LEFT JOIN whatsapp_audiences a ON a.id = c.audience_id
    WHERE c.id = $1
    LIMIT 1
    `,
    [campaignId],
  );
  const campaign = campaigns[0];
  if (!campaign) return { ok: false as const, error: "Campaign not found" };
  if (!campaign.resolved_audience_id) return { ok: false as const, error: "AUDIENCE_NOT_FOUND" };

  const { rows, contactIds: uniqueEligibleContactIds } = await campaignAudienceEligibleContactIds(
    campaign.filters,
  );
  // A campaign that may already have reached anyone (FX-10b) is frozen to the
  // rows it already has: nothing is inserted and no row is revived. Only rows
  // that are already queued (requeued refusals, paused rows) go forward, so a
  // re-send can never reach more people than the retry preview showed.
  const hasHistory = campaign.has_history === true;

  if (hasHistory) {
    if (uniqueEligibleContactIds.length > 0) {
      // Clear a stale pause or interruption marker on rows that still qualify.
      await queryRows(
        `
        UPDATE whatsapp_campaign_recipients r
        SET error = NULL
        WHERE r.campaign_id = $1::uuid
          AND r.status = 'queued'
          AND r.dispatch_started_at IS NULL
          AND r.error IS NOT NULL
          AND r.contact_id = ANY($2::uuid[])
        `,
        [campaignId, uniqueEligibleContactIds],
      );
    }
  } else if (uniqueEligibleContactIds.length > 0) {
    await queryRows(
      `
      INSERT INTO whatsapp_campaign_recipients (campaign_id, contact_id, status)
      SELECT $1::uuid, contact_id, 'queued'
      FROM unnest($2::uuid[]) AS contact_ids(contact_id)
      -- Re-checked in this statement's own snapshot: if the first send started
      -- after has_history was read, nothing is added.
      WHERE NOT EXISTS (
        SELECT 1 FROM whatsapp_campaigns hc
        WHERE hc.id = $1::uuid AND ${campaignHasDeliveryHistorySql("hc")}
      )
      -- 'sent'/'sending' are obviously not re-queueable, nor is any row whose
      -- dispatch was reserved. 'failed' is kept too: a retry-safe refusal goes
      -- back to the queue only through requeueFailedCampaignRecipients, which
      -- re-checks consent and is audited. WOZTELL_DELIVERY_UNKNOWN is the
      -- subtle one: it means the provider took the message but never
      -- confirmed the outcome (a 5xx/timeout, or a 'sending' row reconciled
      -- after 15 minutes -- see campaign-delivery.server.ts). The customer may
      -- well have received it, so re-queueing that recipient risks a second,
      -- billable WhatsApp message to a real person. Treat it as terminal.
      ON CONFLICT (campaign_id, contact_id) DO UPDATE SET
        status = CASE
          WHEN whatsapp_campaign_recipients.status IN ('sent', 'sending', 'failed')
            OR whatsapp_campaign_recipients.dispatch_started_at IS NOT NULL
            OR whatsapp_campaign_recipients.error = 'WOZTELL_DELIVERY_UNKNOWN'
            THEN whatsapp_campaign_recipients.status
          ELSE EXCLUDED.status
        END,
        error = CASE
          WHEN whatsapp_campaign_recipients.status IN ('sent', 'sending', 'failed')
            OR whatsapp_campaign_recipients.dispatch_started_at IS NOT NULL
            OR whatsapp_campaign_recipients.error = 'WOZTELL_DELIVERY_UNKNOWN'
            THEN whatsapp_campaign_recipients.error
          ELSE NULL
        END
      `,
      [campaignId, uniqueEligibleContactIds],
    );
  }
  await queryRows(
    `
    UPDATE whatsapp_campaign_recipients r
    SET status = 'blocked', error = 'No longer eligible for audience'
    WHERE r.campaign_id = $1
      AND r.status = 'queued'
      AND r.dispatch_started_at IS NULL
      AND r.contact_id <> ALL($2::uuid[])
    `,
    [campaignId, uniqueEligibleContactIds],
  );

  const summary = summarizeAudienceRows(rows);
  await writeAudit(actor.staffId, "campaign.recipients", "campaign", campaignId, summary);
  return { ok: true as const, ...summary };
}

/** The audience's eligible contact ids, exactly as materialise computes them. */
async function campaignAudienceEligibleContactIds(filtersValue: unknown) {
  const rows = await fetchAudienceRecipientRows(parseAudienceFilters(filtersValue));
  const contactIds = Array.from(
    new Set(
      uniqueEligibleAudienceRows(rows)
        .map((row) => stringOrEmpty(row.id))
        .filter(Boolean),
    ),
  );
  return { rows, contactIds };
}

export async function validateAdminCampaignQueueability(id: string) {
  const rows = await queryRows(
    `
    SELECT
      c.id,
      c.status,
      t.status AS template_status
    FROM whatsapp_campaigns c
    LEFT JOIN whatsapp_templates t ON t.id = c.template_id
    WHERE c.id = $1
    LIMIT 1
    `,
    [id],
  );
  const row = rows[0];
  if (!row) return { ok: false as const, error: "Campaign not found" };

  const check = canPrepareAdminCampaignQueue({
    campaignStatus: stringOrEmpty(row.status),
    templateStatus: stringOrNull(row.template_status),
  });
  if (!check.ok) return { ok: false as const, error: check.reason };
  return { ok: true as const };
}

/**
 * 「發送…」: materialise, then queue. `expectedCount` is the number the
 * confirmation showed (the send preview's `sendable`). For a campaign with
 * delivery history the server's own count after materialise is authoritative:
 * if it differs, nothing is queued and the result is SEND_COUNT_CHANGED with
 * the current number (FX-10b final fix wave), as RETRY_COUNT_CHANGED does.
 */
export async function sendAdminCampaignQueue(
  id: string,
  actor: StaffAccess,
  options: { expectedCount?: number | null } = {},
) {
  const validation = await validateAdminCampaignQueueability(id);
  if (!validation.ok) return validation;

  const materialization = await materializeCampaignRecipients(id, actor);
  if (!materialization.ok)
    return { ok: false as const, error: materialization.error, materialization };

  const result = await queueAdminCampaign(id, actor, options);
  return { ...result, materialization };
}

/** A non-negative safe integer, or null (missing or malformed never matches). */
function expectedSendCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Module-private (FX-19a-2): the only way to queue a campaign is
// sendAdminCampaignQueue, which validates and re-materialises recipients first.
async function queueAdminCampaign(
  id: string,
  actor: StaffAccess,
  options: { expectedCount?: number | null } = {},
) {
  const rows = await queryRows(
    `
    SELECT
      c.id,
      c.status,
      t.status AS template_status,
      ${campaignHasDeliveryHistorySql("c")} AS has_history,
      count(r.id) FILTER (
        WHERE ${campaignDispatchableQueuedSql("r", "contact")}
      )::int AS eligible_recipients
    FROM whatsapp_campaigns c
    LEFT JOIN whatsapp_templates t ON t.id = c.template_id
    LEFT JOIN whatsapp_campaign_recipients r ON r.campaign_id = c.id AND r.status = 'queued'
    LEFT JOIN crm_contacts contact ON contact.id = r.contact_id
    WHERE c.id = $1
    GROUP BY c.id, t.status
    LIMIT 1
    `,
    [id],
  );
  const row = rows[0];
  if (!row) return { ok: false as const, error: "Campaign not found" };

  const check = canQueueAdminCampaign({
    campaignStatus: stringOrEmpty(row.status),
    templateStatus: stringOrNull(row.template_status),
    eligibleRecipients: Number(row.eligible_recipients ?? 0),
  });
  if (!check.ok) return { ok: false as const, error: check.reason };
  const eligibleNow = Number(row.eligible_recipients ?? 0);
  // With delivery history the confirmation must have shown exactly this many.
  // A missing count never matches, so nothing is queued.
  const hasHistory = row.has_history === true;
  const expected = expectedSendCount(options.expectedCount);
  if (hasHistory && expected !== eligibleNow) {
    return { ok: false as const, error: "SEND_COUNT_CHANGED" as const, sendable: eligibleNow };
  }

  // TOCTOU hardening: the eligibility predicate above can go stale between the
  // SELECT and the writes (a concurrent cancel/materialize could change the
  // campaign status or recipients). Re-assert the entire predicate inside the
  // status flip's WHERE clause. Recipient timestamps, delivery job, and audit
  // all depend on flipped, so the four writes commit or roll back together.
  const sql = getSql();
  const [flipped] = await sql.transaction((tx) => [
    tx.query(
      `
      WITH flipped AS (
        UPDATE whatsapp_campaigns c
        SET status = 'queued', reviewed_by = $1,
            reviewed_at = GREATEST(
              clock_timestamp(),
              COALESCE(c.reviewed_at + interval '1 millisecond', clock_timestamp())
            ),
            updated_at = now()
        FROM whatsapp_templates t
        WHERE c.id = $2
          AND c.status IN ('review', 'scheduled')
          AND t.id = c.template_id
          AND t.status LIKE 'active%'
          AND EXISTS (SELECT 1 FROM whatsapp_audiences a WHERE a.id = c.audience_id)
          AND EXISTS (
            SELECT 1
            FROM whatsapp_campaign_recipients r
            JOIN crm_contacts contact ON contact.id = r.contact_id
            WHERE r.campaign_id = c.id
              AND ${campaignDispatchableQueuedSql("r", "contact")}
          )
          -- The confirmed count, re-checked in this statement (history only).
          AND ($4::int IS NULL OR (
            SELECT count(*)
            FROM whatsapp_campaign_recipients r
            JOIN crm_contacts contact ON contact.id = r.contact_id
            WHERE r.campaign_id = c.id
              AND ${campaignDispatchableQueuedSql("r", "contact")}
          ) = $4::int)
        RETURNING c.id, c.reviewed_at
      ), recipients AS (
        UPDATE whatsapp_campaign_recipients r
        SET queued_at = COALESCE(r.queued_at, now())
        WHERE r.campaign_id IN (SELECT id FROM flipped)
          AND r.status = 'queued'
        RETURNING r.id
      ), enqueued AS (
        INSERT INTO ops_jobs
          (job_type, payload_version, payload, status, max_attempts, run_after,
           idempotency_key, actor_staff_id)
        SELECT 'woztell.campaign.deliver', 1,
               jsonb_build_object('campaignId', flipped.id::text),
               'queued', 5, now(),
               'woztell.campaign.deliver:' || flipped.id::text || ':' ||
                 floor(extract(epoch from flipped.reviewed_at) * 1000)::bigint::text,
               $1
        FROM flipped
        WHERE true
        ON CONFLICT (idempotency_key) DO UPDATE
          SET idempotency_key = EXCLUDED.idempotency_key
        RETURNING id, status
      ), audited AS (
        INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
        SELECT $1, 'campaign.queue', 'campaign', flipped.id,
               jsonb_build_object('eligibleRecipients', $3::integer)
        FROM flipped
        RETURNING id
      )
      SELECT flipped.id, flipped.reviewed_at, enqueued.id AS job_id,
             enqueued.status AS job_status,
             (SELECT count(*) FROM recipients) AS recipients_marked,
             (SELECT count(*) FROM audited) AS audit_rows
      FROM flipped CROSS JOIN enqueued
      `,
      [actor.staffId, id, eligibleNow, hasHistory ? expected : null],
    ),
  ]);

  if (!Array.isArray(flipped) || !flipped[0]) {
    // Lost the race (campaign was cancelled/changed concurrently) or no longer
    // eligible. Nothing was committed. A changed count is reported as such.
    if (hasHistory) {
      const [recount] = await queryRows(
        `SELECT count(*)::int AS n FROM whatsapp_campaign_recipients r
         JOIN crm_contacts contact ON contact.id = r.contact_id
         WHERE r.campaign_id = $1::uuid AND ${campaignDispatchableQueuedSql("r", "contact")}`,
        [id],
      );
      const now = Number(recount?.n ?? 0);
      if (now !== expected) {
        return { ok: false as const, error: "SEND_COUNT_CHANGED" as const, sendable: now };
      }
    }
    return { ok: false as const, error: "CAMPAIGN_NOT_ELIGIBLE" };
  }

  // The delivery job is committed with the status flip above. Signal only
  // after that transaction succeeds; the wake path performs no idle polling.
  wakeAfterCommit("general");
  return {
    ok: true as const,
    queueRunAt: rowDate(flipped[0].reviewed_at),
    jobId: stringOrEmpty(flipped[0].job_id),
    jobStatus: stringOrEmpty(flipped[0].job_status),
    /** The eligible queued recipients this approval sent to delivery (also audited). */
    queuedRecipients: eligibleNow,
  };
}

/**
 * Test-only handle on the module-private queue step. The owned DB suites
 * exercise its own guards (status, consent, count, concurrency) directly;
 * production code must call sendAdminCampaignQueue, and
 * admin-data.contract.test.mjs fails if any non-test file names this.
 */
export const queueAdminCampaignForTests = queueAdminCampaign;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { CAMPAIGN_RETRY_CONTACT_CHANGED };

function requireCampaignRetryRole(actor: StaffAccess) {
  if (!actor?.roles?.some((role) => role === "admin" || role === "manager")) {
    throw new Response("Forbidden", { status: 403 });
  }
}

// Consent, contact-unchanged, primary-phone and busy predicates live in
// campaign-retry.ts so the list, the previews and the re-queue share one
// definition (FX-10b Task 4 fix round 1).
const CAMPAIGN_RETRY_BUSY_SQL = campaignRetryBusySql("$1::uuid");

/**
 * What a retry of this campaign would do, for the 重新發送 confirmation.
 * `retryable` is exactly what requeueFailedCampaignRecipients would move now.
 * No phone, member id or normalized_phone is selected; a name that looks like
 * a phone number is withheld.
 */
export async function fetchCampaignRetryPreview(
  campaignId: string,
  actor: StaffAccess,
): Promise<AdminCampaignRetryPreview> {
  requireCampaignRetryRole(actor);
  const empty: AdminCampaignRetryPreview = {
    campaignId,
    status: "",
    retryable: 0,
    alreadyQueued: 0,
    excludedOptedOut: 0,
    excludedDuplicatePhone: 0,
    excludedContactChanged: 0,
    exclusions: [],
    unknownTotal: 0,
    unknown: [],
  };
  if (!UUID_PATTERN.test(campaignId)) return empty;
  const [summaryRows, unknownRows] = await Promise.all([
    queryRows(
      `
      WITH candidate AS (
        SELECT
          ${campaignRetryConsentSql("contact")} AS consent_ok,
          ${campaignRetryContactUnchangedSql("r", "contact")} AS unchanged,
          ${campaignRecipientPrimarySql("r", "contact")} AS primary_row
        FROM whatsapp_campaign_recipients r
        JOIN crm_contacts contact ON contact.id = r.contact_id
        WHERE r.campaign_id = $1::uuid AND ${retryableFailedRecipientSql("r")}
      )
      SELECT
        c.status,
        CASE WHEN ${campaignRetryStatusSql("c")} AND NOT ${CAMPAIGN_RETRY_BUSY_SQL}
          THEN (SELECT count(*) FROM candidate WHERE consent_ok AND unchanged AND primary_row)
          ELSE 0 END::int AS retryable,
        (SELECT count(*) FROM candidate WHERE NOT consent_ok)::int AS excluded_opted_out,
        (SELECT count(*) FROM candidate WHERE consent_ok AND NOT unchanged)::int
          AS excluded_contact_changed,
        (SELECT count(*) FROM candidate WHERE consent_ok AND unchanged AND NOT primary_row)::int
          AS excluded_duplicate_phone,
        (SELECT count(*) FROM whatsapp_campaign_recipients q
          JOIN crm_contacts qc ON qc.id = q.contact_id
          WHERE q.campaign_id = $1::uuid
            AND ${campaignDispatchableQueuedSql("q", "qc")})::int AS already_queued,
        (SELECT count(*) FROM whatsapp_campaign_recipients u
          WHERE u.campaign_id = $1::uuid AND u.error = 'WOZTELL_DELIVERY_UNKNOWN')::int
          AS unknown_total
      FROM whatsapp_campaigns c
      WHERE c.id = $1::uuid
      `,
      [campaignId],
    ),
    queryRows(
      `
      SELECT r.id,
        CASE WHEN regexp_replace(translate(contact.name, '０１２３４５６７８９', '0123456789'),
            '[^0-9]', '', 'g') ~ '[0-9]{6,}'
          THEN NULL ELSE contact.name END AS name,
        r.dispatch_started_at
      FROM whatsapp_campaign_recipients r
      JOIN crm_contacts contact ON contact.id = r.contact_id
      WHERE r.campaign_id = $1::uuid AND r.error = 'WOZTELL_DELIVERY_UNKNOWN'
      ORDER BY r.dispatch_started_at ASC NULLS LAST, r.id ASC
      LIMIT 100
      `,
      [campaignId],
    ),
  ]);
  const summary = summaryRows[0];
  if (!summary) return empty;
  return {
    campaignId,
    status: stringOrEmpty(summary.status),
    retryable: Number(summary.retryable ?? 0),
    alreadyQueued: Number(summary.already_queued ?? 0),
    excludedOptedOut: Number(summary.excluded_opted_out ?? 0),
    excludedDuplicatePhone: Number(summary.excluded_duplicate_phone ?? 0),
    excludedContactChanged: Number(summary.excluded_contact_changed ?? 0),
    exclusions: (
      [
        ["OPTED_OUT", summary.excluded_opted_out],
        ["DUPLICATE_PHONE", summary.excluded_duplicate_phone],
        [CAMPAIGN_RETRY_CONTACT_CHANGED, summary.excluded_contact_changed],
      ] as const
    )
      .map(([reason, value]) => ({ reason, count: Number(value ?? 0) }))
      .filter((exclusion) => exclusion.count > 0),
    unknownTotal: Number(summary.unknown_total ?? 0),
    unknown: unknownRows.map((row) => ({
      recipientId: stringOrEmpty(row.id),
      name: stringOrNull(row.name),
      dispatchedAt: dateOrNull(row.dispatch_started_at),
    })),
  };
}

/**
 * What 「發送…」 would dispatch now (FX-10b Task 4 fix round 1, I1). For a
 * campaign with delivery history, materialise adds nobody and blocks queued
 * rows that left the audience, and delivery re-checks consent, identity and
 * the primary-phone rule. So the exact count is the queued, never-dispatched
 * rows that pass campaignDispatchableQueuedSql and are still in the audience.
 * Without history the audience preview is the count, so `sendable` is null.
 */
export async function fetchCampaignSendPreview(
  campaignId: string,
  actor: StaffAccess,
): Promise<AdminCampaignSendPreview> {
  requireCampaignRetryRole(actor);
  const none: AdminCampaignSendPreview = {
    campaignId,
    deliveryStarted: false,
    sendable: null,
    finishable: false,
  };
  if (!UUID_PATTERN.test(campaignId)) return none;
  const state = await campaignSendState(campaignId);
  if (!state || !state.hasHistory) return none;
  return {
    campaignId,
    deliveryStarted: true,
    sendable: state.sendable,
    finishable: state.finishable,
  };
}

/**
 * What 「發送…」 could send now for one campaign, by the server's own count:
 * queued, never-dispatched rows that pass delivery's checks and are still in
 * the audience. `sendable` is that count, as the send preview shows it.
 * `nothingSendable` also holds for an inactive template or a missing
 * audience, where 「發送…」 is refused whatever the count.
 */
async function campaignSendState(campaignId: string) {
  const [campaign] = await queryRows(
    `
    SELECT c.status, a.id AS resolved_audience_id, a.filters, t.status AS template_status,
      ${campaignHasDeliveryHistorySql("c")} AS has_history,
      ${campaignRetryBusySql("c.id")} AS busy
    FROM whatsapp_campaigns c
    LEFT JOIN whatsapp_audiences a ON a.id = c.audience_id
    LEFT JOIN whatsapp_templates t ON t.id = c.template_id
    WHERE c.id = $1::uuid
    `,
    [campaignId],
  );
  if (!campaign) return null;
  const hasHistory = campaign.has_history === true;
  const contactIds =
    hasHistory && campaign.resolved_audience_id
      ? (await campaignAudienceEligibleContactIds(campaign.filters)).contactIds
      : [];
  const [row] = hasHistory
    ? await queryRows(
        `
        SELECT count(*)::int AS sendable
        FROM whatsapp_campaign_recipients r
        JOIN crm_contacts contact ON contact.id = r.contact_id
        WHERE r.campaign_id = $1::uuid
          AND r.contact_id = ANY($2::uuid[])
          AND ${campaignDispatchableQueuedSql("r", "contact")}
        `,
        [campaignId, contactIds],
      )
    : [];
  const sendable = Number(row?.sendable ?? 0);
  const templateActive = stringOrEmpty(campaign.template_status).startsWith("active");
  const nothingSendable = !templateActive || !campaign.resolved_audience_id || sendable === 0;
  const status = stringOrEmpty(campaign.status);
  const busy = campaign.busy === true;
  return {
    status,
    hasHistory,
    busy,
    sendable,
    contactIds,
    nothingSendable,
    finishable: status === "review" && hasHistory && !busy && nothingSendable,
  };
}

const FINISH_AUDIT_ACTION = "campaign.finished_without_sending";

/**
 * Closes a campaign stuck in 待審核 (FX-10b final fix wave, I2): it has
 * delivery history but nothing 「發送…」 could send (every waiting row became
 * ineligible, or the template or audience is gone). Cancelling would relabel
 * a campaign that really sent as 已取消, so instead the leftover waiting rows
 * are blocked as CAMPAIGN_FINISHED_NOT_SENDABLE and the campaign gets the
 * status classifyCampaignDeliveryStatus gives: completed, or failed if nothing
 * was sent. Nothing is sent and no job is enqueued.
 *
 * Refused unless the campaign is in review, has history, is not busy, and the
 * server counts zero sendable rows. The write runs under the campaign lock and
 * re-checks the counts it was classified from, so a concurrent change answers
 * FINISH_STATE_CHANGED. A repeat after a finish answers alreadyFinished. The
 * audit carries the campaign id and counts only.
 */
export async function finishCampaignWithoutSending(
  input: { campaignId: string },
  actor: StaffAccess,
): Promise<AdminCampaignFinishResult> {
  requireCampaignRetryRole(actor);
  const campaignId = String(input?.campaignId ?? "");
  if (!UUID_PATTERN.test(campaignId)) return { ok: false, error: "Campaign not found" };
  const state = await campaignSendState(campaignId);
  if (!state) return { ok: false, error: "Campaign not found" };
  const [counts] = await queryRows(
    `
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status = 'queued')::int AS queued,
      count(*) FILTER (WHERE status = 'sent')::int AS sent,
      count(*) FILTER (WHERE status = 'failed')::int AS failed,
      count(*) FILTER (WHERE status = 'blocked')::int AS blocked,
      EXISTS (SELECT 1 FROM audit_logs
        WHERE action = '${FINISH_AUDIT_ACTION}' AND subject_type = 'campaign'
          AND subject_id = $1::uuid) AS finished_before
    FROM whatsapp_campaign_recipients WHERE campaign_id = $1::uuid
    `,
    [campaignId],
  );
  if ((state.status === "completed" || state.status === "failed") && counts?.finished_before) {
    return { ok: true, status: state.status, blocked: 0, alreadyFinished: true };
  }
  if (state.status !== "review" || !state.hasHistory) {
    return { ok: false, error: "CAMPAIGN_NOT_FINISHABLE" };
  }
  if (state.busy) return { ok: false, error: "CAMPAIGN_STILL_SENDING" };
  if (!state.nothingSendable) {
    return { ok: false, error: "CAMPAIGN_HAS_SENDABLE", sendable: state.sendable };
  }
  const total = Number(counts?.total ?? 0);
  const queued = Number(counts?.queued ?? 0);
  const failed = Number(counts?.failed ?? 0);
  const blocked = Number(counts?.blocked ?? 0);
  const sent = Number(counts?.sent ?? 0);
  // After the finish nothing is queued or sending: the leftovers are blocked.
  const nextStatus = classifyCampaignDeliveryStatus({
    queuedRecipients: 0,
    sendingRecipients: 0,
    totalRecipients: total,
    failedRecipients: failed,
    blockedRecipients: blocked + queued,
  });
  if (nextStatus !== "completed" && nextStatus !== "failed") {
    return { ok: false, error: "CAMPAIGN_NOT_FINISHABLE" };
  }
  const results = await transactionRows([
    {
      // The lock. The statement below starts a fresh snapshot after it.
      statement: "SELECT id FROM whatsapp_campaigns WHERE id = $1::uuid FOR UPDATE",
      params: [campaignId],
    },
    {
      statement: `
      WITH c AS (
        SELECT c.id, c.status, c.template_id, c.audience_id
        FROM whatsapp_campaigns c WHERE c.id = $1::uuid
      ), counts AS (
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status = 'queued')::int AS queued,
          count(*) FILTER (WHERE status = 'sending')::int AS sending,
          count(*) FILTER (WHERE status = 'sent')::int AS sent,
          count(*) FILTER (WHERE status = 'failed')::int AS failed,
          count(*) FILTER (WHERE status = 'blocked')::int AS blocked
        FROM whatsapp_campaign_recipients WHERE campaign_id = $1::uuid
      ), ok AS (
        SELECT c.id FROM c, counts
        WHERE c.status = 'review' AND ${campaignHasDeliveryHistorySql("c")}
          AND NOT ${campaignRetryBusySql("$1::uuid")}
          AND counts.total = $3 AND counts.queued = $4 AND counts.sending = 0
          AND counts.failed = $5 AND counts.blocked = $6 AND counts.sent = $7
          AND (
            NOT EXISTS (SELECT 1 FROM whatsapp_templates t
              WHERE t.id = c.template_id AND t.status LIKE 'active%')
            OR NOT EXISTS (SELECT 1 FROM whatsapp_audiences a WHERE a.id = c.audience_id)
            OR NOT EXISTS (
              SELECT 1 FROM whatsapp_campaign_recipients q
              JOIN crm_contacts qc ON qc.id = q.contact_id
              WHERE q.campaign_id = c.id AND q.contact_id = ANY($8::uuid[])
                AND ${campaignDispatchableQueuedSql("q", "qc")}
            )
          )
      ), closed AS (
        UPDATE whatsapp_campaign_recipients r
        SET status = 'blocked', error = '${CAMPAIGN_FINISHED_NOT_SENDABLE}'
        WHERE r.campaign_id IN (SELECT id FROM ok)
          AND r.status = 'queued' AND r.dispatch_started_at IS NULL
        RETURNING r.id
      ), flipped AS (
        UPDATE whatsapp_campaigns w
        SET status = $9::whatsapp_campaign_status, updated_at = now()
        FROM ok WHERE w.id = ok.id
        RETURNING w.id
      ), audited AS (
        INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
        SELECT $2::uuid, '${FINISH_AUDIT_ACTION}', 'campaign', f.id,
          jsonb_build_object(
            'campaignId', f.id::text,
            'status', $9::text,
            'blocked', (SELECT count(*) FROM closed),
            'total', $3::int,
            'sent', $7::int,
            'failed', $5::int,
            'previouslyBlocked', $6::int
          )
        FROM flipped f
        RETURNING id
      )
      SELECT (SELECT count(*) FROM flipped)::int AS flipped,
        (SELECT count(*) FROM closed)::int AS closed,
        (SELECT count(*) FROM audited)::int AS audited
      `,
      params: [
        campaignId,
        actor.staffId,
        total,
        queued,
        failed,
        blocked,
        sent,
        state.contactIds,
        nextStatus,
      ],
    },
  ]);
  const row = (results[1] as Record<string, unknown>[] | undefined)?.[0];
  if (!row || Number(row.flipped ?? 0) !== 1) return { ok: false, error: "FINISH_STATE_CHANGED" };
  return { ok: true, status: nextStatus, blocked: Number(row.closed ?? 0) };
}

/**
 * Puts the definitely refused recipients of this campaign back in the queue
 * and returns the campaign to 待審核 (FX-10b). It never sends, never enqueues a
 * job and never wakes the runner: a manager or admin must queue it again
 * through the normal 「發送…」 approval (queueAdminCampaign).
 *
 * Only rows matching retryableFailedRecipientSql (failed, never dispatched,
 * a retry-safe code) whose contact still passes consent, identity and the
 * one-row-per-phone rule, and has not changed since the refused attempt
 * (campaignRetryContactUnchangedSql), move. Never: new audience members, 結果未明
 * (WOZTELL_DELIVERY_UNKNOWN), sent/sending rows, or a row with a dispatch
 * reservation. The campaign row lock serialises concurrent calls, and the
 * write re-reads in a fresh snapshot, so a repeat finds NOTHING_TO_RETRY.
 *
 * `expectedCount` is the number the user confirmed (the preview's retryable).
 * If the rows that would move now differ in number, nothing moves and the
 * result is RETRY_COUNT_CHANGED with the current count, so the confirmation
 * can never authorise a different number than it showed.
 */
export async function requeueFailedCampaignRecipients(
  input: { campaignId: string; expectedCount: number },
  actor: StaffAccess,
): Promise<AdminCampaignRequeueResult> {
  requireCampaignRetryRole(actor);
  const campaignId = String(input?.campaignId ?? "");
  if (!UUID_PATTERN.test(campaignId)) return { ok: false, error: "Campaign not found" };
  // A missing or malformed count can never match, so nothing moves.
  const expectedCount =
    Number.isSafeInteger(input?.expectedCount) && input.expectedCount >= 0
      ? input.expectedCount
      : -1;
  const results = await transactionRows([
    {
      // The lock. The statement below starts a fresh snapshot after it.
      statement: "SELECT id, status FROM whatsapp_campaigns WHERE id = $1::uuid FOR UPDATE",
      params: [campaignId],
    },
    {
      statement: `
      WITH c AS (
        -- FX-10b I2: a requeue that 發送… could never send is refused up front.
        SELECT c.id, c.status,
          EXISTS (SELECT 1 FROM whatsapp_templates t
            WHERE t.id = c.template_id AND t.status LIKE 'active%') AS template_ok,
          EXISTS (SELECT 1 FROM whatsapp_audiences a WHERE a.id = c.audience_id) AS audience_ok
        FROM whatsapp_campaigns c WHERE c.id = $1::uuid
      ), busy AS (
        SELECT ${CAMPAIGN_RETRY_BUSY_SQL} AS busy
      ), pick AS (
        SELECT r.id
        FROM whatsapp_campaign_recipients r
        JOIN c ON c.id = r.campaign_id
        JOIN crm_contacts contact ON contact.id = r.contact_id, busy
        WHERE ${campaignRetryStatusSql("c")} AND NOT busy.busy
          AND c.template_ok AND c.audience_ok
          AND ${campaignRetryEligibleSql("r", "contact")}
        FOR UPDATE OF r
      ), picked AS (
        SELECT count(*)::int AS n FROM pick
      ), requeued AS (
        UPDATE whatsapp_campaign_recipients r
        SET status = 'queued', error = NULL, queued_at = NULL,
            claim_job_id = NULL, claim_worker_id = NULL, claim_attempt = NULL,
            dispatch_job_id = NULL, dispatch_worker_id = NULL, dispatch_attempt = NULL,
            -- Re-review N1: a row refused before the attempted_identity
            -- migration gets the digest now. pick already requires the contact
            -- unchanged since the claim, so this is the identity attempted.
            attempted_identity = COALESCE(
              r.attempted_identity,
              ${campaignContactIdentityDigestSql("requeued_contact")}
            )
        FROM pick, picked, crm_contacts requeued_contact
        WHERE r.id = pick.id AND requeued_contact.id = r.contact_id
          AND ${retryableFailedRecipientSql("r")}
          AND picked.n = $3::int
        RETURNING r.id
      ), flipped AS (
        UPDATE whatsapp_campaigns w SET status = 'review', updated_at = now()
        FROM c
        WHERE w.id = c.id AND EXISTS (SELECT 1 FROM requeued)
        RETURNING w.id, c.status AS previous_status
      ), excluded AS (
        SELECT
          count(*) FILTER (WHERE x.error = 'WOZTELL_DELIVERY_UNKNOWN')::int AS unknown,
          count(*) FILTER (
            WHERE x.status = 'failed' AND x.error IS DISTINCT FROM 'WOZTELL_DELIVERY_UNKNOWN'
          )::int AS other,
          count(*) FILTER (
            WHERE ${retryableFailedRecipientSql("x")}
              AND ${campaignRetryConsentSql("xc")}
              AND NOT ${campaignRetryContactUnchangedSql("x", "xc")}
          )::int AS contact_changed
        FROM whatsapp_campaign_recipients x
        JOIN crm_contacts xc ON xc.id = x.contact_id
        WHERE x.campaign_id = $1::uuid AND x.id NOT IN (SELECT id FROM requeued)
      ), audited AS (
        INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
        SELECT $2::uuid, '${CAMPAIGN_REQUEUE_AUDIT_ACTION}', 'campaign', f.id,
          jsonb_build_object(
            'requeued', (SELECT count(*) FROM requeued),
            'previousStatus', f.previous_status,
            'excludedUnknown', e.unknown,
            'excludedOther', e.other,
            'excludedContactChanged', e.contact_changed
          )
        FROM flipped f CROSS JOIN excluded e
        RETURNING id
      )
      SELECT c.status, c.template_ok, c.audience_ok, busy.busy,
        (SELECT count(*) FROM requeued)::int AS requeued,
        picked.n AS picked, e.unknown, e.other, e.contact_changed
      FROM c, busy, picked, excluded e
      `,
      params: [campaignId, actor.staffId, expectedCount],
    },
  ]);
  const row = (results[1] as Record<string, unknown>[] | undefined)?.[0];
  if (!row) return { ok: false, error: "Campaign not found" };
  if (row.busy === true) return { ok: false, error: "CAMPAIGN_STILL_SENDING" };
  if (!(CAMPAIGN_RETRY_STATUSES as readonly string[]).includes(stringOrEmpty(row.status))) {
    return { ok: false, error: "CAMPAIGN_NOT_RETRYABLE" };
  }
  if (row.template_ok !== true) return { ok: false, error: "TEMPLATE_NOT_ACTIVE" };
  if (row.audience_ok !== true) return { ok: false, error: "AUDIENCE_NOT_FOUND" };
  const picked = Number(row.picked ?? 0);
  if (picked === 0) return { ok: false, error: "NOTHING_TO_RETRY" };
  if (picked !== expectedCount) {
    return { ok: false, error: "RETRY_COUNT_CHANGED", retryable: picked };
  }
  const requeued = Number(row.requeued ?? 0);
  if (requeued === 0) return { ok: false, error: "NOTHING_TO_RETRY" };
  return {
    ok: true,
    requeued,
    excludedUnknown: Number(row.unknown ?? 0),
    excludedOther: Number(row.other ?? 0),
    excludedContactChanged: Number(row.contact_changed ?? 0),
  };
}

export async function cancelAdminCampaign(id: string, actor: StaffAccess) {
  const rows = await queryRows(
    `WITH cancelled AS (
       UPDATE whatsapp_campaigns
       SET status = 'cancelled', updated_at = now()
       WHERE id = $1::uuid
         AND status IN ('draft', 'review', 'scheduled', 'queued', 'sending')
       RETURNING id
     ), recipients AS (
       UPDATE whatsapp_campaign_recipients r
       SET status = 'cancelled', error = 'CAMPAIGN_CANCELLED'
       WHERE r.campaign_id IN (SELECT id FROM cancelled)
         AND r.status IN ('queued', 'sending')
         AND r.dispatch_started_at IS NULL
       RETURNING r.id
     ), audited AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $2::uuid, 'campaign.cancel', 'campaign', id,
         jsonb_build_object('dispatchBoundary', 'dispatch_started_at')
       FROM cancelled
       RETURNING id
     )
     SELECT cancelled.id,
       (SELECT count(*) FROM recipients) AS recipients_cancelled,
       (SELECT count(*) FROM audited) AS audit_rows
     FROM cancelled`,
    [id, actor.staffId],
  );
  if (!rows[0]) return { ok: false, error: "Not found" };
  return { ok: true };
}
// The same shape Zod's uuid() accepted before C-15, so an id that used to pass still does.
const WEBSITE_INQUIRY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createWebsiteInquiry(input: {
  submissionId: string;
  name: string;
  phone: string;
  email?: string | null;
  message?: string | null;
  listingNo?: string | null;
  property_id?: string | null;
  /** The correspondent agent the visitor picked on the listing page. Only honoured when
   * the staff member really is a correspondent agent of that property (checked in SQL). */
  agentId?: string | null;
  shared_agent_id?: string | null;
  share_channel?: WebsiteInquiryInput["share_channel"];
  /** Estate the visitor asked about, when the form/link carried one. Resolved against
   * estate-registry and the manager rotation; an unknown slug is dropped. */
  estateSlug?: string | null;
  consentWhatsapp?: boolean;
  suspectedBot?: boolean;
}) {
  // Public, untrusted path: an agent choice is only ever honoured after property_agents
  // confirms the staff member corresponds to this listing, so it can never assign a lead to
  // an arbitrary colleague.
  const normalizedPhone = normalizeAdminPhone(input.phone);
  const email = input.email ? input.email : null;
  const message = input.message ? input.message : null;
  const optInWhatsapp = input.consentWhatsapp === true;
  // C-15: a listing reference never fails the enquiry. A malformed one is dropped (and logged
  // by field name only, never its value) and the enquiry is saved without it.
  const rawListingNo = typeof input.listingNo === "string" ? input.listingNo.trim() : "";
  const requestedListingNo = isValidWebsiteListingNo(rawListingNo) ? rawListingNo : null;
  if (rawListingNo && !requestedListingNo)
    console.warn("INQUIRY_LISTING_REF_DROPPED", { field: "listingNo" });
  const rawPropertyId = typeof input.property_id === "string" ? input.property_id.trim() : "";
  const requestedPropertyId = WEBSITE_INQUIRY_UUID.test(rawPropertyId) ? rawPropertyId : null;
  if (rawPropertyId && !requestedPropertyId)
    console.warn("INQUIRY_LISTING_REF_DROPPED", { field: "property_id" });
  const rawAgentId = typeof input.agentId === "string" ? input.agentId.trim() : "";
  const requestedAgentId = WEBSITE_INQUIRY_UUID.test(rawAgentId) ? rawAgentId : null;
  if (rawAgentId && !requestedAgentId)
    console.warn("INQUIRY_LISTING_REF_DROPPED", { field: "agentId" });
  // Willy's 只講屋苑 case: an estate slug with no listing reference routes to that
  // estate's manager from the rotation sheet, and the manager's staff id travels
  // into the one intake statement. An unknown slug is dropped (logged by field
  // name only) so a bad parameter can never fail the enquiry.
  const rawEstateSlug = typeof input.estateSlug === "string" ? input.estateSlug.trim() : "";
  const estateEntry =
    rawEstateSlug === ""
      ? null
      : (estateRegistry.find((entry) => entry.slug === rawEstateSlug) ?? null);
  const requestedEstateSlug = estateEntry?.slug ?? null;
  if (rawEstateSlug && !requestedEstateSlug)
    console.warn("INQUIRY_LISTING_REF_DROPPED", { field: "estateSlug" });
  const estateManagerStaffId =
    requestedEstateSlug === null
      ? null
      : (estateManagerContact(managerRotationForEstate({ slug: requestedEstateSlug }))?.staffId ??
        null);
  const result = await persistWebsiteInquiry(
    queryRows,
    {
      submissionId: input.submissionId,
      name: input.name,
      phone: input.phone,
      normalizedPhone,
      email,
      message,
      listingNo: requestedListingNo,
      propertyId: requestedPropertyId,
      estateSlug: requestedEstateSlug,
      propertyReferenceRequested: !!rawPropertyId || !!rawListingNo,
      agentId: requestedAgentId,
      sharedAgentId: input.shared_agent_id,
      shareChannel: input.share_channel,
      estateManagerStaffId,
      consentWhatsapp: optInWhatsapp,
      suspectedBot: input.suspectedBot === true,
    },
    { appId: process.env.WOZTELL_APP_ID, channelId: providerChannelId() },
  );
  // The alert job committed with the lead; wake only for a fresh insert, never a replay.
  if (result.forwardingQueued || result.leadAlertQueued) {
    try {
      wakeAfterCommit(result.forwardingQueued ? "service" : "general");
    } catch {
      // The enquiry and its alert job are committed; the cron lane will pick the job up.
      console.warn("[website-inquiry] lead_alert_wake_failed");
    }
  }
  return result;
}

const INQUIRY_STATUSES = ["new", "contacted", "qualified", "closed", "spam"] as const;

export async function updateInquiryStatus(id: string, status: string, actor: StaffAccess) {
  // Status came straight from the client into the UPDATE with no allowlist.
  if (!INQUIRY_STATUSES.includes(status as (typeof INQUIRY_STATUSES)[number])) {
    throw new Response("Unsupported inquiry status.", { status: 400 });
  }

  // Same agent scoping every other lead/inquiry mutation applies. Without it an
  // agent could close or mark spam any inquiry in the agency, including ones
  // routed to a colleague.
  // The audit row (before and after) is part of the same statement (C-16): a
  // failed audit insert leaves the status unchanged.
  const scope = agentScope(actor);
  const rows = await queryRows(
    `WITH old AS (
       SELECT id, status FROM inquiries
        WHERE id = $2${scope !== null ? " AND assigned_agent_id = $4" : ""}
        FOR UPDATE
     ),
     updated AS (
       UPDATE inquiries i
          SET status = $1, updated_at = now()
         FROM old
        WHERE i.id = old.id
       RETURNING i.id, old.status AS before
     ),
     audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $3::uuid, 'inquiry.status', 'inquiry', updated.id,
         jsonb_build_object('status', $1::text, 'before', updated.before, 'after', $1::text)
       FROM updated
       RETURNING id
     )
     SELECT id FROM updated`,
    scope !== null ? [status, id, actor.staffId, scope] : [status, id, actor.staffId],
  );
  if (!rows[0]) throw new Response("Forbidden", { status: 403 });

  return { ok: true };
}

// Public, unauthenticated write path -- backs /listings' zero-results
// notify-me form. Deliberately does NOT write into
// crm_contacts/crm_leads/inquiries the way createWebsiteInquiry above does:
// see neon/migrations/20260830120000_listing_alerts.sql for why this stays
// its own table with its own consent columns.
export async function createListingAlert(input: {
  name: string;
  phone: string;
  email?: string | null;
  filters?: Record<string, unknown>;
  utm?: Record<string, string>;
  suspectedBot?: boolean;
}) {
  const email = input.email ? input.email : null;
  return persistListingAlert(queryRows, {
    name: input.name,
    phone: input.phone,
    email,
    filters: input.filters ?? {},
    // Always the server's own constants, never a caller-supplied value --
    // otherwise an unauthenticated caller could write arbitrary text into
    // consent_text/consent_version and the column would no longer reliably
    // answer "what did this person actually agree to."
    consentText: LISTING_ALERT_CONSENT_TEXT,
    consentVersion: LISTING_ALERT_CONSENT_VERSION,
    consentedAt: new Date().toISOString(),
    utm: input.utm ?? {},
    suspectedBot: input.suspectedBot === true,
  });
}

export async function createValuationLead(input: {
  name: string;
  phone: string;
  email?: string | null;
  propertyAddress: string;
  estateId?: string | null;
  notes?: string | null;
  utm?: Record<string, string>;
  suspectedBot?: boolean;
}) {
  const email = input.email ? input.email : null;
  const notes = input.notes ? input.notes : null;
  return persistValuationLead(queryRows, {
    name: input.name,
    phone: input.phone,
    email,
    propertyAddress: input.propertyAddress,
    estateId: input.estateId ?? null,
    notes,
    // Always the server's own constants, never a caller-supplied value --
    // otherwise an unauthenticated caller could write arbitrary text into
    // consent_text/consent_version and the column would no longer reliably
    // answer "what did this person actually agree to."
    consentText: VALUATION_CONSENT_TEXT,
    consentVersion: VALUATION_CONSENT_VERSION,
    consentedAt: new Date().toISOString(),
    utm: input.utm ?? {},
    suspectedBot: input.suspectedBot === true,
  });
}

export async function writeAudit(
  actorId: string | null,
  action: string,
  subjectType?: string,
  subjectId?: string,
  metadata: Record<string, unknown> = {},
) {
  const params: unknown[] = [
    actorId,
    action,
    subjectType ?? null,
    subjectId ?? null,
    JSON.stringify(metadata),
  ];
  await queryRows(
    `
    INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    `,
    params,
  );
}

import type { AdminLeadTranscriptMessage } from "./admin-data.types";

/** The newest messages a lead's website-chat transcript returns; older ones are dropped. */
const LEAD_TRANSCRIPT_LIMIT = 100;

/**
 * Read-only transcript of the website chat behind a lead, oldest message first.
 *
 * Scoped like fetchAdminLead: admins and managers read any lead, an agent only the leads
 * assigned to them (403 otherwise). The ids break created_at ties, so rows that share a
 * timestamp still come back in one stable order. The enum has only four directions; anything
 * else would be shown as a system message rather than dropped.
 */
export async function fetchLeadLiveAgentTranscript(
  input: { leadId: string },
  actor: StaffAccess,
): Promise<AdminLeadTranscriptMessage[]> {
  await assertLeadInScope(input.leadId, actor);
  const rows = await queryRows(
    `SELECT t.direction, t.message_text, t.created_at
       FROM (
         SELECT m.id, m.direction, m.message_text, m.created_at
           FROM live_agent_messages m
           JOIN live_agent_sessions s ON s.id = m.session_id
          WHERE s.lead_id = $1::uuid
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT $2::int
       ) t
      ORDER BY t.created_at ASC, t.id ASC`,
    [input.leadId, LEAD_TRANSCRIPT_LIMIT],
  );
  return rows.map((row) => ({
    role:
      row.direction === "visitor" || row.direction === "assistant" || row.direction === "staff"
        ? row.direction
        : "system",
    text: stringOrEmpty(row.message_text),
    created_at: rowDate(row.created_at),
  }));
}
async function assertConversationInScope(conversationId: string, actor: StaffAccess) {
  const rows = await queryRows(
    `SELECT 1 FROM whatsapp_conversations w
      WHERE w.id=$1::uuid AND ($2::uuid IS NULL OR w.assigned_agent_id=$2::uuid)
        AND wa_can_read_conversation($3::uuid, w.id) LIMIT 1`,
    [conversationId, agentScope(actor), actor.staffId],
  );
  if (!rows[0]) throw new Response("Forbidden", { status: 403 });
}

export async function recordConversationFollowUp(
  input: {
    conversationId: string;
    action: FollowUpAction;
    reason: string | null;
    dueAt: string | null;
  },
  actor: StaffAccess,
) {
  await assertConversationInScope(input.conversationId, actor);
  const write = followUpWrite(input.action, input.reason, input.dueAt);
  const existing = await queryRows(
    `SELECT ack.id
       FROM conversation_work_acknowledgements ack
       JOIN whatsapp_conversations w ON w.id = ack.conversation_id
      WHERE ack.conversation_id = $1::uuid
        AND ack.undone_at IS NULL
        AND ack.reason = $2
        AND ack.acknowledged_at >= COALESCE(${conversationWaitingSinceSql("w")}, '-infinity'::timestamptz)
      LIMIT 1`,
    [input.conversationId, write.acknowledgementReason],
  );
  if (existing[0]) return { acknowledgementId: stringOrEmpty(existing[0].id) };
  const rows = await queryRows(
    `WITH ins AS (
       INSERT INTO conversation_work_acknowledgements
         (conversation_id, actor_staff_id, reason, note)
       VALUES ($1::uuid, $2::uuid, $3, NULLIF($4, '')) RETURNING id
     ), activity AS (
       INSERT INTO crm_activities
         (lead_id, contact_id, staff_user_id, activity_type, body, due_at, completed_at)
       SELECT l.id, l.contact_id, $2::uuid, $5, $4, $6::timestamptz, CASE WHEN $7::boolean THEN now() ELSE NULL END
         FROM inquiries i JOIN crm_leads l ON l.id=i.crm_lead_id
        WHERE i.conversation_id=$1::uuid
       RETURNING id
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $2::uuid, 'conversation.follow_up', 'conversation', $1::uuid,
              jsonb_build_object('acknowledgementId', ins.id, 'reason', $3) FROM ins
       RETURNING id
     ) SELECT id FROM ins`,
    [
      input.conversationId,
      actor.staffId,
      write.acknowledgementReason,
      write.body,
      write.activityType,
      write.dueAt,
      write.completed,
    ],
  );
  return { acknowledgementId: stringOrEmpty(rows[0]?.id) };
}
export async function undoConversationFollowUp(
  input: { conversationId: string },
  actor: StaffAccess,
) {
  await assertConversationInScope(input.conversationId, actor);
  const rows = await queryRows(
    `WITH undone AS (
       UPDATE conversation_work_acknowledgements
          SET undone_at=now(), undone_by=$2::uuid
        WHERE conversation_id=$1::uuid AND undone_at IS NULL
       RETURNING id
     ), audit AS (
       INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
       SELECT $2::uuid, 'conversation.follow_up.undo', 'conversation', $1::uuid,
              jsonb_build_object('acknowledgementId', id) FROM undone
       RETURNING id
     )
     SELECT id FROM undone`,
    [input.conversationId, actor.staffId],
  );
  return { undone: rows.length };
}
function assertManager(actor: StaffAccess) {
  if (!actor.roles.some((role) => role === "admin" || role === "manager"))
    throw new Response("Forbidden", { status: 403 });
}

export async function getManagerExceptionCounts(actor: StaffAccess) {
  assertManager(actor);
  const rows = await queryRows(
    `WITH conversations AS (
       SELECT w.id, ${conversationWaitingSinceSql("w")} AS waiting_since,
              ${actionableAwaitingHumanReplySql("w")} AS actionable
         FROM whatsapp_conversations w
         LEFT JOIN crm_contacts c ON c.id = w.contact_id
        WHERE wa_can_read_conversation($1::uuid, w.id)
          AND NOT ${staffPhoneSql("c.phone")}
          AND NOT ${markedContactSql("w.contact_id")}
          AND NOT ${internalTestContactSql("c")}
     )
     SELECT
       (SELECT count(*)::int FROM crm_leads l
          LEFT JOIN crm_contacts c ON c.id = l.contact_id
         WHERE l.stage NOT IN ('closed_won', 'closed_lost')
           AND ${notPrivateVoidedSql("l")}
           AND l.assigned_agent_id IS NULL AND l.quality IS NULL
           AND NOT ${staffPhoneSql("c.phone")} AND NOT ${internalTestLeadSql("l", "c")}
       ) AS unassigned_leads,
       (SELECT count(DISTINCT n.conversation_id)::int
          FROM staff_notification_intents n
          JOIN inquiries i ON i.id = n.inquiry_id
          JOIN whatsapp_conversations w ON w.id = n.conversation_id
          LEFT JOIN crm_contacts c ON c.id = w.contact_id
         WHERE n.work_state = 'pending'
           AND ${actionableHandoffConditionsSql({ w: "w", n: "n", i: "i" })}
           AND NOT ${staffPhoneSql("c.phone")}
           AND NOT ${markedContactSql("w.contact_id")}
           AND NOT ${internalTestContactSql("c")}
       ) AS company_pending_handoffs,
       (SELECT count(*)::int FROM conversations
         WHERE actionable AND waiting_since <= now() - interval '22 hours'
           AND waiting_since > now() - interval '24 hours') AS closing_reply_window,
       (SELECT count(DISTINCT a.lead_id)::int FROM crm_activities a
          JOIN crm_leads l ON l.id = a.lead_id
          LEFT JOIN crm_contacts c ON c.id = l.contact_id
         WHERE a.activity_type = 'task' AND a.completed_at IS NULL
           AND l.stage NOT IN ('closed_won', 'closed_lost')
           AND NOT ${staffPhoneSql("c.phone")} AND NOT ${internalTestLeadSql("l", "c")}
           AND ${notPrivateVoidedSql("l")}
       ) AS manager_help,
       (SELECT count(*)::int FROM conversations
         WHERE actionable AND waiting_since <= now() - interval '24 hours') AS historical_backlog`,
    [actor.staffId],
  );
  const row = rows[0] ?? {};
  return {
    unassignedLeads: numberOrNull(row.unassigned_leads) ?? 0,
    companyPendingHandoffs: numberOrNull(row.company_pending_handoffs) ?? 0,
    closingReplyWindow: numberOrNull(row.closing_reply_window) ?? 0,
    managerHelp: numberOrNull(row.manager_help) ?? 0,
    historicalBacklog: numberOrNull(row.historical_backlog) ?? 0,
  };
}

export async function getShareResults(
  period: ShareResultsPeriod,
  actor: StaffAccess,
): Promise<ShareResultsData> {
  assertManager(actor);
  if (!isShareResultsPeriod(period)) throw new Response("Invalid period", { status: 400 });
  const rows = await queryRows<{
    credited_staff_id: string | null;
    is_private: boolean;
    name: string | null;
    share_enquiries: number;
    viewings: number;
    closed_won: number;
  }>(
    `WITH lead_flags AS (
       SELECT COALESCE(l.private_recorded_by, l.share_agent_id) AS credited_staff_id,
              l.private_recorded_by IS NOT NULL AS is_private,
              ${shareResultOutcomeSql(period, "share")} AS share_in_period,
              ${shareResultOutcomeSql(period, "viewing")} AS viewed_in_period,
              ${shareResultOutcomeSql(period, "won")} AS won_in_period
         FROM crm_leads l
         LEFT JOIN crm_contacts c ON c.id = l.contact_id
        WHERE l.quality IS NULL
          AND ${notPrivateVoidedSql("l")}
          AND NOT ${staffPhoneSql("c.phone")}
          AND NOT ${internalTestLeadSql("l", "c")}
     )
     SELECT f.credited_staff_id::text AS credited_staff_id, f.is_private,
            CASE WHEN f.credited_staff_id IS NULL THEN NULL ELSE ${staffResultNameSql("s", "代理")} END AS name,
            count(*) FILTER (WHERE f.share_in_period)::int AS share_enquiries,
            count(*) FILTER (WHERE f.viewed_in_period)::int AS viewings,
            count(*) FILTER (WHERE f.won_in_period)::int AS closed_won
       FROM lead_flags f
       LEFT JOIN staff_users s ON s.id = f.credited_staff_id
      GROUP BY f.credited_staff_id, f.is_private, s.id, s.active, s.name_zh, s.name_en, s.email`,
  );
  const mapRow = (row: (typeof rows)[number]): ShareResultRow => ({
    key: row.credited_staff_id ?? DIRECT_SHARE_ROW_KEY,
    staffId: row.credited_staff_id,
    name: row.name ?? "",
    shareEnquiries: numberOrNull(row.share_enquiries) ?? 0,
    viewings: numberOrNull(row.viewings) ?? 0,
    closedWon: numberOrNull(row.closed_won) ?? 0,
  });
  const usageRows = await queryRows<{
    active_recorders: number;
    recorded_enquiries: number;
    with_next_step: number;
    overdue_followups: number;
  }>(
    `WITH private_flags AS (
       SELECT l.private_recorded_by,
              ${shareResultOutcomeSql(period, "share")} AS recorded_in_period,
              EXISTS (
                SELECT 1 FROM crm_activities next_step
                 WHERE next_step.lead_id = l.id
                   AND (next_step.activity_type = 'viewing'
                     OR (next_step.activity_type = 'follow_up' AND next_step.due_at IS NOT NULL))
              ) AS has_next_step,
              (l.stage NOT IN ('closed_won', 'closed_lost') AND COALESCE((
                SELECT current_follow_up.due_at
                  FROM crm_activities current_follow_up
                 WHERE current_follow_up.lead_id = l.id
                   AND current_follow_up.activity_type = 'follow_up'
                   AND current_follow_up.completed_at IS NULL
                   AND current_follow_up.due_at IS NOT NULL
                 ORDER BY current_follow_up.created_at DESC, current_follow_up.id DESC
                 LIMIT 1
              ), 'infinity'::timestamptz) < now()) AS overdue
         FROM crm_leads l
         LEFT JOIN crm_contacts c ON c.id = l.contact_id
        WHERE l.private_recorded_by IS NOT NULL
          AND ${notPrivateVoidedSql("l")}
          AND l.quality IS NULL
          AND NOT ${staffPhoneSql("c.phone")}
          AND NOT ${internalTestLeadSql("l", "c")}
     )
     SELECT count(DISTINCT private_recorded_by) FILTER (WHERE recorded_in_period)::int AS active_recorders,
            count(*) FILTER (WHERE recorded_in_period)::int AS recorded_enquiries,
            count(*) FILTER (WHERE recorded_in_period AND has_next_step)::int AS with_next_step,
            count(*) FILTER (WHERE overdue)::int AS overdue_followups
       FROM private_flags`,
  );
  const usage = usageRows[0] ?? {};
  return {
    period,
    generatedAt: new Date().toISOString(),
    rows: normalizeShareResultsRows(rows.filter((row) => !row.is_private).map(mapRow)),
    privateRows: normalizePrivateResultsRows(rows.filter((row) => row.is_private).map(mapRow)),
    usage: {
      activeRecorders: numberOrNull(usage.active_recorders) ?? 0,
      recordedEnquiries: numberOrNull(usage.recorded_enquiries) ?? 0,
      withNextStep: numberOrNull(usage.with_next_step) ?? 0,
      overdueFollowUps: numberOrNull(usage.overdue_followups) ?? 0,
    },
  };
}

export async function getMySalesResults(
  period: ShareResultsPeriod,
  actor: StaffAccess,
): Promise<SalesResultsData> {
  if (!actor?.staffId || !actor.roles?.includes("agent"))
    throw new Response("Forbidden", { status: 403 });
  if (!isShareResultsPeriod(period)) throw new Response("Invalid period", { status: 400 });
  const rows = await queryRows<{
    private_enquiries: number;
    private_viewings: number;
    private_closed_won: number;
    pending_followups: number;
    share_enquiries: number;
    share_viewings: number;
    share_closed_won: number;
  }>(
    `WITH lead_flags AS (
       SELECT l.private_recorded_by, l.share_agent_id, l.assigned_agent_id, l.stage,
              ${shareResultOutcomeSql(period, "share")} AS share_in_period,
              ${shareResultOutcomeSql(period, "viewing")} AS viewed_in_period,
              ${shareResultOutcomeSql(period, "won")} AS won_in_period
         FROM crm_leads l
         LEFT JOIN crm_contacts c ON c.id = l.contact_id
        WHERE l.quality IS NULL
          AND ${notPrivateVoidedSql("l")}
          AND NOT ${staffPhoneSql("c.phone")}
          AND NOT ${internalTestLeadSql("l", "c")}
     )
     SELECT
       count(*) FILTER (WHERE f.private_recorded_by = $1::uuid AND f.share_in_period)::int
         AS private_enquiries,
       count(*) FILTER (WHERE f.private_recorded_by = $1::uuid AND f.viewed_in_period)::int
         AS private_viewings,
       count(*) FILTER (WHERE f.private_recorded_by = $1::uuid AND f.won_in_period)::int
         AS private_closed_won,
       count(*) FILTER (
         WHERE f.private_recorded_by IS NOT NULL AND f.assigned_agent_id = $1::uuid
           AND f.stage NOT IN ('closed_won', 'closed_lost')
       )::int AS pending_followups,
       count(*) FILTER (
         WHERE f.private_recorded_by IS NULL AND f.share_agent_id = $1::uuid AND f.share_in_period
       )::int AS share_enquiries,
       count(*) FILTER (
         WHERE f.private_recorded_by IS NULL AND f.share_agent_id = $1::uuid AND f.viewed_in_period
       )::int AS share_viewings,
       count(*) FILTER (
         WHERE f.private_recorded_by IS NULL AND f.share_agent_id = $1::uuid AND f.won_in_period
       )::int AS share_closed_won
       FROM lead_flags f`,
    [actor.staffId],
  );
  const row = rows[0] ?? {};
  const eventPeriod = sharePeriodConditionSql(period, "e.occurred_at");
  const [shareActions] = await queryRows<{ share_actions: number }>(
    `SELECT count(*)::int AS share_actions FROM share_events e
      WHERE e.agent_staff_id=$1::uuid AND ${eventPeriod}`,
    [actor.staffId],
  );
  let referralAvailable = false;
  let referral = { link_opens: 0, whatsapp_clicks: 0, phone_clicks: 0 };
  try {
    const [availability] = await queryRows<{ available: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'share_referral_events' AND column_name = 'tracking_version'
       ) AS available`,
    );
    if (availability?.available === true) {
      const [counts] = await queryRows<{
        link_opens: number;
        whatsapp_clicks: number;
        phone_clicks: number;
      }>(
        `SELECT
           count(*) FILTER (WHERE e.event_type='link_open')::int AS link_opens,
           count(*) FILTER (WHERE e.event_type='whatsapp_click')::int AS whatsapp_clicks,
           count(*) FILTER (WHERE e.event_type='phone_click')::int AS phone_clicks
         FROM share_referral_events e
         WHERE e.agent_staff_id=$1::uuid AND e.tracking_version=2 AND ${eventPeriod}`,
        [actor.staffId],
      );
      referral = {
        link_opens: numberOrNull(counts?.link_opens) ?? 0,
        whatsapp_clicks: numberOrNull(counts?.whatsapp_clicks) ?? 0,
        phone_clicks: numberOrNull(counts?.phone_clicks) ?? 0,
      };
      referralAvailable = true;
    }
  } catch {
    referralAvailable = false;
  }
  return {
    period,
    generatedAt: new Date().toISOString(),
    private: {
      enquiries: numberOrNull(row.private_enquiries) ?? 0,
      viewings: numberOrNull(row.private_viewings) ?? 0,
      closedWon: numberOrNull(row.private_closed_won) ?? 0,
      pendingFollowUps: numberOrNull(row.pending_followups) ?? 0,
    },
    verifiedShare: {
      enquiries: numberOrNull(row.share_enquiries) ?? 0,
      viewings: numberOrNull(row.share_viewings) ?? 0,
      closedWon: numberOrNull(row.share_closed_won) ?? 0,
    },
    website: {
      shareActions: numberOrNull(shareActions?.share_actions) ?? 0,
      linkOpens: referralAvailable ? referral.link_opens : null,
      whatsappClicks: referralAvailable ? referral.whatsapp_clicks : null,
      phoneClicks: referralAvailable ? referral.phone_clicks : null,
      referralAvailable,
    },
  };
}

async function authorizedConversationIds(ids: readonly string[], actor: StaffAccess) {
  const rows = await queryRows(
    `SELECT w.id::text AS id FROM whatsapp_conversations w
      WHERE w.id = ANY($1::uuid[])
        AND ($2::uuid IS NULL OR w.assigned_agent_id = $2::uuid)
        AND wa_can_read_conversation($3::uuid, w.id)`,
    [ids, agentScope(actor), actor.staffId],
  );
  return rows.map((row) => stringOrEmpty(row.id));
}

export async function recordPrivateFollowUpBatch(
  input: { conversationIds: string[] },
  actor: StaffAccess,
) {
  assertManager(actor);
  const ids = await authorizedConversationIds(input.conversationIds, actor);
  if (!ids.length) return { conversationIds: [] };
  await queryRows(
    `INSERT INTO conversation_work_acknowledgements (conversation_id, actor_staff_id, reason)
     SELECT allowed.id, $2::uuid, 'private_phone' FROM unnest($1::uuid[]) AS allowed(id)
      WHERE NOT EXISTS (SELECT 1 FROM conversation_work_acknowledgements ack
        WHERE ack.conversation_id = allowed.id AND ack.undone_at IS NULL)`,
    [ids, actor.staffId],
  );
  return { conversationIds: ids };
}

export async function undoPrivateFollowUpBatch(
  input: { conversationIds: string[] },
  actor: StaffAccess,
) {
  assertManager(actor);
  const ids = await authorizedConversationIds(input.conversationIds, actor);
  if (!ids.length) return { conversationIds: [] };
  const rows = await queryRows(
    `UPDATE conversation_work_acknowledgements
        SET undone_at = now(), undone_by = $2::uuid
      WHERE conversation_id = ANY($1::uuid[]) AND undone_at IS NULL
      RETURNING conversation_id::text AS conversation_id`,
    [ids, actor.staffId],
  );
  return { conversationIds: rows.map((row) => stringOrEmpty(row.conversation_id)) };
}
