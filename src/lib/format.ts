const HK_NUMBER_LOCALE = "en-US";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function formatHkd(amount: number | null | undefined): string | null {
  if (!isFiniteNumber(amount) || amount <= 0) return null;
  return `$${Math.round(amount).toLocaleString(HK_NUMBER_LOCALE)}`;
}

export type PriceDealType = "sale" | "rent";

/**
 * The one price format for the whole site (FX-19d-2, decision D8). A sale is
 * shown in 萬 with up to two decimals, trailing zeros stripped and thousands
 * separators ("HK$1,268萬", "HK$1,268.45萬"); a rent is whole dollars per month
 * with a full-width slash ("HK$38,000／月"). A sale under 1萬 is not a real asking
 * price, so it falls back to whole dollars ("HK$5,000") rather than "HK$0.5萬".
 *
 * Display only: JSON-LD and anything machine-read keep the numeric value. A
 * missing, zero, negative or non-finite price is null, so each caller keeps its
 * own fallback copy ("—", "待核實", "價格待核實", ...).
 *
 * `exact: true` is for admin screens where staff confirm or edit a price: when
 * the 萬 figure hides digits it adds the full amount, "HK$620萬（HK$6,200,040）",
 * so a mistyped price is never silently shown as a round one. A 萬 figure that
 * is already exact ("HK$620萬", "HK$1,268.5萬") and a rent are shown as is.
 */
export function formatPrice(
  price: number | null | undefined,
  { dealType, exact = false }: { dealType: PriceDealType; exact?: boolean },
): string | null {
  if (!isFiniteNumber(price) || price <= 0) return null;
  const dollars = `HK$${Math.round(price).toLocaleString(HK_NUMBER_LOCALE)}`;
  if (dealType === "rent") return `${dollars}／月`;
  if (price < 10_000) return dollars;
  // Round in whole hundreds first so 12,684,500 is exactly 1268.45, not 1268.4499...
  const hundreds = Math.round(price / 100);
  const man = `HK$${(hundreds / 100).toLocaleString(HK_NUMBER_LOCALE, { maximumFractionDigits: 2 })}萬`;
  return exact && hundreds * 100 !== price ? `${man}（${dollars}）` : man;
}

export function formatArea(sqft: number | null | undefined): string | null {
  if (!isFiniteNumber(sqft) || sqft <= 0) return null;
  return `${Math.round(sqft).toLocaleString(HK_NUMBER_LOCALE)} 呎`;
}

export function formatPsf(
  price: number | null | undefined,
  area: number | null | undefined,
): string | null {
  if (!isFiniteNumber(price)) return null;
  if (!isFiniteNumber(area) || area <= 0) return null;
  const psf = price / area;
  return `$${Math.round(psf).toLocaleString(HK_NUMBER_LOCALE)} 呎`;
}

const HK_TIME_ZONE = "Asia/Hong_Kong";
const HK_DATE_LOCALE = "zh-HK";

function toValidDate(input: string | number | Date | null | undefined): Date | null {
  if (input === null || input === undefined) return null;
  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatHkDate(input: string | number | Date | null | undefined): string | null {
  const date = toValidDate(input);
  if (!date) return null;
  return new Intl.DateTimeFormat(HK_DATE_LOCALE, {
    timeZone: HK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

let hkDateTimeFormatter: Intl.DateTimeFormat | undefined;

export function formatHkDateTime(input: string | number | Date | null | undefined): string | null {
  const date = toValidDate(input);
  if (!date) return null;
  hkDateTimeFormatter ??= new Intl.DateTimeFormat(HK_DATE_LOCALE, {
    timeZone: HK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return hkDateTimeFormatter.format(date);
}

export function formatFreshness(
  input: string | number | Date | null | undefined,
  now: Date = new Date(),
): string | null {
  const date = toValidDate(input);
  if (!date) return null;
  const diffMinutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (diffMinutes < 1) return "剛剛更新";
  if (diffMinutes < 60) return `${diffMinutes} 分鐘前更新`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} 小時前更新`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} 日前更新`;
  return `${formatHkDate(date)} 更新`;
}

/**
 * The freshness label for a rendered page. With `now === null` (the server
 * render and the hydration pass) it is the clock-independent HK date, so a
 * CDN-cached page hydrates with identical text; once mounted, the caller
 * passes the client's clock and gets the live relative label.
 */
export function freshnessLabel(
  input: string | number | Date | null | undefined,
  now: Date | null,
): string | null {
  if (now) return formatFreshness(input, now);
  const date = formatHkDate(input);
  return date ? `${date} 更新` : null;
}

// C0 controls except tab/LF/CR (handled by the whitespace-collapse step
// below), plus DEL and the C1 control range. Matching control characters is
// this regex's entire purpose, so disable the no-control-regex lint rule.
const CONTROL_CHAR_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const WRAPPING_QUOTES_PATTERN = /^"+|"+$/g;
const REPEATED_DELIMITER_PATTERN = /,{2,}/g;
const EXACT_MALFORMED_TOKEN_PATTERN = /^(NaN|null|undefined|-\s*房|\$0)$/;

export function sanitizeListingText(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;

  let text = input.replace(CONTROL_CHAR_PATTERN, "");
  text = text.replace(WRAPPING_QUOTES_PATTERN, "");
  text = text.replace(REPEATED_DELIMITER_PATTERN, ",");
  text = text.replace(/\s+/g, " ").trim();

  if (text === "" || EXACT_MALFORMED_TOKEN_PATTERN.test(text)) return null;

  return text;
}
