import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import { ChevronDown, RefreshCw } from "lucide-react";

import { AdminStaffWorkspace } from "@/components/admin/AdminStaffWorkspace";
import { MyPrivateFollowUps } from "@/components/admin/leads/MyPrivateFollowUps";
import { MyPrivateRequests } from "@/components/admin/leads/MyPrivateRequests";
import { useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ADMIN_TERMS } from "@/lib/admin/glossary";
import {
  SHARE_RESULTS_PERIOD_LABELS,
  SHARE_RESULTS_PERIODS,
  isShareResultsPeriod,
  type SalesResultsData,
  type ShareResultsPeriod,
} from "@/lib/admin/share-results";
import { fetchMySalesResults } from "@/lib/neon/admin-data";

function parseMyResultsSearch(search: Record<string, unknown>): { period?: ShareResultsPeriod } {
  return isShareResultsPeriod(search.period) && search.period !== "week"
    ? { period: search.period }
    : {};
}

export const Route = createFileRoute("/admin/my-results")({
  validateSearch: parseMyResultsSearch,
  head: () => ({
    meta: [
      { title: `${ADMIN_TERMS.myResults}｜Earnest Admin` },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminStaffWorkspace
      component={MyResults}
      title={ADMIN_TERMS.myResults}
      roles={["agent"]}
      contentWidth="standard"
    />
  ),
});

function ResultGrid({
  headingId,
  heading,
  items,
  action,
}: {
  headingId: string;
  heading: string;
  action?: ReactNode;
  items: {
    label: string;
    value: number | string;
    action?: { expanded: boolean; controls: string; label: string; onClick: () => void };
  }[];
}) {
  const columns =
    items.length === 4
      ? "grid-cols-2 sm:grid-cols-4"
      : items.length === 3
        ? "grid-cols-3"
        : "grid-cols-2";
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold">
          {heading}
        </h2>
        {action}
      </div>
      <dl className={`grid gap-3 ${columns}`}>
        {items.map((item) => (
          <div key={item.label} className="rounded-lg border bg-card p-3 sm:p-4">
            <dt className="text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
              {item.label}
            </dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
              {item.action ? (
                <button
                  type="button"
                  className="-my-1.5 inline-flex min-h-11 min-w-11 items-center gap-1 rounded-sm text-2xl font-semibold tabular-nums underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  aria-label={item.action.label}
                  aria-expanded={item.action.expanded}
                  aria-controls={item.action.controls}
                  onClick={item.action.onClick}
                >
                  {item.value}
                  <ChevronDown
                    className={`h-4 w-4 text-muted-foreground transition-transform ${item.action.expanded ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              ) : (
                item.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function MyResults({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period = search.period ?? "week";
  const [data, setData] = useState<SalesResultsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const followUpsOpen = useLocation({
    select: (location) => location.hash === "my-private-followups",
  });
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!isWorkspaceCurrent()) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchMySalesResults({ data: { period } });
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setData(result);
    } catch (err) {
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setData(null);
      setError(adminErrorMessage(err, "未能載入我的成效，請重試。"));
    } finally {
      if (isWorkspaceCurrent() && requestId === requestIdRef.current) setLoading(false);
    }
  }, [isWorkspaceCurrent, period]);

  useEffect(() => {
    setData(null);
    void refresh();
  }, [refresh]);

  function setPeriod(next: ShareResultsPeriod) {
    void navigate({
      search: next === "week" ? {} : { period: next },
      hash: true,
      resetScroll: false,
    });
  }

  function toggleFollowUps() {
    void navigate({
      search: true,
      hash: followUpsOpen ? "" : "my-private-followups",
      replace: true,
      resetScroll: false,
    });
  }

  const noPrivateActivity =
    data?.period === period &&
    data.private.enquiries === 0 &&
    data.private.viewings === 0 &&
    data.private.closedWon === 0 &&
    data.private.pendingFollowUps === 0;

  return (
    <AdminShell
      title={ADMIN_TERMS.myResults}
      description="私人查詢按原記錄人統計；待跟進按現時負責 Sales；系統驗證分享另計。"
      contentWidth="standard"
      breadcrumb={
        <nav aria-label="麵包屑">
          <Link to="/admin">後台</Link>
          {" › "}
          <span>{ADMIN_TERMS.myResults}</span>
        </nav>
      }
      actions={
        <>
          <Button asChild size="sm" className="h-11 lg:h-9">
            <Link to="/admin/leads" search={{ capture: "private" }}>
              {ADMIN_TERMS.recordPrivateEnquiry}
            </Link>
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
      {loading && !data ? <Skeleton className="h-64 w-full rounded-lg" /> : null}
      <div className="space-y-6">
        {data?.period === period ? (
          <>
            {noPrivateActivity ? (
              <section
                aria-labelledby="my-private-start-heading"
                className="rounded-lg border bg-muted/30 p-4"
              >
                <h2 id="my-private-start-heading" className="text-base font-semibold">
                  這段期間未有私人查詢記錄
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  收到私人 WhatsApp 或電話查詢後，可先記錄再設定下一步。
                </p>
                <Button asChild className="mt-3 h-11">
                  <Link to="/admin/leads" search={{ capture: "private" }}>
                    {ADMIN_TERMS.recordPrivateEnquiry}
                  </Link>
                </Button>
              </section>
            ) : null}
            <ResultGrid
              headingId="my-private-results-heading"
              heading="私人查詢（Sales 手動記錄）"
              items={[
                { label: "私人查詢", value: data.private.enquiries },
                { label: "已約睇樓", value: data.private.viewings },
                { label: "已成交", value: data.private.closedWon },
                {
                  label: "待跟進",
                  value: data.private.pendingFollowUps,
                  action: {
                    expanded: followUpsOpen,
                    controls: "my-private-followups",
                    label: `${followUpsOpen ? "收起" : "查看"}待跟進私人查詢（${data.private.pendingFollowUps} 宗）`,
                    onClick: toggleFollowUps,
                  },
                },
              ]}
            />
          </>
        ) : null}
        {followUpsOpen ? (
          <MyPrivateFollowUps isCurrent={isWorkspaceCurrent} onChanged={() => void refresh()} />
        ) : null}
        {data?.period === period ? (
          <>
            <MyPrivateRequests isCurrent={isWorkspaceCurrent} />
            <ResultGrid
              headingId="my-website-results-heading"
              heading="我的個人網站"
              action={
                <Button asChild variant="outline" size="sm" className="h-11 lg:h-9">
                  <Link to="/admin/share-listings">分享樓盤</Link>
                </Button>
              }
              items={[
                { label: "分享動作", value: data.website.shareActions },
                {
                  label: "工作階段開啟",
                  value: data.website.referralAvailable ? (data.website.linkOpens ?? 0) : "—",
                },
                {
                  label: "WhatsApp 點擊",
                  value: data.website.referralAvailable ? (data.website.whatsappClicks ?? 0) : "—",
                },
                {
                  label: "電話點擊",
                  value: data.website.referralAvailable ? (data.website.phoneClicks ?? 0) : "—",
                },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              分享動作係你嘅操作。工作階段開啟係瀏覽器工作階段估算。聯絡點擊係點擊次數。下面查詢、睇樓同成交先係系統驗證結果。
            </p>
            <ResultGrid
              headingId="my-verified-results-heading"
              heading="系統驗證分享"
              items={[
                { label: "分享查詢", value: data.verifiedShare.enquiries },
                { label: "已約睇樓", value: data.verifiedShare.viewings },
                { label: "已成交", value: data.verifiedShare.closedWon },
              ]}
            />
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}
