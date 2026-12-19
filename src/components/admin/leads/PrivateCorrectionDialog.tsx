import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { LEAD_SOURCE_LABELS } from "@/lib/admin/glossary";
import {
  correctPrivateEnquiryRecord,
  requestPrivateEnquiryCorrection,
} from "@/lib/neon/admin-data";
import {
  privateCorrectionRequestSchema,
  type PrivateListingOption,
} from "@/lib/neon/admin-write-schemas";
import { PrivateListingLookup } from "./PrivateListingLookup";

export function PrivateCorrectionDialog({
  leadId,
  version,
  initialChannel = "whatsapp",
  mode = "request",
  isCurrent,
  onClose,
  onSubmitted,
}: {
  leadId: string;
  version: string;
  initialChannel?: "whatsapp" | "phone";
  mode?: "request" | "manager";
  isCurrent: () => boolean;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const managerMode = mode === "manager";
  const [requestId] = useState(() => crypto.randomUUID());
  const [listingQuery, setListingQuery] = useState("");
  const [listingSelected, setListingSelected] = useState<PrivateListingOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !isCurrent()) return;
    const data = new FormData(event.currentTarget);
    const raw: Record<string, unknown> = {
      requestId,
      leadId,
      expectedVersion: version,
      channel: data.get("channel"),
      reason: data.get("reason"),
    };
    if (listingQuery.trim()) raw.listingNo = listingQuery.trim();
    if (listingSelected && listingSelected.publicListingNo === listingQuery.trim())
      raw.dealType = listingSelected.dealType;
    const input = privateCorrectionRequestSchema.safeParse(raw);
    if (!input.success) {
      setError("請選擇渠道並填寫原因。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = managerMode
        ? await correctPrivateEnquiryRecord({ data: input.data }, isCurrent)
        : await requestPrivateEnquiryCorrection({ data: input.data }, isCurrent);
      if (!isCurrent()) return;
      if (!result.ok) {
        setError(
          result.error === "NO_CHANGES"
            ? "資料沒有變更。"
            : result.error === "LISTING_UNAVAILABLE"
              ? "找不到相符的公開樓盤。"
              : result.error === "SUPERSEDED"
                ? managerMode
                  ? "查詢已被更新，請重新整理後再更正。"
                  : "查詢已被更新，請重新開啟後再申請。"
                : managerMode
                  ? "未能更正私人查詢。"
                  : "未能提交更正申請。",
        );
        return;
      }
      onSubmitted();
      onClose();
    } catch {
      if (isCurrent())
        setError(
          managerMode
            ? "未能確認更正是否已儲存，請再試一次。"
            : "未能確認申請是否已提交，請再試一次。",
        );
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] gap-3 overflow-y-auto rounded-lg p-4 sm:p-6">
        <DialogTitle>{managerMode ? "更正私人查詢" : "申請更正"}</DialogTitle>
        <DialogDescription>
          {managerMode
            ? "只可更正渠道或樓盤；會保留修訂紀錄。"
            : "只可更正渠道或樓盤，須由主管批准。"}
        </DialogDescription>
        <form onSubmit={submit}>
          <fieldset className="space-y-3 text-sm font-medium" disabled={busy}>
            <fieldset className="grid grid-cols-2 gap-2">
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
                    defaultChecked={channel === initialChannel}
                    className="size-4 accent-primary"
                  />
                  {channel === "whatsapp"
                    ? LEAD_SOURCE_LABELS.private_whatsapp
                    : LEAD_SOURCE_LABELS.phone}
                </label>
              ))}
            </fieldset>
            <PrivateListingLookup
              query={listingQuery}
              selected={listingSelected}
              disabled={busy}
              isCurrent={isCurrent}
              onQueryChange={(value) => {
                setListingQuery(value);
                setListingSelected(null);
              }}
              onSelect={(option) => {
                setListingQuery(option.publicListingNo);
                setListingSelected(option);
              }}
            />
            <label className="block">
              原因
              <Textarea name="reason" rows={2} className="mt-1 min-h-16" maxLength={500} required />
            </label>
          </fieldset>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" className="h-11" disabled={busy}>
              {busy ? (managerMode ? "儲存中…" : "提交中…") : managerMode ? "儲存更正" : "提交申請"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
