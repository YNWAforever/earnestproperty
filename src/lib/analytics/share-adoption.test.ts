import { describe, expect, test } from "bun:test";

import {
  filterShareAdoptionRows,
  parseShareAdoptionRangeSearch,
  resolveShareAdoptionRange,
  rowHasObservedActivity,
  rowMatchesShareAdoptionFilter,
  summarizeShareAdoptionRows,
  type ShareAdoptionAvailability,
  type ShareAdoptionRow,
} from "./share-adoption";

const AVAILABLE: ShareAdoptionAvailability = {
  shareEventsAvailable: true,
  referralEventsAvailable: true,
};

const UNAVAILABLE: ShareAdoptionAvailability = {
  shareEventsAvailable: false,
  referralEventsAvailable: false,
};

function row(overrides: Partial<ShareAdoptionRow> = {}): ShareAdoptionRow {
  return {
    staffId: "11111111-1111-4111-8111-111111111111",
    name: "合成甲",
    publicSlug: "alpha",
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
    privateEnquiries: 0,
    privateWithNextStep: 0,
    overduePrivateFollowUps: 0,
    ...overrides,
  };
}

const SALES_A = row({
  selfShareActions: 2,
  assistedShareActions: 1,
  sessionOpens: 3,
  whatsappClicks: 1,
  phoneClicks: 2,
  verifiedShareEnquiries: 2,
  verifiedViewings: 1,
  verifiedClosedWon: 1,
  privateEnquiries: 3,
  privateWithNextStep: 3,
});
const SALES_B = row({
  staffId: "22222222-2222-4222-8222-222222222222",
  name: "合成乙",
  publicSlug: null,
  publicPageReady: false,
  newJoiner: true,
});
const SALES_C = row({
  staffId: "33333333-3333-4333-8333-333333333333",
  name: "合成丙",
  publicSlug: "gamma",
  privateEnquiries: 2,
  privateWithNextStep: 1,
  overduePrivateFollowUps: 2,
});

describe("share adoption summary", () => {
  test("keeps team coverage, system signals, verified outcomes and private self-reports distinct", () => {
    expect(summarizeShareAdoptionRows([SALES_A, SALES_B, SALES_C], AVAILABLE)).toEqual({
      eligibleSales: 3,
      publicPageReady: 2,
      needsSetup: 1,
      selfShareObserved: 1,
      assistedShareObserved: 1,
      sessionOpenObserved: 1,
      contactClickObserved: 1,
      verifiedShareEnquiries: 2,
      verifiedViewings: 1,
      verifiedClosedWon: 1,
      privateRecorders: 2,
      privateEnquiries: 5,
      privateWithNextStep: 4,
      overduePrivateFollowUps: 2,
    });
  });

  test("missing telemetry is unavailable rather than a zero-adoption judgement", () => {
    const summary = summarizeShareAdoptionRows([SALES_A, SALES_B, SALES_C], UNAVAILABLE);
    expect(summary).toMatchObject({
      selfShareObserved: null,
      assistedShareObserved: null,
      sessionOpenObserved: null,
      contactClickObserved: null,
      verifiedShareEnquiries: 2,
      privateEnquiries: 5,
    });
    expect(rowMatchesShareAdoptionFilter(SALES_B, "no-observed-activity", UNAVAILABLE)).toBe(false);
  });

  test("invalid aggregate counts fail closed", () => {
    expect(() =>
      summarizeShareAdoptionRows(
        [row({ selfShareActions: -1, sessionOpens: 0, whatsappClicks: 0, phoneClicks: 0 })],
        AVAILABLE,
      ),
    ).toThrow("INVALID_SHARE_ADOPTION_AGGREGATE");
  });
});

describe("share adoption follow-up filters", () => {
  test("only rows with an observed period record count as seen", () => {
    expect(rowHasObservedActivity(SALES_A)).toBe(true);
    expect(rowHasObservedActivity(SALES_B)).toBe(false);
    expect(rowHasObservedActivity(SALES_C)).toBe(true);
  });

  test("filters provide coaching prompts without inferring unrecorded private work", () => {
    const names = (
      filter: Parameters<typeof filterShareAdoptionRows>[1]["filter"],
      query = "",
      availability = AVAILABLE,
    ) =>
      filterShareAdoptionRows([SALES_A, SALES_B, SALES_C], {
        query,
        filter,
        availability,
      }).map((item) => item.name);

    expect(names("all")).toEqual(["合成甲", "合成乙", "合成丙"]);
    expect(names("needs-setup")).toEqual(["合成乙"]);
    expect(names("no-observed-activity")).toEqual(["合成乙"]);
    expect(names("private-no-next-step")).toEqual(["合成丙"]);
    expect(names("private-overdue")).toEqual(["合成丙"]);
    expect(names("all", "乙")).toEqual(["合成乙"]);
    expect(names("all", "GAMMA")).toEqual(["合成丙"]);
    expect(names("no-observed-activity", "", UNAVAILABLE)).toEqual([]);
  });
});

describe("share adoption date range", () => {
  test("URL search keeps only a valid inclusive range of at most 90 days", () => {
    expect(parseShareAdoptionRangeSearch({ start: "2026-12-01", end: "2026-12-15" })).toEqual({
      start: "2026-12-01",
      end: "2026-12-15",
    });
    for (const invalid of [
      { start: "2026-12-15", end: "2026-12-01" },
      { start: "2026-01-01", end: "2026-12-15" },
      { start: "not-a-date", end: "2026-12-15" },
      { start: "2026-12-01" },
    ])
      expect(parseShareAdoptionRangeSearch(invalid)).toEqual({});
  });

  test("defaults to the latest 30 Hong Kong calendar days when search is absent or invalid", () => {
    const now = new Date("2026-12-20T16:30:00.000Z");
    expect(resolveShareAdoptionRange({}, now)).toEqual({
      start: "2026-11-22",
      end: "2026-12-21",
    });
    expect(resolveShareAdoptionRange({ start: "bad", end: "bad" }, now)).toEqual({
      start: "2026-11-22",
      end: "2026-12-21",
    });
    expect(resolveShareAdoptionRange({ start: "2026-12-01", end: "2026-12-15" }, now)).toEqual({
      start: "2026-12-01",
      end: "2026-12-15",
    });
  });
});
