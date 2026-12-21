import { describe, expect, test } from "bun:test";

import {
  classifyShareEventError,
  createShareActionId,
  isRetryableShareEventResult,
  runPresentStaffShareTracker,
  runShareEventTracker,
  shareTrackingFailureMessage,
  SHARE_TRACKING_GENERIC_FAILURE_MESSAGE,
} from "./share-event-tracker";
import type { ShareActionInput, ShareEventAttemptResult } from "./share-events";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BASE: ShareActionInput = {
  agentStaffId: "11111111-1111-4111-8111-111111111111",
  entityType: "listing",
  channel: "copy",
  listingNo: "B059390",
  itemCount: 1,
};

const RECORDED: ShareEventAttemptResult = {
  status: "recorded",
  recorded: true,
  available: true,
};

function failure(reason: NonNullable<ShareEventAttemptResult["reason"]>): ShareEventAttemptResult {
  return { status: "failed", recorded: false, available: false, reason };
}

describe("share action tracker", () => {
  test("generates UUID v4 action ids with a secure fallback", () => {
    expect(createShareActionId()).toMatch(UUID_PATTERN);
    expect(
      createShareActionId({
        getRandomValues: (bytes) => {
          bytes.set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
          return bytes;
        },
      }),
    ).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
    expect(() => createShareActionId(null)).toThrow("Secure random values are unavailable.");
  });

  test("retries transient failures with one stable client action id", async () => {
    const sent: string[] = [];
    const waits: number[] = [];
    const result = await runShareEventTracker(
      BASE,
      async (input) => {
        sent.push(input.clientActionId);
        if (sent.length === 1) return failure("network");
        if (sent.length === 2) return failure("server");
        return RECORDED;
      },
      { sleep: async (delay) => void waits.push(delay), timeoutMs: 1000 },
    );
    expect(result).toMatchObject({
      status: "recorded",
      recorded: true,
      available: true,
      attempts: 3,
    });
    expect(result.actionId).toMatch(UUID_PATTERN);
    const actionId = result.actionId;
    if (!actionId) throw new Error("recorded result must include its action id");
    expect(sent).toEqual([actionId, actionId, actionId]);
    expect(waits).toEqual([200, 400]);
  });

  test("returns duplicate and skipped results without retrying", async () => {
    for (const reply of [
      { status: "duplicate", recorded: true, available: true } as const,
      {
        status: "skipped",
        recorded: false,
        available: false,
        reason: "authentication",
      } as const,
    ]) {
      let calls = 0;
      const result = await runShareEventTracker(
        BASE,
        async () => {
          calls += 1;
          return reply;
        },
        { sleep: async () => {}, timeoutMs: 1000 },
      );
      expect(result).toMatchObject({ ...reply, attempts: 1 });
      expect(calls).toBe(1);
    }
  });

  test("stops on terminal failures and reports the server or network classification", async () => {
    for (const [reason, expectedCalls] of [
      ["authentication", 1],
      ["forbidden", 1],
      ["validation", 1],
      ["schema", 1],
      ["unexpected", 1],
      ["network", 3],
      ["timeout", 3],
      ["server", 3],
    ] as const) {
      let calls = 0;
      const result = await runShareEventTracker(
        BASE,
        async () => {
          calls += 1;
          return failure(reason);
        },
        { sleep: async () => {}, timeoutMs: 1000 },
      );
      expect(result.status).toBe("failed");
      expect(result.reason).toBe(reason);
      expect(result.attempts).toBe(expectedCalls);
      expect(calls).toBe(expectedCalls);
    }
  });

  test("bounds retries and times out hanging sends with the same action id", async () => {
    const sent: string[] = [];
    let calls = 0;
    const result = await runShareEventTracker(
      BASE,
      async (input) => {
        sent.push(input.clientActionId);
        calls += 1;
        if (calls === 1) return new Promise<ShareEventAttemptResult>(() => {});
        return RECORDED;
      },
      { maxAttempts: 2, timeoutMs: 5, sleep: async () => {} },
    );
    expect(result).toMatchObject({ status: "recorded", attempts: 2 });
    expect(new Set(sent).size).toBe(1);

    let attempts = 0;
    const bounded = await runShareEventTracker(
      BASE,
      async () => {
        attempts += 1;
        return failure("network");
      },
      { maxAttempts: 99, sleep: async () => {}, timeoutMs: 1000 },
    );
    expect(attempts).toBe(5);
    expect(bounded.attempts).toBe(5);
  });

  test("classifies thrown server, validation, auth and transport errors", () => {
    expect(classifyShareEventError(Object.assign(new Error("bad"), { status: 400 }))).toEqual(
      failure("validation"),
    );
    expect(classifyShareEventError(Object.assign(new Error("auth"), { status: 401 }))).toEqual(
      failure("authentication"),
    );
    expect(classifyShareEventError(Object.assign(new Error("denied"), { status: 403 }))).toEqual(
      failure("forbidden"),
    );
    expect(classifyShareEventError(Object.assign(new Error("down"), { status: 503 }))).toEqual(
      failure("server"),
    );
    expect(
      classifyShareEventError(Object.assign(new Error("timeout"), { name: "TimeoutError" })),
    ).toEqual(failure("timeout"));
    expect(classifyShareEventError(new TypeError("fetch failed"))).toEqual(failure("network"));
    expect(
      isRetryableShareEventResult({
        status: "failed",
        recorded: false,
        available: false,
        reason: "server",
      }),
    ).toBe(true);
    expect(
      isRetryableShareEventResult({
        status: "failed",
        recorded: false,
        available: false,
        reason: "forbidden",
      }),
    ).toBe(false);
    expect(isRetryableShareEventResult(RECORDED)).toBe(false);
  });

  test("public share tracking skips visitors and non-staff without calling the write endpoint", async () => {
    let sends = 0;
    const anonymous = await runPresentStaffShareTracker(
      BASE,
      {
        prepare: async () => null,
        send: async () => {
          sends += 1;
          return RECORDED;
        },
      },
      { sleep: async () => {}, timeoutMs: 1000 },
    );
    expect(anonymous).toMatchObject({
      status: "skipped",
      recorded: false,
      reason: "authentication",
      attempts: 0,
      actionId: null,
    });
    expect(sends).toBe(0);

    const authDown = await runPresentStaffShareTracker(
      BASE,
      {
        prepare: async () => {
          throw new Error("auth unavailable");
        },
        send: async () => {
          sends += 1;
          return RECORDED;
        },
      },
      { sleep: async () => {}, timeoutMs: 1000 },
    );
    expect(authDown).toMatchObject({
      status: "skipped",
      reason: "auth-unavailable",
      attempts: 0,
    });
    expect(sends).toBe(0);

    const nonStaff = await runPresentStaffShareTracker(
      BASE,
      {
        prepare: async () => "session-header",
        send: async () => failure("forbidden"),
      },
      { sleep: async () => {}, timeoutMs: 1000 },
    );
    expect(nonStaff).toMatchObject({
      status: "skipped",
      recorded: false,
      reason: "forbidden",
      attempts: 1,
    });
  });

  test("public staff shares retry with the same prepared session and stable action id", async () => {
    const seenHeaders: string[] = [];
    const seenActionIds: string[] = [];
    const result = await runPresentStaffShareTracker(
      BASE,
      {
        prepare: async () => "staff-session",
        send: async (input, prepared) => {
          seenHeaders.push(prepared);
          seenActionIds.push(input.clientActionId);
          return seenHeaders.length === 1 ? failure("network") : RECORDED;
        },
      },
      { sleep: async () => {}, timeoutMs: 1000 },
    );
    expect(result).toMatchObject({ status: "recorded", attempts: 2 });
    expect(seenHeaders).toEqual(["staff-session", "staff-session"]);
    expect(new Set(seenActionIds).size).toBe(1);
  });

  test("gives distinct user-facing reasons for failures without warning on success", () => {
    expect(shareTrackingFailureMessage(failure("authentication"))).toContain("登入狀態已失效");
    expect(shareTrackingFailureMessage(failure("forbidden"))).toContain("沒有記錄權限");
    expect(shareTrackingFailureMessage(failure("validation"))).toContain("分享資料無效");
    expect(shareTrackingFailureMessage(failure("schema"))).toContain("分享統計未啟用");
    expect(shareTrackingFailureMessage(failure("network"))).toBe(
      SHARE_TRACKING_GENERIC_FAILURE_MESSAGE,
    );
    expect(shareTrackingFailureMessage(RECORDED)).toBeNull();
    expect(
      shareTrackingFailureMessage({
        status: "duplicate",
        recorded: true,
        available: true,
      }),
    ).toBeNull();
  });
});
