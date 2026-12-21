import { useEffect, useRef, useState } from "react";
import { Check, Copy, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { trackPublicShareActionInBackground } from "@/lib/analytics/share-tracking";
import { writeToClipboard } from "@/lib/clipboard";

export function ShortlistShareActions({
  shareUrl,
  shareMessage,
  agentStaffId = null,
  listingCount = 0,
}: {
  shareUrl: string;
  shareMessage: string;
  agentStaffId?: string | null;
  listingCount?: number;
}) {
  const [copied, setCopied] = useState(false);
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setNativeAvailable(typeof navigator !== "undefined" && typeof navigator.share === "function");
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  function recordShare(channel: "copy" | "whatsapp" | "native") {
    if (!agentStaffId || !Number.isInteger(listingCount) || listingCount < 1 || listingCount > 20) {
      return;
    }
    trackPublicShareActionInBackground({
      agentStaffId,
      entityType: "shortlist",
      channel,
      listingNo: null,
      itemCount: listingCount,
    });
  }

  async function copy() {
    const ok = await writeToClipboard(shareUrl);
    if (!ok) {
      toast.error("複製失敗，請手動選取連結。");
      return;
    }
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 2_000);
    toast.success("已複製精選樓盤清單連結");
    recordShare("copy");
  }

  async function nativeShare() {
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    try {
      await navigator.share({ title: "晉誠地產精選樓盤", text: shareMessage });
      recordShare("native");
    } catch {
      // Dismissed share sheet.
    }
  }

  return (
    <div data-shortlist-share-actions className="flex flex-wrap items-center gap-2">
      <Button asChild variant="brand" size="sm">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => recordShare("whatsapp")}
        >
          <MessageCircle className="mr-1 h-4 w-4" />
          WhatsApp 分享
        </a>
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
        {copied ? "已複製" : "複製連結"}
      </Button>
      {nativeAvailable ? (
        <Button type="button" variant="outline" size="sm" onClick={() => void nativeShare()}>
          <Share2 className="mr-1 h-4 w-4" />
          分享
        </Button>
      ) : null}
    </div>
  );
}
