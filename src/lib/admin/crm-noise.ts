import type { StaffPhoneFilter } from "@/lib/neon/staff-phone-sql";

export const staffPhoneFilterOptions: { value: StaffPhoneFilter; label: string }[] = [
  { value: "hide", label: "不顯示同事號碼" },
  { value: "show", label: "包括同事號碼" },
  { value: "only", label: "只看同事號碼" },
];

const HK_PHONE = /^(?:852)?[2-9][0-9]{7}$/;

/**
 * A display-only hint for the 客戶查詢 list. It never hides, rejects or reroutes a lead: the
 * public forms deliberately save every submission (see public-form-honeypot.ts), so a person
 * decides. It matches the bot pattern seen in production on 2026-12-10: a single run of 12+
 * Latin letters with scattered capitals (e.g. "BOxwTJsZWLZTtuEluaWlJp") plus a phone that is
 * not a Hong Kong number. Ordinary names ("Luca Moretti", "MacDonaldson", "陳大文") never match.
 */
export function isSuspectedSpamLead(input: {
  name?: string | null;
  phone?: string | null;
}): boolean {
  const name = (input.name ?? "").trim();
  if (!/^[A-Za-z]{12,}$/.test(name)) return false;
  const innerCapitals = name.slice(1).replace(/[^A-Z]/g, "").length;
  if (innerCapitals < 3) return false;
  const phone = (input.phone ?? "").replace(/[\s()+.-]/g, "");
  return !HK_PHONE.test(phone);
}
