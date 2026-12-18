export const FOLLOW_UP_ACTIONS = [
  "phone",
  "external_whatsapp",
  "viewing",
  "later",
  "manager_help",
  "not_needed",
] as const;

export type FollowUpAction = (typeof FOLLOW_UP_ACTIONS)[number];

export const FOLLOW_UP_ACTION_LABELS: Record<FollowUpAction, string> = {
  phone: "已電話聯絡",
  external_whatsapp: "已另行 WhatsApp",
  viewing: "已約睇樓",
  later: "稍後跟進",
  manager_help: "需要主管協助",
  not_needed: "暫無需要",
};

const ACK_REASONS = {
  phone: "private_phone",
  external_whatsapp: "private_whatsapp",
  viewing: "viewing",
  later: "later",
  manager_help: "manager_help",
  not_needed: "not_needed",
} as const;

const ACTIVITY_TYPES = {
  phone: "call",
  external_whatsapp: "note",
  viewing: "viewing",
  later: "follow_up",
  manager_help: "task",
  not_needed: "note",
} as const;

export function isFollowUpAction(value: unknown): value is FollowUpAction {
  return typeof value === "string" && (FOLLOW_UP_ACTIONS as readonly string[]).includes(value);
}

export function followUpWrite(action: FollowUpAction, reason: string | null, dueAt: string | null) {
  const trimmed = reason?.trim() || "";
  if ((action === "not_needed" || action === "manager_help") && !trimmed) {
    throw new Error("FOLLOW_UP_REASON_REQUIRED");
  }
  if ((action === "viewing" || action === "later") && !dueAt) {
    throw new Error("FOLLOW_UP_DUE_REQUIRED");
  }
  const completed = action === "phone" || action === "external_whatsapp" || action === "not_needed";
  return {
    acknowledgementReason: ACK_REASONS[action],
    activityType: ACTIVITY_TYPES[action],
    body: trimmed || FOLLOW_UP_ACTION_LABELS[action],
    dueAt: action === "viewing" || action === "later" || action === "manager_help" ? dueAt : null,
    completed,
  };
}
