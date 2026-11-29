import { useEffect, useState } from "react";

import { useNeonAuth } from "@/hooks/use-neon-auth";
import { fetchAgentShareLinkContext } from "@/lib/neon/admin-data";
import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";

type AgentShareContextState = {
  context: AgentShareLinkContext | null;
  error: string | null;
};

/**
 * The acting staff member's own share-link identity, plus (for admin/manager) the
 * agents they may generate a link for.
 *
 * Loads once per signed-in user and never throws: a share link is a convenience
 * on the listings pages, so a failed lookup degrades to "no profile" (the button
 * renders disabled) instead of taking the listing screen down with it. Responses
 * that arrive after unmount or after the user changed are dropped.
 */
export function useAgentShareContext(): AgentShareContextState {
  const { user } = useNeonAuth();
  const userId = user?.id ?? null;
  const [context, setContext] = useState<AgentShareLinkContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setContext(null);
      setError(null);
      return;
    }

    let cancelled = false;
    fetchAgentShareLinkContext()
      .then((data) => {
        if (cancelled) return;
        setContext(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setContext(null);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return { context, error };
}
