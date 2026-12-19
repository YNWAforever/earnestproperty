import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeFieldClassName } from "@/components/ui/native-field";
import { cn } from "@/lib/utils";
import {
  PRIVATE_VOID_REASON_LABELS,
  PRIVATE_VOID_REASONS,
  type ManagedPrivateEnquiryRow,
  type PrivateEnquiryRequestRow,
  type PrivateEnquiryRevisionRow,
  type PrivateVoidReason,
} from "@/lib/admin/private-followups";
import { LEAD_SOURCE_LABELS, LEAD_STAGE_LABELS } from "@/lib/admin/glossary";
import { formatHkDateTime } from "@/lib/format";
import {
  fetchPrivateEnquiryReview,
  resolvePrivateEnquiryRequest,
  voidPrivateEnquiryRecord,
} from "@/lib/neon/admin-data";
import { PrivateCorrectionDialog } from "./PrivateCorrectionDialog";

function channelLabel(channel: "whatsapp" | "phone" | null) {
  if (channel === "phone") return LEAD_SOURCE_LABELS.phone;
  if (channel === "whatsapp") return LEAD_SOURCE_LABELS.private_whatsapp;
  return "未設定";
}

function listingLabel(listingNo: string | null) {
  return listingNo ? `#${listingNo}` : "未設定";
}

function revisionSummary(revision: PrivateEnquiryRevisionRow) {
  const parts: string[] = [];
  if (revision.action === "void") {
    if (revision.before.stage) {
      const stage =
        LEAD_STAGE_LABELS[revision.before.stage as keyof typeof LEAD_STAGE_LABELS] ??
        revision.before.stage;
      parts.push(`原本階段：${stage}`);
    }
    const reason =
      PRIVATE_VOID_REASON_LABELS[revision.reason as PrivateVoidReason] ?? revision.reason;
    if (reason) parts.push(`原因：${reason}`);
  } else {
    if (revision.before.channel !== revision.after.channel) {
      parts.push(
        `渠道：${channelLabel(revision.before.channel)} → ${channelLabel(revision.after.channel)}`,
      );
    }
    if (revision.before.listingNo !== revision.after.listingNo) {
      parts.push(
        `樓盤：${listingLabel(revision.before.listingNo)} → ${listingLabel(revision.after.listingNo)}`,
      );
    }
    if (revision.reason) parts.push(`原因：${revision.reason}`);
  }
  return parts.join(" · ") || "已更新";
}

export function PrivateEnquiryReview({
  isCurrent,
  onChanged,
}: {
  isCurrent: () => boolean;
  onChanged: () => void;
}) {
  const [requests, setRequests] = useState<PrivateEnquiryRequestRow[] | null>(null);
  const [records, setRecords] = useState<ManagedPrivateEnquiryRow[] | null>(null);
  const [revisions, setRevisions] = useState<PrivateEnquiryRevisionRow[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<ManagedPrivateEnquiryRow | null>(null);
  const [voidReason, setVoidReason] = useState<PrivateVoidReason>("duplicate_or_wrong_customer");
  const [correcting, setCorrecting] = useState<ManagedPrivateEnquiryRow | null>(null);
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [feedback, setFeedback] = useState("");
  const requestIdRef = useRef(0);

  const load = useCallback(
    async (query = "") => {
      if (!isCurrent()) return;
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setError("");
      setLoading(true);
      try {
        const trimmed = query.trim();
        const result = await fetchPrivateEnquiryReview(
          trimmed ? { data: { q: trimmed } } : undefined,
        );
        if (!isCurrent() || requestId !== requestIdRef.current) return;
        setRequests(result.requests);
        setRecords(result.records);
        setRevisions(result.revisions);
      } catch (err) {
        if (!isCurrent() || requestId !== requestIdRef.current) return;
        setError(adminErrorMessage(err, "未能載入私人查詢申請，請重試。"));
      } finally {
        if (isCurrent() && requestId === requestIdRef.current) setLoading(false);
      }
    },
    [isCurrent],
  );

  useEffect(() => {
    void load("");
  }, [load]);

  async function decide(id: string, action: "approve" | "decline") {
    if (busyId || !isCurrent()) return;
    setBusyId(id);
    setError("");
    setFeedback("");
    try {
      const result = await resolvePrivateEnquiryRequest({ data: { id, action } }, isCurrent);
      if (!isCurrent()) return;
      if (result.ok) setFeedback(action === "approve" ? "已批准申請" : "已拒絕申請");
      else setError("這宗申請已不能按原決定處理，請重新整理。");
      await load(appliedQuery);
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
    setFeedback("");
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
      if (result.ok) setFeedback("已作廢私人查詢");
      else setError("未能作廢這宗私人查詢，請重新整理。");
      setVoiding(null);
      await load(appliedQuery);
      onChanged();
    } catch (err) {
      if (isCurrent()) setError(adminErrorMessage(err, "未能作廢，請重試。"));
    } finally {
      if (isCurrent()) setBusyId(null);
    }
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || !isCurrent()) return;
    const next = queryInput.trim();
    setAppliedQuery(next);
    setFeedback("");
    await load(next);
  }

  async function clearSearch() {
    if (loading || !isCurrent()) return;
    setQueryInput("");
    setAppliedQuery("");
    setFeedback("");
    await load("");
  }

  return (
    <>
      <section aria-labelledby="private-review-heading" className="space-y-4">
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
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={loading}
              onClick={() => void load(appliedQuery)}
            >
              重試
            </Button>
          </div>
        ) : null}
        {feedback ? (
          <p role="status" className="text-sm text-muted-foreground">
            {feedback}
          </p>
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
        <section aria-labelledby="private-records-heading" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="private-records-heading" className="text-sm font-semibold">
              可作廢的私人查詢
            </h3>
            {records ? (
              <span className="text-xs text-muted-foreground">{records.length} 宗</span>
            ) : null}
          </div>
          <form
            role="search"
            aria-label="搜尋可作廢的私人查詢"
            className="flex flex-wrap items-end gap-2"
            onSubmit={submitSearch}
          >
            <label className="min-w-0 flex-1 text-sm font-medium">
              搜尋私人查詢
              <Input
                value={queryInput}
                onChange={(event) => setQueryInput(event.currentTarget.value)}
                className="mt-1 h-11"
                placeholder="客戶稱呼、電話或樓盤編號"
                maxLength={80}
                disabled={loading}
              />
            </label>
            <Button type="submit" className="h-11" disabled={loading}>
              搜尋
            </Button>
            {appliedQuery ? (
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={loading}
                onClick={() => void clearSearch()}
              >
                清除
              </Button>
            ) : null}
          </form>
          {loading && records === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              載入中…
            </p>
          ) : null}
          {!loading && records?.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">
              {appliedQuery ? "找不到相符的私人查詢。" : "沒有可作廢的私人查詢。"}
            </p>
          ) : null}
          {records?.length ? (
            <ul className="space-y-2">
              {records.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
                >
                  <span className="min-w-0 break-words">
                    {[row.name, row.phone, LEAD_STAGE_LABELS[row.stage], row.recordedByName]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busyId !== null}
                      onClick={() => {
                        setFeedback("");
                        setCorrecting(row);
                      }}
                    >
                      更正
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busyId !== null}
                      onClick={() => {
                        setFeedback("");
                        setVoidReason("duplicate_or_wrong_customer");
                        setVoiding(row);
                      }}
                    >
                      作廢
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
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
        {revisions ? (
          <section aria-labelledby="private-revisions-heading" className="space-y-2">
            <h3 id="private-revisions-heading" className="text-sm font-semibold">
              最近修訂
            </h3>
            {revisions.length ? (
              <ul className="space-y-2">
                {revisions.map((revision) => (
                  <li key={revision.id} className="rounded-lg border p-3 text-sm">
                    <p className="break-words font-medium">
                      {revision.action === "void" ? "作廢" : "更正"} ·{" "}
                      {revision.leadName?.trim() || "私人查詢"}
                    </p>
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {[
                        revision.leadPhone,
                        revision.actorName,
                        formatHkDateTime(revision.createdAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {revisionSummary(revision)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">暫無修訂紀錄。</p>
            )}
          </section>
        ) : null}
      </section>
      {correcting ? (
        <PrivateCorrectionDialog
          leadId={correcting.id}
          version={correcting.version}
          initialChannel={correcting.source === "private_phone" ? "phone" : "whatsapp"}
          mode="manager"
          isCurrent={isCurrent}
          onClose={() => setCorrecting(null)}
          onSubmitted={() => {
            setFeedback("已更正私人查詢");
            void load(appliedQuery);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
