import { useEffect, useMemo, useState } from "react";
import { Download, FileDown, Printer, QrCode } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  downloadBlob,
  fetchImageDataUrl,
  printPoster,
  safeFilePart,
  svgToPngBlob,
} from "@/lib/share-poster-browser";
import {
  buildAgentHubPosterSvg,
  buildShareQrSvg,
  SHARE_POSTER_HEIGHT,
  SHARE_POSTER_MIME,
  SHARE_POSTER_WIDTH,
} from "@/lib/share-poster.js";

export type WebsitePosterAction = "poster" | "print" | "qr";

export function AgentWebsitePosterDialog({
  open,
  onOpenChange,
  shareUrl,
  agentName,
  agentSlug,
  agentBranch,
  agentLicence,
  agentPhone,
  agentWhatsapp,
  agentAvatarUrl,
  onAction,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shareUrl: string;
  agentName: string;
  agentSlug?: string | null;
  agentBranch?: string | null;
  agentLicence?: string | null;
  agentPhone?: string | null;
  agentWhatsapp?: string | null;
  agentAvatarUrl?: string | null;
  onAction?: (action: WebsitePosterAction) => void;
}) {
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busyAction, setBusyAction] = useState<WebsitePosterAction | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setAvatarDataUrl(null);
    void fetchImageDataUrl(agentAvatarUrl, controller.signal).then((value) => {
      if (!controller.signal.aborted) setAvatarDataUrl(value);
    });
    return () => controller.abort();
  }, [open, agentAvatarUrl]);

  const posterSvg = useMemo(
    () =>
      buildAgentHubPosterSvg({
        shareUrl,
        agentName,
        agentBranch,
        agentLicence,
        agentPhone,
        agentWhatsapp,
        agentAvatarDataUrl: avatarDataUrl,
      }),
    [shareUrl, agentName, agentBranch, agentLicence, agentPhone, agentWhatsapp, avatarDataUrl],
  );

  useEffect(() => {
    if (!open) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(
      new Blob([posterSvg], { type: `${SHARE_POSTER_MIME};charset=utf-8` }),
    );
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [open, posterSvg]);

  const filenameBase = `earnest-website-${safeFilePart(agentSlug, "agent")}`;

  async function handleDownloadPng() {
    setBusyAction("poster");
    try {
      downloadBlob(await svgToPngBlob(posterSvg), `${filenameBase}.png`);
      onAction?.("poster");
      toast.success("已下載個人網站海報");
    } catch {
      toast.error("未能產生圖片，請改用「列印 / 儲存 PDF」。");
    } finally {
      setBusyAction(null);
    }
  }

  function handleDownloadSvg() {
    downloadBlob(
      new Blob([posterSvg], { type: `${SHARE_POSTER_MIME};charset=utf-8` }),
      `${filenameBase}.svg`,
    );
    onAction?.("poster");
    toast.success("已下載 SVG 海報");
  }

  function handleDownloadQr() {
    const qrSvg = buildShareQrSvg(shareUrl, {
      size: 1024,
      title: `${agentName} 個人樓盤網站 QR Code`,
    });
    downloadBlob(
      new Blob([qrSvg], { type: `${SHARE_POSTER_MIME};charset=utf-8` }),
      `${filenameBase}-qr.svg`,
    );
    onAction?.("qr");
    toast.success("已下載 QR Code");
  }

  function handlePrint() {
    setBusyAction("print");
    try {
      printPoster(posterSvg, `${agentName} 個人樓盤網站海報`);
      onAction?.("print");
    } catch {
      toast.error("未能開啟列印視窗，請下載圖片後列印。");
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-website-poster-dialog
        className="max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-3xl overflow-y-auto p-4 sm:p-6"
      >
        <DialogHeader>
          <DialogTitle>個人網站海報與 QR Code</DialogTitle>
          <DialogDescription>
            客人掃描後會開啟你的個人網站，之後瀏覽全公司樓盤都會見到由你推薦。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_220px]">
          <div
            data-website-poster-sheet
            className="overflow-hidden rounded-xl border bg-muted/30 p-2"
          >
            <img
              data-website-poster-image
              src={previewUrl || undefined}
              alt={`${agentName} 個人樓盤網站分享海報`}
              width={SHARE_POSTER_WIDTH}
              height={SHARE_POSTER_HEIGHT}
              className="h-auto w-full rounded-lg bg-white"
            />
          </div>
          <div className="flex flex-col gap-2" data-website-poster-actions>
            <Button
              type="button"
              variant="brand"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadPng()}
            >
              <Download className="mr-1 h-4 w-4" />
              {busyAction === "poster" ? "產生中…" : "下載海報 PNG"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busyAction !== null}
              onClick={handlePrint}
            >
              <Printer className="mr-1 h-4 w-4" />
              {busyAction === "print" ? "準備中…" : "列印 / 儲存 PDF"}
            </Button>
            <Button type="button" variant="outline" onClick={handleDownloadSvg}>
              <FileDown className="mr-1 h-4 w-4" />
              下載 SVG
            </Button>
            <Button type="button" variant="ghost" onClick={handleDownloadQr}>
              <QrCode className="mr-1 h-4 w-4" />
              下載 QR Code
            </Button>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              PNG 適合貼上 WhatsApp 狀態／社交平台；列印可儲存為 A4 PDF 海報。
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
