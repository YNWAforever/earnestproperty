import { shareChannelLabel } from "@/lib/property-share.js";
import type { ShareAnalyticsReport } from "@/lib/analytics/share-events";

function ShareMetric({
  label,
  value,
  unavailable = false,
}: {
  label: string;
  value: number;
  unavailable?: boolean;
}) {
  return (
    <div className="rounded border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">
        {unavailable ? "—" : value.toLocaleString("zh-HK")}
      </p>
    </div>
  );
}

export function SharePerformancePanel({ report }: { report: ShareAnalyticsReport }) {
  const { summary, agents, shareEventsAvailable, referralEventsAvailable } = report;
  return (
    <div data-share-analytics className="space-y-4">
      {!shareEventsAvailable ? (
        <p
          role="status"
          className="rounded border border-warning-accent/30 bg-warning/10 p-3 text-sm text-warning-foreground"
        >
          分享動作統計尚未套用資料庫遷移，以下只顯示已標記嘅分享歸因查詢及客戶查詢，並不代表分享次數為
          0。
        </p>
      ) : null}
      {!referralEventsAvailable ? (
        <p
          role="status"
          className="rounded border border-warning-accent/30 bg-warning/10 p-3 text-sm text-warning-foreground"
        >
          個人推薦連結嘅開啟及聯絡點擊統計尚未套用資料庫遷移，以下以「—」顯示，並不代表次數為零。
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ShareMetric
          label="分享動作總數"
          value={summary.totalShares}
          unavailable={!shareEventsAvailable}
        />
        <ShareMetric
          label="WhatsApp 分享"
          value={summary.whatsappShares}
          unavailable={!shareEventsAvailable}
        />
        <ShareMetric
          label="精選清單分享"
          value={summary.shortlistShares}
          unavailable={!shareEventsAvailable}
        />
        <ShareMetric
          label="海報下載／列印"
          value={summary.posterShares + summary.printShares}
          unavailable={!shareEventsAvailable}
        />
        <ShareMetric label="分享歸因查詢紀錄" value={summary.inquiries} />
        <ShareMetric label="分享歸因客戶查詢" value={summary.leads} />
        <ShareMetric
          label="工作階段開啟"
          value={summary.linkOpens}
          unavailable={!referralEventsAvailable}
        />
        <ShareMetric
          label="推薦 WhatsApp 點擊"
          value={summary.whatsappClicks}
          unavailable={!referralEventsAvailable}
        />
        <ShareMetric
          label="推薦電話點擊"
          value={summary.phoneClicks}
          unavailable={!referralEventsAvailable}
        />
      </div>

      <p className="text-sm text-muted-foreground">
        分享動作係同事操作。工作階段開啟係瀏覽器工作階段估算，唔係獨立訪客。聯絡點擊係點擊次數。查詢、睇樓同成交先係系統驗證結果；私人查詢仍然係
        Sales 自行記錄。
      </p>

      <table className="w-full text-sm">
        <caption className="pb-2 text-left font-semibold">分享渠道帶來嘅查詢</caption>
        <thead>
          <tr className="border-b bg-muted">
            <th scope="col" className="p-2 text-left">
              渠道
            </th>
            <th scope="col" className="p-2 text-right">
              查詢紀錄
            </th>
            <th scope="col" className="p-2 text-right">
              客戶查詢
            </th>
          </tr>
        </thead>
        <tbody>
          {report.channels.map(({ channel, inquiries, leads }) => (
            <tr key={channel} className="border-b">
              <th scope="row" className="p-2 text-left font-medium">
                {channel === "unknown" ? "未標明" : shareChannelLabel(channel)}
              </th>
              <td className="p-2 text-right tabular-nums">{inquiries.toLocaleString("zh-HK")}</td>
              <td className="p-2 text-right tabular-nums">{leads.toLocaleString("zh-HK")}</td>
            </tr>
          ))}
          {report.channels.length === 0 && (
            <tr>
              <td colSpan={3} className="p-3 text-muted-foreground">
                此期間未有分享渠道查詢。
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {agents.length > 0 ? (
        <div
          role="region"
          aria-label="代理分享成效"
          tabIndex={0}
          data-admin-table-region
          className="min-w-0 overflow-x-auto rounded border"
        >
          <table className="w-full text-sm">
            <caption className="sr-only">各代理分享動作數量及分享歸因查詢、客戶查詢</caption>
            <thead>
              <tr className="border-b bg-muted text-left">
                <th scope="col" className="p-3">
                  代理
                </th>
                <th scope="col" className="p-3 text-right">
                  分享
                </th>
                <th scope="col" className="p-3 text-right">
                  樓盤
                </th>
                <th scope="col" className="p-3 text-right">
                  清單
                </th>
                <th scope="col" className="p-3 text-right">
                  主頁
                </th>
                <th scope="col" className="p-3 text-right">
                  工作階段開啟
                </th>
                <th scope="col" className="p-3 text-right">
                  WhatsApp 點擊
                </th>
                <th scope="col" className="p-3 text-right">
                  電話點擊
                </th>
                <th scope="col" className="p-3 text-right">
                  海報／列印
                </th>
                <th scope="col" className="p-3 text-right">
                  歸因查詢
                </th>
                <th scope="col" className="p-3 text-right">
                  歸因客戶
                </th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => (
                <tr
                  key={agent.agentId ?? `unknown-${agent.agentName}`}
                  className="border-b last:border-0"
                >
                  <th scope="row" className="p-3 font-medium">
                    {agent.agentName}
                  </th>
                  <td className="p-3 text-right tabular-nums">
                    {shareEventsAvailable ? agent.totalShares.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {shareEventsAvailable ? agent.listingShares.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {shareEventsAvailable ? agent.shortlistShares.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {shareEventsAvailable ? agent.hubShares.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {referralEventsAvailable ? agent.linkOpens.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {referralEventsAvailable ? agent.whatsappClicks.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {referralEventsAvailable ? agent.phoneClicks.toLocaleString("zh-HK") : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {shareEventsAvailable
                      ? (agent.posterShares + agent.printShares).toLocaleString("zh-HK")
                      : "—"}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {agent.inquiries.toLocaleString("zh-HK")}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {agent.leads.toLocaleString("zh-HK")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">
          此期間未有分享或分享歸因記錄。
        </p>
      )}
    </div>
  );
}
