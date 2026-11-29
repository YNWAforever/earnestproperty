/**
 * Client-side analytics for public property pages.
 *
 * The site has no third-party analytics tag today (the only cache-control header
 * in the app is on the sitemap), so this module is the single funnel every
 * listing event goes through. It pushes to `window.dataLayer`, calls `window.gtag`
 * when a tag manager has been added, and dispatches a namespaced CustomEvent so a
 * later integration (and the unit tests) can observe the exact payload without
 * this module knowing which vendor is installed.
 *
 * Rule: analytics must never break a page. Every side effect is guarded and
 * wrapped, and this file is a no-op during SSR.
 */

export const LISTING_ANALYTICS_EVENT = "earnest:listing-analytics";

export type ListingAnalyticsEventName =
  | "listing_view"
  | "listing_whatsapp_click"
  | "listing_share";

export type ListingAnalyticsPayload = {
  listing_no: string;
  deal_type?: "sale" | "rent" | null;
  /** The salesman whose branded link (`?agent=`) the visitor is on, if any. */
  sharedAgentSlug?: string | null;
  sharedAgentId?: string | null;
  surface?: "desktop" | "mobile";
};

export type ListingAnalyticsDetail = ListingAnalyticsPayload & {
  event: ListingAnalyticsEventName;
};

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

/**
 * Strip empty attribution fields so an event fired on a plain listing URL does
 * not report `sharedAgentSlug: null` and get counted as a personal-view bucket
 * by whichever vendor is added later.
 */
export function buildListingAnalyticsPayload(
  detail: ListingAnalyticsDetail,
): ListingAnalyticsDetail {
  const payload: ListingAnalyticsDetail = { event: detail.event, listing_no: detail.listing_no };

  if (detail.deal_type === "sale" || detail.deal_type === "rent") payload.deal_type = detail.deal_type;
  if (detail.sharedAgentSlug) payload.sharedAgentSlug = detail.sharedAgentSlug;
  if (detail.sharedAgentId) payload.sharedAgentId = detail.sharedAgentId;
  if (detail.surface === "desktop" || detail.surface === "mobile") payload.surface = detail.surface;

  return payload;
}

/** Fire one listing analytics event. Safe to call during SSR and in tests. */
export function trackListingEvent(
  name: ListingAnalyticsEventName,
  payload: ListingAnalyticsPayload,
): void {
  if (typeof window === "undefined") return;

  let detail: ListingAnalyticsDetail;
  try {
    detail = buildListingAnalyticsPayload({ event: name, ...payload });
  } catch {
    return;
  }

  try {
    const analyticsWindow = window as AnalyticsWindow;
    if (Array.isArray(analyticsWindow.dataLayer)) analyticsWindow.dataLayer.push(detail);
    analyticsWindow.gtag?.("event", name, detail);
    window.dispatchEvent(new CustomEvent(LISTING_ANALYTICS_EVENT, { detail }));
  } catch {
    // A blocked tag manager or a torn-down page must never surface as a UI error.
  }
}
