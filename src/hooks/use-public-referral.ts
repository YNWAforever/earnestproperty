import { useRouteContext } from "@tanstack/react-router";

import type { NeonPublicAgentProfile } from "@/lib/neon/public-data.types";

/** Current visitor's Sales, established by a personal link or its 30-day cookie. */
export function usePublicReferralAgent(): NeonPublicAgentProfile | null {
  const context = useRouteContext({ from: "__root__" }) as
    | { referralAgent?: NeonPublicAgentProfile | null }
    | undefined;
  return context?.referralAgent ?? null;
}
