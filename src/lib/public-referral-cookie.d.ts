export const PUBLIC_REFERRAL_COOKIE: "ep_ref";
export const PUBLIC_REFERRAL_MAX_AGE_SECONDS: number;
export function normalizePublicReferralKey(value: unknown): string | null;
export function normalizePublicReferralPreview(value: unknown): boolean;
export function readPublicReferralCookie(cookieHeader: unknown): string | null;
export function publicReferralCookieOptions(requestUrl: string): {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
};
export function resolvePublicReferralIdentity<T>(input: {
  requested: unknown;
  cookieHeader: unknown;
  lookup: (key: string) => Promise<T | null>;
  preview?: unknown;
}): Promise<{
  profile: T | null;
  persistKey: string | null;
  openedViaRequested: boolean;
  preview: boolean;
}>;
export function publicReferralTarget(pathname: unknown): {
  entityType: "listing" | "shortlist" | "agent_hub";
  listingNo: string | null;
};
export function withStaffPreviewUrl(url: unknown): string;
