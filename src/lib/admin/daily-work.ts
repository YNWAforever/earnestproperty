export const DAY_MS = 24 * 60 * 60 * 1000;
export const URGENT_REPLY_MS = 2 * 60 * 60 * 1000;
/** A conversation becomes urgent once less than this much of the 24h reply window remains. */
export const URGENT_WAIT_THRESHOLD_MS = DAY_MS - URGENT_REPLY_MS;

export type DailyTaskKind = "conversation" | "lead" | "handoff" | "follow_up" | "private_request";
export type DailyTaskBucket = "urgent" | "recent" | "backlog";

export const DAILY_TASK_KIND_LABELS: Record<DailyTaskKind, string> = {
  conversation: "待回覆",
  lead: "查詢待跟進",
  handoff: "待接手",
  follow_up: "今日跟進",
  private_request: "私人查詢申請",
};

export const DAILY_TASK_BUCKET_LABELS: Record<DailyTaskBucket, string> = {
  urgent: "即將逾期",
  recent: "24 小時內",
  backlog: "較早積壓（超過 24 小時）",
};

export const INBOX_CONVERSATION_STATUSES = [
  "all",
  "open",
  "pending",
  "closed",
  "unassigned",
  "mine",
  "awaiting",
  "attention",
  "urgent",
  "backlog",
  "handoff",
  "acknowledged",
] as const;

export type InboxConversationStatus = (typeof INBOX_CONVERSATION_STATUSES)[number];

export function isInboxConversationStatus(value: unknown): value is InboxConversationStatus {
  return (
    typeof value === "string" && (INBOX_CONVERSATION_STATUSES as readonly string[]).includes(value)
  );
}

export const INBOX_PRIMARY_FILTERS = [
  { value: "all", label: "全部" },
  { value: "awaiting", label: "待回覆" },
  { value: "mine", label: "我的對話" },
  { value: "handoff", label: "待接手" },
  { value: "backlog", label: "歷史積壓" },
] as const;

export type InboxPrimaryFilter = (typeof INBOX_PRIMARY_FILTERS)[number]["value"];

export function waitingBucket(
  waitingSince: string | Date | null | undefined,
  now: Date = new Date(),
): DailyTaskBucket {
  if (!waitingSince) return "recent";
  const at = waitingSince instanceof Date ? waitingSince.getTime() : Date.parse(waitingSince);
  if (!Number.isFinite(at)) return "recent";
  const waited = Math.max(0, now.getTime() - at);
  if (waited >= DAY_MS) return "backlog";
  if (waited >= URGENT_WAIT_THRESHOLD_MS) return "urgent";
  return "recent";
}

/** Order active work by what needs a human first: closing reply windows, due follow-ups, manager exceptions, handoffs, leads. */
export function compareDailyTasks<
  T extends { kind: DailyTaskKind; bucket: DailyTaskBucket; waitingSince: string; id: string },
>(a: T, b: T): number {
  const bucketRank = (task: T) => (task.bucket === "urgent" ? 0 : task.bucket === "recent" ? 1 : 2);
  if (bucketRank(a) !== bucketRank(b)) return bucketRank(a) - bucketRank(b);
  const priorityRank = (task: T) =>
    task.kind === "conversation"
      ? task.bucket === "urgent"
        ? 0
        : 3
      : task.kind === "follow_up"
        ? 1
        : task.kind === "private_request"
          ? 2
          : task.kind === "handoff"
            ? 4
            : 5;
  if (priorityRank(a) !== priorityRank(b)) return priorityRank(a) - priorityRank(b);
  const at = Date.parse(a.waitingSince);
  const bt = Date.parse(b.waitingSince);
  if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return at - bt;
  if (Number.isFinite(at) !== Number.isFinite(bt)) return Number.isFinite(at) ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
