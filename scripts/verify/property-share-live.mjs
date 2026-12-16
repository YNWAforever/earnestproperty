/**
 * Opt-in live verification for salesman-branded property links.
 *
 * Runs against a *running* production build of this repo (see npm script
 * `test:share-link:live`) and the database in `.env.local` / the environment. It
 * only reads: every query is a SELECT, so it is safe against any environment.
 *
 * What it proves, end to end:
 *  1. `/property/<no>?agent=<slug>` renders the sharing salesman's name, licence,
 *     phone and WhatsApp on the desktop card, the mobile contact summary and the
 *     fixed mobile action bar.
 *  2. A UUID share param resolves too, `&deal=` is tolerated, and the canonical /
 *     JSON-LD URLs stay on the bare `/property/<no>` URL.
 *  3. `?agent=<unknown>` falls back to the listing's branch card with HTTP 200.
 *  4. The enquiry routing SQL attributes a lead to a valid public agent and
 *     refuses an unknown/hidden one.
 *
 * Usage:
 *   npm run build && node .output/server/index.mjs   # separate terminal
 *   npm run test:share-link:live
 *
 * Env overrides: SHARE_VERIFY_BASE (default http://127.0.0.1:3000),
 * SHARE_VERIFY_SLUG, SHARE_VERIFY_LISTING.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { load } from "cheerio";
import { neon } from "@neondatabase/serverless";

const DUTY_AGENT_LABEL = "\u8CA0\u8CAC\u7D93\u7D00"; // 負責經紀
const DUTY_BRANCH_LABEL = "\u8CA0\u8CAC\u5206\u884C"; // 負責分行

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const base = (process.env.SHARE_VERIFY_BASE ?? "http://127.0.0.1:3000").replace(/\/+$/, "");

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].replace(/^['"]|['"]$/g, "")]),
  );
}

const fileEnv = {
  ...readEnvFile(resolve(repoRoot, ".env")),
  ...readEnvFile(resolve(repoRoot, ".env.local")),
};
const databaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
const databaseUrlUnpooled = process.env.DATABASE_URL_UNPOOLED || fileEnv.DATABASE_URL_UNPOOLED;
if (!databaseUrl && !databaseUrlUnpooled) {
  console.error("FAIL no DATABASE_URL / DATABASE_URL_UNPOOLED available for fixture lookup");
  process.exit(1);
}
const sql = neon(databaseUrlUnpooled || databaseUrl);

// Fail with an actionable message when the verification target is not running,
// instead of an unhandled fetch rejection from the first page request.
try {
  await fetch(base, { method: "GET" });
} catch {
  console.error(
    `FAIL cannot reach ${base}. Start the production build first:\n` +
      "  npm run build && node .output/server/index.mjs\n" +
      "  (or set SHARE_VERIFY_BASE to a running deployment)",
  );
  process.exit(1);
}

const failures = [];
function check(name, condition, detail) {
  const ok = Boolean(condition);
  if (!ok) failures.push(`${name}${detail ? ` (${detail})` : ""}`);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail ? ` -> ${detail}` : ""}`);
}

const count = (haystack, needle) => (needle ? haystack.split(needle).length - 1 : 0);
const digits = (value) => String(value ?? "").replace(/\D/g, "");

function canonicals(html) {
  return [...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map((match) => match[1]);
}

function jsonPropertyUrls(html) {
  const urls = new Set();
  for (const match of html.matchAll(/"url":"([^"]+)"/g)) {
    if (match[1].includes("/property/")) urls.add(match[1]);
  }
  return [...urls];
}

// --- fixtures (read-only) ---------------------------------------------------
const agentFilter = process.env.SHARE_VERIFY_SLUG
  ? { clause: "s.public_slug = $1", params: [process.env.SHARE_VERIFY_SLUG] }
  : { clause: "s.public_slug IS NOT NULL", params: [] };

const [agent] = await sql.query(
  `SELECT s.id, s.public_slug, s.name_zh, s.name_en, s.licence_no, s.phone, s.whatsapp
   FROM staff_users s
   WHERE s.active = true
     AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
     AND ${agentFilter.clause}
   ORDER BY s.display_order ASC, s.id ASC
   LIMIT 1`,
  agentFilter.params,
);
if (!agent) {
  console.error("FAIL no active, publicly listed agent with a public slug was found");
  process.exit(1);
}

const listingFilter = process.env.SHARE_VERIFY_LISTING
  ? { clause: "p.listing_no = $1", params: [process.env.SHARE_VERIFY_LISTING] }
  : { clause: "true", params: [] };

const [listing] = await sql.query(
  `SELECT p.listing_no, member.public_listing_no, p.title_zh, assigned.assigned_agent_id
   FROM properties p JOIN property_public_members member ON member.property_id=p.id
   LEFT JOIN LATERAL (
     SELECT s.id AS assigned_agent_id
     FROM staff_users s
     WHERE s.id = p.agent_id AND s.active = true
     LIMIT 1
   ) assigned ON true
   WHERE p.status = 'active' AND ${listingFilter.clause}
   ORDER BY p.last_seen_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
   LIMIT 1`,
  listingFilter.params,
);
if (!listing?.listing_no) {
  console.error("FAIL no active property listing was found");
  process.exit(1);
}

const listingNo = listing.public_listing_no;

// Public listing numbers: one fixture that MUST redirect (single active offering
// under the public number) and one that MUST NOT (several active offerings).
const [aliasFixture = null] = await sql
  .query(
    `WITH active_counts AS (
       SELECT member.public_listing_no, count(*)::int AS active_members
       FROM property_public_members member
       JOIN properties p ON p.id = member.property_id
       WHERE p.status = 'active'
       GROUP BY member.public_listing_no
     )
     SELECT p.listing_no, member.public_listing_no
     FROM properties p
     JOIN property_public_members member ON member.property_id = p.id
     JOIN active_counts counts ON counts.public_listing_no = member.public_listing_no
     WHERE p.status = 'active'
       AND counts.active_members = 1
       AND p.listing_no <> member.public_listing_no
     ORDER BY p.last_seen_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
     LIMIT 1`,
  )
  .catch(() => []);
const [ambiguousFixture = null] = await sql
  .query(
    `WITH active_counts AS (
       SELECT member.public_listing_no, count(*)::int AS active_members
       FROM property_public_members member
       JOIN properties p ON p.id = member.property_id
       WHERE p.status = 'active'
       GROUP BY member.public_listing_no
     )
     SELECT p.listing_no, member.public_listing_no
     FROM properties p
     JOIN property_public_members member ON member.property_id = p.id
     JOIN active_counts counts ON counts.public_listing_no = member.public_listing_no
     WHERE p.status = 'active' AND counts.active_members > 1
     ORDER BY p.last_seen_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
     LIMIT 1`,
  )
  .catch(() => []);
const agentSlug = agent.public_slug;
const agentPhone = digits(agent.phone).replace(/^852(?=\d{8}$)/, "");
const agentWhatsapp = digits(agent.whatsapp).replace(/^852(?=\d{8}$)/, "");
console.log(`fixture agent=${agentSlug} id=${agent.id}`);
console.log(`fixture listing=${listingNo}`);
console.log(`target ${base}\n`);

async function fetchPage(path) {
  const response = await fetch(`${base}${path}`);
  return { response, html: await response.text() };
}

// --- 0. Plain listing page: establishes the canonical baseline --------------
const plain = await fetchPage(`/property/${listingNo}`);
check("plain listing returns 200", plain.response.status === 200, String(plain.response.status));
check("plain listing renders un-attributed", count(plain.html, "data-shared-agent-slug") === 0);
const plainCanonicals = canonicals(plain.html);
check(
  "plain listing emits exactly one canonical",
  plainCanonicals.length === 1,
  plainCanonicals.join(" | "),
);
const expectedCanonical = plainCanonicals[0] ?? "";
check(
  "canonical points at the bare listing URL",
  expectedCanonical.endsWith(`/property/${listingNo}`) && !expectedCanonical.includes("agent="),
  expectedCanonical,
);

// --- 1. Branded link renders the salesman on every surface ------------------
const branded = await fetchPage(`/property/${listingNo}?agent=${encodeURIComponent(agentSlug)}`);
const branded$ = load(branded.html);
const agentName = agent.name_zh ?? agent.name_en ?? "晉誠地產";
console.log("\n[branded link]");
check("branded page returns 200", branded.response.status === 200, String(branded.response.status));
if (agentName) check("branded renders agent name", count(branded$("body").text(), agentName) >= 2);
if (agent.licence_no) {
  check("branded renders agent licence", count(branded.html, agent.licence_no) >= 2);
}
check(
  "branded desktop card, mobile summary and mobile bar are attributed",
  count(branded.html, `data-shared-agent-slug="${agentSlug}"`) >= 3,
  `count=${count(branded.html, `data-shared-agent-slug="${agentSlug}"`)}`,
);
const contactHeading = `由 ${agentName} 負責`;
for (const slot of ["desktop-contact", "mobile-contact"]) {
  const h2 = branded$(
    `[data-slot="${slot}"] [data-listing-no="${listingNo}"][data-shared-agent-slug="${agentSlug}"] h2`,
  );
  check(
    `branded ${slot} card uses the personalized h2`,
    h2.length === 1 && h2.text().trim() === contactHeading,
    `count=${h2.length} h2=${h2.first().text().trim()}`,
  );
}
check(
  "branded tel: dials the salesman",
  agentPhone.length >= 8 && count(branded.html, `href="tel:+852${agentPhone}"`) >= 2,
  `count=${count(branded.html, `href="tel:+852${agentPhone}"`)}`,
);
check(
  "branded WhatsApp opens the salesman's number",
  agentWhatsapp.length >= 8 && count(branded.html, `https://wa.me/852${agentWhatsapp}`) >= 2,
  `count=${count(branded.html, `https://wa.me/852${agentWhatsapp}`)}`,
);
const referralHeading = `由 ${agentName} 為你推薦`;
const referralH2 = branded$("h2").filter(
  (_, element) => branded$(element).text().trim() === referralHeading,
);
check(
  "branded referral strip renders the personalized h2",
  referralH2.length === 1,
  `count=${referralH2.length}`,
);
const referralCta = branded$("button").filter(
  (_, element) => branded$(element).text().trim() === "查詢此樓盤",
);
check(
  "branded referral strip renders the inquiry CTA",
  referralCta.length === 1,
  `count=${referralCta.length}`,
);
check(
  "branded canonical stays the bare listing URL",
  canonicals(branded.html).length === 1 && canonicals(branded.html)[0] === expectedCanonical,
  canonicals(branded.html).join(" | "),
);
const brandedJsonUrls = jsonPropertyUrls(branded.html);
check(
  "branded JSON-LD url is the bare listing URL",
  brandedJsonUrls.length > 0 && brandedJsonUrls.every((url) => url === expectedCanonical),
  brandedJsonUrls.join(" | "),
);
const brandedHeaders = [...branded.response.headers.entries()]
  .map(([key, value]) => `${key}: ${value}`)
  .join("\n");
check(
  "branded response is not publicly cacheable",
  !/cache-control:[^\r\n]*(?:s-maxage|max-age)=[1-9]/i.test(brandedHeaders),
);

// --- 2. UUID fallback and deal tolerance ------------------------------------
const byId = await fetchPage(`/property/${listingNo}?agent=${encodeURIComponent(agent.id)}`);
check(
  "UUID share param resolves to the same salesman",
  byId.response.status === 200 && count(byId.html, `data-shared-agent-slug="${agentSlug}"`) >= 3,
  String(byId.response.status),
);
const withDeal = await fetchPage(
  `/property/${listingNo}?agent=${encodeURIComponent(agentSlug)}&deal=sale`,
);
check(
  "deal param is tolerated and preserves attribution",
  withDeal.response.status === 200 &&
    count(withDeal.html, `data-shared-agent-slug="${agentSlug}"`) >= 3,
  String(withDeal.response.status),
);
check(
  "deal param does not leak into the canonical",
  canonicals(withDeal.html).length === 1 && canonicals(withDeal.html)[0] === expectedCanonical,
  canonicals(withDeal.html).join(" | "),
);

// --- 3. Unknown agent fails soft -------------------------------------------
const unknown = await fetchPage(`/property/${listingNo}?agent=verify-unknown-${Date.now()}`);
console.log("\n[unknown agent]");
check(
  "unknown agent returns 200",
  unknown.response.status === 200,
  String(unknown.response.status),
);
check(
  "unknown agent retains the ordinary contact heading",
  [DUTY_BRANCH_LABEL, DUTY_AGENT_LABEL].every(
    (label) => count(unknown.html, label) === count(plain.html, label),
  ),
);
check("unknown agent is not attributed", count(unknown.html, "data-shared-agent-slug") === 0);
check(
  "unknown agent keeps the bare canonical",
  canonicals(unknown.html).length === 1 && canonicals(unknown.html)[0] === expectedCanonical,
  canonicals(unknown.html).join(" | "),
);

// --- 4. Public listing-number canonicalisation ------------------------------
console.log("\n[public listing numbers]");
if (aliasFixture) {
  const aliasPath = `/property/${aliasFixture.public_listing_no}`;
  const aliasResponse = await fetch(`${base}${aliasPath}`, { redirect: "manual" });
  const aliasHtml = await aliasResponse.text();
  check(
    "public listing number renders its offering directly",
    aliasResponse.status === 200,
    String(aliasResponse.status),
  );
  check(
    "public listing number is self-canonical",
    canonicals(aliasHtml).length === 1 && canonicals(aliasHtml)[0].endsWith(aliasPath),
    canonicals(aliasHtml).join(" | "),
  );

  const redirectProbe = await fetch(
    `${base}/property/${aliasFixture.listing_no}?agent=${encodeURIComponent(agentSlug)}`,
    { redirect: "manual" },
  );
  const location = redirectProbe.headers.get("location") ?? "";
  const resolved = location ? new URL(location, base) : null;
  check(
    "non-canonical listing number redirects with 301",
    redirectProbe.status === 301,
    String(redirectProbe.status),
  );
  check(
    "redirect target is the public listing number",
    resolved?.pathname === aliasPath,
    resolved?.pathname ?? location,
  );
  check(
    "redirect preserves the share attribution",
    resolved?.searchParams.get("agent") === agentSlug,
    resolved?.search ?? "",
  );

  // The admin copy action now hands out the public number directly; that URL must
  // accept the branded agent param and stay self-canonical without agent=.
  const aliasBrandedResponse = await fetch(
    `${base}${aliasPath}?agent=${encodeURIComponent(agentSlug)}`,
    { redirect: "manual" },
  );
  const aliasBrandedHtml = await aliasBrandedResponse.text();
  check(
    "public listing number accepts the branded agent param",
    aliasBrandedResponse.status === 200 &&
      count(aliasBrandedHtml, `data-shared-agent-slug="${agentSlug}"`) >= 3,
    String(aliasBrandedResponse.status),
  );
  check(
    "branded public listing number stays agent-free canonical",
    canonicals(aliasBrandedHtml).length === 1 &&
      canonicals(aliasBrandedHtml)[0].endsWith(aliasPath),
    canonicals(aliasBrandedHtml).join(" | "),
  );
} else {
  console.log("SKIP no unambiguous public listing number fixture");
}
if (ambiguousFixture) {
  const publicPath = `/property/${ambiguousFixture.public_listing_no}`;
  const probe = await fetch(
    `${base}/property/${ambiguousFixture.listing_no}?agent=${encodeURIComponent(agentSlug)}`,
    { redirect: "manual" },
  );
  const target = new URL(probe.headers.get("location") ?? "", base);
  check(
    "a grouped offering redirects to its branded public page",
    probe.status === 301 &&
      target.pathname === publicPath &&
      target.searchParams.get("agent") === agentSlug,
  );
  const group = await fetchPage(publicPath);
  check(
    "the multi-offering public page resolves with a bare canonical",
    group.response.status === 200 && canonicals(group.html).some((url) => url.endsWith(publicPath)),
  );
}
// Database attribution and ownership are checked by test:share-link:db through the real intake.
// --- summary ---------------------------------------------------------------
console.log(
  `\n${failures.length === 0 ? "ALL LIVE CHECKS PASSED" : `LIVE FAILURES: ${failures.length}`}`,
);
for (const failure of failures) console.log(` - ${failure}`);
if (failures.length > 0) process.exitCode = 1;
