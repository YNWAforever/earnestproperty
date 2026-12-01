import { AdminStaffWorkspace } from "@/components/admin/AdminStaffWorkspace";
import { useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";

import { AdminEmptyState } from "@/components/admin/AdminEmptyState";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { AdminToolbar } from "@/components/admin/AdminToolbar";
import { useStaffSession } from "@/components/admin/staff-session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { formatPrice } from "@/lib/format";
import { fetchAdminEstateOptions, fetchAdminTransactionsFiltered } from "@/lib/neon/admin-data";
import type {
  AdminTransactionFiltersInput,
  AdminTransactionRow,
} from "@/lib/neon/admin-data.types";

type Estate = { id: string; name_zh: string; district_slug: string };
type TransactionFilters = {
  q: string;
  deal_type: "all" | "sale" | "rent";
  estate_id: string;
  verification_state: "all" | "unverified" | "pending" | "verified";
  attribution_status:
    | "all"
    | "missing"
    | "draft"
    | "verified_attributed"
    | "verified_unattributed"
    | "cancelled";
};

const defaultFilters: TransactionFilters = {
  q: "",
  deal_type: "all",
  estate_id: "all",
  verification_state: "all",
  attribution_status: "all",
};

const verificationLabels: Record<string, string> = {
  unverified: "未核實",
  pending: "審核中",
  verified: "已核實",
};

export const Route = createFileRoute("/admin/transactions")({
  head: () => ({
    meta: [{ title: "成交管理｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: () => (
    <AdminStaffWorkspace
      component={AdminTransactions}
      title="成交管理"
      roles={["admin", "manager", "agent"]}
      contentWidth="standard"
    />
  ),
});

function AdminTransactions({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const { user } = useNeonAuth();
  const userId = user?.id ?? null;
  const { session: staffSession } = useStaffSession(userId);
  const canSeeFinance =
    staffSession?.status === "ok" &&
    (staffSession.roles.includes("admin") || staffSession.roles.includes("manager"));
  const [rows, setRows] = useState<AdminTransactionRow[] | null>(null);
  const [estates, setEstates] = useState<Estate[]>([]);
  const [filters, setFilters] = useState<TransactionFilters>(defaultFilters);
  const [query, setQuery] = useState(defaultFilters.q);
  useEffect(() => {
    if (query === filters.q) return;
    const timer = window.setTimeout(() => setFilters((current) => ({ ...current, q: query })), 300);
    return () => window.clearTimeout(timer);
  }, [query, filters.q]);
  const [estateError, setEstateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingRows, setLoadingRows] = useState(false);
  const requestIdRef = useRef(0);

  const refreshTransactions = useCallback(async () => {
    if (!userId || !isWorkspaceCurrent()) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoadingRows(true);
    try {
      const data = await fetchAdminTransactionsFiltered({
        data: filters as AdminTransactionFiltersInput,
      });
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setRows(data as AdminTransactionRow[]);
      setError(null);
    } catch (err) {
      if (!isWorkspaceCurrent() || requestId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (isWorkspaceCurrent() && requestId === requestIdRef.current) setLoadingRows(false);
    }
  }, [filters, userId, isWorkspaceCurrent]);

  useEffect(() => {
    if (!userId || !isWorkspaceCurrent()) return;
    fetchAdminEstateOptions()
      .then((data) => {
        if (isWorkspaceCurrent()) setEstates(data as Estate[]);
      })
      .catch((err) => {
        if (isWorkspaceCurrent()) setEstateError(err instanceof Error ? err.message : String(err));
      });
  }, [userId, isWorkspaceCurrent]);

  useEffect(() => {
    refreshTransactions();
  }, [refreshTransactions]);

  return (
    <AdminShell
      title="成交管理"
      description="登記成交、核實來源、管理公開發布及內部歸因。"
      contentWidth="standard"
      actions={
        <Button asChild size="sm" className="h-11 lg:h-9">
          <Link to="/admin/transactions/new">
            <Plus className="mr-2 h-4 w-4" />
            新增成交
          </Link>
        </Button>
      }
    >
      <AdminToolbar
        filters={
          <>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜尋屋苑"
              aria-label="搜尋成交"
              className="h-11 w-full sm:w-56 lg:h-9"
            />
            <Select
              value={filters.deal_type}
              onValueChange={(v) =>
                setFilters((f) => ({ ...f, deal_type: v as TransactionFilters["deal_type"] }))
              }
            >
              <SelectTrigger className="h-11 w-[7rem] lg:h-9" aria-label="類型">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部類型</SelectItem>
                <SelectItem value="sale">買賣</SelectItem>
                <SelectItem value="rent">租賃</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={filters.estate_id}
              onValueChange={(v) => setFilters((f) => ({ ...f, estate_id: v }))}
            >
              <SelectTrigger className="h-11 w-[10rem] lg:h-9" aria-label="屋苑">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部屋苑</SelectItem>
                {estates.map((estate) => (
                  <SelectItem key={estate.id} value={estate.id}>
                    {estate.name_zh}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={filters.verification_state}
              onValueChange={(v) =>
                setFilters((f) => ({
                  ...f,
                  verification_state: v as TransactionFilters["verification_state"],
                }))
              }
            >
              <SelectTrigger className="h-11 w-[8rem] lg:h-9" aria-label="狀態">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部狀態</SelectItem>
                <SelectItem value="unverified">未核實</SelectItem>
                <SelectItem value="pending">審核中</SelectItem>
                <SelectItem value="verified">已核實</SelectItem>
              </SelectContent>
            </Select>
            {canSeeFinance ? (
              <Select
                value={filters.attribution_status}
                onValueChange={(v) =>
                  setFilters((f) => ({
                    ...f,
                    attribution_status: v as TransactionFilters["attribution_status"],
                  }))
                }
              >
                <SelectTrigger className="h-11 w-[10rem] lg:h-9" aria-label="歸因狀態">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部歸因</SelectItem>
                  <SelectItem value="missing">未建歸因</SelectItem>
                  <SelectItem value="draft">待核實</SelectItem>
                  <SelectItem value="verified_unattributed">已核實未歸因</SelectItem>
                  <SelectItem value="verified_attributed">完整歸因</SelectItem>
                  <SelectItem value="cancelled">已取消</SelectItem>
                </SelectContent>
              </Select>
            ) : null}
          </>
        }
      />

      {estateError ? <AdminError message={`屋苑篩選未能載入：${estateError}`} /> : null}
      {error ? <AdminError message={error} /> : null}
      {loadingRows && !rows ? <Skeleton className="h-72 w-full" /> : null}
      {rows && rows.length === 0 ? (
        <AdminEmptyState title="未有符合條件的成交記錄" description="調整篩選或新增一筆成交。" />
      ) : null}
      {rows && rows.length > 0 ? (
        <Card>
          <CardContent className="p-0">
            <div className="min-w-0">
              <Table containerLabel="成交列表" className="min-w-[840px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>屋苑</TableHead>
                    <TableHead>類型</TableHead>
                    <TableHead className="text-right">價錢</TableHead>
                    <TableHead>成交日</TableHead>
                    <TableHead>負責人</TableHead>
                    <TableHead>公開狀態</TableHead>
                    {canSeeFinance ? <TableHead>成交歸因</TableHead> : null}
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((transaction) => (
                    <TableRow key={transaction.id}>
                      <TableCell className="max-w-[11rem] truncate">
                        {transaction.estate_name_zh ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={transaction.deal_type === "rent" ? "secondary" : "default"}>
                          {transaction.deal_type === "rent" ? "租" : "售"}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        {formatPrice(Number(transaction.price), {
                          dealType: transaction.deal_type === "rent" ? "rent" : "sale",
                          exact: true,
                        }) ?? "—"}
                      </TableCell>
                      <TableCell>{transaction.deal_date ?? "—"}</TableCell>
                      <TableCell className="max-w-[10rem] truncate">
                        {transaction.agent_name ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={transaction.published ? "default" : "outline"}>
                          {transaction.published
                            ? "已發布"
                            : (verificationLabels[transaction.verification_state] ??
                              transaction.verification_state)}
                        </Badge>
                      </TableCell>
                      {canSeeFinance ? (
                        <TableCell>
                          {transaction.finance_visible ? (
                            <Badge
                              variant={
                                transaction.attribution_status === "verified_attributed"
                                  ? "default"
                                  : "outline"
                              }
                            >
                              {transaction.attribution_status === "verified_attributed"
                                ? "完整歸因"
                                : transaction.attribution_status === "verified_unattributed"
                                  ? "已核實未歸因"
                                  : transaction.attribution_status === "cancelled"
                                    ? "已取消"
                                    : transaction.attribution_status === "draft"
                                      ? "待核實"
                                      : "未建歸因"}
                            </Badge>
                          ) : (
                            "權限外"
                          )}
                        </TableCell>
                      ) : null}
                      <TableCell>
                        <div className="flex justify-end">
                          <Button asChild variant="outline" size="sm" className="h-11 px-2 lg:h-8">
                            <Link to="/admin/transactions/$id" params={{ id: transaction.id }}>
                              <Pencil className="mr-1 h-3.5 w-3.5" />
                              編輯
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </AdminShell>
  );
}
