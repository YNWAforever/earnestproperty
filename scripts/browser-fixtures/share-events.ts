import type { AnalyticsDateRange } from "../../src/lib/analytics/reporting";
import type {
  ShareActionInput,
  ShareAnalyticsReport,
  ShareEventFailureReason,
  ShareEventTrackingResult,
} from "../../src/lib/analytics/share-events";

type FixtureMode = "recorded" | "duplicate" | "failed" | "skipped";

export type ShareTrackingFixtureState = {
  mode: FixtureMode;
  reason: ShareEventFailureReason;
  calls: Array<{ kind: "staff" | "public"; input: ShareActionInput }>;
};

const fixtureHost =
  typeof globalThis === "undefined"
    ? null
    : (globalThis as unknown as { __shareTrackingFixture?: ShareTrackingFixtureState });
const state: ShareTrackingFixtureState = fixtureHost?.__shareTrackingFixture ?? {
  mode: "recorded",
  reason: "authentication",
  calls: [],
};
if (fixtureHost) fixtureHost.__shareTrackingFixture = state;

function resultFor(kind: "staff" | "public", input: ShareActionInput): ShareEventTrackingResult {
  state.calls.push({ kind, input });
  const actionId = `share-action-${state.calls.length}`;
  if (state.mode === "failed") {
    return {
      status: "failed",
      recorded: false,
      available: false,
      reason: state.reason,
      actionId,
      attempts: 1,
    };
  }
  if (state.mode === "skipped") {
    return {
      status: "skipped",
      recorded: false,
      available: false,
      reason: state.reason,
      actionId: null,
      attempts: 0,
    };
  }
  return {
    status: state.mode === "duplicate" ? "duplicate" : "recorded",
    recorded: true,
    available: true,
    actionId,
    attempts: 1,
  };
}

export async function trackShareAction(input: ShareActionInput) {
  return resultFor("staff", input);
}

export async function trackPublicShareAction(input: ShareActionInput) {
  return resultFor("public", input);
}

export async function fetchShareAnalytics(
  range: AnalyticsDateRange,
): Promise<ShareAnalyticsReport> {
  return {
    range: { start: range.start, end: range.end },
    shareEventsAvailable: true,
    referralEventsAvailable: true,
    channels: [],
    agents: [],
    summary: {
      linkOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      totalShares: 0,
      listingShares: 0,
      shortlistShares: 0,
      hubShares: 0,
      copyShares: 0,
      whatsappShares: 0,
      nativeShares: 0,
      posterShares: 0,
      printShares: 0,
      qrShares: 0,
      inquiries: 0,
      leads: 0,
    },
  };
}
