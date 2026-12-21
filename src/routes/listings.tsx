import {
  publicPropertyNo,
  propertyPriceSummary,
  propertyDealLabel,
  publicPropertyTitle,
} from "@/lib/property-public";
import {
  createFileRoute,
  Link,
  stripSearchParams,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { LISTINGS_SEARCH_DEFAULTS } from "@/lib/public-search-defaults";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  Bed,
  Bath,
  Bookmark,
  BookmarkPlus,
  Heart,
  Maximize2,
  MapPin,
  MessageCircle,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Share2,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SkeletonBlock } from "@/components/layout/SkeletonBlock";
import { Container } from "@/components/layout/Container";
import { PageHero } from "@/components/site/PageHero";
import { ListingAlertForm } from "@/components/site/ListingAlertForm";
import { SearchFallbackCTA } from "@/components/site/SearchFallbackCTA";
import { canonicalLink, pageSeo, SITE_URL } from "@/content/seo";
import { listingSearchSeo } from "@/lib/listing-seo";
import { formatPrice, sanitizeListingText } from "@/lib/format";
import { shareUrl } from "@/lib/share";
import { buildContext, track } from "@/lib/analytics/events";
import { trackPublicShareActionInBackground } from "@/lib/analytics/share-tracking";
import {
  deleteSavedSearch,
  getSavedSearches,
  saveSearch,
  useFavourite,
  type SavedSearch,
} from "@/lib/saved-listings";
import { AppImage } from "@/components/media/AppImage";
import { searchListings, fetchEstateOptions, type ListingRow } from "@/lib/queries";
import { SITE_CONTACT } from "@/config/site";
import { resolveWhatsappLinks } from "@/lib/neon/whatsapp-enquiries";
import {
  resolvePublicWaAction,
  resolveWebsiteActions,
  type PublicWaAction,
} from "@/lib/whatsapp-enquiries/public-context";
import { itemListSchema, jsonLdScript } from "@/lib/schema";
import { publicPageCacheHeaders } from "@/lib/http/public-cache.js";
import { usePreviewPropertySearch, usePublicReferralAgent } from "@/hooks/use-public-referral";
import { recordReferralContactClick } from "@/lib/analytics/referral-events-client";
import { buildPropertyShareUrl, normalizeAgentShareParam } from "@/lib/property-share.js";

const PAGE_SIZE = 12;

const SORT_OPTIONS = ["newest", "price_asc", "price_desc", "area", "psf"] as const;

const searchSchema = z.object({
  deal: fallback(z.enum(["all", "sale", "rent"]), "all").default("all"),
  district: fallback(z.string().optional(), undefined),
  minPrice: fallback(z.number().int().min(0).optional(), undefined),
  maxPrice: fallback(z.number().int().min(0).optional(), undefined),
  minArea: fallback(z.number().int().min(0).optional(), undefined),
  maxArea: fallback(z.number().int().min(0).optional(), undefined),
  bedrooms: fallback(z.number().int().min(0).max(4).optional(), undefined),
  estate: fallback(z.string().optional(), undefined),
  keyword: fallback(
    z.union([z.string(), z.number().int().nonnegative().safe().transform(String)]).optional(),
    undefined,
  ),
  // Threads to the ALREADY-WORKING agentId filter at the query layer
  // (listingWhere in public-data.server.ts already adds `p.agent_id = ...`
  // when NeonListingFiltersInput.agentId is set -- see
  // listing-search.contract.test.mjs's "agentId scopes results to one
  // agent's listings" test). This param is what agents_.$slug.tsx's
  // "查看代理放盤" button now links to, instead of a bare, unscoped
  // /listings.
  agent: fallback(z.string().optional(), undefined),
  preview: fallback(z.union([z.string(), z.number()]).optional(), undefined),
  share: fallback(z.string().optional(), undefined),
  sort: fallback(z.enum(SORT_OPTIONS), "newest").default("newest"),
  page: fallback(z.number().int().min(1).max(10_000), 1).default(1),
});

export const Route = createFileRoute("/listings")({
  validateSearch: zodValidator(searchSchema),
  search: { middlewares: [stripSearchParams(LISTINGS_SEARCH_DEFAULTS)] },
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, context }) => {
    const [result, estates] = await Promise.all([
      searchListings({
        deal: deps.deal,
        keyword: deps.keyword?.trim() || undefined,
        districtSlug: deps.district === "all" ? undefined : deps.district,
        minPrice: deps.minPrice,
        maxPrice: deps.maxPrice,
        minArea: deps.minArea,
        maxArea: deps.maxArea,
        bedrooms: deps.bedrooms,
        estateSlug: deps.estate,
        agentId: deps.agent,
        sort: deps.sort,
        page: deps.page,
        pageSize: PAGE_SIZE,
      }),
      fetchEstateOptions(),
    ]);
    const offers = result.rows
      .filter((row) => publicPropertyNo(row))
      .map((row) => ({
        propertyId: row.id,
        publicListingNo: publicPropertyNo(row),
        dealType: row.deal_type,
        title: sanitizeListingText(publicPropertyTitle(row)) ?? row.title_zh,
      }));
    const listingEnquiryActions = await resolveWhatsappLinks({ data: { offers } })
      .then((response) => response.actions)
      .catch((error) => {
        console.error("WA_TRACKING_RESOLVER_FAILED", error);
        return resolveWebsiteActions(offers, [], SITE_CONTACT.whatsappPhone).actions;
      });
    const district = deps.district && deps.district !== "all" ? deps.district : null;
    const estate = deps.estate || null;
    const knownDistrict = !district || Object.hasOwn(DISTRICT_LABELS, district);
    const knownEstate = !estate || estates.some((option) => option.slug === estate);
    // Only a finite set of useful sale/rent, district and published-estate
    // result pages is eligible for indexing. Arbitrary searches remain fully
    // usable, but never place their terms (which may be personal) in head URLs.
    const hasAdHocFilters =
      Boolean(deps.keyword?.trim()) ||
      Boolean(deps.agent) ||
      deps.minPrice !== undefined ||
      deps.maxPrice !== undefined ||
      deps.minArea !== undefined ||
      deps.maxArea !== undefined ||
      deps.bedrooms !== undefined ||
      deps.sort !== "newest";
    return {
      ...result,
      referralAgent: context.referralAgent ?? null,
      estates,
      listingEnquiryActions,
      page: deps.page,
      seoSearch: {
        deal: deps.deal === "all" ? null : deps.deal,
        district: knownDistrict ? district : null,
        estate: knownEstate ? estate : null,
        indexable: !hasAdHocFilters && knownDistrict && knownEstate && !(district && estate),
      },
      // head() receives loaderData, not the search params, so the facts its
      // title/description need travel with the result. The estate's real name
      // is resolved here because `estates` is already fetched.
      seoFilters: {
        deal: deps.deal,
        districtSlug: deps.district === "all" ? null : (deps.district ?? null),
        estateName:
          estates.find((estate: { slug: string }) => estate.slug === deps.estate)?.name_zh ?? null,
        bedrooms: deps.bedrooms ?? null,
      },
    };
  },
  head: ({ loaderData }) => {
    const page = loaderData?.page ?? 1;
    const filters = loaderData?.seoFilters;
    const seoSearch = loaderData?.seoSearch;
    const params = new URLSearchParams();
    if (seoSearch?.deal) params.set("deal", seoSearch.deal);
    if (seoSearch?.district) params.set("district", seoSearch.district);
    if (seoSearch?.estate) params.set("estate", seoSearch.estate);
    if (page > 1) params.set("page", String(page));
    const canonical =
      seoSearch?.indexable === false
        ? null
        : params.size
          ? canonicalLink(`${pageSeo.listings.path}?${params.toString()}`)
          : canonicalLink(pageSeo.listings.path);
    // Every filter combination is its own crawlable URL, and they all used to
    // share one title and one description (only `page` touched the title). The
    // pageSeo entry stays the bare /listings copy, which is what an unfiltered
    // first page still renders through the generator's own defaults.
    const { title, description } = filters
      ? listingSearchSeo({
          deal: filters.deal,
          districtSlug: filters.districtSlug,
          estateName: filters.estateName,
          bedrooms: filters.bedrooms,
          page,
          total: loaderData?.total ?? 0,
        })
      : { title: pageSeo.listings.title, description: pageSeo.listings.description };
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        // The root layout sets a homepage og:url, so override it even for an
        // ad-hoc search. A safe hub URL never exposes a typed search term.
        {
          property: "og:url",
          content: canonical?.href ?? canonicalLink(pageSeo.listings.path).href,
        },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        // Empty result pages (including a page past the last result) and
        // arbitrary combinations are not search landing pages. Only decide
        // after the loader has run, so a transient load does not noindex a hub.
        ...(loaderData && (loaderData.rows.length === 0 || !loaderData.seoSearch.indexable)
          ? [{ name: "robots", content: "noindex,follow" }]
          : []),
      ],
      // The selected curated filter and page identify the actual result set.
      // Unsupported combinations are noindexed and have no misleading
      // canonical to an unrelated set of listings.
      links: canonical ? [canonical] : [],
    };
  },
  pendingComponent: ListingsPendingComponent,
  errorComponent: ListingsErrorComponent,
  headers: publicPageCacheHeaders,
  component: ListingsPage,
});

function describeListingSearch(
  search: ReturnType<typeof Route.useSearch>,
  estates: Array<{ slug: string; name_zh: string }>,
) {
  const parts = [
    search.deal === "sale" ? "售盤" : search.deal === "rent" ? "租盤" : "全部租售",
    search.estate ? estates.find((estate) => estate.slug === search.estate)?.name_zh : undefined,
    search.district,
    // Price bounds are only ever sent to the server when a deal type is
    // chosen (see listingWhere in public-data.server.ts -- deal="all" mixes
    // sale prices in millions with rents in thousands, so no bound can be
    // applied). Suppressing them here too keeps the summary from claiming a
    // filter that wasn't actually applied.
    search.deal !== "all" && search.minPrice
      ? `最低 ${listingPriceBound(search.minPrice, search.deal)}`
      : undefined,
    search.deal !== "all" && search.maxPrice
      ? `最高 ${listingPriceBound(search.maxPrice, search.deal)}`
      : undefined,
    search.bedrooms !== undefined
      ? `${search.bedrooms === 4 ? "4+" : search.bedrooms} 房`
      : undefined,
    search.keyword ? `關鍵字：${search.keyword}` : undefined,
  ].filter(Boolean);
  return parts.join(" / ") || "未指定條件";
}

type SortOption = (typeof SORT_OPTIONS)[number];

const SORT_LABELS: Record<SortOption, string> = {
  newest: "最新上架",
  price_asc: "價格由低至高",
  price_desc: "價格由高至低",
  area: "面積由大至小",
  psf: "呎價由低至高",
};

function SortSelect({ sort }: { sort: SortOption }) {
  const navigate = useNavigate({ from: "/listings" });

  return (
    <div className="flex items-center gap-2">
      <Label className="whitespace-nowrap text-xs" htmlFor="listing-sort">
        排序
      </Label>
      <Select
        value={sort}
        onValueChange={(value: SortOption) =>
          navigate({
            // Sorting keeps every other active filter as-is -- only the sort
            // column changes, plus the page resets since "page 2" means a
            // different set of rows once the ordering changes.
            search: (prev: Record<string, unknown>) => ({
              ...prev,
              sort: value,
              page: 1,
            }),
          })
        }
      >
        <SelectTrigger id="listing-sort" className="h-9 w-[168px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SORT_OPTIONS.map((option) => (
            <SelectItem key={option} value={option}>
              {SORT_LABELS[option]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type Estate = { slug: string; name_zh: string };

const DISTRICT_LABELS: Record<string, string> = {
  "sham-tseng": "深井",
  "ting-kau": "汀九",
  "tsuen-wan": "荃灣",
  "castle-peak-road": "青山公路",
};

function districtLabel(slug: string) {
  return DISTRICT_LABELS[slug] ?? slug;
}

type ActiveFilterChip = {
  key: string;
  label: string;
  // Keys removed from the search params when this chip is dismissed. Almost
  // always a single key -- one chip removes exactly the one param it
  // represents, never a whole-object replace (see PageLink/SortSelect for
  // the established `search: (prev) => ({ ...prev, ... })` merge pattern
  // this follows).
  removeKeys: string[];
};

function buildActiveFilterChips(
  search: ReturnType<typeof Route.useSearch>,
  estates: Estate[],
): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  if (search.deal !== "all") {
    chips.push({
      key: "deal",
      label: search.deal === "sale" ? "售盤" : "租盤",
      removeKeys: ["deal"],
    });
  }
  if (search.district) {
    chips.push({
      key: "district",
      label: `地區：${districtLabel(search.district)}`,
      removeKeys: ["district"],
    });
  }
  if (search.estate) {
    const name = estates.find((e) => e.slug === search.estate)?.name_zh ?? search.estate;
    chips.push({
      key: "estate",
      label: `屋苑：${name}`,
      removeKeys: ["estate"],
    });
  }
  if (search.bedrooms !== undefined) {
    chips.push({
      key: "bedrooms",
      label:
        search.bedrooms === 0
          ? "開放式"
          : search.bedrooms === 4
            ? "4 房或以上"
            : `${search.bedrooms} 房`,
      removeKeys: ["bedrooms"],
    });
  }
  // Mirrors describeListingSearch()'s gate above: the server (listingWhere
  // in public-data.server.ts) ignores price bounds entirely when no deal
  // type is chosen (sale prices are in millions, rents in thousands -- no
  // single bound can mean both), so a chip claiming a price filter is
  // active here would misrepresent what's actually filtering the results,
  // e.g. after dismissing just the "售盤"/"租盤" chip while a price bound
  // is still in the URL.
  if (search.deal !== "all" && search.minPrice !== undefined) {
    chips.push({
      key: "minPrice",
      label: `最低 ${listingPriceBound(search.minPrice, search.deal)}`,
      removeKeys: ["minPrice"],
    });
  }
  if (search.deal !== "all" && search.maxPrice !== undefined) {
    chips.push({
      key: "maxPrice",
      label: `最高 ${listingPriceBound(search.maxPrice, search.deal)}`,
      removeKeys: ["maxPrice"],
    });
  }
  if (search.minArea !== undefined) {
    chips.push({
      key: "minArea",
      label: `最小 ${search.minArea} 呎`,
      removeKeys: ["minArea"],
    });
  }
  if (search.maxArea !== undefined) {
    chips.push({
      key: "maxArea",
      label: `最大 ${search.maxArea} 呎`,
      removeKeys: ["maxArea"],
    });
  }
  if (search.keyword) {
    chips.push({
      key: "keyword",
      label: `關鍵字：${search.keyword}`,
      removeKeys: ["keyword"],
    });
  }
  // Set only via a deep link from an agent's profile page (agents_.$slug.tsx's
  // "查看代理放盤" button) -- no filter control sets this directly, but it
  // still needs a chip so a visitor who landed here scoped to one agent can
  // see that scoping and clear it, same as every other active param.
  if (search.agent) {
    chips.push({
      key: "agent",
      label: "指定代理放盤",
      removeKeys: ["agent"],
    });
  }
  if (search.sort !== "newest") {
    chips.push({
      key: "sort",
      label: `排序：${SORT_LABELS[search.sort as SortOption]}`,
      removeKeys: ["sort"],
    });
  }

  return chips;
}

/** A price bound in the site price format; only called once a deal type is chosen. */
function listingPriceBound(value: number, deal: string) {
  return formatPrice(value, { dealType: deal === "rent" ? "rent" : "sale" }) ?? "HK$0";
}

function FilterChip({ label, removeKeys }: { label: string; removeKeys: string[] }) {
  return (
    <Link
      to="/listings"
      search={(prev: Record<string, unknown>) => {
        const next: Record<string, unknown> = { ...prev };
        for (const key of removeKeys) {
          delete next[key];
        }
        next.page = 1;
        return next;
      }}
      className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-xs font-medium text-foreground transition hover:bg-accent"
      aria-label={`移除篩選：${label}`}
    >
      {label}
      <X className="h-3 w-3" />
    </Link>
  );
}

/**
 * All the mutable, not-yet-applied filter-panel state plus its apply/reset
 * actions, owned once at the page level so the desktop sidebar and the
 * mobile sheet render off the exact same state and the exact same apply()/
 * reset() closures -- never two independent copies that could drift.
 */
function useListingFiltersState(initial: ReturnType<typeof Route.useSearch>) {
  const navigate = useNavigate({ from: "/listings" });
  const [deal, setDeal] = useState<"all" | "sale" | "rent">(initial.deal);
  const [keyword, setKeyword] = useState(initial.keyword ?? "");
  const [district, setDistrict] = useState<string>(initial.district ?? "all");
  const [minPrice, setMinPrice] = useState(initial.minPrice?.toString() ?? "");
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice?.toString() ?? "");
  const [bedrooms, setBedrooms] = useState<string>(
    initial.bedrooms !== undefined ? initial.bedrooms.toString() : "any",
  );
  const [estate, setEstate] = useState<string>(initial.estate ?? "any");

  // Resync if user navigates via Pagination/Link/a dismissed filter chip.
  useEffect(() => {
    setDeal(initial.deal);
    setKeyword(initial.keyword ?? "");
    setDistrict(initial.district ?? "all");
    setMinPrice(initial.minPrice?.toString() ?? "");
    setMaxPrice(initial.maxPrice?.toString() ?? "");
    setBedrooms(initial.bedrooms !== undefined ? initial.bedrooms.toString() : "any");
    setEstate(initial.estate ?? "any");
  }, [
    initial.deal,
    initial.keyword,
    initial.district,
    initial.minPrice,
    initial.maxPrice,
    initial.bedrooms,
    initial.estate,
  ]);

  const isAllDeals = deal === "all";

  function apply() {
    navigate({
      search: {
        deal,
        keyword: keyword.trim() || undefined,
        district: district === "all" ? undefined : district,
        // Price is meaningless without a deal type (sale prices are in
        // millions, rents in thousands) -- the inputs are disabled under
        // "all" below, this guards a value left over from switching deal
        // types after typing a price.
        minPrice: !isAllDeals && minPrice ? Number(minPrice) : undefined,
        maxPrice: !isAllDeals && maxPrice ? Number(maxPrice) : undefined,
        bedrooms: bedrooms === "any" ? undefined : Number(bedrooms),
        estate: estate === "any" ? undefined : estate,
        // This panel doesn't manage sort/area-bound/agent state -- pass the
        // already-active values straight through so clicking 套用/套用篩選
        // doesn't silently reset a sort the user picked via SortSelect (or
        // an area bound or agent scope arriving via a shared URL) back to
        // its default. Losing `agent` here specifically would mean a user
        // who landed on /listings?agent=<id> from an agent's profile page,
        // then touched any OTHER filter and clicked 套用篩選, would silently
        // fall back to browsing every agent's listings instead of staying
        // scoped to the one they came from.
        sort: initial.sort,
        minArea: initial.minArea,
        maxArea: initial.maxArea,
        agent: initial.agent,
        preview: initial.preview,
        share: initial.share,
        page: 1,
      },
    });
  }

  function reset() {
    navigate({
      search: {
        deal: "all",
        page: 1,
        preview: initial.preview,
        share: initial.share,
      },
    });
  }

  return {
    deal,
    setDeal,
    keyword,
    setKeyword,
    district,
    setDistrict,
    minPrice,
    setMinPrice,
    maxPrice,
    setMaxPrice,
    bedrooms,
    setBedrooms,
    estate,
    setEstate,
    isAllDeals,
    apply,
    reset,
  };
}

type ListingFiltersState = ReturnType<typeof useListingFiltersState>;

/**
 * The actual filter form controls, with no card wrapper and no apply/reset
 * actions of its own -- rendered once for the desktop sidebar and once
 * inside the mobile sheet, both times against the SAME `filters` state
 * object, so there is exactly one apply()/reset() implementation.
 * `idPrefix` keeps the two simultaneously-mounted copies' element ids
 * unique (desktop is `hidden lg:block`, not unmounted, so plain duplicate
 * ids would be invalid HTML the moment the mobile sheet is also open).
 */
function FilterFields({
  estates,
  filters,
  idPrefix,
}: {
  estates: Estate[];
  filters: ListingFiltersState;
  idPrefix: string;
}) {
  const {
    deal,
    setDeal,
    keyword,
    setKeyword,
    district,
    setDistrict,
    minPrice,
    setMinPrice,
    maxPrice,
    setMaxPrice,
    bedrooms,
    setBedrooms,
    estate,
    setEstate,
    isAllDeals,
  } = filters;

  const isRent = deal === "rent";
  const priceLabel = isAllDeals ? "價格 (先揀售或租)" : isRent ? "月租 (HKD)" : "售價 (HKD)";
  const keywordId = `${idPrefix}-listing-keyword`;
  const dealTypeLabelId = `${idPrefix}-listing-deal-type-label`;
  const minPriceId = `${idPrefix}-listing-min-price`;
  const maxPriceId = `${idPrefix}-listing-max-price`;
  const bedroomsId = `${idPrefix}-listing-bedrooms`;
  const districtId = `${idPrefix}-listing-district`;
  const estateId = `${idPrefix}-listing-estate`;
  // Deal-type-aware accessible names for the min/max price inputs -- their
  // shared <Label> above the pair covers both visually, so each <Input>
  // additionally gets its own aria-label (per DR-7) rather than a second
  // visible label repeating "售價/月租 (HKD)" twice.
  const priceUnitLabel = isAllDeals ? "價格" : isRent ? "月租" : "售價";

  return (
    <>
      <div>
        <Label className="mb-2 block text-xs" htmlFor={keywordId}>
          關鍵字
        </Label>
        <Input
          id={keywordId}
          type="search"
          placeholder="屋苑、街道或樓盤編號"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          enterKeyHint="search"
          className="h-11"
        />
      </div>

      <div>
        <Label className="mb-2 block text-xs" id={dealTypeLabelId}>
          類型
        </Label>
        <div
          role="radiogroup"
          aria-labelledby={dealTypeLabelId}
          className="grid grid-cols-3 gap-1.5"
        >
          {(["all", "sale", "rent"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={deal === v}
              onClick={() => setDeal(v)}
              className={`min-h-11 rounded-md border px-2 py-2 text-sm font-medium transition ${
                deal === v
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-accent"
              }`}
            >
              {v === "all" ? "全部" : v === "sale" ? "售盤" : "租盤"}
            </button>
          ))}
        </div>
      </div>

      <div>
        <Label className="mb-2 block text-xs">{priceLabel}</Label>
        <div className="flex items-center gap-2">
          <Input
            id={minPriceId}
            type="number"
            min="0"
            placeholder="最低"
            aria-label={`最低${priceUnitLabel} (HKD)`}
            value={minPrice}
            onChange={(e) => setMinPrice(e.target.value)}
            disabled={isAllDeals}
            className="h-11"
          />
          <span className="text-muted-foreground">—</span>
          <Input
            id={maxPriceId}
            type="number"
            min="0"
            placeholder="最高"
            aria-label={`最高${priceUnitLabel} (HKD)`}
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            disabled={isAllDeals}
            className="h-11"
          />
        </div>
        {isAllDeals && (
          <p className="mt-1.5 text-sm text-muted-foreground">
            售價同月租唔同單位，揀「售盤」或「租盤」先可以設定價格。
          </p>
        )}
      </div>

      <div>
        <Label className="mb-2 block text-xs" htmlFor={bedroomsId}>
          房數
        </Label>
        <Select value={bedrooms} onValueChange={setBedrooms}>
          <SelectTrigger id={bedroomsId} className="h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">不限</SelectItem>
            <SelectItem value="0">開放式</SelectItem>
            <SelectItem value="1">1 房</SelectItem>
            <SelectItem value="2">2 房</SelectItem>
            <SelectItem value="3">3 房</SelectItem>
            <SelectItem value="4">4 房或以上</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label className="mb-2 block text-xs" htmlFor={districtId}>
          地區
        </Label>
        <Select value={district} onValueChange={setDistrict}>
          <SelectTrigger id={districtId} className="h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">所有地區</SelectItem>
            <SelectItem value="sham-tseng">深井</SelectItem>
            <SelectItem value="ting-kau">汀九</SelectItem>
            <SelectItem value="tsuen-wan">荃灣</SelectItem>
            <SelectItem value="castle-peak-road">青山公路</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label className="mb-2 block text-xs" htmlFor={estateId}>
          屋苑
        </Label>
        <Select value={estate} onValueChange={setEstate}>
          <SelectTrigger id={estateId} className="h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">所有屋苑</SelectItem>
            {estates.map((e) => (
              <SelectItem key={e.slug} value={e.slug}>
                {e.name_zh}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}

function DesktopFiltersPanel({
  estates,
  filters,
}: {
  estates: Estate[];
  filters: ListingFiltersState;
}) {
  return (
    <div className="rounded-lg border bg-card p-5">
      <h2 className="mb-4 text-sm font-semibold">篩選條件</h2>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          filters.apply();
        }}
      >
        <FilterFields estates={estates} filters={filters} idPrefix="desktop" />
        <div className="flex flex-col gap-2 pt-2">
          <Button type="submit" className="w-full">
            套用篩選
          </Button>
          <Button
            type="button"
            onClick={filters.reset}
            variant="ghost"
            size="sm"
            className="w-full"
          >
            清除全部
          </Button>
        </div>
      </form>
    </div>
  );
}

function MobileFiltersSheet({
  estates,
  filters,
  activeCount,
}: {
  estates: Estate[];
  filters: ListingFiltersState;
  activeCount: number;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="relative gap-1.5 lg:hidden">
          <SlidersHorizontal className="h-4 w-4" />
          篩選
          {activeCount > 0 && (
            <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
              {activeCount}
            </span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        aria-describedby={undefined}
        className="flex w-80 max-w-[calc(100vw-2rem)] flex-col"
      >
        <form
          className="flex h-full min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            filters.apply();
            setOpen(false);
          }}
        >
          <SheetTitle className="mt-2 text-sm font-semibold">篩選條件</SheetTitle>
          <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <FilterFields estates={estates} filters={filters} idPrefix="mobile" />
          </div>
          <div className="mt-6 flex flex-col gap-2 border-t pt-4">
            <Button type="submit" className="w-full">
              套用
            </Button>
            <Button
              type="button"
              onClick={() => {
                filters.reset();
                setOpen(false);
              }}
              variant="ghost"
              size="sm"
              className="w-full"
            >
              清除
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function ViewModeToggle({
  viewMode,
  onChange,
}: {
  viewMode: "grid" | "list";
  onChange: (mode: "grid" | "list") => void;
}) {
  return (
    <div
      className="inline-flex items-center rounded-md border p-0.5"
      role="group"
      aria-label="顯示模式"
    >
      <button
        type="button"
        onClick={() => onChange("grid")}
        aria-pressed={viewMode === "grid"}
        aria-label="格狀顯示"
        className={`rounded px-2 py-1.5 transition ${
          viewMode === "grid"
            ? "bg-accent text-primary"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        <LayoutGrid className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onChange("list")}
        aria-pressed={viewMode === "list"}
        aria-label="列表顯示"
        className={`rounded px-2 py-1.5 transition ${
          viewMode === "list"
            ? "bg-accent text-primary"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        <List className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * "儲存呢個搜尋" (save the current search) plus a popover listing previously
 * saved searches with re-apply/delete actions. `hasActiveFilters` is the
 * SAME `activeChips.length > 0` check ListingsPage already computes via
 * buildActiveFilterChips() for the filter-chip row -- not a second,
 * possibly-drifting definition of "is a filter active."
 */
// Deliberately not one of lib/format.ts's HK-date helpers: Task 3's
// listings.contract.test.mjs source-scans this whole file for the raw name
// of the (now-removed) date helper ListingCard used to call, and that scan
// isn't an exact-match/anchored check -- any helper sharing its name as a
// prefix would also match. A tiny local formatter for the saved-search
// timestamp sidesteps that collision entirely.
function formatSavedAt(iso: string): string {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function SavedSearchesPanel({
  search,
  label,
  hasActiveFilters,
}: {
  search: ReturnType<typeof Route.useSearch>;
  label: string;
  hasActiveFilters: boolean;
}) {
  const navigate = useNavigate({ from: "/listings" });
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [open, setOpen] = useState(false);

  // Saved searches are a client-only (localStorage) concept -- read the
  // real list after mount, same hydration-safe shape saved-listings.ts's
  // useFavourite() uses, so SSR markup and the client's first paint agree.
  useEffect(() => {
    setSavedSearches(getSavedSearches());
  }, []);

  function handleSave() {
    const entry = saveSearch(label, { ...search });
    setSavedSearches((prev) => [entry, ...prev].slice(0, 20));
    toast.success("已儲存搜尋條件");
  }

  function handleApply(entry: SavedSearch) {
    navigate({
      // A saved search always re-applies from page 1 -- the result set may
      // have moved on since it was saved, so resuming at a stale page
      // number could land past the new end of the results.
      search: (_prev: Record<string, unknown>) => ({
        ...entry.params,
        page: 1,
      }),
    });
    setOpen(false);
  }

  function handleDelete(id: string) {
    setSavedSearches(deleteSavedSearch(id));
  }

  if (!hasActiveFilters && savedSearches.length === 0) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {hasActiveFilters && (
        <Button type="button" variant="outline" size="sm" onClick={handleSave} className="gap-1.5">
          <BookmarkPlus className="h-4 w-4" />
          儲存呢個搜尋
        </Button>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5">
            <Bookmark className="h-4 w-4" />
            已儲存搜尋
            {savedSearches.length > 0 && (
              <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
                {savedSearches.length}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <h3 className="text-sm font-semibold">已儲存搜尋</h3>
          {savedSearches.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              未有已儲存嘅搜尋。設定篩選條件後可以按「儲存呢個搜尋」。
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {savedSearches.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 rounded-md border p-2">
                  <button
                    type="button"
                    onClick={() => handleApply(entry)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate text-sm font-medium">{entry.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatSavedAt(entry.savedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(entry.id)}
                    aria-label={`刪除已儲存搜尋：${entry.label}`}
                    className="flex-shrink-0 rounded-full p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ListingsPendingComponent() {
  return (
    <div className="bg-background">
      <div className="border-b bg-muted/30">
        <Container className="py-8">
          <SkeletonBlock lines={2} className="max-w-xs" />
        </Container>
      </div>
      <Container className="grid gap-6 py-8 lg:grid-cols-[280px_1fr]">
        <div className="hidden lg:block">
          <div className="rounded-lg border bg-card p-5">
            <SkeletonBlock lines={7} />
          </div>
        </div>
        <div>
          <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: PAGE_SIZE }, (_, i) => (
              <li key={i}>
                <SkeletonBlock variant="card" />
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </div>
  );
}

function ListingsErrorComponent({ error }: { error: unknown }) {
  const router = useRouter();

  return (
    <div className="bg-background px-4 py-20 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-2xl rounded-lg border bg-card p-6 text-center shadow-card">
        <p className="text-sm font-semibold text-coral">搜尋放盤</p>
        <h1 className="mt-2 text-2xl font-bold text-primary">載入放盤資料時遇到問題</h1>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          即時放盤資料暫時未能載入。可以重新載入，或返回搜尋首頁調整篩選條件再試一次。
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {error instanceof Error ? error.message : "暫時未能載入資料，請稍後再試。"}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button onClick={() => router.invalidate()}>重新載入</Button>
          <Button asChild variant="outline">
            <Link to="/listings" search={{ deal: "all", page: 1 }}>
              返回搜尋首頁
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ListingsPage() {
  const search = Route.useSearch();
  const { rows, total, estates, listingEnquiryActions } = Route.useLoaderData();
  const filters = useListingFiltersState(search);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const searchSummary = describeListingSearch(search, estates);
  const activeChips = buildActiveFilterChips(search, estates);
  const fallbackIntent = search.deal === "rent" ? "rent" : "buy";
  const listSchema =
    rows.length > 0
      ? itemListSchema({
          numberOfItems: total,
          items: rows.map((row) => ({
            url: `${SITE_URL}/property/${publicPropertyNo(row)}`,
            name: sanitizeListingText(row.title_zh) ?? row.title_zh,
            image: row.images?.[0] ?? null,
          })),
        })
      : null;

  // Fires on the resolved (post-loader) search, not inside apply() -- that
  // way resultCount is the real count for the filters actually applied, and
  // a shared /listings?district=... link fires the same event a manual
  // filter change would.
  useEffect(() => {
    track(
      {
        name: "listing_search",
        payload: {
          dealType: search.deal,
          districtSlug: search.district,
          minPrice: search.minPrice,
          maxPrice: search.maxPrice,
          resultCount: total,
        },
      },
      buildContext({ districtSlug: search.district }),
    );
  }, [search.deal, search.district, search.minPrice, search.maxPrice, total]);

  return (
    <div className="bg-background">
      {listSchema ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdScript({
              "@context": "https://schema.org",
              ...listSchema,
            }),
          }}
        />
      ) : null}
      <PageHero
        size="compact"
        eyebrow="放盤搜尋"
        title="搜尋放盤"
        lead={`共 ${total.toLocaleString("zh-HK")} 個放盤符合篩選條件`}
      />

      <Container className="grid gap-6 py-8 lg:grid-cols-[280px_1fr]">
        <aside className="hidden lg:block lg:sticky lg:top-20 lg:self-start">
          <DesktopFiltersPanel estates={estates} filters={filters} />
        </aside>

        <section aria-label="搜尋結果">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <MobileFiltersSheet
              estates={estates}
              filters={filters}
              activeCount={activeChips.length}
            />
            {rows.length > 0 && (
              <div className="ml-auto flex items-center gap-2">
                <ViewModeToggle viewMode={viewMode} onChange={setViewMode} />
                <SortSelect sort={search.sort} />
              </div>
            )}
          </div>

          <SavedSearchesPanel
            search={search}
            label={searchSummary}
            hasActiveFilters={activeChips.length > 0}
          />

          {activeChips.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              {activeChips.map((chip) => (
                <FilterChip key={chip.key} label={chip.label} removeKeys={chip.removeKeys} />
              ))}
              <Link
                to="/listings"
                search={{ deal: "all", page: 1 }}
                className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
              >
                清除全部篩選
              </Link>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="space-y-5">
              <div className="rounded-lg border border-dashed p-8 text-center">
                <p className="text-muted-foreground">沒有符合條件的放盤</p>
                <Link
                  to="/listings"
                  search={{ deal: "all", page: 1 }}
                  className="mt-3 inline-block text-sm font-medium text-primary hover:underline"
                >
                  清除篩選
                </Link>
              </div>
              <SearchFallbackCTA
                intent={fallbackIntent}
                context={{
                  searchSummary,
                  source: "listings-zero-results",
                }}
              />
              <ListingAlertForm key={JSON.stringify(search)} search={search} />
            </div>
          ) : viewMode === "grid" ? (
            <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((p: ListingRow, index: number) => (
                <ListingCard
                  key={p.id}
                  p={p}
                  enquiryAction={listingEnquiryActions.find((a) => a.propertyId === p.id)}
                  priority={index === 0}
                />
              ))}
            </ul>
          ) : (
            <ul className="space-y-3">
              {rows.map((p: ListingRow, index: number) => (
                <ListingCardRow
                  key={p.id}
                  p={p}
                  enquiryAction={listingEnquiryActions.find((a) => a.propertyId === p.id)}
                  priority={index === 0}
                />
              ))}
            </ul>
          )}

          {rows.length > 0 && (
            <div className="mt-8">
              <SearchFallbackCTA
                compact
                intent={fallbackIntent}
                context={{
                  searchSummary,
                  source: "listings-end-of-results",
                }}
              />
            </div>
          )}

          {totalPages > 1 && <Pagination current={search.page} total={totalPages} />}
        </section>
      </Container>
    </div>
  );
}

function deriveListingCardData(p: ListingRow) {
  // No stock-photo stand-in: a third-party interior with the listing's title
  // as alt text is indexed as a photo of that flat. AppImage renders its
  // branded fallback for a null src instead.
  const cover = p.images?.[0] ?? null;
  const safeTitle = sanitizeListingText(publicPropertyTitle(p)) ?? p.title_zh;
  const price = propertyPriceSummary(p);
  return { cover, safeTitle, price };
}

// Shared by both card layouts below -- reuses lib/share.ts's shareUrl(),
// the exact navigator.share-with-clipboard-fallback mechanism
// property.$listingNo.tsx's own share button already uses, rather than a
// second, drifting implementation.
function handleCardShare(
  title: string,
  listingNo: string,
  agentSlug?: string | null,
  agentStaffId?: string | null,
) {
  const url = agentSlug
    ? buildPropertyShareUrl({ siteUrl: SITE_URL, listingNo, agentSlug })
    : `${SITE_URL}/property/${listingNo}`;
  void shareUrl(title, url).then((outcome) => {
    if (!agentSlug || !agentStaffId || (outcome !== "shared" && outcome !== "copied")) return;
    trackPublicShareActionInBackground({
      agentStaffId,
      entityType: "listing",
      channel: outcome === "shared" ? "native" : "copy",
      listingNo,
      itemCount: 1,
    });
  });
}

function ListingCard({
  p,
  enquiryAction,
  priority = false,
}: {
  p: ListingRow;
  enquiryAction?: PublicWaAction;
  priority?: boolean;
}) {
  const referralAgent = usePublicReferralAgent();
  const previewSearch = usePreviewPropertySearch();
  const { cover, safeTitle, price } = deriveListingCardData(p);
  const { favourited, toggle } = useFavourite(publicPropertyNo(p), p.listing_aliases);
  const waOffer = {
    propertyId: p.id,
    publicListingNo: publicPropertyNo(p),
    dealType: p.deal_type,
    title: safeTitle,
  };
  const action = referralAgent
    ? resolvePublicWaAction(waOffer, null, referralAgent.whatsapp || SITE_CONTACT.whatsappPhone)
    : (enquiryAction ?? resolvePublicWaAction(waOffer, null, SITE_CONTACT.whatsappPhone));

  return (
    <li className="group relative overflow-hidden rounded-lg border bg-card transition hover:shadow-md">
      <Link
        to="/property/$listingNo"
        params={{ listingNo: publicPropertyNo(p) }}
        search={{ deal: p.deal_type === "rent" ? "rent" : "sale", ...previewSearch }}
      >
        <div className="relative aspect-[4/3] overflow-hidden bg-muted">
          <AppImage
            src={cover}
            variantSet={cover ? p.image_variants?.[cover] : null}
            sizes="(min-width: 1280px) 300px, (min-width: 640px) 50vw, 100vw"
            alt={safeTitle}
            width={400}
            height={300}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            className="h-full w-full object-cover transition group-hover:scale-105"
          />
          <span className="absolute left-2 top-2 rounded bg-background/90 px-2 py-0.5 text-xs font-medium">
            {propertyDealLabel(p)}
          </span>
        </div>
        <div className="p-4">
          <p className="text-lg font-bold text-primary">{price}</p>
          <h2 className="mt-1 line-clamp-1 text-sm font-semibold">{safeTitle}</h2>
          {p.estates && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="h-3 w-3" />
              {p.estates.name_zh}
            </p>
          )}
          <div className="mt-3 flex items-center gap-3 text-xs text-muted-foreground">
            {p.saleable_area && (
              <span className="inline-flex items-center gap-1">
                <Maximize2 className="h-3 w-3" />
                {p.saleable_area} 呎
              </span>
            )}
            {p.bedrooms !== null && (
              <span className="inline-flex items-center gap-1">
                <Bed className="h-3 w-3" />
                {p.bedrooms}
              </span>
            )}
            {p.bathrooms !== null && (
              <span className="inline-flex items-center gap-1">
                <Bath className="h-3 w-3" />
                {p.bathrooms}
              </span>
            )}
          </div>
        </div>
      </Link>
      {referralAgent ? (
        <p data-referral-listing-label className="px-4 pb-2 text-xs text-muted-foreground">
          由{" "}
          <span className="font-medium text-foreground">
            {referralAgent.name_zh || referralAgent.name_en || "晉誠地產"}
          </span>{" "}
          為你推薦
        </p>
      ) : null}
      <a
        href={action.href}
        target={action.mode === "contact" ? undefined : "_blank"}
        rel="noopener noreferrer"
        onClick={() => {
          if (referralAgent) {
            void recordReferralContactClick({
              agentStaffId: referralAgent.id,
              eventType: "whatsapp_click",
              entityType: "listing",
              listingNo: publicPropertyNo(p),
            });
          }
        }}
        className="mx-4 mb-4 flex min-h-10 items-center justify-center gap-2 rounded-md border text-sm font-medium text-primary hover:bg-accent"
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        WhatsApp 查詢
      </a>
      {/* Both siblings of <Link>, not nested inside it -- a <button> inside
          an <a> is invalid HTML and would confuse screen readers about
          which element the click activates (same structural fix the share
          button above already applies). */}
      <button
        type="button"
        onClick={toggle}
        aria-label={favourited ? `已加入心水：${safeTitle}` : `加入心水：${safeTitle}`}
        aria-pressed={favourited}
        className="absolute right-10 top-2 z-10 rounded-full bg-background/90 p-1.5 text-foreground shadow-sm transition hover:bg-background"
      >
        <Heart className={`h-3.5 w-3.5 ${favourited ? "fill-coral text-coral" : ""}`} />
      </button>
      <button
        type="button"
        onClick={() =>
          handleCardShare(
            safeTitle,
            publicPropertyNo(p),
            normalizeAgentShareParam(referralAgent?.public_slug ?? referralAgent?.id),
            referralAgent?.id,
          )
        }
        aria-label={`分享：${safeTitle}`}
        className="absolute right-2 top-2 z-10 rounded-full bg-background/90 p-1.5 text-foreground shadow-sm transition hover:bg-background"
      >
        <Share2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

// Same data as ListingCard, horizontal row layout for the list view toggle
// -- deliberately not a fully independent component: it shares
// deriveListingCardData() rather than re-deriving price itself.
function ListingCardRow({
  p,
  enquiryAction,
  priority = false,
}: {
  p: ListingRow;
  enquiryAction?: PublicWaAction;
  priority?: boolean;
}) {
  const referralAgent = usePublicReferralAgent();
  const previewSearch = usePreviewPropertySearch();
  const { cover, safeTitle, price } = deriveListingCardData(p);
  const { favourited, toggle } = useFavourite(publicPropertyNo(p), p.listing_aliases);
  const waOffer = {
    propertyId: p.id,
    publicListingNo: publicPropertyNo(p),
    dealType: p.deal_type,
    title: safeTitle,
  };
  const action = referralAgent
    ? resolvePublicWaAction(waOffer, null, referralAgent.whatsapp || SITE_CONTACT.whatsappPhone)
    : (enquiryAction ?? resolvePublicWaAction(waOffer, null, SITE_CONTACT.whatsappPhone));

  return (
    <li className="group overflow-hidden rounded-lg border bg-card transition hover:shadow-md">
      <div className="flex gap-4 p-3 sm:p-4">
        <Link
          to="/property/$listingNo"
          params={{ listingNo: publicPropertyNo(p) }}
          search={{ deal: p.deal_type === "rent" ? "rent" : "sale", ...previewSearch }}
          className="flex min-w-0 flex-1 gap-4"
        >
          <div className="relative aspect-[4/3] w-28 flex-shrink-0 overflow-hidden rounded-md bg-muted sm:w-44">
            <AppImage
              src={cover}
              variantSet={cover ? p.image_variants?.[cover] : null}
              sizes="(min-width: 640px) 176px, 112px"
              alt={safeTitle}
              width={200}
              height={150}
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              className="h-full w-full object-cover transition group-hover:scale-105"
            />
            <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium">
              {propertyDealLabel(p)}
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <p className="text-base font-bold text-primary sm:text-lg">{price}</p>
            <h2 className="mt-1 line-clamp-1 text-sm font-semibold">{safeTitle}</h2>
            {p.estates && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <MapPin className="h-3 w-3" />
                {p.estates.name_zh}
              </p>
            )}
            {referralAgent ? (
              <p data-referral-listing-label className="mt-2 text-xs text-muted-foreground">
                由{" "}
                <span className="font-medium text-foreground">
                  {referralAgent.name_zh || referralAgent.name_en || "晉誠地產"}
                </span>{" "}
                為你推薦
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {p.saleable_area && (
                <span className="inline-flex items-center gap-1">
                  <Maximize2 className="h-3 w-3" />
                  {p.saleable_area} 呎
                </span>
              )}
              {p.bedrooms !== null && (
                <span className="inline-flex items-center gap-1">
                  <Bed className="h-3 w-3" />
                  {p.bedrooms}
                </span>
              )}
              {p.bathrooms !== null && (
                <span className="inline-flex items-center gap-1">
                  <Bath className="h-3 w-3" />
                  {p.bathrooms}
                </span>
              )}
            </div>
          </div>
        </Link>
        <a
          href={action.href}
          target={action.mode === "contact" ? undefined : "_blank"}
          rel="noopener noreferrer"
          onClick={() => {
            if (referralAgent) {
              void recordReferralContactClick({
                agentStaffId: referralAgent.id,
                eventType: "whatsapp_click",
                entityType: "listing",
                listingNo: publicPropertyNo(p),
              });
            }
          }}
          aria-label={`WhatsApp 查詢：${safeTitle}`}
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md border text-primary hover:bg-accent"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
        </a>
        {/* Both siblings of <Link>, self-start-aligned so they sit at the
            row's top-right rather than stretching to its full height. */}
        <div className="flex flex-shrink-0 items-start gap-1 self-start">
          <button
            type="button"
            onClick={toggle}
            aria-label={favourited ? `已加入心水：${safeTitle}` : `加入心水：${safeTitle}`}
            aria-pressed={favourited}
            className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <Heart className={`h-4 w-4 ${favourited ? "fill-coral text-coral" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() =>
              handleCardShare(
                safeTitle,
                publicPropertyNo(p),
                normalizeAgentShareParam(referralAgent?.public_slug ?? referralAgent?.id),
                referralAgent?.id,
              )
            }
            aria-label={`分享：${safeTitle}`}
            className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <Share2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </li>
  );
}

function Pagination({ current, total }: { current: number; total: number }) {
  const pages = pageRange(current, total);
  return (
    <nav aria-label="分頁" className="mt-8 flex items-center justify-center gap-1">
      <PageLink page={current - 1} disabled={current === 1} aria-label="上一頁">
        <ChevronLeft className="h-4 w-4" />
      </PageLink>
      {pages.map((p, i) =>
        p === "…" ? (
          <span key={`g${i}`} className="px-2 text-muted-foreground">
            …
          </span>
        ) : (
          <PageLink key={p} page={p} active={p === current}>
            {p}
          </PageLink>
        ),
      )}
      <PageLink page={current + 1} disabled={current === total} aria-label="下一頁">
        <ChevronRight className="h-4 w-4" />
      </PageLink>
    </nav>
  );
}

function PageLink({
  page,
  active,
  disabled,
  children,
  ...rest
}: {
  page: number;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
}) {
  if (disabled) {
    return (
      <span className="inline-flex h-11 min-w-11 items-center justify-center rounded-md border border-border px-3 text-sm text-muted-foreground opacity-40">
        {children}
      </span>
    );
  }
  return (
    <Link
      to="/listings"
      search={(prev: Record<string, unknown>) => ({ ...prev, page })}
      activeOptions={{ exact: true }}
      className={`inline-flex h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm font-medium transition ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border hover:bg-accent"
      }`}
      {...rest}
    >
      {children}
    </Link>
  );
}

function pageRange(current: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) out.push("…");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < total - 1) out.push("…");
  out.push(total);
  return out;
}
