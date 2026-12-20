export const PUBLIC_REFERRAL_COOKIE = "ep_ref";
export const PUBLIC_REFERRAL_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizePublicReferralKey(value) {
  const key = text(value);
  if (!key) return null;
  if (UUID_PATTERN.test(key)) return key.toLowerCase();
  return KEY_PATTERN.test(key) ? key : null;
}

export function readPublicReferralCookie(cookieHeader) {
  if (typeof cookieHeader !== "string") return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== PUBLIC_REFERRAL_COOKIE) continue;
    const raw = part.slice(separator + 1).trim();
    try {
      return normalizePublicReferralKey(decodeURIComponent(raw));
    } catch {
      return null;
    }
  }
  return null;
}

export function publicReferralCookieOptions(requestUrl) {
  let secure = false;
  try {
    secure = new URL(requestUrl).protocol === "https:";
  } catch {
    secure = false;
  }
  return {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: PUBLIC_REFERRAL_MAX_AGE_SECONDS,
  };
}

/**
 * A shared link is always validated before it can replace the visitor's saved
 * Sales identity. Unknown or malformed values leave an existing valid identity
 * alone. A different valid Sales replaces it (the approved opt-in switch rule).
 */
export async function resolvePublicReferralIdentity(input) {
  const requestedKey = normalizePublicReferralKey(input?.requested);
  const cookieKey = readPublicReferralCookie(input?.cookieHeader);
  let requestedMissing = false;
  if (requestedKey) {
    const profile = await input.lookup(requestedKey);
    if (profile) {
      return {
        profile,
        persistKey: normalizePublicReferralKey(profile.public_slug ?? profile.id),
        openedViaRequested: true,
      };
    }
    requestedMissing = true;
  }
  if (cookieKey && !(requestedMissing && cookieKey === requestedKey)) {
    const profile = await input.lookup(cookieKey);
    if (profile) return { profile, persistKey: null, openedViaRequested: false };
  }
  return { profile: null, persistKey: null, openedViaRequested: false };
}

/** Classify the first page opened from a personal link for aggregate telemetry. */
export function publicReferralTarget(pathname) {
  let path = "";
  try {
    path = decodeURIComponent(typeof pathname === "string" ? pathname : "");
  } catch {
    path = "";
  }
  const property = /^\/property\/([^/]+)\/?$/.exec(path);
  if (property) {
    const listingNo = property[1];
    if (/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(listingNo)) {
      return { entityType: "listing", listingNo };
    }
  }
  if (/^\/shortlist\/?$/.test(path)) return { entityType: "shortlist", listingNo: null };
  return { entityType: "agent_hub", listingNo: null };
}
