import { SHARE_POSTER_HEIGHT, SHARE_POSTER_MIME, SHARE_POSTER_WIDTH } from "./share-poster.js";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.readAsDataURL(blob);
  });
}

export async function fetchImageDataUrl(url: string | null | undefined, signal: AbortSignal) {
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

export function safeFilePart(value: string | null | undefined, fallback: string) {
  const cleaned = (value ?? "").trim().replace(/[^a-z0-9_-]+/gi, "-");
  return cleaned || fallback;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export function svgToPngBlob(svg: string): Promise<Blob> {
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

export function printPoster(svg: string, title: string) {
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
