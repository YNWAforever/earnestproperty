import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, MessageCircle, QrCode, Share2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AgentWebsitePosterDialog } from "./AgentWebsitePosterDialog";
import { SITE_URL } from "@/content/seo";
import { resolveShareAgent } from "@/lib/admin/agent-share-profile";
import { writeToClipboard } from "@/lib/clipboard";
import { normalizePhoneDigits } from "@/lib/contact-links";
import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import {
  agentShareUnavailableReason,
  buildAgentHubShareMessage,
  buildAgentHubUrl,
  normalizeAgentShareParam,
} from "@/lib/property-share.js";
import { withStaffPreviewUrl } from "@/lib/public-referral-cookie.js";

function displayName(agent: { name_zh: string | null; name_en: string | null }) {
  return agent.name_zh || agent.name_en || "晉誠地產代理";
}

/** One-click hub link: the visitor's personal entry to every public listing. */
export function AgentWebsiteShareButton({
  context,
  loading,
  error,
}: {
  context: AgentShareLinkContext | null;
  loading: boolean;
  error: boolean;
}) {
  const { effectiveAgent } = resolveShareAgent(context, null);
  const [copied, setCopied] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setNativeAvailable(typeof navigator !== "undefined" && typeof navigator.share === "function");
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const reason = loading
    ? "正在載入分享設定…"
    : error && !context
      ? "未能載入分享設定，請重新整理。"
      : agentShareUnavailableReason({ status: "active", profile: effectiveAgent });
  const slug = effectiveAgent ? normalizeAgentShareParam(effectiveAgent.public_slug) : null;
  const url = slug ? buildAgentHubUrl({ siteUrl: SITE_URL, agentSlug: slug }) : null;
  const previewUrl = url ? withStaffPreviewUrl(url) : null;
  const name = effectiveAgent ? displayName(effectiveAgent) : "晉誠地產代理";
  const message =
    url && effectiveAgent
      ? buildAgentHubShareMessage({
          agentName: name,
          hasDirectWhatsapp: Boolean(normalizePhoneDigits(effectiveAgent.whatsapp)),
          shareAs: "self",
          url,
        })
      : "";
  const whatsappHref = url ? `https://wa.me/?text=${encodeURIComponent(message)}` : null;

  function record(channel: "copy" | "whatsapp" | "native" | "poster" | "print" | "qr") {
    if (!effectiveAgent) return;
    void import("@/lib/analytics/share-events-client")
      .then(({ recordShareEvent }) =>
        recordShareEvent({
          agentStaffId: effectiveAgent.id,
          entityType: "agent_hub",
          channel,
          listingNo: null,
          itemCount: 0,
        }),
      )
      .then((result) => {
        if (!result.recorded) toast.warning("分享已成功，但分享統計暫時未能記錄。");
      })
      .catch(() => toast.warning("分享已成功，但分享統計暫時未能記錄。"));
  }

  async function copy() {
    if (!url || reason) return;
    if (!(await writeToClipboard(url))) {
      toast.error("複製失敗，請手動選取連結。");
      return;
    }
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 2_000);
    record("copy");
    toast.success("已複製個人網站連結");
  }

  async function nativeShare() {
    if (!url || typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    try {
      await navigator.share({ title: `${name} 的晉誠地產樓盤`, text: message });
      record("native");
    } catch {
      // Dismissed share sheet.
    }
  }

  return (
    <section
      data-agent-website-share
      aria-label="分享我的個人網站"
      className="mb-5 rounded-xl border bg-card p-4"
    >
      <p className="font-semibold">我的個人網站</p>
      {reason ? (
        <p role="status" className="mt-1 text-sm text-muted-foreground">
          {reason}
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            客人開啟後，瀏覽全站樓盤都會見到由 {name} 推薦。
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {whatsappHref ? (
              <Button asChild variant="brand" size="sm">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => record("whatsapp")}
                >
                  <MessageCircle className="size-4" aria-hidden="true" />
                  WhatsApp 分享
                </a>
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
              {copied ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              {copied ? "已複製" : "複製個人網站連結"}
            </Button>
            {url ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-agent-website-poster
                onClick={() => setPosterOpen(true)}
              >
                <QrCode className="size-4" aria-hidden="true" />
                海報 / QR
              </Button>
            ) : null}
            {nativeAvailable ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void nativeShare()}>
                <Share2 className="size-4" aria-hidden="true" />
                分享
              </Button>
            ) : null}
            {url ? (
              <Button asChild variant="ghost" size="sm">
                <a href={previewUrl ?? url} target="_blank" rel="noopener noreferrer">
                  預覽
                  <ExternalLink className="ml-1 size-3.5" aria-hidden="true" />
                </a>
              </Button>
            ) : null}
          </div>
          {url ? (
            <Input
              readOnly
              value={url}
              aria-label="個人網站連結"
              className="mt-3 font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : null}
        </>
      )}
      {url && effectiveAgent ? (
        <AgentWebsitePosterDialog
          open={posterOpen}
          onOpenChange={setPosterOpen}
          shareUrl={url}
          agentName={name}
          agentSlug={slug}
          agentBranch={effectiveAgent.branch}
          agentLicence={effectiveAgent.licence_no}
          agentPhone={effectiveAgent.phone}
          agentWhatsapp={effectiveAgent.whatsapp}
          agentAvatarUrl={effectiveAgent.avatar_url}
          onAction={record}
        />
      ) : null}
    </section>
  );
}
