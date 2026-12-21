import { normalizeShareVia } from "../property-share.js";
import { z } from "zod";

export const SHARE_ENTITY_TYPES = ["listing", "shortlist", "agent_hub"] as const;
export const SHARE_CHANNELS = ["copy", "whatsapp", "native", "poster", "print", "qr"] as const;

export const shareEventInputSchema = z
  .object({
    agentStaffId: z.string().uuid(),
    clientActionId: z.string().uuid(),
    entityType: z.enum(SHARE_ENTITY_TYPES),
    channel: z.enum(SHARE_CHANNELS),
    listingNo: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
      .nullable()
      .optional(),
    itemCount: z.number().int().min(0).max(20),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.entityType === "listing") {
      if (!value.listingNo) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["listingNo"],
          message: "listing entity requires a listing number",
        });
      }
      if (value.itemCount !== 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["itemCount"],
          message: "listing entity has one item",
        });
      }
    } else if (value.listingNo) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["listingNo"],
        message: "listing number only belongs to a listing event",
      });
    }
    if (value.entityType === "shortlist" && value.itemCount < 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["itemCount"],
        message: "shortlist entity requires at least one listing",
      });
    }
    if (value.entityType === "agent_hub" && value.itemCount !== 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["itemCount"],
        message: "agent hub events have no listing item count",
      });
    }
  });

export type ShareEntityType = (typeof SHARE_ENTITY_TYPES)[number];
export type ShareChannel = (typeof SHARE_CHANNELS)[number];
export type ShareEventInput = z.infer<typeof shareEventInputSchema>;
export type ShareActionInput = Omit<ShareEventInput, "clientActionId">;

export type ShareEventTrackingStatus = "recorded" | "duplicate" | "skipped" | "failed";
export type ShareEventFailureReason =
  | "authentication"
  | "forbidden"
  | "auth-unavailable"
  | "validation"
  | "schema"
  | "network"
  | "timeout"
  | "server"
  | "unexpected";

export type ShareEventAttemptResult = {
  status: ShareEventTrackingStatus;
  recorded: boolean;
  available: boolean;
  reason?: ShareEventFailureReason;
};

export type ShareEventTrackingResult = ShareEventAttemptResult & {
  actionId: string | null;
  attempts: number;
};

export function parseShareEventInput(input: unknown): ShareEventInput {
  const parsed = shareEventInputSchema.safeParse(input);
  if (!parsed.success) throw new Response("Invalid share event", { status: 400 });
  return parsed.data;
}

export type ShareAnalyticsAgent = {
  agentId: string | null;
  agentName: string;
  linkOpens: number;
  whatsappClicks: number;
  phoneClicks: number;
  totalShares: number;
  listingShares: number;
  shortlistShares: number;
  hubShares: number;
  copyShares: number;
  whatsappShares: number;
  nativeShares: number;
  posterShares: number;
  printShares: number;
  qrShares: number;
  inquiries: number;
  leads: number;
};

export type ShareAnalyticsSummary = {
  linkOpens: number;
  whatsappClicks: number;
  phoneClicks: number;
  totalShares: number;
  listingShares: number;
  shortlistShares: number;
  hubShares: number;
  copyShares: number;
  whatsappShares: number;
  nativeShares: number;
  posterShares: number;
  printShares: number;
  qrShares: number;
  inquiries: number;
  leads: number;
};

type ChannelOutcome = {
  channel: NonNullable<ReturnType<typeof normalizeShareVia>> | "unknown";
  inquiries: number;
  leads: number;
};

export type ShareAnalyticsReport = {
  range: { start: string; end: string };
  shareEventsAvailable: boolean;
  referralEventsAvailable: boolean;
  channels: ChannelOutcome[];
  agents: ShareAnalyticsAgent[];
  summary: ShareAnalyticsSummary;
};

const MAX_REPORT_ROWS = 100;

function integer(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 1e9) {
    throw new Error("INVALID_SHARE_AGGREGATE");
  }
  return value;
}

function text(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function baseAgent(input: { agentId: string | null; agentName: string }): ShareAnalyticsAgent {
  return {
    agentId: input.agentId,
    agentName: input.agentName,
    linkOpens: 0,
    whatsappClicks: 0,
    phoneClicks: 0,
    totalShares: 0,
    listingShares: 0,
    shortlistShares: 0,
    hubShares: 0,
    copyShares: 0,
    whatsappShares: 0,
    nativeShares: 0,
    posterShares: 0,
    printShares: 0,
    qrShares: 0,
    inquiries: 0,
    leads: 0,
  };
}

export function mergeShareAnalyticsRows(
  shareRows: readonly Record<string, unknown>[],
  outcomeRows: readonly Record<string, unknown>[],
  referralRows: readonly Record<string, unknown>[] = [],
): ShareAnalyticsAgent[] {
  if (
    shareRows.length > MAX_REPORT_ROWS ||
    outcomeRows.length > MAX_REPORT_ROWS ||
    referralRows.length > MAX_REPORT_ROWS
  ) {
    throw new Error("INVALID_SHARE_AGGREGATE");
  }
  const byAgent = new Map<string, ShareAnalyticsAgent>();
  for (const row of shareRows) {
    const agentId = text(row.agent_id, "") || null;
    const key = agentId ?? "__unknown__";
    const existing =
      byAgent.get(key) ?? baseAgent({ agentId, agentName: text(row.agent_name, "未命名代理") });
    existing.totalShares = integer(row.total);
    existing.listingShares = integer(row.listing_shares);
    existing.shortlistShares = integer(row.shortlist_shares);
    existing.hubShares = integer(row.hub_shares);
    existing.copyShares = integer(row.copy_shares);
    existing.whatsappShares = integer(row.whatsapp_shares);
    existing.nativeShares = integer(row.native_shares);
    existing.posterShares = integer(row.poster_shares);
    existing.printShares = integer(row.print_shares);
    existing.qrShares = integer(row.qr_shares);
    byAgent.set(key, existing);
  }
  for (const row of outcomeRows) {
    const agentId = text(row.agent_id, "") || null;
    const key = agentId ?? "__unknown__";
    const existing =
      byAgent.get(key) ?? baseAgent({ agentId, agentName: text(row.agent_name, "未命名代理") });
    existing.inquiries = integer(row.inquiries);
    existing.leads = integer(row.leads);
    byAgent.set(key, existing);
  }
  for (const row of referralRows) {
    const agentId = text(row.agent_id, "") || null;
    const key = agentId ?? "__unknown__";
    const existing =
      byAgent.get(key) ?? baseAgent({ agentId, agentName: text(row.agent_name, "未命名代理") });
    existing.linkOpens = integer(row.link_opens);
    existing.whatsappClicks = integer(row.whatsapp_clicks);
    existing.phoneClicks = integer(row.phone_clicks);
    byAgent.set(key, existing);
  }
  return [...byAgent.values()].sort(
    (left, right) =>
      right.inquiries - left.inquiries ||
      right.leads - left.leads ||
      right.linkOpens - left.linkOpens ||
      right.totalShares - left.totalShares ||
      left.agentName.localeCompare(right.agentName, "zh-HK"),
  );
}

export function mergeChannelOutcomes(rows: readonly Record<string, unknown>[]): ChannelOutcome[] {
  const outcomes = new Map<ChannelOutcome["channel"], ChannelOutcome>();
  for (const row of rows) {
    const channel = normalizeShareVia(row.channel) ?? "unknown";
    const outcome = outcomes.get(channel) ?? { channel, inquiries: 0, leads: 0 };
    outcome.inquiries = integer(outcome.inquiries + integer(row.inquiries));
    outcome.leads = integer(outcome.leads + integer(row.leads));
    outcomes.set(channel, outcome);
  }
  return [...outcomes.values()];
}

export function summarizeShareAnalytics(
  agents: readonly ShareAnalyticsAgent[],
): ShareAnalyticsSummary {
  return agents.reduce(
    (total, agent) => ({
      linkOpens: total.linkOpens + agent.linkOpens,
      whatsappClicks: total.whatsappClicks + agent.whatsappClicks,
      phoneClicks: total.phoneClicks + agent.phoneClicks,
      totalShares: total.totalShares + agent.totalShares,
      listingShares: total.listingShares + agent.listingShares,
      shortlistShares: total.shortlistShares + agent.shortlistShares,
      hubShares: total.hubShares + agent.hubShares,
      copyShares: total.copyShares + agent.copyShares,
      whatsappShares: total.whatsappShares + agent.whatsappShares,
      nativeShares: total.nativeShares + agent.nativeShares,
      posterShares: total.posterShares + agent.posterShares,
      printShares: total.printShares + agent.printShares,
      qrShares: total.qrShares + agent.qrShares,
      inquiries: total.inquiries + agent.inquiries,
      leads: total.leads + agent.leads,
    }),
    {
      linkOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      totalShares: 0,
      listingShares: 0,
      shortlistShares: 0,
      hubShares: 0,
      copyShares: 0,
      whatsappShares: 0,
      nativeShares: 0,
      posterShares: 0,
      printShares: 0,
      qrShares: 0,
      inquiries: 0,
      leads: 0,
    },
  );
}
