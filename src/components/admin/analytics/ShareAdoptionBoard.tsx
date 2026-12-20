import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { nextStepRateLabel } from "@/lib/admin/private-followups";
import {
  SHARE_ADOPTION_FILTERS,
  SHARE_ADOPTION_FILTER_LABELS,
  filterShareAdoptionRows,
  type ShareAdoptionBoardData,
  type ShareAdoptionFilter,
} from "@/lib/analytics/share-adoption";

function displayCount(value: number | null) {
  return value === null ? "—" : value.toLocaleString("zh-HK");
}

function AdoptionMetric({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border bg-card p-3 sm:p-4">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
        {typeof value === "number" ? value.toLocaleString("zh-HK") : value}
      </dd>
      {hint ? <dd className="mt-1 text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

export function ShareAdoptionBoard({ data }: { data: ShareAdoptionBoardData }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ShareAdoptionFilter>("all");
  const availability = useMemo(
    () => ({
      shareEventsAvailable: data.shareEventsAvailable,
      referralEventsAvailable: data.referralEventsAvailable,
    }),
    [data.referralEventsAvailable, data.shareEventsAvailable],
  );
  const visibleRows = useMemo(
    () => filterShareAdoptionRows(data.rows, { query, filter, availability }),
    [availability, data.rows, filter, query],
  );
  const { summary } = data;
  const interactionAvailable = data.shareEventsAvailable && data.referralEventsAvailable;
  const shareHint = data.shareEventsAvailable
    ? `有同事代分享 ${displayCount(summary.assistedShareObserved)} 位`
    : "分享動作統計未可用";

  return (
    <div data-share-adoption className="min-w-0 space-y-6">
      <p className="text-sm text-muted-foreground">
        {data.range.start} 至 {data.range.end}（香港時間）。只列在職 Sales；唔係個人排名。
      </p>

      {!data.shareEventsAvailable || !data.referralEventsAvailable ? (
        <p
          role="status"
          className="rounded border border-warning-accent/30 bg-warning/10 p-3 text-sm text-warning-foreground"
        >
          部分互動統計未可用；以下以「—」顯示，不代表零。
        </p>
      ) : null}

      <section aria-labelledby="share-adoption-observed-heading" className="space-y-3">
        <h2 id="share-adoption-observed-heading" className="text-base font-semibold">
          團隊覆蓋及系統觀察
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <AdoptionMetric
            label="在職 Sales"
            value={summary.eligibleSales}
            hint={`已開通公開頁 ${summary.publicPageReady} · 未設定 ${summary.needsSetup}`}
          />
          <AdoptionMetric
            label="Sales 自己錄得分享動作"
            value={displayCount(summary.selfShareObserved)}
            hint={shareHint}
          />
          <AdoptionMetric
            label="有工作階段開啟"
            value={displayCount(summary.sessionOpenObserved)}
          />
          <AdoptionMetric
            label="有 WhatsApp／電話點擊"
            value={displayCount(summary.contactClickObserved)}
          />
        </dl>
      </section>

      <section aria-labelledby="share-adoption-verified-heading" className="space-y-3">
        <h2 id="share-adoption-verified-heading" className="text-base font-semibold">
          系統驗證分享
        </h2>
        <dl className="grid gap-3 sm:grid-cols-3">
          <AdoptionMetric label="分享查詢" value={summary.verifiedShareEnquiries} />
          <AdoptionMetric label="已約睇樓" value={summary.verifiedViewings} />
          <AdoptionMetric label="已成交" value={summary.verifiedClosedWon} />
        </dl>
      </section>

      <section aria-labelledby="share-adoption-private-heading" className="space-y-3">
        <h2 id="share-adoption-private-heading" className="text-base font-semibold">
          私人查詢（Sales 自報）
        </h2>
        <dl className="grid gap-3 sm:grid-cols-3">
          <AdoptionMetric
            label="已記錄私人查詢"
            value={summary.privateEnquiries}
            hint={`由 ${summary.privateRecorders} 位 Sales 記錄`}
          />
          <AdoptionMetric
            label="已安排下一步"
            value={nextStepRateLabel(summary.privateWithNextStep, summary.privateEnquiries)}
            hint={`${summary.privateWithNextStep} / ${summary.privateEnquiries} 宗`}
          />
          <AdoptionMetric label="目前逾期私人跟進" value={summary.overduePrivateFollowUps} />
        </dl>
        <p className="text-sm text-muted-foreground">
          只反映系統內已記錄嘅私人查詢，不能推算未記錄查詢或個人表現。
        </p>
      </section>

      <section aria-labelledby="share-adoption-roster-heading" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="share-adoption-roster-heading" className="text-base font-semibold">
            Sales 名單
          </h2>
          <p className="text-sm text-muted-foreground">
            顯示 {visibleRows.length} / {data.rows.length} 位
          </p>
        </div>

        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-end">
          <div className="grid gap-2">
            <Label htmlFor="share-adoption-search">搜尋 Sales</Label>
            <Input
              id="share-adoption-search"
              type="search"
              placeholder="姓名或公開網址"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <p id="share-adoption-filter-label" className="text-sm font-medium">
              跟進篩選
            </p>
            <div
              role="group"
              aria-labelledby="share-adoption-filter-label"
              className="flex flex-wrap gap-2"
            >
              {SHARE_ADOPTION_FILTERS.map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={filter === item ? "default" : "outline"}
                  aria-pressed={filter === item}
                  disabled={item === "no-observed-activity" && !interactionAvailable}
                  onClick={() => setFilter(item)}
                  className="h-11 lg:h-9"
                >
                  {SHARE_ADOPTION_FILTER_LABELS[item]}
                </Button>
              ))}
            </div>
          </div>
        </div>

        {data.rows.length === 0 ? (
          <p
            role="status"
            className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground"
          >
            目前沒有在職 Sales 帳戶。
          </p>
        ) : (
          <div
            role="region"
            aria-label="主管採用板 Sales 列表"
            tabIndex={0}
            data-admin-table-region
            className="min-w-0 overflow-x-auto rounded border"
          >
            <table className="w-full min-w-[1120px] text-sm">
              <caption className="sr-only">
                各在職 Sales 分享採用訊號、系統驗證結果及私人查詢自報紀錄
              </caption>
              <thead>
                <tr className="border-b bg-muted text-left">
                  <th scope="col" rowSpan={2} className="p-3 align-bottom">
                    Sales
                  </th>
                  <th scope="colgroup" colSpan={5} className="border-l p-3 text-center">
                    系統觀察
                  </th>
                  <th scope="colgroup" colSpan={3} className="border-l p-3 text-center">
                    系統驗證分享
                  </th>
                  <th scope="colgroup" colSpan={3} className="border-l p-3 text-center">
                    私人查詢（自報）
                  </th>
                </tr>
                <tr className="border-b bg-muted/60 text-xs text-muted-foreground">
                  <th scope="col" className="border-l p-2 text-right font-medium">
                    自己分享
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    由同事代分享
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    工作階段開啟
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    WhatsApp 點擊
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    電話點擊
                  </th>
                  <th scope="col" className="border-l p-2 text-right font-medium">
                    分享查詢
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    已約睇樓
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    已成交
                  </th>
                  <th scope="col" className="border-l p-2 text-right font-medium">
                    私人查詢
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    已排下一步
                  </th>
                  <th scope="col" className="p-2 text-right font-medium">
                    逾期跟進
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.staffId} className="border-b last:border-b-0">
                    <th scope="row" className="p-3 text-left align-top font-medium">
                      <Link
                        to="/admin/agents/$id"
                        params={{ id: row.staffId }}
                        className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {row.name}
                      </Link>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Badge variant={row.publicPageReady ? "secondary" : "outline"}>
                          {row.publicPageReady ? "已開通" : "未設定公開頁"}
                        </Badge>
                        {row.newJoiner ? <Badge variant="outline">新加入</Badge> : null}
                      </div>
                    </th>
                    <td className="border-l p-3 text-right tabular-nums">
                      {displayCount(row.selfShareActions)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {displayCount(row.assistedShareActions)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {displayCount(row.sessionOpens)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {displayCount(row.whatsappClicks)}
                    </td>
                    <td className="p-3 text-right tabular-nums">{displayCount(row.phoneClicks)}</td>
                    <td className="border-l p-3 text-right tabular-nums">
                      {row.verifiedShareEnquiries.toLocaleString("zh-HK")}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {row.verifiedViewings.toLocaleString("zh-HK")}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {row.verifiedClosedWon.toLocaleString("zh-HK")}
                    </td>
                    <td className="border-l p-3 text-right tabular-nums">
                      {row.privateEnquiries.toLocaleString("zh-HK")}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {nextStepRateLabel(row.privateWithNextStep, row.privateEnquiries)}
                      {row.privateEnquiries > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          {row.privateWithNextStep} / {row.privateEnquiries}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {row.overduePrivateFollowUps.toLocaleString("zh-HK")}
                    </td>
                  </tr>
                ))}
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="p-6 text-center text-muted-foreground">
                      冇符合篩選嘅 Sales。
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
