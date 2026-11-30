import { expect, test } from "bun:test";
import { createAnalyticsDispatcher } from "./events";

test("published agent slug reaches the enabled sink for all listing events", () => {
  const seen: unknown[] = [];
  const dispatcher = createAnalyticsDispatcher({
    enabled: true,
    getPath: () => "/property/B059390",
    sink: (event, context) => seen.push({ event, context }),
  });
  for (const name of ["listing_view", "listing_whatsapp_click", "listing_share"]) {
    const payload =
      name === "listing_share"
        ? { listingNo: "B059390" }
        : { listingNo: "B059390", dealType: "sale" };
    const context = { route: "/property/B059390", agentSlug: "andy-hah" };
    expect(dispatcher.track({ name, payload }, context)).toBe(true);
    expect(seen.at(-1)).toEqual({
      event: { name, payload },
      context: { ...context, route: "/property/:listingNo" },
    });
  }
});
