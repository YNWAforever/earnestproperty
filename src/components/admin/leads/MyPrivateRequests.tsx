import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { Button } from "@/components/ui/button";
import type { MyPrivateRequestRow } from "@/lib/admin/private-followups";
import { formatHkDateTime } from "@/lib/format";
import { fetchMyPrivateEnquiryRequests } from "@/lib/neon/admin-data";

const KIND_LABEL = { handoff: "接手", correction: "更正" } as const;
const STATUS_LABEL = {
  pending: "待主管處理",
  approved: "已批准",
  declined: "未批准",
  superseded: "已失效",
} as const;

export function MyPrivateRequests({ isCurrent }: { isCurrent: () => boolean }) {
  const [rows, setRows] = useState<MyPrivateRequestRow[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!isCurrent()) return;
    setError("");
    try {
      const result = await fetchMyPrivateEnquiryRequests();
      if (!isCurrent()) return;
      setRows(result);
    } catch (err) {
      if (!isCurrent()) return;
      setError(adminErrorMessage(err, "未能載入申請紀錄，請重試。"));
    }
  }, [isCurrent]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!error && (!rows || rows.length === 0)) return null;
  return (
    <section
      aria-labelledby="my-private-requests-heading"
      className="rounded-lg border bg-card p-4 sm:p-6"
    >
      <h2 id="my-private-requests-heading" className="text-base font-semibold">
        我的申請
      </h2>
      {error ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button type="button" variant="outline" className="h-11" onClick={() => void load()}>
            重試
          </Button>
        </div>
      ) : null}
      {rows?.length ? (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {KIND_LABEL[row.kind]} · {STATUS_LABEL[row.status]}
                {row.createdAt ? ` · ${formatHkDateTime(row.createdAt)}` : ""}
              </span>
              {row.leadId ? (
                <Button asChild variant="ghost" className="h-11">
                  <Link to="/admin/leads" search={{ lead: row.leadId }}>
                    查看查詢
                  </Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
