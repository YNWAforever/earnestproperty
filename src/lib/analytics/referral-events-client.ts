import { recordPublicReferralClick, recordPublicReferralOpen } from "@/lib/public-referral";
import {
  recordReferralOpenOnce,
  shouldRecordReferralContact,
  type ReferralOpenEntry,
} from "@/lib/analytics/referral-open-session";

let referralPreviewActive = false;

export function setReferralPreviewActive(preview: boolean) {
  referralPreviewActive = preview === true;
}

function previewFromLocation() {
  if (typeof window === "undefined") return referralPreviewActive;
  return (
    referralPreviewActive || new URLSearchParams(window.location.search).get("preview") === "1"
  );
}

export type ReferralContactClick = {
  agentStaffId: string;
  eventType: "whatsapp_click" | "phone_click";
  entityType: "listing" | "shortlist" | "agent_hub";
  listingNo?: string | null;
};

/** Fire-and-forget anonymous CTA telemetry; it must never delay a contact tap. */
export async function recordReferralContactClick(
  input: ReferralContactClick,
): Promise<{ recorded: boolean; available: boolean }> {
  if (!shouldRecordReferralContact({ preview: previewFromLocation() })) {
    return { recorded: false, available: true };
  }
  try {
    return await recordPublicReferralClick({
      data: {
        ...input,
        listingNo: input.entityType === "listing" ? (input.listingNo ?? null) : null,
      },
    });
  } catch {
    return { recorded: false, available: false };
  }
}

/** Record a validated personal-link open after the page has actually loaded. */
export async function recordReferralOpenAfterLoad(input: {
  entry: ReferralOpenEntry | null;
  preview: boolean;
}): Promise<boolean> {
  const storage =
    typeof window === "undefined"
      ? null
      : {
          getItem: (key: string) => window.sessionStorage.getItem(key),
          setItem: (key: string, value: string) => window.sessionStorage.setItem(key, value),
        };
  return recordReferralOpenOnce({
    entry: input.entry,
    preview: input.preview || previewFromLocation(),
    storage,
    record: async (entry) => {
      try {
        return await recordPublicReferralOpen({
          data: {
            agentStaffId: entry.agentStaffId,
            entityType: entry.entityType,
            listingNo: entry.entityType === "listing" ? entry.listingNo : null,
          },
        });
      } catch {
        return { recorded: false, available: false };
      }
    },
  });
}
