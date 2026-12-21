// These controlled read outcomes are presentation evidence only, never Auth/ACL evidence.
export * from "./synthetic-api";
import * as base from "./synthetic-api";
import { read, scenario } from "./read-control";
import type {
  SalesResultsData,
  ShareResultsData,
  ShareResultsPeriod,
  ShareResultOutcome,
} from "../../../src/lib/admin/share-results";
import {
  summarizeShareAdoptionRows,
  type ShareAdoptionBoardData,
  type ShareAdoptionRow,
} from "../../../src/lib/analytics/share-adoption";
import type { PrivateListingOption } from "../../../src/lib/neon/admin-write-schemas";
import type {
  ManagedPrivateEnquiryRow,
  PrivateEnquiryRevisionRow,
  PrivateFollowUpRow,
} from "../../../src/lib/admin/private-followups";
export const fetchAgentShareLinkContext = read("share-context", async () => {
  const context = await base.fetchAgentShareLinkContext();
  if (scenario.mode !== "share-ready") return context;
  const first = { ...base.agent, name_zh: "Alice", public_slug: "alice" };
  const second = {
    ...first,
    id: "20000000-0000-4000-8000-000000000002",
    name_zh: "Betty",
    public_slug: "betty",
  };
  return context.roles.includes("agent")
    ? { ...context, me: first }
    : { ...context, selectableAgents: [second, first] };
});
const sharedCount = (period?: ShareResultsPeriod) => (period === "all" ? 3 : 2);
const directRow = {
  key: "direct",
  staffId: null,
  name: "直接查詢",
  shareEnquiries: 0,
  viewings: 0,
  closedWon: 0,
};

export const fetchShareResults = read(
  "share-results",
  async ({ data }: { data: { period: ShareResultsPeriod } }): Promise<ShareResultsData> => ({
    period: data.period,
    generatedAt: new Date().toISOString(),
    rows: [
      {
        key: base.ids.staff,
        staffId: base.ids.staff,
        name: "合成同事甲",
        shareEnquiries: sharedCount(data.period),
        viewings: 1,
        closedWon: 0,
      },
      { ...directRow, shareEnquiries: 1 },
    ],
    privateRows: [
      {
        key: base.ids.staff,
        staffId: base.ids.staff,
        name: "合成同事甲",
        privateEnquiries: 2,
        viewings: 1,
        closedWon: 1,
      },
    ],
    usage: {
      activeRecorders: 1,
      recordedEnquiries: 2,
      withNextStep: 1,
      overdueFollowUps: 0,
    },
  }),
  (value) => ({
    ...value,
    rows: [directRow],
    privateRows: [],
    usage: { activeRecorders: 0, recordedEnquiries: 0, withNextStep: 0, overdueFollowUps: 0 },
  }),
);

const shareAdoptionRows: ShareAdoptionRow[] = [
  {
    staffId: base.ids.staff,
    name: "合成同事甲",
    publicSlug: "synthetic-alpha",
    publicPageReady: true,
    newJoiner: false,
    selfShareActions: 4,
    assistedShareActions: 1,
    sessionOpens: 7,
    whatsappClicks: 2,
    phoneClicks: 1,
    verifiedShareEnquiries: 3,
    verifiedViewings: 1,
    verifiedClosedWon: 0,
    privateEnquiries: 3,
    privateWithNextStep: 3,
    overduePrivateFollowUps: 0,
  },
  {
    staffId: base.ids.staffB,
    name: "合成同事乙",
    publicSlug: null,
    publicPageReady: false,
    newJoiner: true,
    selfShareActions: 0,
    assistedShareActions: 0,
    sessionOpens: 0,
    whatsappClicks: 0,
    phoneClicks: 0,
    verifiedShareEnquiries: 0,
    verifiedViewings: 0,
    verifiedClosedWon: 0,
    privateEnquiries: 0,
    privateWithNextStep: 0,
    overduePrivateFollowUps: 0,
  },
  {
    staffId: "20000000-0000-4000-8000-000000000003",
    name: "合成同事丙",
    publicSlug: "synthetic-gamma",
    publicPageReady: true,
    newJoiner: false,
    selfShareActions: 0,
    assistedShareActions: 0,
    sessionOpens: 0,
    whatsappClicks: 0,
    phoneClicks: 0,
    verifiedShareEnquiries: 0,
    verifiedViewings: 0,
    verifiedClosedWon: 0,
    privateEnquiries: 2,
    privateWithNextStep: 1,
    overduePrivateFollowUps: 2,
  },
];

export const fetchShareAdoptionBoard = read(
  "share-adoption",
  async (range: { start: string; end: string }): Promise<ShareAdoptionBoardData> => {
    (
      scenario as typeof scenario & { lastShareAdoptionRange?: { start: string; end: string } }
    ).lastShareAdoptionRange = range;
    const rows = shareAdoptionRows.map((row) => ({ ...row }));
    return {
      range,
      generatedAt: new Date().toISOString(),
      shareEventsAvailable: true,
      referralEventsAvailable: true,
      rows,
      summary: summarizeShareAdoptionRows(rows, {
        shareEventsAvailable: true,
        referralEventsAvailable: true,
      }),
    };
  },
  (value) => ({
    ...value,
    rows: [],
    summary: summarizeShareAdoptionRows([], {
      shareEventsAvailable: value.shareEventsAvailable,
      referralEventsAvailable: value.referralEventsAvailable,
    }),
  }),
);

const personal = {
  week: {
    private: { enquiries: 2, viewings: 1, closedWon: 0, pendingFollowUps: 3 },
    verified: { enquiries: 3, viewings: 1, closedWon: 0 },
    website: {
      shareActions: 4,
      linkOpens: 7,
      whatsappClicks: 2,
      phoneClicks: 1,
      referralAvailable: true,
    },
  },
  month: {
    private: { enquiries: 5, viewings: 3, closedWon: 1, pendingFollowUps: 3 },
    verified: { enquiries: 4, viewings: 2, closedWon: 1 },
    website: {
      shareActions: 12,
      linkOpens: 21,
      whatsappClicks: 6,
      phoneClicks: 2,
      referralAvailable: true,
    },
  },
  all: {
    private: { enquiries: 9, viewings: 6, closedWon: 3, pendingFollowUps: 3 },
    verified: { enquiries: 6, viewings: 4, closedWon: 2 },
    website: {
      shareActions: 31,
      linkOpens: 52,
      whatsappClicks: 14,
      phoneClicks: 5,
      referralAvailable: true,
    },
  },
} as const;
export const fetchMySalesResults = read(
  "my-results",
  async ({ data }: { data: { period: ShareResultsPeriod } }): Promise<SalesResultsData> => ({
    period: data.period,
    generatedAt: new Date().toISOString(),
    private: { ...personal[data.period].private },
    verifiedShare: { ...personal[data.period].verified },
    website: { ...personal[data.period].website },
  }),
  (value) => ({
    ...value,
    private: { enquiries: 0, viewings: 0, closedWon: 0, pendingFollowUps: 0 },
    verifiedShare: { enquiries: 0, viewings: 0, closedWon: 0 },
    website: {
      shareActions: 0,
      linkOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      referralAvailable: true,
    },
  }),
);

function fixturePrivateFollowUps(): PrivateFollowUpRow[] {
  const now = Date.now();
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const base: PrivateFollowUpRow[] = [
    {
      id: "40000000-0000-4000-8000-000000000001",
      name: "合成逾期客戶",
      phone: "85261110001",
      agentName: "合成同事甲",
      stage: "contacted",
      source: "private_whatsapp",
      listingNo: "EP123",
      propertyTitle: "合成深灣花園 高層",
      recorderName: "合成同事甲",
      isReassigned: false,
      version: "2026-10-03T00:00:00.000000Z",
      createdAt: at(-5 * 24 * 60 * 60 * 1000),
      lastTouchedAt: at(-3 * 24 * 60 * 60 * 1000),
      nextFollowUpAt: at(-24 * 60 * 60 * 1000),
      priority: "overdue",
    },
    {
      id: "40000000-0000-4000-8000-000000000002",
      name: "合成未排客戶",
      phone: "61110002",
      agentName: "合成同事甲",
      stage: "new",
      source: "private_whatsapp",
      listingNo: null,
      propertyTitle: null,
      recorderName: "合成同事乙",
      isReassigned: true,
      version: "2026-10-03T00:00:00.000000Z",
      createdAt: at(-6 * 24 * 60 * 60 * 1000),
      lastTouchedAt: at(-4 * 24 * 60 * 60 * 1000),
      nextFollowUpAt: null,
      priority: "unscheduled",
    },
    {
      id: "40000000-0000-4000-8000-000000000003",
      name: "合成已排客戶",
      phone: "61110003",
      agentName: "合成同事甲",
      stage: "contacted",
      source: "private_phone",
      listingNo: "EP555",
      propertyTitle: "合成汀九村屋",
      recorderName: "合成同事甲",
      isReassigned: false,
      version: "2026-10-03T00:00:00.000000Z",
      createdAt: at(-2 * 24 * 60 * 60 * 1000),
      lastTouchedAt: at(-60 * 60 * 1000),
      nextFollowUpAt: at(2 * 24 * 60 * 60 * 1000),
      priority: "scheduled",
    },
  ];
  const fixture = (
    window as unknown as {
      dailyWorkFixture?: {
        acceptedNotes?: { input: Record<string, unknown> }[];
        completedFollowUpLeadIds?: string[];
      };
    }
  ).dailyWorkFixture;
  const notes = fixture?.acceptedNotes ?? [];
  const completedIds = fixture?.completedFollowUpLeadIds ?? [];
  return base.map((row) => {
    const activities = notes.filter((entry) => entry.input.lead_id === row.id);
    if (!activities.length && !completedIds.includes(row.id)) return row;
    const followUpDueTimes = activities
      .filter((entry) => entry.input.activity_type === "follow_up")
      .map((entry) => Date.parse(String(entry.input.due_at ?? "")))
      .filter(Number.isFinite);
    const nextDue = completedIds.includes(row.id)
      ? undefined
      : followUpDueTimes[followUpDueTimes.length - 1];
    return {
      ...row,
      lastTouchedAt: new Date().toISOString(),
      nextFollowUpAt: nextDue === undefined ? null : new Date(nextDue).toISOString(),
      priority:
        nextDue === undefined ? "unscheduled" : nextDue < Date.now() ? "overdue" : "scheduled",
    };
  });
}
export const fetchMyPrivateFollowUps = read(
  "my-followups",
  async () =>
    fixturePrivateFollowUps().sort((left, right) => {
      const priorityOrder = { overdue: 0, unscheduled: 1, scheduled: 2 } as const;
      return (
        priorityOrder[left.priority] - priorityOrder[right.priority] ||
        (left.nextFollowUpAt ?? "").localeCompare(right.nextFollowUpAt ?? "") ||
        left.lastTouchedAt.localeCompare(right.lastTouchedAt) ||
        left.id.localeCompare(right.id)
      );
    }),
  () => [],
);

const privateReviewRecords: ManagedPrivateEnquiryRow[] = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    name: "合成逾期客戶",
    phone: "61110001",
    stage: "contacted",
    source: "private_whatsapp",
    listingNo: "EP123",
    propertyTitle: "合成深灣花園 高層",
    assignedAgentName: "合成同事甲",
    recordedByName: "合成同事甲",
    version: "2026-10-03T00:00:00.000000Z",
    createdAt: "2026-10-03T00:00:00.000Z",
  },
  ...Array.from({ length: 8 }, (_, index): ManagedPrivateEnquiryRow => {
    const ordinal = index + 2;
    return {
      id: `40000000-0000-4000-8000-00000000000${ordinal}`,
      name: `合成私人查詢 ${ordinal}`,
      phone: `6111000${ordinal}`,
      stage: ordinal % 2 === 0 ? "new" : "contacted",
      source: ordinal % 2 === 0 ? "private_phone" : "private_whatsapp",
      listingNo: `EP${100 + ordinal}`,
      propertyTitle: "合成深灣花園 高層",
      assignedAgentName: "合成同事甲",
      recordedByName: "合成同事甲",
      version: "2026-10-03T00:00:00.000000Z",
      createdAt: "2026-10-03T00:00:00.000Z",
    };
  }),
];

const privateReviewRevisions: PrivateEnquiryRevisionRow[] = [
  {
    id: "60000000-0000-4000-8000-000000000001",
    leadId: "40000000-0000-4000-8000-000000000001",
    leadName: "合成逾期客戶",
    leadPhone: "61110001",
    actorName: "合成主管",
    action: "correct",
    before: {
      channel: "whatsapp",
      propertyId: null,
      listingNo: "EP123",
      intent: null,
      stage: null,
    },
    after: {
      channel: "phone",
      propertyId: null,
      listingNo: "EP123",
      intent: null,
      stage: null,
      voided: false,
    },
    reason: "原本用電話聯絡",
    createdAt: "2026-10-02T12:00:00.000Z",
  },
];

export const fetchPrivateEnquiryReview = read(
  "private-review",
  async ({ data }: { data?: { q?: string } } = {}) => {
    const query = (data?.q ?? "").trim().toLowerCase();
    const digits = query.replace(/[\s()+.-]/g, "");
    const records = query
      ? privateReviewRecords.filter(
          (row) =>
            [row.name, row.phone, row.listingNo, row.propertyTitle]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
              .includes(query) ||
            (digits !== "" && (row.phone ?? "").includes(digits)),
        )
      : privateReviewRecords;
    return {
      requests: [
        {
          id: "50000000-0000-4000-8000-000000000001",
          kind: "handoff" as const,
          requesterName: "合成同事乙",
          leadId: "40000000-0000-4000-8000-000000000001",
          leadName: "合成逾期客戶",
          leadPhone: "61110001",
          currentOwnerName: "合成同事甲",
          currentSource: "private_whatsapp",
          currentListingNo: "EP123",
          currentPropertyTitle: "合成深灣花園 高層",
          requestedChannel: null,
          requestedListingNo: null,
          requestedPropertyTitle: null,
          reason: null,
          createdAt: "2026-10-03T00:00:00.000Z",
        },
      ],
      records,
      revisions: privateReviewRevisions,
    };
  },
  () => ({ requests: [], records: [], revisions: [] }),
);

const listingOptions: PrivateListingOption[] = [
  {
    publicListingNo: "EP123",
    title: "合成深灣花園 高層",
    estateName: "合成深灣花園",
    dealType: "sale",
  },
  {
    publicListingNo: "EP123",
    title: "合成深灣花園 高層",
    estateName: "合成深灣花園",
    dealType: "rent",
  },
  {
    publicListingNo: "EP555",
    title: "合成汀九村屋",
    estateName: "合成汀九村",
    dealType: "sale",
  },
];
export async function searchPrivateListingOptions({
  data,
}: {
  data: { query: string };
}): Promise<PrivateListingOption[]> {
  const term = data.query.trim().toLowerCase();
  if (!term) return [];
  return listingOptions
    .filter((option) =>
      [option.publicListingNo, option.title, option.estateName ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    )
    .slice(0, 8);
}

type LayoutPageInput = Parameters<typeof base.fetchAdminPage>[0] & {
  data: {
    share?: string;
    privateRecorder?: string;
    outcome?: ShareResultOutcome;
    period?: ShareResultsPeriod;
  };
};
export const fetchAdminPage = read(
  "page",
  async (input: LayoutPageInput) => {
    const result = await base.fetchAdminPage(input);
    const { resource, share, privateRecorder, outcome, period } = input.data;
    if (resource === "leads" && scenario.mode === "lead-sources") {
      return {
        ...result,
        rows: result.rows.map((row, index) => ({
          ...row,
          source: index === 0 ? "private_whatsapp" : "private_phone",
        })),
      };
    }
    if (resource !== "leads" || (!share && !privateRecorder)) return result;
    const rows = result.rows.filter((_, index) => {
      if (privateRecorder)
        return (
          privateRecorder === base.ids.staff &&
          (index === 4 || (index === 5 && outcome === "share"))
        );
      if (outcome === "won") return false;
      if (share === "direct") return outcome === "share" && index === 3;
      return share === base.ids.staff && index < (outcome === "viewing" ? 1 : sharedCount(period));
    });
    return { ...result, rows, total: rows.length };
  },
  (value) => ({
    ...value,
    rows: [],
    total: 0,
    nextCursor: null,
  }),
);
export const fetchAdminEstateFaqs = read("estate-faqs", base.fetchAdminEstateFaqs);
export const fetchAdminCms = read("cms", base.fetchAdminCms, (value) => ({
  ...value,
  estates: [],
  articles: [],
  faqs: [],
  videos: [],
  media: [],
}));
export const fetchAdminAgentProfiles = read(
  "agent-profiles",
  base.fetchAdminAgentProfiles,
  () => [],
);
export const fetchAdminAgentProfile = read("agent-profile", base.fetchAdminAgentProfile);
export const fetchAdminAgentEditorContext = read(
  "agent-context",
  base.fetchAdminAgentEditorContext,
);
export const fetchAdminAgents = read("agents", base.fetchAdminAgents);
export const fetchAdminEstateOptions = read("estate-options", base.fetchAdminEstateOptions);
export const fetchAdminTransactionsFiltered = read(
  "transactions",
  base.fetchAdminTransactionsFiltered,
  () => [],
);
export const fetchAdminTransaction = read("transaction", base.fetchAdminTransaction);
export const fetchAdminCrmSegments = read("segments", base.fetchAdminCrmSegments, () => []);
export const fetchAdminCampaigns = read("campaigns", base.fetchAdminCampaigns, () => []);
export const fetchAdminBlastOptions = read("campaign-options", base.fetchAdminBlastOptions);
export const getAdminTeamMember = read("team-member", base.getAdminTeamMember);
export const listAdminTeam = read("team", base.listAdminTeam, (value) => ({
  ...value,
  members: [],
  counts: { active: 0, invited: 0, suspended: 0, attention: 0 },
  nextCursor: null,
}));
export async function fetchAdminAttentionCounts() {
  const counts = await base.fetchAdminAttentionCounts();
  return scenario.mode === "due-today" ? { ...counts, todayFollowups: 2 } : counts;
}

export async function fetchAdminDailyTasks() {
  const tasks = await base.fetchAdminDailyTasks();
  if (scenario.mode !== "due-today") return tasks;
  return {
    ...tasks,
    priority: [
      {
        kind: "follow_up",
        id: "60000000-0000-4000-8000-000000000003",
        leadId: "40000000-0000-4000-8000-000000000001",
        title: "合成到期查詢",
        waitingSince: "2026-12-21T02:00:00.000Z",
        bucket: "urgent",
        detail: "今日跟進：致電確認",
      },
      {
        kind: "follow_up",
        id: "60000000-0000-4000-8000-000000000004",
        leadId: "40000000-0000-4000-8000-000000000002",
        title: "合成即將到期查詢",
        waitingSince: "2026-12-21T04:00:00.000Z",
        bucket: "urgent",
        detail: "今日跟進：確認睇樓時間",
      },
      ...tasks.priority,
    ],
    backlog: [
      {
        kind: "conversation",
        id: base.ids.b,
        title: "合成舊對話",
        waitingSince: "2026-12-19T03:00:00.000Z",
        bucket: "backlog",
      },
    ],
    backlogTotal: 1,
    checkedAt: "2026-12-21T03:00:00.000Z",
  };
}

export const fetchAdminOverview = read("overview", base.fetchAdminOverview, (value) => ({
  ...value,
  publicProperties: 0,
  publicOffers: 0,
  openLeads: 0,
  openConversations: 0,
  contacts: 0,
  pendingPrivateRequests: 0,
  myPrivateFollowUps: value.myPrivateFollowUps ? { open: 0, unscheduled: 0, overdue: 0 } : null,
}));
export const fetchCommandCenter = read("command-center", base.fetchCommandCenter, (value) => ({
  ...value,
  rows: [],
  kpis: { hot: 0, overdue: 0, unassigned: 0, handoffs: 0, whatsapp_blocked: 0 },
}));

export const fetchAdminDistrictOptions = read("district-options", base.fetchAdminDistrictOptions);
