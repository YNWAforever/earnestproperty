import { MessageCircle, UserRound } from "lucide-react";

import { AppImage } from "@/components/media/AppImage";
import { Button } from "@/components/ui/button";
import type { NeonPublicAgentProfile } from "@/lib/neon/public-data.types";

type PropertyShareIntroProps = {
  agent?: Pick<
    NeonPublicAgentProfile,
    "id" | "public_slug" | "name_zh" | "name_en" | "avatar_url" | "licence_no" | "branch"
  > | null;
  whatsappHref: string | null;
  onInquiry: () => void;
  onWhatsAppClick?: () => void;
};

export function PropertyShareIntro({
  agent,
  whatsappHref,
  onInquiry,
  onWhatsAppClick,
}: PropertyShareIntroProps) {
  if (!agent) return null;

  const name = agent.name_zh ?? agent.name_en ?? "晉誠地產";
  const licence = agent.licence_no ? `牌照 ${agent.licence_no}` : null;
  const details = [agent.branch, licence].filter(Boolean).join(" · ");

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <div className="flex min-w-0 items-center gap-3">
        <div className="size-12 shrink-0 overflow-hidden rounded-full bg-muted">
          <AppImage
            src={agent.avatar_url}
            alt=""
            width={48}
            height={48}
            className="size-full"
            fallback={
              <div className="flex size-full items-center justify-center text-muted-foreground">
                <UserRound className="size-6" aria-hidden="true" />
              </div>
            }
          />
        </div>
        <div className="min-w-0">
          <h2 className="font-semibold">由 {name} 為你推薦</h2>
          {details ? <p className="text-sm text-muted-foreground">{details}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {whatsappHref ? (
          <Button asChild variant="outline" size="sm">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onWhatsAppClick}
            >
              <MessageCircle aria-hidden="true" />
              WhatsApp
            </a>
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onInquiry}>
          查詢此樓盤
        </Button>
      </div>
    </div>
  );
}
