import {
  defaultAnalyticsDateRange,
  parseAnalyticsDateRange,
  type AnalyticsDateRange,
} from "./reporting.ts";

export const SHARE_ADOPTION_FILTERS = [
  "all",
  "needs-setup",
  "no-observed-activity",
  "private-no-next-step",
  "private-overdue",
] as const;
export type ShareAdoptionFilter = (typeof SHARE_ADOPTION_FILTERS)[number];

export const SHARE_ADOPTION_FILTER_LABELS: Record<ShareAdoptionFilter, string> = {
  all: "全部",
  "needs-setup": "未設定公開頁",
  "no-observed-activity": "期內未見系統紀錄",
  "private-no-next-step": "私人查詢未排下一步",
  "private-overdue": "逾期私人跟進",
};

export type ShareAdoptionAvailability = {
  shareEventsAvailable: boolean;
  referralEventsAvailable: boolean;
};

export type ShareAdoptionRow = {
  staffId: string;
  name: string;
  publicSlug: string | null;
  publicPageReady: boolean;
  newJoiner: boolean;
  selfShareActions: number | null;
  assistedShareActions: number | null;
  sessionOpens: number | null;
  whatsappClicks: number | null;
  phoneClicks: number | null;
  verifiedShareEnquiries: number;
  verifiedViewings: number;
  verifiedClosedWon: number;
  privateEnquiries: number;
  privateWithNextStep: number;
  overduePrivateFollowUps: number;
};

export type ShareAdoptionSummary = {
  eligibleSales: number;
  publicPageReady: number;
  needsSetup: number;
  selfShareObserved: number | null;
  assistedShareObserved: number | null;
  sessionOpenObserved: number | null;
  contactClickObserved: number | null;
  verifiedShareEnquiries: number;
  verifiedViewings: number;
  verifiedClosedWon: number;
  privateRecorders: number;
  privateEnquiries: number;
  privateWithNextStep: number;
  overduePrivateFollowUps: number;
};

export type ShareAdoptionBoardData = {
  range: AnalyticsDateRange;
  generatedAt: string;
  shareEventsAvailable: boolean;
  referralEventsAvailable: boolean;
  rows: ShareAdoptionRow[];
  summary: ShareAdoptionSummary;
};

const MAX_COUNT = 1e9;

function aggregateCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_COUNT)
    throw new Error("INVALID_SHARE_ADOPTION_AGGREGATE");
  return value;
}

function observedCount(value: number | null, available: boolean): number {
  return available ? aggregateCount(value) : 0;
}

function observedPeople(
  rows: readonly ShareAdoptionRow[],
  available: boolean,
  matches: (row: ShareAdoptionRow) => boolean,
) {
  return available ? rows.filter(matches).length : null;
}

export function rowHasObservedActivity(row: ShareAdoptionRow): boolean {
  return (
    (row.selfShareActions ?? 0) +
      (row.assistedShareActions ?? 0) +
      (row.sessionOpens ?? 0) +
      (row.whatsappClicks ?? 0) +
      (row.phoneClicks ?? 0) +
      row.verifiedShareEnquiries +
      row.verifiedViewings +
      row.verifiedClosedWon +
      row.privateEnquiries >
    0
  );
}

export function rowMatchesShareAdoptionFilter(
  row: ShareAdoptionRow,
  filter: ShareAdoptionFilter,
  availability: ShareAdoptionAvailability,
) {
  switch (filter) {
    case "all":
      return true;
    case "needs-setup":
      return !row.publicPageReady;
    case "no-observed-activity":
      return (
        availability.shareEventsAvailable &&
        availability.referralEventsAvailable &&
        !rowHasObservedActivity(row)
      );
    case "private-no-next-step":
      return row.privateEnquiries > 0 && row.privateWithNextStep < row.privateEnquiries;
    case "private-overdue":
      return row.overduePrivateFollowUps > 0;
  }
}

export function filterShareAdoptionRows(
  rows: readonly ShareAdoptionRow[],
  input: {
    query?: string;
    filter?: ShareAdoptionFilter;
    availability: ShareAdoptionAvailability;
  },
): ShareAdoptionRow[] {
  const query = (input.query ?? "").trim().toLowerCase();
  const filter = input.filter ?? "all";
  return rows.filter((row) => {
    if (!rowMatchesShareAdoptionFilter(row, filter, input.availability)) return false;
    if (!query) return true;
    return `${row.name}\n${row.publicSlug ?? ""}`.toLowerCase().includes(query);
  });
}

export function summarizeShareAdoptionRows(
  rows: readonly ShareAdoptionRow[],
  availability: ShareAdoptionAvailability,
): ShareAdoptionSummary {
  const shareAvailable = availability.shareEventsAvailable === true;
  const referralAvailable = availability.referralEventsAvailable === true;
  let publicPageReady = 0;
  let verifiedShareEnquiries = 0;
  let verifiedViewings = 0;
  let verifiedClosedWon = 0;
  let privateRecorders = 0;
  let privateEnquiries = 0;
  let privateWithNextStep = 0;
  let overduePrivateFollowUps = 0;

  for (const row of rows) {
    observedCount(row.selfShareActions, shareAvailable);
    observedCount(row.assistedShareActions, shareAvailable);
    observedCount(row.sessionOpens, referralAvailable);
    observedCount(row.whatsappClicks, referralAvailable);
    observedCount(row.phoneClicks, referralAvailable);
    const recorded = aggregateCount(row.privateEnquiries);
    const nextStep = aggregateCount(row.privateWithNextStep);
    if (nextStep > recorded) throw new Error("INVALID_SHARE_ADOPTION_AGGREGATE");
    if (row.publicPageReady) publicPageReady += 1;
    verifiedShareEnquiries += aggregateCount(row.verifiedShareEnquiries);
    verifiedViewings += aggregateCount(row.verifiedViewings);
    verifiedClosedWon += aggregateCount(row.verifiedClosedWon);
    if (recorded > 0) privateRecorders += 1;
    privateEnquiries += recorded;
    privateWithNextStep += nextStep;
    overduePrivateFollowUps += aggregateCount(row.overduePrivateFollowUps);
  }

  return {
    eligibleSales: rows.length,
    publicPageReady,
    needsSetup: rows.length - publicPageReady,
    selfShareObserved: observedPeople(
      rows,
      shareAvailable,
      (row) => aggregateCount(row.selfShareActions) > 0,
    ),
    assistedShareObserved: observedPeople(
      rows,
      shareAvailable,
      (row) => aggregateCount(row.assistedShareActions) > 0,
    ),
    sessionOpenObserved: observedPeople(
      rows,
      referralAvailable,
      (row) => aggregateCount(row.sessionOpens) > 0,
    ),
    contactClickObserved: observedPeople(rows, referralAvailable, (row) => {
      return aggregateCount(row.whatsappClicks) + aggregateCount(row.phoneClicks) > 0;
    }),
    verifiedShareEnquiries,
    verifiedViewings,
    verifiedClosedWon,
    privateRecorders,
    privateEnquiries,
    privateWithNextStep,
    overduePrivateFollowUps,
  };
}

export function parseShareAdoptionRangeSearch(search: Record<string, unknown>): {
  start?: string;
  end?: string;
} {
  try {
    const range = parseAnalyticsDateRange({ start: search.start, end: search.end });
    return { start: range.start, end: range.end };
  } catch {
    return {};
  }
}

export function resolveShareAdoptionRange(
  search: Record<string, unknown>,
  now = new Date(),
): AnalyticsDateRange {
  const parsed = parseShareAdoptionRangeSearch(search);
  return parsed.start && parsed.end
    ? { start: parsed.start, end: parsed.end }
    : defaultAnalyticsDateRange(now);
}
