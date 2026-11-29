import { useEffect, useRef, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { toast } from "sonner";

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
import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import {
  AGENT_SHARE_MESSAGES,
  agentShareUnavailableReason,
  buildPropertyShareUrl,
  normalizeAgentShareParam,
} from "@/lib/property-share.js";

export type AgentShareLinkButtonProps = {
  listingNo: string;
  /**
   * Canonical public listing number for this offering, when the branded URL should
   * use it instead of `listingNo` (the public page 301s to it). Ambiguous groups
   * have no such number, so the caller passes nothing and `listingNo` is used.
   */
  publicListingNo?: string | null;
  status: string;
  /** Only for a genuinely dual-offering listing; single offerings omit it. */
  deal?: "sale" | "rent" | null;
  context: AgentShareLinkContext | null;
  size?: "sm" | "default";
  className?: string;
  showUrl?: boolean;
};

const COPY_FAILURE_MESSAGE = "複製失敗，請手動選取連結。";
const COPIED_LABEL_MS = 2_000;

function agentDisplayName(agent: {
  id: string;
  public_slug: string | null;
  name_zh: string | null;
  name_en: string | null;
}) {
  return agent.name_zh ?? agent.name_en ?? agent.public_slug ?? agent.id;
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

/**
 * Clipboard write that still succeeds where the async Clipboard API is missing
 * or blocked (insecure context, older Safari, a sandboxed iframe). Both paths are
 * attempted in the browser only; SSR never reaches here because the click handler
 * cannot fire on the server.
 */
async function writeToClipboard(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied or an insecure context: fall through to execCommand.
    }
  }
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(textarea);
  return copied;
}

/**
 * "Copy my personal link" for a listing.
 *
 * The link is `/property/<listing_no>?agent=<public_slug>` where the slug belongs
 * to the acting salesman -- an agent can only ever share their own profile, while
 * admin/manager may pick a colleague from the dropdown. A listing that is not
 * live, or a staff account with no published agent profile, renders the button
 * disabled with the exact reason attached for both sighted and assistive users.
 */
export function AgentShareLinkButton({
  listingNo,
  publicListingNo = null,
  status,
  deal = null,
  context,
  size = "default",
  className,
  showUrl = false,
}: AgentShareLinkButtonProps) {
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [nativeShareAvailable, setNativeShareAvailable] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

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

  const managerMode = canPickAnyAgent(context?.roles ?? []);
  // An agent never receives a selectable list from the server; the guard here
  // keeps a hand-crafted context from turning the dropdown on for them.
  const selectableAgents = managerMode
    ? [...(context?.selectableAgents ?? [])].sort(compareAgents)
    : [];
  const pickedAgent = selectedAgentId
    ? (selectableAgents.find((agent) => agent.id === selectedAgentId) ?? null)
    : null;
  const effectiveAgent = managerMode
    ? (pickedAgent ?? context?.me ?? selectableAgents[0] ?? null)
    : (context?.me ?? null);

  const unavailableReason = agentShareUnavailableReason({ status, profile: effectiveAgent });
  const agentSlug = effectiveAgent ? normalizeAgentShareParam(effectiveAgent.public_slug) : null;
  // Prefer the canonical public listing number so the copied link never takes a
  // redirect hop and matches the page's own canonical URL. The alias is only ever
  // supplied by the server for offerings with a single active member.
  const shareListingNo = (publicListingNo ?? "").trim() || listingNo;
  const disabled = unavailableReason !== null || !shareListingNo.trim();
  const shareUrl =
    disabled || !agentSlug
      ? null
      : buildPropertyShareUrl({ siteUrl: SITE_URL, listingNo: shareListingNo, agentSlug, deal });
  const waHref = shareUrl
    ? `https://wa.me/?text=${encodeURIComponent(`${shareListingNo} 放盤：${shareUrl}`)}`
    : null;

  async function handleCopy() {
    if (!shareUrl) return;
    const didCopy = await writeToClipboard(shareUrl);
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
    toast.success(AGENT_SHARE_MESSAGES.copied);
  }

  async function handleNativeShare() {
    if (!shareUrl || typeof navigator === "undefined" || typeof navigator.share !== "function") {
      return;
    }
    try {
      await navigator.share({ title: shareListingNo, url: shareUrl });
    } catch {
      // The share sheet was dismissed; there is nothing to report.
    }
  }

  return (
    <div
      data-agent-share-link
      data-share-url={shareUrl ?? undefined}
      data-share-disabled={disabled ? "true" : undefined}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {managerMode && selectableAgents.length > 1 ? (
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

        <Button
          type="button"
          variant="outline"
          size={size}
          className={className}
          disabled={disabled}
          title={unavailableReason ?? undefined}
          onClick={() => void handleCopy()}
        >
          {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
          {copied ? "已複製" : "複製個人分享連結"}
        </Button>

        {waHref ? (
          <Button asChild variant="outline" size={size} className={className}>
            <a href={waHref} target="_blank" rel="noopener noreferrer">
              WhatsApp
            </a>
          </Button>
        ) : null}

        {nativeShareAvailable && shareUrl ? (
          <Button
            type="button"
            variant="outline"
            size={size}
            className={className}
            onClick={() => void handleNativeShare()}
          >
            <Share2 className="mr-1 h-3.5 w-3.5" />
            分享
          </Button>
        ) : null}
      </div>

      {showUrl ? (
        <Input
          readOnly
          value={shareUrl ?? ""}
          aria-label="分享連結"
          className="font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}

      {/* The tooltip is useless to screen readers and to keyboard users on a
          disabled button, so the same reason is always in the accessibility tree. */}
      {unavailableReason ? <span className="sr-only">{unavailableReason}</span> : null}
    </div>
  );
}
