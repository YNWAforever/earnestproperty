import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

/**
 * Contract tests for salesman-branded property links.
 *
 * These cover the pure half of the feature: URL construction, the fail-soft
 * validation of `?agent=`, the precedence that decides which agent the public page
 * renders, and the admin button's disabled reasons. The route/component wiring is
 * asserted in src/routes/property-share.contract.test.mjs and
 * src/components/property/PropertyDecisionActions.test.tsx.
 */

const moduleUrl = new URL("../lib/property-share.js", import.meta.url);

async function share() {
  assert.equal(existsSync(moduleUrl), true, "property share helper must exist");
  return import(moduleUrl);
}

test("a valid slug produces the exact single-offering share URL", async () => {
  const { buildPropertySharePath, buildPropertyShareUrl } = await share();

  assert.equal(
    buildPropertyShareUrl({
      siteUrl: "https://earnestproperty.vercel.app",
      listingNo: "B059390",
      agentSlug: "andy-hah",
    }),
    "https://earnestproperty.vercel.app/property/B059390?agent=andy-hah",
  );
  assert.equal(
    buildPropertySharePath({ listingNo: "B059390", agentSlug: "andy-hah" }),
    "/property/B059390?agent=andy-hah",
  );
});

test("the site URL keeps working with a trailing slash and without an agent", async () => {
  const { buildPropertyShareUrl } = await share();

  assert.equal(
    buildPropertyShareUrl({ siteUrl: "https://earnestproperty.vercel.app/", listingNo: "B059390" }),
    "https://earnestproperty.vercel.app/property/B059390",
  );
  assert.throws(() => buildPropertyShareUrl({ siteUrl: "", listingNo: "B059390" }));
  assert.throws(() => buildPropertySharePath({ listingNo: "" }));
});

test("a dual offering appends the deal alongside the agent", async () => {
  const { buildPropertySharePath } = await share();

  assert.equal(
    buildPropertySharePath({ listingNo: "A071415", agentSlug: "tommy-yiu", deal: "rent" }),
    "/property/A071415?agent=tommy-yiu&deal=rent",
  );
  // Invalid deal values are dropped, never echoed into the URL.
  assert.equal(
    buildPropertySharePath({ listingNo: "A071415", agentSlug: "tommy-yiu", deal: "lease" }),
    "/property/A071415?agent=tommy-yiu",
  );
});

test("the agent param is validated and bounded before it reaches a URL", async () => {
  const { normalizeAgentShareParam, isAgentShareUuid, buildPropertySharePath } = await share();

  for (const valid of ["andy-hah", "kenneth", "agent_1", "A1"]) {
    assert.equal(normalizeAgentShareParam(valid), valid, `${valid} should be accepted`);
  }
  for (const invalid of [
    "",
    "   ",
    "has space",
    "slash/name",
    "dot.name",
    "a".repeat(65),
    "?agent=x",
    null,
    undefined,
    42,
  ]) {
    assert.equal(normalizeAgentShareParam(invalid), null, `${String(invalid)} should be rejected`);
  }

  assert.equal(isAgentShareUuid("DA388A39-C87E-47B2-BD64-97A3E5F41420"), true);
  assert.equal(isAgentShareUuid("andy-hah"), false);

  // A rejected agent value must not leak into the generated URL.
  assert.equal(
    buildPropertySharePath({ listingNo: "B059390", agentSlug: "has space" }),
    "/property/B059390",
  );
});

test("re-sharing keeps the agent (and deal) attribution in the URL", async () => {
  const { buildPropertyShareSearch, buildPropertySharePath } = await share();

  assert.deepEqual(buildPropertyShareSearch({ agent: "andy-hah", deal: "sale" }), {
    agent: "andy-hah",
    deal: "sale",
  });
  assert.deepEqual(buildPropertyShareSearch({ agent: "", deal: "weekly" }), {});
  assert.equal(
    buildPropertySharePath({ listingNo: "B059390", agentSlug: "andy-hah", deal: "sale" }),
    "/property/B059390?agent=andy-hah&deal=sale",
  );
});

test("a stale canonical listing number redirects while preserving deal and agent", async () => {
  const { canonicalListingHref, publicListingNo } = await share();

  assert.equal(
    canonicalListingHref({
      listingNo: "B059390-OLD",
      publicListingNo: "B059390",
      agent: "andy-hah",
      deal: "rent",
    }),
    "/property/B059390?agent=andy-hah&deal=rent",
  );
  // No public identity yet -> the route's fallback is the listing number itself,
  // which must not trigger a redirect loop.
  assert.equal(canonicalListingHref({ listingNo: "B059390", publicListingNo: "B059390" }), null);
  assert.equal(canonicalListingHref({ listingNo: "B059390", publicListingNo: "" }), null);
  assert.equal(publicListingNo({ listing_no: "B059390" }), "B059390");
  assert.equal(
    publicListingNo({ listing_no: "B059390-OLD", public_listing_no: "B059390" }),
    "B059390",
  );
});

test("the shared agent wins over the listing's own agent, which wins over null", async () => {
  const { resolveSharedPropertyAgent } = await share();

  const shared = { id: "shared" };
  const assigned = { id: "assigned" };
  assert.equal(resolveSharedPropertyAgent({ sharedAgent: shared, defaultAgent: assigned }), shared);
  assert.equal(resolveSharedPropertyAgent({ sharedAgent: null, defaultAgent: assigned }), assigned);
  assert.equal(resolveSharedPropertyAgent({ sharedAgent: null, defaultAgent: null }), null);
});

test("a database profile maps onto the public card shape used by the page", async () => {
  const { toPublicShareAgent } = await share();

  assert.deepEqual(
    toPublicShareAgent({
      id: "da388a39-c87e-47b2-bd64-97a3e5f41420",
      public_slug: "andy-hah",
      name_zh: "夏振明",
      name_en: null,
      phone: "92786562",
      whatsapp: "92786562",
      licence_no: "E-459123",
      avatar_url: null,
      branch: "麗都分行",
      bio: "ignored",
      specialties: ["深井"],
    }),
    {
      id: "da388a39-c87e-47b2-bd64-97a3e5f41420",
      public_slug: "andy-hah",
      name_zh: "夏振明",
      name_en: null,
      phone: "92786562",
      whatsapp: "92786562",
      licence_no: "E-459123",
      avatar_url: null,
      branch: "麗都分行",
    },
  );
  assert.equal(toPublicShareAgent(null), null);
  assert.equal(toPublicShareAgent({ id: "" }), null);
});

test("the admin button reports exactly why it cannot build a link", async () => {
  const { agentShareUnavailableReason, AGENT_SHARE_MESSAGES } = await share();

  assert.equal(
    agentShareUnavailableReason({ status: "draft", profile: null }),
    AGENT_SHARE_MESSAGES.inactiveListing,
  );
  assert.equal(
    agentShareUnavailableReason({ status: "active", profile: null }),
    AGENT_SHARE_MESSAGES.missingProfile,
  );
  assert.equal(
    agentShareUnavailableReason({
      status: "active",
      profile: { public_slug: null },
    }),
    AGENT_SHARE_MESSAGES.missingSlug,
  );
  assert.equal(
    agentShareUnavailableReason({
      status: "active",
      profile: { public_slug: "andy-hah" },
    }),
    null,
  );
  assert.equal(AGENT_SHARE_MESSAGES.missingProfile, "此帳戶尚未連結代理個人檔案");
});
