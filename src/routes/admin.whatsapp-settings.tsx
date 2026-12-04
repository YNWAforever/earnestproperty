import { useStaffWorkspaceIdentity, useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AdminNoPermission } from "@/components/admin/AdminNoPermission";
import { AdminShell } from "@/components/admin/AdminShell";
import { useStaffSession } from "@/components/admin/staff-session";
import { StaffMappingWizard } from "@/components/admin/whatsapp/StaffMappingWizard";
import { EnquiryForwardingSettings } from "@/components/admin/EnquiryForwardingSettings";
import { HistoricalStaffResend } from "@/components/admin/HistoricalStaffResend";
import { parseWhatsappSettingsSearch } from "@/components/admin/whatsapp/staff-mapping-wizard-state";
import { WhatsappServicePolicyEditor } from "@/components/admin/WhatsappServicePolicyEditor";
import { WhatsappChannelsSettings } from "@/components/admin/whatsapp/WhatsappChannelsSettings";
import { fetchAdminAgents } from "@/lib/neon/admin-data";
import { useNeonAuth } from "@/hooks/use-neon-auth";

export const Route = createFileRoute("/admin/whatsapp-settings")({
  validateSearch: parseWhatsappSettingsSearch,
  component: WhatsappSettings,
  head: () => ({
    meta: [
      { title: "WhatsApp 映射設定 | Earnest Admin" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
});

function WhatsappSettings() {
  const identity = useStaffWorkspaceIdentity(["admin", "manager"]);
  const { user } = useNeonAuth();
  const { session } = useStaffSession(user?.id ?? null);
  if (!identity)
    return (
      <AdminShell
        contentWidth="standard"
        title="WhatsApp 接收設定"
        description="核對實際 Inbox 帳戶、獨立通知目的地與核實證據。"
      >
        {session?.status === "ok" ? (
          <AdminNoPermission />
        ) : (
          <p role="status">正在核實管理員權限…</p>
        )}
      </AdminShell>
    );
  return <WhatsappSettingsWorkspace key={identity} identity={identity} />;
}
function WhatsappSettingsWorkspace({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const search = Route.useSearch();
  const { user, loading } = useNeonAuth();
  const userId = user?.id ?? null;
  const [agents, setAgents] = useState<Awaited<ReturnType<typeof fetchAdminAgents>>>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (loading || !userId || !isWorkspaceCurrent()) return;
    let live = true;
    fetchAdminAgents()
      .then((rows) => {
        if (live && isWorkspaceCurrent()) setAgents(rows);
      })
      .catch(() => {
        if (live && isWorkspaceCurrent())
          setError("未能載入同事；需要管理員／經理權限及已套用的資料庫遷移。");
      });
    return () => {
      live = false;
    };
  }, [userId, loading, isWorkspaceCurrent]);
  return (
    <AdminShell
      contentWidth="standard"
      title="WhatsApp 接收設定"
      description="核對實際 Inbox 帳戶、獨立通知目的地與核實證據。"
    >
      <div className="space-y-6">
        <p className="rounded border p-3 text-sm">
          自動分派仍需核實 WOZTELL
          執行／查證介面及人工改派政策。儲存映射不會執行分派；試送只有明確提交才會進入專用工作佇列。
        </p>
        {search.draftId ? (
          <a
            className="inline-block text-sm underline"
            href={"/admin/whatsapp-links?draftId=" + search.draftId}
          >
            返回連結草稿，重新預覽核對
          </a>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <WhatsappChannelsSettings />
        <EnquiryForwardingSettings isWorkspaceCurrent={isWorkspaceCurrent} />
        <HistoricalStaffResend isWorkspaceCurrent={isWorkspaceCurrent} />
        {agents.length ? (
          <StaffMappingWizard
            isWorkspaceCurrent={isWorkspaceCurrent}
            agents={agents}
            initialStaffId={search.staffId}
            initialStep={search.step}
          />
        ) : null}
        <WhatsappServicePolicyEditor isWorkspaceCurrent={isWorkspaceCurrent} agents={agents} />
      </div>
    </AdminShell>
  );
}
