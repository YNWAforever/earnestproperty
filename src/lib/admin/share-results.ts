import { ADMIN_TERMS, LEAD_STAGE_LABELS } from "./glossary.ts";

export const SHARE_RESULTS_PERIODS = ["week", "month", "all"] as const;
export type ShareResultsPeriod = (typeof SHARE_RESULTS_PERIODS)[number];

export const SHARE_RESULT_OUTCOMES = ["share", "viewing", "won"] as const;
export type ShareResultOutcome = (typeof SHARE_RESULT_OUTCOMES)[number];

export const SHARE_RESULTS_PERIOD_LABELS: Record<ShareResultsPeriod, string> = {
  week: ADMIN_TERMS.periodWeek,
  month: ADMIN_TERMS.periodMonth,
  all: ADMIN_TERMS.periodAll,
};

export const SHARE_RESULT_LABELS: Record<ShareResultOutcome, string> = {
  share: ADMIN_TERMS.shareEnquiries,
  viewing: LEAD_STAGE_LABELS.viewing,
  won: LEAD_STAGE_LABELS.closed_won,
};

export const DIRECT_SHARE_ROW_KEY = "direct";
const UNKNOWN_STAFF_NAME = "代理";

export type ShareResultRow = {
  key: string;
  staffId: string | null;
  name: string;
  shareEnquiries: number;
  viewings: number;
  closedWon: number;
};

export type PrivateResultRow = Omit<ShareResultRow, "shareEnquiries"> & {
  privateEnquiries: number;
};

export type ShareResultsData = {
  period: ShareResultsPeriod;
  generatedAt: string;
  rows: ShareResultRow[];
  privateRows: PrivateResultRow[];
  usage: PrivateUsageSummary;
};

/** Aggregated adoption proxies; only system-recorded private enquiries are observable. */
export type PrivateUsageSummary = {
  activeRecorders: number;
  recordedEnquiries: number;
  withNextStep: number;
  overdueFollowUps: number;
};

export type SalesResultsData = {
  period: ShareResultsPeriod;
  generatedAt: string;
  /** Self-reported private enquiries, credited to the original recorder. Pending is current workload. */
  private: {
    enquiries: number;
    viewings: number;
    closedWon: number;
    pendingFollowUps: number;
  };
  /** System-verified share attribution only; never includes manually recorded private enquiries. */
  verifiedShare: {
    enquiries: number;
    viewings: number;
    closedWon: number;
  };
  /** Aggregate actions on this Sales's personal website; separate from attributed leads. */
  website: {
    shareActions: number;
    linkOpens: number | null;
    whatsappClicks: number | null;
    phoneClicks: number | null;
    referralAvailable: boolean;
  };
};

export function isShareResultsPeriod(value: unknown): value is ShareResultsPeriod {
  return typeof value === "string" && (SHARE_RESULTS_PERIODS as readonly string[]).includes(value);
}

export function isShareResultOutcome(value: unknown): value is ShareResultOutcome {
  return typeof value === "string" && (SHARE_RESULT_OUTCOMES as readonly string[]).includes(value);
}

export function isShareResultKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value === DIRECT_SHARE_ROW_KEY ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
  );
}

function staffResults(rows: readonly ShareResultRow[]) {
  return rows
    .filter((row) => row.staffId !== null)
    .map((row) => ({ ...row, name: row.name.trim() || UNKNOWN_STAFF_NAME }))
    .filter((row) => row.shareEnquiries > 0 || row.viewings > 0 || row.closedWon > 0)
    .sort(
      (left, right) =>
        right.shareEnquiries - left.shareEnquiries ||
        left.name.localeCompare(right.name, "zh-HK") ||
        left.key.localeCompare(right.key),
    );
}

export function normalizePrivateResultsRows(rows: readonly ShareResultRow[]): PrivateResultRow[] {
  return staffResults(rows).map(({ shareEnquiries, ...row }) => ({
    ...row,
    privateEnquiries: shareEnquiries,
  }));
}

export function normalizeShareResultsRows(rows: readonly ShareResultRow[]): ShareResultRow[] {
  const direct = rows.find((row) => row.staffId === null);
  return [
    ...staffResults(rows),
    {
      key: DIRECT_SHARE_ROW_KEY,
      staffId: null,
      name: ADMIN_TERMS.directEnquiries,
      shareEnquiries: direct?.shareEnquiries ?? 0,
      viewings: direct?.viewings ?? 0,
      closedWon: direct?.closedWon ?? 0,
    },
  ];
}

export function shareResultSearch(
  row: ShareResultRow | PrivateResultRow,
  outcome: ShareResultOutcome,
  period: ShareResultsPeriod,
) {
  return "privateEnquiries" in row
    ? { privateRecorder: row.key, outcome, period }
    : { share: row.key, outcome, period };
}
