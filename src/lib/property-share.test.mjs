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

test("friendly captions use the right voice and only promise direct WhatsApp when available", async () => {
  const { buildAgentShareMessage } = await share();
  const url = "https://earnestproperty.vercel.app/property/B059390?agent=andy-hah";
  const base = {
    listingNo: "B059390",
    listingTitle: "2房海景",
    estateName: "碧堤半島",
    priceLabel: "售 HK$1,268萬",
    bedroomsLabel: "2 房",
    areaLabel: "實用 650 呎",
    agentName: "夏安迪",
    url,
  };

  const self = buildAgentShareMessage({ ...base, hasDirectWhatsapp: true });
  assert.match(self, /^你好！我係晉誠地產 夏安迪，想介紹呢個樓盤俾你：/);
  assert.match(self, /碧堤半島 2房海景/);
  assert.match(self, /售 HK\$1,268萬｜2 房｜實用 650 呎/);
  assert.match(self, /直接 WhatsApp 我：/);
  assert.ok(self.endsWith(url));

  const referral = buildAgentShareMessage({
    ...base,
    shareAs: "referral",
    hasDirectWhatsapp: true,
  });
  assert.match(referral, /^你好！晉誠地產 夏安迪 想介紹呢個樓盤俾你：/);
  assert.doesNotMatch(referral, /我係晉誠地產/);
  assert.match(referral, /直接 WhatsApp 夏安迪：/);

  const companyFallback = buildAgentShareMessage({
    ...base,
    hasDirectWhatsapp: false,
  });
  assert.doesNotMatch(companyFallback, /直接 WhatsApp/);
  assert.match(companyFallback, /睇樓盤詳情同查詢：/);

  const numberOnly = buildAgentShareMessage({
    listingNo: "B059390",
    agentName: "夏安迪",
    url,
  });
  assert.match(numberOnly, /樓盤 B059390/);
});

test("slug suggestions are printable, bounded and fall back to a stable staff id", async () => {
  const { suggestAgentPublicSlug } = await share();

  assert.equal(suggestAgentPublicSlug({ nameEn: "  André Chan  " }), "andre-chan");
  assert.equal(suggestAgentPublicSlug({ nameEn: "Chan, Tai-Man" }), "chan-tai-man");
  assert.equal(suggestAgentPublicSlug({ nameEn: "A".repeat(60) }), "a".repeat(48));
  assert.equal(
    suggestAgentPublicSlug({ nameEn: "", staffId: "DA388A39-C87E-47B2-BD64-97A3E5F41420" }),
    "agent-da388a39",
  );
  assert.equal(suggestAgentPublicSlug({ nameEn: "陳大文", staffId: "" }), "");
});

test("agent hub helpers build the canonical public path and friendly caption", async () => {
  const { buildAgentHubPath, buildAgentHubUrl, buildAgentHubShareMessage } = await share();
  assert.equal(buildAgentHubPath("andy-hah"), "/agents/andy-hah");
  assert.equal(buildAgentHubPath("bad slug"), "/agents");
  assert.equal(
    buildAgentHubUrl({ siteUrl: "https://www.earnestproperty.com/", agentSlug: "andy-hah" }),
    "https://www.earnestproperty.com/agents/andy-hah",
  );
  const caption = buildAgentHubShareMessage({
    agentName: "夏安迪",
    saleCount: 2,
    rentCount: 1,
    hasDirectWhatsapp: true,
    url: "https://www.earnestproperty.com/agents/andy-hah",
  });
  assert.match(caption, /2 個出售 · 1 個出租/);
  assert.match(caption, /直接 WhatsApp 我/);
  const referral = buildAgentHubShareMessage({
    agentName: "夏安迪",
    shareAs: "referral",
    hasDirectWhatsapp: false,
    url: "https://www.earnestproperty.com/agents/andy-hah",
  });
  assert.match(referral, /介紹晉誠地產 夏安迪 嘅樓盤主頁/);
  assert.doesNotMatch(referral, /直接 WhatsApp/);
});

test("share channels accept only the six exact values", async () => {
  const { SHARE_VIA_VALUES, normalizeShareVia } = await share();
  const channels = ["copy", "whatsapp", "native", "poster", "shortlist", "hub"];

  assert.deepEqual(SHARE_VIA_VALUES, channels);
  for (const channel of channels) {
    assert.equal(normalizeShareVia(channel), channel);
    assert.equal(normalizeShareVia(channel.toUpperCase()), null);
    assert.equal(normalizeShareVia(` ${channel} `), null);
  }
  for (const value of [undefined, null, "", " ", "email", "constructor", 42, ["copy"]]) {
    assert.equal(normalizeShareVia(value), null);
  }
});

test("share channels have exact zh-HK labels", async () => {
  const { shareChannelLabel } = await share();
  const labels = {
    copy: "複製連結",
    whatsapp: "WhatsApp",
    native: "手機分享",
    poster: "海報／QR",
    shortlist: "精選清單",
    hub: "代理主頁",
  };

  for (const [channel, label] of Object.entries(labels)) {
    assert.equal(shareChannelLabel(channel), label);
  }
  for (const value of [undefined, null, "email", "constructor", "COPY", " copy "]) {
    assert.equal(shareChannelLabel(value), "");
  }
});

test("share URLs carry valid channels and omit invalid channels", async () => {
  const { buildPropertySharePath, buildPropertyShareUrl } = await share();
  const input = { listingNo: "B059390", agentSlug: "andy-hah", via: "poster" };

  assert.equal(buildPropertySharePath(input), "/property/B059390?agent=andy-hah&via=poster");
  assert.equal(
    buildPropertyShareUrl({
      ...input,
      deal: "sale",
      siteUrl: "https://earnestproperty.vercel.app/",
    }),
    "https://earnestproperty.vercel.app/property/B059390?agent=andy-hah&deal=sale&via=poster",
  );
  assert.equal(
    buildPropertySharePath({ ...input, via: "POSTER" }),
    "/property/B059390?agent=andy-hah",
  );
});

test("share search keeps only recognized attribution parameters", async () => {
  const { buildPropertyShareSearch } = await share();
  const input = { agent: "andy-hah", deal: "sale", via: "shortlist", junk: "x" };

  assert.deepEqual(buildPropertyShareSearch(input), {
    agent: "andy-hah",
    deal: "sale",
    via: "shortlist",
  });
  assert.deepEqual(buildPropertyShareSearch({ ...input, via: "other" }), {
    agent: "andy-hah",
    deal: "sale",
  });
  assert.deepEqual(buildPropertyShareSearch({ ...input, preview: "1" }), {
    agent: "andy-hah",
    deal: "sale",
    via: "shortlist",
    preview: "1",
  });
  assert.deepEqual(buildPropertyShareSearch({ ...input, preview: "yes" }), {
    agent: "andy-hah",
    deal: "sale",
    via: "shortlist",
  });
});
