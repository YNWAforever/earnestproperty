import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { withStaffAuthHeaders } from "@/auth";
import { unwrapServerFnResponse } from "../neon/server-fn-response.ts";
import { parseAnalyticsDateRange, type AnalyticsDateRange } from "./reporting.ts";
import {
  shareEventInputSchema,
  type ShareAnalyticsReport,
  type ShareEventInput,
} from "./share-events.ts";

const recordShareEventServer = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => shareEventInputSchema.parse(input))
  .handler(async ({ data }) => {
    const { requireStaffAccess } = await import("../neon/auth.server.ts");
    const staff = await requireStaffAccess(getRequest(), ["admin", "manager", "agent"]);
    const server = await import("./share-events.server.ts");
    return server.recordAdminShareEvent(staff, data);
  });

/**
 * Fire-and-forget marketing telemetry. A broken analytics write must never block
 * copying, sharing, downloading or printing.
 */
export async function recordShareEvent(
  input: ShareEventInput,
): Promise<{ recorded: boolean; available: boolean }> {
  try {
    return await unwrapServerFnResponse(
      recordShareEventServer(await withStaffAuthHeaders({ data: input })),
    );
  } catch {
    return { recorded: false, available: false };
  }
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
  return unwrapServerFnResponse(
    fetchShareAnalyticsServer(await withStaffAuthHeaders({ data: range })),
  );
}
