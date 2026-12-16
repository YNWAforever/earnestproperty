import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, ExternalLink, MessageCircle, QrCode, Share2 } from "lucide-react";
import { toast } from "sonner";

import { AgentSharePosterDialog, type SharePosterAction } from "./AgentSharePosterDialog";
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
import { normalizePhoneDigits } from "@/lib/contact-links";
import { formatArea, formatPrice } from "@/lib/format";
import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import {
  AGENT_SHARE_MESSAGES,
  agentShareUnavailableReason,
  buildAgentHubUrl,
  buildAgentShareMessage,
  buildPropertyShareUrl,
  normalizeAgentShareParam,
} from "@/lib/property-share.js";
import { cn } from "@/lib/utils";

export type AgentShareLinkButtonProps = {
  listingNo: string;
  /**
   * Canonical public listing number for this offering, when the branded URL should
   * use it instead of `listingNo` (the public page 301s to it). Ambiguous groups
   * have no such number, so the caller passes nothing and `listingNo` is used.
   */
  publicListingNo?: string | null;
  listingTitle?: string | null;
  estateName?: string | null;
  saleableArea?: number | null;
  bedrooms?: number | null;
  salePrice?: number | null;
  rentPrice?: number | null;
  saleActive?: boolean;
  rentActive?: boolean;
  coverImageUrl?: string | null;
  status: string;
  /** Only for a genuinely dual-offering listing; single offerings omit it. */
  deal?: "sale" | "rent" | null;
  context: AgentShareLinkContext | null;
  contextLoading?: boolean;
  contextError?: boolean;
  size?: "sm" | "default";
  className?: string;
  showUrl?: boolean;
  /** Show an inline preview of the public-page agent card and WhatsApp caption. */
  showPreview?: boolean;
  /** On phones, use a fixed quick-share bar instead of the inline action row. */
  stickyMobile?: boolean;
  /** Enable the downloadable/printable poster and QR generator. */
  showPoster?: boolean;
  /** Keep table and mobile-card actions compact by omitting secondary copy. */
  compact?: boolean;
};

const COPY_FAILURE_MESSAGE = "複製失敗，請手動選取連結。";
const COPIED_LABEL_MS = 2_000;
const LOADING_SHARE_CONTEXT_MESSAGE = "正在載入分享設定…";
const SHARE_CONTEXT_ERROR_MESSAGE = "未能載入分享設定，請重新整理。";
const MISSING_LISTING_NO_MESSAGE = "未有樓盤編號，未能建立分享連結。";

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

function canPickAnyAgent(roles: AgentShareLinkContext["roles"]) {
  return roles.includes("admin") || roles.includes("manager");
}

/** Sort guard for the admin picker: names first, then the public slug. */
function compareAgents(
  a: { name_zh: string | null; name_en: string | null; public_slug: string | null },
  b: { name_zh: string | null; name_en: string | null; public_slug: string | null },
) {
  const nameA = a.name_zh ?? a.name_en ?? "";
  const nameB = b.name_zh ?? b.name_en ?? "";
  if (nameA !== nameB) return nameA.localeCompare(nameB, "zh-HK");
  return (a.public_slug ?? "").localeCompare(b.public_slug ?? "");
}

function resolveShareAgent(context: AgentShareLinkContext | null, selectedAgentId: string | null) {
  const managerMode = canPickAnyAgent(context?.roles ?? []);
  const selectableAgents = managerMode
    ? [...(context?.selectableAgents ?? [])].sort(compareAgents)
    : [];
  const pickedAgent = selectedAgentId
    ? (selectableAgents.find((agent) => agent.id === selectedAgentId) ?? null)
    : null;
  const effectiveAgent = managerMode
    ? (pickedAgent ?? context?.me ?? selectableAgents[0] ?? null)
    : (context?.me ?? null);
  const canSelect =
    (managerMode && selectableAgents.length > 1) ||
    (selectableAgents.length === 1 && !!context?.me && context.me.id !== selectableAgents[0].id);
  return { managerMode, selectableAgents, effectiveAgent, canSelect };
}

function ShareActivation({
  id,
  reason,
  managerMode,
  effectiveAgent,
}: {
  id?: string;
  reason: string;
} & Pick<ReturnType<typeof resolveShareAgent>, "managerMode" | "effectiveAgent">) {
  return (
    <div
      id={id}
      data-share-activation
      role="status"
      className="rounded-md border border-warning-accent/30 bg-warning/10 p-3 text-sm"
    >
      <p className="font-medium">{reason}</p>
      <p className="mt-1 text-muted-foreground">
        {managerMode ? "請確認" : "請聯絡經理或管理員，確認"}
        經紀檔案已連結帳戶、填妥公開網址，並開啟「顯示於網站」。
      </p>
      {managerMode ? (
        <a
          href={
            effectiveAgent
              ? `/admin/agents/${encodeURIComponent(effectiveAgent.id)}`
              : "/admin/agents"
          }
          className="mt-1 inline-block font-medium text-foreground underline underline-offset-2"
        >
          前往經紀檔案設定
        </a>
      ) : null}
    </div>
  );
}

export function AgentShareTableNotice({
  context,
  contextLoading,
  contextError,
}: Pick<AgentShareLinkButtonProps, "context" | "contextLoading" | "contextError">) {
  if (contextLoading) return null;
  if (contextError && !context) {
    return (
      <p role="status" className="mb-3 text-sm">
        {SHARE_CONTEXT_ERROR_MESSAGE}
      </p>
    );
  }
  if (!context) return null;
  const { effectiveAgent, managerMode } = resolveShareAgent(context, null);
  const reason = agentShareUnavailableReason({ status: "active", profile: effectiveAgent });
  return reason ? (
    <div className="mb-3">
      <ShareActivation reason={reason} effectiveAgent={effectiveAgent} managerMode={managerMode} />
    </div>
  ) : null;
}

/**
 * "Copy my personal link" for a listing.
 *
 * The link is `/property/<listing_no>?agent=<public_slug>` where the slug belongs
 * to the acting salesman -- an agent can only ever share their own profile, while
 * admin/manager may pick a colleague from the dropdown. A listing that is not
 * live, or a staff account with no published agent profile, renders the button
 * disabled with the exact reason visible and attached for assistive users.
 */
export function AgentShareLinkButton({
  listingNo,
  publicListingNo = null,
  listingTitle = null,
  estateName = null,
  saleableArea = null,
  bedrooms = null,
  salePrice = null,
  rentPrice = null,
  saleActive,
  rentActive,
  coverImageUrl = null,
  status,
  deal = null,
  context,
  contextLoading = false,
  contextError = false,
  size = "default",
  className,
  showUrl = false,
  showPreview = false,
  stickyMobile = false,
  showPoster = false,
  compact = false,
}: AgentShareLinkButtonProps) {
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const [nativeShareAvailable, setNativeShareAvailable] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const reasonId = useId();

  // navigator.share only exists in the browser, so the native-share trigger is
  // decided after mount. Rendering it during SSR and finding it absent on
  // hydration (or vice versa) would be a hydration mismatch on every admin page.
  useEffect(() => {
    setNativeShareAvailable(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const { managerMode, selectableAgents, effectiveAgent, canSelect } = resolveShareAgent(
    context,
    selectedAgentId,
  );

  const loadingReason = contextLoading ? LOADING_SHARE_CONTEXT_MESSAGE : null;
  const failureReason = contextError && !context ? SHARE_CONTEXT_ERROR_MESSAGE : null;
  const unavailableReason =
    loadingReason ??
    failureReason ??
    agentShareUnavailableReason({ status, profile: effectiveAgent });
  const agentSlug = effectiveAgent ? normalizeAgentShareParam(effectiveAgent.public_slug) : null;
  // Prefer the canonical public listing number so the copied link never takes a
  // redirect hop and matches the page's own canonical URL. The alias is only ever
  // supplied by the server for offerings with a single active member.
  const shareListingNo = (publicListingNo ?? "").trim() || listingNo;
  const disabledReason =
    unavailableReason ?? (!shareListingNo.trim() ? MISSING_LISTING_NO_MESSAGE : null);
  const disabled = disabledReason !== null;
  if (compact && disabled && !canSelect) return null;
  const urlForChannel = (via?: "copy" | "whatsapp" | "native" | "poster") =>
    disabled || !agentSlug
      ? null
      : buildPropertyShareUrl({
          siteUrl: SITE_URL,
          listingNo: shareListingNo,
          agentSlug,
          deal,
          via,
        });
  const shareUrl = urlForChannel();
  const copyUrl = urlForChannel("copy");
  const whatsappUrl = urlForChannel("whatsapp");
  const nativeUrl = urlForChannel("native");
  const posterUrl = urlForChannel("poster");
  const agentHubUrl = agentSlug ? buildAgentHubUrl({ siteUrl: SITE_URL, agentSlug }) : null;
  const agentName = effectiveAgent ? agentDisplayName(effectiveAgent) : "晉誠地產代理";
  const isSelfShare = managerMode
    ? Boolean(context?.me && effectiveAgent?.id === context.me.id)
    : true;
  const hasDirectWhatsapp = Boolean(normalizePhoneDigits(effectiveAgent?.whatsapp));
  const saleLabel =
    salePrice != null && saleActive !== false ? formatPrice(salePrice, { dealType: "sale" }) : null;
  const rentLabel =
    rentPrice != null && rentActive !== false ? formatPrice(rentPrice, { dealType: "rent" }) : null;
  const priceLabel = [saleLabel ? `售 ${saleLabel}` : null, rentLabel ? `租 ${rentLabel}` : null]
    .filter(Boolean)
    .join(" · ");
  const bedroomsLabel = bedrooms == null ? "" : bedrooms === 0 ? "開放式" : `${bedrooms} 房`;
  const formattedArea = formatArea(saleableArea);
  const areaLabel = formattedArea ? `實用 ${formattedArea}` : "";
  const messageForUrl = (url: string | null) =>
    url
      ? buildAgentShareMessage({
          listingNo: shareListingNo,
          listingTitle,
          estateName,
          priceLabel,
          bedroomsLabel,
          areaLabel,
          agentName,
          shareAs: isSelfShare ? "self" : "referral",
          hasDirectWhatsapp,
          url,
        })
      : "";
  const shareMessage = messageForUrl(whatsappUrl);
  const waHref = shareUrl ? `https://wa.me/?text=${encodeURIComponent(shareMessage)}` : null;
  const shareTitle = listingTitle?.trim() || estateName?.trim() || `樓盤 ${shareListingNo.trim()}`;
  const needsActivation =
    !contextLoading &&
    context !== null &&
    (unavailableReason === AGENT_SHARE_MESSAGES.missingProfile ||
      unavailableReason === AGENT_SHARE_MESSAGES.missingSlug);
  const showStickyBar = stickyMobile && Boolean(shareUrl && waHref);
  const branchLabel =
    [
      effectiveAgent?.branch,
      effectiveAgent?.licence_no ? `牌照 ${effectiveAgent.licence_no}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || "晉誠地產";

  function recordShare(
    channel: "copy" | "whatsapp" | "native",
    entityType: "listing" | "agent_hub",
  ) {
    if (!effectiveAgent) return;
    const input =
      entityType === "listing"
        ? {
            agentStaffId: effectiveAgent.id,
            entityType,
            channel,
            listingNo: shareListingNo,
            itemCount: 1,
          }
        : {
            agentStaffId: effectiveAgent.id,
            entityType,
            channel,
            listingNo: null,
            itemCount: 0,
          };
    void import("@/lib/analytics/share-events-client")
      .then(({ recordShareEvent }) => recordShareEvent(input))
      .catch(() => undefined);
  }

  function recordPosterAction(action: SharePosterAction) {
    if (!effectiveAgent) return;
    const input =
      action === "qr"
        ? {
            agentStaffId: effectiveAgent.id,
            entityType: "listing" as const,
            channel: "qr" as const,
            listingNo: shareListingNo,
            itemCount: 1,
          }
        : {
            agentStaffId: effectiveAgent.id,
            entityType: "listing" as const,
            channel: action,
            listingNo: shareListingNo,
            itemCount: 1,
          };
    void import("@/lib/analytics/share-events-client")
      .then(({ recordShareEvent }) => recordShareEvent(input))
      .catch(() => undefined);
  }

  async function handleCopy() {
    if (!copyUrl) return;
    const didCopy = await writeToClipboard(copyUrl);
    if (!didCopy) {
      toast.error(COPY_FAILURE_MESSAGE);
      return;
    }
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, COPIED_LABEL_MS);
    recordShare("copy", "listing");
    toast.success(AGENT_SHARE_MESSAGES.copied);
  }

  async function handleCopyHub() {
    if (!agentHubUrl) return;
    const didCopy = await writeToClipboard(agentHubUrl);
    if (!didCopy) {
      toast.error(COPY_FAILURE_MESSAGE);
      return;
    }
    recordShare("copy", "agent_hub");
    toast.success("已複製代理樓盤主頁連結");
  }

  async function handleNativeShare() {
    if (!nativeUrl || typeof navigator === "undefined" || typeof navigator.share !== "function") {
      return;
    }
    try {
      await navigator.share({ title: shareTitle, text: messageForUrl(nativeUrl) });
      recordShare("native", "listing");
    } catch {
      // The share sheet was dismissed; there is nothing to report.
    }
  }

  return (
    <div
      data-agent-share-link
      data-share-url={shareUrl ?? undefined}
      data-share-url-copy={copyUrl ?? undefined}
      data-share-url-whatsapp={whatsappUrl ?? undefined}
      data-share-url-native={nativeUrl ?? undefined}
      data-share-url-poster={posterUrl ?? undefined}
      data-share-message={shareMessage || undefined}
      data-agent-hub-url={agentHubUrl ?? undefined}
      data-share-disabled={disabled ? "true" : undefined}
      className="flex flex-col gap-2"
    >
      {canSelect ? (
        <Select
          value={effectiveAgent?.id ?? ""}
          onValueChange={(value) => setSelectedAgentId(value)}
        >
          <SelectTrigger
            aria-label="選擇代理"
            className="h-11 w-full min-w-[9rem] text-sm lg:h-8 lg:w-[11rem]"
          >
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

      <div
        className={cn(
          "flex flex-wrap items-center gap-1.5",
          showStickyBar && "hidden lg:flex",
          compact && disabled && "hidden",
        )}
      >
        <Button
          type="button"
          variant="outline"
          size={size}
          className={className}
          disabled={disabled}
          title={disabledReason ?? undefined}
          aria-describedby={disabledReason ? reasonId : undefined}
          onClick={() => void handleCopy()}
        >
          {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
          {copied
            ? "已複製"
            : compact
              ? "複製連結"
              : managerMode
                ? "複製分享連結"
                : "複製個人分享連結"}
        </Button>

        {waHref ? (
          <Button asChild variant="brand" size={size} className={className}>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => recordShare("whatsapp", "listing")}
            >
              <MessageCircle className="mr-1 h-3.5 w-3.5" />
              WhatsApp 分享
            </a>
          </Button>
        ) : null}

        {showPoster && shareUrl ? (
          <Button
            type="button"
            variant="outline"
            size={size}
            className={className}
            onClick={() => setPosterOpen(true)}
            data-agent-share-poster
          >
            <QrCode className="mr-1 h-3.5 w-3.5" />
            分享海報
          </Button>
        ) : null}

        {nativeShareAvailable && shareUrl ? (
          <Button
            type="button"
            variant="outline"
            size={size}
            className={className}
            onClick={() => void handleNativeShare()}
            data-agent-share-native
          >
            <Share2 className="mr-1 h-3.5 w-3.5" />
            分享
          </Button>
        ) : null}
      </div>

      {!compact && shareUrl && effectiveAgent ? (
        <p data-share-attribution className="text-xs text-muted-foreground">
          客人會見到由 <span className="font-medium text-foreground">{agentName}</span>
          負責，樓盤頁查詢會保留分享歸屬。
        </p>
      ) : null}

      {showUrl ? (
        <Input
          readOnly
          value={copyUrl ?? ""}
          aria-label="分享連結"
          className="font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}

      {showPreview && shareUrl && effectiveAgent ? (
        <details data-share-preview className="rounded-lg border bg-muted/25 px-3 py-2">
          <summary className="cursor-pointer select-none text-sm font-medium">
            預覽客人會見到嘅內容
          </summary>
          <div className="mt-3 grid gap-3">
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">樓盤頁負責經紀</p>
              <p className="mt-1 text-sm font-semibold">{agentName}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{branchLabel}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                {hasDirectWhatsapp
                  ? `客人撳 WhatsApp 會直接搵 ${agentName}。`
                  : "個人 WhatsApp 未設定或未能使用，公開頁會改用公司聯絡方法。"}
              </p>
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary underline underline-offset-2"
              >
                開啟公開樓盤頁預覽
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">WhatsApp 訊息</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
                {shareMessage}
              </p>
            </div>
            {agentHubUrl ? (
              <div data-share-agent-hub className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">代理樓盤主頁</p>
                <p className="mt-1 break-all font-mono text-xs">{agentHubUrl}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyHub()}
                  >
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    複製主頁連結
                  </Button>
                  <Button asChild size="sm" variant="ghost">
                    <a href={agentHubUrl} target="_blank" rel="noopener noreferrer">
                      開啟主頁
                      <ExternalLink className="ml-1 h-3.5 w-3.5" />
                    </a>
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}

      {!compact && needsActivation && unavailableReason ? (
        <ShareActivation
          id={reasonId}
          reason={unavailableReason}
          managerMode={managerMode}
          effectiveAgent={effectiveAgent}
        />
      ) : null}

      {disabledReason && !needsActivation ? (
        contextLoading ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : (
          <p
            id={reasonId}
            data-share-disabled-reason
            role="status"
            className="text-xs text-muted-foreground"
          >
            {disabledReason}
          </p>
        )
      ) : null}

      {showStickyBar && waHref ? (
        <div
          data-agent-share-sticky
          role="region"
          aria-label="個人分享快捷列"
          className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur lg:hidden"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-2">
            <Button asChild variant="brand" className="min-w-0 flex-1">
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => recordShare("whatsapp", "listing")}
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span className="truncate">WhatsApp 分享</span>
              </a>
            </Button>
            {showPoster ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="分享海報與 QR Code"
                title="分享海報"
                onClick={() => setPosterOpen(true)}
                data-agent-share-poster
              >
                <QrCode className="h-4 w-4" />
              </Button>
            ) : null}
            {nativeShareAvailable ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="使用手機分享選單"
                title="更多分享方式"
                onClick={() => void handleNativeShare()}
                data-agent-share-native
              >
                <Share2 className="h-4 w-4" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className={cn(nativeShareAvailable ? "shrink-0 px-3" : "flex-1")}
              aria-label={copied ? "已複製分享連結" : "複製分享連結"}
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <Check className="h-4 w-4 shrink-0" />
              ) : (
                <Copy className="h-4 w-4 shrink-0" />
              )}
              {copied ? "已複製" : nativeShareAvailable ? "複製" : "複製連結"}
            </Button>
          </div>
        </div>
      ) : null}

      {showPoster && posterUrl && effectiveAgent ? (
        <AgentSharePosterDialog
          open={posterOpen}
          onOpenChange={setPosterOpen}
          shareUrl={posterUrl}
          listingNo={shareListingNo}
          listingTitle={listingTitle}
          estateName={estateName}
          priceLabel={priceLabel}
          bedroomsLabel={bedroomsLabel}
          areaLabel={areaLabel}
          agentName={agentName}
          agentSlug={agentSlug}
          agentBranch={effectiveAgent.branch}
          agentLicence={effectiveAgent.licence_no}
          agentPhone={effectiveAgent.phone}
          agentWhatsapp={effectiveAgent.whatsapp}
          agentAvatarUrl={effectiveAgent.avatar_url}
          coverImageUrl={coverImageUrl}
          onAction={recordPosterAction}
        />
      ) : null}
    </div>
  );
}
