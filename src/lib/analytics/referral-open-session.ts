export const REFERRAL_OPEN_SESSION_PREFIX = "ep-ref-open:";

export type ReferralOpenEntry = {
  agentStaffId: string;
  entityType: "listing" | "shortlist" | "agent_hub";
  listingNo: string | null;
};

type SessionStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const inFlight = new Set<string>();

export function shouldRecordReferralContact(input: { preview: boolean }) {
  return input.preview !== true;
}

function readSessionFlag(storage: SessionStorageLike | null | undefined, key: string) {
  if (!storage) return false;
  try {
    return storage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeSessionFlag(storage: SessionStorageLike | null | undefined, key: string) {
  if (!storage) return;
  try {
    storage.setItem(key, "1");
  } catch {
    // Blocked storage cannot dedupe; the open itself can still be recorded.
  }
}

/**
 * Record one explicit personal-link open per Sales in this browser session.
 * Preview, cookie-only browsing, and a repeated mount do not add another open.
 * A failed write is not marked, so a later page load in the same session can retry.
 */
export async function recordReferralOpenOnce(input: {
  entry: ReferralOpenEntry | null;
  preview: boolean;
  storage?: SessionStorageLike | null;
  record: (entry: ReferralOpenEntry) => Promise<{ recorded: boolean; available: boolean }>;
}): Promise<boolean> {
  if (!input.entry || input.preview) return false;
  const key = `${REFERRAL_OPEN_SESSION_PREFIX}${input.entry.agentStaffId}`;
  if (readSessionFlag(input.storage, key) || inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    const result = await input.record(input.entry);
    if (!result.recorded) return false;
    writeSessionFlag(input.storage, key);
    return true;
  } catch {
    return false;
  } finally {
    inFlight.delete(key);
  }
}
