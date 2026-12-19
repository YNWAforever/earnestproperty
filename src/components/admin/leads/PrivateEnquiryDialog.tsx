import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useDirtyCloseGuard, useRouteLeaveGuard } from "@/hooks/use-unsaved-changes-guard";
import { ADMIN_TERMS, LEAD_SOURCE_LABELS } from "@/lib/admin/glossary";
import { recordPrivateEnquiry, requestPrivateEnquiryHandoff } from "@/lib/neon/admin-data";
import { privateEnquirySchema, type PrivateListingOption } from "@/lib/neon/admin-write-schemas";
import { PrivateEnquiryNextStep } from "./PrivateEnquiryNextStep";
import { PrivateListingLookup } from "./PrivateListingLookup";

const refusalMessages = {
  restricted: "未能為此號碼新增查詢，請聯絡主管核對。",
  other_owner: "這個電話已有其他同事跟進。",
  conflict: "上次提交嘅資料有變，請先到客戶查詢核對記錄。",
  staff_number: "這是同事或通知號碼，請輸入客戶電話。",
  listing_not_found: "找不到相符的公開樓盤，請核對樓盤編號或留空。",
};

export function PrivateEnquiryDialog({
  isCurrent,
  onClose,
  onCreated,
  onChanged,
  onOpenLead,
}: {
  isCurrent: () => boolean;
  onClose: () => void;
  onCreated: () => void;
  onChanged: () => void;
  onOpenLead: (leadId: string) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nextBusy, setNextBusy] = useState(false);
  const [error, setError] = useState("");
  const [chooseDeal, setChooseDeal] = useState(false);
  const [listingQuery, setListingQuery] = useState("");
  const [listingSelected, setListingSelected] = useState<PrivateListingOption | null>(null);
  const [existingId, setExistingId] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [handoffPhone, setHandoffPhone] = useState<string | null>(null);
  const [handoffNote, setHandoffNote] = useState("");
  const handoffRequestId = useRef(crypto.randomUUID());
  const pending = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const active = () => mounted.current && isCurrent();
  const { requestClose, dialog } = useDirtyCloseGuard({ isDirty: dirty, onClose });
  const { dialog: leaveDialog } = useRouteLeaveGuard(dirty);

  function clearRefusals() {
    setError("");
    setExistingId(null);
    setHandoffPhone(null);
    setHandoffNote("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || existingId || createdId || !active()) return;
    const data = new FormData(event.currentTarget);
    const raw: Record<string, unknown> = {
      ...Object.fromEntries(data),
      listingNo: listingQuery,
      requestId,
    };
    const selectedDeal =
      listingSelected && listingSelected.publicListingNo === listingQuery.trim()
        ? listingSelected.dealType
        : undefined;
    if (selectedDeal) raw.dealType = selectedDeal;
    const input = privateEnquirySchema.safeParse(raw);
    if (!input.success) {
      const field = input.error.issues[0]?.path[0];
      setError(field === "phone" ? "請輸入一個有效的聯絡電話。" : "請填寫客戶稱呼。");
      if (typeof field === "string")
        event.currentTarget.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await recordPrivateEnquiry({ data: input.data }, active);
      if (!active()) return;
      if (result.status === "choose_deal") setChooseDeal(true);
      else if (result.status === "other_owner") {
        setHandoffPhone(input.data.phone);
        setError(refusalMessages.other_owner);
      } else if (!("leadId" in result)) setError(refusalMessages[result.status]);
      else if (result.status === "existing") setExistingId(result.leadId);
      else {
        setDirty(false);
        setCreatedId(result.leadId);
        onCreated();
      }
    } catch {
      if (active()) setError("未能確認是否已儲存，請保留原有資料再重試。");
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  }

  async function requestHandoff() {
    if (!handoffPhone || pending.current || !active()) return;
    pending.current = true;
    setBusy(true);
    setHandoffNote("");
    try {
      const result = await requestPrivateEnquiryHandoff(
        { data: { requestId: handoffRequestId.current, phone: handoffPhone } },
        active,
      );
      if (!active()) return;
      if (result.status === "approved" && result.leadId) {
        setDirty(false);
        onOpenLead(result.leadId);
        return;
      }
      if (result.status === "already_owned") {
        setDirty(false);
        onOpenLead(result.leadId);
        return;
      }
      if (result.status === "pending") setHandoffNote("已交主管處理。");
      else if (result.status === "declined") setHandoffNote("主管未批准這次接手。");
      else if (result.status === "approved" || result.status === "superseded")
        setHandoffNote("這次申請已結束，請重新核對。");
      else setHandoffNote("未能提交接手申請，請聯絡主管核對。");
    } catch {
      if (active()) setHandoffNote("未能確認申請是否已提交，請保留資料再重試。");
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !pending.current && !nextBusy) requestClose();
        }}
      >
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] gap-3 overflow-y-auto rounded-lg p-4 sm:p-6">
          <DialogTitle>
            {createdId ? "私人查詢已記錄" : ADMIN_TERMS.recordPrivateEnquiry}
          </DialogTitle>
          <DialogDescription>
            {createdId ? "已加入客戶查詢。" : "只作內部記錄，不會發送訊息。"}
          </DialogDescription>
          {createdId ? (
            <PrivateEnquiryNextStep
              leadId={createdId}
              isCurrent={isCurrent}
              onChanged={onChanged}
              onBusyChange={setNextBusy}
              onClose={onClose}
              onOpenLead={onOpenLead}
            />
          ) : (
            <form
              autoComplete="off"
              onSubmit={submit}
              onChange={() => {
                setDirty(true);
                clearRefusals();
              }}
            >
              <fieldset className="min-w-0 space-y-3 text-sm font-medium" disabled={busy}>
                <fieldset className="grid min-w-0 grid-cols-[auto_1fr] gap-2">
                  <legend className="mb-1">聯絡方式</legend>
                  {(["whatsapp", "phone"] as const).map((channel) => (
                    <label
                      key={channel}
                      className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border px-2 has-[:checked]:border-primary has-[:checked]:bg-muted"
                    >
                      <input
                        type="radio"
                        name="channel"
                        value={channel}
                        defaultChecked={channel === "whatsapp"}
                        className="size-4 accent-primary"
                      />
                      {channel === "whatsapp"
                        ? LEAD_SOURCE_LABELS.private_whatsapp
                        : LEAD_SOURCE_LABELS.phone}
                    </label>
                  ))}
                </fieldset>
                <label className="block">
                  客戶稱呼
                  <Input name="name" className="mt-1 h-11" required maxLength={80} />
                </label>
                <label className="block">
                  聯絡電話
                  <Input name="phone" type="tel" className="mt-1 h-11" required maxLength={48} />
                </label>
                <PrivateListingLookup
                  query={listingQuery}
                  selected={listingSelected}
                  disabled={busy}
                  isCurrent={isCurrent}
                  onQueryChange={(value) => {
                    setListingQuery(value);
                    setListingSelected(null);
                    setChooseDeal(false);
                  }}
                  onSelect={(option) => {
                    setListingQuery(option.publicListingNo);
                    setListingSelected(option);
                    setChooseDeal(false);
                    setDirty(true);
                    clearRefusals();
                  }}
                />
                {chooseDeal && !listingSelected ? (
                  <fieldset className="flex gap-4">
                    <legend role="status">同一編號有租盤及售盤，請選擇</legend>
                    {(["rent", "sale"] as const).map((deal) => (
                      <label key={deal} className="flex min-h-11 cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          name="dealType"
                          value={deal}
                          required
                          className="size-4 accent-primary"
                        />
                        {deal === "rent" ? "租盤" : "售盤"}
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <label className="block">
                  備註（選填）
                  <Textarea name="note" rows={2} className="mt-1 min-h-16" maxLength={1000} />
                </label>
              </fieldset>
              {error ? (
                <p role="alert" className="mt-3 text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              {existingId ? (
                <p role="status" className="mt-3 text-sm">
                  這個電話已有跟進中的查詢。新填的資料未有儲存。
                </p>
              ) : null}
              {handoffNote ? (
                <p role="status" className="mt-3 text-sm">
                  {handoffNote}
                </p>
              ) : null}
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={busy}
                  onClick={requestClose}
                >
                  取消
                </Button>
                {handoffPhone && !handoffNote.startsWith("已交") ? (
                  <Button
                    type="button"
                    className="h-11"
                    disabled={busy}
                    onClick={() => void requestHandoff()}
                  >
                    請主管處理
                  </Button>
                ) : existingId ? (
                  <Button
                    type="button"
                    className="h-11"
                    onClick={() => active() && onOpenLead(existingId)}
                  >
                    開啟現有查詢
                  </Button>
                ) : (
                  <Button type="submit" className="h-11" disabled={busy}>
                    {busy ? "儲存中…" : "儲存查詢"}
                  </Button>
                )}
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {dialog}
      {leaveDialog}
    </>
  );
}
