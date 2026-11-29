import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { AdminShell } from "@/components/admin/AdminShell";
import { AgentShareLinkButton } from "@/components/admin/AgentShareLinkButton";
import { useAgentShareContext } from "@/components/admin/use-agent-share-context";
import { PropertyForm } from "@/components/dashboard/PropertyForm";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { fetchAdminProperty } from "@/lib/neon/admin-data";
import type { AdminPropertyInput } from "@/lib/neon/admin-data.types";

type EditableProperty = Partial<AdminPropertyInput> & { id: string };

export const Route = createFileRoute("/admin/listings_/$id")({
  head: () => ({
    meta: [{ title: "編輯放盤｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: EditAdminListingPage,
});

function EditAdminListingPage() {
  const { id } = Route.useParams();
  const { user, loading } = useNeonAuth();
  const { context: shareContext } = useAgentShareContext();
  const navigate = useNavigate();
  const [property, setProperty] = useState<EditableProperty | null>(null);
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setProperty(null);

    if (loading)
      return () => {
        cancelled = true;
      };
    if (!user) {
      setFetching(false);
      return () => {
        cancelled = true;
      };
    }

    setFetching(true);
    fetchAdminProperty({ data: { id } })
      .then((data) => {
        if (cancelled) return;
        setProperty(data as EditableProperty | null);
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(err instanceof Error ? err.message : String(err));
        setProperty(null);
      })
      .finally(() => {
        if (cancelled) return;
        setFetching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, loading, user]);

  return (
    <AdminShell
      title="編輯放盤"
      description="更新放盤內容、相片、代理、SEO 及發布狀態。"
      // AdminShell gained `breadcrumb` for exactly these two child routes and
      // then had no callers, so a staff member on a detail page had no path
      // back beyond a lone 返回 button.
      breadcrumb={
        <nav aria-label="麵包屑">
          <Link to="/admin" className="hover:underline">
            後台
          </Link>
          {" › "}
          <Link to="/admin/listings" className="hover:underline">
            放盤
          </Link>
          {" › 編輯"}
        </nav>
      }
    >
      <div className="max-w-3xl">
        <Button asChild variant="ghost" size="sm" className="mb-4">
          <Link to="/admin/listings">
            <ArrowLeft className="mr-1 h-4 w-4" />
            返回
          </Link>
        </Button>
        {loading || fetching ? <Skeleton className="h-96 w-full" /> : null}
        {!loading && !fetching && !property ? (
          <div className="rounded-lg border bg-background p-8 text-center">
            <p className="text-sm text-muted-foreground">找不到放盤或無權限編輯。</p>
            <Button asChild variant="link" className="mt-3">
              <Link to="/admin/listings">返回放盤</Link>
            </Button>
          </div>
        ) : null}
        {!loading && !fetching && property ? (
          <div className="space-y-4">
            {/* Above the form: the link is the asset a salesman hands to a
                client, so it is the first thing on the page, and the exact URL
                stays visible in a readonly field for manual copy/printing.
                No `deal`: this page edits one specific offering row, and the
                public page already knows its own deal type -- `deal` is only for
                a listing advertised for both sale and rent at once. */}
            <AgentShareLinkButton
              showUrl
              listingNo={property.listing_no ?? ""}
              status={String(property.status ?? "")}
              context={shareContext}
            />
            <PropertyForm property={property} onSaved={() => navigate({ to: "/admin/listings" })} />
          </div>
        ) : null}
      </div>
    </AdminShell>
  );
}
