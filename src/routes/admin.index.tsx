import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import {
  AlertTriangle,
  Building2,
  ClipboardList,
  ContactRound,
  HeartPulse,
  ListChecks,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";

import { AdminShell } from "@/components/admin/AdminShell";
import { adminAttentionIdentity, adminAttentionStore } from "@/components/admin/admin-attention";
import { useStaffSession } from "@/components/admin/staff-session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import {
  fetchOperationsAudit,
  fetchOperationsHealth,
} from "@/lib/admin/operations/operations-client";
import type { AuditPage, HealthData } from "@/lib/admin/operations/operations-types";
import { formatHkDateTime } from "@/lib/format";
import { DAILY_TASK_KIND_LABELS } from "@/lib/admin/daily-work";
import {
  fetchAdminDailyTasks,
  fetchAdminOverview,
  recordConversationFollowUp,
} from "@/lib/neon/admin-data";
import {
  FOLLOW_UP_ACTIONS,
  FOLLOW_UP_ACTION_LABELS,
  type FollowUpAction,
} from "@/lib/admin/follow-up-actions";
import type { AdminDailyTasks, AdminTodayTask } from "@/lib/neon/admin-data.types";
import { ADMIN_TERMS, HEALTH_STATUS_LABELS } from "@/lib/admin/glossary";
import { hasPermission } from "@/lib/control-plane/role-permissions";
import { listAdminTeam } from "@/lib/neon/admin-team";
import type { AdminTeamList } from "@/lib/neon/admin-team.types";

type Overview = Awaited<ReturnType<typeof fetchAdminOverview>>;
type MetricTarget =
  | "/admin/team"
  | "/admin/leads"
  | "/admin/leads/share-results"
  | "/admin/listings"
  | "/admin/whatsapp"
  | "/admin/operations";
type ReadState<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  identity?: string;
  checkedAt?: string;
};

const initialReadState = <T,>(): ReadState<T> => ({ data: null, error: null, loading: true });

function useOverviewRead<T>(identity: string | undefined, read: () => Promise<T>) {
  const [state, setState] = useState<ReadState<T>>(initialReadState);
  const epoch = useRef(0);
  const invalidateReads = useCallback(() => {
    epoch.current += 1;
  }, []);
  const refresh = useCallback(async () => {
    if (!identity) return;
    const request = ++epoch.current;
    setState((current) => ({ ...current, identity, error: null, loading: current.data === null }));
    try {
      const data = await read();
      if (request !== epoch.current) return;
      setState({
        data,
        error: null,
        loading: false,
        identity,
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (request !== epoch.current) return;
      const status =
        error instanceof Response
          ? error.status
          : error && typeof error === "object" && "status" in error
            ? error.status
            : null;
      const denied = status === 401 || status === 403;
      setState((current) => ({
        ...current,
        ...(denied ? { data: null, checkedAt: undefined } : {}),
        error: "暫時無法載入此營運資料，請稍後再試。",
        loading: false,
      }));
    }
  }, [identity, read]);

  useEffect(() => {
    invalidateReads();
    setState(initialReadState());
    if (identity) void refresh();
    return invalidateReads;
  }, [identity, refresh, invalidateReads]);

  return [
    state.identity === identity && identity ? state : initialReadState<T>(),
    refresh,
  ] as const;
}

export const Route = createFileRoute("/admin/")({
  head: () => ({
    meta: [{ title: "Admin｜Earnest Property" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminHome,
});

function AdminHome() {
  const { user } = useNeonAuth();
  const { session, loading } = useStaffSession(user?.id ?? null);
  const identity =
    user && !loading && session?.status === "ok"
      ? JSON.stringify([user.id, session.staffId, [...session.roles].sort()])
      : undefined;
  const attentionIdentity = adminAttentionIdentity(user?.id ?? null, session);
  const attentionSnapshot = useSyncExternalStore(
    adminAttentionStore.subscribe,
    adminAttentionStore.getSnapshot,
    adminAttentionStore.getSnapshot,
  );
  const attentionCounts =
    attentionSnapshot.identity === attentionIdentity ? attentionSnapshot.counts : null;
  const readOverview = useCallback(() => fetchAdminOverview(), []);
  const readDaily = useCallback(() => fetchAdminDailyTasks(), []);
  const readTeam = useCallback(() => listAdminTeam({ data: { limit: 50 } }), []);
  const readHealth = useCallback(async () => (await fetchOperationsHealth()).data, []);
  const readActivity = useCallback(
    async () => (await fetchOperationsAudit({ limit: 5, category: "staff" })).data,
    [],
  );
  const [overview, refreshOverview] = useOverviewRead<Overview>(identity, readOverview);
  const dueOnly = useLocation({ select: (location) => location.hash === "today-followups" });
  const [daily, refreshDaily] = useOverviewRead<AdminDailyTasks>(
    identity && dueOnly ? `${identity}:today-followups` : identity,
    readDaily,
  );
  // The team directory is read by admin and manager, the activity log by whoever holds
  // audit.read. Everyone else never asks, so no card of theirs can fail with a 403.
  const roles = session?.status === "ok" ? session.roles : [];
  const canSeeTeam = roles.some((role) => role === "admin" || role === "manager");
  const canSeeActivity = hasPermission(roles, "audit.read");
  // Operations health stays available to agents through their direct deep link, but is not
  // part of their daily overview (unlike the admin/manager summary).
  const showHealth = roles.some((role) => role === "admin" || role === "manager");
  const [team, refreshTeam] = useOverviewRead<AdminTeamList>(
    canSeeTeam ? identity : undefined,
    readTeam,
  );
  const [health, refreshHealth] = useOverviewRead<HealthData>(
    showHealth ? identity : undefined,
    readHealth,
  );
  const [activity, refreshActivity] = useOverviewRead<AuditPage>(
    canSeeActivity ? identity : undefined,
    readActivity,
  );
  const isAdmin = roles.includes("admin");
  const showPrivateFollowUps = roles.includes("agent");
  const salesOnly = showPrivateFollowUps && !canSeeTeam;
  const privateFollowUpSummary = overview.data?.myPrivateFollowUps;
  const attention = team.data?.members.filter((member) => member.needsAttention) ?? [];
  const staffActivity =
    activity.data?.rows.filter((entry) => entry.action.startsWith("staff.")) ?? [];
  const today = (
    <TodayTasks
      daily={daily}
      salesOnly={salesOnly}
      dueOnly={dueOnly}
      dueCount={attentionCounts?.todayFollowups}
      refreshDaily={refreshDaily}
    />
  );

  const refreshAll = () => {
    void Promise.all([
      refreshOverview(),
      refreshDaily(),
      refreshTeam(),
      refreshHealth(),
      refreshActivity(),
    ]);
    if (attentionIdentity) void adminAttentionStore.refresh(attentionIdentity);
  };

  return (
    <AdminShell
      contentWidth="standard"
      title="總覽"
      description={
        showHealth
          ? "團隊、客戶查詢與系統狀態的即時工作起點。"
          : "「待回覆」只計公司 WhatsApp 未見人手回覆嘅對話。私人跟進請記喺客戶查詢。"
      }
      actions={
        <>
          {canSeeTeam || roles.includes("agent") ? (
            <Button asChild size="sm" className="h-11 lg:h-9">
              <Link to="/admin/leads" search={{ capture: "private" }}>
                {ADMIN_TERMS.recordPrivateEnquiry}
              </Link>
            </Button>
          ) : null}
          {canSeeTeam ? (
            <Button asChild size="sm" variant="outline" className="h-11 lg:h-9">
              <Link to="/admin/share-adoption">{ADMIN_TERMS.shareAdoption}</Link>
            </Button>
          ) : null}
          {roles.includes("agent") ? (
            <Button asChild size="sm" variant="outline" className="h-11 lg:h-9">
              <Link to="/admin/share-listings">分享樓盤</Link>
            </Button>
          ) : null}
          <Button
            onClick={refreshAll}
            size="sm"
            type="button"
            variant="outline"
            className="min-w-11"
          >
            <RefreshCw aria-hidden="true" />
            <span className={salesOnly ? "max-[380px]:sr-only" : undefined}>重新整理</span>
          </Button>
        </>
      }
    >
      <section aria-labelledby="overview-work-heading" className="mb-4 sm:mb-6">
        <div className={salesOnly ? "sr-only" : "mb-3"}>
          <h2 id="overview-work-heading" className="text-base font-semibold text-foreground">
            今日工作
          </h2>
          {!salesOnly ? (
            <p className="mt-1 text-sm text-muted-foreground">
              「待回覆」只計系統未見經 WOZTELL 發出的人手回覆；私人
              WhatsApp／電話跟進請記錄在客戶查詢。
            </p>
          ) : null}
        </div>
        <div
          className={`grid gap-2 sm:gap-3 ${showPrivateFollowUps ? "grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-3"}`}
        >
          <WorkMetricCard
            icon={MessageCircle}
            label="待回覆"
            value={attentionCounts?.unansweredConversations}
            hint={
              attentionCounts
                ? `即將逾期 ${attentionCounts.urgentConversations ?? 0} · 超過 24 小時 ${attentionCounts.backlogConversations ?? 0}`
                : "系統未見人手回覆"
            }
            to="/admin/whatsapp"
            search={{ status: "awaiting" }}
          />
          <WorkMetricCard
            icon={ClipboardList}
            label="待接手"
            value={attentionCounts?.awaitingHandoff}
            hint="已指派而未確認"
            to="/admin/whatsapp"
            search={{ status: "handoff" }}
          />
          <WorkMetricCard
            icon={ContactRound}
            label="今日跟進"
            value={attentionCounts?.todayFollowups}
            hint="到期或逾期未完成"
            to="/admin"
            hash="today-followups"
          />
          {showPrivateFollowUps ? (
            <WorkMetricCard
              icon={ListChecks}
              label="私人查詢待跟進"
              value={privateFollowUpSummary?.open}
              hint={
                privateFollowUpSummary
                  ? privateFollowUpSummary.open === 0
                    ? "暫時沒有待跟進私人查詢"
                    : `未排下一步 ${privateFollowUpSummary.unscheduled} · 逾期 ${privateFollowUpSummary.overdue}`
                  : "只計你負責的私人查詢"
              }
              to="/admin/my-results"
              hash="my-private-followups"
            />
          ) : null}
        </div>
      </section>

      {salesOnly ? <div className="mb-6">{today}</div> : null}

      <section aria-labelledby="overview-metrics-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="overview-metrics-heading" className="text-base font-semibold text-foreground">
              營運概況
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              客戶資料範圍：
              {overview.data?.scope === "own"
                ? "我負責的查詢與對話"
                : overview.data?.scope === "all"
                  ? "全公司"
                  : "待讀取"}
              ；公開樓盤為全站資料。
              {overview.checkedAt
                ? ` 資料截至 ${new Date(overview.checkedAt).toLocaleString("zh-HK", { timeZone: "Asia/Hong_Kong" })}（香港時間）。`
                : ""}
            </p>
          </div>
        </div>
        <div
          className={`grid gap-3 sm:grid-cols-2 ${showHealth ? "xl:grid-cols-3" : "xl:grid-cols-4"}`}
        >
          {canSeeTeam ? (
            <>
              <OverviewMetricCard
                icon={Users}
                label="啟用團隊"
                loading={team.loading}
                error={team.error}
                checkedAt={team.checkedAt}
                to="/admin/team"
                value={team.data?.counts.active}
              />
              <OverviewMetricCard
                icon={AlertTriangle}
                label="待處理邀請"
                loading={team.loading}
                error={team.error}
                checkedAt={team.checkedAt}
                to="/admin/team"
                value={team.data?.counts.invited}
              />
            </>
          ) : null}
          <OverviewMetricCard
            icon={ContactRound}
            label="開放查詢"
            loading={overview.loading}
            error={overview.error}
            checkedAt={overview.checkedAt}
            to="/admin/leads"
            search={{ stage: "open" }}
            value={overview.data?.openLeads}
          />
          {canSeeTeam ? (
            <OverviewMetricCard
              icon={ClipboardList}
              label="私人查詢申請"
              loading={overview.loading}
              error={overview.error}
              checkedAt={overview.checkedAt}
              to="/admin/leads/share-results"
              value={overview.data?.pendingPrivateRequests ?? undefined}
            />
          ) : null}
          {showHealth ? (
            <OverviewMetricCard
              icon={HeartPulse}
              label="系統健康"
              loading={health.loading}
              error={health.error}
              checkedAt={health.checkedAt}
              to="/admin/operations"
              value={health.data ? healthLabel(health.data.status) : undefined}
            />
          ) : null}
          <OverviewMetricCard
            icon={Building2}
            label="目前公開物業"
            loading={overview.loading}
            error={overview.error}
            checkedAt={overview.checkedAt}
            to="/admin/listings"
            search={{ publication: "public", status: "active" }}
            value={overview.data?.publicProperties}
          />
          <OverviewMetricCard
            icon={Building2}
            label="公開租售盤"
            loading={overview.loading}
            error={overview.error}
            checkedAt={overview.checkedAt}
            to="/admin/listings"
            search={{ publication: "public", status: "active" }}
            value={overview.data?.publicOffers}
          />
          <OverviewMetricCard
            icon={MessageCircle}
            label="開放對話"
            loading={overview.loading}
            error={overview.error}
            checkedAt={overview.checkedAt}
            to="/admin/whatsapp"
            search={{ status: "open" }}
            value={overview.data?.openConversations}
          />
        </div>
      </section>

      {!salesOnly ? (
        <section className="mt-6 grid gap-6 lg:grid-cols-2">
          {today}
          {isAdmin ? (
            <OperationalCard
              id="overview-attention"
              title="需要跟進"
              description="失敗、逾期或需要處理的帳戶邀請會保留在團隊工作台。"
              icon={AlertTriangle}
              loading={team.loading}
              error={team.error}
              checkedAt={team.checkedAt}
            >
              {attention.length ? (
                <ul className="space-y-2 text-sm">
                  {attention.slice(0, 5).map((member) => (
                    <li
                      className="flex items-center justify-between gap-3 rounded-md bg-warning px-3 py-2"
                      key={member.id}
                    >
                      <span className="font-medium text-foreground">
                        {member.name?.trim() || "未命名成員"}
                      </span>
                      <span className="text-xs text-muted-foreground">需要檢查邀請或帳戶狀態</span>
                    </li>
                  ))}
                </ul>
              ) : !team.data?.nextCursor ? (
                <p className="text-sm text-muted-foreground">目前沒有需要立即處理的團隊項目。</p>
              ) : null}
              {team.data?.nextCursor || attention.length > 5 ? (
                <Link
                  className="text-sm underline"
                  to="/admin/team"
                  search={{ state: "attention" }}
                >
                  查看所有需要跟進的成員
                </Link>
              ) : null}
            </OperationalCard>
          ) : null}
          {canSeeActivity ? (
            <OperationalCard
              id="overview-activity"
              title="最近職員活動"
              description="只顯示已淨化的操作名稱與結果；不顯示身分資料、要求內容或中繼資料。"
              icon={ShieldCheck}
              loading={activity.loading}
              error={activity.error}
              checkedAt={activity.checkedAt}
            >
              {staffActivity.length ? (
                <ul className="space-y-2 text-sm">
                  {staffActivity.map((entry) => (
                    <li className="flex items-center justify-between gap-3" key={entry.id}>
                      <span className="font-medium text-foreground">
                        {staffActivityLabel(entry.action)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {entry.outcome === "success"
                          ? "已完成"
                          : entry.outcome === "failure"
                            ? "需要檢查"
                            : "已拒絕"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">目前沒有可安全顯示的最近活動。</p>
              )}
            </OperationalCard>
          ) : null}
        </section>
      ) : null}
    </AdminShell>
  );
}

const todayTaskLabels = DAILY_TASK_KIND_LABELS;

function TodayTasks({
  daily,
  salesOnly,
  dueOnly,
  dueCount,
  refreshDaily,
}: {
  daily: ReadState<AdminDailyTasks>;
  salesOnly: boolean;
  dueOnly: boolean;
  dueCount?: number;
  refreshDaily: () => void;
}) {
  const priority = daily.data?.priority ?? [];
  const tasks = dueOnly ? priority.filter((task) => task.kind === "follow_up") : priority;
  const backlog = dueOnly ? [] : (daily.data?.backlog ?? []);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dueOnly || daily.loading) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView({ block: "start" });
  }, [dueOnly, daily.loading]);

  function taskList(items: AdminTodayTask[]) {
    return (
      <ul className="space-y-2 text-sm">
        {items.map((task) => (
          <li key={`${task.kind}-${task.id}`}>
            <TodayTaskLink task={task} checkedAt={daily.data?.checkedAt} dueOnly={dueOnly} />
            {task.kind === "conversation" && task.conversationId ? (
              <FollowUpActions conversationId={task.conversationId} onDone={refreshDaily} />
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div
      ref={target}
      id="today-followups"
      tabIndex={-1}
      className="min-w-0 scroll-mt-4 rounded-xl focus-visible:outline-ring"
    >
      <OperationalCard
        id="overview-today"
        title={dueOnly ? "今日跟進" : "今日待辦"}
        action={
          dueOnly ? (
            <Button asChild variant="outline" size="sm" className="h-11 lg:h-9">
              <Link to="/admin" resetScroll={false}>
                全部待辦
              </Link>
            </Button>
          ) : null
        }
        description={
          dueOnly
            ? dueCount && tasks.length > 0 && tasks.length < dueCount
              ? `顯示最早到期的 ${tasks.length} 宗`
              : undefined
            : salesOnly
              ? undefined
              : "先處理即將逾期、24 小時內及到期的跟進；較早積壓另列；已排除內部測試。"
        }
        icon={ClipboardList}
        loading={daily.loading}
        error={daily.error}
        checkedAt={daily.checkedAt}
      >
        {tasks.length || backlog.length ? (
          <div className="space-y-4">
            {dueOnly ? (
              taskList(tasks)
            ) : tasks.length ? (
              <section aria-labelledby="overview-today-priority">
                <h3
                  id="overview-today-priority"
                  className={salesOnly ? "sr-only" : "mb-2 text-sm font-semibold text-foreground"}
                >
                  優先處理
                </h3>
                {taskList(tasks)}
              </section>
            ) : null}
            {backlog.length ? (
              <details className="rounded-md border px-3 py-2">
                <summary className="cursor-pointer text-sm font-semibold text-foreground">
                  較早積壓（超過 24 小時） · {daily.data?.backlogTotal} 項
                </summary>
                <section aria-label="較早積壓（超過 24 小時）" className="mt-2 space-y-2">
                  {taskList(backlog)}
                  <Link
                    className="inline-block text-xs underline"
                    to="/admin/whatsapp"
                    search={{ status: "backlog" }}
                  >
                    查看全部歷史積壓對話
                  </Link>
                </section>
              </details>
            ) : null}
          </div>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {dueOnly ? "今天沒有到期或逾期嘅跟進。" : "目前沒有待辦事項。"}
          </p>
        )}
      </OperationalCard>
    </div>
  );
}

function FollowUpActions({
  conversationId,
  onDone,
}: {
  conversationId: string;
  onDone: () => void;
}) {
  const [action, setAction] = useState<FollowUpAction | null>(null);
  const [reason, setReason] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!action) return;
    setError(null);
    try {
      await recordConversationFollowUp({
        data: {
          conversationId,
          action,
          reason: reason || null,
          dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        },
      });
      setAction(null);
      setReason("");
      setDueAt("");
      onDone();
    } catch {
      setError("未能記錄跟進，請再試。");
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      {FOLLOW_UP_ACTIONS.map((item) => (
        <Button
          key={item}
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setAction(item)}
        >
          {FOLLOW_UP_ACTION_LABELS[item]}
        </Button>
      ))}
      {action ? (
        <form
          className="flex w-full flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Input
            aria-label="跟進原因"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="原因"
          />
          <Input
            aria-label="跟進時間"
            type="datetime-local"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
          />
          <Button type="submit">儲存</Button>
          {error ? <span role="alert">{error}</span> : null}
        </form>
      ) : null}
    </div>
  );
}

function TodayTaskLink({
  task,
  checkedAt,
  dueOnly,
}: {
  task: AdminTodayTask;
  checkedAt?: string;
  dueOnly: boolean;
}) {
  const followUp = task.kind === "follow_up";
  const overdue = followUp && checkedAt && Date.parse(task.waitingSince) < Date.parse(checkedAt);
  const detail = followUp ? task.detail?.replace(/^今日跟進：/, "") : task.detail;
  const className =
    "flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted px-3 py-2 transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const content = (
    <>
      {!dueOnly ? <Badge variant="secondary">{todayTaskLabels[task.kind]}</Badge> : null}
      {task.bucket === "urgent" ? (
        <Badge variant="destructive">{overdue ? "已逾期" : "即將逾期"}</Badge>
      ) : null}
      <span className="min-w-0 break-words font-medium text-foreground">{task.title}</span>
      {detail ? (
        <span className="min-w-0 break-words text-xs text-muted-foreground">{detail}</span>
      ) : null}
      <span className="ml-auto text-xs text-muted-foreground">
        {followUp ? "到期 " : "自 "}
        {formatHkDateTime(task.waitingSince) ?? "—"}
      </span>
    </>
  );

  if (task.kind === "conversation") {
    return (
      <Link
        className={className}
        to="/admin/whatsapp"
        search={{ conversation: task.conversationId ?? task.id }}
      >
        {content}
      </Link>
    );
  }
  if (task.kind === "handoff") {
    return (
      <Link
        className={className}
        to="/admin/whatsapp"
        search={{
          ...(task.conversationId ? { conversation: task.conversationId } : {}),
          ...(task.inquiryId ? { enquiry: task.inquiryId } : {}),
          ...(task.notificationId ? { notification: task.notificationId } : {}),
        }}
      >
        {content}
      </Link>
    );
  }
  if (task.kind === "private_request") {
    return (
      <Link className={className} to="/admin/leads/share-results">
        {content}
      </Link>
    );
  }
  return (
    <Link className={className} to="/admin/leads" search={{ lead: task.leadId ?? task.id }}>
      {content}
    </Link>
  );
}

function WorkMetricCard({
  icon: Icon,
  label,
  value,
  hint,
  to,
  search,
  hash,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number | undefined;
  hint: string;
  to: "/admin" | "/admin/whatsapp" | "/admin/my-results";
  search?: { status?: string };
  hash?: string;
}) {
  const shown = typeof value === "number" ? value.toLocaleString("zh-HK") : "—";
  const tileName = `${label}：${shown}`;
  const card = (
    <Card className="h-full border-border bg-card transition hover:border-primary/50 hover:shadow-sm">
      <CardContent className="grid grid-cols-[1fr_auto] items-center gap-x-1 gap-y-1 p-2.5 sm:p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <Icon className="hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden="true" />
        <p className="text-lg font-semibold tabular-nums text-foreground sm:col-span-2 sm:text-2xl">
          {shown}
        </p>
        <p className="col-span-2 text-xs text-muted-foreground sm:mt-1">{hint}</p>
      </CardContent>
    </Card>
  );
  return (
    <Link
      data-work-tile={label}
      to={to}
      search={search}
      hash={hash}
      aria-label={tileName}
      className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {card}
    </Link>
  );
}

function healthLabel(status: HealthData["status"]) {
  return HEALTH_STATUS_LABELS[status] ?? HEALTH_STATUS_LABELS.failed;
}

function staffActivityLabel(action: string) {
  const labels: Record<string, string> = {
    "staff.invited": "已邀請團隊成員",
    "staff.invitation_resent": "已重新寄送邀請",
    "staff.password_reset.requested": "已要求重設密碼",
    "staff.session_revocation": "已撤銷工作階段",
    "staff.roles_changed": "已更新團隊角色",
    "staff.identity_linked": "已連結成員登入帳戶",
    "staff.suspended": "已暫停團隊帳戶",
    "staff.reactivated": "已重新啟用團隊帳戶",
  };

  return labels[action] ?? "團隊帳戶已更新";
}

function OverviewMetricCard({
  icon: Icon,
  label,
  value,
  to,
  loading,
  error,
  checkedAt,
  search,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number | string | undefined;
  to: MetricTarget;
  search?: { publication?: "public"; status?: "active" | "open"; stage?: "open" };
  loading: boolean;
  error: string | null;
  checkedAt?: string;
}) {
  const shownValue = typeof value === "number" ? value.toLocaleString() : (value ?? "—");
  const tileName = `${label}：${loading && value === undefined ? "載入中" : shownValue}`;

  return (
    <Link to={to} search={search} aria-label={tileName}>
      <Card className="h-full border-border bg-card transition hover:border-primary/50 hover:shadow-sm focus-within:ring-2 focus-within:ring-ring">
        <CardContent className="flex items-start justify-between gap-3 p-4">
          <div>
            <p className="text-sm text-muted-foreground">{label}</p>
            {loading && value === undefined ? (
              <Skeleton className="mt-2 h-7 w-16" />
            ) : (
              <p className="mt-1 text-2xl font-semibold text-foreground">{shownValue}</p>
            )}
            {error ? (
              <p className="mt-2 text-xs text-destructive" role="alert">
                {error}
                <LastSuccessfulRead checkedAt={checkedAt} />
              </p>
            ) : null}
          </div>
          <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
        </CardContent>
      </Card>
    </Link>
  );
}

function OperationalCard({
  id,
  title,
  description,
  action,
  icon: Icon,
  loading,
  error,
  checkedAt,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
  error: string | null;
  checkedAt?: string;
  children: React.ReactNode;
}) {
  return (
    <Card aria-labelledby={id} className="border-border">
      <CardHeader className="p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle as="h2" className="flex items-center gap-2 text-base" id={id}>
            <Icon aria-hidden="true" className="h-4 w-4 text-primary" />
            {title}
          </CardTitle>
          {action}
        </div>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </CardHeader>
      <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6">
        {loading ? <Skeleton className="h-16 w-full" /> : null}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
            <LastSuccessfulRead checkedAt={checkedAt} />
          </p>
        ) : null}
        {!loading && !error ? children : null}
      </CardContent>
    </Card>
  );
}

function LastSuccessfulRead({ checkedAt }: { checkedAt?: string }) {
  return checkedAt ? (
    <span className="mt-1 block">
      最後成功讀取 {new Date(checkedAt).toLocaleString("zh-HK", { timeZone: "Asia/Hong_Kong" })}
      （香港時間）。
    </span>
  ) : null;
}
