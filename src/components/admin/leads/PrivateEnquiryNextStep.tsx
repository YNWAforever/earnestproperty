import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { createAdminLeadActivity, recordAdminLeadViewing } from "@/lib/neon/admin-data";

type DoneAction = "followup" | "viewing";

export function PrivateEnquiryNextStep({
  leadId,
  isCurrent,
  onChanged,
  onBusyChange,
  onClose,
  onOpenLead,
}: {
  leadId: string;
  isCurrent: () => boolean;
  onChanged: () => void;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onOpenLead: (leadId: string) => void;
}) {
  const [mode, setMode] = useState<"actions" | "followup">("actions");
  const [done, setDone] = useState<DoneAction | null>(null);
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState<"followup" | "viewing" | null>(null);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const active = () => mounted.current && isCurrent();

  async function recordViewing() {
    if (pending.current || done || !active()) return;
    pending.current = true;
    setBusy("viewing");
    setError("");
    onBusyChange(true);
    try {
      const result = await recordAdminLeadViewing({ data: { lead_id: leadId } }, active);
      if (!active()) return;
      if (!result?.ok) throw Error("更新失敗");
      setDone("viewing");
      onChanged();
    } catch (err) {
      if (active()) setError(adminErrorMessage(err, "未能記錄已約睇樓，請重試。"));
    } finally {
      pending.current = false;
      if (active()) {
        setBusy(null);
        onBusyChange(false);
      }
    }
  }

  async function saveFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || done || uncertain || !active()) return;
    const due = dueAt ? new Date(dueAt) : null;
    if (!due || !Number.isFinite(due.getTime()) || due.getTime() <= Date.now()) {
      setError("請選擇將來嘅跟進日期及時間。");
      return;
    }
    pending.current = true;
    setBusy("followup");
    setError("");
    onBusyChange(true);
    try {
      const result = await createAdminLeadActivity(
        {
          data: {
            lead_id: leadId,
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
      setDone("followup");
      onChanged();
    } catch {
      if (active()) {
        setUncertain(true);
        setError("未能確認跟進日期是否已儲存，請開啟客戶查詢核對。");
      }
    } finally {
      pending.current = false;
      if (active()) {
        setBusy(null);
        onBusyChange(false);
      }
    }
  }

  return (
    <div>
      <h3 className="text-sm font-semibold">下一步</h3>
      {mode === "followup" && !done ? (
        <form onSubmit={saveFollowUp} noValidate onChange={() => setError("")}>
          <label className="mt-3 block text-sm font-medium">
            跟進日期及時間
            <Input
              type="datetime-local"
              value={dueAt}
              disabled={busy !== null}
              className="mt-1 h-11"
              onChange={(event) => setDueAt(event.currentTarget.value)}
            />
          </label>
          {error ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy !== null}
              onClick={() => {
                setMode("actions");
                setDueAt("");
                setError("");
              }}
            >
              返回
            </Button>
            <Button type="submit" className="h-11" disabled={busy !== null}>
              {busy === "followup" ? "儲存中…" : "儲存跟進"}
            </Button>
          </div>
        </form>
      ) : done ? (
        <>
          <p role="status" className="mt-3 text-sm">
            {done === "viewing" ? "已記錄已約睇樓" : "已設定跟進日期"}
          </p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" className="h-11" onClick={onClose}>
              完成
            </Button>
            <Button type="button" className="h-11" onClick={() => active() && onOpenLead(leadId)}>
              查看客戶查詢
            </Button>
          </div>
        </>
      ) : (
        <>
          {uncertain ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          ) : (
            <>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  className="h-11"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode("followup");
                    setError("");
                  }}
                >
                  加跟進日期
                </Button>
                <Button
                  type="button"
                  className="h-11"
                  disabled={busy !== null}
                  onClick={() => void recordViewing()}
                >
                  {busy === "viewing" ? "儲存中…" : "已約睇樓"}
                </Button>
              </div>
              {error ? (
                <p role="alert" className="mt-2 text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy !== null}
              onClick={onClose}
            >
              完成
            </Button>
            <Button
              type="button"
              className="h-11"
              disabled={busy !== null}
              onClick={() => active() && onOpenLead(leadId)}
            >
              查看客戶查詢
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
