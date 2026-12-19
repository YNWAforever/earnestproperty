import { useCallback, useEffect, useState } from "react";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { Button } from "@/components/ui/button";
import { nativeFieldClassName } from "@/components/ui/native-field";
import { cn } from "@/lib/utils";
import {
  PRIVATE_VOID_REASON_LABELS,
  PRIVATE_VOID_REASONS,
  type ManagedPrivateEnquiryRow,
  type PrivateEnquiryRequestRow,
  type PrivateVoidReason,
} from "@/lib/admin/private-followups";
import { LEAD_SOURCE_LABELS, LEAD_STAGE_LABELS } from "@/lib/admin/glossary";
import { formatHkDateTime } from "@/lib/format";
import {
  fetchPrivateEnquiryReview,
  resolvePrivateEnquiryRequest,
  voidPrivateEnquiryRecord,
} from "@/lib/neon/admin-data";

export function PrivateEnquiryReview({
  isCurrent,
  onChanged,
}: {
  isCurrent: () => boolean;
  onChanged: () => void;
}) {
  const [requests, setRequests] = useState<PrivateEnquiryRequestRow[] | null>(null);
  const [records, setRecords] = useState<ManagedPrivateEnquiryRow[]>([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<ManagedPrivateEnquiryRow | null>(null);
  const [voidReason, setVoidReason] = useState<PrivateVoidReason>("duplicate_or_wrong_customer");

  const load = useCallback(async () => {
    if (!isCurrent()) return;
    setError("");
    try {
      const result = await fetchPrivateEnquiryReview();
      if (!isCurrent()) return;
      setRequests(result.requests);
      setRecords(result.records);
    } catch (err) {
      if (!isCurrent()) return;
      setError(adminErrorMessage(err, "未能載入私人查詢申請，請重試。"));
    }
  }, [isCurrent]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, action: "approve" | "decline") {
    if (busyId || !isCurrent()) return;
    setBusyId(id);
    setError("");
    try {
      const result = await resolvePrivateEnquiryRequest({ data: { id, action } }, isCurrent);
      if (!isCurrent()) return;
      if (!result.ok) setError("這宗申請已不能按原決定處理，請重新整理。");
      await load();
      onChanged();
    } catch (err) {
      if (isCurrent()) setError(adminErrorMessage(err, "未能處理申請，請重試。"));
    } finally {
      if (isCurrent()) setBusyId(null);
    }
  }

  async function confirmVoid() {
    if (!voiding || busyId || !isCurrent()) return;
    setBusyId(voiding.id);
    setError("");
    try {
      const result = await voidPrivateEnquiryRecord(
        {
          data: {
            requestId: crypto.randomUUID(),
            leadId: voiding.id,
            expectedVersion: voiding.version,
            reason: voidReason,
          },
        },
        isCurrent,
      );
      if (!isCurrent()) return;
      if (!result.ok) setError("未能作廢這宗私人查詢，請重新整理。");
      setVoiding(null);
      await load();
      onChanged();
    } catch (err) {
      if (isCurrent()) setError(adminErrorMessage(err, "未能作廢，請重試。"));
    } finally {
      if (isCurrent()) setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="private-review-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="private-review-heading" className="font-semibold">
          私人查詢申請
        </h2>
        {requests ? (
          <span className="text-sm text-muted-foreground">{requests.length} 宗待處理</span>
        ) : null}
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{error}</span>
          <Button type="button" variant="outline" className="h-11" onClick={() => void load()}>
            重試
          </Button>
        </div>
      ) : null}
      {requests?.length === 0 ? (
        <p className="text-sm text-muted-foreground">暫時沒有待處理申請。</p>
      ) : null}
      {requests?.length ? (
        <ul className="space-y-3">
          {requests.map((row) => (
            <li key={row.id} className="rounded-lg border bg-card p-3 sm:p-4">
              <p className="text-sm font-medium">
                {row.kind === "handoff" ? "接手" : "更正"} · {row.requesterName}
              </p>
              <p className="mt-1 break-words text-sm text-muted-foreground">
                {[row.leadName, row.leadPhone, row.currentOwnerName].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-1 break-words text-xs text-muted-foreground">
                {[
                  LEAD_SOURCE_LABELS[row.currentSource] ?? row.currentSource,
                  row.currentListingNo ? `#${row.currentListingNo}` : null,
                  row.requestedChannel
                    ? `改為 ${row.requestedChannel === "phone" ? "電話" : "私人 WhatsApp"}`
                    : null,
                  row.requestedListingNo ? `改為 #${row.requestedListingNo}` : null,
                  row.reason,
                  formatHkDateTime(row.createdAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="h-11"
                  disabled={busyId !== null}
                  onClick={() => void decide(row.id, "approve")}
                >
                  批准
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={busyId !== null}
                  onClick={() => void decide(row.id, "decline")}
                >
                  不批准
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {records.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">可作廢的私人查詢</h3>
          <ul className="space-y-2">
            {records.slice(0, 8).map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
              >
                <span className="break-words">
                  {[row.name, row.phone, LEAD_STAGE_LABELS[row.stage], row.recordedByName]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={busyId !== null}
                  onClick={() => {
                    setVoidReason("duplicate_or_wrong_customer");
                    setVoiding(row);
                  }}
                >
                  作廢
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {voiding ? (
        <div
          role="dialog"
          aria-labelledby="void-private-heading"
          className="rounded-lg border bg-card p-4"
        >
          <h3 id="void-private-heading" className="text-sm font-semibold">
            作廢私人查詢
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            作廢後不再計入成效及待跟進，原本階段會保留。
          </p>
          <label className="mt-3 block text-sm font-medium">
            原因
            <select
              className={cn(nativeFieldClassName, "mt-1")}
              value={voidReason}
              onChange={(event) => setVoidReason(event.currentTarget.value as PrivateVoidReason)}
            >
              {PRIVATE_VOID_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {PRIVATE_VOID_REASON_LABELS[reason]}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              className="h-11"
              disabled={busyId !== null}
              onClick={() => void confirmVoid()}
            >
              確認作廢
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busyId !== null}
              onClick={() => setVoiding(null)}
            >
              取消
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
