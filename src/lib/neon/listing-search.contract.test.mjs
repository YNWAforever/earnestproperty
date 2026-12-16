import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";
import { unexpectedBlogReadUrl } from "./test-helpers/unexpected-blog-read.mjs";
import { pathToFileURL } from "node:url";

// Same harness as agent-profiles.contract.test.mjs: public-data.server.ts is
// loaded as a data: URL module with getSql() stubbed to a recorder, so these
// tests exercise the REAL exported searchListings() -- and therefore the real
// SQL string and param array listingWhere builds -- without a live Neon
// connection or exporting listingWhere itself as new public surface.

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");

const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;

function inlineRelativeImports(source, dir) {
  return source.replace(/from "\.\/([\w.-]+?)(?:\.js)?"/g, (match, name) => {
    for (const candidate of [`${name}.ts`, `${name}.js`]) {
      const path = join(root, dir, candidate);
      if (!existsSync(path)) continue;
      const code = readFileSync(path, "utf8");
      return `from "${dataUrl(candidate.endsWith(".ts") ? transpile(code) : code)}"`;
    }
    return match;
  });
}

async function importPublicDataServerWithInjectedQuery(query) {
  globalThis.__listingSearchContractQuery = query;
  const dbUrl = dataUrl(
    "export const getSql = () => ({ query: (...args) => globalThis.__listingSearchContractQuery(...args) });",
  );
  const executable = inlineRelativeImports(
    transpile(read("src/lib/neon/public-data.server.ts"))
      .replace('import "@tanstack/react-start/server-only";', "")
      .replace('from "./blog-public.server"', `from "${unexpectedBlogReadUrl}"`)
      .replace('from "./db.server"', `from "${dbUrl}"`)
      .replace(
        'import("../mls/public-source-metadata.mjs")',
        `import("${pathToFileURL(join(root, "src/lib/mls/public-source-metadata.mjs")).href}")`,
      )
      .replace(
        'import("../mls/public-source-location.mjs")',
        `import("${pathToFileURL(join(root, "src/lib/mls/public-source-location.mjs")).href}")`,
      ),
    "src/lib/neon",
  );

  return import(dataUrl(executable));
}

/** Records every statement searchListings issues; returns shapes the mapper accepts. */
function recorder() {
  const calls = [];
  const query = async (text, params) => {
    calls.push({ text, params: params ?? [] });
    return /count\(\*\)/.test(text) ? [{ total: 0 }] : [];
  };
  return { calls, query };
}

async function runSearch(input) {
  const { calls, query } = recorder();
  const server = await importPublicDataServerWithInjectedQuery(query);
  await server.searchListings(input);
  assert.equal(calls.length, 2, "searchListings issues one count query and one row query");
  const [count, rows] = calls;
  assert.match(count.text, /count\(\*\)/);
  return { count, rows };
}

test("sitemap lists only groups with a current active offering", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE properties (
        id TEXT PRIMARY KEY, deal_type TEXT, status TEXT,
        source_updated_at TEXT, last_seen_at TEXT, updated_at TEXT, created_at TEXT,
        source_authority TEXT
      );
      CREATE TABLE property_public_members (property_id TEXT, public_listing_no TEXT);
    `);
    const insertProperty = db.prepare(
      "INSERT INTO properties (id, deal_type, status, source_updated_at, last_seen_at, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const insertMember = db.prepare("INSERT INTO property_public_members VALUES (?, ?)");
    for (const [id, publicNo, dealType, status, date] of [
      ["old-sale", "P-001", "sale", "active", "2026-01-01"],
      ["new-sale", "P-001", "sale", "sold", "2026-02-01"],
      ["old-dual", "P-002", "sale", "active", "2026-01-01"],
      ["new-dual", "P-002", "sale", "sold", "2026-02-01"],
      ["rent-dual", "P-002", "rent", "active", "2026-03-01"],
      ["live-sale", "P-003", "sale", "active", "2026-04-01"],
      ["old-draft", "P-004", "sale", "active", "2026-01-01"],
      ["new-draft", "P-004", "sale", "draft", "2026-05-01"],
    ]) {
      insertProperty.run(id, dealType, status, date, date, date, date);
      insertMember.run(id, publicNo);
    }
    const server = await importPublicDataServerWithInjectedQuery(async (sql, params = []) =>
      db.prepare(sql).all(...params),
    );
    const rows = await server.fetchSitemapListings();
    assert.deepEqual(
      rows.map((row) => row.public_listing_no),
      ["P-002", "P-003"],
    );
  } finally {
    db.close();
  }
});
test("direct listing filters reject invalid deal and numeric values before SQL", async () => {
  const { calls, query } = recorder();
  const server = await importPublicDataServerWithInjectedQuery(query);
  const base = { deal: "sale", page: 1, pageSize: 12 };

  await assert.rejects(
    server.searchListings({ ...base, deal: "unknown" }),
    /INVALID_PUBLIC_FILTER/,
  );
  await assert.rejects(
    server.searchListings({ ...base, minPrice: "many" }),
    /INVALID_PUBLIC_FILTER/,
  );
  await assert.rejects(
    server.searchListings({ ...base, minArea: Infinity }),
    /INVALID_PUBLIC_FILTER/,
  );
  await assert.rejects(
    server.searchListings({ ...base, minPrice: 1e308 }),
    /INVALID_PUBLIC_FILTER/,
  );
  await assert.rejects(server.searchListings({ ...base, bedrooms: 5 }), /INVALID_PUBLIC_FILTER/);
  assert.equal(calls.length, 0, "invalid filters must not query Neon");
});

// fetchFeaturedProperties shares the same harness -- it lives in the same
// module and the audit's 精選筍盤 finding (1 of 398 listings shown) is the same
// class of bug as the price/keyword issues above: a filter that only ever
// matched hand-flagged rows, which normalize-old-site.mjs never sets.
test("homepage inventory uses newest ordering without hiding unfeatured new stock", async () => {
  const { calls, query } = recorder();
  const server = await importPublicDataServerWithInjectedQuery(query);
  // Takes an options object since the 2026-09-07 client feedback added the
  // region scope and the promotion-tier ordering (網頁07092026.docx p5).
  await server.fetchFeaturedProperties({ limit: 6 });

  // The first call is the one-off probe for mls_source_promotion_tiers; the
  // recorder's stub answers it with no rows, so the tier ranking is off and
  // this test still asserts the unranked baseline order it was written for.
  const listingCalls = calls.filter(
    (call) => !call.text.includes("to_regclass('mls_source_promotion_tiers')"),
  );
  assert.equal(listingCalls.length, 1);
  const [call] = listingCalls;
  assert.doesNotMatch(
    call.text,
    /featured = true/,
    "must not filter out every listing nobody has hand-flagged as featured",
  );
  assert.match(call.text, /ORDER BY p\.created_at DESC, p\.id ASC/);
  const candidates = call.text.slice(call.text.indexOf("eligible_candidates AS"));
  assert.doesNotMatch(candidates, /p\.featured DESC|p\.last_seen_at DESC/);
  assert.deepEqual(call.params, [6], "the limit handed to SQL is still the display limit");
});

test("featured feed bounds directly supplied limits", async () => {
  const { calls, query } = recorder();
  const server = await importPublicDataServerWithInjectedQuery(query);
  await server.fetchFeaturedProperties({ limit: 1e308 });
  assert.equal(calls.at(-1).params.at(-1), 6);
  await server.fetchFeaturedProperties({ limit: 1_000 });
  assert.equal(calls.at(-1).params.at(-1), 100);
});

test("oversized public scope arrays are rejected before SQL", async () => {
  const { calls, query } = recorder();
  const server = await importPublicDataServerWithInjectedQuery(query);
  const scope = {
    districtSlugs: ["sham-tseng"],
    estateSlugs: [],
    textAliases: Array.from({ length: 1_000 }, (_, index) => "alias-" + index),
    outOfScopeTextAliases: [],
    limit: 6,
  };

  await assert.rejects(server.fetchCorridorInventory(scope), /INVALID_PUBLIC_SCOPE/);
  await assert.rejects(
    server.fetchCorridorInventory({ ...scope, textAliases: ["x".repeat(1_000)] }),
    /INVALID_PUBLIC_SCOPE/,
  );
  await assert.rejects(
    server.fetchCorridorInventory({
      ...scope,
      districtSlugs: Array.from({ length: 48 }, (_, index) => "district-" + index),
      estateSlugs: Array.from({ length: 64 }, (_, index) => "estate-" + index),
      textAliases: Array.from({ length: 48 }, (_, index) => "alias-" + index),
      outOfScopeTextAliases: Array.from({ length: 48 }, (_, index) => "exclude-" + index),
    }),
    /INVALID_PUBLIC_SCOPE/,
  );
  await assert.rejects(
    server.fetchCorridorInventory({
      ...scope,
      textAliases: [],
      estateSlugs: Array.from({ length: 129 }, (_, index) => "estate-" + index),
    }),
    /INVALID_PUBLIC_SCOPE/,
  );
  await assert.rejects(
    server.fetchEstatesBySlugs({
      slugs: Array.from({ length: 1_000 }, (_, index) => "estate-" + index),
    }),
    /INVALID_PUBLIC_SCOPE/,
  );
  assert.equal(calls.length, 0, "oversized scopes must not query Neon");
});
test("keyword becomes one bound, escaped LIKE predicate on both queries", async () => {
  const { count, rows } = await runSearch({
    deal: "all",
    keyword: "碧堤半島",
    page: 1,
    pageSize: 12,
  });

  for (const call of [count, rows]) {
    assert.match(call.text, /LIKE '%' \|\| lower\(\$1\) \|\| '%' ESCAPE/);
    assert.equal(call.params[0], "碧堤半島");
    assert.doesNotMatch(call.text, /碧堤半島/, "the term must never be interpolated into SQL");
  }
  assert.deepEqual(rows.params, ["碧堤半島", 12, 0]);
});

test("the keyword haystack covers the identifying columns and excludes free prose", async () => {
  const { rows } = await runSearch({ deal: "all", keyword: "海韻", page: 1, pageSize: 12 });
  const haystack = rows.text.match(/concat_ws\(' ',[\s\S]*?\)/)?.[0] ?? "";

  for (const column of [
    "p.title_zh",
    "p.title_en",
    "p.address",
    "p.listing_no",
    "p.district_slug",
    "e.name_zh",
    "e.name_en",
    "e.slug",
  ]) {
    assert.ok(haystack.includes(column), `keyword must search ${column}`);
  }
  // description is the old site's meta description and name-drops
  // neighbouring estates; including it would make a search for one estate
  // return a different one.
  assert.doesNotMatch(haystack, /p\.description|p\.features/);
});

test("LIKE metacharacters in the keyword are escaped, not treated as wildcards", async () => {
  const { rows } = await runSearch({ deal: "all", keyword: "50%_off", page: 1, pageSize: 12 });
  assert.equal(rows.params[0], "50\\%\\_off");
});

test("a blank or whitespace-only keyword adds no predicate", async () => {
  for (const keyword of ["", "   ", undefined]) {
    const { rows } = await runSearch({ deal: "all", keyword, page: 1, pageSize: 12 });
    assert.doesNotMatch(rows.text, /LIKE/);
    assert.deepEqual(rows.params, [12, 0]);
  }
});

test("an overlong keyword is clamped rather than scanned in full", async () => {
  const { rows } = await runSearch({
    deal: "all",
    keyword: "深".repeat(500),
    page: 1,
    pageSize: 12,
  });
  assert.equal(rows.params[0].length, 80);
});

test("deal=all drops price bounds instead of comparing across price scales", async () => {
  const { rows } = await runSearch({
    deal: "all",
    minPrice: 3_000_000,
    maxPrice: 8_000_000,
    page: 1,
    pageSize: 12,
  });

  assert.doesNotMatch(
    rows.text,
    /COALESCE\(p\.price, p\.rent\)/,
    "a sale budget must not be compared against rents",
  );
  assert.doesNotMatch(rows.text, />=|<=/);
  assert.deepEqual(rows.params, [12, 0]);
});

test("sale and rent scope the price bound to their own column", async () => {
  const sale = await runSearch({
    deal: "sale",
    minPrice: 3_000_000,
    maxPrice: 8_000_000,
    page: 2,
    pageSize: 12,
  });
  assert.match(sale.rows.text, /p\.price >= \$2/);
  assert.match(sale.rows.text, /p\.price <= \$3/);
  assert.deepEqual(sale.rows.params, ["sale", 3_000_000, 8_000_000, 12, 12]);

  const rent = await runSearch({ deal: "rent", maxPrice: 25_000, page: 1, pageSize: 12 });
  assert.match(rent.rows.text, /p\.rent <= \$2/);
  assert.deepEqual(rent.rows.params, ["rent", 25_000, 12, 0]);
});

test("bedrooms 0 filters for studios and 4 filters for four-or-more", async () => {
  const studio = await runSearch({ deal: "all", bedrooms: 0, page: 1, pageSize: 12 });
  assert.match(studio.rows.text, /p\.bedrooms = \$1/);
  assert.equal(studio.rows.params[0], 0);

  const large = await runSearch({ deal: "all", bedrooms: 4, page: 1, pageSize: 12 });
  assert.match(large.rows.text, /p\.bedrooms >= \$1/);
  assert.equal(large.rows.params[0], 4);
});

test("page size is clamped and offset derived from the page", async () => {
  const { rows } = await runSearch({ deal: "all", page: 3, pageSize: 1000 });
  assert.deepEqual(rows.params, [100, 200]);
});

test("an extreme page cannot send a non-finite or oversized SQL offset", async () => {
  for (const page of [1e308, Infinity, Number.MAX_SAFE_INTEGER + 1, 10_001]) {
    const { rows } = await runSearch({ deal: "all", page, pageSize: 12 });
    assert.deepEqual(rows.params, [12, 0], `page=${page} must fall back to page one`);
  }
});

test("agentId scopes results to one agent's listings, for the agent-profile linked-listings section", async () => {
  const { rows } = await runSearch({
    deal: "all",
    agentId: "agent-123",
    page: 1,
    pageSize: 6,
  });
  assert.match(rows.text, /p\.agent_id = \$1/);
  assert.deepEqual(rows.params, ["agent-123", 6, 0]);
});

test("every public listing filter stays a bound parameter", async () => {
  const { rows } = await runSearch({
    deal: "sale",
    keyword: "bellagio' OR 1=1 --",
    districtSlug: "sham-tseng",
    estateSlug: "bellagio",
    page: 1,
    pageSize: 12,
  });
  assert.doesNotMatch(rows.text, /OR 1=1/);
  assert.ok(rows.params.includes("bellagio' OR 1=1 --"));
});

test("the listings route forwards the keyword it already validates", () => {
  const route = read("src/routes/listings.tsx");

  // The zod schema accepted `keyword` all along, but the loader never passed
  // it to searchListings(), so the homepage hero search silently ignored it.
  assert.match(
    route,
    /searchListings\(\{[\s\S]*?keyword: deps\.keyword\?\.trim\(\) \|\| undefined/,
  );
  // Task 2 split the panel into a shared FilterFields component rendered
  // once for the desktop sidebar and once inside the mobile sheet -- both
  // copies are mounted simultaneously (desktop is `hidden lg:block`, not
  // unmounted), so the id is prefixed per-surface to stay unique rather
  // than the old bare "listing-keyword" literal.
  assert.match(route, /const keywordId = `\$\{idPrefix\}-listing-keyword`;/);
  assert.match(route, /id={keywordId}/);
  assert.match(route, /const \[keyword, setKeyword\] = useState\(initial\.keyword \?\? ""\)/);
  assert.match(route, /keyword: keyword\.trim\(\) \|\| undefined/);
  assert.doesNotMatch(
    route,
    /keyword: initial\.keyword,/,
    "apply() must send the panel's own keyword state so the user can edit or clear it",
  );
  assert.match(
    route,
    /setKeyword\(initial\.keyword \?\? ""\)/,
    "the resync effect must restore keyword too",
  );

  // Price is meaningless without a deal type (sale prices are in millions,
  // rents in thousands), so the inputs must be unavailable, not just ignored.
  assert.match(route, /const isAllDeals = deal === "all"/);
  assert.equal((route.match(/disabled=\{isAllDeals\}/g) ?? []).length, 2);
  assert.match(route, /minPrice: !isAllDeals && minPrice \?/);
  assert.match(route, /maxPrice: !isAllDeals && maxPrice \?/);
});

test("the keyword type is threaded through every layer of the query chain", () => {
  assert.match(
    read("src/lib/neon/public-data.types.ts"),
    /NeonListingFiltersInput = \{[\s\S]*?keyword\?: string;/,
  );
  assert.match(read("src/lib/queries.ts"), /ListingFilters = \{[\s\S]*?keyword\?: string;/);
});

test("sort, minArea, and maxArea are threaded through every layer of the query chain", () => {
  const types = read("src/lib/neon/public-data.types.ts");
  assert.match(
    types,
    /NeonListingSort = "newest" \| "price_asc" \| "price_desc" \| "area" \| "psf";/,
  );
  assert.match(types, /NeonListingFiltersInput = \{[\s\S]*?sort: NeonListingSort;/);
  assert.match(types, /NeonListingFiltersInput = \{[\s\S]*?minArea\?: number;/);
  assert.match(types, /NeonListingFiltersInput = \{[\s\S]*?maxArea\?: number;/);

  const queries = read("src/lib/queries.ts");
  assert.match(queries, /NeonListingSort/, "queries.ts must reuse the shared sort type");
  assert.match(queries, /ListingFilters = \{[\s\S]*?sort: NeonListingSort;/);
  assert.match(queries, /ListingFilters = \{[\s\S]*?minArea\?: number;/);
  assert.match(queries, /ListingFilters = \{[\s\S]*?maxArea\?: number;/);
});

test("estate options are deduped by canonical slug", () => {
  const queries = read("src/lib/queries.ts");
  assert.match(queries, /byCanonicalSlug/);
  assert.match(queries, /isAlreadyCanonical/);
});

test("listings.tsx sanitizes title_zh before it reaches JSON-LD and card render (DR-4)", () => {
  const route = read("src/routes/listings.tsx");

  assert.match(route, /import \{[\s\S]*?sanitizeListingText[\s\S]*?\} from "@\/lib\/format"/);
  // JSON-LD item name.
  assert.match(route, /name: sanitizeListingText\(row\.title_zh\) \?\? row\.title_zh/);
  // Card alt/heading -- a small local helper so the raw fallback (never a
  // blank title) is computed once per card.
  assert.match(route, /sanitizeListingText\(publicPropertyTitle\(p\)\) \?\? p\.title_zh/);
});

test("the listing search index migration exists and is idempotent", () => {
  const path = "neon/migrations/20260802090000_listing_search_indexes.sql";
  assert.ok(existsSync(join(root, path)), "listing index migration must exist");
  const sql = read(path);

  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_properties_active_sort/);
  assert.match(sql, /WHERE status = 'active'/);
  assert.match(sql, /last_seen_at DESC NULLS LAST/);
  assert.doesNotMatch(sql, /CREATE INDEX(?! IF NOT EXISTS)/);
});

// DR-3 coverage: the MLS import pipeline (src/lib/mls/match.mjs,
// reconcile.mjs) already establishes canonical_property_no as the stable
// per-unit identity at write time, but every listing-read path selected only
// listing_no -- a re-scraped row under a second listing_no had no way to be
// recognised as the same unit. listingColumns (shared by searchListings,
// fetchListingsForEstate, fetchSimilarListings and the corridor path) must
// select the column so dedupeListings() below has something to key on.
test("canonical_property_no is selected alongside listing_no in the shared listing columns", async () => {
  const { rows } = await runSearch({ deal: "all", page: 1, pageSize: 12 });
  assert.match(rows.text, /p\.canonical_property_no/);
});

// Every function that returns rows drawn from the shared listingColumns /
// mapListingRow pipeline must dedupe them -- fetchFeaturedProperties (the
// homepage 精選筍盤 section) and fetchListingsForAgent (agent-profile listing
// pages) draw from that same pipeline but were left out of the original DR-3
// fix's four call sites, leaving them exposed to the same duplicate-render
// bug. Source-scanned rather than executed because both wrap createServerFn
// server functions the .mjs harness above can't easily stub.
test("fetchFeaturedProperties and fetchListingsForAgent also dedupe their rows", () => {
  const queries = read("src/lib/queries.ts");

  const featured = queries.slice(
    queries.indexOf("export async function fetchFeaturedProperties"),
    queries.indexOf("export type DistrictTransaction"),
  );
  assert.match(featured, /dedupeListings\(/);

  const forAgent = queries.slice(
    queries.indexOf("export async function fetchListingsForAgent"),
    queries.indexOf("export async function fetchPropertyByLegacyDetailId"),
  );
  assert.match(forAgent, /dedupeListings\(/);
});

// dedupeListings is a pure array helper in src/lib/queries.ts with no
// dependency on either of that module's two aliased imports
// (@/lib/neon/public-data, @/content/castle-peak-road) -- unlike
// corridor-scope.contract.test.mjs's loader (which wires a real
// fetchCorridorInventory through its stub), these stub exports only need to
// exist to satisfy ESM's static linking at load time; none of them are ever
// called by dedupeListings itself.
const QUERIES_STUB_PUBLIC_DATA_EXPORTS = [
  "fetchNeonArticleBySlug",
  "fetchNeonCmsVideos",
  "fetchNeonCorridorInventory",
  "fetchNeonDistrictTransactions",
  "fetchNeonEstateBySlug",
  "fetchNeonEstateOptions",
  "fetchNeonEstateTransactions",
  "fetchNeonEstates",
  "fetchNeonFaqs",
  "fetchNeonFeaturedProperties",
  "fetchNeonListingCountsByEstate",
  "fetchNeonListingsForAgent",
  "fetchNeonListingsForEstate",
  "fetchNeonPropertyByLegacyDetailId",
  "fetchNeonPropertyByListingNo",
  "fetchNeonPublishedArticles",
  "fetchNeonRecentTransactions",
  "fetchNeonRecentTransactionsCount",
  "fetchNeonSharpPromoProperties",
  "fetchNeonSimilarListings",
  "searchNeonListings",
  "fetchNeonEstatesBySlugs",
];

async function loadListingQueries(searchListings) {
  globalThis.__videoListingsSearch = searchListings;
  const publicDataStubSource = QUERIES_STUB_PUBLIC_DATA_EXPORTS.map((name) =>
    name === "searchNeonListings" && searchListings
      ? "export const searchNeonListings = ({ data }) => globalThis.__videoListingsSearch(data);"
      : `export async function ${name}() {
      throw new Error(${JSON.stringify(`${name} is not exercised by the dedupeListings tests`)});
    }`,
  ).join("\n");

  const castlePeakRoadStubSource = `
    export const corridorRegionScope = {
      districtSlugs: [],
      textAliases: [],
      outOfScopeTextAliases: [],
    };
    // queries.ts reads each segment's own strict-inventory estates when it
    // builds the homepage feed's scope. These tests exercise dedupe and video
    // queries, neither of which scopes by segment, so an empty set keeps the
    // feed exactly as broad as it was.
    export const castlePeakRoadSegments = [];
    export function isWithinCorridorRegion() { return true; }
  `;

  // DR-10 gave queries.ts a third aliased import, "@/content/estate-registry",
  // for deriving ESTATE_DB_SLUG_FALLBACKS. These tests do not use an estate
  // filter, so an empty registry is sufficient for dedupe and video queries.
  const estateRegistryStubSource = `export const estateRegistry = [];`;

  // The 2026-09-07 client feedback gave queries.ts a fourth aliased import,
  // "@/content/client-area-presentation", for resolving a homepage card group
  // by approved canonical membership. These tests exercise dedupe and video
  // queries only, neither of which resolves a group, so a stub that throws on
  // use (rather than a silently-empty group) is enough.
  const clientAreaPresentationStubSource = `
    export const approvedPresentationEstateSlugs = [];
    export function clientAreaGroupsInNavOrder() { return []; }
    export function getClientAreaGroup(key) {
      throw new Error("getClientAreaGroup(" + key + ") is not exercised by the dedupeListings tests");
    }
  `;

  const queriesSource = transpile(read("src/lib/queries.ts"))
    .replace('from "./neon/blog-public"', `from "${unexpectedBlogReadUrl}"`)
    .replace('from "@/lib/neon/public-data"', `from "${dataUrl(publicDataStubSource)}"`)
    .replace('from "@/content/castle-peak-road"', `from "${dataUrl(castlePeakRoadStubSource)}"`)
    .replace('from "@/content/estate-registry"', `from "${dataUrl(estateRegistryStubSource)}"`)
    .replace(
      'from "@/content/client-area-presentation"',
      `from "${dataUrl(clientAreaPresentationStubSource)}"`,
    );

  return import(dataUrl(queriesSource));
}

// deal_type defaults to "sale" so every existing fixture in this file shares
// it implicitly (the real DR-3 duplicate case: same physical unit AND same
// deal type, re-scraped under a second listing_no) -- tests that need to
// prove the sale+rent pair is preserved pass deal_type explicitly per row.
function dedupeFixture(overrides) {
  return {
    id: overrides.id ?? overrides.listing_no,
    listing_no: overrides.listing_no,
    canonical_property_no: overrides.canonical_property_no ?? null,
    deal_type: overrides.deal_type ?? "sale",
  };
}

test("dedupeListings keeps only the first row when canonical_property_no and deal_type both match", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({
      listing_no: "A1",
      canonical_property_no: "C001",
      deal_type: "sale",
    }),
    dedupeFixture({
      listing_no: "A2",
      canonical_property_no: "C001",
      deal_type: "sale",
    }),
  ];
  const result = dedupeListings(rows);
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["A1"],
  );
});

// The critical DR-3 regression this compound key exists to prevent: a unit
// with both an active sale row and an active rent row sharing one
// canonical_property_no (exactly what normalizeListingDetail emits for a
// dual-priced listing, per src/lib/mls/mls-fixtures.test.mjs) must NOT be
// collapsed to one row by a canonical_property_no-only key. Collapsing this
// pair silently drops a real, active listing from /listings' 全部 tab,
// /videos, and every /estate/$slug listings section -- deal:"all" queries
// never add a deal_type predicate (see listingWhere in
// public-data.server.ts), so both rows flow through the same result set.
test("dedupeListings keeps both rows of a sale+rent pair sharing one canonical_property_no", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({
      listing_no: "F1",
      canonical_property_no: "C500",
      deal_type: "sale",
    }),
    dedupeFixture({
      listing_no: "F2",
      canonical_property_no: "C500",
      deal_type: "rent",
    }),
  ];
  const result = dedupeListings(rows);
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["F1", "F2"],
  );
});

test("dedupeListings does not merge two null-canonical rows with different listing_no", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({ listing_no: "B1", canonical_property_no: null }),
    dedupeFixture({ listing_no: "B2", canonical_property_no: null }),
  ];
  const result = dedupeListings(rows);
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["B1", "B2"],
  );
});

test("dedupeListings falls back to listing_no and dedupes two null-canonical rows sharing it", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({ listing_no: "C1", canonical_property_no: null }),
    dedupeFixture({ listing_no: "C1", canonical_property_no: null }),
  ];
  const result = dedupeListings(rows);
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["C1"],
  );
  assert.equal(result.length, 1);
});

test("dedupeListings treats an empty-string canonical_property_no the same as null, not as its own identity", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({ listing_no: "D1", canonical_property_no: "" }),
    dedupeFixture({ listing_no: "D2", canonical_property_no: "" }),
  ];
  const result = dedupeListings(rows);
  // Two rows with an empty-string canonical number are not known to be the
  // same physical unit any more than two null-canonical rows are -- an empty
  // string must fall back to the listing_no key, not become a shared "" key
  // that would wrongly collapse unrelated listings together.
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["D1", "D2"],
  );
});

// Task 1 (P3): sort maps to a primary ORDER BY column, always followed by the
// pre-existing freshness tiebreaker chain -- dedupeListings (queries.ts) keeps
// the FIRST occurrence of a duplicate pair and documents that callers must
// pre-order rows featured DESC, last_seen_at DESC, created_at DESC so the kept
// row is the freshest. A user-chosen sort changes the primary ORDER BY column,
// but true duplicates (re-scrapes of the same physical unit) almost always tie
// on that column, so the freshness chain must still run as the tiebreaker or
// dedup's "kept row is freshest" guarantee silently breaks under a non-default
// sort.
// Every per-sort test below checks the primary ORDER BY column AND that this
// exact freshness chain still follows it -- building both from one shared
// constant keeps each assertion short and means the expected tiebreaker text
// can't quietly drift out of sync with the real one in public-data.server.ts.
const FRESHNESS_TIEBREAKER =
  "p\\.featured DESC, p\\.last_seen_at DESC NULLS LAST, p\\.created_at DESC";

function orderByRegex(primary) {
  return new RegExp(`ORDER BY ${primary}, ${FRESHNESS_TIEBREAKER}`);
}

test("newest prioritizes actual listing creation, including group representative, without legacy seen dates", async () => {
  const { rows } = await runSearch({ deal: "all", sort: "newest", page: 1, pageSize: 12 });
  assert.match(rows.text, /ORDER BY p\.created_at DESC, p\.id ASC LIMIT/);
  const candidates = rows.text.slice(
    rows.text.indexOf("eligible_candidates AS"),
    rows.text.indexOf("eligible_groups AS"),
  );
  assert.match(
    candidates,
    /ORDER BY CASE WHEN p\.source_authority = '28hse' THEN 0 ELSE 1 END, p\.created_at DESC, p\.id ASC/,
  );
  assert.doesNotMatch(candidates, /p\.featured DESC|p\.last_seen_at DESC/);
});

test("sort=price_asc orders by price ascending, then the freshness tiebreaker", async () => {
  const { rows } = await runSearch({ deal: "all", sort: "price_asc", page: 1, pageSize: 12 });
  assert.match(rows.text, orderByRegex("COALESCE\\(p\\.price, p\\.rent\\) ASC NULLS LAST"));
});

test("sort=price_desc orders by price descending, then the freshness tiebreaker", async () => {
  const { rows } = await runSearch({ deal: "all", sort: "price_desc", page: 1, pageSize: 12 });
  assert.match(rows.text, orderByRegex("COALESCE\\(p\\.price, p\\.rent\\) DESC NULLS LAST"));
});

test("sort=area orders by saleable_area descending, then the freshness tiebreaker", async () => {
  const { rows } = await runSearch({ deal: "all", sort: "area", page: 1, pageSize: 12 });
  assert.match(rows.text, orderByRegex("p\\.saleable_area DESC NULLS LAST"));
});

test("sort=psf orders by a null/zero-guarded PSF expression, then the tiebreaker", async () => {
  const { rows } = await runSearch({ deal: "all", sort: "psf", page: 1, pageSize: 12 });
  // Must guard against saleable_area being zero or null -- a bare division
  // (price / saleable_area) would throw a divide-by-zero in Postgres or
  // silently sort nulls unpredictably, exactly the failure mode formatPsf()
  // (src/lib/format.ts) already guards against client-side.
  assert.match(rows.text, /CASE WHEN p\.saleable_area > 0 THEN/);
  assert.match(rows.text, /COALESCE\(p\.price, p\.rent\) \/ p\.saleable_area END/);
  assert.match(rows.text, orderByRegex("CASE WHEN[\\s\\S]*?END ASC NULLS LAST"));
});

test("minArea/maxArea bound saleable_area regardless of deal type", async () => {
  const { rows } = await runSearch({
    deal: "all",
    minArea: 400,
    maxArea: 900,
    page: 1,
    pageSize: 12,
  });
  assert.match(rows.text, /p\.saleable_area >= \$1/);
  assert.match(rows.text, /p\.saleable_area <= \$2/);
  assert.deepEqual(rows.params, [400, 900, 12, 0]);
});

test("minArea/maxArea apply even when deal=all, unlike price bounds", async () => {
  const sale = await runSearch({ deal: "sale", minArea: 400, page: 1, pageSize: 12 });
  assert.match(sale.rows.text, /p\.saleable_area >= \$2/);

  const all = await runSearch({ deal: "all", minArea: 400, page: 1, pageSize: 12 });
  assert.match(all.rows.text, /p\.saleable_area >= \$1/);
});

test("dedupeListings dedupes a mixed array of canonical and null-canonical rows independently", async () => {
  const { dedupeListings } = await loadListingQueries();
  const rows = [
    dedupeFixture({ listing_no: "E1", canonical_property_no: "C900" }),
    dedupeFixture({ listing_no: "E2", canonical_property_no: null }),
    dedupeFixture({ listing_no: "E3", canonical_property_no: "C900" }), // dup of E1
    dedupeFixture({ listing_no: "E2", canonical_property_no: null }), // dup of E2 (same listing_no)
    dedupeFixture({ listing_no: "E4", canonical_property_no: null }), // distinct, null canonical
  ];
  const result = dedupeListings(rows);
  assert.deepEqual(
    result.map((r) => r.listing_no),
    ["E1", "E2", "E4"],
  );
});

test("video listings remain discoverable beyond the first 36 general listings", async () => {
  const inventory = [
    ...Array.from({ length: 40 }, (_, index) => ({
      listing_no: `newer-${index}`,
      status: "active",
      deal_type: "sale",
      video_url: [null, "", " \t\n "][index % 3],
    })),
    {
      listing_no: "draft-video",
      status: "draft",
      deal_type: "sale",
      video_url: "https://youtu.be/draft",
    },
    ...Array.from({ length: 15 }, (_, index) => ({
      listing_no: `video-${index}`,
      status: "active",
      deal_type: index % 2 ? "rent" : "sale",
      video_url: `https://youtu.be/video-${index}`,
    })),
  ];
  const calls = [];
  const server = await importPublicDataServerWithInjectedQuery(async (statement, params) => {
    calls.push({ statement, params });
    // The fixture is already in freshness order. Emulate only WHERE and
    // pagination to reproduce the sampling bug without a database connection.
    let eligible = inventory.filter((row) => row.status === "active");
    if (statement.includes("p.video_url ~ '[^[:space:]]'")) {
      eligible = eligible.filter(
        (row) => typeof row.video_url === "string" && row.video_url.trim(),
      );
    }
    if (/count\(\*\)/.test(statement)) return [{ total: eligible.length }];
    const [limit, offset] = params.slice(-2);
    return eligible.slice(offset, offset + limit);
  });
  const queries = await loadListingQueries(server.searchListings);
  const result = await queries.fetchVideoListings(12);

  assert.deepEqual(
    result.map((row) => row.listing_no),
    Array.from({ length: 12 }, (_, i) => `video-${i}`),
  );
  assert.deepEqual(
    calls[1].params,
    [36, 0],
    "filter before bounded candidate selection and retain duplicate headroom",
  );
});

test("video filtering precedes bounded candidate selection and retains public visibility and order", async () => {
  const { count, rows } = await runSearch({
    deal: "all",
    sort: "newest",
    hasVideo: true,
    page: 1,
    pageSize: 12,
  });
  for (const call of [count, rows]) {
    assert.match(
      call.text,
      /current_offerings[\s\S]*WHERE p\.status = 'active' AND p\.status = 'active' AND p\.video_url/,
    );
  }
  assert.match(
    rows.text,
    /p\.video_url ~ '[^']+'[\s\S]*ORDER BY p\.created_at DESC, p\.id ASC[\s\S]*LIMIT/,
  );

  for (const hasVideo of [undefined, false]) {
    const regular = await runSearch({
      deal: "all",
      sort: "newest",
      hasVideo,
      page: 1,
      pageSize: 12,
    });
    assert.doesNotMatch(regular.count.text, /p\.video_url ~ /);
    assert.doesNotMatch(regular.rows.text, /p\.video_url ~ /);
  }
});

test("video listing selection retains headroom for duplicate canonical source rows", async () => {
  const inventory = Array.from({ length: 12 }, (_, index) =>
    ["a", "b"].map((source) => ({
      listing_no: `video-${index}-${source}`,
      canonical_property_no: `unit-${index}`,
      status: "active",
      deal_type: index % 2 ? "rent" : "sale",
      video_url: `https://youtu.be/video-${index}`,
    })),
  ).flat();
  const server = await importPublicDataServerWithInjectedQuery(async (statement, params) => {
    // All fixture rows are active videos, sorted newest first with the freshest
    // source first. The real application query must dedupe the returned rows.
    if (/count\(\*\)/.test(statement)) return [{ total: inventory.length }];
    const [limit, offset] = params.slice(-2);
    return inventory.slice(offset, offset + limit);
  });
  const queries = await loadListingQueries(server.searchListings);
  const result = await queries.fetchVideoListings(12);

  assert.deepEqual(
    result.map((row) => row.listing_no),
    Array.from({ length: 12 }, (_, index) => `video-${index}-a`),
    "12 distinct video units must survive two source rows per canonical property",
  );
});

test("listing cards omit detail prose and full galleries at the real mapping boundary", async (t) => {
  const heavy = {
    id: "1",
    listing_no: "A",
    canonical_property_no: "canonical",
    deal_type: "sale",
    title_zh: "Synthetic",
    description: "Synthetic property description. ".repeat(40),
    images: Array.from({ length: 12 }, (_, i) => `https://example.invalid/image-${i}.jpg`),
    agent_id: "agent",
    agent_bio: "Synthetic agent biography. ".repeat(20),
  };
  const server = await importPublicDataServerWithInjectedQuery(async (text) =>
    /count\(\*\)/.test(text) ? [{ total: 1 }] : [heavy],
  );
  const result = await server.searchListings({
    deal: "all",
    sort: "newest",
    page: 1,
    pageSize: 12,
  });
  assert.equal(result.rows[0].description, null);
  assert.equal(result.rows[0].profiles, null);
  assert.equal(result.rows[0].images.length, 1);
  const detail = await server.fetchPropertyByListingNo({ listingNo: "A" });
  const before = Buffer.byteLength(JSON.stringify(detail)),
    after = Buffer.byteLength(JSON.stringify(result.rows[0]));
  t.diagnostic(
    JSON.stringify({
      fixture: "synthetic same-record detail vs card",
      beforeBytes: before,
      afterBytes: after,
      reduction: 1 - after / before,
    }),
  );
  assert.ok(after < before * 0.7);
});
test("canonical identity is ranked before both count and page limits and includes sale/rent", async () => {
  const { count, rows } = await runSearch({ deal: "all", sort: "newest", page: 2, pageSize: 12 });
  for (const call of [count, rows]) {
    assert.match(call.text, /PARTITION BY ppm\.public_listing_no, p\.deal_type/);
    assert.match(call.text, /offering_rank = 1/);
    assert.match(call.text, /eligible_groups/);
  }
  assert.ok(rows.text.indexOf("offering_rank = 1") < rows.text.indexOf("LIMIT"));
  assert.match(rows.text, /p\.id ASC/);
});

test("similar listings exclude the current public group before ranking", async () => {
  let captured;
  const server = await importPublicDataServerWithInjectedQuery(async (text, params) => {
    captured = { text, params };
    return [];
  });
  await server.fetchSimilarListings({
    estateId: "estate",
    dealType: "sale",
    excludeId: "current",
    limit: 4,
  });
  assert.match(captured.text, /SELECT 1 FROM property_public_members current_member/);
  assert.match(captured.text, /current_member\.property_id = \$3/);
  assert.match(
    captured.text,
    /current_member\.public_listing_no = current_offerings\.public_listing_no/,
  );
  assert.deepEqual(captured.params, ["estate", "sale", "current", 4]);
});

test("similar listings bound direct caller limits before SQL", async () => {
  let captured;
  const server = await importPublicDataServerWithInjectedQuery(async (text, params) => {
    captured = { text, params };
    return [];
  });
  const input = { estateId: "estate", dealType: "sale", excludeId: "current" };
  await server.fetchSimilarListings({ ...input, limit: 1e308 });
  assert.equal(captured.params.at(-1), 4);
  await server.fetchSimilarListings({ ...input, limit: 1_000 });
  assert.equal(captured.params.at(-1), 100);
});
