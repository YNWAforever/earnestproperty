import type { ShareResultOutcome, ShareResultsPeriod } from "../admin/share-results.ts";

export function sharePeriodConditionSql(period: ShareResultsPeriod, column: string) {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(column)) {
    throw new Error("INVALID_SHARE_PERIOD_COLUMN");
  }
  if (period === "all") return "true";
  const unit = period === "week" ? "week" : "month";
  const start = `date_trunc('${unit}', now() AT TIME ZONE 'Asia/Hong_Kong')`;
  return `(${column} >= (${start} AT TIME ZONE 'Asia/Hong_Kong')
    AND ${column} < ((${start} + interval '1 ${unit}') AT TIME ZONE 'Asia/Hong_Kong'))`;
}

export function shareResultOutcomeSql(period: ShareResultsPeriod, outcome: ShareResultOutcome) {
  const unit = period === "week" ? "week" : "month";
  const start = `date_trunc('${unit}', now() AT TIME ZONE 'Asia/Hong_Kong')`;
  function inPeriod(column: string) {
    if (period === "all") return "true";
    return `(${column} >= (${start} AT TIME ZONE 'Asia/Hong_Kong')
          AND ${column} < ((${start} + interval '1 ${unit}') AT TIME ZONE 'Asia/Hong_Kong'))`;
  }
  switch (outcome) {
    case "share":
      return inPeriod("l.created_at");
    case "viewing":
      return `EXISTS (SELECT 1 FROM crm_activities viewing
        WHERE viewing.lead_id = l.id AND viewing.activity_type = 'viewing'
          AND ${inPeriod("viewing.created_at")})`;
    case "won":
      return `(l.stage = 'closed_won' AND ${inPeriod("l.closed_won_at")})`;
  }
}
