import { createContext, useContext } from "react";

import type { NeonPublicAgentProfile } from "@/lib/neon/public-data.types";

/** Provided by the root layout; defaults to no personal referral outside it. */
export const PublicReferralContext = createContext<NeonPublicAgentProfile | null>(null);

/** Current visitor's Sales, established by a personal link or its 30-day cookie. */
export function usePublicReferralAgent(): NeonPublicAgentProfile | null {
  return useContext(PublicReferralContext);
}
