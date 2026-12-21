import { assertWorkspaceCurrent, dispatchWorkspaceRequest } from "../admin/workspace-request";
import {
  SHARE_RESULTS_PERIODS,
  type SalesResultsData,
  type ShareResultsPeriod,
} from "../admin/share-results";
import { parseAnalyticsDateRange, type AnalyticsDateRange } from "../analytics/reporting";
import type { ShareAdoptionBoardData } from "../analytics/share-adoption";
import {
  parseAdminPageInput,
  type AdminPageInput,
  type AdminPageResource,
  type AdminPageRows,
  type CursorPage,
} from "./admin-pagination";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { withStaffAuthHeaders } from "@/auth";
import { requireStaffPermission } from "../control-plane/permissions";
import { ServerFnResponseError, unwrapServerFnResponse } from "./server-fn-response.ts";
import { deriveAgentProfileEditorContext } from "./staff-security-policy";
import { isHoneypotFilled } from "../public-form-honeypot";
import type { TransactionPerformanceInput } from "./transaction-performance.types.ts";
import type {
  MyPrivateRequestRow,
  PrivateEnquiryReviewData,
  PrivateFollowUpCompleteResult,
  PrivateFollowUpRow,
  PrivateFollowUpScheduleResult,
} from "../admin/private-followups";
import {
  adminAgentProfileSchema,
  adminAiTagDecisionSchema,
  adminAudienceSchema,
  adminCampaignSchema,
  adminCmsVideoSchema,
  adminCrmSegmentIdSchema,
  adminCrmSegmentSaveSchema,
  adminFaqSchema,
  adminLeadActivitySchema,
  adminLeadViewingSchema,
  privateEnquirySchema,
  privateListingSearchSchema,
  privateFollowUpCompleteSchema,
  privateFollowUpRescheduleSchema,
  privateHandoffRequestSchema,
  privateCorrectionRequestSchema,
  privateDirectCorrectionSchema,
  privateRequestDecisionSchema,
  privateVoidSchema,
  type PrivateEnquiryInput,
  type PrivateEnquiryResult,
  type PrivateListingOption,
  type PrivateHandoffRequestInput,
  type PrivateHandoffRequestResult,
  type PrivateCorrectionRequestInput,
  type PrivateDirectCorrectionInput,
  type PrivateRequestDecisionInput,
  type PrivateVoidInput,
  type PrivateMutationResult,
  adminLeadUpdateSchema,
  adminMediaAssetUpdateSchema,
  adminPropertySchema,
  adminPropertyStatusSchema,
  adminRowIdSchema,
  adminTransactionSchema,
  bulkUpdateAdminLeadsSchema,
  markAdminLeadQualitySchema,
  campaignIdSchema,
  clearContactWhatsappOptOutSchema,
  completeAdminLeadActivitySchema,
  conversationFollowUpBatchSchema,
  conversationFollowUpSchema,
  undoConversationFollowUpSchema,
  finishCampaignWithoutSendingSchema,
  requeueFailedCampaignRecipientsSchema,
  updateAdminInquiryStatusSchema,
} from "./admin-write-schemas";

import type {
  AdminAgentEditorContext,
  AdminAgentProfileInput,
  AdminAgentProfileMutationInput,
  AdminAudienceInput,
  AdminCampaignInput,
  AdminConversationAiAssist,
  AdminConversationUpdateInput,
  AdminCrmSegmentPreview,
  AdminCrmSegmentSaveInput,
  AdminCmsVideoInput,
  AdminFaqInput,
  AdminLeadActivityInput,
  AdminLeadViewingResult,
  AdminLeadUpdateInput,
  AdminListingFiltersInput,
  AdminPropertyInput,
  AgentShareLinkContext,
  AdminTransactionFiltersInput,
  AdminTransactionInput,
  StaffRole,
  StaffSession,
  StaffSessionDenialReason,
} from "./admin-data.types";

async function requireStaff(roles: StaffRole[] = ["admin"]) {
  const { requireStaffAccess } = await import("./auth.server");
  return requireStaffAccess(getRequest(), roles);
}

async function staffSessionDenialReason(response: Response): Promise<StaffSessionDenialReason> {
  if (response.status === 401) return "unauthorized";
  // Deliberate: an unreadable 403 body is still a 403, reported as the generic denial.
  const body = (await response.text().catch(() => "")).trim();
  return body === "staff-email-unverified" ? body : "forbidden";
}

/**
 * The signed-in user's own staff identity. Unlike every other server function
 * here, a 401/403 from requireStaffAccess is a RESULT, not an error: the point
 * is to tell the admin shell (and the user) why the account cannot use the
 * admin, instead of letting every page fail with a generic no-permission
 * message -- which is what an invited member whose Neon Auth email is
 * unverified used to see, with no hint that a role change could never help.
 */
const fetchStaffSessionServer = createServerFn({ method: "GET" }).handler(
  async (): Promise<StaffSession> => {
    const { requireStaffAccess } = await import("./auth.server");
    try {
      const staff = await requireStaffAccess(getRequest(), ["admin", "manager", "agent", "viewer"]);
      return {
        status: "ok",
        staffId: staff.staffId,
        email: staff.email,
        name: staff.name,
        roles: staff.roles,
      };
    } catch (error) {
      return staffSessionFromAccessFailure(error);
    }
  },
);

/**
 * Only a 401/403 is a denial. Anything else -- the 503 a session-lookup outage
 * throws, or a raw database error -- is rethrown, so the shell shows its
 * failed-lookup state (暫時無法確認職員權限) and never 此帳戶不是職員帳戶 or a sign-out.
 */
export async function staffSessionFromAccessFailure(error: unknown): Promise<StaffSession> {
  if (error instanceof Response && (error.status === 401 || error.status === 403)) {
    return { status: "denied", reason: await staffSessionDenialReason(error) };
  }
  throw error;
}

export async function fetchStaffSession(): Promise<StaffSession> {
  return callStaffServerFn(async () => fetchStaffSessionServer(await withStaffAuthHeaders()));
}

const fetchAdminAgentEditorContextServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager"]);
  return deriveAgentProfileEditorContext(staff.roles);
});

export async function fetchAdminAgentEditorContext(): Promise<AdminAgentEditorContext | null> {
  try {
    return await callStaffServerFn(async () =>
      fetchAdminAgentEditorContextServer(await withStaffAuthHeaders({})),
    );
  } catch (error) {
    if (isStaffAuthorizationError(error)) return null;
    throw error;
  }
}

const fetchAdminAgentProfilesServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminAgentProfiles();
});

export async function fetchAdminAgentProfiles() {
  return callStaffServerFn(async () =>
    fetchAdminAgentProfilesServer(await withStaffAuthHeaders({})),
  );
}

const fetchAdminBranchesServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminBranches();
});

export async function fetchAdminBranches() {
  return callStaffServerFn(async () => fetchAdminBranchesServer(await withStaffAuthHeaders({})));
}

const fetchAdminAgentProfileServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchAdminAgentProfile(data.id);
  });

export async function fetchAdminAgentProfile(options: { data: { id: string } }) {
  return callStaffServerFn(async () =>
    fetchAdminAgentProfileServer(await withStaffAuthHeaders(options)),
  );
}

const saveAdminAgentProfileServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminAgentProfileMutationInput) => adminAgentProfileSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminAgentProfile(data, staff);
  });

export async function saveAdminAgentProfile(options: { data: AdminAgentProfileMutationInput }) {
  return callStaffServerFn(async () =>
    saveAdminAgentProfileServer(await withStaffAuthHeaders(options)),
  );
}

const STALE_SERVER_FN_RELOAD_KEY = "earnest-admin-stale-server-fn-reloaded";

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

function errorStatus(error: unknown) {
  if (!error || typeof error !== "object") return null;
  const status = (error as { status?: unknown }).status;
  if (typeof status === "number") return status;
  if (typeof status === "string") {
    const parsed = Number(status);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isStaffAuthorizationError(error: unknown) {
  const status = errorStatus(error);
  return status === 401 || status === 403;
}

function isStaleServerFunctionError(error: unknown) {
  // A ServerFnResponseError means the request reached a real handler, which
  // explicitly threw a Response -- by construction that can never be the "this
  // function ID no longer exists on the server" condition this heuristic exists
  // to detect. Excluding it up front keeps a legitimate in-app 404 (e.g. "Staff
  // member not found.") from forcing a page reload once callStaffServerFn starts
  // surfacing those Responses as thrown errors instead of silently resolving.
  if (error instanceof ServerFnResponseError) return false;
  const message = errorMessage(error);
  const status = errorStatus(error);
  if (status === 404 || status === 410) return true;
  if (status === 401 || status === 403) return false;
  return message === "HTTPError" && (status === null || status >= 500);
}

function storageFlagIsSet() {
  try {
    return window.sessionStorage.getItem(STALE_SERVER_FN_RELOAD_KEY) === "1";
  } catch {
    return true;
  }
}

function setStorageFlag() {
  try {
    window.sessionStorage.setItem(STALE_SERVER_FN_RELOAD_KEY, "1");
  } catch {
    return;
  }
}

function clearStorageFlag() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STALE_SERVER_FN_RELOAD_KEY);
  } catch {
    return;
  }
}

function reloadOnStaleServerFunction(error: unknown) {
  if (typeof window === "undefined" || !isStaleServerFunctionError(error)) return;
  if (storageFlagIsSet()) return;
  setStorageFlag();
  window.location.reload();
}

async function callStaffServerFn<T>(call: () => Promise<T>) {
  try {
    // TanStack Start RESOLVES rather than rejects when a server function
    // handler throws a Response (see server-fn-response.ts for the traced
    // mechanism). Without this unwrap, every 401/403/404/409 thrown by
    // requireStaff or the admin-data.server.ts handlers arrives here as a
    // successfully "resolved" Response object -- not caught below, not
    // detected by isStaffAuthorizationError/isStaleServerFunctionError, and
    // handed to callers as if it were the real result.
    const result = await unwrapServerFnResponse(call());
    clearStorageFlag();
    return result;
  } catch (error) {
    reloadOnStaleServerFunction(error);
    throw error;
  }
}

// A background read must never reload the page under the user, nor clear the reload guard.
async function callStaffServerFnInBackground<T>(call: () => Promise<T>) {
  return unwrapServerFnResponse(call());
}

const fetchAdminOverviewServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.getAdminOverview(staff);
});

export async function fetchAdminOverview() {
  return callStaffServerFn(async () => fetchAdminOverviewServer(await withStaffAuthHeaders()));
}

const fetchAdminAttentionCountsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.getAdminAttentionCounts(staff);
});

export async function fetchAdminAttentionCounts() {
  return callStaffServerFnInBackground(async () =>
    fetchAdminAttentionCountsServer(await withStaffAuthHeaders()),
  );
}

const fetchAdminDailyTasksServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.getAdminDailyTasks(staff);
});

export async function fetchAdminDailyTasks() {
  return callStaffServerFn(async () => fetchAdminDailyTasksServer(await withStaffAuthHeaders()));
}

/** `fetchAdminPage` for a background poll: the same read, but a failure never reloads the page. */
export async function fetchAdminPageInBackground<R extends AdminPageResource>(
  options: {
    data: AdminPageInput & { resource: R };
  },
  isWorkspaceCurrent?: () => boolean,
): Promise<CursorPage<AdminPageRows[R]>> {
  return (await callStaffServerFnInBackground(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => fetchAdminPageServer(prepared),
      isWorkspaceCurrent,
    ),
  )) as CursorPage<AdminPageRows[R]>;
}

const fetchAdminListingsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.listAdminListings({}, staff);
});

export async function fetchAdminListings() {
  return callStaffServerFn(async () => fetchAdminListingsServer(await withStaffAuthHeaders()));
}

const fetchAdminEstateOptionsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.listAdminEstateOptions();
});

export async function fetchAdminEstateOptions() {
  return callStaffServerFn(async () => fetchAdminEstateOptionsServer(await withStaffAuthHeaders()));
}

const fetchAdminDistrictOptionsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.listAdminDistrictOptions();
});

export async function fetchAdminDistrictOptions() {
  return callStaffServerFn(async () =>
    fetchAdminDistrictOptionsServer(await withStaffAuthHeaders()),
  );
}

const fetchAdminPropertyServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.getAdminProperty(data.id, staff);
  });

export async function fetchAdminProperty(options: { data: { id: string } }) {
  return callStaffServerFn(async () =>
    fetchAdminPropertyServer(await withStaffAuthHeaders(options)),
  );
}

const saveAdminPropertyServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminPropertyInput) => adminPropertySchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminProperty(data, staff);
  });

export async function saveAdminProperty(
  options: { data: AdminPropertyInput },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => saveAdminPropertyServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const fetchAdminEstateFaqsServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => adminRowIdSchema.parse(data))
  .handler(async ({ data }) => {
    await requireStaff(["admin", "manager"]);
    return (await import("./admin-estate-faqs.server")).listAdminEstateFaqs(data.id);
  });

export async function fetchAdminEstateFaqs(options: { data: { id: string } }) {
  return callStaffServerFn(async () =>
    fetchAdminEstateFaqsServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminCmsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.listAdminCms();
});

export async function fetchAdminCms() {
  return callStaffServerFn(async () => fetchAdminCmsServer(await withStaffAuthHeaders()));
}

const fetchAdminCmsVideosServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminCmsVideos();
});

export async function fetchAdminCmsVideos() {
  return callStaffServerFn(async () => fetchAdminCmsVideosServer(await withStaffAuthHeaders()));
}

const saveAdminCmsVideoServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminCmsVideoInput) => adminCmsVideoSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminCmsVideo(data, staff);
  });

export async function saveAdminCmsVideo(options: { data: AdminCmsVideoInput }) {
  return callStaffServerFn(async () =>
    saveAdminCmsVideoServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminAiKnowledgeStatusServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminAiKnowledgeStatus(staff);
});

export const fetchAdminAiKnowledgeStatus = async function fetchAdminAiKnowledgeStatus() {
  return callStaffServerFn(async () =>
    fetchAdminAiKnowledgeStatusServer(await withStaffAuthHeaders()),
  );
};

const rebuildAdminAiKnowledgeServer = createServerFn({ method: "POST" }).handler(async () => {
  const staff = await requireStaffPermission(getRequest(), "ai.knowledge.rebuild");
  const data = await import("./admin-data.server");
  return data.rebuildAdminAiKnowledge(staff);
});

export const rebuildAdminAiKnowledge = async function rebuildAdminAiKnowledge() {
  return callStaffServerFn(async () => rebuildAdminAiKnowledgeServer(await withStaffAuthHeaders()));
};

const fetchAdminCrmSegmentsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminCrmSegments(staff);
});

export const fetchAdminCrmSegments = async function fetchAdminCrmSegments() {
  return callStaffServerFn(async () => fetchAdminCrmSegmentsServer(await withStaffAuthHeaders()));
};

const previewAdminCrmSegmentServer = createServerFn({ method: "POST" })
  .inputValidator((data: { prompt: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.previewAdminCrmSegment(data, staff);
  });

export const previewAdminCrmSegment = async function previewAdminCrmSegment(options: {
  data: { prompt: string };
}) {
  return callStaffServerFn(async () =>
    previewAdminCrmSegmentServer(await withStaffAuthHeaders(options)),
  );
};

const saveAdminCrmSegmentServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminCrmSegmentSaveInput) => adminCrmSegmentSaveSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminCrmSegment(data, staff);
  });

export const saveAdminCrmSegment = async function saveAdminCrmSegment(options: {
  data: AdminCrmSegmentSaveInput;
}) {
  return callStaffServerFn(async () =>
    saveAdminCrmSegmentServer(await withStaffAuthHeaders(options)),
  );
};

const materializeAdminCrmSegmentServer = createServerFn({ method: "POST" })
  .inputValidator((data: { segmentId: string }) => adminCrmSegmentIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.materializeAdminCrmSegment(data, staff);
  });

export const materializeAdminCrmSegment = async function materializeAdminCrmSegment(options: {
  data: { segmentId: string };
}) {
  return callStaffServerFn(async () =>
    materializeAdminCrmSegmentServer(await withStaffAuthHeaders(options)),
  );
};

const createAdminAudienceFromSegmentServer = createServerFn({ method: "POST" })
  .inputValidator((data: { segmentId: string }) => adminCrmSegmentIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.createAdminAudienceFromSegment(data, staff);
  });

export const createAdminAudienceFromSegment =
  async function createAdminAudienceFromSegment(options: { data: { segmentId: string } }) {
    return callStaffServerFn(async () =>
      createAdminAudienceFromSegmentServer(await withStaffAuthHeaders(options)),
    );
  };

const fetchAdminLeadsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.listAdminLeads(staff);
});

export async function fetchAdminLeads() {
  return callStaffServerFn(async () => fetchAdminLeadsServer(await withStaffAuthHeaders()));
}

const fetchAdminConversationsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.listAdminConversations(staff);
});

export async function fetchAdminConversations() {
  return callStaffServerFn(async () => fetchAdminConversationsServer(await withStaffAuthHeaders()));
}

const fetchCommandCenterServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.listCommandCenter(staff);
});

export async function fetchCommandCenter() {
  return callStaffServerFn(async () => fetchCommandCenterServer(await withStaffAuthHeaders()));
}

/** `fetchCommandCenter` for a background poll: a failure never reloads the page. */
export async function fetchCommandCenterInBackground() {
  return callStaffServerFnInBackground(async () =>
    fetchCommandCenterServer(await withStaffAuthHeaders()),
  );
}

const completeAdminLeadActivityServer = createServerFn({ method: "POST" })
  .inputValidator((data: { activity_id: string; lead_id: string }) =>
    completeAdminLeadActivitySchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.completeAdminLeadActivity(data, staff);
  });

const recordConversationFollowUpServer = createServerFn({ method: "POST" })
  .inputValidator((data) => conversationFollowUpSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.recordConversationFollowUp(data, staff);
  });

export async function recordConversationFollowUp(options: {
  data: {
    conversationId: string;
    action: "phone" | "external_whatsapp" | "viewing" | "later" | "manager_help" | "not_needed";
    reason: string | null;
    dueAt: string | null;
  };
}) {
  return callStaffServerFn(async () =>
    recordConversationFollowUpServer(await withStaffAuthHeaders(options)),
  );
}

const undoConversationFollowUpServer = createServerFn({ method: "POST" })
  .inputValidator((data: { conversationId: string }) => undoConversationFollowUpSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.undoConversationFollowUp(data, staff);
  });

export async function undoConversationFollowUp(options: { data: { conversationId: string } }) {
  return callStaffServerFn(async () =>
    undoConversationFollowUpServer(await withStaffAuthHeaders(options)),
  );
}

const fetchManagerExceptionCountsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager"]);
  const adminData = await import("./admin-data.server");
  return adminData.getManagerExceptionCounts(staff);
});

export async function fetchManagerExceptionCounts() {
  return callStaffServerFn(async () =>
    fetchManagerExceptionCountsServer(await withStaffAuthHeaders()),
  );
}

const recordPrivateFollowUpBatchServer = createServerFn({ method: "POST" })
  .inputValidator((data) => conversationFollowUpBatchSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.recordPrivateFollowUpBatch(data, staff);
  });

export async function recordPrivateFollowUpBatch(options: { data: { conversationIds: string[] } }) {
  return callStaffServerFn(async () =>
    recordPrivateFollowUpBatchServer(await withStaffAuthHeaders(options)),
  );
}

const undoPrivateFollowUpBatchServer = createServerFn({ method: "POST" })
  .inputValidator((data) => conversationFollowUpBatchSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.undoPrivateFollowUpBatch(data, staff);
  });

export async function undoPrivateFollowUpBatch(options: { data: { conversationIds: string[] } }) {
  return callStaffServerFn(async () =>
    undoPrivateFollowUpBatchServer(await withStaffAuthHeaders(options)),
  );
}

const fetchShareResultsServer = createServerFn({ method: "GET" })
  .inputValidator((data: { period: string }) =>
    z
      .object({ period: z.enum(SHARE_RESULTS_PERIODS) })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.getShareResults(data.period, staff);
  });

export async function fetchShareResults(options: { data: { period: ShareResultsPeriod } }) {
  return callStaffServerFn(async () =>
    fetchShareResultsServer(await withStaffAuthHeaders(options)),
  );
}

const fetchShareAdoptionBoardServer = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => parseAnalyticsDateRange(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const server = await import("../analytics/share-adoption.server");
    return server.getShareAdoptionBoard(data, staff);
  });

export async function fetchShareAdoptionBoard(
  range: AnalyticsDateRange,
): Promise<ShareAdoptionBoardData> {
  return callStaffServerFn(async () =>
    fetchShareAdoptionBoardServer(await withStaffAuthHeaders({ data: range })),
  );
}

const fetchMySalesResultsServer = createServerFn({ method: "GET" })
  .inputValidator((data: { period: string }) =>
    z
      .object({ period: z.enum(SHARE_RESULTS_PERIODS) })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.getMySalesResults(data.period, staff);
  });

export async function fetchMySalesResults(options: {
  data: { period: ShareResultsPeriod };
}): Promise<SalesResultsData> {
  return callStaffServerFn(async () =>
    fetchMySalesResultsServer(await withStaffAuthHeaders(options)),
  );
}

const fetchMyPrivateFollowUpsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["agent"]);
  const adminData = await import("./admin-data.server");
  return adminData.getMyPrivateFollowUps(staff);
});

export async function fetchMyPrivateFollowUps(): Promise<PrivateFollowUpRow[]> {
  return callStaffServerFn(async () => fetchMyPrivateFollowUpsServer(await withStaffAuthHeaders()));
}

const completePrivateFollowUpServer = createServerFn({ method: "POST" })
  .inputValidator((data: { lead_id: string }) => privateFollowUpCompleteSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.completePrivateFollowUp(data, staff);
  });

export async function completePrivateFollowUp(
  options: { data: { lead_id: string } },
  isCurrent?: () => boolean,
): Promise<PrivateFollowUpCompleteResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => completePrivateFollowUpServer(prepared),
      isCurrent,
    ),
  );
}

const reschedulePrivateFollowUpServer = createServerFn({ method: "POST" })
  .inputValidator((data: { lead_id: string; due_at: string }) =>
    privateFollowUpRescheduleSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.reschedulePrivateFollowUp(data, staff);
  });

export async function reschedulePrivateFollowUp(
  options: { data: { lead_id: string; due_at: string } },
  isCurrent?: () => boolean,
): Promise<PrivateFollowUpScheduleResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => reschedulePrivateFollowUpServer(prepared),
      isCurrent,
    ),
  );
}

const fetchMyPrivateEnquiryRequestsServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["agent"]);
  const adminData = await import("./admin-data.server");
  return adminData.getMyPrivateEnquiryRequests(staff);
});

export async function fetchMyPrivateEnquiryRequests(): Promise<MyPrivateRequestRow[]> {
  return callStaffServerFn(async () =>
    fetchMyPrivateEnquiryRequestsServer(await withStaffAuthHeaders()),
  );
}

const fetchPrivateEnquiryReviewServer = createServerFn({ method: "GET" })
  .inputValidator((data: { q?: string } | undefined) =>
    z
      .object({ q: z.string().trim().max(80).optional() })
      .strict()
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.getPrivateEnquiryReview(staff, data);
  });

export async function fetchPrivateEnquiryReview(
  options: { data?: { q?: string } } = {},
): Promise<PrivateEnquiryReviewData> {
  return callStaffServerFn(async () =>
    fetchPrivateEnquiryReviewServer(await withStaffAuthHeaders({ data: options.data ?? {} })),
  );
}

const requestPrivateEnquiryHandoffServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateHandoffRequestInput) => privateHandoffRequestSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.requestPrivateEnquiryHandoff(data, staff);
  });

export async function requestPrivateEnquiryHandoff(
  options: { data: PrivateHandoffRequestInput },
  isCurrent?: () => boolean,
): Promise<PrivateHandoffRequestResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => requestPrivateEnquiryHandoffServer(prepared),
      isCurrent,
    ),
  );
}

const requestPrivateEnquiryCorrectionServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateCorrectionRequestInput) =>
    privateCorrectionRequestSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.requestPrivateEnquiryCorrection(data, staff);
  });

export async function requestPrivateEnquiryCorrection(
  options: { data: PrivateCorrectionRequestInput },
  isCurrent?: () => boolean,
): Promise<PrivateMutationResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => requestPrivateEnquiryCorrectionServer(prepared),
      isCurrent,
    ),
  );
}

const resolvePrivateEnquiryRequestServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateRequestDecisionInput) => privateRequestDecisionSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.resolvePrivateEnquiryRequest(data, staff);
  });

export async function resolvePrivateEnquiryRequest(
  options: { data: PrivateRequestDecisionInput },
  isCurrent?: () => boolean,
): Promise<PrivateMutationResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => resolvePrivateEnquiryRequestServer(prepared),
      isCurrent,
    ),
  );
}

const correctPrivateEnquiryRecordServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateDirectCorrectionInput) => privateDirectCorrectionSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.correctPrivateEnquiryRecord(data, staff);
  });

export async function correctPrivateEnquiryRecord(
  options: { data: PrivateDirectCorrectionInput },
  isCurrent?: () => boolean,
): Promise<PrivateMutationResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => correctPrivateEnquiryRecordServer(prepared),
      isCurrent,
    ),
  );
}

const voidPrivateEnquiryRecordServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateVoidInput) => privateVoidSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.voidPrivateEnquiryRecord(data, staff);
  });

export async function voidPrivateEnquiryRecord(
  options: { data: PrivateVoidInput },
  isCurrent?: () => boolean,
): Promise<PrivateMutationResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => voidPrivateEnquiryRecordServer(prepared),
      isCurrent,
    ),
  );
}

export async function completeAdminLeadActivity(options: {
  data: { activity_id: string; lead_id: string };
}) {
  return callStaffServerFn(async () =>
    completeAdminLeadActivityServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminCampaignsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.listAdminCampaigns();
});

export async function fetchAdminCampaigns() {
  return callStaffServerFn(async () => fetchAdminCampaignsServer(await withStaffAuthHeaders()));
}

const websiteInquirySchema = z
  .object({
    submissionId: z.string().uuid(),
    name: z.string().trim().min(1).max(120),
    // Mirrors the identical client-side constraint in contact.tsx and
    // property.$listingNo.tsx. The server previously accepted any string up to
    // 30 chars, including one with no digits at all -- weaker than the form it
    // backs, and enough to write junk crm_contacts rows straight past both
    // forms via a direct server-fn call.
    phone: z
      .string()
      .trim()
      .min(8)
      .max(30)
      .regex(/^[\d+\-\s()]+$/),
    email: z.string().trim().max(254).email().optional().or(z.literal("")),
    message: z.string().trim().max(2000).optional().or(z.literal("")),
    // C-15: a listing reference can never fail the enquiry. Any bad value becomes undefined
    // here; createWebsiteInquiry keeps only a valid number and a UUID.
    listingNo: z.string().max(80).optional().catch(undefined),
    property_id: z.string().max(80).optional().catch(undefined),
    // The correspondent agent the visitor picked. Shape-checked here and validated against
    // property_agents in SQL; a bad value can never fail the enquiry.
    agentId: z.string().max(80).optional().catch(undefined),
    shared_agent_id: z.string().uuid().optional().catch(undefined),
    share_channel: z
      .enum(["copy", "whatsapp", "native", "poster", "shortlist", "hub"])
      .optional()
      .catch(undefined),
    // Optional estate context: a form or link that names an estate but no unit is an
    // estate enquiry (Willy's 只講屋苑 case). Checked against estate-registry in the
    // handler; an unknown slug is dropped, so it can never fail the enquiry.
    estateSlug: z.string().max(80).optional().catch(undefined),
    consentWhatsapp: z.boolean().default(false),
    // Invisible honeypot: any type or length is accepted, so it can never fail a submission.
    website: z.unknown().optional(),
  })
  // Public, untrusted path: no free-form agent assignment is accepted -- only the id of an
  // agent that property_agents lists for this property survives (see website-inquiry.js).
  .strip();

export type WebsiteInquiryInput = Omit<z.infer<typeof websiteInquirySchema>, "submissionId">;

// Public, unauthenticated write path -- the only server fn in this file with no
// requireStaff() gate. Every submission inserts a crm_contacts row, a crm_leads
// row and an inquiries row, so without a limit a single client can flood the
// CRM (and the agents' lead queue) as fast as it can POST.
const WEBSITE_INQUIRY_RATE_LIMIT_PER_IP = 5;
const WEBSITE_INQUIRY_RATE_LIMIT_PER_IP_PHONE = 3;
const WEBSITE_INQUIRY_RATE_WINDOW_SECONDS = 60;

const createWebsiteInquiryServer = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => websiteInquirySchema.parse(data))
  .handler(async ({ data }) => {
    const { clientIpFromRequest, enforceRateLimit } = await import("@/lib/ratelimit.server");
    const request = getRequest();
    const clientIp = clientIpFromRequest(request);

    await enforceRateLimit({
      key: `website-inquiry:ip:${clientIp}`,
      limit: WEBSITE_INQUIRY_RATE_LIMIT_PER_IP,
      windowSeconds: WEBSITE_INQUIRY_RATE_WINDOW_SECONDS,
    });

    // Scoped to (ip, phone), NOT to phone alone. A global per-phone bucket is a
    // weapon: anyone could burn a stranger's quota and lock that specific
    // person out of the contact form, from any IP, indefinitely. Pairing it
    // with the IP still stops one client hammering a single number while
    // leaving a real customer on a different connection unaffected. Skipped
    // entirely when the phone has no digits, so those submissions do not all
    // collapse into one shared bucket and block each other.
    const phoneDigits = data.phone.replace(/\D/g, "");
    if (phoneDigits) {
      await enforceRateLimit({
        key: `website-inquiry:ip-phone:${clientIp}:${phoneDigits}`,
        limit: WEBSITE_INQUIRY_RATE_LIMIT_PER_IP_PHONE,
        windowSeconds: WEBSITE_INQUIRY_RATE_WINDOW_SECONDS,
      });
    }

    // Flag, never drop: a filled honeypot still saves, alerts and returns the normal result.
    const { website, ...fields } = data;
    const suspectedBot = isHoneypotFilled(website);
    const adminData = await import("./admin-data.server");
    return adminData.createWebsiteInquiry({ ...fields, suspectedBot });
  });

// /listings' zero-results notify-me form. The filter payload is the
// validated /listings search-params object, spread as-is by the caller --
// bounded below so an unauthenticated caller can't attach an arbitrarily
// large JSON blob to a row.
export async function createWebsiteInquiry(options: { data: WebsiteInquiryInput }) {
  const { submitWithInquiryIdentity } = await import("../inquiry-submission");
  const result = await submitWithInquiryIdentity(options.data, (data) =>
    createWebsiteInquiryServer({ data }),
  );
  if (result.id && typeof window !== "undefined") {
    try {
      const { trackInquiryConversion } = await import("../analytics/events");
      trackInquiryConversion(result.id);
    } catch {
      /* Measurement cannot suppress a persisted enquiry's success UI. */
    }
  }
  return result;
}
const listingAlertFiltersSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => JSON.stringify(value).length <= 2000, {
    message: "Filter payload too large",
  });

const listingAlertUtmSchema = z
  .record(z.string(), z.string().max(200))
  .refine((value) => Object.keys(value).length <= 10, {
    message: "Too many UTM parameters",
  });

const listingAlertSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    // Mirrors websiteInquirySchema's phone constraint above -- same regex,
    // same bounds, so both public forms reject the same malformed input.
    phone: z
      .string()
      .trim()
      .min(8)
      .max(30)
      .regex(/^[\d+\-\s()]+$/),
    email: z.string().trim().max(254).email().optional().or(z.literal("")),
    filters: listingAlertFiltersSchema.default({}),
    // Never preselected client-side (see listings.tsx) and never optional
    // here: a submission with consent !== true fails validation rather than
    // silently persisting with no evidence consent was ever given.
    consent: z.literal(true),
    utm: listingAlertUtmSchema.default({}),
    // Invisible honeypot: any type or length is accepted, so it can never fail a submission.
    website: z.unknown().optional(),
  })
  // Public, untrusted path: strip anything else, including a caller-supplied
  // consent_text/consent_version -- those are always the server's own
  // constants (see admin-data.server.ts's createListingAlert).
  .strip();

export type ListingAlertInput = z.infer<typeof listingAlertSchema>;

// Same profile as WEBSITE_INQUIRY_RATE_LIMIT_PER_IP above: an unauthenticated
// public path that inserts exactly one row per submission. Reuses those
// exact numbers rather than inventing new ones with no traffic data to tune
// against.
const LISTING_ALERT_RATE_LIMIT_PER_IP = 5;
const LISTING_ALERT_RATE_LIMIT_PER_IP_PHONE = 3;
const LISTING_ALERT_RATE_WINDOW_SECONDS = 60;

export const createListingAlert = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => listingAlertSchema.parse(data))
  .handler(async ({ data }) => {
    const { clientIpFromRequest, enforceRateLimit } = await import("@/lib/ratelimit.server");
    const request = getRequest();
    const clientIp = clientIpFromRequest(request);

    await enforceRateLimit({
      key: `listing-alert:ip:${clientIp}`,
      limit: LISTING_ALERT_RATE_LIMIT_PER_IP,
      windowSeconds: LISTING_ALERT_RATE_WINDOW_SECONDS,
    });

    const phoneDigits = data.phone.replace(/\D/g, "");
    if (phoneDigits) {
      await enforceRateLimit({
        key: `listing-alert:ip-phone:${clientIp}:${phoneDigits}`,
        limit: LISTING_ALERT_RATE_LIMIT_PER_IP_PHONE,
        windowSeconds: LISTING_ALERT_RATE_WINDOW_SECONDS,
      });
    }

    const { website, ...fields } = data;
    const suspectedBot = isHoneypotFilled(website);
    const adminData = await import("./admin-data.server");
    return adminData.createListingAlert({ ...fields, suspectedBot });
  });

// OwnerValuationPanel's structured form, offered ALONGSIDE its existing
// WhatsApp deep-link (not replacing it). Filters through to a dedicated
// `valuation_leads` table (see valuation-leads.js), not crm_contacts/
// inquiries -- same reasoning as listingAlertSchema above.
const valuationLeadUtmSchema = z
  .record(z.string(), z.string().max(200))
  .refine((value) => Object.keys(value).length <= 10, {
    message: "Too many UTM parameters",
  });

const valuationLeadSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    // Mirrors websiteInquirySchema/listingAlertSchema's phone constraint --
    // same regex, same bounds, so every public form on this site rejects the
    // same malformed input.
    phone: z
      .string()
      .trim()
      .min(8)
      .max(30)
      .regex(/^[\d+\-\s()]+$/),
    email: z.string().trim().max(254).email().optional().or(z.literal("")),
    propertyAddress: z.string().trim().min(1).max(300),
    // Only ever set when OwnerValuationPanel is rendered on a known estate
    // page (estate.$slug.tsx passes its own already-loaded estate.id) --
    // never guessed from propertyAddress's free text.
    estateId: z.string().trim().uuid().optional(),
    notes: z.string().trim().max(1000).optional().or(z.literal("")),
    // Never preselected client-side (see OwnerValuationPanel.tsx) and never
    // optional here: a submission with consent !== true fails validation
    // rather than silently persisting with no evidence consent was ever
    // given.
    consent: z.literal(true),
    utm: valuationLeadUtmSchema.default({}),
    // Invisible honeypot: any type or length is accepted, so it can never fail a submission.
    website: z.unknown().optional(),
  })
  // Public, untrusted path: strip anything else, including a caller-supplied
  // consentText/consentVersion/consentedAt -- those are always the server's
  // own values (see admin-data.server.ts's createValuationLead).
  .strip();

export type ValuationLeadInput = z.infer<typeof valuationLeadSchema>;

// Same profile as LISTING_ALERT_RATE_LIMIT_PER_IP above: an unauthenticated
// public path that inserts exactly one row per submission.
const VALUATION_LEAD_RATE_LIMIT_PER_IP = 5;
const VALUATION_LEAD_RATE_LIMIT_PER_IP_PHONE = 3;
const VALUATION_LEAD_RATE_WINDOW_SECONDS = 60;

export const createValuationLead = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => valuationLeadSchema.parse(data))
  .handler(async ({ data }) => {
    const { clientIpFromRequest, enforceRateLimit } = await import("@/lib/ratelimit.server");
    const request = getRequest();
    const clientIp = clientIpFromRequest(request);

    await enforceRateLimit({
      key: `valuation-lead:ip:${clientIp}`,
      limit: VALUATION_LEAD_RATE_LIMIT_PER_IP,
      windowSeconds: VALUATION_LEAD_RATE_WINDOW_SECONDS,
    });

    const phoneDigits = data.phone.replace(/\D/g, "");
    if (phoneDigits) {
      await enforceRateLimit({
        key: `valuation-lead:ip-phone:${clientIp}:${phoneDigits}`,
        limit: VALUATION_LEAD_RATE_LIMIT_PER_IP_PHONE,
        windowSeconds: VALUATION_LEAD_RATE_WINDOW_SECONDS,
      });
    }

    const { website, ...fields } = data;
    const suspectedBot = isHoneypotFilled(website);
    const adminData = await import("./admin-data.server");
    return adminData.createValuationLead({ ...fields, suspectedBot });
  });

const updateAdminInquiryStatusServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; status: string }) =>
    updateAdminInquiryStatusSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.updateInquiryStatus(data.id, data.status, staff);
  });

export async function updateAdminInquiryStatus(options: { data: { id: string; status: string } }) {
  return callStaffServerFn(async () =>
    updateAdminInquiryStatusServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminAgentsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminAgents();
});

export async function fetchAdminAgents() {
  return callStaffServerFn(async () => fetchAdminAgentsServer(await withStaffAuthHeaders()));
}

const fetchAgentShareLinkContextServer = createServerFn({ method: "GET" }).handler(async () => {
  const staff = await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.fetchAgentShareLinkContext(staff);
});

/**
 * Share-link identities for the signed-in staff member. Read-only and scoped to
 * the caller: the server resolves `me` from the verified JWT's staff row, so the
 * client never names the agent it wants to be branded as.
 */
export async function fetchAgentShareLinkContext(): Promise<AgentShareLinkContext> {
  return callStaffServerFn(async () =>
    fetchAgentShareLinkContextServer(await withStaffAuthHeaders()),
  );
}

const fetchAdminWoztellStatusServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager", "agent"]);
  const woztell = await import("../woztell/woztell.server");
  return { woztellEnabled: woztell.woztellEnabled() };
});

export async function fetchAdminWoztellStatus() {
  return callStaffServerFn(async () =>
    fetchAdminWoztellStatusServer(await withStaffAuthHeaders({})),
  );
}

const saveAdminFaqServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminFaqInput) => adminFaqSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminFaq(data, staff);
  });

export async function saveAdminFaq(options: { data: AdminFaqInput }) {
  return callStaffServerFn(async () => saveAdminFaqServer(await withStaffAuthHeaders(options)));
}

const deleteAdminFaqServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => adminRowIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.deleteAdminFaq(data.id, staff);
  });

export async function deleteAdminFaq(options: { data: { id: string } }) {
  return callStaffServerFn(async () => deleteAdminFaqServer(await withStaffAuthHeaders(options)));
}

const restoreAdminFaqServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => adminRowIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.restoreAdminFaq(data.id, staff);
  });

export async function restoreAdminFaq(options: { data: { id: string } }) {
  return callStaffServerFn(async () => restoreAdminFaqServer(await withStaffAuthHeaders(options)));
}

const checkAdminFaqConflictsServer = createServerFn({ method: "POST" })
  .inputValidator((data: { keys: Array<{ scope: string; question: string }> }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.checkAdminFaqConflicts(data.keys, staff);
  });

export async function checkAdminFaqConflicts(options: {
  data: { keys: Array<{ scope: string; question: string }> };
}) {
  return callStaffServerFn(async () =>
    checkAdminFaqConflictsServer(await withStaffAuthHeaders(options)),
  );
}

const bulkUpdateAdminLeadsServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      ids: string[];
      stage?: string;
      assigned_agent_id?: string | null;
      assignAgent?: boolean;
    }) => bulkUpdateAdminLeadsSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.bulkUpdateAdminLeads(data, staff);
  });

export async function bulkUpdateAdminLeads(options: {
  data: {
    ids: string[];
    stage?: string;
    assigned_agent_id?: string | null;
    assignAgent?: boolean;
  };
}) {
  return callStaffServerFn(async () =>
    bulkUpdateAdminLeadsServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminMediaAssetsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminMediaAssets();
});

export async function fetchAdminMediaAssets() {
  return callStaffServerFn(async () => fetchAdminMediaAssetsServer(await withStaffAuthHeaders()));
}

const updateAdminMediaAssetServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { id: string; alt_text: string | null; owner_type: string; owner_id: string | null }) =>
      adminMediaAssetUpdateSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaffPermission(getRequest(), "cms.publish");
    const adminData = await import("./admin-data.server");
    return adminData.updateAdminMediaAsset(data, staff);
  });

export async function updateAdminMediaAsset(options: {
  data: { id: string; alt_text: string | null; owner_type: string; owner_id: string | null };
}) {
  return callStaffServerFn(async () =>
    updateAdminMediaAssetServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminListingsFilteredServer = createServerFn({ method: "GET" })
  .inputValidator((data: AdminListingFiltersInput) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.listAdminListings(data, staff);
  });

export async function fetchAdminListingsFiltered(options: { data: AdminListingFiltersInput }) {
  return callStaffServerFn(async () =>
    fetchAdminListingsFilteredServer(await withStaffAuthHeaders(options)),
  );
}

const updateAdminPropertyStatusServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; status: AdminPropertyInput["status"] }) =>
    adminPropertyStatusSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.updateAdminPropertyStatus(data.id, data.status, staff);
  });

export async function updateAdminPropertyStatus(options: {
  data: { id: string; status: AdminPropertyInput["status"] };
}) {
  return callStaffServerFn(async () =>
    updateAdminPropertyStatusServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminTransactionsFilteredServer = createServerFn({ method: "GET" })
  .inputValidator((data: AdminTransactionFiltersInput) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.listAdminTransactions(data, staff);
  });

export async function fetchAdminTransactionsFiltered(options: {
  data: AdminTransactionFiltersInput;
}) {
  return callStaffServerFn(async () =>
    fetchAdminTransactionsFilteredServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminTransactionServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.getAdminTransaction(data.id, staff);
  });

export async function fetchAdminTransaction(options: { data: { id: string } }) {
  return callStaffServerFn(async () =>
    fetchAdminTransactionServer(await withStaffAuthHeaders(options)),
  );
}

const saveAdminTransactionServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminTransactionInput) => adminTransactionSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminTransaction(data, staff);
  });

export async function saveAdminTransaction(options: { data: AdminTransactionInput }) {
  return callStaffServerFn(async () =>
    saveAdminTransactionServer(await withStaffAuthHeaders(options)),
  );
}

const transactionPerformanceInputSchema = z
  .object({
    transactionId: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    leadId: z.string().uuid().nullable(),
    publicListingNo: z.string().trim().min(1).max(120).nullable(),
    dealType: z.enum(["sale", "rent"]),
    confirmedAt: z.string().datetime().nullable(),
    commissionReceivable: z
      .string()
      .regex(/^(?:0|[1-9]\\d{0,13})(?:\\.\\d{1,2})?$/)
      .nullable(),
    commissionReceived: z
      .string()
      .regex(/^(?:0|[1-9]\\d{0,13})(?:\\.\\d{1,2})?$/)
      .nullable(),
    credits: z
      .array(
        z
          .object({
            staffId: z.string().uuid(),
            branchIdAtClose: z.string().uuid().nullable(),
            shareBps: z.number().int().min(1).max(10000),
          })
          .strict(),
      )
      .max(20),
    attributionStatus: z.enum([
      "draft",
      "verified_attributed",
      "verified_unattributed",
      "cancelled",
    ]),
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

const fetchTransactionPerformanceServer = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z.object({ transactionId: z.string().uuid() }).strict().parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const performance = await import("./transaction-performance.server");
    return performance.getTransactionPerformance(data.transactionId, staff);
  });

export async function fetchTransactionPerformance(options: { data: { transactionId: string } }) {
  return callStaffServerFn(async () =>
    fetchTransactionPerformanceServer(await withStaffAuthHeaders(options)),
  );
}

const saveTransactionPerformanceServer = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => transactionPerformanceInputSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const performance = await import("./transaction-performance.server");
    return performance.saveTransactionPerformance(data, staff);
  });

export async function saveTransactionPerformance(options: { data: TransactionPerformanceInput }) {
  return callStaffServerFn(async () =>
    saveTransactionPerformanceServer(await withStaffAuthHeaders(options)),
  );
}

const searchTransactionAttributionOptionsServer = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z
      .object({
        kind: z.enum(["staff", "lead", "listing"]),
        q: z.string().trim().min(1).max(80),
        dealType: z.enum(["sale", "rent"]).optional(),
      })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const performance = await import("./transaction-performance.server");
    return performance.searchTransactionAttributionOptions(data, staff);
  });

export async function searchTransactionAttributionOptions(options: {
  data: { kind: "staff" | "lead" | "listing"; q: string; dealType?: "sale" | "rent" };
}) {
  return callStaffServerFn(async () =>
    searchTransactionAttributionOptionsServer(await withStaffAuthHeaders(options)),
  );
}

const fetchAdminLeadServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchAdminLead(data.id, staff);
  });

export async function fetchAdminLead(options: { data: { id: string } }) {
  return callStaffServerFn(async () => fetchAdminLeadServer(await withStaffAuthHeaders(options)));
}

const fetchAdminLeadAiProfileServer = createServerFn({ method: "GET" })
  .inputValidator((data: { leadId: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchAdminLeadAiProfile(data, staff);
  });

export const fetchAdminLeadAiProfile = async function fetchAdminLeadAiProfile(options: {
  data: { leadId: string };
}) {
  return callStaffServerFn(async () =>
    fetchAdminLeadAiProfileServer(await withStaffAuthHeaders(options)),
  );
};

const analyzeAdminLeadAiProfileServer = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({ leadId: z.string().uuid(), requestId: z.string().uuid().optional() })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.analyzeAdminLeadAiProfile(data, staff);
  });

export const analyzeAdminLeadAiProfile = async function analyzeAdminLeadAiProfile(options: {
  data: { leadId: string; requestId?: string };
}) {
  return callStaffServerFn(async () =>
    analyzeAdminLeadAiProfileServer(await withStaffAuthHeaders(options)),
  );
};

const approveAdminAiTagServer = createServerFn({ method: "POST" })
  .inputValidator((data: { tagId: string }) => adminAiTagDecisionSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.approveAdminAiTag(data, staff);
  });

export const approveAdminAiTag = async function approveAdminAiTag(options: {
  data: { tagId: string };
}) {
  return callStaffServerFn(async () =>
    approveAdminAiTagServer(await withStaffAuthHeaders(options)),
  );
};

const rejectAdminAiTagServer = createServerFn({ method: "POST" })
  .inputValidator((data: { tagId: string }) => adminAiTagDecisionSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.rejectAdminAiTag(data, staff);
  });

export const rejectAdminAiTag = async function rejectAdminAiTag(options: {
  data: { tagId: string };
}) {
  return callStaffServerFn(async () => rejectAdminAiTagServer(await withStaffAuthHeaders(options)));
};

const updateAdminLeadServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminLeadUpdateInput) => adminLeadUpdateSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.updateAdminLead(data, staff);
  });

export async function updateAdminLead(options: {
  data: AdminLeadUpdateInput;
}): Promise<import("./admin-data.types").AdminLeadUpdateResult> {
  return callStaffServerFn(async () => updateAdminLeadServer(await withStaffAuthHeaders(options)));
}

// Marking a lead as spam/test hides it from 客戶查詢 and closes it, so it is limited to the
// roles that see every lead; an agent could otherwise hide their own backlog.
const markAdminLeadQualityServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { id: string; quality: "spam" | "test" | null; expected_version: string }) =>
      markAdminLeadQualitySchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.markAdminLeadQuality(data, staff);
  });

export async function markAdminLeadQuality(options: {
  data: { id: string; quality: "spam" | "test" | null; expected_version: string };
}) {
  return callStaffServerFn(async () =>
    markAdminLeadQualityServer(await withStaffAuthHeaders(options)),
  );
}

const createAdminLeadActivityServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminLeadActivityInput) => adminLeadActivitySchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.createAdminLeadActivity(data, staff);
  });

export async function createAdminLeadActivity(
  options: { data: AdminLeadActivityInput },
  isCurrent?: () => boolean,
) {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => createAdminLeadActivityServer(prepared),
      isCurrent,
    ),
  );
}

const recordPrivateEnquiryServer = createServerFn({ method: "POST" })
  .inputValidator((data: PrivateEnquiryInput) => privateEnquirySchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.recordPrivateEnquiry(data, staff);
  });

export async function recordPrivateEnquiry(
  options: { data: PrivateEnquiryInput },
  isCurrent?: () => boolean,
): Promise<PrivateEnquiryResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => recordPrivateEnquiryServer(prepared),
      isCurrent,
    ),
  );
}

const searchPrivateListingOptionsServer = createServerFn({ method: "GET" })
  .inputValidator((data: { query: string }) => privateListingSearchSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.searchPrivateEnquiryListings(data, staff);
  });

export async function searchPrivateListingOptions(
  options: { data: { query: string } },
  isCurrent?: () => boolean,
): Promise<PrivateListingOption[]> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => searchPrivateListingOptionsServer(prepared),
      isCurrent,
    ),
  );
}

const recordAdminLeadViewingServer = createServerFn({ method: "POST" })
  .inputValidator((data: { lead_id: string }) => adminLeadViewingSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.recordAdminLeadViewing(data, staff);
  });

export async function recordAdminLeadViewing(
  options: {
    data: { lead_id: string };
  },
  isCurrent?: () => boolean,
): Promise<AdminLeadViewingResult> {
  return callStaffServerFn(() =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => recordAdminLeadViewingServer(prepared),
      isCurrent,
    ),
  );
}

const fetchAdminConversationServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string; includeMessages?: boolean }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchAdminConversation(data.id, staff, data.includeMessages ?? true);
  });

export async function fetchAdminConversation(
  options: {
    data: { id: string; includeMessages?: boolean };
  },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => fetchAdminConversationServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const fetchAdminConversationAiAssistServer = createServerFn({ method: "GET" })
  .inputValidator((data: { conversationId: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchAdminConversationAiAssist(data, staff);
  });

export const fetchAdminConversationAiAssist =
  async function fetchAdminConversationAiAssist(options: {
    data: { conversationId: string };
  }): Promise<AdminConversationAiAssist> {
    return callStaffServerFn(async () =>
      fetchAdminConversationAiAssistServer(await withStaffAuthHeaders(options)),
    );
  };

const updateAdminConversationServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminConversationUpdateInput) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["open", "pending", "closed"]),
        assigned_agent_id: z.string().uuid().nullable(),
      })
      .strict()
      .parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.updateAdminConversation(data, staff);
  });

export async function updateAdminConversation(
  options: { data: AdminConversationUpdateInput },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => updateAdminConversationServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

// Retained for stale clients only. The server returns evidence-workflow guidance and writes nothing.
const clearContactWhatsappOptOutServer = createServerFn({ method: "POST" })
  .inputValidator((data: { contactId: string; reason: string }) =>
    clearContactWhatsappOptOutSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.clearContactWhatsappOptOut(data, staff);
  });

export async function clearContactWhatsappOptOut(options: {
  data: { contactId: string; reason: string };
}) {
  return callStaffServerFn(async () =>
    clearContactWhatsappOptOutServer(await withStaffAuthHeaders(options)),
  );
}

const setWhatsappMarketingConsentServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      contactId: string;
      optedIn: boolean;
      evidenceSource: "written_confirmation" | "recorded_call" | "customer_opt_out";
      evidenceRef: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    return (await import("./whatsapp-consent.server")).setWhatsappMarketingConsent(data, staff);
  });

export async function setWhatsappMarketingConsent(options: {
  data: {
    contactId: string;
    optedIn: boolean;
    evidenceSource: "written_confirmation" | "recorded_call" | "customer_opt_out";
    evidenceRef: string;
  };
}) {
  return callStaffServerFn(async () =>
    setWhatsappMarketingConsentServer(await withStaffAuthHeaders(options)),
  );
}

// FX-08: a manager clears an accidental (non-D4) opt-out. Evidence is kept and audited.
const clearAccidentalWhatsappOptOutServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { contactId: string; reason: string; expectedOptedOutAt: string | null }) => data,
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    return (await import("./whatsapp-opt-out.server")).clearAccidentalOptOut(data, staff);
  });

export async function clearAccidentalWhatsappOptOut(options: {
  data: { contactId: string; reason: string; expectedOptedOutAt: string | null };
}) {
  return callStaffServerFn(async () =>
    clearAccidentalWhatsappOptOutServer(await withStaffAuthHeaders(options)),
  );
}

// FX-08 owner decision 7: hide a near-miss flag (不是退訂). Audited; never changes consent.
const dismissOptOutNearMissServer = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { conversationId: string; contactId: string; messageId: string; reason?: string }) =>
      data,
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    return (await import("./whatsapp-opt-out-near-miss.server")).dismissOptOutNearMiss(data, staff);
  });

export async function dismissOptOutNearMiss(options: {
  data: { conversationId: string; contactId: string; messageId: string; reason?: string };
}) {
  return callStaffServerFn(async () =>
    dismissOptOutNearMissServer(await withStaffAuthHeaders(options)),
  );
}

// FX-08 / D-02: a manager resolves a real `unknown` send (核對未確認傳送). Audited; releases the
// conversation lock; never sends, queues or resends anything.
type ResolveAdminUnknownOutboundInput = {
  intentId: string;
  conversationId: string;
  outcome: "resolved_sent" | "resolved_not_sent";
  reason: string;
};
const resolveAdminUnknownOutboundServer = createServerFn({ method: "POST" })
  .inputValidator((data: ResolveAdminUnknownOutboundInput) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    return (await import("../woztell/outbound-resolution.server")).resolveUnknownOutbound(
      data,
      staff,
    );
  });

export async function resolveAdminUnknownOutbound(options: {
  data: ResolveAdminUnknownOutboundInput;
}) {
  return callStaffServerFn(async () =>
    resolveAdminUnknownOutboundServer(await withStaffAuthHeaders(options)),
  );
}
export async function fetchAdminOutboundReservation(options: { data: { conversationId: string } }) {
  const request = await withStaffAuthHeaders({});
  const params = new URLSearchParams({ ...options.data, reconciliation: "true" });
  const response = await fetch(`/api/admin/woztell/send?${params}`, {
    method: "GET",
    headers: request.headers,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "OUTBOUND_READ_UNAVAILABLE");
  return payload as {
    ok: true;
    reservation: { blocked: boolean; intent: { id: string; kind: string; state: string } | null };
  };
}

export async function fetchAdminOutboundIntent(options: {
  data: { conversationId: string; requestId: string };
}) {
  const request = await withStaffAuthHeaders({});
  const params = new URLSearchParams(options.data);
  const response = await fetch(`/api/admin/woztell/send?${params}`, {
    method: "GET",
    headers: request.headers,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "OUTBOUND_READ_UNAVAILABLE");
  return payload as { ok: true; intent: { id: string; kind: string; state: string } };
}

export async function sendAdminConversationReply(
  options: {
    data: { conversationId: string; text: string; requestId: string; enquiryId?: string };
  },
  isWorkspaceCurrent?: () => boolean,
) {
  const request = await withStaffAuthHeaders({
    headers: { "Content-Type": "application/json" },
  });
  assertWorkspaceCurrent(isWorkspaceCurrent);
  const response = await fetch("/api/admin/woztell/send", {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(options.data),
  });
  const payload = await response.json().catch(() => null);

  if (payload && typeof payload === "object") {
    return payload as { ok: boolean; error?: string };
  }
  return {
    ok: false,
    error: response.statusText || "WhatsApp reply failed",
  };
}

export async function sendAdminConversationTemplate(
  options: {
    data: { conversationId: string; templateId: string; requestId: string; enquiryId?: string };
  },
  isWorkspaceCurrent?: () => boolean,
) {
  const request = await withStaffAuthHeaders({
    headers: { "Content-Type": "application/json" },
  });
  assertWorkspaceCurrent(isWorkspaceCurrent);
  const response = await fetch("/api/admin/woztell/send-template", {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(options.data),
  });
  const payload = await response.json().catch(() => null);

  if (payload && typeof payload === "object") {
    return payload as { ok: boolean; error?: string };
  }
  return {
    ok: false,
    error: response.statusText || "WhatsApp template send failed",
  };
}

export type WoztellBackfillResult = {
  ok: boolean;
  error?: string;
  hint?: string;
  mode?: "forward" | "backward";
  pages?: number;
  rows?: number;
  ingested?: number;
  duplicates?: number;
  skipped?: number;
  reachedEnd?: boolean;
  nextCursor?: string | null;
};

/**
 * Import WhatsApp history that predates the webhook.
 *
 * A plain fetch rather than a server function for the same reason
 * sendAdminConversationReply is: the route needs the raw Response so a 503
 * (missing WOZTELL_OPEN_API_TOKEN) and a 502 (Woztell rejected us) can be told
 * apart and reported with their own text, instead of collapsing into one
 * generic failure.
 */
export async function runAdminWoztellBackfill(
  options?: {
    data?: { maxPages?: number; after?: string | null; mode?: "forward" | "backward" };
  },
  isWorkspaceCurrent?: () => boolean,
): Promise<WoztellBackfillResult> {
  const request = await withStaffAuthHeaders({
    headers: { "Content-Type": "application/json" },
  });
  assertWorkspaceCurrent(isWorkspaceCurrent);
  const response = await fetch("/api/admin/woztell/backfill", {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(options?.data ?? {}),
  });
  const payload = (await response.json().catch(() => null)) as WoztellBackfillResult | null;

  if (payload && typeof payload === "object") return payload;
  return { ok: false, error: response.statusText || "匯入失敗" };
}

const fetchAdminBlastOptionsServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminBlastOptions();
});

const cancelAdminLeadAiAnalysisServer = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ leadId: z.string().uuid(), runId: z.string().uuid() }).strict().parse(data),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaff(["admin", "manager", "agent"]);
    return (await import("./admin-data.server")).cancelAdminLeadAiAnalysis(data, actor);
  });
export async function cancelAdminLeadAiAnalysis(options: {
  data: { leadId: string; runId: string };
}) {
  return callStaffServerFn(async () =>
    cancelAdminLeadAiAnalysisServer(await withStaffAuthHeaders(options)),
  );
}

export async function fetchAdminBlastOptions() {
  return callStaffServerFn(async () => fetchAdminBlastOptionsServer(await withStaffAuthHeaders()));
}

// Agent role too: matches the WhatsApp inbox's own access level
// (requireStaffAccess(..., ["admin", "manager", "agent"]) on
// /api/admin/woztell/send), unlike fetchAdminBlastOptions which is
// admin/manager-only for campaign authoring.
const fetchAdminWhatsappTemplatesServer = createServerFn({ method: "GET" }).handler(async () => {
  await requireStaff(["admin", "manager", "agent"]);
  const data = await import("./admin-data.server");
  return data.fetchAdminWhatsappTemplates();
});

export async function fetchAdminWhatsappTemplates() {
  return callStaffServerFn(async () =>
    fetchAdminWhatsappTemplatesServer(await withStaffAuthHeaders()),
  );
}

const saveAdminAudienceServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminAudienceInput) => adminAudienceSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminAudience(data, staff);
  });

const deleteAdminAudienceServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => adminRowIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.deleteAdminAudience(data.id, staff);
  });

export async function deleteAdminAudience(
  options: { data: { id: string } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => deleteAdminAudienceServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

export async function saveAdminAudience(
  options: { data: AdminAudienceInput },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => saveAdminAudienceServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const previewAdminAudienceServer = createServerFn({ method: "GET" })
  .inputValidator((data: { audience_id?: string; filters?: AdminAudienceInput["filters"] }) => data)
  .handler(async ({ data }) => {
    await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.previewAdminAudience(data);
  });

export async function previewAdminAudience(
  options: {
    data: { audience_id?: string; filters?: AdminAudienceInput["filters"] };
  },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => previewAdminAudienceServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const saveAdminCampaignServer = createServerFn({ method: "POST" })
  .inputValidator((data: AdminCampaignInput) => adminCampaignSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.saveAdminCampaign(data, staff);
  });

export async function saveAdminCampaign(
  options: { data: AdminCampaignInput },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => saveAdminCampaignServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const materializeCampaignRecipientsServer = createServerFn({ method: "POST" })
  .inputValidator((data: { campaign_id: string }) => campaignIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.materializeCampaignRecipients(data.campaign_id, staff);
  });

export async function materializeCampaignRecipients(options: { data: { campaign_id: string } }) {
  return callStaffServerFn(async () =>
    materializeCampaignRecipientsServer(await withStaffAuthHeaders(options)),
  );
}

export async function sendAdminCampaignQueue(
  options: { data: { id: string; expectedCount?: number | null } },
  isWorkspaceCurrent?: () => boolean,
) {
  const request = await withStaffAuthHeaders({
    headers: { "Content-Type": "application/json" },
  });
  assertWorkspaceCurrent(isWorkspaceCurrent);
  // FX-10b: the count the confirmation showed. For a campaign with history the
  // server refuses with SEND_COUNT_CHANGED if it would queue another number.
  const response = await fetch(`/api/admin/campaigns/${options.data.id}/queue`, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify({ expectedCount: options.data.expectedCount ?? null }),
  });
  const payload = await response.json().catch(() => null);

  if (payload && typeof payload === "object") {
    return payload as {
      ok: boolean;
      error?: string;
      materialization?: { eligible?: number };
      /** The eligible queued recipients the approval sent to delivery. */
      queuedRecipients?: number;
      /** With SEND_COUNT_CHANGED: what the server would queue now. */
      sendable?: number;
    };
  }
  return {
    ok: false,
    error: response.statusText || "Campaign queue failed",
  };
}

const cancelAdminCampaignServer = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => adminRowIdSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.cancelAdminCampaign(data.id, staff);
  });

export async function cancelAdminCampaign(
  options: { data: { id: string } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => cancelAdminCampaignServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

// FX-10b: re-send only the definitely refused recipients of a campaign. The
// requeue returns the campaign to 待審核; sending still needs 「發送…」.
const fetchCampaignRetryPreviewServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchCampaignRetryPreview(data.id, staff);
  });

export async function fetchCampaignRetryPreview(
  options: { data: { id: string } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => fetchCampaignRetryPreviewServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const requeueFailedCampaignRecipientsServer = createServerFn({ method: "POST" })
  // expectedCount is the number the user confirmed; the server refuses with
  // RETRY_COUNT_CHANGED if it no longer matches what would move.
  .inputValidator((data: { campaignId: string; expectedCount: number }) =>
    requeueFailedCampaignRecipientsSchema.parse(data),
  )
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.requeueFailedCampaignRecipients(
      { campaignId: data.campaignId, expectedCount: data.expectedCount },
      staff,
    );
  });

export async function requeueFailedCampaignRecipients(
  options: { data: { campaignId: string; expectedCount: number } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => requeueFailedCampaignRecipientsServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

// FX-10b I2: close a 待審核 campaign with history that has nothing left to
// send, as completed/failed rather than 已取消. The server refuses unless its
// own count of sendable recipients is zero.
const finishCampaignWithoutSendingServer = createServerFn({ method: "POST" })
  .inputValidator((data: { campaignId: string }) => finishCampaignWithoutSendingSchema.parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.finishCampaignWithoutSending({ campaignId: data.campaignId }, staff);
  });

export async function finishCampaignWithoutSending(
  options: { data: { campaignId: string } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => finishCampaignWithoutSendingServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const fetchCampaignSendPreviewServer = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchCampaignSendPreview(data.id, staff);
  });

/** FX-10b: the exact number 「發送…」 would dispatch for a campaign with history. */
export async function fetchCampaignSendPreview(
  options: { data: { id: string } },
  isWorkspaceCurrent?: () => boolean,
) {
  return callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => fetchCampaignSendPreviewServer(prepared),
      isWorkspaceCurrent,
    ),
  );
}

const fetchAdminPageServer = createServerFn({ method: "GET" })
  .inputValidator(parseAdminPageInput)
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    return (await import("./admin-pagination.server")).readAdminPage(data, staff);
  });
export async function fetchAdminPage<R extends AdminPageResource>(
  options: {
    data: AdminPageInput & { resource: R };
  },
  isWorkspaceCurrent?: () => boolean,
): Promise<CursorPage<AdminPageRows[R]>> {
  return (await callStaffServerFn(async () =>
    dispatchWorkspaceRequest(
      () => withStaffAuthHeaders(options),
      (prepared) => fetchAdminPageServer(prepared),
      isWorkspaceCurrent,
    ),
  )) as CursorPage<AdminPageRows[R]>;
}

import type { AdminLeadTranscriptMessage } from "./admin-data.types";

const fetchLeadLiveAgentTranscriptServer = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ leadId: z.string().uuid() }).strict().parse(data))
  .handler(async ({ data }) => {
    const staff = await requireStaff(["admin", "manager", "agent"]);
    const adminData = await import("./admin-data.server");
    return adminData.fetchLeadLiveAgentTranscript(data, staff);
  });

export async function fetchLeadLiveAgentTranscript(options: {
  data: { leadId: string };
}): Promise<AdminLeadTranscriptMessage[]> {
  return callStaffServerFn(async () =>
    fetchLeadLiveAgentTranscriptServer(await withStaffAuthHeaders(options)),
  );
}
