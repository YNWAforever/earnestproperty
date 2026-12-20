import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";

import { AdminStaffWorkspace } from "@/components/admin/AdminStaffWorkspace";
import { useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { CustomerWorkflowNav } from "@/components/admin/CustomerWorkflowNav";
import { PrivateEnquiryReview } from "@/components/admin/leads/PrivateEnquiryReview";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ADMIN_TERMS } from "@/lib/admin/glossary";
import {
  SHARE_RESULT_LABELS,
  SHARE_RESULT_OUTCOMES,
  SHARE_RESULTS_PERIOD_LABELS,
  SHARE_RESULTS_PERIODS,
  isShareResultsPeriod,
  shareResultSearch,
  type PrivateUsageSummary,
  type ShareResultsData,
  type ShareResultsPeriod,
} from "@/lib/admin/share-results";
import { nextStepRateLabel } from "@/lib/admin/private-followups";
import { fetchShareResults } from "@/lib/neon/admin-data";

function parseShareResultsSearch(search: Record<string, unknown>): {
  period?: ShareResultsPeriod;
} {
  return isShareResultsPeriod(search.period) && search.period !== "week"
    ? { period: search.period }
    : {};
}

export const Route = createFileRoute("/admin/leads_/share-results")({
  validateSearch: parseShareResultsSearch,
  head: () => ({
    meta: [
      { title: `${ADMIN_TERMS.shareResults}｜Earnest Admin` },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminStaffWorkspace
      component={ShareResults}
      title={ADMIN_TERMS.shareResults}
      roles={["admin", "manager"]}
      contentWidth="standard"
    />
  ),
});

function ShareResults({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period = search.period ?? "week";
  const [data, setData] = useState<ShareResultsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!isWorkspaceCurrent()) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchShareResults({ data: { period } });
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setData(result);
    } catch (err) {
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setData(null);
      setError(adminErrorMessage(err, "未能載入分享成效，請重試。"));
    } finally {
      if (isWorkspaceCurrent() && requestId === requestIdRef.current) setLoading(false);
    }
  }, [isWorkspaceCurrent, period]);

  useEffect(() => {
    setData(null);
    void refresh();
  }, [refresh]);

  function setPeriod(next: ShareResultsPeriod) {
    void navigate({ search: next === "week" ? {} : { period: next }, resetScroll: false });
  }

  return (
    <AdminShell
      title={ADMIN_TERMS.shareResults}
      description="按香港時間統計，每宗查詢在每欄只計一次。"
      contentWidth="standard"
      breadcrumb={
        <nav aria-label="麵包屑">
          <Link to="/admin">後台</Link>
          {" › "}
          <Link to="/admin/leads">{ADMIN_TERMS.crmLead}</Link>
          {" › "}
          <span>{ADMIN_TERMS.shareResults}</span>
        </nav>
      }
      actions={
        <>
          <Button asChild variant="outline" size="sm" className="h-11 lg:h-9">
            <Link to="/admin/share-adoption">{ADMIN_TERMS.shareAdoption}</Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 lg:h-9"
            disabled={loading}
            onClick={() => void refresh()}
          >
            <RefreshCw className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            重新整理
          </Button>
        </>
      }
    >
      <CustomerWorkflowNav current="share-results" showCommandCenter />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="成效期間">
        {SHARE_RESULTS_PERIODS.map((item) => (
          <Button
            key={item}
            type="button"
            size="sm"
            className="h-11 min-w-16 lg:h-9"
            variant={item === period ? "default" : "outline"}
            aria-pressed={item === period}
            onClick={() => setPeriod(item)}
          >
            {SHARE_RESULTS_PERIOD_LABELS[item]}
          </Button>
        ))}
      </div>
      {error ? <AdminError message={error} /> : null}
      {loading && !data ? <Skeleton className="h-72 w-full rounded-lg" /> : null}
      {data?.period === period ? (
        <div className="space-y-6">
          <section className="space-y-2">
            <h2 className="font-semibold">系統驗證分享及直接查詢</h2>
            <ResultsTable data={data} kind="system" />
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold">私人查詢（Sales 手動記錄）</h2>
            {data.privateRows.length ? (
              <ResultsTable data={data} kind="private" />
            ) : (
              <p className="text-sm text-muted-foreground">暫無私人查詢紀錄。</p>
            )}
          </section>
          <section aria-labelledby="private-usage-heading" className="space-y-2">
            <h2 id="private-usage-heading" className="font-semibold">
              私人查詢使用情況（試行指標）
            </h2>
            <p className="text-sm text-muted-foreground">
              只反映系統內已記錄嘅私人查詢，不能推算未記錄查詢或個人表現。
            </p>
            <PrivateUsageMetrics usage={data.usage} />
          </section>
          <PrivateEnquiryReview isCurrent={isWorkspaceCurrent} onChanged={() => void refresh()} />
        </div>
      ) : null}
    </AdminShell>
  );
}

function PrivateUsageMetrics({ usage }: { usage: PrivateUsageSummary }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-lg border bg-card p-3 sm:p-4">
        <dt className="text-sm font-medium text-muted-foreground">期內活躍記錄 Sales</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
          {usage.activeRecorders}
        </dd>
      </div>
      <div className="rounded-lg border bg-card p-3 sm:p-4">
        <dt className="text-sm font-medium text-muted-foreground">私人查詢已安排下一步</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
          {nextStepRateLabel(usage.withNextStep, usage.recordedEnquiries)}
        </dd>
        <dd className="mt-1 text-xs text-muted-foreground">
          {usage.withNextStep} / {usage.recordedEnquiries} 宗
        </dd>
      </div>
      <div className="rounded-lg border bg-card p-3 sm:p-4">
        <dt className="text-sm font-medium text-muted-foreground">目前逾期私人跟進</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
          {usage.overdueFollowUps}
        </dd>
      </div>
    </dl>
  );
}

function ResultsTable({ data, kind }: { data: ShareResultsData; kind: "system" | "private" }) {
  const reported = kind === "private";
  const rows = reported ? data.privateRows : data.rows;
  const title = reported ? ADMIN_TERMS.privateEnquiries : ADMIN_TERMS.shareResults;
  const labels = reported
    ? { ...SHARE_RESULT_LABELS, share: ADMIN_TERMS.privateEnquiries }
    : SHARE_RESULT_LABELS;
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table
          className="w-full text-sm"
          aria-label={`${SHARE_RESULTS_PERIOD_LABELS[data.period]}${title}`}
        >
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="px-2 py-3 font-medium sm:px-4">
                {reported ? "記錄人" : "同事"}
              </th>
              {SHARE_RESULT_OUTCOMES.map((outcome) => (
                <th
                  key={outcome}
                  scope="col"
                  className="whitespace-nowrap px-1 py-3 text-right font-medium sm:px-4"
                >
                  {labels[outcome]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const counts = {
                share: "privateEnquiries" in row ? row.privateEnquiries : row.shareEnquiries,
                viewing: row.viewings,
                won: row.closedWon,
              };
              return (
                <tr key={row.key} className="border-b last:border-b-0">
                  <th
                    scope="row"
                    className="px-2 py-3 text-left font-medium [overflow-wrap:anywhere] sm:px-4"
                  >
                    {row.name}
                  </th>
                  {SHARE_RESULT_OUTCOMES.map((outcome) => (
                    <td key={outcome} className="px-1 py-1 text-right tabular-nums sm:px-4">
                      <Link
                        to="/admin/leads"
                        search={shareResultSearch(row, outcome, data.period)}
                        aria-label={`${row.name} ${reported && outcome !== "share" ? "私人查詢 " : ""}${labels[outcome]} ${counts[outcome]}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-end rounded-sm pr-1 font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {counts[outcome]}
                      </Link>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
