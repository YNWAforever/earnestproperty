import { createFileRoute, Link } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { Bed, Building2, Maximize, MessageCircle, Phone, UserRound } from "lucide-react";

import { Container } from "@/components/layout/Container";
import { AppImage } from "@/components/media/AppImage";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { ShortlistShareActions } from "@/components/site/ShortlistShareActions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SITE_CONTACT } from "@/config/site";
import { SITE_URL, canonicalLink } from "@/content/seo";
import { agentBranchName } from "@/lib/agent-directory";
import { toTelHref, toWhatsAppHref } from "@/lib/contact-links";
import { formatArea } from "@/lib/format";
import { fetchNeonBranches } from "@/lib/neon/public-data";
import type { NeonBranchRecord, NeonPublicAgentProfile } from "@/lib/neon/public-data.types";
import {
  activePropertyOfferings,
  propertyPriceSummary,
  publicPropertyNo,
  publicPropertyTitle,
} from "@/lib/property-public";
import { normalizeAgentShareParam } from "@/lib/property-share.js";
import {
  buildShortlistEnquiryMessage,
  buildShortlistShareMessage,
  buildShortlistUrl,
  parseShortlistListingNos,
} from "@/lib/property-shortlist.js";
import { fetchPropertyByListingNo } from "@/lib/queries";
import { recordReferralContactClick } from "@/lib/analytics/referral-events-client";
import { normalizePublicReferralPreview } from "@/lib/public-referral-cookie.js";

const shortlistSearchSchema = z.object({
  listings: fallback(z.string().optional(), undefined),
  agent: fallback(z.string().optional(), undefined),
  preview: fallback(z.union([z.string(), z.number()]).optional(), undefined),
});

export const Route = createFileRoute("/shortlist")({
  validateSearch: zodValidator(shortlistSearchSchema),
  loaderDeps: ({ search }) => ({
    listingNos: parseShortlistListingNos(search.listings).join(","),
    agent: normalizeAgentShareParam(search.agent) ?? "",
  }),
  loader: async ({ deps, context }) => {
    const listingNos = parseShortlistListingNos(deps.listingNos);
    const [properties, branches] = await Promise.all([
      Promise.all(
        listingNos.map((listingNo) => fetchPropertyByListingNo(listingNo).catch(() => null)),
      ),
      fetchNeonBranches().catch(() => [] as NeonBranchRecord[]),
    ]);
    const sharedAgent = context.referralAgent ?? null;
    const live = properties.filter((property): property is NonNullable<typeof property> =>
      Boolean(property && property.status === "active" && publicPropertyNo(property)),
    );
    return {
      requestedCount: listingNos.length,
      listingNos,
      properties: live,
      sharedAgent,
      branches,
    };
  },
  head: ({ loaderData }) => {
    const agent = loaderData?.sharedAgent;
    const agentName = agent?.name_zh || agent?.name_en || "晉誠地產";
    const count = loaderData?.properties.length ?? 0;
    const title = `${agentName} 精選樓盤清單｜晉誠地產`;
    const description = agent
      ? `由晉誠地產 ${agentName} 精選 ${count} 個樓盤，一次過比較售價、租金及單位資料。`
      : `晉誠地產精選 ${count} 個樓盤，一次過比較售價、租金及單位資料。`;
    const canonicalPath = agent?.public_slug ? `/agents/${agent.public_slug}` : "/shortlist";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { name: "robots", content: "noindex,follow" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
      ],
      links: [canonicalLink(canonicalPath)],
    };
  },
  errorComponent: () => (
    <Container className="py-20 text-center">
      <h1 className="text-2xl font-semibold">暫時未能載入樓盤清單</h1>
      <p className="mt-3 text-sm text-muted-foreground">請稍後再試，或直接聯絡晉誠地產。</p>
      <Button asChild className="mt-6">
        <Link to="/listings" search={{ deal: "all", page: 1 }}>
          瀏覽所有放盤
        </Link>
      </Button>
    </Container>
  ),
  component: ShortlistPage,
});

function ShortlistPage() {
  const { properties, sharedAgent, branches, listingNos, requestedCount } = Route.useLoaderData();
  const agent = sharedAgent as NeonPublicAgentProfile | null;
  const agentName = agent?.name_zh || agent?.name_en || "晉誠地產";
  const agentSlug = agent?.public_slug || agent?.id || null;
  const preview = normalizePublicReferralPreview(Route.useSearch().preview);
  const branch = agent ? agentBranchName(agent, branches) : null;
  const phoneHref = toTelHref(agent?.phone);
  const whatsappHref = toWhatsAppHref(agent?.whatsapp || SITE_CONTACT.whatsappPhone);
  const liveListingNos = properties.map(publicPropertyNo).filter(Boolean);
  const enquiryMessage = buildShortlistEnquiryMessage({ listingNos: liveListingNos });
  const enquiryHref =
    toWhatsAppHref(agent?.whatsapp, enquiryMessage) ??
    toWhatsAppHref(SITE_CONTACT.whatsappPhone, enquiryMessage);
  const shareUrl = buildShortlistUrl({
    siteUrl: SITE_URL,
    listingNos: liveListingNos.length ? liveListingNos : listingNos,
    agentSlug,
  });
  const shareMessage = buildShortlistShareMessage({
    agentName,
    listingCount: properties.length || listingNos.length,
    hasDirectWhatsapp: Boolean(agent?.whatsapp),
    url: shareUrl,
  });
  const droppedCount = Math.max(0, requestedCount - properties.length);
  const trackContactClick = (eventType: "whatsapp_click" | "phone_click") => {
    if (!agent) return;
    void recordReferralContactClick({
      agentStaffId: agent.id,
      eventType,
      entityType: "shortlist",
    });
  };

  return (
    <div className="bg-background" data-property-shortlist>
      <Container className="py-8">
        <Breadcrumbs
          items={[
            { label: "首頁", href: "/" },
            ...(agent?.public_slug
              ? [{ label: agentName, href: `/agents/${agent.public_slug}` }]
              : []),
            { label: "精選樓盤" },
          ]}
          className="mb-6"
        />

        <section className="rounded-2xl border bg-card p-5 sm:p-7">
          <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-primary">晉誠地產精選樓盤</p>
              <h1 className="mt-2 text-3xl font-bold">
                {agent ? `${agentName} 為你精選嘅樓盤` : "精選樓盤清單"}
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
                {properties.length > 0
                  ? `共 ${properties.length} 個現正公開嘅樓盤，可以一次過比較價錢、房數及面積。`
                  : "清單內暫時未有現正公開嘅樓盤，請瀏覽代理其他放盤。"}
                {droppedCount > 0 ? ` 另有 ${droppedCount} 個樓盤已下架或售出，沒有顯示。` : ""}
              </p>
              {properties.length > 0 ? (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {enquiryHref ? (
                    <Button asChild variant="brand" size="sm">
                      <a
                        href={enquiryHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackContactClick("whatsapp_click")}
                      >
                        <MessageCircle className="mr-2 h-4 w-4" />問 {agentName} 關於呢批樓盤
                      </a>
                    </Button>
                  ) : null}
                  <ShortlistShareActions
                    shareUrl={shareUrl}
                    shareMessage={shareMessage}
                    agentStaffId={agent?.id ?? null}
                    listingCount={properties.length}
                  />
                </div>
              ) : null}
            </div>
            {agent ? (
              <aside
                data-shortlist-agent-card
                className="w-full shrink-0 rounded-xl border bg-muted/20 p-4 md:w-72"
              >
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 overflow-hidden rounded-full bg-muted">
                    <AppImage
                      src={agent.avatar_url}
                      alt={`${agentName} 個人相片`}
                      width={48}
                      height={48}
                      className="h-full w-full object-cover"
                      fallback={
                        <div className="flex h-full w-full items-center justify-center">
                          <UserRound className="h-5 w-5 text-muted-foreground" />
                        </div>
                      }
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold">{agentName}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[branch, agent.licence_no ? `牌照 ${agent.licence_no}` : null]
                        .filter(Boolean)
                        .join(" · ") || "晉誠地產"}
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid gap-2">
                  {whatsappHref ? (
                    <Button asChild variant="brand" size="sm">
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackContactClick("whatsapp_click")}
                      >
                        <MessageCircle className="mr-2 h-4 w-4" />
                        WhatsApp 查詢
                      </a>
                    </Button>
                  ) : null}
                  {phoneHref ? (
                    <Button asChild variant="outline" size="sm">
                      <a href={phoneHref} onClick={() => trackContactClick("phone_click")}>
                        <Phone className="mr-2 h-4 w-4" />
                        致電查詢
                      </a>
                    </Button>
                  ) : null}
                  {agent.public_slug ? (
                    <Button asChild variant="ghost" size="sm">
                      <Link to="/agents/$slug" params={{ slug: agent.public_slug }}>
                        查看代理所有放盤
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </aside>
            ) : null}
          </div>
        </section>

        {properties.length > 0 ? (
          <section aria-labelledby="shortlist-listings-title" className="mt-8">
            <h2 id="shortlist-listings-title" className="text-xl font-semibold">
              精選樓盤
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {properties.map((property) => {
                const publicNo = publicPropertyNo(property);
                const offerings = activePropertyOfferings(property);
                const deal =
                  property.deal_type === "rent" ||
                  (offerings.length === 1 && offerings[0]?.deal_type === "rent")
                    ? "rent"
                    : "sale";
                const image = property.images?.[0] ?? null;
                const estateName = property.estates?.name_zh ?? null;
                return (
                  <article key={publicNo} className="overflow-hidden rounded-xl border bg-card">
                    <Link
                      to="/property/$listingNo"
                      params={{ listingNo: publicNo }}
                      search={{
                        via: "shortlist",
                        ...(agentSlug ? { agent: agentSlug } : {}),
                        ...(preview ? { preview: "1" as const } : {}),
                        deal,
                      }}
                      className="block"
                    >
                      <div className="aspect-[4/3] overflow-hidden bg-muted">
                        <AppImage
                          src={image}
                          variantSet={image ? property.image_variants?.[image] : null}
                          alt={publicPropertyTitle(property)}
                          width={480}
                          height={360}
                          className="h-full w-full object-cover transition-transform hover:scale-[1.02]"
                        />
                      </div>
                    </Link>
                    <div className="p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">
                          {offerings.length > 1 ? "可買可租" : deal === "rent" ? "租盤" : "售盤"}
                        </Badge>
                        <span className="text-xs text-muted-foreground">#{publicNo}</span>
                      </div>
                      <h3 className="mt-2 line-clamp-2 text-base font-semibold">
                        <Link
                          to="/property/$listingNo"
                          params={{ listingNo: publicNo }}
                          search={{
                            via: "shortlist",
                            ...(agentSlug ? { agent: agentSlug } : {}),
                            ...(preview ? { preview: "1" as const } : {}),
                            deal,
                          }}
                          className="hover:underline"
                        >
                          {publicPropertyTitle(property)}
                        </Link>
                      </h3>
                      {estateName ? (
                        <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                          <Building2 className="h-3.5 w-3.5" />
                          {estateName}
                        </p>
                      ) : null}
                      <p className="mt-2 font-semibold text-primary">
                        {propertyPriceSummary(property)}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        {property.bedrooms !== null ? (
                          <span className="flex items-center gap-1">
                            <Bed className="h-3.5 w-3.5" />
                            {property.bedrooms === 0 ? "開放式" : `${property.bedrooms} 房`}
                          </span>
                        ) : null}
                        {formatArea(property.saleable_area) ? (
                          <span className="flex items-center gap-1">
                            <Maximize className="h-3.5 w-3.5" />
                            實用 {formatArea(property.saleable_area)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ) : (
          <section className="mt-8 rounded-xl border border-dashed p-8 text-center">
            <h2 className="text-xl font-semibold">暫時未有可顯示嘅樓盤</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
              部分樓盤可能已經售出或下架。你可以查看代理主頁的最新放盤，或直接聯絡我們。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {agent?.public_slug ? (
                <Button asChild>
                  <Link to="/agents/$slug" params={{ slug: agent.public_slug }}>
                    查看代理所有放盤
                  </Link>
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <Link to="/listings" search={{ deal: "all", page: 1 }}>
                  瀏覽所有放盤
                </Link>
              </Button>
            </div>
          </section>
        )}
      </Container>
    </div>
  );
}
