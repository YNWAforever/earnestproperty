/**
 * Pure helpers for salesman-branded ("personal share") property links.
 *
 * A logged-in agent can hand out `/property/<listing_no>?agent=<public_slug>`
 * instead of the plain listing URL. That query string tells the public property
 * page to render *that agent's* profile and contact details (instead of the
 * listing's default agent, and instead of the branch the property falls back to
 * when a listing has no assigned agent at all).
 *
 * Two rules keep the personalised link safe:
 *
 * 1. The `agent` value is only ever a public identity -- a `staff_users.public_slug`
 *    or its UUID. Both are already reachable through `/agents/<slug>`, so a share
 *    link leaks nothing that the agent directory does not publish anyway.
 * 2. Personalisation is a *rendering* concern. The canonical URL and JSON-LD
 *    `url` stay exactly `/property/<listing_no>` so 800 personalised links cannot
 *    become 800 duplicate-content pages.
 *
 * Everything here is plain JS (with the `.d.ts` beside it) so `node --test` can
 * import it with no build step, matching the other helper modules in this repo.
 */

export const AGENT_SHARE_PARAM = "agent";
export const DEAL_SHARE_PARAM = "deal";
export const MAX_AGENT_SHARE_PARAM_LENGTH = 64;
export const DEFAULT_DEAL_VALUES = ["sale", "rent"];
export const SHARE_VIA_VALUES = Object.freeze([
  "copy",
  "whatsapp",
  "native",
  "poster",
  "shortlist",
  "hub",
]);

const SHARE_CHANNEL_LABELS = {
  copy: "複製連結",
  whatsapp: "WhatsApp",
  native: "手機分享",
  poster: "海報／QR",
  shortlist: "精選清單",
  hub: "代理主頁",
};

/**
 * zh-HK copy for the admin panel's disabled share button. Centralised so the
 * tooltip, the accessible description and the contract test cannot drift apart.
 */
export const AGENT_SHARE_MESSAGES = {
  missingProfile: "此帳戶尚未連結代理個人檔案",
  missingSlug: "此代理未有公開網址，請先於代理檔案設定公開連結。",
  inactiveListing: "只有已上架放盤可以分享。",
  copied: "已複製分享連結，可以貼去 WhatsApp。",
};

const AGENT_PARAM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Validate a raw `?agent=` value. Returns the normalized value or null.
 *
 * Rejecting here (rather than throwing in the loader) is what makes an invalid
 * or stale share link fail *soft*: the page still renders the listing with its
 * normal contact card instead of returning a 404/500 for a marketing link that
 * was printed on a flyer months ago.
 */
export function normalizeAgentShareParam(value) {
  const trimmed = trimmedString(value);
  if (!trimmed) return null;
  if (trimmed.length > MAX_AGENT_SHARE_PARAM_LENGTH) return null;
  return AGENT_PARAM_PATTERN.test(trimmed) ? trimmed : null;
}

/** True when the share param is a staff UUID rather than a public slug. */
export function isAgentShareUuid(value) {
  return UUID_PATTERN.test(trimmedString(value));
}

/** Validate a raw `?deal=` value. Anything else becomes null (not an error). */
export function normalizeDealShareParam(value) {
  const trimmed = trimmedString(value).toLowerCase();
  return DEFAULT_DEAL_VALUES.includes(trimmed) ? trimmed : null;
}

/** Validate a raw `?via=` value against the exact channel allowlist. */
export function normalizeShareVia(value) {
  return SHARE_VIA_VALUES.includes(value) ? value : null;
}

export function shareChannelLabel(value) {
  const channel = normalizeShareVia(value);
  return channel ? SHARE_CHANNEL_LABELS[channel] : "";
}

/**
 * Only an active listing has a public page worth sharing. Draft/sold/rented/
 * offline rows either 404 or would advertise a property that is no longer
 * available, so the admin action stays disabled for them.
 */
export function isShareableListingStatus(status) {
  return trimmedString(status).toLowerCase() === "active";
}

/**
 * `/property/<listing_no>?agent=<slug>[&deal=<deal>][&via=<channel>]` -- or just the bare path
 * when there is nothing to personalise.
 */
export function buildPropertySharePath(input) {
  const listingNo = trimmedString(input?.listingNo);
  if (!listingNo) throw new Error("buildPropertySharePath requires a listing number.");
  const params = new URLSearchParams();
  const agent = normalizeAgentShareParam(input?.agentSlug);
  if (agent) params.set(AGENT_SHARE_PARAM, agent);
  const deal = normalizeDealShareParam(input?.deal);
  if (deal) params.set(DEAL_SHARE_PARAM, deal);
  const via = normalizeShareVia(input?.via);
  if (via) params.set("via", via);
  const query = params.toString();
  return query
    ? `/property/${encodeURIComponent(listingNo)}?${query}`
    : `/property/${encodeURIComponent(listingNo)}`;
}

/** Absolute share URL for the admin panel's copy-to-clipboard action. */
export function buildPropertyShareUrl(input) {
  const siteUrl = trimmedString(input?.siteUrl).replace(/\/+$/, "");
  if (!siteUrl) throw new Error("buildPropertyShareUrl requires a site URL.");
  return `${siteUrl}${buildPropertySharePath(input)}`;
}

/** Public agent hub path. Invalid/missing slugs fall back to the directory. */
export function buildAgentHubPath(agentSlug) {
  const slug = normalizeAgentShareParam(agentSlug);
  return slug ? `/agents/${encodeURIComponent(slug)}` : "/agents";
}

export function buildAgentHubUrl(input) {
  const siteUrl = trimmedString(input?.siteUrl).replace(/\/+$/, "");
  if (!siteUrl) throw new Error("buildAgentHubUrl requires a site URL.");
  return `${siteUrl}${buildAgentHubPath(input?.agentSlug)}`;
}

/**
 * Friendly Cantonese caption for WhatsApp / native sharing. Price, area and room
 * labels are formatted by the caller with the site's single price formatter, so
 * this helper stays formatting-policy neutral and easy to test.
 */
export function buildAgentShareMessage(input) {
  const url = trimmedString(input?.url);
  const listingNo = trimmedString(input?.listingNo);
  const agentName = trimmedString(input?.agentName) || "晉誠地產代理";
  const estateName = trimmedString(input?.estateName);
  const listingTitle = trimmedString(input?.listingTitle);
  const referral = input?.shareAs === "referral";
  const hasDirectWhatsapp = input?.hasDirectWhatsapp === true;
  const heading =
    listingTitle && estateName && !listingTitle.includes(estateName)
      ? `${estateName} ${listingTitle}`
      : listingTitle || estateName;
  const facts = [
    trimmedString(input?.priceLabel),
    trimmedString(input?.bedroomsLabel),
    trimmedString(input?.areaLabel),
  ]
    .filter(Boolean)
    .join("｜");
  const lines = [
    referral
      ? `你好！晉誠地產 ${agentName} 想介紹呢個樓盤俾你：`
      : `你好！我係晉誠地產 ${agentName}，想介紹呢個樓盤俾你：`,
  ];
  if (heading) lines.push(heading);
  else if (listingNo) lines.push(`樓盤 ${listingNo}`);
  if (facts) lines.push(facts);
  lines.push(
    hasDirectWhatsapp
      ? referral
        ? `有興趣可以撳呢個連結直接 WhatsApp ${agentName}：`
        : "有興趣可以撳呢個連結直接 WhatsApp 我："
      : "有興趣可以撳呢個連結睇樓盤詳情同查詢：",
  );
  if (url) lines.push(url);
  return lines.join("\n");
}

/** Friendly caption for a salesman's public listings hub. */
export function buildAgentHubShareMessage(input) {
  const url = trimmedString(input?.url);
  const agentName = trimmedString(input?.agentName) || "晉誠地產代理";
  const referral = input?.shareAs === "referral";
  const hasDirectWhatsapp = input?.hasDirectWhatsapp === true;
  const saleCount = Number.isFinite(Number(input?.saleCount)) ? Number(input.saleCount) : 0;
  const rentCount = Number.isFinite(Number(input?.rentCount)) ? Number(input.rentCount) : 0;
  const lines = [
    referral
      ? `你好！介紹晉誠地產 ${agentName} 嘅樓盤主頁俾你：`
      : `你好！我係晉誠地產 ${agentName}，呢度有我負責嘅最新樓盤：`,
  ];
  const counts = [
    saleCount > 0 ? `${saleCount} 個出售` : null,
    rentCount > 0 ? `${rentCount} 個出租` : null,
  ].filter(Boolean);
  if (counts.length) lines.push(counts.join(" · "));
  else lines.push("可以一次過睇晒我嘅精選樓盤");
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

/**
 * Suggest a printable public slug for an agent profile. English names become
 * lowercase hyphenated slugs; if no English name is available, fall back to the
 * staff id so a manager can still generate a unique starting point.
 */
export function suggestAgentPublicSlug(input) {
  const fromName = trimmedString(input?.nameEn)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  if (fromName) return fromName;
  const staffId = trimmedString(input?.staffId)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return staffId ? `agent-${staffId.slice(0, 8)}` : "";
}

/**
 * Search params to keep when re-sharing or redirecting. `undefined` values are
 * dropped so the router never writes `?agent=undefined`.
 */
export function buildPropertyShareSearch(input) {
  const agent = normalizeAgentShareParam(input?.agent);
  const deal = normalizeDealShareParam(input?.deal);
  const via = normalizeShareVia(input?.via);
  const preview =
    input?.preview === "1" ||
    input?.preview === 1 ||
    (typeof input?.preview === "string" && input.preview.replaceAll('"', "") === "1")
      ? "1"
      : null;
  return {
    ...(agent ? { agent } : {}),
    ...(deal ? { deal } : {}),
    ...(via ? { via } : {}),
    ...(preview ? { preview } : {}),
  };
}

/**
 * The listing number the public site should be showing. The repository has no
 * `public_listing_no` column on `properties` today (the DB-only public-grouping
 * tables are not wired into the app), so this resolves to `listing_no`; it is the
 * single seam to change when that identity lands.
 */
export function publicListingNo(property) {
  const explicit = trimmedString(property?.public_listing_no);
  if (explicit) return explicit;
  return trimmedString(property?.listing_no);
}

/**
 * 301 target when the visitor used a non-canonical listing number, or null when
 * no redirect is needed. The `agent` and `deal` params travel with the redirect so
 * a branded link keeps its attribution across the hop.
 */
export function canonicalListingHref(input) {
  const current = trimmedString(input?.listingNo);
  const target = trimmedString(input?.publicListingNo);
  if (!current || !target || target === current) return null;
  return buildPropertySharePath({ listingNo: target, agentSlug: input?.agent, deal: input?.deal });
}

/**
 * Which agent the public page renders.
 *
 * Precedence is shared-agent (the salesman whose link was opened) → the listing's
 * own agent → null (the caller then renders the branch card). The listing's agent
 * wins over anything else because it is the one the admin assigned to the listing.
 */
export function resolveSharedPropertyAgent(input) {
  return input?.sharedAgent ?? input?.defaultAgent ?? null;
}

/**
 * Map a `NeonPublicAgentProfile` (DB row shape) onto the public card shape used
 * by `PropertyDecisionActions`. Keeps `id` and `public_slug` so analytics and
 * lead attribution can name the sharing salesman.
 */
export function toPublicShareAgent(profile) {
  if (!profile) return null;
  const id = trimmedString(profile.id);
  if (!id) return null;
  return {
    id,
    public_slug: trimmedString(profile.public_slug) || null,
    name_zh: profile.name_zh ?? null,
    name_en: profile.name_en ?? null,
    phone: profile.phone ?? null,
    whatsapp: profile.whatsapp ?? null,
    licence_no: profile.licence_no ?? null,
    avatar_url: profile.avatar_url ?? null,
    branch: profile.branch ?? null,
  };
}

/**
 * Why the admin share button cannot produce a link, or null when it can.
 *
 * `profile` is the agent the link would be branded with (the logged-in user's own
 * profile, or the one an admin picked). An agent whose profile exists but is not
 * published has no public page to link to, which is a different problem from an
 * account that was never linked to an agent row at all -- the messages say which.
 */
export function agentShareUnavailableReason(input) {
  if (!isShareableListingStatus(input?.status)) return AGENT_SHARE_MESSAGES.inactiveListing;
  const profile = input?.profile;
  if (!profile) return AGENT_SHARE_MESSAGES.missingProfile;
  const slug = normalizeAgentShareParam(profile.public_slug);
  if (!slug) return AGENT_SHARE_MESSAGES.missingSlug;
  return null;
}
