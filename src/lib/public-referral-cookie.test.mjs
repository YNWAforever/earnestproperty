import assert from "node:assert/strict";
import test from "node:test";

import {
  PUBLIC_REFERRAL_COOKIE,
  PUBLIC_REFERRAL_MAX_AGE_SECONDS,
  normalizePublicReferralKey,
  normalizePublicReferralPreview,
  publicReferralCookieOptions,
  publicReferralTarget,
  readPublicReferralCookie,
  resolvePublicReferralIdentity,
} from "./public-referral-cookie.js";

const AGENT_A = {
  id: "11111111-1111-4111-8111-111111111111",
  public_slug: "andy",
  name_zh: "陳大文",
};
const AGENT_B = {
  id: "22222222-2222-4222-8222-222222222222",
  public_slug: "kenneth",
  name_zh: "李小明",
};
const agents = new Map([
  [AGENT_A.id, AGENT_A],
  [AGENT_A.public_slug, AGENT_A],
  [AGENT_B.id, AGENT_B],
  [AGENT_B.public_slug, AGENT_B],
]);
const lookup = async (key) => agents.get(key) ?? null;

test("referral cookie is HTTP-only, host-wide and persists for 30 days", () => {
  assert.equal(PUBLIC_REFERRAL_COOKIE, "ep_ref");
  assert.equal(PUBLIC_REFERRAL_MAX_AGE_SECONDS, 2_592_000);
  assert.deepEqual(publicReferralCookieOptions("https://www.earnestproperty.com/property/A1"), {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: 2_592_000,
  });
  assert.equal(publicReferralCookieOptions("http://127.0.0.1:3000/").secure, false);
  assert.equal(publicReferralCookieOptions("not a url").secure, false);
});

test("cookie parsing ignores unrelated and malformed values", () => {
  assert.equal(readPublicReferralCookie("x=1; ep_ref=andy; theme=dark"), "andy");
  assert.equal(readPublicReferralCookie("ep_ref=%E0%A4%A"), null);
  assert.equal(readPublicReferralCookie("ep_ref=../../etc/passwd"), null);
  assert.equal(readPublicReferralCookie(undefined), null);
  assert.equal(normalizePublicReferralKey(AGENT_A.id.toUpperCase()), AGENT_A.id);
});

test("a valid personal link saves and switches the Sales for 30 days", async () => {
  const first = await resolvePublicReferralIdentity({
    requested: "andy",
    cookieHeader: "",
    lookup,
  });
  assert.equal(first.profile, AGENT_A);
  assert.equal(first.persistKey, "andy");
  assert.equal(first.openedViaRequested, true);

  const switched = await resolvePublicReferralIdentity({
    requested: "kenneth",
    cookieHeader: "ep_ref=andy",
    lookup,
  });
  assert.equal(switched.profile, AGENT_B);
  assert.equal(switched.persistKey, "kenneth");

  for (const page of ["/", "/listings", "/estate/bellagio", "/property/S1234"]) {
    const returned = await resolvePublicReferralIdentity({
      requested: null,
      cookieHeader: "ep_ref=kenneth",
      lookup,
    });
    assert.equal(returned.profile, AGENT_B, page);
    assert.equal(returned.persistKey, null, page);
    assert.equal(returned.openedViaRequested, false, page);
  }
});

test("unknown links do not replace or erase an existing Sales, and an expired cookie does nothing", async () => {
  for (const requested of ["unknown", "<script>", "", null]) {
    const result = await resolvePublicReferralIdentity({
      requested,
      cookieHeader: "ep_ref=andy",
      lookup,
    });
    assert.equal(result.profile, AGENT_A);
    assert.equal(result.persistKey, null);
  }
  const noCookie = await resolvePublicReferralIdentity({
    requested: "unknown",
    cookieHeader: "",
    lookup,
  });
  assert.deepEqual(noCookie, {
    profile: null,
    persistKey: null,
    openedViaRequested: false,
    preview: false,
  });
  const expired = await resolvePublicReferralIdentity({
    requested: null,
    cookieHeader: "",
    lookup,
  });
  assert.equal(expired.profile, null);
});

test("link opens are classified without storing visitor data", () => {
  assert.deepEqual(publicReferralTarget("/property/B059390"), {
    entityType: "listing",
    listingNo: "B059390",
  });
  assert.deepEqual(publicReferralTarget("/shortlist"), {
    entityType: "shortlist",
    listingNo: null,
  });
  for (const path of ["/", "/listings", "/agents/andy", "/property/<bad>", null]) {
    assert.deepEqual(publicReferralTarget(path), {
      entityType: "agent_hub",
      listingNo: null,
    });
  }
});

test("staff preview is only the exact preview flag and does not persist identity", async () => {
  assert.equal(normalizePublicReferralPreview("1"), true);
  assert.equal(normalizePublicReferralPreview("true"), false);
  assert.equal(normalizePublicReferralPreview(1), true);
  assert.equal(normalizePublicReferralPreview('"1"'), true);
  const preview = await resolvePublicReferralIdentity({
    requested: "andy",
    preview: "1",
    cookieHeader: "ep_ref=kenneth",
    lookup,
  });
  assert.equal(preview.profile, AGENT_A);
  assert.equal(preview.persistKey, null);
  assert.equal(preview.openedViaRequested, false);
  assert.equal(preview.preview, true);
  const ignored = await resolvePublicReferralIdentity({
    requested: "andy",
    preview: "yes",
    cookieHeader: "",
    lookup,
  });
  assert.equal(ignored.preview, false);
  assert.equal(ignored.persistKey, "andy");
});
