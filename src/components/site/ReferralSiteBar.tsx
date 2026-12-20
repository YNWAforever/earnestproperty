import { MessageCircle, Phone, UserRound } from "lucide-react";
import { Link } from "@tanstack/react-router";

import { AppImage } from "@/components/media/AppImage";
import { Button } from "@/components/ui/button";
import { SITE_CONTACT } from "@/config/site";
import { recordReferralContactClick } from "@/lib/analytics/referral-events-client";
import { toTelHref, toWhatsAppHref } from "@/lib/contact-links";
import type { NeonPublicAgentProfile } from "@/lib/neon/public-data.types";

export function ReferralSiteBar({ agent }: { agent: NeonPublicAgentProfile }) {
  const name = agent.name_zh || agent.name_en || "晉誠地產";
  const message = `你好，我想查詢晉誠地產樓盤，想搵 ${name} 幫手。`;
  const phoneHref = toTelHref(agent.phone);
  const whatsappHref = toWhatsAppHref(agent.whatsapp || SITE_CONTACT.whatsappPhone, message);
  const details = [agent.branch, agent.licence_no ? `牌照 ${agent.licence_no}` : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <aside
      data-referral-site-bar
      aria-label={`${name} 個人推薦`}
      className="border-b border-primary/15 bg-primary/5"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="size-9 shrink-0 overflow-hidden rounded-full bg-muted">
            <AppImage
              src={agent.avatar_url}
              alt=""
              width={36}
              height={36}
              className="size-full object-cover"
              fallback={
                <div className="flex size-full items-center justify-center text-muted-foreground">
                  <UserRound className="size-4" aria-hidden="true" />
                </div>
              }
            />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">
              由 {name} 為你推薦
              {agent.public_slug ? (
                <Link
                  to="/agents/$slug"
                  params={{ slug: agent.public_slug }}
                  className="ml-2 text-xs font-medium text-primary underline underline-offset-2"
                >
                  個人主頁
                </Link>
              ) : null}
            </p>
            {details ? <p className="truncate text-xs text-muted-foreground">{details}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {phoneHref ? (
            <Button asChild size="sm" variant="outline">
              <a
                href={phoneHref}
                onClick={() =>
                  void recordReferralContactClick({
                    agentStaffId: agent.id,
                    eventType: "phone_click",
                    entityType: "agent_hub",
                  })
                }
              >
                <Phone className="size-3.5" aria-hidden="true" />
                致電
              </a>
            </Button>
          ) : null}
          {whatsappHref ? (
            <Button asChild size="sm" variant="brand">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  void recordReferralContactClick({
                    agentStaffId: agent.id,
                    eventType: "whatsapp_click",
                    entityType: "agent_hub",
                  })
                }
              >
                <MessageCircle className="size-3.5" aria-hidden="true" />
                WhatsApp
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
