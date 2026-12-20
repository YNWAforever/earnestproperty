import { describe, expect, test } from "bun:test";

import {
  REFERRAL_OPEN_SESSION_PREFIX,
  recordReferralOpenOnce,
  shouldRecordReferralContact,
} from "./referral-open-session";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem(key: string) {
      return Object.hasOwn(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

describe("referral open session estimate", () => {
  test("records one explicit open per Sales in the same browser session", async () => {
    const storage = memoryStorage();
    const calls: string[] = [];
    const record = async (entry: { agentStaffId: string }) => {
      calls.push(entry.agentStaffId);
      return { recorded: true, available: true };
    };
    const entry = {
      agentStaffId: "11111111-1111-4111-8111-111111111111",
      entityType: "agent_hub" as const,
      listingNo: null,
    };
    expect(await recordReferralOpenOnce({ entry, preview: false, storage, record })).toBe(true);
    expect(await recordReferralOpenOnce({ entry, preview: false, storage, record })).toBe(false);
    expect(calls).toEqual([entry.agentStaffId]);
    expect(storage.getItem(`${REFERRAL_OPEN_SESSION_PREFIX}${entry.agentStaffId}`)).toBe("1");
  });

  test("a different Sales, preview, cookie-only entry, and failed writes stay distinct", async () => {
    const storage = memoryStorage();
    const calls: string[] = [];
    const record = async (entry: { agentStaffId: string }) => {
      calls.push(entry.agentStaffId);
      return { recorded: calls.length > 1, available: true };
    };
    const first = {
      agentStaffId: "11111111-1111-4111-8111-111111111111",
      entityType: "listing" as const,
      listingNo: "A1",
    };
    const second = {
      ...first,
      agentStaffId: "22222222-2222-4222-8222-222222222222",
    };
    expect(await recordReferralOpenOnce({ entry: first, preview: true, storage, record })).toBe(
      false,
    );
    expect(await recordReferralOpenOnce({ entry: null, preview: false, storage, record })).toBe(
      false,
    );
    expect(await recordReferralOpenOnce({ entry: first, preview: false, storage, record })).toBe(
      false,
    );
    expect(await recordReferralOpenOnce({ entry: first, preview: false, storage, record })).toBe(
      true,
    );
    expect(await recordReferralOpenOnce({ entry: second, preview: false, storage, record })).toBe(
      true,
    );
    expect(calls).toEqual([first.agentStaffId, first.agentStaffId, second.agentStaffId]);
  });

  test("blocked session storage still records the open and preview suppresses contact clicks", async () => {
    const calls: string[] = [];
    const storage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    const entry = {
      agentStaffId: "11111111-1111-4111-8111-111111111111",
      entityType: "shortlist" as const,
      listingNo: null,
    };
    expect(
      await recordReferralOpenOnce({
        entry,
        preview: false,
        storage,
        record: async (entry) => {
          calls.push(entry.agentStaffId);
          return { recorded: true, available: true };
        },
      }),
    ).toBe(true);
    expect(calls).toEqual([entry.agentStaffId]);
    expect(shouldRecordReferralContact({ preview: true })).toBe(false);
    expect(shouldRecordReferralContact({ preview: false })).toBe(true);
  });
});
