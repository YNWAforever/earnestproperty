import { Calculator, MapPin, MessageCircle, Phone } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { propertyEnquiryMessage, type PropertyBranchContact } from "@/config/site";
import { trackListingEvent } from "@/lib/analytics/events";
import { toTelHref, toWhatsAppHref } from "@/lib/contact-links";
import { calculateMortgage } from "@/lib/mortgage";

import { getPropertyDecision } from "./property-decision.js";

/**
 * The public agent card's shape. `id` and `public_slug` are optional because the
 * listing's own agent (`property.profiles`) and a share-link agent are both
 * `NeonPublicAgentProfile`s structurally; only the branded case is guaranteed to
 * carry a slug, and analytics simply omits the attribution when it is absent.
 */
export type PublicAgent = {
  id?: string | null;
  public_slug?: string | null;
  name_zh: string | null;
  name_en: string | null;
  phone: string | null;
  whatsapp: string | null;
  licence_no: string | null;
  avatar_url: string | null;
  branch: string | null;
};

type PropertyDecisionActionsProps = {
  /** The agent the page resolved for this visitor (a share-link agent wins). */
  agent: PublicAgent | null;
  /**
   * Set only when the visitor arrived through a salesman-branded link
   * (`?agent=`). Drives the analytics attribution and the contact precedence
   * below -- a branded link must never quietly dial the branch landline while
   * the salesman has their own mobile on file.
   */
  sharedAgent?: PublicAgent | null;
  branchContact: PropertyBranchContact;
  fallbackWhatsapp: string;
  listingNo: string;
  title: string;
  dealType: "sale" | "rent";
  price: number | null;
  onInquiry: () => void;
};

type PropertyMobileContactSummaryProps = PropertyDecisionActionsProps;

function formatMoney(value: number) {
  return `$${Math.round(value).toLocaleString("zh-HK")}`;
}

/**
 * Phone/WhatsApp hrefs for one contact card.
 *
 * `agent` is whatever the page resolved, so an assigned agent (and a share-link
 * agent) already wins over the branch. The `sharedAgent` branch makes the
 * remaining precedence explicit for branded links: the salesman's WhatsApp, then
 * the company WhatsApp -- never the branch WhatsApp. Branch numbers are landlines
 * that cannot receive WhatsApp (all three are `whatsapp: null` until the client
 * confirms mobile numbers), so routing a personal link's WhatsApp to a branch
 * would present a number that answers "not on WhatsApp".
 */
function resolveContactLinks(input: {
  agent: PublicAgent | null;
  sharedAgent: PublicAgent | null;
  branchContact: PropertyBranchContact;
  fallbackWhatsapp: string;
  enquiryMessage: string;
}) {
  const branchPhone =
    "phone" in input.branchContact ? input.branchContact.phone : input.branchContact.phoneTel;
  const branchWhatsapp = "phone" in input.branchContact ? input.branchContact.whatsapp : null;
  const phone = input.agent?.phone || branchPhone;
  const whatsappNumber = input.sharedAgent
    ? input.sharedAgent.whatsapp || input.fallbackWhatsapp
    : input.agent?.whatsapp || branchWhatsapp || input.fallbackWhatsapp;
  const whatsappHref = toWhatsAppHref(whatsappNumber, input.enquiryMessage);
  return {
    phone,
    phoneHref: toTelHref(phone) ?? "/contact",
    whatsappHref,
    hasWhatsapp: whatsappHref !== null,
  };
}

export function PropertyMobileContactSummary({
  agent,
  sharedAgent,
  branchContact,
  fallbackWhatsapp,
  listingNo,
  title,
  dealType,
  price,
  onInquiry,
}: PropertyMobileContactSummaryProps) {
  const decision = getPropertyDecision({ dealType, price });
  const enquiryMessage = propertyEnquiryMessage({ title, dealType, price });
  const { phone, phoneHref, whatsappHref, hasWhatsapp } = resolveContactLinks({
    agent,
    sharedAgent: sharedAgent ?? null,
    branchContact,
    fallbackWhatsapp,
    enquiryMessage,
  });
  const sharedAgentSlug = sharedAgent?.public_slug ?? null;

  function trackWhatsappClick() {
    trackListingEvent("listing_whatsapp_click", {
      listing_no: listingNo,
      deal_type: dealType,
      sharedAgentSlug,
      sharedAgentId: sharedAgent?.id ?? null,
      surface: "mobile",
    });
  }

  return (
    <Card data-listing-no={listingNo} data-shared-agent-slug={sharedAgentSlug ?? undefined}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{agent ? "負責經紀" : "負責分行"}</CardTitle>
      </CardHeader>
      <CardContent>
        {agent ? (
          <div className="flex items-center gap-3">
            <Avatar className="h-12 w-12">
              <AvatarImage src={agent.avatar_url ?? undefined} alt={agent.name_zh ?? ""} />
              <AvatarFallback>
                {(agent.name_zh ?? agent.name_en ?? "經").slice(0, 1)}
              </AvatarFallback>
            </Avatar>
            <div>
              <p className="font-semibold">{agent.name_zh ?? agent.name_en}</p>
              {agent.licence_no ? (
                <p className="text-xs text-muted-foreground">牌照 {agent.licence_no}</p>
              ) : null}
              {agent.branch ? (
                <p className="text-xs text-muted-foreground">{agent.branch}</p>
              ) : null}
            </div>
          </div>
        ) : (
          <div>
            <p className="font-semibold">{branchContact.name}</p>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
              {branchContact.address}
            </p>
            {phone ? <p className="mt-2 text-sm font-medium">{phone}</p> : null}
          </div>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button asChild variant="outline">
            <a href={phoneHref}>
              <Phone className="mr-2 h-4 w-4" />
              致電
            </a>
          </Button>
          <Button asChild>
            <a
              href={whatsappHref ?? "/contact"}
              target={hasWhatsapp ? "_blank" : undefined}
              rel="noopener noreferrer"
              onClick={trackWhatsappClick}
            >
              <MessageCircle className="mr-2 h-4 w-4" />
              WhatsApp
            </a>
          </Button>
        </div>
        <Button
          className="mt-2 w-full"
          variant={dealType === "rent" ? "default" : "secondary"}
          onClick={onInquiry}
        >
          {decision.inquiryLabel}
        </Button>
      </CardContent>
    </Card>
  );
}

export function PropertyDecisionActions({
  agent,
  sharedAgent,
  branchContact,
  fallbackWhatsapp,
  listingNo,
  title,
  dealType,
  price,
  onInquiry,
}: PropertyDecisionActionsProps) {
  const decision = getPropertyDecision({ dealType, price });
  const enquiryMessage = propertyEnquiryMessage({ title, dealType, price });
  const { phone, phoneHref, whatsappHref, hasWhatsapp } = resolveContactLinks({
    agent,
    sharedAgent: sharedAgent ?? null,
    branchContact,
    fallbackWhatsapp,
    enquiryMessage,
  });
  const mortgage =
    decision.hasMortgagePrice && price !== null ? calculateMortgage({ price }) : null;
  const callLabel = decision.mobileCommands[0];
  const whatsappLabel = decision.mobileCommands[1];
  const mortgageLabel = decision.mobileCommands[2];
  const sharedAgentSlug = sharedAgent?.public_slug ?? null;

  function trackWhatsappClick(surface: "desktop" | "mobile") {
    trackListingEvent("listing_whatsapp_click", {
      listing_no: listingNo,
      deal_type: dealType,
      sharedAgentSlug,
      sharedAgentId: sharedAgent?.id ?? null,
      surface,
    });
  }

  return (
    <>
      <div
        className="hidden lg:block"
        data-listing-no={listingNo}
        data-shared-agent-slug={sharedAgentSlug ?? undefined}
      >
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{agent ? "負責經紀" : "負責分行"}</CardTitle>
          </CardHeader>
          <CardContent>
            {agent ? (
              <div className="flex items-center gap-3">
                <Avatar className="h-14 w-14">
                  <AvatarImage src={agent.avatar_url ?? undefined} alt={agent.name_zh ?? ""} />
                  <AvatarFallback>
                    {(agent.name_zh ?? agent.name_en ?? "經").slice(0, 1)}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <p className="font-semibold">{agent.name_zh ?? agent.name_en}</p>
                  {agent.licence_no ? (
                    <p className="text-xs text-muted-foreground">牌照 {agent.licence_no}</p>
                  ) : null}
                  {agent.branch ? (
                    <p className="text-xs text-muted-foreground">{agent.branch}</p>
                  ) : null}
                </div>
              </div>
            ) : (
              <div>
                <p className="font-semibold">{branchContact.name}</p>
                <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                  {branchContact.address}
                </p>
                {phone ? <p className="mt-2 text-sm font-medium">{phone}</p> : null}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button asChild variant="outline">
                <a href={phoneHref}>
                  <Phone className="mr-2 h-4 w-4" />
                  致電
                </a>
              </Button>
              <Button asChild>
                <a
                  href={whatsappHref ?? "/contact"}
                  target={hasWhatsapp ? "_blank" : undefined}
                  rel="noopener noreferrer"
                  onClick={() => trackWhatsappClick("desktop")}
                >
                  <MessageCircle className="mr-2 h-4 w-4" />
                  WhatsApp
                </a>
              </Button>
            </div>
            <Button
              className="mt-2 w-full"
              variant={dealType === "rent" ? "default" : "secondary"}
              onClick={onInquiry}
            >
              {decision.inquiryLabel}
            </Button>
          </CardContent>
        </Card>

        {decision.showMortgage && decision.mortgageHref ? (
          <Card className="mt-4" data-property-mortgage-card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Calculator className="h-4 w-4" />
                按揭預算
              </CardTitle>
            </CardHeader>
            <CardContent>
              {mortgage ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    以七成按揭、30 年期及現行預設利率估算
                  </p>
                  <div className="mt-3 flex items-end justify-between gap-3">
                    <div>
                      <p className="text-xs text-muted-foreground">每月供款</p>
                      <p className="text-xl font-semibold">
                        {formatMoney(mortgage.monthlyPayment)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">首期</p>
                      <p className="font-medium">{formatMoney(mortgage.deposit)}</p>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  輸入樓價、按揭成數及年期，快速估算置業預算。
                </p>
              )}
              <Button asChild className="mt-4 w-full" variant="outline">
                <a href={decision.mortgageHref}>{mortgage ? "詳細計算" : "開啟按揭計算機"}</a>
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <div
        className="fixed inset-x-0 bottom-16 z-40 border-t bg-background/95 px-3 py-2 shadow-lg backdrop-blur lg:hidden"
        data-property-mobile-actions
        data-shared-agent-slug={sharedAgentSlug ?? undefined}
      >
        <div
          className={`mx-auto grid max-w-6xl gap-2 ${decision.showMortgage ? "grid-cols-3" : "grid-cols-2"}`}
        >
          <Button asChild variant="outline" size="sm">
            <a href={phoneHref}>
              <Phone className="mr-1 h-4 w-4" />
              {callLabel}
            </a>
          </Button>
          <Button asChild size="sm" className="bg-[#25D366] text-white hover:bg-[#1ebe57]">
            <a
              href={whatsappHref ?? "/contact"}
              target={hasWhatsapp ? "_blank" : undefined}
              rel="noopener noreferrer"
              onClick={() => trackWhatsappClick("mobile")}
            >
              <MessageCircle className="mr-1 h-4 w-4" />
              {whatsappLabel}
            </a>
          </Button>
          {decision.showMortgage && decision.mortgageHref ? (
            <Button asChild size="sm" variant="secondary">
              <a href={decision.mortgageHref}>
                <Calculator className="mr-1 h-4 w-4" />
                {mortgageLabel}
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </>
  );
}
