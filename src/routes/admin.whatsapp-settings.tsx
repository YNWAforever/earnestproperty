import { useStaffWorkspaceIdentity, useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import * as Tabs from "@radix-ui/react-tabs";
import { AdminNoPermission } from "@/components/admin/AdminNoPermission";
import { AdminShell } from "@/components/admin/AdminShell";
import { useStaffSession } from "@/components/admin/staff-session";
import { StaffMappingWizard } from "@/components/admin/whatsapp/StaffMappingWizard";
import { EnquiryForwardingSettings } from "@/components/admin/EnquiryForwardingSettings";
import { HistoricalStaffResend } from "@/components/admin/HistoricalStaffResend";
import {
  parseWhatsappSettingsSearch,
  resolveWhatsappSettingsTab,
  WHATSAPP_SETTINGS_TABS,
  type WhatsappSettingsTab,
} from "@/components/admin/whatsapp/staff-mapping-wizard-state";
import { WhatsappServicePolicyEditor } from "@/components/admin/WhatsappServicePolicyEditor";
import { WhatsappChannelsSettings } from "@/components/admin/whatsapp/WhatsappChannelsSettings";
import { fetchAdminAgents } from "@/lib/neon/admin-data";
import { useNeonAuth } from "@/hooks/use-neon-auth";

const TAB_LABELS: Record<WhatsappSettingsTab, string> = {
  channels: "頻道與電話卡",
  notifications: "新查詢通知",
  staff: "同事接收",
  policy: "服務政策",
  history: "歷史重送",
};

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
  const navigate = Route.useNavigate();
  const activeTab = resolveWhatsappSettingsTab(search);
  const { user, loading } = useNeonAuth();
  const userId = user?.id ?? null;
  const [agents, setAgents] = useState<Awaited<ReturnType<typeof fetchAdminAgents>>>([]);
  const [error, setError] = useState("");
  // Mount a visited tab once and keep it hidden afterwards so drafts survive tab switches.
  const [mountedTabs, setMountedTabs] = useState<Set<WhatsappSettingsTab>>(
    () => new Set([activeTab]),
  );
  useEffect(() => {
    setMountedTabs((current) => {
      if (current.has(activeTab)) return current;
      const next = new Set(current);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);
  const handleTabChange = useCallback(
    (nextTab: string) => {
      const tab = WHATSAPP_SETTINGS_TABS.find((candidate) => candidate === nextTab);
      if (!tab || tab === activeTab) return;
      void navigate({ search: { ...search, tab } });
    },
    [activeTab, navigate, search],
  );
  const shouldMount = (tab: WhatsappSettingsTab) => tab === activeTab || mountedTabs.has(tab);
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
        {search.draftId ? (
          <a
            className="inline-block text-sm underline"
            href={"/admin/whatsapp-links?draftId=" + search.draftId}
          >
            返回連結草稿，重新預覽核對
          </a>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <Tabs.Root value={activeTab} onValueChange={handleTabChange}>
          <Tabs.List aria-label="WhatsApp 接收設定分頁" className="flex flex-wrap gap-2 border-b">
            {WHATSAPP_SETTINGS_TABS.map((tab) => (
              <Tabs.Trigger
                key={tab}
                value={tab}
                className="min-h-11 border-b-2 border-transparent px-3 py-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=active]:border-primary data-[state=active]:font-semibold lg:min-h-9"
              >
                {TAB_LABELS[tab]}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="channels" forceMount className="pt-4 data-[state=inactive]:hidden">
            {shouldMount("channels") ? <WhatsappChannelsSettings /> : null}
          </Tabs.Content>
          <Tabs.Content
            value="notifications"
            forceMount
            className="pt-4 data-[state=inactive]:hidden"
          >
            {shouldMount("notifications") ? (
              <EnquiryForwardingSettings isWorkspaceCurrent={isWorkspaceCurrent} />
            ) : null}
          </Tabs.Content>
          <Tabs.Content
            value="staff"
            forceMount
            className="space-y-4 pt-4 data-[state=inactive]:hidden"
          >
            {shouldMount("staff") ? (
              <>
                <p className="rounded border p-3 text-sm">
                  自動分派仍需核實 WOZTELL
                  執行／查證介面及人工改派政策。儲存映射不會執行分派；試送只有明確提交才會進入專用工作佇列。
                </p>
                {agents.length ? (
                  <StaffMappingWizard
                    isWorkspaceCurrent={isWorkspaceCurrent}
                    agents={agents}
                    initialStaffId={search.staffId}
                    initialStep={search.step}
                  />
                ) : null}
              </>
            ) : null}
          </Tabs.Content>
          <Tabs.Content value="policy" forceMount className="pt-4 data-[state=inactive]:hidden">
            {shouldMount("policy") ? (
              <WhatsappServicePolicyEditor
                isWorkspaceCurrent={isWorkspaceCurrent}
                agents={agents}
              />
            ) : null}
          </Tabs.Content>
          <Tabs.Content value="history" forceMount className="pt-4 data-[state=inactive]:hidden">
            {shouldMount("history") ? (
              <HistoricalStaffResend isWorkspaceCurrent={isWorkspaceCurrent} />
            ) : null}
          </Tabs.Content>
        </Tabs.Root>
      </div>
    </AdminShell>
  );
}
