import type { AnalyticsDateRange } from "../../src/lib/analytics/reporting";
import type { ShareAnalyticsReport, ShareEventInput } from "../../src/lib/analytics/share-events";

export async function recordShareEvent(
  _input: ShareEventInput,
): Promise<{ recorded: boolean; available: boolean }> {
  return { recorded: false, available: false };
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
