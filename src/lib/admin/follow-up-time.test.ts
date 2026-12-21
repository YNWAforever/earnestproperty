import { describe, expect, test } from "bun:test";

import {
  followUpPresetOptions,
  formatHkDateTimeLocalValue,
  formatHkTime,
  parseHkDateTimeLocalValue,
  todayLaterFollowUpAt,
  tomorrowFollowUpAt,
} from "./follow-up-time";

describe("Hong Kong follow-up time helpers", () => {
  test("formats datetime-local values in Hong Kong wall time", () => {
    expect(formatHkDateTimeLocalValue(new Date("2026-12-25T03:15:00.000Z"))).toBe(
      "2026-12-25T11:15",
    );
    expect(formatHkDateTimeLocalValue(new Date("2026-12-31T16:30:00.000Z"))).toBe(
      "2027-01-01T00:30",
    );
    expect(formatHkDateTimeLocalValue(new Date("invalid"))).toBeNull();
  });

  test("parses datetime-local values as Hong Kong time, independent of the device timezone", () => {
    expect(parseHkDateTimeLocalValue("2026-12-25T11:15")?.toISOString()).toBe(
      "2026-12-25T03:15:00.000Z",
    );
    expect(parseHkDateTimeLocalValue("2026-12-31T00:30")?.toISOString()).toBe(
      "2026-12-30T16:30:00.000Z",
    );
    expect(parseHkDateTimeLocalValue("2026-02-30T10:00")).toBeNull();
    expect(parseHkDateTimeLocalValue("2026-12-25")).toBeNull();
    expect(parseHkDateTimeLocalValue("2026-12-25T24:00")).toBeNull();
    expect(parseHkDateTimeLocalValue("not a date")).toBeNull();
  });

  test("today later rounds the two-hour minimum up to the next half hour in Hong Kong", () => {
    const now = new Date("2026-12-22T02:12:00.000Z"); // 10:12 HKT
    expect(todayLaterFollowUpAt(now)?.toISOString()).toBe("2026-12-22T04:30:00.000Z"); // 12:30 HKT
    const onBoundary = new Date("2026-12-22T04:00:00.000Z"); // 12:00 HKT
    expect(todayLaterFollowUpAt(onBoundary)?.toISOString()).toBe("2026-12-22T06:00:00.000Z");
    const acrossUtcDay = new Date("2026-12-22T16:15:00.000Z"); // 00:15 HKT Dec 23
    expect(todayLaterFollowUpAt(acrossUtcDay)?.toISOString()).toBe("2026-12-22T18:30:00.000Z");
  });

  test("today later is unavailable once the two-hour minimum crosses Hong Kong midnight", () => {
    const available = new Date("2026-12-22T13:30:00.000Z"); // 21:30 HKT
    expect(todayLaterFollowUpAt(available)?.toISOString()).toBe("2026-12-22T15:30:00.000Z");
    const unavailable = new Date("2026-12-22T13:31:00.000Z"); // 21:31 HKT
    expect(todayLaterFollowUpAt(unavailable)).toBeNull();
  });

  test("tomorrow preset is 10:00 Hong Kong time on the next Hong Kong calendar day", () => {
    const morning = new Date("2026-12-22T02:12:00.000Z"); // 10:12 HKT Dec 22
    expect(tomorrowFollowUpAt(morning)?.toISOString()).toBe("2026-12-23T02:00:00.000Z");
    const justAfterHkMidnight = new Date("2026-12-22T16:15:00.000Z"); // 00:15 HKT Dec 23
    expect(tomorrowFollowUpAt(justAfterHkMidnight)?.toISOString()).toBe("2026-12-24T02:00:00.000Z");
    const lateMorning = new Date("2026-12-23T01:59:00.000Z"); // 09:59 HKT Dec 23
    expect(tomorrowFollowUpAt(lateMorning)?.toISOString()).toBe("2026-12-24T02:00:00.000Z");
  });

  test("preset options expose Hong Kong clock labels and UTC instants", () => {
    const now = new Date("2026-12-22T02:12:00.000Z");
    expect(formatHkTime(now)).toBe("10:12");
    expect(followUpPresetOptions(now)).toEqual([
      { key: "today-later", label: "今天稍後 12:30", due: new Date("2026-12-22T04:30:00.000Z") },
      { key: "tomorrow", label: "明天 10:00", due: new Date("2026-12-23T02:00:00.000Z") },
    ]);
    const late = new Date("2026-12-22T14:00:00.000Z"); // 22:00 HKT
    expect(followUpPresetOptions(late)).toEqual([
      { key: "tomorrow", label: "明天 10:00", due: new Date("2026-12-23T02:00:00.000Z") },
    ]);
  });
});
