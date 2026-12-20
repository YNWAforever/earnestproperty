import { recordPublicReferralClick } from "@/lib/public-referral";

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
