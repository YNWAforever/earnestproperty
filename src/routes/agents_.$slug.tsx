import { AgentContactMedia } from "@/components/site/AgentContactMedia";
import { AgentHubShareActions } from "@/components/site/AgentHubShareActions";
import { publicPropertyNo, propertyPriceSummary, publicPropertyTitle } from "@/lib/property-public";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Bed, Building2, MessageCircle, Phone, UserRound } from "lucide-react";

import { Container } from "@/components/layout/Container";
import { AppImage } from "@/components/media/AppImage";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { estateRegistry } from "@/content/estate-registry";
import { SITE_URL, canonicalLink } from "@/content/seo";
import { agentSeo } from "@/lib/agent-seo";
import { fetchNeonBranches, fetchNeonPublicAgentProfileBySlug } from "@/lib/neon/public-data";
import type { NeonBranchRecord, NeonPublicAgentProfile } from "@/lib/neon/public-data.types";
import { agentBranchName, agentContactNote, resolveAgentContact } from "@/lib/agent-directory";
import { toTelHref, toWhatsAppHref } from "@/lib/contact-links";
import { buildAgentHubShareMessage, buildAgentHubUrl } from "@/lib/property-share.js";
import { fetchListingsForAgent, searchListings, type ListingRow } from "@/lib/queries";
import { agentPersonSchema, jsonLdScript } from "@/lib/schema";
import { buildContext, track, useTrackPageView } from "@/lib/analytics/events";
import { recordReferralContactClick } from "@/lib/analytics/referral-events-client";
import { usePublicReferralPreview } from "@/hooks/use-public-referral";

export const Route = createFileRoute("/agents_/$slug")({
  loader: async ({ params }) => {
    const profile = await fetchNeonPublicAgentProfileBySlug({ data: { slug: params.slug } });
    if (!profile) throw notFound();
    const [listings, branches, companyListings] = await Promise.all([
      fetchListingsForAgent(profile.id, 24).catch(() => []),
      // Non-essential: a Neon blip here shouldn't 404/error the whole
      // profile -- it degrades to the free-text `branch` fallback, exactly
      // like today, rather than failing the page.
      fetchNeonBranches().catch(() => [] as NeonBranchRecord[]),
      searchListings({ deal: "all", sort: "newest", page: 1, pageSize: 3 }).catch(() => ({
        rows: [] as ListingRow[],
        total: 0,
      })),
    ]);
    return {
      profile: profile as NeonPublicAgentProfile,
      listings,
      companyListings,
      branches,
    };
  },
  head: ({ loaderData }) => {
    const profile = loaderData?.profile;
    // Was the agent name plus the full site name, then a name + job-title
    // stencil with an identical tail on every profile; `job_title ?? "…"` let a blank
    // column win and leave a stray space. The branch, licence, specialties and
    // served estates the loader already holds now reach the head too --
    // see src/lib/agent-seo.ts.
    const { title, description } = agentSeo({
      name_zh: profile?.name_zh,
      name_en: profile?.name_en,
      job_title: profile?.job_title,
      licence_no: profile?.licence_no,
      branch_name: profile ? agentBranchName(profile, loaderData?.branches ?? []) : null,
      specialties: profile?.specialties,
      served_estate_slugs: profile?.served_estate_slugs,
    });
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        ...(profile?.avatar_url
          ? [
              { property: "og:image", content: profile.avatar_url },
              { name: "twitter:image", content: profile.avatar_url },
            ]
          : []),
      ],
      // Never omit the canonical: a profile without a public_slug still
      // resolves at the URL it was requested on.
      links: [
        profile?.public_slug
          ? canonicalLink(`/agents/${profile.public_slug}`)
          : canonicalLink("/agents"),
      ],
    };
  },
  errorComponent: AgentProfileError,
  notFoundComponent: AgentNotFound,
  component: AgentProfilePage,
});

function AgentProfilePage() {
  const { profile, listings, companyListings, branches } = Route.useLoaderData();
  const name = profile.name_zh || profile.name_en || "晉誠地產代理";
  // See agents.tsx: defaulting to the first configured branch printed 麗都分行 on
  // agents based elsewhere. A missing branch renders nothing rather than a wrong one.
  // agentBranchName prefers a branch_id match against `branches` over the
  // free-text `branch` string, and null if neither resolves.
  const branch = agentBranchName(profile, branches);
  const contact = resolveAgentContact(profile, branches);
  const note = agentContactNote(contact);
  const phoneHref = toTelHref(contact.phone);
  const whatsappHref = toWhatsAppHref(contact.whatsapp);
  const personSchema = agentPersonSchema({
    name,
    jobTitle: profile.job_title,
    telephone: contact.phone,
    image: profile.avatar_url,
    url: profile.public_slug ? `${SITE_URL}/agents/${profile.public_slug}` : SITE_URL,
    licenceNo: profile.licence_no,
  });
  const agentSlug = profile.public_slug ?? profile.id;
  const hubUrl = buildAgentHubUrl({ siteUrl: SITE_URL, agentSlug: profile.public_slug });
  const preview = usePublicReferralPreview();
  const previewSearch =
    preview && profile.public_slug ? { preview: "1" as const, share: profile.public_slug } : {};
  const hubMessage = buildAgentHubShareMessage({
    agentName: name,
    saleCount: listings.filter((listing) => listing.deal_type === "sale").length,
    rentCount: listings.filter((listing) => listing.deal_type === "rent").length,
    hasDirectWhatsapp: Boolean(contact.whatsapp),
    url: hubUrl,
  });
  useTrackPageView(
    () => ({
      event: { name: "agent_view", payload: { agentSlug } },
      context: buildContext({ agentSlug }),
    }),
    [agentSlug],
  );
  function handleWhatsAppClick() {
    track({ name: "agent_whatsapp_click", payload: { agentSlug } }, buildContext({ agentSlug }));
    void recordReferralContactClick({
      agentStaffId: profile.id,
      eventType: "whatsapp_click",
      entityType: "agent_hub",
    });
  }
  function handlePhoneClick() {
    void recordReferralContactClick({
      agentStaffId: profile.id,
      eventType: "phone_click",
      entityType: "agent_hub",
    });
  }

  return (
    <div className="bg-background">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript({ "@context": "https://schema.org", ...personSchema }),
        }}
      />
      <Container className="py-8">
        <Breadcrumbs
          items={[
            { label: "首頁", href: "/" },
            { label: "代理團隊", href: "/agents" },
            { label: name },
          ]}
          className="mb-6"
        />

        <section className="grid gap-8 border-y py-8 md:grid-cols-[minmax(0,1fr)_240px]">
          <div className="flex min-w-0 flex-col gap-6 sm:flex-row">
            <div className="h-32 w-32 shrink-0 overflow-hidden rounded-lg bg-muted">
              <AppImage
                src={profile.avatar_url}
                alt={`${name} 個人相片`}
                width={128}
                height={128}
                className="h-full w-full object-cover"
                fallback={
                  <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                    <UserRound className="h-10 w-10" aria-hidden="true" />
                  </div>
                }
              />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-primary">晉誠專業代理</p>
              <h1 className="mt-2 text-3xl font-bold">{name}</h1>
              {profile.name_zh && profile.name_en ? (
                <p className="mt-1 text-base text-muted-foreground">{profile.name_en}</p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
                {profile.job_title ? <span>{profile.job_title}</span> : null}
                {branch ? <span>{branch}</span> : null}
                {profile.licence_no ? <span>牌照：{profile.licence_no}</span> : null}
                {profile.languages.length > 0 ? (
                  <span>語言：{profile.languages.join("、")}</span>
                ) : null}
              </div>
              {profile.bio ? (
                <p className="mt-5 max-w-2xl leading-7 text-muted-foreground">{profile.bio}</p>
              ) : null}
              {profile.specialties.length > 0 ? (
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {profile.specialties.map((specialty) => (
                    <Badge key={specialty} variant="secondary">
                      {specialty}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {profile.served_estate_slugs.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2 text-sm">
                  <span className="text-muted-foreground">熟悉屋苑：</span>
                  {profile.served_estate_slugs.map((slug) => {
                    const entry = estateRegistry.find((e) => e.slug === slug);
                    const label = entry?.nameZh ?? slug;
                    return (
                      <Link
                        key={slug}
                        to="/estate/$slug"
                        params={{ slug }}
                        className="text-primary underline underline-offset-2"
                      >
                        {label}
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>

          <aside className="border-t pt-6 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <h2 className="text-base font-semibold">直接聯絡</h2>
            {note ? <p className="mt-2 text-sm leading-5 text-muted-foreground">{note}</p> : null}
            <div className="mt-4 grid gap-2">
              {phoneHref ? (
                <Button asChild variant="outline" className="w-full justify-start">
                  <a href={phoneHref} onClick={handlePhoneClick}>
                    <Phone className="mr-2 h-4 w-4" />
                    電話聯絡
                  </a>
                </Button>
              ) : null}
              {whatsappHref ? (
                <Button asChild variant="brand" className="w-full justify-start">
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={handleWhatsAppClick}
                  >
                    <MessageCircle className="mr-2 h-4 w-4" />
                    WhatsApp 聯絡
                  </a>
                </Button>
              ) : null}
              {contact.whatsappIsFallback ? (
                <Button asChild className="w-full justify-start">
                  <Link to="/contact">一般查詢</Link>
                </Button>
              ) : null}
            </div>
          </aside>
        </section>

        <AgentContactMedia slug={profile.public_slug} onWhatsAppClick={handleWhatsAppClick} />

        {listings.length > 0 ? (
          <section id="listings" className="scroll-mt-24 py-8">
            <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-primary">代理樓盤主頁</p>
                <h2 className="mt-1 text-2xl font-semibold">
                  {name} 的精選放盤（{listings.length}）
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  點入任何樓盤都會保留由 {name} 分享嘅聯絡歸屬。
                </p>
              </div>
              <AgentHubShareActions
                shareUrl={hubUrl}
                shareMessage={hubMessage}
                agentStaffId={profile.id}
              />
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {listings.map((listing) => (
                <AgentListingCard
                  key={listing.id}
                  listing={listing}
                  agentSlug={profile.public_slug}
                  preview={preview}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section
          data-personal-company-listings
          aria-labelledby="personal-company-listings-heading"
          className="border-t py-8"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-primary">全公司最新樓盤</p>
              <h2 id="personal-company-listings-heading" className="mt-1 text-2xl font-semibold">
                {name} 為你推薦的最新放盤
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                全公司出售及出租放盤，全程由 {name} 為你推薦。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to="/listings" search={{ deal: "all", page: 1, ...previewSearch }}>
                  最新放盤
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/" hash="homepage-promo-listings" search={previewSearch}>
                  筍盤推介
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/listings" search={{ deal: "rent", page: 1, ...previewSearch }}>
                  全部租盤
                </Link>
              </Button>
            </div>
          </div>
          {companyListings.rows.length > 0 ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {companyListings.rows.map((listing) => (
                <AgentListingCard
                  key={listing.id}
                  listing={listing}
                  agentSlug={profile.public_slug}
                  preview={preview}
                />
              ))}
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              暫時未能載入最新樓盤，可按上方「最新放盤」瀏覽全公司樓盤。
            </p>
          )}
        </section>

        <section className="py-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
            <div>
              <h2 className="text-2xl font-semibold">需要搵樓或放盤？</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                由熟悉本區市場的代理協助你比較合適選擇。
              </p>
            </div>
            <Button asChild>
              <Link to="/listings" search={{ deal: "all", page: 1 }}>
                <Building2 className="mr-2 h-4 w-4" />
                瀏覽全部樓盤
              </Link>
            </Button>
          </div>
        </section>
      </Container>
    </div>
  );
}

function AgentListingCard({
  listing,
  agentSlug,
  preview,
}: {
  listing: ListingRow;
  agentSlug: string | null;
  preview: boolean;
}) {
  const img = listing.images?.[0] ?? "https://placehold.co/600x400/e5e7eb/64748b?text=No+Image";
  const price = propertyPriceSummary(listing);
  return (
    <Link
      to="/property/$listingNo"
      params={{ listingNo: publicPropertyNo(listing) }}
      search={{
        deal: listing.deal_type === "rent" ? "rent" : "sale",
        via: "hub",
        ...(agentSlug ? { agent: agentSlug } : {}),
        ...(preview ? { preview: "1" as const } : {}),
      }}
      className="group block overflow-hidden rounded-lg border transition-shadow hover:shadow-md"
    >
      <div className="aspect-[4/3] overflow-hidden bg-muted">
        <AppImage
          src={img}
          alt={publicPropertyTitle(listing)}
          width={400}
          height={300}
          className="h-full w-full object-cover transition-transform group-hover:scale-105"
        />
      </div>
      <div className="p-3">
        <p className="line-clamp-1 text-sm font-medium">{publicPropertyTitle(listing)}</p>
        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          {listing.bedrooms !== null ? (
            <>
              <Bed className="h-3 w-3" />
              {listing.bedrooms}
            </>
          ) : null}
          {listing.saleable_area ? ` · ${listing.saleable_area} 呎` : ""}
        </p>
        <p className="mt-1 font-semibold text-primary">{price}</p>
      </div>
    </Link>
  );
}

function AgentProfileError() {
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <div role="alert" aria-live="polite">
        <h1 className="text-2xl font-semibold">暫時未能載入代理資料</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          請稍後再試，或直接聯絡晉誠地產安排同事跟進。
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link to="/contact">聯絡晉誠地產</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/agents" activeOptions={{ exact: true }}>
              返回代理團隊
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function AgentNotFound() {
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">找不到代理資料</h1>
      <p className="mt-3 text-sm text-muted-foreground">此代理資料可能尚未公開，或連結已更新。</p>
      <Button asChild className="mt-6">
        <Link to="/agents" activeOptions={{ exact: true }}>
          返回代理團隊
        </Link>
      </Button>
    </div>
  );
}
