import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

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
test("search, redirects, offering switches and re-sharing preserve attribution", () => {
  assert.match(route, /validateSearch: buildPropertyShareSearch/);
  assert.match(route, /loaderDeps:[^\n]*search.agent/);
  assert.match(route, /statusCode: 301,[\s\S]*?\.\.\.previous/);
  assert.match(route, /\.\.\.previous, deal: offer.deal_type/);
  assert.match(
    route,
    /buildPropertyShareUrl\(\{[\s\S]*?agentSlug: sharedAgent\?\.public_slug[\s\S]*?deal: search.deal/,
  );
});
test("unavailable share profiles fall back to the listing contacts", () => {
  assert.match(route, /fetchNeonPublicAgentProfileForShare\(.*?\.catch\(\(\) => null\)/s);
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
  assert.match(route, /sharedAgentId=\{sharedAgent\?\.id\}/);
  assert.match(actions, /agentSlug: sharedAgent\?\.public_slug/);
  assert.match(route, /agentSlug: sharedAgent\?\.public_slug/);
  assert.match(
    read("src/components/property/PropertyInquiryForm.tsx"),
    /buildPropertyInquiryPayload\(\{[\s\S]*?sharedAgentId,/,
  );
});
