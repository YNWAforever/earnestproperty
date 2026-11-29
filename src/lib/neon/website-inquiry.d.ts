export type WebsiteInquiryListing = {
  id: string;
  dealType: "sale" | "rent";
  agentId: string | null;
  agentActive: boolean;
};

export type WebsiteInquiryRouting = {
  propertyId: string | null;
  assignedAgentId: string | null;
  intent: "buyer" | "renter";
};

export function deriveWebsiteInquiryRouting(
  listing: WebsiteInquiryListing | null,
): WebsiteInquiryRouting;

export const WEBSITE_LISTING_NO_PATTERN: RegExp;

export function isValidWebsiteListingNo(value: unknown): value is string;

export type WebsiteInquiryPersistenceInput = {
  name: string;
  phone: string;
  normalizedPhone: string | null;
  email: string | null;
  message: string | null;
  listingNo: string | null;
  propertyId: string | null;
  consentWhatsapp: boolean;
  /**
   * Resolved `?agent=` share-link agent. Only an active + publicly listed staff
   * row is accepted (validated inside the SQL), so this can never route a lead to
   * a private account. It is written to BOTH rows' `share_agent_id` column, which
   * is what reporting uses to tell branded enquiries from organic ones.
   */
  sharedAgentId?: string | null;
};

export type WebsiteInquiryQuery = (
  sql: string,
  params: unknown[],
) => Promise<Array<Record<string, unknown>>>;

export function persistWebsiteInquiry(
  query: WebsiteInquiryQuery,
  input: WebsiteInquiryPersistenceInput,
): Promise<{ id: string }>;
