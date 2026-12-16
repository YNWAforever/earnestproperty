import type { VariantSet } from "../media/remote-variants.mjs";
import type { PublicSourceMetadata } from "../mls/public-source-metadata.mjs";
import type { PublicSourceLocation } from "../mls/public-source-location.mjs";
export type NeonListingSort = "newest" | "price_asc" | "price_desc" | "area" | "psf";

export type NeonListingFiltersInput = {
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

export type NeonSimilarListingsInput = {
  estateId: string;
  dealType: "sale" | "rent";
  excludeId: string;
  limit: number;
};

export type NeonEstateSnapshot = {
  name_zh: string;
  slug: string;
  district_slug: string;
  year_completed: number | null;
  developer: string | null;
  total_units: number | null;
  lat: number | null;
  lng: number | null;
};

/** A row from the `branches` table (20260830160000_branches_entity.sql) --
 * the real, admin-editable entity that `staff_users.branch_id` links to,
 * seeded from (but no longer read out of) SITE_BRANCHES. */
export type NeonBranchRecord = {
  id: string;
  slug: string;
  name: string;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  photo: string | null;
};

export type NeonPublicAgentProfile = {
  id: string;
  public_slug: string | null;
  name_zh: string | null;
  name_en: string | null;
  job_title: string | null;
  phone: string | null;
  whatsapp: string | null;
  licence_no: string | null;
  avatar_url: string | null;
  /** Free-text branch label -- the legacy field, kept as the fallback when
   * `branch_id` is unset or doesn't resolve. Never defaulted; null means
   * "not recorded", not "assume the first branch". */
  branch: string | null;
  /** FK into `branches.id`. Nullable and starts NULL for every existing row
   * -- see 20260830160000_branches_entity.sql's header comment for why this
   * is never backfilled/guessed. Resolve it against a fetched
   * NeonBranchRecord[] (see listBranches()/fetchNeonBranches()), preferring
   * it over `branch` when it resolves -- see agentBranchName() in
   * src/lib/agent-directory.ts, the single place this preference is coded. */
  branch_id: string | null;
  bio: string | null;
  specialties: string[];
  served_estate_slugs: string[];
  languages: string[];
};

export type NeonStaffProfile = NeonPublicAgentProfile;

export type PropertyOffering = {
  id: string;
  listing_no: string;
  deal_type: "sale" | "rent";
  price: number | null;
  rent: number | null;
  status: string;
};

export type NeonPropertyRow = {
  source_location?: PublicSourceLocation;
  source_contact?: PublicSourceMetadata["source_contact"];
  source_freshness?: PublicSourceMetadata["source_freshness"];
  id: string;
  listing_no: string;
  public_listing_no?: string;
  listing_aliases?: string[];
  offerings?: PropertyOffering[];
  canonical_property_no: string | null;
  title_zh: string;
  title_en: string | null;
  deal_type: "sale" | "rent";
  estate_id: string | null;
  district_slug: string;
  address: string | null;
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  gross_area: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floor: string | null;
  orientation: string | null;
  management_fee: number | null;
  features: string[] | null;
  description: string | null;
  // CMS-authored per-listing meta (admin AdminPropertyWorkspace); null on
  // every imported row. Read by property.$listingNo.tsx's head().
  seo_title?: string | null;
  seo_description?: string | null;
  images: string[] | null;
  image_variants?: Record<string, VariantSet>;
  video_url: string | null;
  floorplan_url: string | null;
  status: string;
  featured: boolean;
  source_site: string | null;
  legacy_detail_id: string | null;
  legacy_property_no: string | null;
  legacy_url: string | null;
  source_url: string | null;
  source_updated_at: string | null;
  last_seen_at: string | null;
  last_scraped_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  estates: NeonEstateSnapshot | null;
  profiles: NeonStaffProfile | null;
  /** Up to two correspondent agents captured from the source listing (property_agents).
   * The listing page shows them and the enquiry records which one the visitor chose. */
  agents?: NeonPublicAgentProfile[];
};

export type NeonListingSearchResult = {
  rows: NeonPropertyRow[];
  total: number;
};

export type NeonCorridorInventoryInput = {
  districtSlugs: string[];
  estateSlugs: string[];
  textAliases: string[];
  /**
   * Place names that must exclude a row even if it matches one of the
   * inclusion predicates above -- e.g. a `district_slug: "castle-peak-road"`
   * row whose title/address names a place outside the corridor. Applied as a
   * SQL-level `AND NOT (...)` so both the COUNT totals and the fetched rows
   * agree. See `corridorRegionScope.outOfScopeTextAliases` in
   * src/content/castle-peak-road.ts, the single source of truth for this list.
   */
  outOfScopeTextAliases: string[];
  limit: number;
};

export type NeonCorridorInventoryResult = {
  saleTotal: number;
  rentTotal: number;
  saleRows: NeonPropertyRow[];
  rentRows: NeonPropertyRow[];
};

export type HomepagePromoAreaKey = "sham-tseng" | "castle-peak-road-west" | "yau-kom-tau-ting-kau";

export type HomepagePromoFilter = "all" | "exclusive" | HomepagePromoAreaKey;

export type NeonHomepagePromoAreaScope = {
  districtSlugs: string[];
  estateSlugs: string[];
  textAliases: string[];
  allDistrictSlugs: string[];
  allEstateSlugs: string[];
};

export type NeonSharpPromoInput = {
  limit: number;
  filter: HomepagePromoFilter;
  rotationSeed: string;
  excludeListingNos: string[];
  districtSlugs: string[];
  estateSlugs: string[];
  textAliases: string[];
  outOfScopeTextAliases: string[];
  area?: NeonHomepagePromoAreaScope;
};

export type NeonLegacyPropertyMatch = {
  listing_no: string;
} | null;

export type NeonEstateOption = {
  slug: string;
  name_zh: string;
};

export type NeonTransactionDealType = "sale" | "rent";

export type NeonRecentTransactionsInput = {
  estateSlug?: string;
  districtSlug?: string;
  /** "all" (the default) applies no deal_type predicate. */
  dealType?: NeonTransactionDealType | "all";
  /** "YYYY-MM" -- bounds deal_date to that calendar month. */
  month?: string;
  minPrice?: number;
  maxPrice?: number;
  limit: number;
  offset?: number;
};

export type NeonTransactionEstateSnapshot = {
  name_zh: string;
  slug: string;
  district_slug: string;
};

export type NeonTransactionRow = {
  id: string;
  deal_date: string | null;
  deal_type: NeonTransactionDealType;
  price: number | null;
  saleable_area: number | null;
  saleable_psf: number | null;
  unit: string | null;
  block: string | null;
  floor_band: string | null;
  source: string | null;
  source_url: string | null;
  verified_at: string | null;
  estates: NeonTransactionEstateSnapshot | null;
};
