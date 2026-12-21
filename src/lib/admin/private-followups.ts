import type { LeadStage } from "./glossary.ts";

export const PRIVATE_FOLLOWUP_PRIORITIES = ["overdue", "unscheduled", "scheduled"] as const;
export type PrivateFollowUpPriority = (typeof PRIVATE_FOLLOWUP_PRIORITIES)[number];

export const PRIVATE_FOLLOWUP_PRIORITY_LABELS: Record<PrivateFollowUpPriority, string> = {
  overdue: "跟進已逾期",
  unscheduled: "未設定下一步",
  scheduled: "已排跟進",
};

export const PRIVATE_VOID_REASONS = [
  "duplicate_or_wrong_customer",
  "wrong_channel",
  "wrong_listing",
  "test_internal",
  "other",
] as const;
export type PrivateVoidReason = (typeof PRIVATE_VOID_REASONS)[number];
export const PRIVATE_VOID_REASON_LABELS: Record<PrivateVoidReason, string> = {
  duplicate_or_wrong_customer: "重複／錯客戶",
  wrong_channel: "錯誤渠道",
  wrong_listing: "錯誤樓盤",
  test_internal: "測試／內部",
  other: "其他",
};

export type PrivateEnquiryRequestKind = "handoff" | "correction";
export type PrivateEnquiryRequestStatus = "pending" | "approved" | "declined" | "superseded";

export type PrivateEnquiryRequestRow = {
  id: string;
  kind: PrivateEnquiryRequestKind;
  requesterName: string;
  leadId: string;
  leadName: string | null;
  leadPhone: string | null;
  currentOwnerName: string;
  currentSource: string;
  currentListingNo: string | null;
  currentPropertyTitle: string | null;
  requestedChannel: "whatsapp" | "phone" | null;
  requestedListingNo: string | null;
  requestedPropertyTitle: string | null;
  reason: string | null;
  createdAt: string;
};

export type ManagedPrivateEnquiryRow = {
  id: string;
  name: string | null;
  phone: string | null;
  stage: LeadStage;
  source: string;
  listingNo: string | null;
  propertyTitle: string | null;
  assignedAgentName: string;
  recordedByName: string;
  version: string;
  createdAt: string;
};

export type MyPrivateRequestRow = {
  id: string;
  kind: PrivateEnquiryRequestKind;
  status: PrivateEnquiryRequestStatus;
  leadId: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export type PrivateEnquiryRevisionSide = {
  channel: "whatsapp" | "phone" | null;
  propertyId: string | null;
  listingNo: string | null;
  intent: string | null;
  stage: string | null;
};

export type PrivateEnquiryRevisionRow = {
  id: string;
  leadId: string;
  leadName: string | null;
  leadPhone: string | null;
  actorName: string;
  action: "correct" | "void";
  before: PrivateEnquiryRevisionSide;
  after: PrivateEnquiryRevisionSide & { voided: boolean };
  reason: string;
  createdAt: string;
};

export type PrivateEnquiryReviewData = {
  requests: PrivateEnquiryRequestRow[];
  records: ManagedPrivateEnquiryRow[];
  revisions: PrivateEnquiryRevisionRow[];
};

/** Own, currently assigned and still-open private enquiry. Never a colleague ranking. */
export type PrivateFollowUpRow = {
  id: string;
  name: string | null;
  phone: string | null;
  /** Current assignee's display name, used to sign the prepared WhatsApp message. */
  agentName: string;
  stage: LeadStage;
  source: string;
  listingNo: string | null;
  propertyTitle: string | null;
  recorderName: string;
  isReassigned: boolean;
  version: string;
  createdAt: string;
  lastTouchedAt: string;
  nextFollowUpAt: string | null;
  priority: PrivateFollowUpPriority;
};

export type PrivateFollowUpCompleteResult =
  | { ok: true; completed: number }
  | { ok: false; error: "NOT_ELIGIBLE" };

export type PrivateFollowUpScheduleResult =
  | {
      ok: true;
      activityId: string;
      dueAt: string;
      completed: number;
      alreadyScheduled: boolean;
    }
  | { ok: false; error: "DUE_IN_PAST" | "NOT_ELIGIBLE" };

export function nextStepRateLabel(withNextStep: number, recordedEnquiries: number) {
  if (
    !Number.isFinite(withNextStep) ||
    !Number.isFinite(recordedEnquiries) ||
    recordedEnquiries <= 0
  )
    return "—";
  return `${Math.round((withNextStep / recordedEnquiries) * 100)}%`;
}
