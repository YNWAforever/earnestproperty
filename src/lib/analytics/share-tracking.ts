import { toast } from "sonner";

import type { ShareActionInput, ShareEventTrackingResult } from "./share-events";
import {
  SHARE_TRACKING_GENERIC_FAILURE_MESSAGE,
  shareTrackingFailureMessage,
} from "./share-event-tracker";

function notifyTrackingResult(result: ShareEventTrackingResult) {
  if (result.status !== "failed") return;
  toast.warning(shareTrackingFailureMessage(result) ?? SHARE_TRACKING_GENERIC_FAILURE_MESSAGE);
}

export function trackStaffShareActionInBackground(input: ShareActionInput) {
  void import("@/lib/analytics/share-events-client")
    .then(({ trackShareAction }) => trackShareAction(input))
    .then(notifyTrackingResult)
    .catch(() => toast.warning(SHARE_TRACKING_GENERIC_FAILURE_MESSAGE));
}

export function trackPublicShareActionInBackground(input: ShareActionInput) {
  void import("@/lib/analytics/share-events-client")
    .then(({ trackPublicShareAction }) => trackPublicShareAction(input))
    .then(notifyTrackingResult)
    .catch(() => {});
}
