import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";

import { useAgentShareContext } from "@/components/admin/use-agent-share-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SITE_URL } from "@/content/seo";
import { writeToClipboard } from "@/lib/clipboard";
import type { ManagedPropertySummary } from "@/lib/neon/admin-properties.types";
import {
  AGENT_SHARE_MESSAGES,
  buildAgentHubUrl,
  normalizeAgentShareParam,
} from "@/lib/property-share.js";
import { withStaffPreviewUrl } from "@/lib/public-referral-cookie.js";
import {
  buildShortlistPath,
  buildShortlistShareMessage,
  buildShortlistUrl,
  MAX_SHORTLIST_LISTINGS,
} from "@/lib/property-shortlist.js";
import { normalizePhoneDigits } from "@/lib/contact-links";
import { cn } from "@/lib/utils";

const COPIED_LABEL_MS = 2_000;

function agentDisplayName(agent: {
  id: string;
  public_slug: string | null;
  name_zh: string | null;
  name_en: string | null;
}) {
  const candidates = [agent.name_zh, agent.name_en, agent.public_slug, agent.id];
  return (
    candidates.find((value) => typeof value === "string" && value.trim())?.trim() ?? "晉誠地產代理"
  );
}

function canPickAnyAgent(roles: Array<"admin" | "manager" | "agent">) {
  return roles.includes("admin") || roles.includes("manager");
}

export function AdminShortlistShareButton({ rows }: { rows: ManagedPropertySummary[] }) {
  const { context, loading, error } = useAgentShareContext();
  const [open, setOpen] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [nativeShareAvailable, setNativeShareAvailable] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setNativeShareAvailable(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const activeRows = rows
    .filter(
      (row) => row.offerings.sale?.status === "active" || row.offerings.rent?.status === "active",
    )
    .slice(0, MAX_SHORTLIST_LISTINGS);
  const excludedCount = rows.length - activeRows.length;
  const managerMode = canPickAnyAgent(context?.roles ?? []);
  const selectableAgents = managerMode
    ? [...(context?.selectableAgents ?? [])].sort((left, right) =>
        agentDisplayName(left).localeCompare(agentDisplayName(right), "zh-HK"),
      )
    : [];
  const pickedAgent = selectedAgentId
    ? (selectableAgents.find((agent) => agent.id === selectedAgentId) ?? null)
    : null;
  const effectiveAgent = managerMode
    ? (pickedAgent ?? context?.me ?? selectableAgents[0] ?? null)
    : (context?.me ?? null);
  const agentSlug = effectiveAgent ? normalizeAgentShareParam(effectiveAgent.public_slug) : null;
  const isSelfShare = managerMode
    ? Boolean(context?.me && effectiveAgent?.id === context.me.id)
    : true;
  const hasDirectWhatsapp = Boolean(normalizePhoneDigits(effectiveAgent?.whatsapp));
  const agentName = effectiveAgent ? agentDisplayName(effectiveAgent) : "晉誠地產代理";
  const sharePath = buildShortlistPath({
    listingNos: activeRows.map((row) => row.propertyNo),
    agentSlug,
  });
  const shareUrl =
    activeRows.length && agentSlug
      ? buildShortlistUrl({
          siteUrl: SITE_URL,
          listingNos: activeRows.map((row) => row.propertyNo),
          agentSlug,
        })
      : null;
  const shareMessage =
    shareUrl && effectiveAgent
      ? buildShortlistShareMessage({
          agentName,
          listingCount: activeRows.length,
          shareAs: isSelfShare ? "self" : "referral",
          hasDirectWhatsapp,
          url: shareUrl,
        })
      : "";
  const waHref = shareUrl ? `https://wa.me/?text=${encodeURIComponent(shareMessage)}` : null;
  const agentHubUrl =
    agentSlug && activeRows.length ? buildAgentHubUrl({ siteUrl: SITE_URL, agentSlug }) : null;

  const unavailableReason = loading
    ? "正在載入分享設定…"
    : error && !context
      ? "未能載入分享設定，請重新整理。"
      : !activeRows.length
        ? "所選物業暫時未有公開放盤，未能建立分享清單。"
        : !effectiveAgent
          ? AGENT_SHARE_MESSAGES.missingProfile
          : !agentSlug
            ? AGENT_SHARE_MESSAGES.missingSlug
            : null;
  const canShare = !unavailableReason && Boolean(shareUrl);
  const needsSetup =
    !loading &&
    context !== null &&
    (unavailableReason === AGENT_SHARE_MESSAGES.missingProfile ||
      unavailableReason === AGENT_SHARE_MESSAGES.missingSlug);

  function recordShortlistShare(channel: "copy" | "whatsapp" | "native") {
    if (!effectiveAgent || !activeRows.length) return;
    void import("@/lib/analytics/share-events-client")
      .then(({ recordShareEvent }) =>
        recordShareEvent({
          agentStaffId: effectiveAgent.id,
          entityType: "shortlist",
          channel,
          listingNo: null,
          itemCount: activeRows.length,
        }),
      )
      .then((result) => {
        if (!result.recorded) toast.warning("分享已成功，但分享統計暫時未能記錄。");
      })
      .catch(() => toast.warning("分享已成功，但分享統計暫時未能記錄。"));
  }

  async function handleCopy() {
    if (!shareUrl || !canShare) return;
    const didCopy = await writeToClipboard(shareUrl);
    if (!didCopy) {
      toast.error("複製失敗，請手動選取連結。");
      return;
    }
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, COPIED_LABEL_MS);
    recordShortlistShare("copy");
    toast.success("已複製精選樓盤清單連結");
  }

  async function handleNativeShare() {
    if (!shareUrl || typeof navigator === "undefined" || typeof navigator.share !== "function") {
      return;
    }
    try {
      await navigator.share({ title: `${agentName} 精選樓盤`, text: shareMessage });
      recordShortlistShare("native");
    } catch {
      // Dismissed share sheet.
    }
  }

  return (
    <section
      data-admin-shortlist
      aria-label="分享樓盤清單"
      className="mb-4 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">分享樓盤清單</p>
          <p className="mt-1 text-sm text-muted-foreground">
            將已選嘅 {activeRows.length} 個公開樓盤整理成一個個人分享連結，客人可以一次過比較。
            {excludedCount > 0
              ? ` 另有 ${excludedCount} 個未公開或超出上限 ${MAX_SHORTLIST_LISTINGS} 個，不會加入。`
              : ""}
          </p>
        </div>
        <Button
          type="button"
          variant={open ? "secondary" : "outline"}
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          {open ? "收起分享清單" : `分享已選清單（${activeRows.length}）`}
        </Button>
      </div>

      {open ? (
        <div className="mt-4 space-y-3 border-t pt-4">
          {managerMode && selectableAgents.length > 1 ? (
            <Select
              value={effectiveAgent?.id ?? ""}
              onValueChange={(value) => setSelectedAgentId(value)}
            >
              <SelectTrigger aria-label="選擇清單代理" className="h-11 w-full sm:w-64">
                <SelectValue>
                  {effectiveAgent ? agentDisplayName(effectiveAgent) : undefined}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {selectableAgents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agentDisplayName(agent)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          {unavailableReason ? (
            <div
              role="status"
              className="rounded-md border border-warning-accent/30 bg-warning/10 p-3 text-sm"
            >
              <p className="text-muted-foreground">{unavailableReason}</p>
              {needsSetup && managerMode ? (
                <>
                  <p className="mt-1 text-xs text-muted-foreground">
                    請確認經紀檔案已連結帳戶、填妥公開網址，並開啟「顯示於網站」。
                  </p>
                  <a
                    href={
                      effectiveAgent
                        ? `/admin/agents/${encodeURIComponent(effectiveAgent.id)}`
                        : "/admin/agents"
                    }
                    className="mt-1 inline-block font-medium text-primary underline underline-offset-2"
                  >
                    前往經紀檔案設定
                  </a>
                </>
              ) : null}
              {needsSetup && !managerMode ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  請聯絡經理或管理員，確認經紀檔案已連結帳戶、填妥公開網址，並開啟「顯示於網站」。
                </p>
              ) : null}
            </div>
          ) : null}

          {shareUrl && effectiveAgent ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {waHref ? (
                  <Button asChild variant="brand">
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => recordShortlistShare("whatsapp")}
                    >
                      <MessageCircle className="mr-1 h-4 w-4" />
                      WhatsApp 分享清單
                    </a>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canShare}
                  onClick={() => void handleCopy()}
                >
                  {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
                  {copied ? "已複製" : "複製清單連結"}
                </Button>
                {nativeShareAvailable ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canShare}
                    onClick={() => void handleNativeShare()}
                  >
                    <Share2 className="mr-1 h-4 w-4" />
                    分享
                  </Button>
                ) : null}
                <Button asChild variant="ghost">
                  <a
                    href={withStaffPreviewUrl(sharePath)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    預覽清單
                    <ExternalLink className="ml-1 h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
              <Input
                readOnly
                value={shareUrl}
                aria-label="樓盤清單連結"
                className="font-mono text-xs"
                onFocus={(event) => event.currentTarget.select()}
              />
              <p
                data-shortlist-message
                className="whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-xs leading-5"
              >
                {shareMessage}
              </p>
              {agentHubUrl ? (
                <p className="text-xs text-muted-foreground">
                  代理主頁：
                  <a
                    href={agentHubUrl ? withStaffPreviewUrl(agentHubUrl) : undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn("font-mono text-primary underline underline-offset-2")}
                  >
                    {agentHubUrl}
                  </a>
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
