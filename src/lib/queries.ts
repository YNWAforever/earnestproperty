import { publicCall } from "./neon/blog-public";
import type { VariantSet } from "./media/remote-variants.mjs";
import type { PublicOffering } from "./property-public";
import {
  fetchNeonArticleBySlug,
  fetchNeonCmsVideos,
  fetchNeonCorridorInventory,
  fetchNeonDistrictTransactions,
  fetchNeonEstateBySlug,
  fetchNeonEstateOptions,
  fetchNeonEstateTransactions,
  fetchNeonEstates,
  fetchNeonEstatesBySlugs,
  fetchNeonFaqs,
  fetchNeonFeaturedProperties,
  fetchNeonListingCountsByEstate,
  fetchNeonListingsForAgent,
  fetchNeonListingsForEstate,
  fetchNeonPropertyByLegacyDetailId,
  fetchNeonPropertyByListingNo,
  fetchNeonPublishedArticles,
  fetchNeonRecentTransactions,
  fetchNeonRecentTransactionsCount,
  fetchNeonSharpPromoProperties,
  fetchNeonSimilarListings,
  searchNeonListings,
} from "@/lib/neon/public-data";
import type {
  HomepagePromoAreaKey,
  HomepagePromoFilter,
  NeonEstateOption,
  NeonListingSort,
  NeonPropertyRow,
  NeonSharpPromoInput,
  NeonTransactionDealType,
  NeonTransactionRow,
} from "@/lib/neon/public-data.types";
export type { HomepagePromoAreaKey, HomepagePromoFilter } from "@/lib/neon/public-data.types";
import {
  castlePeakRoadSegments,
  corridorRegionScope,
  isWithinCorridorRegion,
} from "@/content/castle-peak-road";
import { estateRegistry } from "@/content/estate-registry";
import {
  type ClientAreaGroupKey,
  approvedPresentationEstateSlugs,
  clientAreaGroupsInNavOrder,
  getClientAreaGroup,
} from "@/content/client-area-presentation";

/**
 * Derived from estate-registry.ts's `legacySlug` field (DR-10) instead of a
 * second hand-maintained mapping -- keeps the same canonical -> legacy slug
 * direction the rest of this file's slug-resolution logic already assumes.
 */
const ESTATE_DB_SLUG_FALLBACKS: Record<string, string> = Object.fromEntries(
  estateRegistry
    .filter((entry): entry is typeof entry & { legacySlug: string } => Boolean(entry.legacySlug))
    .map((entry) => [entry.slug, entry.legacySlug]),
);

function canonicalEstateSlug(dbSlug: string) {
  for (const [canonical, legacy] of Object.entries(ESTATE_DB_SLUG_FALLBACKS)) {
    if (legacy === dbSlug) return canonical;
  }
  return dbSlug;
}

function estateSlugCandidates(slug: string) {
  const canonical = canonicalEstateSlug(slug);
  return Array.from(
    new Set([slug, canonical, ESTATE_DB_SLUG_FALLBACKS[canonical]].filter(Boolean)),
  );
}

function withCanonicalSlug<T extends { slug?: string }>(estate: T, requestedSlug?: string): T {
  return {
    ...estate,
    slug: requestedSlug ?? canonicalEstateSlug(estate.slug ?? ""),
  };
}

export type EstateSummary = {
  slug: string;
  name_zh: string;
  district_slug: string | null;
  total_units: number | null;
  avg_saleable_psf: number | null;
  hero_image: string | null;
};

export type FeaturedProperty = {
  public_listing_no?: string;
  listing_aliases?: string[];
  offerings?: PublicOffering[];
  id: string;
  listing_no: string;
  canonical_property_no: string | null;
  title_zh: string;
  deal_type: string;
  district_slug: string;
  address: string | null;
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  features: string[] | null;
  images: string[] | null;
  image_variants?: Record<string, VariantSet>;
  // Already selected by `listingColumns`; surfaced here so the homepage's
  // featured cards can badge which listings have a walkthrough video.
  video_url: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  last_seen_at: string | null;
  source_site: string | null;
  estates: { name_zh: string; slug: string; district_slug: string } | null;
};

export type FaqItem = { question: string; answer: string };

export type HomepagePromoViews = Record<HomepagePromoFilter, FeaturedProperty[]>;

export const HOMEPAGE_PROMO_FILTERS: ReadonlyArray<{
  key: HomepagePromoFilter;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "exclusive", label: "獨家盤" },
  ...clientAreaGroupsInNavOrder().map((group) => ({ key: group.key, label: group.label })),
];

/**
 * Backs the homepage's 深井核心屋苑 grid.
 *
 * Was `fetchEstatesByDistrict("sham-tseng")`, which asked the database for one
 * district and so could never return 帝華軒 or 龍騰閣 -- both real, published
 * rows whose `district_slug` is "tsing-lung-tau", the 青龍頭 value. The client
 * groups 青龍頭 with 深井 commercially (docx p1/p3) while the database keeps
 * the two districts apart, which is exactly the distinction
 * client-area-presentation.ts encodes. Resolving by approved canonical
 * membership fixes the missing cards without falsifying any estate's real
 * district.
 */
export async function fetchEstates(): Promise<EstateSummary[]> {
  return fetchEstatesForAreaGroup("sham-tseng");
}

/**
 * Loads the published `estates` rows for one client presentation group, by
 * approved canonical membership, in a single bounded query.
 *
 * Legacy slugs are resolved both ways (a row still seeded under a retired slug
 * is found, and comes back canonicalised) so an estate that was renamed does
 * not silently vanish from a group.
 *
 * The corridor region gate still runs -- an approved estate passes it via
 * isApprovedPresentationEstate, and anything not in the group was never asked
 * for, so this cannot widen the public surface beyond the client's own list.
 */
export async function fetchEstatesForAreaGroup(key: ClientAreaGroupKey): Promise<EstateSummary[]> {
  const group = getClientAreaGroup(key);
  const slugs = [...group.primary, ...group.secondary].flatMap((ref) =>
    estateSlugCandidates(ref.slug),
  );
  if (slugs.length === 0) return [];
  const rows = await fetchNeonEstatesBySlugs({ data: { slugs } });
  return (rows as EstateSummary[])
    .map((estate) => withCanonicalSlug(estate))
    .filter((estate) =>
      isWithinCorridorRegion({
        districtSlug: estate.district_slug,
        estateSlug: estate.slug,
        text: [estate.name_zh],
      }),
    );
}

export async function fetchEstatesByDistrict(districtSlug: string): Promise<EstateSummary[]> {
  const rows = await fetchNeonEstates({ data: { districtSlug } });
  return (rows as EstateSummary[])
    .map((estate) => withCanonicalSlug(estate))
    .filter((estate) =>
      isWithinCorridorRegion({
        districtSlug: estate.district_slug,
        estateSlug: estate.slug,
        text: [estate.name_zh],
      }),
    );
}

/** Shape of the `estates` row consumed by /estate/$slug. Declared here because
 * this is the boundary where an untyped `SELECT *` enters typed code -- without
 * it every field arrived as `unknown` and callers silently lost type checking. */
export type EstateRecord = {
  id: string;
  slug: string;
  name_zh: string;
  name_en: string | null;
  district_slug: string | null;
  developer: string | null;
  description: string | null;
  year_completed: number | null;
  phases: number | null;
  total_units: number | null;
  avg_saleable_psf: number | string | null;
  hero_image: string | null;
  facilities: string[] | null;
  // DR-10: previously written by the admin CMS estate form but never read on
  // the public site. `fetchEstateBySlug`'s SQL is `SELECT *`, so both columns
  // already arrive on every row -- this only widens the type to expose them.
  seo_title: string | null;
  seo_description: string | null;
  // P4 Task 2's migration added this column; every row (including the 5 with
  // real detail pages) is NULL until an estate is manually verified. `SELECT
  // *` already returns it -- widening the type here is what lets Task 4's
  // verified-facts DataNote read it type-safely.
  verified_at: string | null;
};

export async function fetchEstateBySlug(slug: string): Promise<EstateRecord | null> {
  for (const candidate of estateSlugCandidates(slug)) {
    const estate = await fetchNeonEstateBySlug({ data: { slug: candidate } });
    if (estate) {
      return withCanonicalSlug(estate as EstateRecord, canonicalEstateSlug(slug));
    }
  }
  return null;
}

async function fetchFaqsByScope(scope: string): Promise<FaqItem[]> {
  return (await fetchNeonFaqs({ data: { scope } })) as FaqItem[];
}

export async function fetchFaqs(scope: string): Promise<FaqItem[]> {
  const rows = await fetchFaqsByScope(scope);
  if (rows.length > 0 || !scope.startsWith("estate:")) return rows;

  const slug = scope.replace("estate:", "");
  const fallback = ESTATE_DB_SLUG_FALLBACKS[slug];
  return fallback ? fetchFaqsByScope(`estate:${fallback}`) : rows;
}

const FEATURED_DISPLAY_LIMIT = 6;

/**
 * Homepage listing bands share the old 最新放盤 scope: corridor estates,
 * six cards, canonical dedupe. SQL chooses which inventory each band is.
 */
export async function fetchFeaturedProperties(): Promise<FeaturedProperty[]> {
  return loadHomepageListings(homepageListingQuery(undefined, "newest"));
}

/** 黃金必走盤: current approved sale gold/pinned placements, latest 28Hse update first. */
export async function fetchGoldStickyProperties(): Promise<FeaturedProperty[]> {
  return loadHomepageListings(homepageListingQuery("28hse-paid", "promotion"));
}

const HOMEPAGE_AREA_BY_LABEL: Record<string, ClientAreaGroupKey> = {
  深井: "sham-tseng",
  青山公路: "castle-peak-road-west",
  汀九: "yau-kom-tau-ting-kau",
};

// Explicit client group membership wins over the registry's legacy display
// label. 豪景花園 (hong-kong-garden) is in the 深井 / 青龍頭 group and must not
// appear in 青山公路區小欖至三聖 just because its old display label says
// 青山公路. The registry label is only a fallback for unclaimed estates.
const homepagePromoEstateArea = new Map<string, ClientAreaGroupKey>();
for (const group of clientAreaGroupsInNavOrder()) {
  for (const ref of [...group.primary, ...group.secondary]) {
    homepagePromoEstateArea.set(ref.slug, group.key);
  }
}
for (const entry of estateRegistry) {
  const registryArea = entry.homepageDistrict
    ? HOMEPAGE_AREA_BY_LABEL[entry.homepageDistrict]
    : undefined;
  const area = homepagePromoEstateArea.get(entry.slug) ?? registryArea;
  if (area) homepagePromoEstateArea.set(entry.slug, area);
  if (entry.legacySlug && area) homepagePromoEstateArea.set(entry.legacySlug, area);
}

export function homepagePromoAreaEstateSlugs(key: ClientAreaGroupKey): string[] {
  return Array.from(homepagePromoEstateArea.entries())
    .filter(([, area]) => area === key)
    .flatMap(([slug]) => estateSlugCandidates(slug));
}

function homepagePromoAreaTextAliases(key: ClientAreaGroupKey): string[] {
  if (key === "sham-tseng") {
    return (
      castlePeakRoadSegments.find((segment) => segment.slug === "sham-tseng")?.textAliases ?? []
    );
  }
  if (key === "yau-kom-tau-ting-kau") {
    return castlePeakRoadSegments.find((segment) => segment.slug === "ting-kau")?.textAliases ?? [];
  }
  return [];
}

const allHomepagePromoEstateSlugs = Array.from(
  new Set(clientAreaGroupsInNavOrder().flatMap((group) => homepagePromoAreaEstateSlugs(group.key))),
);

function homepagePromoAreaScope(key: HomepagePromoAreaKey): NeonSharpPromoInput["area"] {
  const group = getClientAreaGroup(key);
  return {
    districtSlugs: group.districtSlugs,
    estateSlugs: homepagePromoAreaEstateSlugs(key),
    textAliases: homepagePromoAreaTextAliases(key),
    allDistrictSlugs: corridorRegionScope.districtSlugs,
    allEstateSlugs: allHomepagePromoEstateSlugs,
  };
}

export function homepagePromoRotationSeed(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * 筍盤推介: five precomputed views (全部, 獨家盤, three client areas) from the
 * Property.hk + earnestproperty.com.hk pool. The displayed 黃金必走盤 cards are
 * passed in as exclusions so no promo view repeats them, and rotation is stable
 * for the Hong Kong day to keep SSR, hydration and CDN caching consistent.
 */
export async function fetchHomepagePromoViews(
  excludeListingNos: string[],
  now = new Date(),
): Promise<HomepagePromoViews> {
  const rotationSeed = homepagePromoRotationSeed(now);
  const scope = homepageListingScope();
  const entries = await Promise.all(
    HOMEPAGE_PROMO_FILTERS.map(async ({ key: filter }) => {
      const area =
        filter !== "all" && filter !== "exclusive" ? homepagePromoAreaScope(filter) : undefined;
      const data: NeonSharpPromoInput = {
        limit: FEATURED_DISPLAY_LIMIT,
        filter,
        rotationSeed,
        excludeListingNos,
        ...scope,
        ...(area ? { area } : {}),
      };
      const rows = (await fetchNeonSharpPromoProperties({ data })) as FeaturedProperty[];
      return [filter, selectHomepageListings(rows)] as const;
    }),
  );
  return Object.fromEntries(entries) as HomepagePromoViews;
}

function homepageListingScope() {
  return {
    districtSlugs: corridorRegionScope.districtSlugs,
    // The client's approved presentation estates join the corridor's own
    // estates here. This is what lets 香港黃金海岸 stock through a place-name
    // gate that rejects the literal string 黃金海岸 -- an explicit,
    // per-estate allowance, not a widening of 屯門 or 大欖涌.
    estateSlugs: Array.from(
      new Set([...corridorEstateSlugsForFeed(), ...approvedPresentationEstateSlugs]),
    ),
    textAliases: corridorRegionScope.textAliases,
    outOfScopeTextAliases: corridorRegionScope.outOfScopeTextAliases,
  };
}

function homepageListingQuery(selection: "28hse-paid" | undefined, order: "newest" | "promotion") {
  return {
    limit: FEATURED_DISPLAY_LIMIT,
    order,
    selection,
    ...homepageListingScope(),
  };
}

async function loadHomepageListings(
  data: ReturnType<typeof homepageListingQuery>,
): Promise<FeaturedProperty[]> {
  const rows = (await fetchNeonFeaturedProperties({ data })) as FeaturedProperty[];
  // Scope and canonical deduplication run in SQL before the six-card limit;
  // this final scope check and dedupe remain defensive checks for legacy rows.
  return selectHomepageListings(rows);
}

function selectHomepageListings(rows: FeaturedProperty[]): FeaturedProperty[] {
  return dedupeListings(
    rows.filter((row) =>
      isWithinCorridorRegion({
        districtSlug: row.district_slug,
        estateSlug: row.estates?.slug,
        estateDistrictSlug: row.estates?.district_slug,
        text: [row.title_zh, row.address, row.estates?.name_zh],
      }),
    ),
  ).slice(0, FEATURED_DISPLAY_LIMIT);
}

/** The corridor segments' own strict-inventory estates, deduplicated. */
function corridorEstateSlugsForFeed(): string[] {
  return Array.from(new Set(castlePeakRoadSegments.flatMap((segment) => segment.estateSlugs)));
}

export type DistrictTransaction = {
  deal_date: string | null;
  saleable_psf: number | null;
  price: number | null;
  saleable_area: number | null;
  unit: string | null;
  estates: { name_zh: string; slug: string } | null;
};

export async function fetchDistrictTransactions(
  districtSlug: string,
  monthsBack = 12,
): Promise<DistrictTransaction[]> {
  return (await fetchNeonDistrictTransactions({
    data: { districtSlug, monthsBack },
  })) as DistrictTransaction[];
}

export async function fetchPropertyByListingNo(listingNo: string) {
  return (await fetchNeonPropertyByListingNo({
    data: { listingNo },
  })) as NeonPropertyRow | null;
}

export async function fetchListingCountsByEstate() {
  return new Map(Object.entries(await fetchNeonListingCountsByEstate()));
}

export type ListingFilters = {
  hasVideo?: boolean;
  deal: "sale" | "rent" | "all";
  keyword?: string;
  minPrice?: number;
  maxPrice?: number;
  minArea?: number;
  maxArea?: number;
  bedrooms?: number;
  estateSlug?: string;
  districtSlug?: string;
  agentId?: string;
  sort: NeonListingSort;
  page: number;
  pageSize: number;
};

export type ListingRow = Pick<
  NeonPropertyRow,
  | "id"
  | "listing_no"
  | "canonical_property_no"
  | "public_listing_no"
  | "listing_aliases"
  | "offerings"
  | "title_zh"
  | "deal_type"
  | "price"
  | "rent"
  | "saleable_area"
  | "bedrooms"
  | "bathrooms"
  | "floor"
  | "last_seen_at"
  | "source_site"
  | "images"
  | "image_variants"
  | "video_url"
  | "district_slug"
  | "address"
  | "estates"
>;

export type CorridorInventoryAliasInput = {
  districtSlugs: string[];
  estateSlugs: string[];
  textAliases: string[];
  limit?: number;
};

export type CorridorInventory = {
  saleTotal: number;
  rentTotal: number;
  saleRows: ListingRow[];
  rentRows: ListingRow[];
};

function cleanCorridorTerms(values: string[]) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function clampCorridorLimit(value: number | undefined) {
  const limit = typeof value === "number" && Number.isFinite(value) ? value : 6;
  return Math.min(Math.max(1, limit), 24);
}

function normalizeCorridorInventoryInput(
  input: CorridorInventoryAliasInput,
): Required<CorridorInventoryAliasInput> {
  return {
    districtSlugs: cleanCorridorTerms(input.districtSlugs),
    estateSlugs: cleanCorridorTerms(input.estateSlugs).flatMap(estateSlugCandidates),
    textAliases: cleanCorridorTerms(input.textAliases),
    limit: clampCorridorLimit(input.limit),
  };
}

function hasCorridorAliases(input: Required<CorridorInventoryAliasInput>) {
  return (
    input.districtSlugs.length > 0 || input.estateSlugs.length > 0 || input.textAliases.length > 0
  );
}

export function emptyCorridorInventory(): CorridorInventory {
  return {
    saleTotal: 0,
    rentTotal: 0,
    saleRows: [],
    rentRows: [],
  };
}

/** The server groups verified units before pagination. Retain legacy fallback for older callers. */
export function dedupeListings<
  T extends {
    listing_no: string;
    canonical_property_no?: string | null;
    public_listing_no?: string;
    listing_aliases?: string[];
    deal_type: string;
  },
>(rows: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const row of rows) {
    const key = row.public_listing_no
      ? `property:${row.public_listing_no}`
      : row.canonical_property_no
        ? `canonical:${row.canonical_property_no}:${row.deal_type}`
        : `listing:${row.listing_no}:${row.deal_type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
  }
  return result;
}

function withinCorridorScope(row: ListingRow): boolean {
  return isWithinCorridorRegion({
    districtSlug: row.district_slug,
    estateSlug: row.estates?.slug ?? null,
    estateDistrictSlug: row.estates?.district_slug ?? null,
    text: [row.title_zh, row.address],
  });
}

export async function fetchCorridorInventoryForAliases(
  input: CorridorInventoryAliasInput,
): Promise<CorridorInventory> {
  const normalized = normalizeCorridorInventoryInput(input);
  if (!hasCorridorAliases(normalized)) return emptyCorridorInventory();
  const result = await fetchNeonCorridorInventory({
    data: {
      ...normalized,
      // Fixed constant, not something callers choose per-segment -- every
      // corridor/nearby query excludes the same out-of-corridor place names.
      outOfScopeTextAliases: corridorRegionScope.outOfScopeTextAliases,
    },
  });
  // corridorWhere() (public-data.server.ts) now applies
  // corridorRegionScope.outOfScopeTextAliases as a SQL-level AND NOT EXISTS
  // exclusion, so saleTotal/rentTotal and the rows below are already computed
  // against the same filtered set -- the totals cannot outrun the rows the
  // way a purely client-side filter would let them. This app-layer filter
  // stays on as defense-in-depth (e.g. against a future regression in
  // corridorWhere()); with the SQL-level exclusion in place it should now
  // rarely if ever remove anything.
  return {
    saleTotal: result.saleTotal,
    rentTotal: result.rentTotal,
    saleRows: dedupeListings((result.saleRows as ListingRow[]).filter(withinCorridorScope)),
    rentRows: dedupeListings((result.rentRows as ListingRow[]).filter(withinCorridorScope)),
  };
}

export async function searchListings(f: ListingFilters): Promise<{
  rows: ListingRow[];
  total: number;
}> {
  const candidates = f.estateSlug ? estateSlugCandidates(f.estateSlug) : [undefined];
  let lastResult: Awaited<ReturnType<typeof searchNeonListings>> | null = null;

  for (const estateSlug of candidates) {
    const result = await searchNeonListings({
      data: { ...f, estateSlug },
    });
    if (!f.estateSlug || result.total > 0) {
      return {
        rows: dedupeListings(result.rows as ListingRow[]),
        total: result.total,
      };
    }
    lastResult = result;
  }

  return {
    rows: dedupeListings((lastResult?.rows ?? []) as ListingRow[]),
    total: lastResult?.total ?? 0,
  };
}

export type VideoListing = ListingRow & { video_url: string };

export type CmsVideo = {
  id: string;
  title: string;
  video_url: string;
  description: string | null;
  sort_order: number;
  created_at: string | null;
  /** Real upload date from YouTube. Null for videos added by hand in the CMS. */
  youtube_published_at: string | null;
  category: string | null;
};

export async function fetchCmsVideos(): Promise<CmsVideo[]> {
  return (await fetchNeonCmsVideos()) as CmsVideo[];
}

export async function fetchVideoListings(limit = 12): Promise<VideoListing[]> {
  const result = await searchListings({
    deal: "all",
    sort: "newest",
    page: 1,
    hasVideo: true,
    // Keep duplicate headroom: searchListings dedupes canonical source rows
    // after the database has selected this bounded set of matching videos.
    pageSize: Math.max(limit * 3, limit),
  });

  return result.rows
    .filter(
      (row): row is VideoListing =>
        typeof row.video_url === "string" && row.video_url.trim().length > 0,
    )
    .slice(0, limit);
}

export async function fetchVideosPageData() {
  const [cmsVideos, listingVideos] = await Promise.all([fetchCmsVideos(), fetchVideoListings(12)]);
  return { cmsVideos, listingVideos };
}

export async function fetchListingsForEstate(estateSlug: string, limit = 6): Promise<ListingRow[]> {
  for (const candidate of estateSlugCandidates(estateSlug)) {
    const rows = (await fetchNeonListingsForEstate({
      data: { estateSlug: candidate, limit },
    })) as ListingRow[];
    if (rows.length > 0) return dedupeListings(rows);
  }
  return [];
}

export async function fetchListingsForAgent(agentId: string, limit = 6): Promise<ListingRow[]> {
  const rows = (await fetchNeonListingsForAgent({
    data: { agentId, limit },
  })) as ListingRow[];
  return dedupeListings(rows);
}

export async function fetchPropertyByLegacyDetailId(oldId: string) {
  return fetchNeonPropertyByLegacyDetailId({ data: { oldId } });
}

export type SimilarListing = {
  public_listing_no?: string;
  listing_aliases?: string[];
  offerings?: PublicOffering[];
  id: string;
  listing_no: string;
  canonical_property_no: string | null;
  title_zh: string;
  deal_type: "sale" | "rent";
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  bedrooms: number | null;
  images: string[] | null;
  image_variants?: Record<string, VariantSet>;
};

export async function fetchSimilarListings(
  estateId: string,
  dealType: "sale" | "rent",
  excludeId: string,
  limit = 4,
): Promise<SimilarListing[]> {
  const rows = (await fetchNeonSimilarListings({
    data: { estateId, dealType, excludeId, limit },
  })) as SimilarListing[];
  return dedupeListings(rows);
}

export type EstateTransaction = {
  deal_date: string | null;
  unit: string | null;
  saleable_area: number | null;
  saleable_psf: number | null;
  price: number | null;
};

export async function fetchEstateTransactions(
  estateId: string,
  limit = 8,
): Promise<EstateTransaction[]> {
  return (await fetchNeonEstateTransactions({
    data: { estateId, limit },
  })) as EstateTransaction[];
}

export async function fetchEstateOptions() {
  const estates = await fetchNeonEstateOptions();

  // estates.slug is UNIQUE in the DB, but withCanonicalSlug collapses legacy
  // slugs (belvedere-garden, sea-pearl-garden) onto their canonical ones
  // (bellagio, rhine-garden) -- see ESTATE_DB_SLUG_FALLBACKS above. A database
  // that still holds a legacy row alongside the seeded canonical one (which is
  // exactly why ESTATE_DB_SLUG_FALLBACKS exists) would otherwise yield two
  // dropdown options with the same value and the same React key. Prefer the
  // already-canonical row so the surviving option is the one the rest of the
  // app resolves against.
  const byCanonicalSlug = new Map<string, ReturnType<typeof withCanonicalSlug<NeonEstateOption>>>();
  for (const estate of estates as NeonEstateOption[]) {
    const option = withCanonicalSlug(estate);
    const isAlreadyCanonical = estate.slug === option.slug;
    if (isAlreadyCanonical || !byCanonicalSlug.has(option.slug)) {
      byCanonicalSlug.set(option.slug, option);
    }
  }
  return [...byCanonicalSlug.values()];
}

export type ArticleSummary = {
  slug: string;
  title: string;
  excerpt: string | null;
  cover_image: string | null;
  category: string | null;
  reading_minutes: number | null;
  published_at: string | null;
  updated_at?: string | null;
};

export async function fetchPublishedArticles(): Promise<ArticleSummary[]> {
  return (await publicCall(() => fetchNeonPublishedArticles())) as ArticleSummary[];
}

export async function fetchPublishedArticlesByCategory(
  category: string,
): Promise<ArticleSummary[]> {
  const articles = await fetchPublishedArticles();
  return articles.filter((article) => article.category === category);
}

export async function fetchArticleBySlug(slug: string) {
  return publicCall(() => fetchNeonArticleBySlug({ data: { slug } }));
}

export type RecentTransaction = NeonTransactionRow;

export type RecentTransactionFilters = {
  estateSlug?: string;
  districtSlug?: string;
  /** "all" (the default) applies no deal_type predicate. */
  dealType?: NeonTransactionDealType | "all";
  /** "YYYY-MM" -- bounds deal_date to that calendar month. */
  month?: string;
  minPrice?: number;
  maxPrice?: number;
  limit?: number;
  offset?: number;
};

/**
 * Backs /transactions. Unlike fetchDistrictTransactions/
 * fetchEstateTransactions above (which stay scoped to their own existing
 * callers), this queries every district in one round trip via a dedicated
 * server query (fetchRecentTransactions in public-data.server.ts) that
 * accepts real filters and already applies the published/verification_state
 * gate -- see that function's own comment. Replaces the previous
 * implementation, which looped over three hardcoded district slugs and
 * merged/sorted/sliced the results client-side with no filter support.
 */
export async function fetchRecentTransactions(
  filters: RecentTransactionFilters = {},
): Promise<RecentTransaction[]> {
  const rows = await fetchNeonRecentTransactions({
    data: {
      estateSlug: filters.estateSlug,
      districtSlug: filters.districtSlug,
      dealType: filters.dealType,
      month: filters.month,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      limit: filters.limit ?? 24,
      offset: filters.offset,
    },
  });
  return rows as RecentTransaction[];
}

export async function fetchRecentTransactionsCount(
  filters: Omit<RecentTransactionFilters, "limit" | "offset"> = {},
): Promise<number> {
  return fetchNeonRecentTransactionsCount({
    data: {
      estateSlug: filters.estateSlug,
      districtSlug: filters.districtSlug,
      dealType: filters.dealType,
      month: filters.month,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
    },
  });
}
