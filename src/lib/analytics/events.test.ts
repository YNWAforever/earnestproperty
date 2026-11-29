import { beforeEach, describe, expect, test } from "bun:test";

import {
  LISTING_ANALYTICS_EVENT,
  buildListingAnalyticsPayload,
  trackListingEvent,
} from "./events";

type AnalyticsWindowStub = {
  dataLayer: unknown[];
  gtag: (...args: unknown[]) => void;
  dispatchEvent: (event: Event) => boolean;
};

function installWindowStub() {
  const dataLayer: unknown[] = [];
  const gtagCalls: unknown[][] = [];
  const dispatched: CustomEvent[] = [];
  const stub: AnalyticsWindowStub = {
    dataLayer,
    gtag: (...args: unknown[]) => {
      gtagCalls.push(args);
    },
    dispatchEvent: (event) => {
      dispatched.push(event as CustomEvent);
      return true;
    },
  };
  (globalThis as unknown as { window: AnalyticsWindowStub }).window = stub;
  return { dataLayer, gtagCalls, dispatched };
}

describe("listing analytics", () => {
  let harness: ReturnType<typeof installWindowStub>;

  beforeEach(() => {
    harness = installWindowStub();
  });

  test("a branded view reports the sharing salesman's slug and id", () => {
    trackListingEvent("listing_view", {
      listing_no: "B059390",
      deal_type: "sale",
      sharedAgentSlug: "andy-hah",
      sharedAgentId: "da388a39-c87e-47b2-bd64-97a3e5f41420",
    });

    expect(harness.dataLayer).toEqual([
      {
        event: "listing_view",
        listing_no: "B059390",
        deal_type: "sale",
        sharedAgentSlug: "andy-hah",
        sharedAgentId: "da388a39-c87e-47b2-bd64-97a3e5f41420",
      },
    ]);
    expect(harness.gtagCalls).toEqual([
      [
        "event",
        "listing_view",
        {
          event: "listing_view",
          listing_no: "B059390",
          deal_type: "sale",
          sharedAgentSlug: "andy-hah",
          sharedAgentId: "da388a39-c87e-47b2-bd64-97a3e5f41420",
        },
      ],
    ]);
    expect(harness.dispatched).toHaveLength(1);
    expect(harness.dispatched[0].type).toBe(LISTING_ANALYTICS_EVENT);
  });

  test("an unbranded view omits attribution keys instead of sending nulls", () => {
    trackListingEvent("listing_view", {
      listing_no: "B059390",
      deal_type: "rent",
      sharedAgentSlug: null,
      sharedAgentId: null,
    });

    const detail = harness.dataLayer[0] as Record<string, unknown>;
    expect("sharedAgentSlug" in detail).toBe(false);
    expect("sharedAgentId" in detail).toBe(false);
    expect(detail.deal_type).toBe("rent");
  });

  test("WhatsApp and share events carry the same attribution plus their surface", () => {
    trackListingEvent("listing_whatsapp_click", {
      listing_no: "B059390",
      deal_type: "sale",
      sharedAgentSlug: "andy-hah",
      sharedAgentId: null,
      surface: "mobile",
    });
    trackListingEvent("listing_share", {
      listing_no: "B059390",
      deal_type: "sale",
      sharedAgentSlug: "andy-hah",
    });

    expect(harness.dataLayer).toEqual([
      {
        event: "listing_whatsapp_click",
        listing_no: "B059390",
        deal_type: "sale",
        sharedAgentSlug: "andy-hah",
        surface: "mobile",
      },
      {
        event: "listing_share",
        listing_no: "B059390",
        deal_type: "sale",
        sharedAgentSlug: "andy-hah",
      },
    ]);
  });

  test("a blocked or absent window never throws", () => {
    const throwingWindow = {
      get dataLayer(): unknown[] {
        throw new Error("blocked");
      },
      gtag: () => undefined,
      dispatchEvent: () => true,
    };
    (globalThis as unknown as { window: unknown }).window = throwingWindow;
    expect(() =>
      trackListingEvent("listing_view", { listing_no: "B059390", deal_type: "sale" }),
    ).not.toThrow();
  });

  test("the payload builder drops empty values", () => {
    expect(
      buildListingAnalyticsPayload({ event: "listing_view", listing_no: "B059390" }),
    ).toEqual({ event: "listing_view", listing_no: "B059390" });
  });
});
