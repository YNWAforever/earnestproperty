import {
  formatEnquiryContext,
  sanitizeTemplateParam,
  type StaffAlertTemplate,
} from "../woztell/staff-alert-template.ts";

export function listingDetails(row: Record<string, unknown>) {
  const number = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n.toLocaleString("en-HK") : null;
  };
  const saleable = number(row.saleable_area),
    gross = number(row.gross_area);
  const asking = number(
    row.deal_type === "rent" ? row.rent : row.deal_type === "sale" ? row.price : null,
  );
  const estate = String(row.estate_name ?? row.title_zh ?? "").trim();
  return [
    estate && sanitizeTemplateParam(estate, "", 80),
    saleable && `實用 ${saleable} 呎`,
    gross && `建築 ${gross} 呎`,
    asking && `${row.deal_type === "rent" ? "月租" : "售價"} $${asking}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function dispatchSource(
  template: StaffAlertTemplate,
  source: string,
  listing: string,
  status: string,
  message: string,
) {
  const header = [source, listing, status].filter(Boolean).join(" · ");
  return template.params.includes("context")
    ? header
    : `${header} · 客人留言：${formatEnquiryContext(message)}`;
}

export function dispatchStatus(rows: Record<string, unknown>[]) {
  if (!rows.length) return "只通知總機，未另發同事";
  return rows
    .map((row) => {
      const who = [
        row.kind === "manager" ? "經理" : "同事",
        row.staff_name && sanitizeTemplateParam(String(row.staff_name), "", 40),
      ]
        .filter(Boolean)
        .join(" ");
      switch (row.dispatch_state) {
        case "delivered":
          return `已送達${who}，毋須重派`;
        case "accepted":
          return `已交 WhatsApp 發送予${who}，毋須重派`;
        case "failed":
        case "suppressed":
          return `${who}通知未成功，請總機跟進`;
        case "queued":
          return `已安排通知${who}，請勿重派`;
        default:
          return `${who}發送結果待核實，請先確認再派`;
      }
    })
    .join("；");
}

export function dispatchDetailLink(origin: string, attemptId: string) {
  const url = new URL("/admin/enquiry", origin);
  url.searchParams.set("dispatch", attemptId);
  return url.toString();
}
