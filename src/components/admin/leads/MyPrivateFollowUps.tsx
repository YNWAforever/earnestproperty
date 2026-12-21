import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  PRIVATE_FOLLOWUP_PRIORITY_LABELS,
  type PrivateFollowUpRow,
} from "@/lib/admin/private-followups";
import { LEAD_SOURCE_LABELS, LEAD_STAGE_LABELS } from "@/lib/admin/glossary";
import { formatHkDateTime } from "@/lib/format";
import {
  createAdminLeadActivity,
  fetchMyPrivateFollowUps,
  recordAdminLeadViewing,
} from "@/lib/neon/admin-data";
import { PrivateCorrectionDialog } from "./PrivateCorrectionDialog";

export function MyPrivateFollowUps({
  isCurrent,
  onChanged,
}: {
  isCurrent: () => boolean;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<PrivateFollowUpRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<{ id: string; action: "viewing" | "followup" } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dueAt, setDueAt] = useState("");
  const [feedback, setFeedback] = useState<{ id: string; message: string } | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<PrivateFollowUpRow | null>(null);
  const requestIdRef = useRef(0);
  const pending = useRef(false);
  const mounted = useRef(true);
  const worklist = useRef<HTMLElement>(null);
  const ready = rows !== null || Boolean(error);
  useEffect(() => {
    if (!ready) return;
    worklist.current?.focus({ preventScroll: true });
    worklist.current?.scrollIntoView({ block: "start" });
  }, [ready]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestIdRef.current += 1;
    };
  }, []);
  const active = () => mounted.current && isCurrent();

  const load = useCallback(async () => {
    if (!mounted.current || !isCurrent()) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError("");
    try {
      const result = await fetchMyPrivateFollowUps();
      if (!mounted.current || !isCurrent() || requestId !== requestIdRef.current) return;
      setRows(result);
    } catch (err) {
      if (!mounted.current || !isCurrent() || requestId !== requestIdRef.current) return;
      setError(adminErrorMessage(err, "未能載入待跟進私人查詢，請重試。"));
    } finally {
      if (mounted.current && isCurrent() && requestId === requestIdRef.current) setLoading(false);
    }
  }, [isCurrent]);

  useEffect(() => {
    void load();
  }, [load]);

  async function recordViewing(row: PrivateFollowUpRow) {
    if (pending.current || !active()) return;
    pending.current = true;
    setBusy({ id: row.id, action: "viewing" });
    setRowError(null);
    setFeedback(null);
    try {
      const result = await recordAdminLeadViewing({ data: { lead_id: row.id } }, active);
      if (!active()) return;
      if (!result?.ok) throw Error("更新失敗");
      setFeedback({
        id: row.id,
        message: result.alreadyRecorded ? "此查詢已有睇樓紀錄" : "已記錄已約睇樓",
      });
      onChanged();
      await load();
    } catch (err) {
      if (active()) {
        setRowError({
          id: row.id,
          message: adminErrorMessage(err, "未能記錄已約睇樓，請重試。"),
        });
      }
    } finally {
      pending.current = false;
      if (active()) setBusy(null);
    }
  }

  async function saveFollowUp(event: FormEvent<HTMLFormElement>, row: PrivateFollowUpRow) {
    event.preventDefault();
    if (pending.current || uncertainId === row.id || !active()) return;
    const due = dueAt ? new Date(dueAt) : null;
    if (!due || !Number.isFinite(due.getTime()) || due.getTime() <= Date.now()) {
      setRowError({ id: row.id, message: "請選擇將來嘅跟進日期及時間。" });
      return;
    }
    pending.current = true;
    setBusy({ id: row.id, action: "followup" });
    setRowError(null);
    setFeedback(null);
    try {
      const result = await createAdminLeadActivity(
        {
          data: {
            lead_id: row.id,
            activity_type: "follow_up",
            body: "私人查詢跟進",
            due_at: due.toISOString(),
            completed_at: null,
          },
        },
        active,
      );
      if (!active()) return;
      if (!result) throw Error("更新失敗");
      setEditingId(null);
      setDueAt("");
      setFeedback({ id: row.id, message: "已設定跟進日期" });
      onChanged();
      await load();
    } catch {
      if (active()) {
        setUncertainId(row.id);
        setRowError({
          id: row.id,
          message: "未能確認跟進日期是否已儲存，請查看查詢核對。",
        });
      }
    } finally {
      pending.current = false;
      if (active()) setBusy(null);
    }
  }

  return (
    <section
      id="my-private-followups"
      ref={worklist}
      tabIndex={-1}
      aria-labelledby="my-private-followups-heading"
      className="scroll-mt-4 rounded-lg border bg-card p-4 focus-visible:outline-ring sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="my-private-followups-heading" className="text-base font-semibold">
          待跟進私人查詢
        </h2>
        {rows ? <span className="text-sm text-muted-foreground">{rows.length} 宗</span> : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">先處理逾期，再處理未設定下一步。</p>
      {error ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11"
            disabled={loading}
            onClick={() => void load()}
          >
            重試
          </Button>
        </div>
      ) : null}
      {rows === null && loading ? <Skeleton className="mt-4 h-48 w-full rounded-lg" /> : null}
      {rows?.length === 0 ? (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          暫時冇由你跟進嘅未結束私人查詢。
        </p>
      ) : null}
      {rows?.length ? (
        <ul className="mt-4 space-y-3">
          {rows.map((row) => {
            const listing = row.propertyTitle
              ? `${row.propertyTitle}${row.listingNo ? ` · #${row.listingNo}` : ""}`
              : row.listingNo
                ? `#${row.listingNo}`
                : null;
            const dueText = row.nextFollowUpAt ? formatHkDateTime(row.nextFollowUpAt) : null;
            const lastTouched = formatHkDateTime(row.lastTouchedAt);
            const stage = LEAD_STAGE_LABELS[row.stage] ?? row.stage;
            const channel = LEAD_SOURCE_LABELS[row.source] ?? row.source;
            const isEditing = editingId === row.id;
            return (
              <li key={row.id} className="rounded-lg border p-3 sm:p-4">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-semibold">
                      {row.name?.trim() || "未提供稱呼"}
                    </h3>
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">
                      {row.phone ?? "未提供電話"}
                    </p>
                  </div>
                  <Badge
                    variant={
                      row.priority === "overdue"
                        ? "destructive"
                        : row.priority === "scheduled"
                          ? "secondary"
                          : "outline"
                    }
                  >
                    {PRIVATE_FOLLOWUP_PRIORITY_LABELS[row.priority]}
                  </Badge>
                </div>
                <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                  <p className="break-words">
                    {[channel, stage, listing].filter(Boolean).join(" · ")}
                  </p>
                  {row.isReassigned ? (
                    <p className="break-words">原記錄人：{row.recorderName} · 現時由你跟進</p>
                  ) : null}
                  {row.priority === "overdue" && dueText ? (
                    <p className="text-destructive">原定跟進：{dueText}</p>
                  ) : null}
                  {row.priority === "scheduled" && dueText ? <p>下次跟進：{dueText}</p> : null}
                  {lastTouched ? <p>最後更新：{lastTouched}</p> : null}
                </div>
                {feedback?.id === row.id ? (
                  <p role="status" className="mt-2 text-sm">
                    {feedback.message}
                  </p>
                ) : null}
                {rowError?.id === row.id ? (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {rowError.message}
                  </p>
                ) : null}
                {uncertainId !== row.id && !isEditing ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busy !== null}
                      onClick={() => {
                        setEditingId(row.id);
                        setDueAt("");
                        setRowError(null);
                        setFeedback(null);
                      }}
                    >
                      加跟進日期
                    </Button>
                    <Button
                      type="button"
                      className="h-11"
                      disabled={busy !== null}
                      onClick={() => void recordViewing(row)}
                    >
                      {busy?.id === row.id && busy.action === "viewing" ? "儲存中…" : "已約睇樓"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busy !== null}
                      onClick={() => setCorrecting(row)}
                    >
                      申請更正
                    </Button>
                  </div>
                ) : null}
                {isEditing && uncertainId !== row.id ? (
                  <form
                    noValidate
                    className="mt-3 rounded-md border bg-muted/30 p-3"
                    onSubmit={(event) => void saveFollowUp(event, row)}
                    onChange={() => {
                      if (rowError?.id === row.id) setRowError(null);
                    }}
                  >
                    <label className="block text-sm font-medium">
                      跟進日期及時間
                      <Input
                        type="datetime-local"
                        value={dueAt}
                        disabled={busy !== null}
                        className="mt-1 h-11"
                        onChange={(event) => setDueAt(event.currentTarget.value)}
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="submit" className="h-11" disabled={busy !== null}>
                        {busy?.id === row.id && busy.action === "followup" ? "儲存中…" : "儲存跟進"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        disabled={busy !== null}
                        onClick={() => {
                          setEditingId(null);
                          setDueAt("");
                          setRowError(null);
                        }}
                      >
                        返回
                      </Button>
                    </div>
                  </form>
                ) : null}
                <div className="mt-2 flex justify-end">
                  <Button asChild variant="ghost" size="sm" className="h-11">
                    <Link to="/admin/leads" search={{ lead: row.id }}>
                      查看查詢
                    </Link>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {correcting ? (
        <PrivateCorrectionDialog
          leadId={correcting.id}
          version={correcting.version}
          initialChannel={correcting.source === "private_phone" ? "phone" : "whatsapp"}
          isCurrent={isCurrent}
          onClose={() => setCorrecting(null)}
          onSubmitted={() => {
            setFeedback({ id: correcting.id, message: "已提交更正申請" });
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}
