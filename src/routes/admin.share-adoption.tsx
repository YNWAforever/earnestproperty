import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";

import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { AdminStaffWorkspace } from "@/components/admin/AdminStaffWorkspace";
import { ShareAdoptionBoard } from "@/components/admin/analytics/ShareAdoptionBoard";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { ADMIN_TERMS } from "@/lib/admin/glossary";
import { parsePerformanceSearch } from "@/lib/analytics/performance-route-search.mjs";
import { defaultAnalyticsDateRange, parseAnalyticsDateRange } from "@/lib/analytics/reporting";
import {
  parseShareAdoptionRangeSearch,
  resolveShareAdoptionRange,
  type ShareAdoptionBoardData,
} from "@/lib/analytics/share-adoption";
import { fetchShareAdoptionBoard } from "@/lib/neon/admin-data";

export const Route = createFileRoute("/admin/share-adoption")({
  validateSearch: parseShareAdoptionRangeSearch,
  head: () => ({
    meta: [
      { title: `${ADMIN_TERMS.shareAdoption}｜Earnest Admin` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: () => (
    <AdminStaffWorkspace
      component={ShareAdoptionPage}
      title={ADMIN_TERMS.shareAdoption}
      roles={["admin", "manager"]}
      contentWidth="standard"
    />
  ),
});

function ShareAdoptionPage({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const range = resolveShareAdoptionRange(search);
  const analyticsSearch = useMemo(
    () => parsePerformanceSearch({}, defaultAnalyticsDateRange()),
    [],
  );
  const [draft, setDraft] = useState(range);
  const [data, setData] = useState<ShareAdoptionBoardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);

  useEffect(() => {
    setDraft({ start: range.start, end: range.end });
  }, [range.start, range.end]);

  const refresh = useCallback(async () => {
    if (!isWorkspaceCurrent()) return;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const result = await fetchShareAdoptionBoard({ start: range.start, end: range.end });
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setData(result);
    } catch (reason) {
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setError(adminErrorMessage(reason, "未能載入主管採用板，請重試。"));
    } finally {
      if (isWorkspaceCurrent() && requestId === requestIdRef.current) setLoading(false);
    }
  }, [isWorkspaceCurrent, range.start, range.end]);

  useEffect(() => {
    setData(null);
    setError(null);
    void refresh();
  }, [refresh]);

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const next = parseAnalyticsDateRange(draft);
      void navigate({ search: { start: next.start, end: next.end }, resetScroll: false });
    } catch {
      setError("請選擇有效日期，最多 90 日。");
    }
  }

  return (
    <AdminShell
      title={ADMIN_TERMS.shareAdoption}
      description="只讀檢視在職 Sales 嘅開通、系統觀察、驗證結果同私人自報紀錄。"
      contentWidth="standard"
      breadcrumb={
        <nav aria-label="麵包屑">
          <Link to="/admin/analytics" search={analyticsSearch}>
            營運及轉換統計
          </Link>
          {" › "}
          <span>{ADMIN_TERMS.shareAdoption}</span>
        </nav>
      }
      actions={
        <>
          <Button asChild variant="outline" size="sm" className="h-11 lg:h-9">
            <Link to="/admin/leads/share-results">{ADMIN_TERMS.shareResults}</Link>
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
      <div className="space-y-6">
        <form
          onSubmit={submit}
          data-admin-toolbar
          aria-label="採用板日期範圍"
          className="flex min-w-0 flex-wrap items-end gap-4 [&>div]:grid [&>div]:gap-2"
        >
          <div>
            <Label htmlFor="share-adoption-start">開始日期</Label>
            <Input
              id="share-adoption-start"
              type="date"
              value={draft.start}
              onChange={(event) =>
                setDraft((current) => ({ ...current, start: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <Label htmlFor="share-adoption-end">結束日期</Label>
            <Input
              id="share-adoption-end"
              type="date"
              value={draft.end}
              onChange={(event) => setDraft((current) => ({ ...current, end: event.target.value }))}
              required
            />
          </div>
          <Button type="submit" disabled={loading}>
            {loading ? "載入中…" : "更新日期"}
          </Button>
          <p className="text-sm text-muted-foreground">最多 90 日，包括開始及結束日。</p>
        </form>
        {error ? <AdminError message={error} /> : null}
        {loading && !data ? <Skeleton className="h-72 w-full rounded-lg" /> : null}
        {data ? <ShareAdoptionBoard data={data} /> : null}
      </div>
    </AdminShell>
  );
}
