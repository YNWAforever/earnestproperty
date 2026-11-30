/**
 * Types for `property-share.js` -- the pure helper layer behind
 * salesman-branded property links (`/property/<listing_no>?agent=<slug>`).
 */

export type ShareDealType = "sale" | "rent";

export type ShareAgentProfile = {
  id: string;
  /** `staff_users.public_slug`; null when the profile is not published. */
  public_slug: string | null;
  name_zh: string | null;
  name_en: string | null;
  phone: string | null;
  whatsapp: string | null;
  licence_no: string | null;
  avatar_url: string | null;
  branch: string | null;
};

/** Structural subset of `NeonPublicAgentProfile` accepted by `toPublicShareAgent`. */
export type PublicAgentProfileLike = {
  id?: string | null;
  public_slug?: string | null;
  name_zh?: string | null;
  name_en?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  licence_no?: string | null;
  avatar_url?: string | null;
  branch?: string | null;
  [key: string]: unknown;
};

export type PropertySharePathInput = {
  listingNo: string;
  agentSlug?: string | null;
  deal?: ShareDealType | string | null;
};

export type PropertyShareUrlInput = PropertySharePathInput & { siteUrl: string };

export type PropertyShareSearch = {
  agent?: string;
  deal?: ShareDealType;
};

export type PublicListingIdentity = {
  listing_no?: string | null;
  public_listing_no?: string | null;
};

export type CanonicalListingHrefInput = {
  listingNo?: string | null;
  publicListingNo?: string | null;
  agent?: string | null;
  deal?: ShareDealType | string | null;
};

export type AgentShareUnavailableInput = {
  status?: string | null;
  profile?: { public_slug?: string | null } | null;
};

export const AGENT_SHARE_PARAM: string;
export const DEAL_SHARE_PARAM: string;
export const MAX_AGENT_SHARE_PARAM_LENGTH: number;
export const DEFAULT_DEAL_VALUES: readonly ShareDealType[];
export const AGENT_SHARE_MESSAGES: {
  readonly missingProfile: string;
  readonly missingSlug: string;
  readonly inactiveListing: string;
  readonly copied: string;
};

export function normalizeAgentShareParam(value: unknown): string | null;
export function isAgentShareUuid(value: unknown): boolean;
export function normalizeDealShareParam(value: unknown): ShareDealType | null;
export function isShareableListingStatus(status: unknown): boolean;
export function buildPropertySharePath(input: PropertySharePathInput): string;
export function buildPropertyShareUrl(input: PropertyShareUrlInput): string;
export function buildPropertyShareSearch(input: {
  agent?: unknown;
  deal?: unknown;
}): PropertyShareSearch;
export function publicListingNo(property: PublicListingIdentity | null | undefined): string;
export function canonicalListingHref(input: CanonicalListingHrefInput): string | null;
export function resolveSharedPropertyAgent<T>(input: {
  sharedAgent?: T | null;
  defaultAgent?: T | null;
}): T | null;
export function toPublicShareAgent(
  profile: PublicAgentProfileLike | null | undefined,
): ShareAgentProfile | null;
export function agentShareUnavailableReason(input: AgentShareUnavailableInput): string | null;
