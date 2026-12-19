import type { LeadStage } from "./glossary.ts";

export const PRIVATE_FOLLOWUP_PRIORITIES = ["overdue", "unscheduled", "scheduled"] as const;
export type PrivateFollowUpPriority = (typeof PRIVATE_FOLLOWUP_PRIORITIES)[number];

export const PRIVATE_FOLLOWUP_PRIORITY_LABELS: Record<PrivateFollowUpPriority, string> = {
  overdue: "跟進已逾期",
  unscheduled: "未設定下一步",
  scheduled: "已排跟進",
};

/** Own, currently assigned and still-open private enquiry. Never a colleague ranking. */
export type PrivateFollowUpRow = {
  id: string;
  name: string | null;
  phone: string | null;
  stage: LeadStage;
  source: string;
  listingNo: string | null;
  propertyTitle: string | null;
  recorderName: string;
  isReassigned: boolean;
  createdAt: string;
  lastTouchedAt: string;
  nextFollowUpAt: string | null;
  priority: PrivateFollowUpPriority;
};

export function nextStepRateLabel(withNextStep: number, recordedEnquiries: number) {
  if (
    !Number.isFinite(withNextStep) ||
    !Number.isFinite(recordedEnquiries) ||
    recordedEnquiries <= 0
  )
    return "—";
  return `${Math.round((withNextStep / recordedEnquiries) * 100)}%`;
}
