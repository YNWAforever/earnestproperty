export const SHORTLIST_PARAM: string;
export const MAX_SHORTLIST_LISTINGS: number;

export type ShortlistInput = {
  listingNos?: string | string[] | null;
  agentSlug?: string | null;
};

export type ShortlistUrlInput = ShortlistInput & { siteUrl: string };

export type ShortlistShareMessageInput = {
  agentName?: string | null;
  listingCount?: number | null;
  shareAs?: "self" | "referral" | null;
  hasDirectWhatsapp?: boolean | null;
  url: string;
};

export function normalizeShortlistListingNo(value: unknown): string;
export function parseShortlistListingNos(input: unknown): string[];
export function buildShortlistPath(input?: ShortlistInput | null): string;
export function buildShortlistUrl(input: ShortlistUrlInput): string;
export function buildShortlistShareMessage(input: ShortlistShareMessageInput): string;

export function buildShortlistEnquiryMessage(input: { listingNos: string[] }): string;
