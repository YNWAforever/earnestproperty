import type { normalizeShareVia } from "../../lib/property-share.js";

export type PropertyDecision = {
  intent: "buyer" | "renter";
  inquiryLabel: "查詢此售盤" | "查詢此租盤";
  showMortgage: boolean;
  hasMortgagePrice: boolean;
  mortgageHref: string | null;
  mobileCommands: string[];
};

export function getPropertyDecision(input: {
  dealType: "sale" | "rent";
  price: number | null;
}): PropertyDecision;

export function buildPropertyInquiryPayload(input: {
  form: {
    name: string;
    phone: string;
    email: string;
    message: string;
    [key: string]: unknown;
  };
  propertyId: string;
  listingNo?: string | null;
  /** The correspondent agent the visitor picked (validated server-side). */
  agentId?: string | null;
  consentWhatsapp: boolean;
  /** Resolved `?agent=` share-link agent id; omitted when the visitor arrived normally. */
  sharedAgentId?: string | null;
  shareChannel?: string | null;
}): {
  name: string;
  phone: string;
  email: string;
  message: string;
  property_id: string;
  listingNo?: string;
  agentId?: string;
  consentWhatsapp: boolean;
  shared_agent_id?: string;
  share_channel?: NonNullable<ReturnType<typeof normalizeShareVia>>;
};
