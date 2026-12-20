import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  deepEqual,
  redirect,
} from "@tanstack/react-router";
import { buildPropertyShareSearch } from "../lib/property-share.js";

/**
 * Route-level contract tests for the salesman-branded property link.
 *
 * The property page renders from Neon in a loader, so these assert the wiring a
 * unit test cannot reach without a live database: which functions the loader uses
 * to resolve/validate `?agent=`, what the canonical/JSON-LD URLs are allowed to
 * contain, that the share button preserves attribution, and that the enquiry form
 * carries the share-link agent through to lead routing.
 */

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");

const route = read("src/routes/property.$listingNo.tsx");
const actions = read("src/components/property/PropertyDecisionActions.tsx");
// Exercise the route's search options and offering navigation without the Neon loader.
function propertyRouter(href) {
  const root = createRootRoute();
  const options = route.slice(route.indexOf("validateSearch:"), route.indexOf("loader: async"));
  const property = createRoute({
    getParentRoute: () => root,
    path: "/property/$listingNo",
    ...new Function("buildPropertyShareSearch", "deepEqual", "redirect", `return { ${options} }`)(
      buildPropertyShareSearch,
      deepEqual,
      redirect,
    ),
  });
  return createRouter({
    routeTree: root.addChildren([property]),
    history: createMemoryHistory({ initialEntries: [href] }),
    isServer: true,
  });
}

const switchOptions = route.match(/void navigate\((\{[\s\S]*?\})\)\s*\}/)[1];
const switchOffering = new Function("offer", "buildPropertyShareSearch", `return ${switchOptions}`);

for (const [query, expected] of [
  ["via=unknown", {}],
  ["via=POSTER", {}],
  ["via=copy&via=poster", {}],
  ["agent=andy&deal=rent&via=bad&extra=1", { agent: "andy", deal: "rent" }],
  ["agent=andy", { agent: "andy" }],
  ["agent=andy&preview=1", { agent: "andy", preview: "1" }],
  ["agent=andy&preview=yes", { agent: "andy" }],
  ...["copy", "whatsapp", "native", "poster", "shortlist", "hub"].map((via) => [
    `agent=andy&deal=sale&via=${via}`,
    { agent: "andy", deal: "sale", via },
  ]),
]) {
  test(`property router keeps only supported search on entry and offering switches: ${query}`, async () => {
    const path = "/property/B054645";
    const router = propertyRouter(`${path}?${query}`);
    for (const deal of ["sale", "rent"]) {
      const options = switchOffering({ deal_type: deal }, buildPropertyShareSearch);
      const target = router.buildLocation({ ...options, _includeValidateSearch: true });
      const normalized = (search) => {
        const next = { ...search };
        if (typeof next.preview === "string") next.preview = next.preview.replaceAll('"', "");
        return next;
      };
      assert.deepEqual(normalized(target.search), { ...expected, deal });
      assert.deepEqual(normalized(Object.fromEntries(new URLSearchParams(target.searchStr))), {
        ...expected,
        deal,
      });
    }

    await router.load();
    let loaded = router;
    if (router._serverResult.type === "redirect") {
      loaded = propertyRouter(router._serverResult.redirect.headers.get("Location"));
      await loaded.load();
    }
    assert.equal(loaded._serverResult.type, "render");
    assert.equal(loaded.history.location.pathname, path);
    const normalized = (search) => {
      const next = { ...search };
      if (typeof next.preview === "string") next.preview = next.preview.replaceAll('"', "");
      if (next.preview === 1) next.preview = "1";
      return next;
    };
    assert.deepEqual(
      normalized(Object.fromEntries(new URLSearchParams(loaded.history.location.search))),
      expected,
    );
    assert.deepEqual(normalized(loaded.state.matches.at(-1).search), expected);
  });
}

test("search and re-sharing preserve attribution", () => {
  assert.match(route, /validateSearch: buildPropertyShareSearch/);
  assert.match(route, /loaderDeps:[^\n]*search.agent/);
  assert.match(
    route,
    /buildPropertyShareUrl\(\{[\s\S]*?agentSlug: sharedAgent\?\.public_slug[\s\S]*?deal: search.deal/,
  );
});
test("the root personal-referral resolver feeds the property page and unavailable profiles fall back to listing contacts", () => {
  assert.match(route, /const sharedAgent = context\.referralAgent \?\? null/);
  assert.match(route, /sharedAgent \?\? correspondentAgents\[0\] \?\? property\.profiles/);
  const root = read("src/routes/__root.tsx");
  assert.match(root, /resolvePublicReferralProfile/);
  assert.match(root, /search\.get\("agent"\)/);
  const resolver = read("src/lib/public-referral.server.ts");
  assert.match(resolver, /PUBLIC_REFERRAL_COOKIE/);
  assert.match(resolver, /identity\.openedViaRequested/);
  const getResolver = resolver.slice(
    resolver.indexOf("export async function resolvePublicReferralProfileServer"),
    resolver.indexOf("const REFERRAL_EVENT_INSERT"),
  );
  assert.doesNotMatch(getResolver, /INSERT INTO share_referral_events/);
  assert.match(root, /preview/);
  assert.match(route, /sharedAgent \?\? correspondentAgents\[0\] \?\? property.profiles/);
  const query = read("src/lib/neon/public-data.server.ts")
    .split("function fetchPublicAgentProfileForShare")[1]
    .split("export async function")[0];
  for (const column of ["public_slug", "s.id::text", "show_on_website", "s.active = true"])
    assert.ok(query.includes(column));
});
test("SEO identifies the property and branded HTML bypasses the CDN cache", () => {
  assert.ok(route.includes("canonicalLink(`/property/${publicPropertyNo(p)}`)"));
  assert.ok(
    route.includes("const propertyUrl = `${SITE_URL}/property/${publicPropertyNo(property)}`"),
  );
  assert.match(route, /Boolean\(d\?\.property && !d.sharedAgent\)/);
});
test("the selected agent reaches desktop, mobile, enquiry and analytics", () => {
  assert.equal(route.split("sharedAgent={sharedAgent}").length - 1, 2);
  assert.match(route, /referralPreview \? undefined : sharedAgent\?\.id/);
  assert.match(actions, /agentSlug: sharedAgent\?\.public_slug/);
  assert.match(route, /agentSlug: sharedAgent\?\.public_slug/);
  assert.match(
    read("src/components/property/PropertyInquiryForm.tsx"),
    /buildPropertyInquiryPayload\(\{[\s\S]*?sharedAgentId,/,
  );
});
test("cookie-branded public pages opt out of the shared CDN cache", () => {
  const cache = read("src/lib/http/public-cache.js");
  assert.match(cache, /"referralAgent" in ctx\.loaderData/);
  assert.match(cache, /"sharedAgent" in ctx\.loaderData/);
  assert.match(cache, /private, no-store, max-age=0/);
  for (const path of [
    "src/routes/index.tsx",
    "src/routes/listings.tsx",
    "src/routes/property.$listingNo.tsx",
    "src/routes/castle-peak-road.index.tsx",
    "src/routes/castle-peak-road.$segment.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /context\.referralAgent \?\? null/, path);
  }
});
