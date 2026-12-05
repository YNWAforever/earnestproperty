/**
 * Owner-valuation WhatsApp lead rules (A+B+C of the 2026-12-05 owner-lead decision).
 *
 * The homepage and estate pages open WhatsApp with a prefilled valuation message
 * (`whatsappIntentMessage("valuation")`). A lead who keeps that text is a
 * structured owner request, not a general enquiry, so it gets its own intake
 * rule: classify, alert staff, and acknowledge the owner within the 24-hour
 * service window. Pure helpers live here so `node --test` covers them without
 * a database.
 */

export type OwnerValuationFields = {
  district: string | null;
  area: string | null;
  floor: string | null;
  deal: string | null;
  contactTime: string | null;
  source: string | null;
};

const HEADER = /我想查詢物業估價及放盤建議/;

function lineValue(text: string, label: string): string | null {
  const match = text.match(new RegExp(`${label}[\\s\\u3000]*[:：][\\s\\u3000]*([^\\n]*)`));
  const value = match?.[1]?.trim();
  return value && value.length ? value : null;
}

/**
 * True when the message is the site's owner-valuation prefill. The header alone
 * is enough because every valuation CTA writes it; the source line covers leads
 * that deleted the header but kept the form fields.
 */
export function isOwnerValuationMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  if (HEADER.test(text)) return true;
  return /來源[\s\u3000]*[:：][\s\u3000]*[^\n]*owner-valuation/i.test(text);
}

export function parseOwnerValuationMessage(
  text: string | null | undefined,
): OwnerValuationFields | null {
  if (!isOwnerValuationMessage(text)) return null;
  const body = String(text);
  return {
    district: lineValue(body, "地區"),
    area: lineValue(body, "實用面積"),
    floor: lineValue(body, "樓層/景觀"),
    deal: lineValue(body, "打算放售或放租"),
    contactTime: lineValue(body, "方便聯絡時間"),
    source: lineValue(body, "來源"),
  };
}

/** Human-readable lead note for the CRM; never includes a phone or address. */
export function ownerValuationNote(fields: OwnerValuationFields): string {
  const parts = [
    fields.district && `地區 ${fields.district}`,
    fields.area && `實用 ${fields.area} 呎`,
    fields.floor && `樓層/景觀 ${fields.floor}`,
    fields.deal && `意向 ${fields.deal}`,
    fields.contactTime && `聯絡時間 ${fields.contactTime}`,
    fields.source && `來源 ${fields.source}`,
  ].filter(Boolean);
  return parts.length ? `業主估價／放盤查詢：${parts.join("；")}` : "業主估價／放盤查詢";
}
