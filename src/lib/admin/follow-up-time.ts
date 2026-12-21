const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const HALF_HOUR_MS = 30 * 60 * 1000;
const TODAY_LATER_MINIMUM_MS = 2 * 60 * 60 * 1000;

type HkParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function validDate(input: Date): Date | null {
  return Number.isFinite(input.getTime()) ? input : null;
}

function hkParts(date: Date): HkParts {
  const shifted = new Date(date.getTime() + HK_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function hkDateKey(date: Date) {
  const parts = hkParts(date);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function utcFromHkParts(parts: HkParts): Date | null {
  const ms =
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - HK_OFFSET_MS;
  if (!Number.isFinite(ms)) return null;
  const roundTrip = hkParts(new Date(ms));
  if (
    roundTrip.year !== parts.year ||
    roundTrip.month !== parts.month ||
    roundTrip.day !== parts.day ||
    roundTrip.hour !== parts.hour ||
    roundTrip.minute !== parts.minute
  )
    return null;
  return new Date(ms);
}

/** Value for a datetime-local input showing Hong Kong wall time on any device. */
export function formatHkDateTimeLocalValue(input: Date): string | null {
  const date = validDate(input);
  if (!date) return null;
  const parts = hkParts(date);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** Parse a datetime-local value as Hong Kong time (UTC+8), never the device timezone. */
export function parseHkDateTimeLocalValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const parts: HkParts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
  };
  if (
    parts.year < 1000 ||
    parts.month < 1 ||
    parts.month > 12 ||
    parts.day < 1 ||
    parts.day > 31 ||
    parts.hour > 23 ||
    parts.minute > 59
  )
    return null;
  return utcFromHkParts(parts);
}

export function formatHkTime(input: Date): string {
  const date = validDate(input);
  if (!date) return "";
  const parts = hkParts(date);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/**
 * Later today: at least two hours ahead, rounded up to the next half hour,
 * only while the result is still the same Hong Kong calendar day.
 */
export function todayLaterFollowUpAt(now: Date): Date | null {
  const date = validDate(now);
  if (!date) return null;
  const candidate = new Date(
    Math.ceil((date.getTime() + TODAY_LATER_MINIMUM_MS) / HALF_HOUR_MS) * HALF_HOUR_MS,
  );
  return hkDateKey(candidate) === hkDateKey(date) ? candidate : null;
}

/** Tomorrow at 10:00 Hong Kong time on the next Hong Kong calendar day. */
export function tomorrowFollowUpAt(now: Date): Date | null {
  const date = validDate(now);
  if (!date) return null;
  const parts = hkParts(date);
  const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  return utcFromHkParts({
    year: nextDay.getUTCFullYear(),
    month: nextDay.getUTCMonth() + 1,
    day: nextDay.getUTCDate(),
    hour: 10,
    minute: 0,
  });
}

export type FollowUpPresetKey = "today-later" | "tomorrow";

export type FollowUpPresetOption = {
  key: FollowUpPresetKey;
  label: string;
  due: Date;
};

export function followUpPresetOptions(now: Date): FollowUpPresetOption[] {
  const date = validDate(now);
  if (!date) return [];
  const options: FollowUpPresetOption[] = [];
  const todayLater = todayLaterFollowUpAt(date);
  if (todayLater)
    options.push({
      key: "today-later",
      label: `今天稍後 ${formatHkTime(todayLater)}`,
      due: todayLater,
    });
  const tomorrow = tomorrowFollowUpAt(date);
  if (tomorrow)
    options.push({ key: "tomorrow", label: `明天 ${formatHkTime(tomorrow)}`, due: tomorrow });
  return options;
}
