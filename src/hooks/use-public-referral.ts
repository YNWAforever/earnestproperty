import { createContext, useContext } from "react";

import type { NeonPublicAgentProfile } from "@/lib/neon/public-data.types";
import type { ReferralOpenEntry } from "@/lib/analytics/referral-open-session";

/** Provided by the root layout; defaults to no personal referral outside it. */
export const PublicReferralContext = createContext<NeonPublicAgentProfile | null>(null);

/** Current visitor's Sales, established by a personal link or its 30-day cookie. */
export function usePublicReferralAgent(): NeonPublicAgentProfile | null {
  return useContext(PublicReferralContext);
}

export const PublicReferralPreviewContext = createContext(false);
export const PublicReferralEntryContext = createContext<ReferralOpenEntry | null>(null);

export function usePublicReferralPreview(): boolean {
  return useContext(PublicReferralPreviewContext);
}

export function usePublicReferralEntry(): ReferralOpenEntry | null {
  return useContext(PublicReferralEntryContext);
}

/** Keep staff preview identity on public listing links without changing customer URLs. */
export function usePreviewPropertySearch(): { agent?: string; preview?: "1" } {
  const preview = usePublicReferralPreview();
  const agent = usePublicReferralAgent();
  const slug = agent?.public_slug || agent?.id || null;
  return preview && slug ? { agent: slug, preview: "1" } : {};
}
