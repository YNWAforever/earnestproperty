import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import React, { createElement } from "react";
import { renderToString } from "react-dom/server";
import { load } from "cheerio";
import {
  Link,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  stripSearchParams,
} from "@tanstack/react-router";
import { z } from "zod";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { LISTINGS_SEARCH_DEFAULTS } from "../lib/public-search-defaults.ts";

// Source-scan regression tests for /listings' UI shell (mobile filter
// drawer, active-filter chips, grid/list toggle, loading/error states).
// This repo has no render harness for this route today (confirmed: no
// existing test file exercised listings.tsx's component tree before this
// one), so -- matching SiteHeader.contract.test.mjs's established pattern
// -- these assert against the raw source text rather than rendered output.
const source = (await readFile(new URL("./listings.tsx", import.meta.url), "utf8")).replace(
  /\r\n/g,
  "\n",
);

function listingSearchSchema() {
  const schemaStart = source.indexOf("const searchSchema = z.object({");
  const schemaEnd = source.indexOf("});", schemaStart) + 3;
  const sort = source.match(/^const SORT_OPTIONS = .*;$/m)[0];
  const schemaJs = ts.transpileModule(
    `${sort}\n${source.slice(schemaStart, schemaEnd)}\nreturn searchSchema;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  return new Function("z", "fallback", schemaJs)(z, fallback);
}

test("numeric search terms survive direct links without coercing invalid keywords", () => {
  const schema = listingSearchSchema();
  assert.equal(schema.parse({ keyword: 12345 }).keyword, "12345");
  assert.equal(schema.parse({ keyword: "000123" }).keyword, "000123");
  assert.equal(schema.parse({ keyword: "碧堤半島" }).keyword, "碧堤半島");
  for (const keyword of [null, false, {}, ["12345"], undefined]) {
    assert.equal(schema.parse({ keyword }).keyword, undefined);
  }
});

test("rendered pagination marks only the current numbered page and preserves listing filters", async () => {
  const schema = listingSearchSchema();
  const markup = source.slice(source.indexOf("function Pagination("));
  const js = ts.transpileModule(markup + "\nexports.Pagination = Pagination;", {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const exports = {};
  const icon = () => createElement("svg", { "aria-hidden": true });
  new Function("exports", "React", "Link", "ChevronLeft", "ChevronRight", js)(
    exports,
    React,
    Link,
    icon,
    icon,
  );
  for (const [current, total, deal, unfiltered = false] of [
    [1, 5, "sale"],
    [2, 2, "sale"],
    [2, 2, "sale", true],
    [3, 5, "rent"],
    [5, 5, "sale"],
  ]) {
    const root = createRootRoute();
    const route = createRoute({
      getParentRoute: () => root,
      path: "/listings",
      validateSearch: zodValidator(schema),
      search: { middlewares: [stripSearchParams(LISTINGS_SEARCH_DEFAULTS)] },
      component: () => createElement(exports.Pagination, { current, total }),
    });
    const href = `/listings?deal=${deal}${unfiltered ? "" : "&estate=bellagio&sort=price_asc"}${current === 1 ? "" : `&page=${current}`}`;
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history: createMemoryHistory({ initialEntries: [href] }),
      isServer: true,
    });
    await router.load();
    const $ = load(renderToString(createElement(RouterProvider, { router })));
    const marked = $('nav[aria-label="分頁"] [aria-current="page"]');
    assert.equal(marked.length, 1, `page ${current} of ${total}`);
    assert.equal(marked.text(), String(current));
    for (const a of $("nav a").toArray()) {
      const url = new URL($(a).attr("href"), "https://local.invalid");
      assert.equal(url.pathname, "/listings");
      assert.equal(url.searchParams.get("deal"), deal);
      assert.equal(url.searchParams.get("estate"), unfiltered ? null : "bellagio");
      assert.equal(url.searchParams.get("sort"), unfiltered ? null : "price_asc");
      const page = Number(url.searchParams.get("page") ?? 1);
      assert.ok(page >= 1 && page <= total);
      if ($(a).attr("aria-label") === "上一頁") assert.equal(page, current - 1);
      else if ($(a).attr("aria-label") === "下一頁") assert.equal(page, current + 1);
      else assert.equal(page, Number($(a).text()));
    }
  }
});

// buildActiveFilterChips() is a plain, dependency-light function (no JSX,
// no router/React imports needed at runtime) sandwiched between two other
// top-level declarations that already have unique source anchors elsewhere
// in this file. Unlike the pure-regex tests above, this extracts its real
// source text (plus its two small dependencies) and actually executes it,
// so a behavioral regression -- e.g. a chip rendering for a filter that no
// longer has any effect on the results -- fails the test rather than just
// silently matching whatever text happens to be there.
function loadActiveFilterChipsFn() {
  const districtBlock = source.slice(
    source.indexOf("const DISTRICT_LABELS"),
    source.indexOf("type ActiveFilterChip"),
  );
  const sortLabelsBlock = source.slice(
    source.indexOf("const SORT_LABELS"),
    source.indexOf("function SortSelect"),
  );
  const chipsBlock = source.slice(
    source.indexOf("function buildActiveFilterChips("),
    source.indexOf("function FilterChip("),
  );
  // The chips format their price bounds with format.ts's formatPrice.
  const formatBlock = readFileSync(new URL("../lib/format.ts", import.meta.url), "utf8").replace(
    /^export /gm,
    "",
  );
  const snippet = [
    formatBlock,
    districtBlock,
    sortLabelsBlock,
    chipsBlock,
    "export { buildActiveFilterChips };\n",
  ].join("\n");

  const { outputText } = ts.transpileModule(snippet, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });

  const exportsObj = {};
  new Function("exports", outputText)(exportsObj);
  return exportsObj.buildActiveFilterChips;
}

test("desktop filters panel is hidden below lg and visible from lg up", () => {
  assert.match(source, /<aside className="hidden lg:block[^"]*">/);
  assert.match(source, /<DesktopFiltersPanel /);
});

test("mobile filters sheet trigger only shows below the lg breakpoint", () => {
  assert.match(source, /function MobileFiltersSheet/);
  // The trigger Button must carry lg:hidden -- same idiom SiteHeader.tsx
  // already uses for its own mobile nav trigger.
  const mobileSheetBody = source.slice(source.indexOf("function MobileFiltersSheet"));
  assert.match(mobileSheetBody, /<SheetTrigger asChild>/);
  assert.match(mobileSheetBody.slice(0, 800), /className="relative gap-1\.5 lg:hidden"/);
  assert.match(mobileSheetBody.slice(0, 2000), /篩選/);
});

test("mobile sheet's apply/reset call the SAME filters.apply()/filters.reset() the desktop panel uses -- no parallel handler", () => {
  const desktopPanelBody = source.slice(
    source.indexOf("function DesktopFiltersPanel"),
    source.indexOf("function MobileFiltersSheet"),
  );
  const mobileSheetBody = source.slice(
    source.indexOf("function MobileFiltersSheet"),
    source.indexOf("function ViewModeToggle"),
  );
  for (const panel of [desktopPanelBody, mobileSheetBody]) {
    assert.match(panel, /<form[\s\S]*?onSubmit=[\s\S]*?filters\.apply\(\);/);
    assert.match(panel, /<Button type="submit"/);
    assert.match(panel, /<Button\s+type="button"\s+onClick=[\s\S]*?filters\.reset/);
  }
  assert.match(mobileSheetBody, /filters\.apply\(\);\s+setOpen\(false\);/);
  assert.match(mobileSheetBody, /filters\.reset\(\);\s+setOpen\(false\);/);
  // There is exactly one `apply()`/`reset()` implementation in the whole
  // file, inside useListingFiltersState -- not one per surface.
  assert.equal((source.match(/function apply\(\)/g) ?? []).length, 1);
  assert.equal((source.match(/function reset\(\)/g) ?? []).length, 1);
});

test("both the desktop panel and the mobile sheet render the shared FilterFields component (single source of controls)", () => {
  const desktopPanelBody = source.slice(
    source.indexOf("function DesktopFiltersPanel"),
    source.indexOf("function MobileFiltersSheet"),
  );
  const mobileSheetBody = source.slice(
    source.indexOf("function MobileFiltersSheet"),
    source.indexOf("function ViewModeToggle"),
  );
  assert.match(
    desktopPanelBody,
    /<FilterFields estates={estates} filters={filters} idPrefix="desktop" \/>/,
  );
  assert.match(
    mobileSheetBody,
    /<FilterFields\s+estates={estates}\s+filters={filters}\s+idPrefix="mobile"\s*\/>/,
  );
});

test("the deal=all price-bound explanatory copy lives in the single shared FilterFields component, so it reaches both surfaces", () => {
  const fieldsBody = source.slice(
    source.indexOf("function FilterFields"),
    source.indexOf("function DesktopFiltersPanel"),
  );
  assert.match(fieldsBody, /售價同月租唔同單位，揀「售盤」或「租盤」先可以設定價格。/);
  // Only one copy of the sentence in the whole file -- proof it wasn't
  // duplicated (and risk drifting) when the panel was split in two.
  const occurrences =
    source.split("售價同月租唔同單位，揀「售盤」或「租盤」先可以設定價格。").length - 1;
  assert.equal(occurrences, 1);
});

test("active-filter chips are built from non-default search params, one chip per param", () => {
  assert.match(source, /function buildActiveFilterChips\(/);
  for (const key of [
    "deal",
    "district",
    "estate",
    "bedrooms",
    "minPrice",
    "maxPrice",
    "minArea",
    "maxArea",
    "keyword",
    "sort",
  ]) {
    assert.match(
      source,
      new RegExp(`key:\\s*"${key}"`),
      `expected an active-filter chip descriptor for "${key}"`,
    );
  }
  assert.match(source, /activeChips\.map\(\(chip\) =>/);
  assert.match(source, /清除全部篩選/);
});

test("active-filter chips never claim a price filter is active when deal=all, mirroring describeListingSearch()'s server-parity gate", () => {
  // listingWhere() in public-data.server.ts drops minPrice/maxPrice
  // entirely once deal="all" (sale prices are in millions, rents in
  // thousands -- no single bound means both), so a chip for either param
  // under deal="all" would tell the user a filter is active that has zero
  // effect on the actual results. describeListingSearch() already gates on
  // this; buildActiveFilterChips() must too.
  const buildActiveFilterChips = loadActiveFilterChipsFn();
  const baseSearch = {
    deal: "all",
    district: undefined,
    minPrice: 5_000_000,
    maxPrice: 8_000_000,
    minArea: undefined,
    maxArea: undefined,
    bedrooms: undefined,
    estate: undefined,
    keyword: undefined,
    sort: "newest",
    page: 1,
  };

  const chipsUnderAllDeals = buildActiveFilterChips(baseSearch, []);
  assert.deepEqual(
    chipsUnderAllDeals.map((chip) => chip.key),
    [],
    'no chip should render for minPrice/maxPrice while deal is "all" -- ' +
      "the server ignores both bounds in that state",
  );

  // Sanity check the fixture and the extraction itself: the same bounds
  // DO produce chips once a deal type narrows the price column, proving
  // this isn't just always returning an empty array.
  const chipsUnderSaleDeal = buildActiveFilterChips({ ...baseSearch, deal: "sale" }, []);
  assert.deepEqual(chipsUnderSaleDeal.map((chip) => chip.key).sort(), [
    "deal",
    "maxPrice",
    "minPrice",
  ]);
});

test("price-bound chips use the one site price format for the chosen deal (FX-19d-2)", () => {
  const buildActiveFilterChips = loadActiveFilterChipsFn();
  const labels = (search) =>
    Object.fromEntries(buildActiveFilterChips(search, []).map((chip) => [chip.key, chip.label]));
  const base = { deal: "sale", minPrice: 5_000_000, maxPrice: 12_685_000, sort: "newest", page: 1 };
  assert.equal(labels(base).minPrice, "最低 HK$500萬");
  assert.equal(labels(base).maxPrice, "最高 HK$1,268.5萬");
  const rent = labels({ ...base, deal: "rent", minPrice: 15_000, maxPrice: 38_000 });
  assert.equal(rent.minPrice, "最低 HK$15,000／月");
  assert.equal(rent.maxPrice, "最高 HK$38,000／月");
});

test("each filter chip removes only its own param via a search merge function, not a whole-object replace", () => {
  const chipStart = source.indexOf("function FilterChip");
  const chipEnd = source.indexOf("/**\n * All the mutable", chipStart);
  assert.ok(chipStart !== -1 && chipEnd > chipStart, "expected a bounded FilterChip body");
  const chipBody = source.slice(chipStart, chipEnd);
  // The established, reviewer-checked-for pattern: `search: (prev) => ({ ...prev, ... })`,
  // never a static `search={{ ... }}` object that would drop every other
  // active param.
  assert.match(chipBody, /search={\(prev: Record<string, unknown>\) => {/);
  assert.match(chipBody, /const next: Record<string, unknown> = { \.\.\.prev };/);
  assert.match(chipBody, /delete next\[key\];/);
  assert.doesNotMatch(chipBody, /search={{ deal: "all", page: 1 }}/);
});

test("view mode is local component state, not a URL search param", () => {
  assert.match(source, /const \[viewMode, setViewMode\] = useState<"grid" \| "list">\("grid"\);/);
  // It must not appear in the Zod search schema (that would make it a
  // shareable/URL-persisted param, which the plan explicitly says it is not).
  const schemaBody = source.slice(
    source.indexOf("const searchSchema = z.object({"),
    source.indexOf("});", source.indexOf("const searchSchema = z.object({")),
  );
  assert.doesNotMatch(schemaBody, /viewMode/);
});

test("a list-row card variant exists alongside the grid card, both fed by the same data-derivation helper", () => {
  assert.match(source, /function ListingCard\(/);
  assert.match(source, /function ListingCardRow\(/);
  assert.match(source, /function deriveListingCardData\(/);
  assert.match(source, /viewMode === "grid" \? \(/);
  assert.match(source, /<ListingCardRow\s+key=\{p\.id\}\s+p=\{p\}\s+enquiryAction=\{/);
});

test("the route defines pendingComponent and errorComponent", () => {
  const routeConfig = source.slice(
    source.indexOf('createFileRoute("/listings")({'),
    source.indexOf("component: ListingsPage,") + "component: ListingsPage,".length,
  );
  assert.match(routeConfig, /pendingComponent: ListingsPendingComponent,/);
  assert.match(routeConfig, /errorComponent: ListingsErrorComponent,/);
});

test("pendingComponent renders a grid of SkeletonBlock cards shaped like the results grid", () => {
  const pendingBody = source.slice(
    source.indexOf("function ListingsPendingComponent"),
    source.indexOf("function ListingsErrorComponent"),
  );
  assert.match(pendingBody, /SkeletonBlock/);
  assert.match(pendingBody, /Array\.from\({ length: PAGE_SIZE }/);
  assert.match(pendingBody, /variant="card"/);
});

test("errorComponent explains the failure, retries via router.invalidate(), and offers a way back", () => {
  const errorBody = source.slice(
    source.indexOf("function ListingsErrorComponent"),
    source.indexOf("function ListingsPage"),
  );
  assert.match(errorBody, /const router = useRouter\(\);/);
  assert.match(errorBody, /router\.invalidate\(\)/);
  assert.match(errorBody, /<Link to="\/listings" search={{ deal: "all", page: 1 }}>/);
});

test("SkeletonBlock and Sheet primitives are imported from this repo's existing vendored components", () => {
  assert.match(source, /from "@\/components\/layout\/SkeletonBlock"/);
  assert.match(source, /from "@\/components\/ui\/sheet"/);
});

// --- Task 3: DR-7 accessibility fixes, freshness stamp, share action -----
//
// FilterFields is the SINGLE shared component both DesktopFiltersPanel and
// MobileFiltersSheet render (proven above by the "both the desktop panel
// and the mobile sheet render the shared FilterFields component" test) --
// so every assertion below against FilterFields' body applies to both
// surfaces without needing a separate mobile-specific copy of each check.
function extractFilterFieldsBody() {
  return source.slice(
    source.indexOf("function FilterFields"),
    source.indexOf("function DesktopFiltersPanel"),
  );
}

test("the deal-type buttons form a labelled radiogroup, each button carrying real radio semantics", () => {
  const fieldsBody = extractFilterFieldsBody();
  // The radiogroup is labelled via aria-labelledby pointing at a stable id
  // on the existing "類型" <Label>, rather than repeating the label text a
  // second time as a literal aria-label string.
  assert.match(fieldsBody, /id={dealTypeLabelId}/);
  assert.match(fieldsBody, /role="radiogroup"\s+aria-labelledby={dealTypeLabelId}/);
  assert.match(fieldsBody, /role="radio"/);
  assert.match(fieldsBody, /aria-checked={deal === v}/);
});

test("aria-checked on the deal-type radios is a live expression that flips per button, not a value pinned at render time", () => {
  // Extracts the EXACT aria-checked expression from the current source and
  // evaluates it for every (deal, v) combination the three buttons can take
  // -- this is what proves clicking a different button (which changes the
  // `deal` state React re-renders FilterFields with) produces a DIFFERENT
  // aria-checked outcome on each button, not just a snapshot that happens
  // to be correct once on initial render.
  const fieldsBody = extractFilterFieldsBody();
  const match = fieldsBody.match(/aria-checked={([^}]+)}/);
  assert.ok(match, "expected an aria-checked={...} expression on the deal-type radio buttons");
  const evalChecked = (deal, v) => new Function("deal", "v", `return (${match[1]});`)(deal, v);

  for (const deal of ["all", "sale", "rent"]) {
    for (const v of ["all", "sale", "rent"]) {
      assert.equal(
        evalChecked(deal, v),
        deal === v,
        `expected aria-checked to be ${deal === v} for deal="${deal}", v="${v}"`,
      );
    }
  }
});

test("each price input has a real id + deal-type-aware aria-label, not just a placeholder", () => {
  const fieldsBody = extractFilterFieldsBody();
  assert.match(
    fieldsBody,
    /id={minPriceId}[\s\S]{0,120}aria-label={`最低\$\{priceUnitLabel\} \(HKD\)`}/,
  );
  assert.match(
    fieldsBody,
    /id={maxPriceId}[\s\S]{0,120}aria-label={`最高\$\{priceUnitLabel\} \(HKD\)`}/,
  );
  // priceUnitLabel must actually depend on the current deal type -- proves
  // the aria-label text isn't a static, always-identical string.
  assert.match(
    fieldsBody,
    /const priceUnitLabel = isAllDeals \? "價格" : isRent \? "月租" : "售價";/,
  );
});

test("each of the three filter selects has its SelectTrigger id wired to a real <Label htmlFor>", () => {
  const fieldsBody = extractFilterFieldsBody();
  for (const id of ["bedroomsId", "districtId", "estateId"]) {
    assert.match(
      fieldsBody,
      new RegExp(`<Label className="mb-2 block text-xs" htmlFor={${id}}>`),
      `expected a <Label htmlFor={${id}}> wired to its SelectTrigger`,
    );
    assert.match(
      fieldsBody,
      new RegExp(`<SelectTrigger id={${id}} className="h-11">`),
      `expected <SelectTrigger id={${id}}> with no redundant aria-label`,
    );
  }
  // The old floating-label-plus-redundant-aria-label pattern (DR-7) is gone
  // from these three selects.
  assert.doesNotMatch(fieldsBody, /aria-label="房數"/);
  assert.doesNotMatch(fieldsBody, /aria-label="地區"/);
  assert.doesNotMatch(fieldsBody, /aria-label="屋苑"/);
});

test("ListingCard and ListingCardRow omit freshness stamps and raw update copy", () => {
  const cardBody = source.slice(
    source.indexOf("function ListingCard("),
    source.indexOf("// Same data as ListingCard"),
  );
  const rowBody = source.slice(
    source.indexOf("function ListingCardRow("),
    source.indexOf("function Pagination("),
  );
  for (const [name, body] of [
    ["ListingCard", cardBody],
    ["ListingCardRow", rowBody],
  ]) {
    assert.doesNotMatch(
      body,
      /<FreshnessStamp\b|propertyUpdatedAt\(/,
      `expected ${name} to omit the freshness stamp`,
    );
    assert.doesNotMatch(body, /最後更新/, `expected ${name} to omit raw update copy`);
  }
  // Cards must not bring back the old raw date rendering either.
  assert.doesNotMatch(source, /formatHkDate/);
});

test("both card layouts get a share button reusing lib/share.ts's shareUrl (the exact mechanism property.$listingNo.tsx already used)", () => {
  assert.match(source, /from "@\/lib\/share"/);
  assert.match(source, /function handleCardShare\(/);
  assert.match(
    source,
    /function handleCardShare\([\s\S]*?listingNo: string,[\s\S]*?agentSlug\?: string \| null,[\s\S]*?agentStaffId\?: string \| null,/,
  );
  assert.match(source, /buildPropertyShareUrl\(\{ siteUrl: SITE_URL, listingNo, agentSlug \}\)/);
  assert.match(source, /void shareUrl\(title, url\)\.then\(/);
  assert.match(source, /trackPublicShareActionInBackground\(\{/);
  assert.match(source, /agentStaffId,\s*entityType: "listing",/);

  const cardBody = source.slice(
    source.indexOf("function ListingCard("),
    source.indexOf("// Same data as ListingCard"),
  );
  const rowBody = source.slice(
    source.indexOf("function ListingCardRow("),
    source.indexOf("function Pagination("),
  );
  for (const [name, body] of [
    ["ListingCard", cardBody],
    ["ListingCardRow", rowBody],
  ]) {
    assert.match(
      body,
      /normalizeAgentShareParam\(referralAgent\?\.public_slug \?\? referralAgent\?\.id\)/,
    );
    assert.match(body, /handleCardShare\(\s*safeTitle,\s*publicPropertyNo\(p\),/);
    assert.match(body, /referralAgent\?\.id,\s*\)/);
    // The share <button> must be a SIBLING of <Link>, not nested inside it
    // -- a <button> inside an <a> is invalid HTML and would leave a screen
    // reader unable to tell which element a click activates. Proven here by
    // checking the button's onClick appears AFTER the matching </Link>.
    const linkCloseIndex = body.indexOf("</Link>");
    const buttonIndex = body.indexOf("handleCardShare(");
    assert.ok(linkCloseIndex !== -1, `expected ${name} to render a <Link>`);
    assert.ok(
      buttonIndex > linkCloseIndex,
      `expected ${name}'s share button to be a sibling of <Link>, not nested inside it`,
    );
  }
});

test("lib/share.ts exports the reusable shareUrl helper and property.$listingNo.tsx's own share button now delegates to it", () => {
  const shareLibSource = readFileSync(new URL("../lib/share.ts", import.meta.url), "utf8");
  assert.match(shareLibSource, /export async function shareUrl\(/);
  assert.match(shareLibSource, /navigator\.share/);
  assert.match(shareLibSource, /navigator\.clipboard\.writeText/);

  const propertyPageSource = readFileSync(
    new URL("./property.$listingNo.tsx", import.meta.url),
    "utf8",
  );
  assert.match(propertyPageSource, /from "@\/lib\/share"/);
  assert.match(propertyPageSource, /const outcome = await shareUrl\(safeTitle, url\);/);
  assert.match(propertyPageSource, /trackPublicShareActionInBackground\(\{/);
  // The inline navigator.share/clipboard implementation this was extracted
  // from must actually be gone, not duplicated alongside the shared helper.
  assert.doesNotMatch(propertyPageSource, /await navigator\.clipboard\.writeText\(url\);/);
});

// ListingAlertForm lives in its own component file (so a browser fixture can render it
// against synthetic server functions); the route only imports and renders it.
const alertFormSource = readFileSync(
  new URL("../components/site/ListingAlertForm.tsx", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

test("the zero-results notify-me form's consent checkbox is never preselected", () => {
  const formStart = alertFormSource.indexOf("function ListingAlertForm(");
  assert.notEqual(formStart, -1, "ListingAlertForm must exist");
  const formSource = alertFormSource.slice(formStart);

  // The literal default value, not just "a checkbox exists somewhere" --
  // useState(false), never useState(true) and never seeded from a prop.
  assert.match(formSource, /const \[consent, setConsent\] = useState\(false\);/);
  assert.doesNotMatch(formSource, /useState\(true\)/);

  assert.match(formSource, /<Checkbox\b/);
  assert.match(formSource, /checked=\{consent\}/);
  assert.match(formSource, /id="alert-consent"/);
  // The consent copy is real, specific text -- imported from the same
  // module the server persists it from, not a locally-duplicated string.
  assert.match(formSource, /\{LISTING_ALERT_CONSENT_TEXT\}/);
  assert.doesNotMatch(formSource, /我同意接收/);

  // Submission is gated on the checkbox, both via the disabled submit
  // button and a defensive check inside the submit handler itself.
  assert.match(formSource, /disabled=\{submitting \|\| !consent\}/);
  assert.match(formSource, /if \(!consent\) \{/);
});

test("the notify-me form submits the CURRENT validated search filters, and is wired to the real server fn (not a stub)", () => {
  assert.match(alertFormSource, /import \{ createListingAlert \} from "@\/lib\/neon\/admin-data";/);
  assert.match(
    alertFormSource,
    /import \{ LISTING_ALERT_CONSENT_TEXT \} from "@\/lib\/neon\/listing-alerts\.js";/,
  );
  assert.match(
    source,
    /import \{ ListingAlertForm \} from "@\/components\/site\/ListingAlertForm";/,
  );

  const formStart = alertFormSource.indexOf("function ListingAlertForm(");
  const formSource = alertFormSource.slice(formStart);

  assert.match(formSource, /submitPublicForm\(\(\) =>\s+createListingAlert\(\{/);
  assert.match(formSource, /filters: \{ \.\.\.search \}/);
  assert.match(formSource, /consent,/);
});

test("ListingAlertForm renders inside the zero-results branch, alongside the existing SearchFallbackCTA", () => {
  const zeroResultsStart = source.indexOf("rows.length === 0 ? (");
  assert.notEqual(zeroResultsStart, -1);
  const zeroResultsBlock = source.slice(
    zeroResultsStart,
    source.indexOf(') : viewMode === "grid"', zeroResultsStart),
  );

  assert.match(zeroResultsBlock, /<SearchFallbackCTA/);
  assert.match(zeroResultsBlock, /<ListingAlertForm\b[^>]*\bsearch=\{search\}/);
});

test("ListingAlertForm is keyed by the current search so a result for search A never shows on search B", () => {
  // The route component stays mounted while the visitor changes filters from one zero-result
  // search to another; without a key the form's `submitted` panel (已設定通知) or its inline
  // error line from the first search would carry over to the second.
  const zeroResultsStart = source.indexOf("rows.length === 0 ? (");
  const zeroResultsBlock = source.slice(
    zeroResultsStart,
    source.indexOf(') : viewMode === "grid"', zeroResultsStart),
  );
  assert.match(zeroResultsBlock, /<ListingAlertForm\b[^>]*\bkey=\{JSON\.stringify\(search\)\}/);
});

test("listings route caches through publicPageCacheHeaders", () => {
  assert.match(
    source,
    /^import \{ publicPageCacheHeaders \} from "@\/lib\/http\/public-cache\.js";$/m,
  );
  assert.match(
    source,
    /errorComponent: ListingsErrorComponent,\n {2}headers: publicPageCacheHeaders,\n {2}component: ListingsPage,/,
  );
});

test("first listing card image is eager with fetchPriority high; the rest stay lazy", () => {
  const cardBody = source.slice(
    source.indexOf("function ListingCard("),
    source.indexOf("// Same data as ListingCard"),
  );
  const rowBody = source.slice(
    source.indexOf("function ListingCardRow("),
    source.indexOf("function Pagination("),
  );
  const gridMap = source.slice(
    source.indexOf('viewMode === "grid" ? ('),
    source.indexOf('<ul className="space-y-3">'),
  );
  const listMap = source.slice(
    source.indexOf('<ul className="space-y-3">'),
    source.indexOf("</ul>", source.indexOf('<ul className="space-y-3">')),
  );
  for (const [name, map, component] of [
    ["grid", gridMap, "ListingCard"],
    ["list", listMap, "ListingCardRow"],
  ]) {
    assert.match(map, /rows\.map\(\(p: ListingRow, index: number\) =>/, `${name} map index`);
    assert.match(
      map,
      new RegExp(String.raw`<${component}\s[\s\S]*?priority=\{index === 0\}`),
      name,
    );
  }
  for (const [name, body] of [
    ["ListingCard", cardBody],
    ["ListingCardRow", rowBody],
  ]) {
    assert.match(body, /priority\?: boolean/, `${name} declares priority`);
    assert.match(body, /<AppImage[^>]*loading=\{priority \? "eager" : "lazy"\}/, name);
    assert.match(body, /<AppImage[^>]*fetchPriority=\{priority \? "high" : undefined\}/, name);
  }
});
