import { useWorkspaceCurrent } from "@/hooks/use-workspace-current";
import { useEffect, useState } from "react";
import { fetchWhatsappServiceHealth } from "@/lib/neon/whatsapp-service-health";
import { Button } from "@/components/ui/button";
import { whatsappHealthReasonLabel, whatsappHealthStateLabel } from "./whatsapp-health-copy";
import {
  whatsappAutomationStatus,
  whatsappAutomationStatusText,
} from "@/lib/whatsapp-enquiries/service-automation-status";

const labels: Record<string, string> = {
  opens: "連結開啟（不代表查詢）",
  enquiries: "已關聯客戶查詢",
  attributable: "有來源憑證的查詢",
  confirmedAssignments: "已確認分派的對話",
  humanResponses: "已核實真人首回覆",
  surveyAnswers: "已回答問卷",
};
const state = whatsappHealthStateLabel;

export function WhatsappServiceHealth({
  isWorkspaceCurrent,
}: {
  isWorkspaceCurrent?: () => boolean;
}) {
  const isCurrent = useWorkspaceCurrent(isWorkspaceCurrent);
  const [health, setHealth] = useState<Awaited<
    ReturnType<typeof fetchWhatsappServiceHealth>
  > | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function refresh() {
    if (!isCurrent()) return;
    setLoading(true);
    try {
      const value = await fetchWhatsappServiceHealth();
      if (!isCurrent()) return;
      setHealth(value);
      setError("");
    } catch {
      if (!isCurrent()) return;
      setError("未能載入服務狀態；需要管理員或經理權限。");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    fetchWhatsappServiceHealth()
      .then((value) => {
        if (active && isCurrent()) setHealth(value);
      })
      .catch(() => {
        if (active && isCurrent()) setError("未能載入服務狀態；需要管理員或經理權限。");
      });
    return () => {
      active = false;
    };
  }, [isCurrent]);
  const globalAutomation = whatsappAutomationStatus(health);
  return (
    <section className="my-4 space-y-3 rounded border p-4" aria-label="WhatsApp 服務健康">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">WhatsApp 服務流程</h2>
        <Button variant="outline" disabled={loading} onClick={() => void refresh()}>
          更新服務狀態
        </Button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {health ? (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <p>
              全站自動回覆：
              <strong>{whatsappAutomationStatusText(globalAutomation)}</strong>
            </p>
            <p>客戶來訊：待核實（未確認接收）</p>
          </div>
          {!health.schemaAvailable ? (
            <p className="text-sm text-destructive">資料表尚未齊備，服務暫時不能運作。</p>
          ) : null}
          {health.reasons.length ? (
            <ul
              aria-label="需要處理的服務問題"
              className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              {health.reasons.map((reason) => (
                <li key={reason}>{whatsappHealthReasonLabel(reason)}</li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-1 text-sm sm:grid-cols-2">
            <p>接單分派：{state(health.runtime.assignment.state)}</p>
            <p>客戶回覆：{state(health.runtime.customerReply.state)}</p>
            <p>同事手機通知（可選）：{state(health.runtime.staffWhatsappText.state)}</p>
            <p>同事模板：{state(health.runtime.staffWhatsappTemplate.state)}</p>
          </div>
          <p className="text-sm">
            已到期工作：{health.overdueJobs} · 分派未明：{health.routingUnknown} · 發送未明：
            {health.sendingUnknown} · 問卷受阻：{health.blockedSurveys}
          </p>
          <p className="rounded-md border bg-muted/40 p-3 text-sm">
            未知發送／分派先核對供應商證據，不直接重試；供應商接受不等於手機送達。
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {Object.entries(health.counts).map(([key, value]) => (
              <div key={key} className="rounded bg-muted p-2 text-sm">
                {labels[key]}：{health.schemaAvailable ? value : "未有資料"}
              </div>
            ))}
          </div>
          <details data-wa-service-details className="rounded-md border px-3 py-2 text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">進階服務資料</summary>
            <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
              <p>
                模式：{health.mode} · 全站自動回覆開關：
                {health.serviceEnabled ? "已設定開啟" : "關閉"} · 必要資料表：
                {health.schemaAvailable ? "已具備" : "缺失，服務受阻"}
              </p>
              <p>客戶來訊：待核實（需簽名 webhook 及耐久收件讀回）</p>
              <p>
                生效政策：
                {health.policy.version == null
                  ? "沒有已批准且生效的版本"
                  : `v${health.policy.version} · ${health.policy.purpose ?? "未註明用途"} · ${health.policy.timezone ?? "時區未核實"}`}
                ；工作容許延遲：
                {health.policy.workerLagSeconds == null
                  ? "未設定"
                  : `${health.policy.workerLagSeconds} 秒`}
              </p>
              <p>
                接單分派就緒：
                {health.coverage
                  ? `${health.coverage.assignmentReadyStaff}/${health.coverage.eligibleStaff}`
                  : "未能核實"}{" "}
                · 同事手機通知就緒：
                {health.coverage
                  ? `${health.coverage.staffWhatsappReadyStaff}/${health.coverage.eligibleStaff}`
                  : "未能核實"}{" "}
                · 缺 Inbox 映射：{health.coverage?.missingMappingStaff ?? "未能核實"}
              </p>
              <p>
                分母範圍：{health.coverage?.scope ?? "就緒資料未取得"}。手機通知不等同 Inbox
                分派或私人備註。
              </p>
              <p>
                追蹤連結限流：每條已註冊連結 {health.redirectCapacity.registeredPerLinkPerMinute}
                /分鐘；全域固定 {health.redirectCapacity.globalShards} 個分區，每分區{" "}
                {health.redirectCapacity.globalPerShardPerMinute}/分鐘。超限時追蹤狀態為 untracked。
              </p>
              <p>
                過期租約：{health.expiredLeases} · 最早到期：{health.oldestDueAt ?? "沒有"} ·
                下次排程：{health.nextWakeAt ?? "沒有"}
              </p>
              <p>
                工作程序最後回報：{health.heartbeatAt ?? "未有記錄"} · 最近成功：
                {health.lastSuccessAt ?? "未有證據"}
              </p>
              <p>
                真人首回覆樣本 {health.measurement.humanResponseSample}；時區{" "}
                {health.measurement.timezone}；排除
                spam、測試、機械人回覆及未關聯對話。開啟、查詢、分派和真人回覆分開計算。
              </p>
              {health.legacyNames.length ? (
                <p data-testid="wa-legacy-names">
                  舊設定名稱仍在使用：{health.legacyNames.join("、")}
                </p>
              ) : null}
            </div>
          </details>
        </>
      ) : null}
    </section>
  );
}
