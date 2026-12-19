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
import type { PrivateListingOption } from "../../../src/lib/neon/admin-write-schemas";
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
  }),
  (value) => ({ ...value, rows: [directRow], privateRows: [] }),
);

const personal = {
  week: {
    private: { enquiries: 2, viewings: 1, closedWon: 0, pendingFollowUps: 2 },
    verified: { enquiries: 3, viewings: 1, closedWon: 0 },
  },
  month: {
    private: { enquiries: 5, viewings: 3, closedWon: 1, pendingFollowUps: 2 },
    verified: { enquiries: 4, viewings: 2, closedWon: 1 },
  },
  all: {
    private: { enquiries: 9, viewings: 6, closedWon: 3, pendingFollowUps: 2 },
    verified: { enquiries: 6, viewings: 4, closedWon: 2 },
  },
} as const;
export const fetchMySalesResults = read(
  "my-results",
  async ({ data }: { data: { period: ShareResultsPeriod } }): Promise<SalesResultsData> => ({
    period: data.period,
    generatedAt: new Date().toISOString(),
    private: { ...personal[data.period].private },
    verifiedShare: { ...personal[data.period].verified },
  }),
  (value) => ({
    ...value,
    private: { enquiries: 0, viewings: 0, closedWon: 0, pendingFollowUps: 0 },
    verifiedShare: { enquiries: 0, viewings: 0, closedWon: 0 },
  }),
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
export const fetchAdminOverview = read("overview", base.fetchAdminOverview, (value) => ({
  ...value,
  publicProperties: 0,
  publicOffers: 0,
  openLeads: 0,
  openConversations: 0,
  contacts: 0,
}));
export const fetchCommandCenter = read("command-center", base.fetchCommandCenter, (value) => ({
  ...value,
  rows: [],
  kpis: { hot: 0, overdue: 0, unassigned: 0, handoffs: 0, whatsapp_blocked: 0 },
}));

export const fetchAdminDistrictOptions = read("district-options", base.fetchAdminDistrictOptions);
