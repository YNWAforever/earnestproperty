import { useEffect } from "react";

import { usePublicReferralEntry, usePublicReferralPreview } from "@/hooks/use-public-referral";
import {
  recordReferralOpenAfterLoad,
  setReferralPreviewActive,
} from "@/lib/analytics/referral-events-client";

/** Records one browser-session open after a real personal-link page load. */
export function ReferralOpenTracker() {
  const entry = usePublicReferralEntry();
  const preview = usePublicReferralPreview();
  useEffect(() => {
    setReferralPreviewActive(preview);
    void recordReferralOpenAfterLoad({ entry, preview });
    return () => setReferralPreviewActive(false);
  }, [entry, preview]);
  return null;
}
