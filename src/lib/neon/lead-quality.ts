/**
 * 「標為垃圾／測試」 on a CRM lead (migration 20261210160000_crm_lead_quality.sql).
 *
 * Pure module with no server-only import: the route, the server fn and the paging query share it.
 * A marked lead is closed and hidden from 客戶查詢 by default; the 垃圾／測試 filter shows them.
 */
export const LEAD_QUALITIES = ["spam", "test"] as const;
export type LeadQuality = (typeof LEAD_QUALITIES)[number];

export const leadQualityLabels: Record<LeadQuality, string> = {
  spam: "垃圾",
  test: "測試",
};

export function isLeadQuality(value: unknown): value is LeadQuality {
  return typeof value === "string" && (LEAD_QUALITIES as readonly string[]).includes(value);
}

/** `hide` (default) drops marked leads, `show` includes them, `only` lists just them. */
export type LeadQualityFilter = "hide" | "show" | "only";
export const LEAD_QUALITY_FILTERS: readonly LeadQualityFilter[] = ["hide", "show", "only"];

export const leadQualityFilterOptions: { value: LeadQualityFilter; label: string }[] = [
  { value: "hide", label: "不顯示垃圾／測試" },
  { value: "show", label: "包括垃圾／測試" },
  { value: "only", label: "只看垃圾／測試" },
];
