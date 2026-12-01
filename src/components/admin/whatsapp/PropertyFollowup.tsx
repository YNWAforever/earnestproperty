import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { queuePropertyAlert, reviewPropertyAlert } from "@/lib/neon/property-followup";

const states: Record<string, string> = {
  ready: "可補發",
  queued: "已排期",
  dispatching: "發送中",
  accepted: "供應商已接納",
  delivered: "已送達",
  unknown: "送達結果未明",
  suppressed: "已停止發送",
  failed: "發送失敗",
  cancelled: "已取消",
  unsent: "未有發送",
  unavailable: "未能核實原有樓盤或收件資格",
};
export function PropertyFollowup({
  inquiryId,
  current,
}: {
  inquiryId: string;
  current: () => boolean;
}) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof reviewPropertyAlert>> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const valid = () => mounted.current && current();
  async function run(approve: boolean) {
    if (!valid() || busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (approve && preview?.target) {
        const queued = await queuePropertyAlert({ inquiryId, target: preview.target }, valid);
        if (valid()) setNotice(queued ? "已批准並排期發送。" : "狀態已變，請核對最新紀錄。");
      }
      const next = await reviewPropertyAlert(inquiryId, valid);
      if (valid()) setPreview(next);
    } catch (error) {
      if (valid()) {
        setPreview(null);
        setNotice(error instanceof Error ? error.message : "未能核對通知紀錄。");
      }
    } finally {
      if (valid()) setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(false)}>
        核對樓盤跟進通知
      </Button>
      {preview && (
        <p>
          {preview.listing} · {preview.recipient} · {states[preview.state] ?? preview.state}
        </p>
      )}
      {preview?.target && !preview.previewOnly && (
        <Button type="button" size="sm" disabled={busy} onClick={() => run(true)}>
          批准補發 {preview.listing} 給{preview.recipient}
        </Button>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
