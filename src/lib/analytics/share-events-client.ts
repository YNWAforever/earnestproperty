import { withStaffAuthHeaders } from "@/auth";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { unwrapServerFnResponse } from "../neon/server-fn-response";
import { callStaffServerFn } from "../neon/staff-server-fn";
import { parseAnalyticsDateRange, type AnalyticsDateRange } from "./reporting.ts";
import {
  runPresentStaffShareTracker,
  runShareEventTracker,
  type ShareEventTrackerOptions,
} from "./share-event-tracker";
import {
  parseShareEventInput,
  type ShareActionInput,
  type ShareEventAttemptResult,
  type ShareEventTrackingResult,
  type ShareAnalyticsReport,
} from "./share-events.ts";

const recordShareEventServer = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => parseShareEventInput(input))
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("../neon/auth.server.ts");
    const staff = await requireStaffAccess(getRequest(), ["admin", "manager", "agent"]);
    const server = await import("./share-events.server.ts");
    return server.recordAdminShareEvent(staff, data);
  });

function normalizeServerShareResult(result: ShareEventAttemptResult): ShareEventAttemptResult {
  if (result?.status === "recorded" || result?.status === "duplicate") {
    return { status: result.status, recorded: true, available: true };
  }
  if (result?.status === "failed" && result.reason === "schema") {
    return { status: "failed", recorded: false, available: false, reason: "schema" };
  }
  return { status: "failed", recorded: false, available: false, reason: "unexpected" };
}

export async function trackShareAction(
  input: ShareActionInput,
  options?: ShareEventTrackerOptions,
): Promise<ShareEventTrackingResult> {
  return runShareEventTracker(
    input,
    async (payload) => {
      const result = await callStaffServerFn(recordShareEventServer, { data: payload });
      return normalizeServerShareResult(result);
    },
    options,
  );
}

export async function trackPublicShareAction(
  input: ShareActionInput,
  options?: ShareEventTrackerOptions,
): Promise<ShareEventTrackingResult> {
  return runPresentStaffShareTracker(
    input,
    {
      prepare: async () => {
        const prepared = await withStaffAuthHeaders({});
        return prepared.headers.has("authorization") ? prepared.headers : null;
      },
      send: async (payload, headers) => {
        const raw = await unwrapServerFnResponse(
          recordShareEventServer({ data: payload, headers }),
        );
        return normalizeServerShareResult(raw);
      },
    },
    options,
  );
}

const fetchShareAnalyticsServer = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => parseAnalyticsDateRange(input))
  .handler(async ({ data }) => {
    const server = await import("./share-events.server.ts");
    return server.fetchShareAnalyticsReport(data, getRequest());
  });

export async function fetchShareAnalytics(
  range: AnalyticsDateRange,
): Promise<ShareAnalyticsReport> {
  return callStaffServerFn(fetchShareAnalyticsServer, { data: range });
}
