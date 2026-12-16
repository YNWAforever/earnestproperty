import { normalizeAgentShareParam } from "./property-share.js";

export const SHORTLIST_PARAM = "listings";
export const MAX_SHORTLIST_LISTINGS = 8;
const LISTING_NO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** Normalize one public listing number; invalid values fail soft. */
export function normalizeShortlistListingNo(value) {
  const normalized = trimmedString(value).toUpperCase();
  if (!normalized || normalized.length > 64) return "";
  return LISTING_NO_PATTERN.test(normalized) ? normalized : "";
}

/** Parse a shortlist from a comma/whitespace string or an array, de-duplicated and capped. */
export function parseShortlistListingNos(input) {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,]+/) : [];
  const unique = [];
  for (const item of raw) {
    const listingNo = normalizeShortlistListingNo(item);
    if (!listingNo || unique.includes(listingNo)) continue;
    unique.push(listingNo);
    if (unique.length >= MAX_SHORTLIST_LISTINGS) break;
  }
  return unique;
}

/** Copyable share path for a shortlist, `/shortlist?listings=...&agent=...`. */
export function buildShortlistPath(input) {
  const listingNos = parseShortlistListingNos(input?.listingNos);
  const agent = normalizeAgentShareParam(input?.agentSlug);
  const parts = [];
  if (listingNos.length) {
    parts.push(`${SHORTLIST_PARAM}=${listingNos.map(encodeURIComponent).join(",")}`);
  }
  if (agent) parts.push(`agent=${encodeURIComponent(agent)}`);
  return parts.length ? `/shortlist?${parts.join("&")}` : "/shortlist";
}

export function buildShortlistUrl(input) {
  const siteUrl = trimmedString(input?.siteUrl).replace(/\/+$/, "");
  if (!siteUrl) throw new Error("buildShortlistUrl requires a site URL.");
  return `${siteUrl}${buildShortlistPath(input)}`;
}

export function buildShortlistShareMessage(input) {
  const url = trimmedString(input?.url);
  const agentName = trimmedString(input?.agentName) || "晉誠地產代理";
  const referral = input?.shareAs === "referral";
  const hasDirectWhatsapp = input?.hasDirectWhatsapp === true;
  const count = Math.max(1, Number(input?.listingCount) || 1);
  const lines = [
    referral
      ? `你好！晉誠地產 ${agentName} 精選咗 ${count} 個樓盤俾你，可以一次過比較：`
      : `你好！我精選咗 ${count} 個晉誠樓盤俾你，可以一次過比較：`,
  ];
  lines.push(
    hasDirectWhatsapp
      ? referral
        ? `有興趣可以撳呢個連結直接 WhatsApp ${agentName}：`
        : "有興趣可以撳呢個連結直接 WhatsApp 我："
      : "有興趣可以撳呢個連結睇晒樓盤詳情同查詢：",
  );
  if (url) lines.push(url);
  return lines.join("\n");
}

export function buildShortlistEnquiryMessage({ listingNos }) {
  const numbers = parseShortlistListingNos(listingNos);
  return `你好，我想查詢清單內嘅 ${numbers.length} 個樓盤：${numbers.join("、")}。`;
}
