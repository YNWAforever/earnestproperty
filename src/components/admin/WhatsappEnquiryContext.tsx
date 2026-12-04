import { PropertyFollowup } from "./whatsapp/PropertyFollowup";
import { EnquiryResolutionPanel } from "@/components/admin/whatsapp/EnquiryResolutionPanel";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { useCallback, useEffect, useState } from "react";
import { getWhatsappAssignment, getWhatsappEnquiryQueue } from "@/lib/neon/whatsapp-assignment";
import { AdminTechnicalDetails } from "@/components/admin/AdminTechnicalDetails";
import type { AssignmentContextView } from "@/lib/whatsapp-enquiries/assignment-view.js";
import { ASSIGNMENT_STATE_LABELS } from "@/lib/admin/glossary";
import { enquiryQueueRowText, placementSourceText } from "@/lib/admin/plain-copy";
import { EnquiryEpisodeSummary } from "@/components/admin/plain-copy-parts";
type Episode = AssignmentContextView["enquiries"][number];
export function WhatsappEnquiryContext({
  conversationId,
  refreshKey,
  selectedId,
  onSelect,
  hideHeading = false,
  propertyReviewCurrent,
}: {
  conversationId: string;
  refreshKey?: string;
  selectedId: string;
  onSelect: (id: string) => void;
  hideHeading?: boolean;
  propertyReviewCurrent?: () => boolean;
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof getWhatsappAssignment>> | null>(
    null,
  );
  const [networkError, setNetworkError] = useState(false);
  const [resolutionId, setResolutionId] = useState<string | null>(null);
  const [resolutionBusy, setResolutionBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const refreshEvidence = useCallback(() => setRetry((value) => value + 1), []);
  useEffect(() => {
    let cancelled = false;
    setNetworkError(false);
    getWhatsappAssignment({ conversationId })
      .then((value) => {
        if (!cancelled) setResult(value);
      })
      .catch(() => {
        if (!cancelled) setNetworkError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, refreshKey, retry]);
  const resolutionDialog = (
    <Dialog
      key="resolution-dialog"
      open={resolutionId !== null}
      onOpenChange={(open) => {
        if (!open && !resolutionBusy) setResolutionId(null);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>本次查詢例外修正</DialogTitle>
        <DialogDescription>
          只查看及修改本次查詢；儲存不會發送訊息或轉移整段對話。
        </DialogDescription>
        {resolutionId ? (
          <EnquiryResolutionPanel
            key={resolutionId}
            inquiryId={resolutionId}
            onBusyChange={setResolutionBusy}
            onReadback={refreshEvidence}
            onClose={() => setResolutionId(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
  if (networkError || result?.kind === "error") {
    const message = networkError
      ? "網絡暫時無法連接。"
      : result?.code === "unauthenticated"
        ? "登入已失效，請重新登入。"
        : result?.code === "forbidden"
          ? "沒有查看此對話分派證據的權限。"
          : result?.code === "not_found"
            ? "找不到此對話。"
            : result?.code === "schema_unavailable"
              ? "分派證據功能暫時未備妥。"
              : "未能載入查詢及分派證據。";
    return (
      <>
        <div role="alert" className="space-y-2 p-4 text-sm text-destructive">
          <p>
            {message}
            {result?.kind === "error" ? `（參考編號：${result.requestId}）` : null}
          </p>
          <button
            type="button"
            className="underline"
            onClick={() => setRetry((value) => value + 1)}
          >
            重新整理
          </button>
        </div>
        {resolutionDialog}
      </>
    );
  }
  const context = result?.kind === "ok" ? result.context : null;
  if (!context) return resolutionDialog;
  const episodes: Episode[] = context.enquiries ?? [];
  const selected = selectedId
    ? episodes.find((episode) => episode.id === selectedId)
    : episodes.length === 1
      ? episodes[0]
      : null;
  const followup = selected?.followup;
  const diagnostics = context.diagnostics;
  return (
    <>
      <section
        className="max-h-32 shrink-0 space-y-2 overflow-y-auto border-b bg-muted/20 p-4"
        aria-label="查詢及分派證據"
      >
        {hideHeading ? null : <h3 className="font-semibold">查詢跟進</h3>}
        {followup ? (
          <p className="text-sm">
            跟進負責人：{followup.name} · 分派：按預設規則（跟進通知
            {followup.state === "delivered" ? "已送達" : "已交 WhatsApp 發送"}）
          </p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              配對建議：
              {context.proposedStaffName ??
                (context.proposed ? "同事名稱待核實" : "需要總台人工處理")}
            </p>
            <p className="text-sm">
              已確認負責人：
              {context.confirmedStaffName ??
                (context.confirmed ? "負責同事名稱待核實" : "尚未確認")}
              {" · 分派："}
              {context.assignmentState
                ? (ASSIGNMENT_STATE_LABELS[context.assignmentState] ?? "狀態待核實")
                : "未要求"}
            </p>
          </>
        )}
        {context.desired ? (
          <p className="text-sm">
            要求分派至：{context.desiredStaffName ?? "未命名同事"}（待確認）
          </p>
        ) : null}
        <label className="block text-sm">
          本次回覆對應查詢
          <select
            className="ml-2 rounded border p-2"
            value={selectedId}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">{episodes.length === 1 ? "自動對應唯一查詢" : "請選擇查詢"}</option>
            {episodes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.property ?? "一般查詢"} ·{" "}
                {e.dealType === "sale" ? "售" : e.dealType === "rent" ? "租" : "未指定交易"} ·{" "}
                {placementSourceText(e.source)}
              </option>
            ))}
          </select>
        </label>
        {episodes.map((e) => (
          <article key={e.id} className="rounded border p-2 text-sm">
            <EnquiryEpisodeSummary e={e}>
              <p>
                指定同事：
                {e.requestedStaffName ?? (e.requested ? "指定同事名稱待核實" : "沒有指定")}
                {" · "}
                {e.review ? "需要核實關聯" : "已有關聯"}
              </p>
              {propertyReviewCurrent &&
                e.property &&
                (e.id === selectedId || (!selectedId && episodes.length === 1)) && (
                  <PropertyFollowup key={e.id} inquiryId={e.id} current={propertyReviewCurrent} />
                )}
              {e.review ? (
                <button type="button" className="underline" onClick={() => setResolutionId(e.id)}>
                  查看及修正本次查詢
                </button>
              ) : null}
            </EnquiryEpisodeSummary>
          </article>
        ))}
        <p className="text-xs text-muted-foreground">
          服務期限與 WhatsApp 24 小時回覆窗口分開計算。接納發送不代表送達。
        </p>
      </section>
      <AdminTechnicalDetails
        className="max-h-24 shrink-0 overflow-y-auto border-b px-4 py-2 text-xs text-muted-foreground"
        rows={
          diagnostics
            ? [
                { label: "配對原因", value: diagnostics.proposalReason },
                { label: "建議同事 ID", value: diagnostics.proposedStaffId ?? "—" },
                { label: "已確認同事 ID", value: diagnostics.confirmedStaffId ?? "—" },
                { label: "分派狀態代碼", value: context.assignmentState ?? "—" },
                { label: "要求分派同事 ID", value: diagnostics.desiredStaffId ?? "—" },
                { label: "目前負責同事 ID", value: diagnostics.assignedAgentId ?? "—" },
                { label: "分派要求編號", value: diagnostics.requestId ?? "—" },
                { label: "保護分派", value: diagnostics.assignmentLock ? "是" : "否" },
                {
                  label: "供應商證據",
                  value: diagnostics.evidence ? JSON.stringify(diagnostics.evidence) : "—",
                },
                ...diagnostics.enquiries.map((e) => ({
                  label: "查詢 ID",
                  value: `${e.id} · 指定同事 ID：${e.requestedStaffId ?? "—"}`,
                })),
              ]
            : null
        }
      />
      {resolutionDialog}
    </>
  );
}
export function WhatsappEnquiryQueue() {
  const { user, loading } = useNeonAuth();
  const [rows, setRows] = useState<Awaited<ReturnType<typeof getWhatsappEnquiryQueue>>>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (loading || !user) return;
    let cancelled = false;
    getWhatsappEnquiryQueue()
      .then((v) => {
        if (!cancelled) setRows(v);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user, loading]);
  return (
    <section className="my-4 rounded border p-4">
      <h2 className="font-semibold">WhatsApp 查詢待辦</h2>
      {error ? (
        <p>未能載入；需要管理員或經理權限。</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            最多顯示 100 項；未確認分派、待人手回覆及需要核實的查詢。服務期限未設定時不計逾時。
          </p>
          {rows.map((r) => (
            <a
              className="my-2 block rounded border p-2 text-sm underline"
              key={String(r.id)}
              href={`/admin/whatsapp?conversation=${encodeURIComponent(String(r.conversation_id))}`}
            >
              {enquiryQueueRowText(r)}
            </a>
          ))}
        </>
      )}
    </section>
  );
}
