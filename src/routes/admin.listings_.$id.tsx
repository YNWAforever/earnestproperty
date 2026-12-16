import { AgentShareLinkButton } from "@/components/admin/AgentShareLinkButton";
import { useAgentShareContext } from "@/components/admin/use-agent-share-context";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AdminShell, AdminError } from "@/components/admin/AdminShell";
import { AdminPropertyWorkspace } from "@/components/admin/AdminPropertyWorkspace";
import { Button } from "@/components/ui/button";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { staffSessionStore, useStaffSession } from "@/components/admin/staff-session";
import { fetchAdminManagedProperty } from "@/lib/neon/admin-properties";
import type { ManagedPropertyDetail } from "@/lib/neon/admin-properties.types";
import { neutralPropertyTitle } from "@/lib/admin/property-management-ui";
export const Route = createFileRoute("/admin/listings_/$id")({
  head: () => ({
    meta: [{ title: "管理物業｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: EditAdminListingPage,
});
function EditAdminListingPage() {
  const { id } = Route.useParams();
  const { user } = useNeonAuth();
  const { session } = useStaffSession(user?.id ?? null);
  if (!user || session?.status !== "ok")
    return (
      <AdminShell
        contentWidth="standard"
        title="管理物業"
        description="共用物業資料，獨立管理出售與出租。"
      >
        {null}
      </AdminShell>
    );
  const identity = JSON.stringify([user.id, session.staffId, [...session.roles].sort()]);
  return <EditAdminListingWorkspace key={`${id}:${identity}`} identity={identity} />;
}
function EditAdminListingWorkspace({ identity }: { identity: string }) {
  const { id } = Route.useParams();
  const { user, loading } = useNeonAuth();
  const userId = user?.id ?? null;
  const active = useRef(false);
  const unavailable = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const isWorkspaceCurrent = useCallback(() => {
    const current = staffSessionStore.getSnapshot();
    return (
      active.current &&
      !unavailable.current &&
      current.session?.status === "ok" &&
      JSON.stringify([
        current.userId,
        current.session.staffId,
        [...current.session.roles].sort(),
      ]) === identity
    );
  }, [identity]);
  const {
    context: shareContext,
    loading: shareLoading,
    error: shareContextError,
  } = useAgentShareContext();
  const [property, setProperty] = useState<ManagedPropertyDetail | null>(null);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    unavailable.current = false;
    setProperty(null);
    setError(null);
    if (loading || !userId || !isWorkspaceCurrent()) {
      setFetching(loading);
      return () => {
        cancelled = true;
      };
    }
    setFetching(true);
    fetchAdminManagedProperty({ data: { id } })
      .then((data) => {
        if (!cancelled && isWorkspaceCurrent()) setProperty(data);
      })
      .catch((e) => {
        if (!cancelled && isWorkspaceCurrent())
          setError(e instanceof Error ? e.message : "未能載入物業");
      })
      .finally(() => {
        if (!cancelled && isWorkspaceCurrent()) setFetching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, userId, loading, retry, isWorkspaceCurrent]);
  const sale = property?.offerings.sale ?? null;
  const rent = property?.offerings.rent ?? null;
  const saleActive = sale?.status === "active";
  const rentActive = rent?.status === "active";
  const publicOffer = saleActive || rentActive;
  return (
    <AdminShell
      contentWidth="standard"
      title="管理物業"
      description="共用物業資料，獨立管理出售與出租。"
      breadcrumb={
        <nav aria-label="麵包屑">
          <Link to="/admin">後台</Link>
          {" › "}
          <Link to="/admin/listings">樓盤管理</Link>
          {" › 管理物業"}
        </nav>
      }
    >
      <Button asChild variant="ghost" className="mb-4">
        <Link to="/admin/listings">返回物業列表</Link>
      </Button>
      {loading || fetching ? <p role="status">正在載入物業…</p> : null}
      {error ? (
        <>
          <AdminError message={error} />
          <Button onClick={() => setRetry((v) => v + 1)}>重新載入</Button>
        </>
      ) : null}
      {!loading && !fetching && !error && !property ? <p>找不到物業或沒有存取權限。</p> : null}
      {property ? (
        <div className="pb-28 lg:pb-0">
          <section
            aria-labelledby="property-share-heading"
            className="mb-5 rounded-xl border bg-card p-4"
          >
            <h2 id="property-share-heading" className="text-base font-semibold">
              分享呢個樓盤
            </h2>
            <p className="mt-1 mb-3 text-sm text-muted-foreground">
              用個人連結分享，客人會見到由所選代理負責；樓盤查詢會保留分享歸屬。
            </p>
            <AgentShareLinkButton
              context={shareContext}
              contextLoading={shareLoading}
              contextError={Boolean(shareContextError)}
              listingNo={property.propertyNo}
              listingTitle={neutralPropertyTitle(property.shared.title_zh || property.title)}
              estateName={property.estateName}
              saleableArea={property.shared.saleable_area ?? property.saleableArea}
              bedrooms={property.shared.bedrooms}
              salePrice={saleActive ? sale.price : null}
              rentPrice={rentActive ? rent.rent : null}
              saleActive={saleActive}
              rentActive={rentActive}
              coverImageUrl={property.shared.images[0] ?? null}
              status={publicOffer ? "active" : "offline"}
              showPreview
              showPoster
              showUrl
              stickyMobile
            />
          </section>
          <AdminPropertyWorkspace
            key={`${id}:${retry}`}
            initial={property}
            sourceId={id}
            isWorkspaceCurrent={isWorkspaceCurrent}
            onPropertyUpdated={setProperty}
            onUnavailable={() => {
              if (!isWorkspaceCurrent()) return;
              unavailable.current = true;
              setProperty(null);
              setFetching(false);
              setError(null);
            }}
          />
        </div>
      ) : null}
    </AdminShell>
  );
}
