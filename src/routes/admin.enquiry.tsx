import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AdminShell } from "@/components/admin/AdminShell";
import { adminErrorMessage } from "@/components/admin/admin-error-text";
import { useStaffSession } from "@/components/admin/staff-session";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import { fetchDispatchDetail } from "@/lib/neon/dispatch-detail";

export const Route = createFileRoute("/admin/enquiry")({
  validateSearch: (search: Record<string, unknown>) => ({
    dispatch: typeof search.dispatch === "string" ? search.dispatch : "",
  }),
  head: () => ({ meta: [{ title: "查詢通知｜晉誠地產" }, { name: "robots", content: "noindex" }] }),
  component: EnquiryPage,
});

function EnquiryPage() {
  const { dispatch } = Route.useSearch();
  const { user } = useNeonAuth();
  const { session } = useStaffSession(user?.id ?? null);
  return (
    <AdminShell title="查詢通知" description="" contentWidth="standard">
      {user && session?.status === "ok" && (
        <DispatchDetail
          key={JSON.stringify([user.id, session.staffId, session.roles, dispatch])}
          attemptId={dispatch}
        />
      )}
    </AdminShell>
  );
}

function DispatchDetail({ attemptId }: { attemptId: string }) {
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof fetchDispatchDetail>> | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetchDispatchDetail(attemptId).then(
      (result) => {
        if (active) setDetail(result);
      },
      (reason) => {
        if (active) setError(adminErrorMessage(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [attemptId]);
  return (
    <>
      {error ? (
        <p role="alert">{error}</p>
      ) : !detail ? (
        <p role="status">正在開啟查詢…</p>
      ) : (
        <article className="max-w-2xl space-y-4 rounded-lg border bg-card p-5">
          {detail.status && <p className="font-medium">{detail.status}</p>}
          {detail.listing && <p>{detail.listing}</p>}
          <section>
            <h2 className="mb-2 font-semibold">客人留言</h2>
            <p className="whitespace-pre-wrap break-words">{detail.message || "未有查詢文字"}</p>
          </section>
        </article>
      )}
    </>
  );
}
