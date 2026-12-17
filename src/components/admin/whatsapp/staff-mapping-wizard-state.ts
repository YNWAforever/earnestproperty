import type { InboxSelectionReview } from "@/lib/neon/inbox-directory.types";

export type ConnectionDraft = {
  staffId: string;
  userId: string;
  folderKey: string;
  review: InboxSelectionReview | null;
  dirty: boolean;
};
export function switchWizardStaff(_current: ConnectionDraft, staffId: string): ConnectionDraft {
  return { staffId, userId: "", folderKey: "", review: null, dirty: false };
}
export function applyMappingConflict(
  current: ConnectionDraft,
  _latestVersion: number,
): ConnectionDraft {
  return { ...current, review: null, dirty: true };
}
export function canSaveReviewedMapping(
  draft: ConnectionDraft,
  reviewedVersion: number | null,
  currentVersion: number | null,
  now: string,
) {
  return !!(
    draft.staffId &&
    draft.userId &&
    draft.folderKey &&
    draft.review?.result === "verified" &&
    reviewedVersion === currentVersion &&
    Date.parse(draft.review.expiresAt) > Date.parse(now)
  );
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WHATSAPP_SETTINGS_TABS = [
  "channels",
  "notifications",
  "staff",
  "policy",
  "history",
] as const;
export type WhatsappSettingsTab = (typeof WHATSAPP_SETTINGS_TABS)[number];
export type WhatsappSettingsSearch = {
  staffId?: string;
  step?: number;
  draftId?: string;
  tab?: WhatsappSettingsTab;
};

export function parseWhatsappSettingsSearch(search: Record<string, unknown>) {
  const result: WhatsappSettingsSearch = {};
  if (typeof search.staffId === "string" && uuid.test(search.staffId))
    result.staffId = search.staffId;
  const step = Number(search.step);
  if (search.step !== undefined && Number.isInteger(step) && step >= 0 && step <= 3)
    result.step = step;
  if (typeof search.draftId === "string" && uuid.test(search.draftId))
    result.draftId = search.draftId;
  if (
    typeof search.tab === "string" &&
    (WHATSAPP_SETTINGS_TABS as readonly string[]).includes(search.tab)
  )
    result.tab = search.tab as WhatsappSettingsTab;
  return result;
}

/** Explicit URLs win; legacy staff-link deep links open 同事接收 by default. */
export function resolveWhatsappSettingsTab(
  search: Pick<WhatsappSettingsSearch, "tab" | "staffId" | "step" | "draftId">,
): WhatsappSettingsTab {
  if (search.tab) return search.tab;
  if (search.staffId || search.step !== undefined || search.draftId) return "staff";
  return "channels";
}
