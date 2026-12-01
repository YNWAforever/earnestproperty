import { AdminStaffWorkspace } from "@/components/admin/AdminStaffWorkspace";
import { useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { AdminEmptyState } from "@/components/admin/AdminEmptyState";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { AdminToolbar } from "@/components/admin/AdminToolbar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchAdminPage } from "@/lib/neon/admin-data";
import type { AdminPageRows, CursorPage } from "@/lib/neon/admin-pagination";

export const Route = createFileRoute("/admin/estates")({
  head: () => ({
    meta: [{ title: "屋苑管理｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: () => (
    <AdminStaffWorkspace
      component={AdminEstates}
      title="屋苑管理"
      roles={["admin", "manager"]}
      contentWidth="standard"
    />
  ),
});

function AdminEstates({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const [query, setQuery] = useState("");
  const [request, setRequest] = useState<{ q: string; cursor: string | null }>({
    q: "",
    cursor: null,
  });
  const [result, setResult] = useState<{
    request: typeof request;
    page?: CursorPage<AdminPageRows["estateDirectory"]>;
    error?: string;
  } | null>(null);
  const page = result?.request === request ? result.page : null;
  const error = result?.request === request ? result.error : null;
  const term = query.trim();
  const searching = term !== request.q;

  useEffect(() => {
    if (!searching) return;
    const timer = window.setTimeout(() => setRequest({ q: term, cursor: null }), 300);
    return () => window.clearTimeout(timer);
  }, [term, searching]);

  useEffect(() => {
    let cancelled = false;
    const current = () => !cancelled && isWorkspaceCurrent();
    fetchAdminPage({ data: { resource: "estateDirectory", ...request, limit: 40 } }, current)
      .then((page) => {
        if (current()) setResult({ request, page });
      })
      .catch((err) => {
        if (current())
          setResult({ request, error: err instanceof Error ? err.message : "未能載入屋苑資料" });
      });
    return () => {
      cancelled = true;
    };
  }, [request, isWorkspaceCurrent]);

  return (
    <AdminShell
      contentWidth="standard"
      title="屋苑管理"
      description="管理屋苑別名、地址、座標、交通、校網及核實狀態。"
      actions={
        <Button asChild size="sm" className="h-11 lg:h-9">
          <Link to="/admin/estates/new">
            <Plus className="mr-2 h-4 w-4" />
            新增屋苑
          </Link>
        </Button>
      }
    >
      <AdminToolbar
        filters={
          <Input
            type="search"
            maxLength={160}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜尋屋苑名稱、slug 或地區"
            aria-label="搜尋屋苑"
            className="h-11 w-full max-w-sm lg:h-9"
          />
        }
      />
      {error && !searching ? (
        <div>
          <AdminError message={error} />
          <Button variant="outline" onClick={() => setRequest({ ...request })}>
            重新載入屋苑
          </Button>
        </div>
      ) : null}
      {searching || (!page && !error) ? <Skeleton className="h-72 w-full" /> : null}
      {!searching && page?.rows.length === 0 ? (
        request.q ? (
          <AdminEmptyState
            title="找不到符合的屋苑"
            description="試試其他名稱、slug 或地區。"
            action={
              <Button variant="outline" onClick={() => setQuery("")}>
                清除搜尋
              </Button>
            }
          />
        ) : (
          <AdminEmptyState title="未有屋苑" description="新增第一個屋苑後即可管理完整資料。" />
        )
      ) : null}
      {!searching && page && page.rows.length > 0 ? (
        <Card>
          <CardContent className="p-0">
            <p className="border-b px-4 py-2 text-xs text-muted-foreground">
              本頁 {page.rows.length} 個屋苑，共 {page.total} 個
            </p>
            <div className="min-w-0">
              <Table containerLabel="屋苑清單" className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>屋苑</TableHead>
                    <TableHead>地區</TableHead>
                    <TableHead className="text-right">伙數</TableHead>
                    <TableHead className="w-20 text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.rows.map((estate) => (
                    <TableRow key={estate.id}>
                      <TableCell>
                        <p className="font-medium">{estate.name_zh}</p>
                        <p className="text-xs text-muted-foreground">{estate.slug}</p>
                      </TableCell>
                      <TableCell>{estate.district_slug}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {estate.total_units?.toLocaleString() ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="outline" size="sm" className="h-11 px-2 lg:h-8">
                          <Link to="/admin/estates/$id" params={{ id: estate.id }}>
                            編輯
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : null}
      {!searching && (request.cursor || page?.nextCursor) ? (
        <div className="mt-3 flex gap-2">
          <Button
            variant="outline"
            disabled={!request.cursor}
            onClick={() => setRequest({ q: term, cursor: null })}
          >
            第一頁
          </Button>
          <Button
            variant="outline"
            disabled={!page?.nextCursor}
            onClick={() => {
              if (page?.nextCursor) setRequest({ q: term, cursor: page.nextCursor });
            }}
          >
            下一頁
          </Button>
        </div>
      ) : null}
    </AdminShell>
  );
}
