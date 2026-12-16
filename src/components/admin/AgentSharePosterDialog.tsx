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
  buildSharePosterSvg,
  buildShareQrSvg,
  SHARE_POSTER_HEIGHT,
  SHARE_POSTER_MIME,
  SHARE_POSTER_WIDTH,
} from "@/lib/share-poster.js";

export type SharePosterAction = "poster" | "print" | "qr";

export type AgentSharePosterDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Branded listing URL carrying the poster channel for QR scans. */
  shareUrl: string;
  listingNo: string;
  listingTitle?: string | null;
  estateName?: string | null;
  priceLabel?: string | null;
  bedroomsLabel?: string | null;
  areaLabel?: string | null;
  agentName: string;
  agentSlug?: string | null;
  agentBranch?: string | null;
  agentLicence?: string | null;
  agentPhone?: string | null;
  agentWhatsapp?: string | null;
  agentAvatarUrl?: string | null;
  coverImageUrl?: string | null;
  onAction?: (action: SharePosterAction) => void;
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.readAsDataURL(blob);
  });
}

async function fetchImageDataUrl(url: string | null | undefined, signal: AbortSignal) {
  const value = url?.trim();
  if (!value) return null;
  if (!value.startsWith("/") && !/^https?:\/\//i.test(value)) return null;
  try {
    const response = await fetch(value, { signal, credentials: "same-origin" });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/") || blob.size > 4 * 1024 * 1024) return null;
    const dataUrl = await blobToDataUrl(blob);
    return dataUrl.startsWith("data:image/") ? dataUrl : null;
  } catch {
    return null;
  }
}

function safeFilePart(value: string | null | undefined, fallback: string) {
  const cleaned = (value ?? "").trim().replace(/[^a-zA-Z0-9_-]+/g, "-");
  return cleaned || fallback;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

function svgToPngBlob(svg: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svg], { type: `${SHARE_POSTER_MIME};charset=utf-8` });
    const url = URL.createObjectURL(svgBlob);
    const image = new Image();
    const cleanup = () => URL.revokeObjectURL(url);
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SHARE_POSTER_WIDTH;
        canvas.height = SHARE_POSTER_HEIGHT;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("canvas unavailable");
        context.fillStyle = "#F8FBF9";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            cleanup();
            if (blob) resolve(blob);
            else reject(new Error("PNG export failed"));
          },
          "image/png",
          1,
        );
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    image.onerror = () => {
      cleanup();
      reject(new Error("SVG render failed"));
    };
    image.src = url;
  });
}

function printPoster(svg: string, title: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.left = "-9999px";
  frame.style.top = "0";
  frame.style.width = "794px";
  frame.style.height = "1123px";
  frame.style.opacity = "0";
  frame.style.pointerEvents = "none";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) {
    frame.remove();
    throw new Error("print frame unavailable");
  }
  const safeTitle = title.replace(/[<>&"']/g, (character) =>
    character === "&"
      ? "&amp;"
      : character === "<"
        ? "&lt;"
        : character === ">"
          ? "&gt;"
          : character === '"'
            ? "&quot;"
            : "&apos;",
  );
  doc.open();
  doc.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>@page{size:A4 portrait;margin:8mm}html,body{margin:0;padding:0;background:#fff}body{display:flex;align-items:flex-start;justify-content:center}svg{width:100%;height:auto;display:block}</style></head><body>${svg}</body></html>`,
  );
  doc.close();
  window.setTimeout(() => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      window.setTimeout(() => frame.remove(), 1_000);
    }
  }, 100);
}

export function AgentSharePosterDialog({
  open,
  onOpenChange,
  shareUrl,
  listingNo,
  listingTitle,
  estateName,
  priceLabel,
  bedroomsLabel,
  areaLabel,
  agentName,
  agentSlug,
  agentBranch,
  agentLicence,
  agentPhone,
  agentWhatsapp,
  agentAvatarUrl,
  coverImageUrl,
  onAction,
}: AgentSharePosterDialogProps) {
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(null);
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null);
  const [posterPreviewUrl, setPosterPreviewUrl] = useState("");
  const [busyAction, setBusyAction] = useState<SharePosterAction | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setCoverDataUrl(null);
    setAvatarDataUrl(null);
    void fetchImageDataUrl(coverImageUrl, controller.signal).then((value) => {
      if (!controller.signal.aborted) setCoverDataUrl(value);
    });
    void fetchImageDataUrl(agentAvatarUrl, controller.signal).then((value) => {
      if (!controller.signal.aborted) setAvatarDataUrl(value);
    });
    return () => controller.abort();
  }, [open, coverImageUrl, agentAvatarUrl]);

  const posterSvg = useMemo(
    () =>
      buildSharePosterSvg({
        shareUrl,
        listingNo,
        listingTitle,
        estateName,
        priceLabel,
        bedroomsLabel,
        areaLabel,
        agentName,
        agentBranch,
        agentLicence,
        agentPhone,
        agentWhatsapp,
        agentAvatarDataUrl: avatarDataUrl,
        coverImageDataUrl: coverDataUrl,
      }),
    [
      shareUrl,
      listingNo,
      listingTitle,
      estateName,
      priceLabel,
      bedroomsLabel,
      areaLabel,
      agentName,
      agentBranch,
      agentLicence,
      agentPhone,
      agentWhatsapp,
      avatarDataUrl,
      coverDataUrl,
    ],
  );
  useEffect(() => {
    if (!open) {
      setPosterPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(
      new Blob([posterSvg], { type: `${SHARE_POSTER_MIME};charset=utf-8` }),
    );
    setPosterPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [open, posterSvg]);
  const filenameBase = `earnest-${safeFilePart(listingNo, "listing")}-${safeFilePart(agentSlug, "agent")}`;

  async function handleDownloadPng() {
    setBusyAction("poster");
    try {
      const blob = await svgToPngBlob(posterSvg);
      downloadBlob(blob, `${filenameBase}.png`);
      onAction?.("poster");
      toast.success("已下載分享海報");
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
      title: `${listingTitle || listingNo} 樓盤 QR Code`,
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
      printPoster(posterSvg, `${listingTitle || listingNo} 樓盤海報`);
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
        data-share-poster-dialog
        className="max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-3xl overflow-y-auto p-4 sm:p-6"
      >
        <DialogHeader>
          <DialogTitle>分享海報與 QR Code</DialogTitle>
          <DialogDescription>
            海報已包含樓盤資料、代理聯絡及個人 QR Code，可下載圖片或列印成 PDF。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_220px]">
          <div
            data-share-poster-sheet
            className="overflow-hidden rounded-xl border bg-muted/30 p-2"
          >
            <img
              data-share-poster-image
              src={posterPreviewUrl || undefined}
              alt={`${listingTitle || listingNo} 樓盤分享海報`}
              width={SHARE_POSTER_WIDTH}
              height={SHARE_POSTER_HEIGHT}
              className="h-auto w-full rounded-lg bg-white"
            />
          </div>
          <div className="flex flex-col gap-2" data-share-poster-actions>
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
              PNG 適合直接貼上 WhatsApp／社交平台；列印可儲存為 A4 PDF 海報。
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
