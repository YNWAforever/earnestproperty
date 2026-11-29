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
const events = read("src/lib/analytics/events.ts");

test("the property URL accepts agent and deal search params without 400-ing", () => {
  assert.match(route, /validateSearch: zodValidator\(propertySearchSchema\)/);
  assert.match(route, /import \{ zodValidator, fallback \} from "@tanstack\/zod-adapter"/);
  assert.match(route, /const propertySearchSchema = z\.object\(\{/);
  assert.match(route, /deal: fallback\(z\.enum\(\["sale", "rent"\]\)\.optional\(\), undefined\)/);
  assert.match(
    route,
    /agent: fallback\(z\.string\(\)\.trim\(\)\.min\(1\)\.max\(64\)\.optional\(\), undefined\)/,
  );
  // Search that changes the rendered agent must be a loader dep, or a client-side
  // navigation to a branded link would reuse the cached branch-level data.
  assert.match(
    route,
    /loaderDeps: \(\{ search \}\) => \(\{ agent: search\.agent, deal: search\.deal \}\)/,
  );
});

test("the loader resolves the share-link agent from the public agent table", () => {
  assert.match(route, /fetchNeonPublicAgentProfileForShare/);
  assert.match(route, /normalizeAgentShareParam/);
  assert.match(route, /toPublicShareAgent/);
  assert.match(route, /const \[sharedAgent, similar, txns\] = await Promise\.all\(\[/);
});

test("an unknown, unpublished or failing agent lookup falls back instead of 404/500", () => {
  const start = route.indexOf("async function loadSharedAgent");
  const end = route.indexOf("export const Route", start);
  const loaderSource = route.slice(start, end);

  assert.notEqual(start, -1, "loadSharedAgent must exist");
  assert.match(
    loaderSource,
    /const key = normalizeAgentShareParam\(value\);\s*\n\s*if \(!key\) return null;/,
  );
  assert.match(loaderSource, /try \{/);
  assert.match(loaderSource, /catch \{\s*\n\s*return null;/);
  // The only throw allowed in the loader path is the genuine missing-listing 404.
  assert.doesNotMatch(loaderSource, /\bthrow\b/);

  assert.match(
    route,
    /const activeAgent = resolveSharedPropertyAgent\(\{\s*\n\s*sharedAgent,\s*\n\s*defaultAgent: property\.profiles,/,
  );
  assert.doesNotMatch(route, /<PropertyDecisionActions[^>]*agent=\{sharedAgent\}/);
});

test("a canonical listing-number redirect keeps deal and agent and uses 301", () => {
  assert.match(route, /canonicalListingHref\(\{/);
  assert.match(route, /statusCode: 301/);
  assert.match(route, /agent: normalizeAgentShareParam\(deps\.agent\)/);
  assert.match(route, /deal: normalizeDealShareParam\(deps\.deal\)/);
});

test("public listing numbers resolve safely and only redirect when unambiguous", () => {
  // The loader accepts both the listing's own number and the shared public number,
  // and the alias resolver returns null for unknown/ambiguous groups.
  assert.match(route, /fetchPropertyByPublicListingNo\(params\.listingNo\)/);
  assert.match(route, /\(await fetchPropertyByListingNo\(params\.listingNo\)\)/);
  assert.match(route, /publicListingNo: publicListingNo\(property\)/);

  const server = read("src/lib/neon/public-data.server.ts");
  const identity = read("src/lib/neon/public-listing-identity.ts");
  assert.match(identity, /export const publicListingIdentityJoin/);
  assert.match(identity, /LEFT JOIN property_public_members pub ON pub\.property_id = p\.id/);
  assert.match(identity, /FROM property_public_members sibling_member/);
  assert.match(identity, /sibling_property\.status = 'active'/);
  assert.match(identity, /\) = 1/);
  assert.match(server, /export async function fetchPropertyByPublicListingNo\(/);
  assert.match(server, /if \(rows\.length !== 1\) return null/);
  // The alias tables are created outside this repo's migrations; a missing table
  // must degrade to "no public identity", never a 500 on the property page.
  assert.match(identity, /export function isMissingPublicListingIdentityError\(/);
  assert.match(identity, /"42P01"/);
  assert.match(server, /propertyByListingNoQuery\(false\)/);

  assert.match(
    read("src/lib/neon/public-data.ts"),
    /export const fetchNeonPropertyByPublicListingNo/,
  );
  // The path value is anonymous input: trim it and bound it before the query, and
  // short-circuit a blank value without touching the database.
  assert.match(read("src/lib/neon/public-data.ts"), /\.slice\(0, 64\)/);
  assert.match(server, /if \(!publicListingNo\) return null/);
  assert.match(
    read("src/lib/queries.ts"),
    /export async function fetchPropertyByPublicListingNo\(/,
  );
  assert.match(read("src/lib/neon/public-data.types.ts"), /public_listing_no: string \| null;/);
});

test("canonical link and JSON-LD url never carry the agent query string", () => {
  assert.match(
    route,
    /const canonical = canonicalLink\(`\/property\/\$\{publicListingNo\(p\)\}`\)/,
  );
  assert.match(route, /url: `\$\{SITE_URL\}\/property\/\$\{publicListingNo\(property\)\}`/);
  assert.match(route, /item: `\$\{SITE_URL\}\/property\/\$\{publicListingNo\(property\)\}`/);

  // The canonical helper builds from the listing identity only. Assert the
  // personalised pieces are not part of any canonical/JSON-LD expression.
  const canonicalLines = route
    .split("\n")
    .map((line) => line.trim())
    .filter((line) =>
      /canonicalLink\(|url: `\$\{SITE_URL\}\/property|item: `\$\{SITE_URL\}\/property/.test(line),
    );
  assert.equal(canonicalLines.length, 3);
  for (const line of canonicalLines) {
    assert.doesNotMatch(line, /agent|deal|sharedAgent/);
  }
});

test("personalised SSR is not cacheable by a shared CDN", () => {
  // The app sets no Cache-Control on SSR routes (only the sitemap), so a page that
  // renders agent-specific HTML cannot be served to the next visitor from an edge
  // cache. Assert nobody introduced one for this route, and that there is no
  // Vary/headers config sneaking agent-specific content behind a shared cache.
  assert.doesNotMatch(route, /Cache-Control|cache-control|s-maxage|stale-while-revalidate/);
  const vercel = read("vercel.ts");
  assert.doesNotMatch(vercel, /Cache-Control|cache-control|s-maxage|stale-while-revalidate/);
});

test("re-sharing keeps ?agent= so the salesman attribution survives the share", () => {
  const start = route.indexOf("async function handleShare");
  const end = route.indexOf("async function handleSubmit", start);
  const shareSource = route.slice(start, end);

  assert.notEqual(start, -1, "handleShare must exist");
  // The shared URL is built from the canonical host + listing identity, so it keeps
  // `?agent=` and never hands out a preview-deployment origin from the address bar.
  assert.match(shareSource, /buildPropertyShareUrl\(\{\s*siteUrl: SITE_URL,/);
  assert.match(shareSource, /agentSlug: sharedAgentSlug/);
  assert.match(shareSource, /deal: normalizeDealShareParam\(search\.deal\)/);
  assert.match(shareSource, /trackListingEvent\("listing_share"/);
  assert.doesNotMatch(shareSource, /window\.location/);
});

test("analytics payloads name the sharing salesman", () => {
  assert.match(events, /export type ListingAnalyticsEventName =/);
  for (const name of ["listing_view", "listing_whatsapp_click", "listing_share"]) {
    assert.match(events, new RegExp(`"${name}"`), `${name} must be a supported event`);
  }
  assert.match(events, /sharedAgentSlug/);
  assert.match(events, /sharedAgentId/);

  assert.match(route, /trackListingEvent\("listing_view", \{/);
  assert.match(route, /sharedAgentSlug,/);
  assert.match(route, /sharedAgentId,/);

  // Both the desktop card and the fixed mobile bar track the WhatsApp click, and
  // the mobile contact summary is the third surface.
  assert.equal((actions.match(/trackWhatsappClick\(/g) ?? []).length >= 2, true);
  assert.equal((actions.match(/trackListingEvent\("listing_whatsapp_click"/g) ?? []).length, 2);
});

test("the resolved share-link agent reaches both contact surfaces and the enquiry form", () => {
  assert.match(
    route,
    /<PropertyDecisionActions\s*\n?\s*agent=\{agent\}\s*\n?\s*sharedAgent=\{sharedAgent\}/,
  );
  assert.match(
    route,
    /<PropertyMobileContactSummary\s*\n?\s*agent=\{agent\}\s*\n?\s*sharedAgent=\{sharedAgent\}/,
  );
  assert.match(route, /sharedAgentId,/);
  assert.match(route, /buildPropertyInquiryPayload\(\{/);
});

test("the contact card prefers the branded agent's own numbers", () => {
  assert.match(
    actions,
    /const whatsappNumber = input\.sharedAgent\s*\n?\s*\? input\.sharedAgent\.whatsapp \|\| input\.fallbackWhatsapp/,
  );
  assert.match(actions, /data-shared-agent-slug=\{sharedAgentSlug \?\? undefined\}/);
  assert.match(actions, /data-property-mobile-actions/);
});
