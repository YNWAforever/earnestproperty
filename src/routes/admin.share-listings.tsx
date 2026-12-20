import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import {
  AgentShareLinkButton,
  AgentShareTableNotice,
} from "@/components/admin/AgentShareLinkButton";
import { AgentWebsiteShareButton } from "@/components/admin/AgentWebsiteShareButton";
import { AdminShortlistShareButton } from "@/components/admin/AdminShortlistShareButton";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { useStaffSession } from "@/components/admin/staff-session";
import { useAgentShareContext } from "@/components/admin/use-agent-share-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeFieldClassName } from "@/components/ui/native-field";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { offeringPrice, neutralPropertyTitle } from "@/lib/admin/property-management-ui";
import { fetchAdminShareInventory } from "@/lib/neon/admin-properties";
import type { PropertyGroupPage } from "@/lib/neon/admin-properties.types";
import { formatHkDateTime } from "@/lib/format";
import { MAX_SHORTLIST_LISTINGS } from "@/lib/property-shortlist.js";
import { cn } from "@/lib/utils";

const SHARE_SORT_OPTIONS = {
  updated: { label: "最新更新", sort: "updated", direction: "desc" },
  salePriceAsc: { label: "售價由低至高", sort: "salePrice", direction: "asc" },
  salePriceDesc: { label: "售價由高至低", sort: "salePrice", direction: "desc" },
  rentPriceAsc: { label: "租金由低至高", sort: "rentPrice", direction: "asc" },
} as const;
type ShareSortKey = keyof typeof SHARE_SORT_OPTIONS;

export const Route = createFileRoute("/admin/share-listings")({
  head: () => ({
    meta: [{ title: "分享樓盤｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminShareListings,
});

function AdminShareListings() {
  const { user } = useNeonAuth();
  const { session } = useStaffSession(user?.id ?? null);
  if (!user || session?.status !== "ok") {
    return (
      <AdminShell
        contentWidth="standard"
        title="分享樓盤"
        description="全公司公開樓盤的個人分享入口。"
      >
        {null}
      </AdminShell>
    );
  }
  const identity = JSON.stringify([user.id, session.staffId, [...session.roles].sort()]);
  return <AdminShareListingsWorkspace key={identity} />;
}

function AdminShareListingsWorkspace() {
  const { context, loading: contextLoading, error: contextError } = useAgentShareContext();
  const [data, setData] = useState<PropertyGroupPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [query, setQuery] = useState("");
  const [deal, setDeal] = useState<"all" | "sale" | "rent">("all");
  const [assigned, setAssigned] = useState<"all" | "own">("all");
  const [videoOnly, setVideoOnly] = useState(false);
  const [sortKey, setSortKey] = useState<ShareSortKey>("updated");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setBusy(true);
      setError(null);
      const sort = SHARE_SORT_OPTIONS[sortKey];
      fetchAdminShareInventory({
        data: {
          q: query.trim() || undefined,
          deal,
          ...(assigned === "own" ? { assigned: "own" as const } : {}),
          ...(videoOnly ? { hasVideo: true } : {}),
          sort: sort.sort,
          direction: sort.direction,
          status: "active",
          publication: "public",
          page,
          pageSize: 30,
        },
      })
        .then((result) => {
          if (cancelled) return;
          setData(result);
          setSelected(new Set());
        })
        .catch((cause: unknown) => {
          if (cancelled) return;
          setData(null);
          setError(cause instanceof Error ? cause.message : "未能載入可分享樓盤");
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, deal, assigned, videoOnly, sortKey, page, retry]);

  const selectedRows = data?.rows.filter((row) => selected.has(row.propertyNo)) ?? [];
  const maxSelected = selected.size >= MAX_SHORTLIST_LISTINGS;
  const filtersActive =
    Boolean(query.trim()) ||
    deal !== "all" ||
    assigned === "own" ||
    videoOnly ||
    sortKey !== "updated";

  function resetFilters() {
    setQuery("");
    setDeal("all");
    setAssigned("all");
    setVideoOnly(false);
    setSortKey("updated");
    setPage(1);
  }

  function toggle(propertyNo: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(propertyNo)) next.delete(propertyNo);
      else if (next.size < MAX_SHORTLIST_LISTINGS) next.add(propertyNo);
      return next;
    });
  }

  return (
    <AdminShell
      contentWidth="standard"
      title="分享樓盤"
      description="全公司公開在架樓盤，自動用你的姓名、相片及 WhatsApp 分享。"
    >
      <AgentWebsiteShareButton
        context={context}
        loading={contextLoading}
        error={Boolean(contextError)}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="可分享樓盤篩選">
        <Input
          aria-label="搜尋可分享樓盤"
          placeholder="搜尋樓盤、屋苑或樓編"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
          className="h-11 w-full sm:w-80"
        />
        <select
          aria-label="可分享放盤類型"
          className={cn(nativeFieldClassName, "w-full sm:w-52")}
          value={deal}
          onChange={(event) => {
            setDeal(event.target.value as "all" | "sale" | "rent");
            setPage(1);
          }}
        >
          <option value="all">出售及出租</option>
          <option value="sale">出售</option>
          <option value="rent">出租</option>
        </select>
        <select
          aria-label="負責範圍"
          className={cn(nativeFieldClassName, "w-full sm:w-44")}
          value={assigned}
          onChange={(event) => {
            setAssigned(event.target.value as "all" | "own");
            setPage(1);
          }}
        >
          <option value="all">全公司樓盤</option>
          <option value="own">只睇我負責</option>
        </select>
        <select
          aria-label="影片篩選"
          className={cn(nativeFieldClassName, "w-full sm:w-36")}
          value={videoOnly ? "video" : "all"}
          onChange={(event) => {
            setVideoOnly(event.target.value === "video");
            setPage(1);
          }}
        >
          <option value="all">全部樓盤</option>
          <option value="video">有影片</option>
        </select>
        <select
          aria-label="分享樓盤排序"
          className={cn(nativeFieldClassName, "w-full sm:w-48")}
          value={sortKey}
          onChange={(event) => {
            setSortKey(event.target.value as ShareSortKey);
            setPage(1);
          }}
        >
          {Object.entries(SHARE_SORT_OPTIONS).map(([value, option]) => (
            <option key={value} value={value}>
              {option.label}
            </option>
          ))}
        </select>
        {filtersActive ? (
          <Button type="button" size="sm" variant="ghost" className="h-11" onClick={resetFilters}>
            重設篩選
          </Button>
        ) : null}
      </div>
      <AgentShareTableNotice
        context={context}
        contextLoading={contextLoading}
        contextError={Boolean(contextError)}
      />
      {error ? (
        <div className="mb-4">
          <AdminError message={error} />
          <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
            重新載入
          </Button>
        </div>
      ) : null}
      {busy && !data ? (
        <p role="status" className="p-8 text-center">
          正在載入可分享樓盤…
        </p>
      ) : null}
      {data ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-muted-foreground">
              共 {data.total} 個公開樓盤 · 已選 {selected.size}／{MAX_SHORTLIST_LISTINGS}
              {maxSelected ? "（已達清單上限）" : ""}
            </p>
            {busy ? <span role="status">正在更新…</span> : null}
          </div>
          {selectedRows.length > 0 ? <AdminShortlistShareButton rows={selectedRows} /> : null}
          {data.rows.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.rows.map((row) => {
                const saleActive = row.offerings.sale?.status === "active";
                const rentActive = row.offerings.rent?.status === "active";
                return (
                  <article
                    key={row.propertyNo}
                    data-share-inventory-row
                    className="flex flex-col gap-3 rounded-xl border bg-card p-4"
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        aria-label={`選擇分享 ${row.propertyNo}`}
                        checked={selected.has(row.propertyNo)}
                        disabled={!selected.has(row.propertyNo) && maxSelected}
                        onChange={() => toggle(row.propertyNo)}
                        className="mt-1 h-5 w-5 shrink-0 accent-primary"
                      />
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-semibold">
                          {neutralPropertyTitle(row.title)}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          #{row.propertyNo}
                          {row.estateName ? ` · ${row.estateName}` : ""}
                        </p>
                        <p className="mt-1 text-sm font-medium text-primary">
                          {[
                            saleActive ? `售 ${offeringPrice(row.offerings.sale)}` : null,
                            rentActive ? `租 ${offeringPrice(row.offerings.rent)}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          更新 {formatHkDateTime(row.updatedAt) ?? "—"}
                        </p>
                      </div>
                    </div>
                    <AgentShareLinkButton
                      context={context}
                      contextLoading={contextLoading}
                      contextError={Boolean(contextError)}
                      listingNo={row.propertyNo}
                      publicListingNo={row.propertyNo}
                      listingTitle={neutralPropertyTitle(row.title)}
                      estateName={row.estateName}
                      saleableArea={row.saleableArea}
                      salePrice={saleActive ? row.offerings.sale?.price : null}
                      rentPrice={rentActive ? row.offerings.rent?.rent : null}
                      saleActive={saleActive}
                      rentActive={rentActive}
                      coverImageUrl={row.image}
                      status="active"
                      size="sm"
                      compact
                      showPoster
                    />
                    <div className="mt-auto flex flex-wrap items-center gap-3 text-sm">
                      <Link
                        to="/property/$listingNo"
                        params={{ listingNo: row.propertyNo }}
                        className="font-medium text-primary underline underline-offset-2"
                      >
                        公開預覽
                      </Link>
                      {row.canManage ? (
                        <Link
                          to="/admin/listings/$id"
                          params={{ id: row.propertyNo }}
                          className="font-medium text-primary underline underline-offset-2"
                        >
                          管理
                        </Link>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="rounded-lg border p-8 text-center text-muted-foreground">
              沒有吻合的公開樓盤，請調整搜尋。
            </p>
          )}
          <div className="mt-5 flex items-center justify-between gap-3">
            <Button
              variant="outline"
              disabled={busy || page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一頁
            </Button>
            <span className="text-sm">
              第 {data.page}／{Math.max(1, Math.ceil(data.total / data.pageSize))} 頁
            </span>
            <Button
              variant="outline"
              disabled={busy || data.page * data.pageSize >= data.total}
              onClick={() => setPage((current) => current + 1)}
            >
              下一頁
            </Button>
          </div>
        </>
      ) : null}
    </AdminShell>
  );
}
