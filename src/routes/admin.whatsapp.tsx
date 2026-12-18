import { adminErrorMessage, sendMayHaveReachedServer } from "@/components/admin/admin-error-text";
import { CustomerConfirmDetails } from "@/components/admin/CustomerConfirmLine";
import {
  customerConfirmLabel,
  templateRecipientLabel,
  type CustomerConfirmLabel,
} from "@/lib/admin/customer-label";
import { useStaffWorkspaceIdentity, useStaffWorkspaceCurrent } from "@/hooks/use-staff-workspace";
import { StaffNotificationPanel } from "@/components/admin/StaffNotificationPanel";
import { WhatsappEnquiryContext } from "@/components/admin/WhatsappEnquiryContext";
import { NoLinkInboxSummary } from "@/components/admin/whatsapp/NoLinkInbox";
import { EnquiryOnlyPanel } from "@/components/admin/whatsapp/EnquiryOnlyPanel";
import { useStaffSession } from "@/components/admin/staff-session";
import { adminAttentionIdentity, adminAttentionStore } from "@/components/admin/admin-attention";
import { INBOX_PRIMARY_FILTERS, isInboxConversationStatus } from "@/lib/admin/daily-work";
import { WhatsappAiSuggestions } from "@/components/admin/WhatsappAiSuggestions";
import { mergeMessagePages } from "@/lib/neon/admin-pagination";
import { WhatsappConsentDialog } from "@/components/admin/WhatsappConsentDialog";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, History, MessageCircle, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";

import { AdminConfirmDialog } from "@/components/admin/AdminConfirmDialog";
import { AdminDetailPanel } from "@/components/admin/AdminDetailPanel";
import { AdminEmptyState } from "@/components/admin/AdminEmptyState";
import { AdminError, AdminShell } from "@/components/admin/AdminShell";
import { CustomerWorkflowNav } from "@/components/admin/CustomerWorkflowNav";
import { AdminStatusSelect } from "@/components/admin/AdminStatusSelect";
import { staffPhoneFilterOptions } from "@/lib/admin/crm-noise";
import type { StaffPhoneFilter } from "@/lib/neon/staff-phone-sql";
import { leadQualityFilterOptions, type LeadQualityFilter } from "@/lib/neon/lead-quality";
import { OptOutEvidenceNotice } from "@/components/admin/whatsapp/OptOutEvidenceNotice";
import { ResolveUnknownOutboundDialog } from "@/components/admin/whatsapp/ResolveUnknownOutboundDialog";
import {
  MANAGER_RESOLVED_READBACK_NOTICE,
  outboundReadbackOutcome,
  shouldClearDraftAfterReadback,
} from "@/components/admin/whatsapp/safety-copy";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Textarea } from "@/components/ui/textarea";
import { useNeonAuth } from "@/hooks/use-neon-auth";
import {
  BACKGROUND_READ_ROLES,
  canApplyBackgroundRead,
  createBackgroundReadGate,
  errorAfterBackgroundListSuccess,
} from "@/lib/admin/background-refresh";
import { MIN_VISIBLE_INTERVAL_MS, useVisibleInterval } from "@/lib/admin/use-visible-interval";
import { BACKGROUND_READ_TIMEOUT_MS, withTimeout } from "@/lib/admin/with-timeout";
import {
  fetchAdminAgents,
  fetchAdminConversation,
  fetchAdminConversationAiAssist,
  fetchAdminOutboundIntent,
  fetchAdminOutboundReservation,
  fetchAdminPage,
  fetchAdminPageInBackground,
  fetchAdminWhatsappTemplates,
  fetchAdminWoztellStatus,
  runAdminWoztellBackfill,
  sendAdminConversationReply,
  sendAdminConversationTemplate,
  updateAdminConversation,
  recordConversationFollowUp,
  undoConversationFollowUp,
} from "@/lib/neon/admin-data";
import { canReplyToConversation, conversationAttention } from "@/lib/neon/admin-workflow";
import { describeTemplateParameters } from "@/lib/woztell/template-preview";
import type {
  AdminAgentRow,
  AdminConversationAiAssist,
  AdminConversationDetail,
  AdminConversationMessageRow,
  AdminConversationRow,
  AdminWhatsappTemplateRow,
} from "@/lib/neon/admin-data.types";
import { CONVERSATION_STATUS_LABELS } from "@/lib/admin/glossary";
import { HANDED_TO_WHATSAPP, HANDED_TO_WHATSAPP_NOTICE } from "@/lib/admin/plain-copy";

const conversationStatusOptions = Object.entries(CONVERSATION_STATUS_LABELS).map(
  ([value, label]) => ({ value, label }),
);

const inboxStatusFilterOptions = [
  { value: "all", label: "所有狀態" },
  // Not a stored status -- derived from who spoke last. Listed first because it
  // is the only entry that answers "what do I have to do now".
  { value: "awaiting", label: "待回覆" },
  { value: "urgent", label: "即將逾期" },
  { value: "backlog", label: "歷史積壓" },
  { value: "handoff", label: "待接手" },
  { value: "attention", label: "需處理" },
  { value: "mine", label: "我的對話" },
  { value: "unassigned", label: "未指派" },
  ...conversationStatusOptions,
];

const messageStatusLabels: Record<string, string> = {
  received: "已接收",
  queued: "已排隊",
  dispatching: "傳送中",
  accepted: HANDED_TO_WHATSAPP,
  delivered: "已送達",
  read: "已讀",
  unknown: "結果未確定",
  blocked: "已阻擋",
  cancelled: "已取消",
  sending: "傳送中",
  sent: "已送出",
  failed: "送出失敗",
};

const replyErrorLabels: Record<string, string> = {
  WOZTELL_DISABLED: "WhatsApp 發送目前暫停，請聯絡技術支援。",
  CONTACT_OPTED_OUT:
    "客戶已退訂推廣。客戶再次來訊後 24 小時內可用文字回覆；範本、推廣及問卷會保持停用。",
  OUTSIDE_24_HOUR_WINDOW: "超過 24 小時回覆窗口",
  CONVERSATION_NOT_FOUND: "找不到 WhatsApp 對話",
  MISSING_WOZTELL_MEMBER_ID: "此客戶尚未連接 WhatsApp 帳戶，請聯絡技術支援。",
  TEMPLATE_NOT_FOUND: "找不到此範本，可能已被停用，請重新整理後再試。",
  MESSAGE_CREATE_FAILED: "訊息未能建立，請再試一次。",
  OUTBOUND_READ_UNAVAILABLE: "暫未能核對傳送狀態，請稍後核對或聯絡支援；不要直接重送。",
  OUTBOUND_READ_STALE: "對話已更新，請重新核對傳送狀態。",
  OUTBOUND_NOT_FOUND_OR_FORBIDDEN: "找不到可讀取的傳送要求，或目前沒有權限，請聯絡支援核對。",
  OUTBOUND_PERSISTENCE_UNAVAILABLE: "未能確認傳送要求是否已保存，請先核對狀態；不要直接重送。",
  OUTBOUND_CONFLICT_OR_NOT_FOUND: "目前未能按此權限保存傳送要求，請重新載入對話並核對狀態。",
  // FX-12 [owner copy]
  IDENTITY_REVIEW_REQUIRED: "此對話身分待核對，請先確認客戶身分再回覆。",
};

// The open conversation and the inbox filters live in the URL, so a chat is
// shareable, survives reload, and can be linked to directly -- Command Center's
// 開啟 WhatsApp 對話 previously dropped the id and left the agent hunting through
// an unfiltered list. Only non-default values are written, so a plain
// /admin/whatsapp stays clean.
function parseWhatsappSearch(search: Record<string, unknown>) {
  const result: {
    conversation?: string;
    q?: string;
    status?: string;
    staff?: StaffPhoneFilter;
    quality?: LeadQualityFilter;
    notification?: string;
    enquiry?: string;
  } = {};
  for (const key of ["notification", "enquiry"] as const)
    if (
      typeof search[key] === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(search[key])
    )
      result[key] = search[key];
  if (typeof search.conversation === "string" && search.conversation.trim()) {
    result.conversation = search.conversation;
  }
  // TanStack's JSON search parser reads a plain ?q=4033349 as a number.
  // Preserve safe integer listing searches while rejecting other JSON shapes.
  const query =
    typeof search.q === "number" && Number.isSafeInteger(search.q) ? String(search.q) : search.q;
  if (typeof query === "string" && query.trim()) result.q = query;
  if (
    typeof search.status === "string" &&
    search.status !== "all" &&
    isInboxConversationStatus(search.status)
  )
    result.status = search.status;
  // Staff/notification numbers are hidden unless asked for (see staff-phone-sql.ts).
  if (search.staff === "show" || search.staff === "only") result.staff = search.staff;
  // Conversations whose contact has only 垃圾／測試 leads are hidden unless asked for.
  if (search.quality === "show" || search.quality === "only") result.quality = search.quality;
  return result;
}

export const Route = createFileRoute("/admin/whatsapp")({
  validateSearch: parseWhatsappSearch,
  head: () => ({
    meta: [{ title: "WhatsApp Inbox｜Earnest Admin" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminWhatsapp,
});

function AdminWhatsapp() {
  const identity = useStaffWorkspaceIdentity();
  if (!identity)
    return (
      <AdminShell
        contentWidth="wide"
        title="WhatsApp 收件匣"
        description="集中查看訊息、核對發送狀態及回覆對話。"
      >
        <Skeleton className="h-56 w-full" />
      </AdminShell>
    );
  return <AdminWhatsappWorkspace key={identity} identity={identity} />;
}
function AdminWhatsappWorkspace({ identity }: { identity: string }) {
  const isWorkspaceCurrent = useStaffWorkspaceCurrent(identity);
  const { user } = useNeonAuth();
  const { session: staffSession } = useStaffSession(user?.id ?? null);
  const canBackfill = staffSession?.status === "ok" && staffSession.roles.includes("admin");
  // The list poll reads only for the roles the list read accepts (a viewer's would be refused
  // every minute), and stops after a refused background read until a user list read succeeds.
  const staffRoles = staffSession?.status === "ok" ? staffSession.roles : null;
  const [pollGate] = useState(() => createBackgroundReadGate(BACKGROUND_READ_ROLES.inboxList));
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const isDesktop = useDesktopBreakpoint();
  const [listCursor, setListCursor] = useState<string | null>(null);
  const [nextListCursor, setNextListCursor] = useState<string | null>(null);
  const [listTotal, setListTotal] = useState(0);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const messageCursors = useRef<{ id: string; older: string | null; newest: string | null } | null>(
    null,
  );
  const [rows, setRows] = useState<AdminConversationRow[] | null>(null);
  const [agents, setAgents] = useState<AdminAgentRow[]>([]);
  const [templates, setTemplates] = useState<AdminWhatsappTemplateRow[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const templatesRequestRef = useRef(0);
  const [woztellEnabled, setWoztellEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingRows, setLoadingRows] = useState(false);
  // Lets the list poll see a user-started list read (重新整理, paging, a save's readback).
  const loadingRowsRef = useRef(loadingRows);
  loadingRowsRef.current = loadingRows;
  const [enquirySelections, setEnquirySelections] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminConversationDetail | null>(null);
  const [aiAssist, setAiAssist] = useState<AdminConversationAiAssist | null>(null);
  const visibleMessagesRef = useRef(detail?.messages ?? []);
  visibleMessagesRef.current = detail?.messages ?? [];
  const messageRefreshOffset = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  // Drafts are held per conversation. A single shared string meant clicking
  // another conversation to check a flat number silently destroyed a half-typed
  // reply, with no warning and no undo, under a 24-hour reply clock.
  //
  // Persisted to sessionStorage rather than guarded with useRouteLeaveGuard:
  // selecting a conversation is a same-route navigate, so treating a draft as
  // "dirty" would pop 尚未儲存 on every single conversation click. Persistence
  // gives the agent their text back after a reload or a trip to another admin
  // page, with no prompt at all. sessionStorage (not local) so the draft dies
  // with the tab rather than lingering on a shared office machine.
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Load this user's drafts once their identity is known, and re-load if the
  // signed-in user changes -- never carry one agent's drafts into another's
  // session.
  const staffUserId = user?.id ?? null;
  useEffect(() => {
    setReplyDrafts(readStoredReplyDrafts(staffUserId));
  }, [staffUserId]);

  useEffect(() => {
    writeStoredReplyDrafts(replyDrafts, staffUserId);
  }, [replyDrafts, staffUserId]);
  const [mutatingAction, setMutatingAction] = useState<string | null>(null);
  const outboundBusy = useRef(false);
  const outboundReservationGeneration = useRef(0);
  const mounted = useRef(false);
  const actorIdRef = useRef(staffUserId);
  actorIdRef.current = staffUserId;
  const [outboundReadback, setOutboundReadback] = useState<Record<string, boolean>>({});
  const [outboundReservations, setOutboundReservations] = useState<
    Record<string, "loading" | "ready" | "blocked" | "error">
  >({});
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (staffUserId && selectedId) {
      const key = staffUserId + ":" + selectedId;
      setOutboundReadback((current) => ({
        ...current,
        [key]: hasStoredOutboundRequest(staffUserId, selectedId),
      }));
    }
  }, [staffUserId, selectedId]);
  const [listUpdatedAt, setListUpdatedAt] = useState<number | null>(null);
  // 我的接手工作 re-reads (and blocks its actions) on every change of its key, so the key follows
  // user-started list reads only (load, 重新整理, paging, a save's readback). A poll still moves
  // 最後更新; its stamp is remembered so the key skips it.
  const backgroundListStampRef = useRef<number | null>(null);
  const [handoffRefreshKey, setHandoffRefreshKey] = useState<number | null>(null);
  useEffect(() => {
    if (listUpdatedAt !== backgroundListStampRef.current) setHandoffRefreshKey(listUpdatedAt);
  }, [listUpdatedAt]);
  // The user's own work changes what is waiting (a reply sent, a conversation updated, or
  // 重新整理 showing new messages), so a user-started list read also re-reads the nav badges at
  // once rather than up to a minute later. A poll never moves this key, so it adds no count read,
  // and the page's first load leaves the counts to the shell's own read.
  const attentionIdentity = adminAttentionIdentity(user?.id ?? null, staffSession);
  const attentionSnapshot = useSyncExternalStore(
    adminAttentionStore.subscribe,
    adminAttentionStore.getSnapshot,
    adminAttentionStore.getSnapshot,
  );
  const attentionCounts =
    attentionSnapshot.identity === attentionIdentity ? attentionSnapshot.counts : null;
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const firstListLoadRef = useRef(true);
  useEffect(() => {
    if (handoffRefreshKey === null) return;
    if (firstListLoadRef.current) {
      firstListLoadRef.current = false;
      return;
    }
    if (attentionIdentity) void adminAttentionStore.refresh(attentionIdentity);
  }, [handoffRefreshKey, attentionIdentity]);
  // What a failed list read put in the shared error banner: the only error a poll may clear.
  const listErrorRef = useRef<string | null>(null);
  const [aiAssistLoading, setAiAssistLoading] = useState(false);
  const [aiAssistError, setAiAssistError] = useState<string | null>(null);
  const inboxQuery = typeof search.q === "string" ? search.q : "";
  const inboxStatus = typeof search.status === "string" ? search.status : "all";
  const inboxStaff: StaffPhoneFilter = search.staff ?? "hide";
  const inboxQuality: LeadQualityFilter = search.quality ?? "hide";
  const [queryDraft, setQueryDraft] = useState(inboxQuery);
  const [queryIsComposing, setQueryIsComposing] = useState(false);
  const queryCompositionActive = useRef(false);

  const setWhatsappSearch = useCallback(
    (
      next: {
        conversation?: string;
        q?: string;
        status?: string;
        staff?: StaffPhoneFilter;
        quality?: LeadQualityFilter;
        notification?: string;
        enquiry?: string;
      },
      replace = true,
    ) => {
      void navigate({
        search: (current) => ({ ...current, ...next }),
        replace,
        resetScroll: false,
      });
    },
    [navigate],
  );

  useEffect(() => {
    setQueryDraft(inboxQuery);
  }, [inboxQuery]);

  // Keep uncommitted IME candidates local, including pauses longer than the
  // debounce. The ref also stops a queued old timer before React effect cleanup.
  useEffect(() => {
    if (queryIsComposing || queryDraft === inboxQuery) return;
    const timer = window.setTimeout(() => {
      if (!queryCompositionActive.current) setWhatsappSearch({ q: queryDraft.trim() || undefined });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [inboxQuery, queryDraft, queryIsComposing, setWhatsappSearch]);
  const [replyError, setReplyError] = useState<string | null>(null);
  const listRequestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const aiAssistRequestRef = useRef(0);
  const selectedIdRef = useRef<string | null>(null);

  const selectedRow = useMemo(
    () => rows?.find((conversation) => conversation.id === selectedId) ?? null,
    [rows, selectedId],
  );

  const canApplyConversationDetail = useCallback(
    (id: string) => {
      return mounted.current && isWorkspaceCurrent() && selectedIdRef.current === id;
    },
    [isWorkspaceCurrent],
  );

  const checkOutboundReservation = useCallback(
    async (targetId: string, actorId: string) => {
      const generation = ++outboundReservationGeneration.current;
      const key = actorId + ":" + targetId;
      const current = () =>
        canApplyConversationDetail(targetId) &&
        actorIdRef.current === actorId &&
        outboundReservationGeneration.current === generation;
      if (current()) setOutboundReservations((previous) => ({ ...previous, [key]: "loading" }));
      try {
        for (const kind of ["text", "template"]) readOutboundJournal(actorId, targetId, kind);
        const result = await fetchAdminOutboundReservation({ data: { conversationId: targetId } });
        if (typeof result.reservation?.blocked !== "boolean")
          throw new Error("OUTBOUND_READ_UNAVAILABLE");
        if (!current()) throw new Error("OUTBOUND_READ_STALE");
        if (current())
          setOutboundReservations((previous) => ({
            ...previous,
            [key]: result.reservation.blocked ? "blocked" : "ready",
          }));
        return result.reservation.blocked;
      } catch (error) {
        if (current()) setOutboundReservations((previous) => ({ ...previous, [key]: "error" }));
        throw error;
      }
    },
    [canApplyConversationDetail],
  );
  useEffect(() => {
    if (staffUserId && selectedId)
      void checkOutboundReservation(selectedId, staffUserId).catch(() => {});
  }, [staffUserId, selectedId, checkOutboundReservation]);

  const listCursorRef = useRef<string | null>(null);
  const olderPending = useRef(false);
  const loadTemplates = useCallback(async () => {
    if (!isWorkspaceCurrent()) return;
    const request = ++templatesRequestRef.current;
    setTemplatesLoading(true);
    setTemplatesError(null);
    try {
      const data = await fetchAdminWhatsappTemplates();
      if (isWorkspaceCurrent() && request === templatesRequestRef.current)
        setTemplates(data as AdminWhatsappTemplateRow[]);
    } catch (err) {
      if (isWorkspaceCurrent() && request === templatesRequestRef.current)
        setTemplatesError(errorText(err));
    } finally {
      if (isWorkspaceCurrent() && request === templatesRequestRef.current)
        setTemplatesLoading(false);
    }
  }, [isWorkspaceCurrent]);
  const refreshConversations = useCallback(
    async (
      cursor: string | null = listCursorRef.current,
      options: { background?: boolean } = {},
    ) => {
      if (!user || !isWorkspaceCurrent()) return;
      const input = {
        data: {
          resource: "conversations" as const,
          cursor,
          q: inboxQuery,
          status: inboxStatus,
          staff: inboxStaff,
          quality: inboxQuality,
        },
      };
      // A user read and a poll write the same list state on success. A poll's stamp is kept out
      // of 我的接手工作's key, and it leaves any banner another read on the page put up.
      const apply = (
        data: { rows: AdminConversationRow[]; nextCursor: string | null; total: number },
        background: boolean,
      ) => {
        setRows(data.rows);
        setListCursor(cursor);
        listCursorRef.current = cursor;
        setNextListCursor(data.nextCursor);
        setListTotal(data.total);
        const stamp = Date.now();
        if (background) backgroundListStampRef.current = stamp;
        setListUpdatedAt(stamp);
        if (background) {
          setError((shown) => errorAfterBackgroundListSuccess(shown, listErrorRef.current));
        } else {
          listErrorRef.current = null;
          setError(null);
          pollGate.foregroundSucceeded();
        }
      };

      if (options.background) {
        // A poll never takes the request slot or the loading flag (see canApplyBackgroundRead):
        // it applies only if no user read started or is running since, on the same page.
        const started = { requestId: listRequestRef.current, cursor };
        try {
          const data = await withTimeout(
            fetchAdminPageInBackground(input, isWorkspaceCurrent),
            BACKGROUND_READ_TIMEOUT_MS,
          );
          const current = {
            requestId: listRequestRef.current,
            cursor: listCursorRef.current,
            userReadInFlight: loadingRowsRef.current,
          };
          if (!isWorkspaceCurrent() || !canApplyBackgroundRead(started, current)) return false;
          apply(data, true);
          return true;
        } catch (err) {
          pollGate.backgroundFailed(err);
          // A failed or timed-out poll keeps the list on screen and says nothing; the next
          // tick, or 重新整理, reads again (a refused one waits for a user list read).
          return false;
        }
      }

      const requestId = listRequestRef.current + 1;
      listRequestRef.current = requestId;
      setLoadingRows(true);
      try {
        const data = await fetchAdminPage(input, isWorkspaceCurrent);
        if (!isWorkspaceCurrent() || requestId !== listRequestRef.current) return;
        apply(data, false);
        return true;
      } catch (err) {
        if (!isWorkspaceCurrent() || requestId !== listRequestRef.current) return;
        const message = errorText(err);
        listErrorRef.current = message;
        setError(message);
        return false;
      } finally {
        if (isWorkspaceCurrent() && requestId === listRequestRef.current) setLoadingRows(false);
      }
    },
    [user, inboxQuery, inboxStatus, inboxStaff, inboxQuality, isWorkspaceCurrent, pollGate],
  );

  const loadConversationAiAssist = useCallback(
    async (id: string, options: { background?: boolean } = {}) => {
      if (!canApplyConversationDetail(id)) return;
      const requestId = aiAssistRequestRef.current + 1;
      aiAssistRequestRef.current = requestId;
      setAiAssistError(null);
      // A background detail refresh must leave the current AI card on screen.
      if (!options.background) {
        setAiAssist(null);
        // Without this, a pending fetch and an outright failure both rendered the
        // same 「未有 AI assist。」, so staff could not tell "wait" from "broken".
        setAiAssistLoading(true);
      }

      try {
        const assist = await fetchAdminConversationAiAssist({ data: { conversationId: id } });
        if (requestId !== aiAssistRequestRef.current || !canApplyConversationDetail(id)) return;
        setAiAssist(assist as AdminConversationAiAssist);
      } catch {
        if (requestId !== aiAssistRequestRef.current || !canApplyConversationDetail(id)) return;
        setAiAssistError("未能載入建議；請稍後重試或核對查看權限。已輸入草稿會保留。");
        // Keep the last good card rather than blanking it on a transient refresh error.
        if (!options.background) setAiAssist(null);
      } finally {
        if (requestId === aiAssistRequestRef.current && canApplyConversationDetail(id)) {
          setAiAssistLoading(false);
        }
      }
    },
    [canApplyConversationDetail],
  );

  const loadConversationDetail = useCallback(
    async (
      id: string,
      options: { resetReply?: boolean; background?: boolean; silent?: boolean } = {},
    ) => {
      if (!canApplyConversationDetail(id) || (options.background && olderPending.current))
        return null;
      const requestId = detailRequestRef.current + 1;
      detailRequestRef.current = requestId;
      // A background detail refresh must not flip the pane into its loading state or wipe
      // the visible thread -- the agent may be mid-sentence in the composer.
      if (!options.background) {
        setDetailLoading(true);
        setDetailError(null);
      }

      try {
        const incremental = options.background && messageCursors.current?.id === id;
        const outbound = incremental
          ? visibleMessagesRef.current.filter((message) => message.direction === "outbound")
          : [];
        const offset = outbound.length ? messageRefreshOffset.current % outbound.length : 0;
        const refreshIds = [...outbound.slice(offset), ...outbound.slice(0, offset)]
          .slice(0, 50)
          .map((message) => message.id);
        messageRefreshOffset.current = offset + refreshIds.length;
        const [data, messagePage, statusPage] = await Promise.all([
          fetchAdminConversation({ data: { id, includeMessages: false } }),
          fetchAdminPage(
            {
              data: {
                resource: "messages",
                conversationId: id,
                cursor: incremental ? messageCursors.current?.newest : null,
                direction: incremental ? "newer" : "older",
              },
            },
            isWorkspaceCurrent,
          ),
          refreshIds.length
            ? fetchAdminPage(
                {
                  data: { resource: "messages", conversationId: id, messageIds: refreshIds },
                },
                isWorkspaceCurrent,
              )
            : Promise.resolve({ rows: [] }),
        ]);
        if (requestId !== detailRequestRef.current || !canApplyConversationDetail(id)) return null;
        if (!data) throw new Error("找不到 WhatsApp 對話");

        const conversation = data as AdminConversationDetail;
        setDetail((current) => ({
          ...conversation,
          messages: mergeMessagePages(incremental && current?.id === id ? current.messages : [], [
            ...messagePage.rows,
            ...statusPage.rows,
          ]),
        }));
        const previous = messageCursors.current?.id === id ? messageCursors.current : null;
        messageCursors.current = {
          id,
          older: incremental ? (previous?.older ?? null) : messagePage.nextCursor,
          newest: messagePage.newestCursor ?? previous?.newest ?? null,
        };
        setOlderCursor(messageCursors.current.older);
        setDetailError(null);
        if (!options.background) loadConversationAiAssist(id);
        if (options.resetReply) {
          setReplyDrafts((current) => ({ ...current, [id]: "" }));
        }
        return conversation;
      } catch (err) {
        if (requestId !== detailRequestRef.current || !canApplyConversationDetail(id)) return null;
        // A failed background refresh must not blank a thread the agent is reading.
        if (options.background) return null;

        const message = errorText(err);
        setDetail(null);
        setDetailError(message);
        if (!options.silent) toast.error(message);
        return null;
      } finally {
        if (
          !options.background &&
          requestId === detailRequestRef.current &&
          canApplyConversationDetail(id)
        ) {
          setDetailLoading(false);
        }
      }
    },
    [canApplyConversationDetail, loadConversationAiAssist, isWorkspaceCurrent],
  );

  async function loadOlderMessages() {
    const state = messageCursors.current;
    if (!state || !state.older || olderPending.current) return;
    olderPending.current = true;
    const epoch = detailRequestRef.current;
    setLoadingOlder(true);
    try {
      const page = await fetchAdminPage(
        {
          data: {
            resource: "messages",
            conversationId: state.id,
            cursor: state.older,
            direction: "older",
          },
        },
        isWorkspaceCurrent,
      );
      if (!canApplyConversationDetail(state.id) || epoch !== detailRequestRef.current) return;
      setDetail((current) =>
        current?.id === state.id
          ? { ...current, messages: mergeMessagePages(current.messages, page.rows) }
          : current,
      );
      if (messageCursors.current?.id === state.id) messageCursors.current.older = page.nextCursor;
      setOlderCursor(page.nextCursor);
    } catch (err) {
      if (canApplyConversationDetail(state.id) && epoch === detailRequestRef.current)
        toast.error(errorText(err));
    } finally {
      if (canApplyConversationDetail(state.id) && epoch === detailRequestRef.current) {
        olderPending.current = false;
        setLoadingOlder(false);
      }
    }
  }

  useEffect(() => {
    if (!user) return;
    void refreshConversations(null);
  }, [refreshConversations, user]);

  // The list (not the open thread) refreshes once a minute while the tab is visible, on the page
  // the user is on. It never touches the selection, the thread, drafts or the URL.
  useVisibleInterval(() => {
    if (!pollGate.allows(staffRoles)) return undefined;
    // A user-started list read (重新整理, paging, a save's readback) owns the slot; skip this tick.
    if (loadingRowsRef.current) return undefined;
    return refreshConversations(undefined, { background: true });
  }, MIN_VISIBLE_INTERVAL_MS);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    fetchAdminAgents()
      .then((data) => {
        if (!cancelled) setAgents(data as AdminAgentRow[]);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      });

    void loadTemplates();

    fetchAdminWoztellStatus()
      .then((data) => {
        if (!cancelled) setWoztellEnabled(Boolean(data?.woztellEnabled));
      })
      .catch((err) => {
        if (!cancelled) {
          setWoztellEnabled(null);
          setError(errorText(err));
        }
      });

    return () => {
      cancelled = true;
      templatesRequestRef.current += 1;
    };
  }, [user, loadTemplates]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    loadConversationDetail(selectedId);
  }, [loadConversationDetail, selectedId]);

  useEffect(() => {
    if (isDesktop) setPanelOpen(false);
  }, [isDesktop]);

  // Opens a `?conversation=` arriving from the URL -- a shared link, a reload,
  // or Command Center's 開啟 WhatsApp 對話.
  useEffect(() => {
    const requested = search.conversation;
    if (requested && search.enquiry)
      setEnquirySelections((current) => ({ ...current, [requested]: search.enquiry! }));
    if (!requested || requested === selectedIdRef.current) return;
    selectedIdRef.current = requested;
    setSelectedId(requested);
    if (!isDesktop) setPanelOpen(true);
  }, [isDesktop, search.conversation, search.enquiry]);

  function openConversation(id: string) {
    if (selectedIdRef.current !== id) {
      selectedIdRef.current = id;
      clearConversationDetail(true);
      setSelectedId(id);
      setWhatsappSearch({ conversation: id });
    }
    if (!isDesktop) setPanelOpen(true);
  }

  function clearConversationDetail(loading = false) {
    detailRequestRef.current += 1;
    aiAssistRequestRef.current += 1;
    setDetail(null);
    messageCursors.current = null;
    setOlderCursor(null);
    setAiAssist(null);
    setAiAssistLoading(false);
    setAiAssistError(null);
    setDetailError(null);
    setDetailLoading(loading);
    setReplyError(null);
    setMutatingAction(null);
    // replyDrafts is deliberately untouched -- switching away and back must
    // restore what the agent had typed.
  }

  function clearSelectedConversation() {
    selectedIdRef.current = null;
    setSelectedId(null);
    clearConversationDetail();
    setWhatsappSearch({ conversation: undefined });
  }

  function handlePanelOpenChange(open: boolean) {
    setPanelOpen(open);
    if (!open && !isDesktop) clearSelectedConversation();
  }

  async function saveConversationUpdate(input: {
    status: string;
    assigned_agent_id: string | null;
  }) {
    if (!isWorkspaceCurrent() || !detail || detail.id !== selectedIdRef.current) return;

    const targetId = detail.id;
    setMutatingAction("conversation");
    try {
      const result = await updateAdminConversation(
        {
          data: {
            id: targetId,
            status: input.status,
            assigned_agent_id: input.assigned_agent_id,
          },
        },
        isWorkspaceCurrent,
      );
      assertNoMutationError(result);
      if (!canApplyConversationDetail(targetId)) return;

      // Claim the list request slot before refetching. This fetch ran outside
      // listRequestRef entirely, so an earlier list request could resolve
      // afterwards and overwrite the freshly-saved row with its stale
      // copy -- the agent's status or assignment change silently reverted on
      // screen while the database held the new value.
      // Claiming the slot also means owning the loading flag: refreshConversations
      // sets loadingRows(true) and only clears it when its own request id is
      // still current, so bumping the ref from outside left an in-flight refresh
      // unable to clear it -- the inbox sat in its skeleton state with 重新整理
      // disabled until a full reload.
      const listRequestId = listRequestRef.current + 1;
      listRequestRef.current = listRequestId;
      setLoadingRows(true);
      let refreshedRows: AdminConversationRow[] = [];
      try {
        const page = await fetchAdminPage(
          {
            data: {
              resource: "conversations",
              q: inboxQuery,
              status: inboxStatus,
              staff: inboxStaff,
              quality: inboxQuality,
            },
          },
          isWorkspaceCurrent,
        );
        refreshedRows = page.rows;
        if (isWorkspaceCurrent() && listRequestId === listRequestRef.current) {
          setListCursor(null);
          listCursorRef.current = null;
          setNextListCursor(page.nextCursor);
          setListTotal(page.total);
          setRows(refreshedRows);
          setListUpdatedAt(Date.now());
        }
      } finally {
        if (isWorkspaceCurrent() && listRequestId === listRequestRef.current) setLoadingRows(false);
      }
      if (!canApplyConversationDetail(targetId)) return;

      // Handing a conversation to another agent moves it out of this inbox, so
      // the follow-up detail read 404s. That used to run through the error path
      // and answer a successful handoff with a red 「找不到 WhatsApp 對話」 and a
      // blank pane, so the agent reassigned again or escalated to support.
      const handedOff = !(await fetchAdminConversation(
        { data: { id: targetId, includeMessages: false } },
        isWorkspaceCurrent,
      ));
      if (!canApplyConversationDetail(targetId)) return;
      if (handedOff) {
        toast.success("對話已轉交，並已移出你的收件匣");
        clearSelectedConversation();
        return;
      }

      const refreshed = await loadConversationDetail(targetId);
      if (refreshed && canApplyConversationDetail(targetId)) toast.success("對話已更新");
    } catch (err) {
      if (canApplyConversationDetail(targetId)) toast.error(errorText(err));
    } finally {
      if (canApplyConversationDetail(targetId)) setMutatingAction(null);
    }
  }

  async function sendReply() {
    if (
      outboundBusy.current ||
      outboundReservations[staffUserId + ":" + selectedIdRef.current] !== "ready"
    )
      return;
    if (!detail || detail.id !== selectedIdRef.current) {
      toast.error("請先選擇對話");
      return;
    }

    const availability = replyAvailability(detail, woztellEnabled);
    if (availability.reason) {
      toast.error(availability.reason);
      return;
    }

    const text = replyBody.trim();
    if (!text) {
      toast.error("請輸入回覆內容");
      return;
    }

    const targetId = detail.id;
    const actorId = user?.id;
    if (hasStoredOutboundRequest(actorId, targetId)) {
      setOutboundReadback((current) => ({ ...current, [actorId + ":" + targetId]: true }));
      return;
    }
    outboundBusy.current = true;
    setMutatingAction("reply");
    setReplyError(null);
    try {
      const result = await sendAdminConversationReply(
        {
          data: {
            conversationId: targetId,
            enquiryId: enquirySelections[targetId] || undefined,
            requestId: stableOutboundRequestId(
              user?.id,
              targetId,
              "text",
              JSON.stringify([text, enquirySelections[targetId] ?? null]),
            ),
            text,
          },
        },
        isWorkspaceCurrent,
      );
      assertKnownOutboundResult(result);
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      clearOutboundRequestId(user?.id, targetId, "text");
      setReplyDrafts((current) => ({ ...current, [targetId]: "" }));
      await refreshConversations();
      if (!canApplyConversationDetail(targetId)) return;

      const refreshed = await loadConversationDetail(targetId);
      if (refreshed && canApplyConversationDetail(targetId))
        toast.success(outboundResultNotice(result, "回覆"));
    } catch (err) {
      releaseRejectedOutboundRequest(err, user?.id, targetId, "text");
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      if (outboundReservationRefused(err) && actorId)
        await checkOutboundReservation(targetId, actorId).catch(() => {});
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      setOutboundReadback((current) => ({
        ...current,
        [actorId + ":" + targetId]: hasStoredOutboundRequest(actorId, targetId),
      }));
      const message = formatReplyError(errorText(err, SEND_UNCERTAIN_ERROR));
      // The send is persisted as a failed message server-side, but the timeline
      // was never refetched on this path -- so the pane still showed the
      // pre-send state and a toast that vanished in ~4s was the only trace. The
      // draft and request ID are kept until a scoped readback confirms outcome.
      setReplyError(message);
      toast.error(message);
      await refreshConversations();
      await loadConversationDetail(targetId, { background: true });
    } finally {
      outboundBusy.current = false;
      if (canApplyConversationDetail(targetId) && actorIdRef.current === actorId)
        setMutatingAction(null);
    }
  }

  // Deliberately does not call replyAvailability -- an approved template is
  // exactly the WhatsApp-compliant way to message a customer once the 24-hour
  // window (which replyAvailability guards) has closed, so gating this on the
  // same check would defeat the point of offering it.
  async function sendTemplate(templateId: string) {
    if (
      outboundBusy.current ||
      outboundReservations[staffUserId + ":" + selectedIdRef.current] !== "ready"
    )
      return;
    if (!detail || detail.id !== selectedIdRef.current) {
      toast.error("請先選擇對話");
      return;
    }

    const targetId = detail.id;
    const actorId = user?.id;
    if (hasStoredOutboundRequest(actorId, targetId)) {
      setOutboundReadback((current) => ({ ...current, [actorId + ":" + targetId]: true }));
      return;
    }
    outboundBusy.current = true;
    setMutatingAction("template");
    setReplyError(null);
    try {
      const result = await sendAdminConversationTemplate(
        {
          data: {
            conversationId: targetId,
            enquiryId: enquirySelections[targetId] || undefined,
            templateId,
            requestId: stableOutboundRequestId(
              user?.id,
              targetId,
              "template",
              JSON.stringify([templateId, enquirySelections[targetId] ?? null]),
            ),
          },
        },
        isWorkspaceCurrent,
      );
      assertKnownOutboundResult(result);
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      clearOutboundRequestId(user?.id, targetId, "template");
      await refreshConversations();
      if (!canApplyConversationDetail(targetId)) return;

      const refreshed = await loadConversationDetail(targetId);
      if (refreshed && canApplyConversationDetail(targetId))
        toast.success(outboundResultNotice(result, "範本"));
    } catch (err) {
      releaseRejectedOutboundRequest(err, user?.id, targetId, "template");
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      if (outboundReservationRefused(err) && actorId)
        await checkOutboundReservation(targetId, actorId).catch(() => {});
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      setOutboundReadback((current) => ({
        ...current,
        [actorId + ":" + targetId]: hasStoredOutboundRequest(actorId, targetId),
      }));
      const message = formatReplyError(errorText(err, SEND_UNCERTAIN_ERROR));
      setReplyError(message);
      toast.error(message);
      await refreshConversations();
      await loadConversationDetail(targetId, { background: true });
    } finally {
      outboundBusy.current = false;
      if (canApplyConversationDetail(targetId) && actorIdRef.current === actorId)
        setMutatingAction(null);
    }
  }

  async function readOutboundOutcome() {
    const targetId = selectedIdRef.current;
    const actorId = user?.id;
    if (!targetId || !actorId || outboundBusy.current) return;
    outboundBusy.current = true;
    setMutatingAction("reply-readback");
    setReplyError(null);
    try {
      const blocked = await checkOutboundReservation(targetId, actorId);
      if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
      for (const kind of ["text", "template"]) {
        const saved = readOutboundJournal(actorId, targetId, kind);
        if (!saved) continue;
        const result = await fetchAdminOutboundIntent({
          data: { requestId: saved.requestId, conversationId: targetId },
        });
        if (!canApplyConversationDetail(targetId) || actorIdRef.current !== actorId) return;
        if (result.intent?.id !== saved.requestId || result.intent.kind !== kind)
          throw new Error("傳送要求資料未能核對，請聯絡支援。");
        const outcome = outboundReadbackOutcome(result.intent.state);
        if (outcome === "pending")
          throw new Error("傳送結果仍未確認，請稍後核對或聯絡支援。沒有重送要求。");
        clearOutboundRequestId(actorId, targetId, kind);
        if (kind === "text" && shouldClearDraftAfterReadback(result.intent.state)) {
          setReplyDrafts((current) =>
            current[targetId]?.trim() === saved.original[0]
              ? { ...current, [targetId]: "" }
              : current,
          );
        }
        toast.success(
          outcome === "sent_or_queued"
            ? outboundResultNotice(result, "傳送要求")
            : outcome === "manager_resolved"
              ? MANAGER_RESOLVED_READBACK_NOTICE
              : "已核對傳送要求未完成；沒有重送。如需再傳，請重新確認內容。",
        );
      }
      if (blocked)
        throw new Error("此對話仍有未確認的傳送要求，請稍後核對或聯絡支援。沒有重送要求。");
      await loadConversationDetail(targetId, { background: true });
    } catch (error) {
      if (canApplyConversationDetail(targetId) && actorIdRef.current === actorId)
        setReplyError(formatReplyError(errorText(error, SEND_UNCERTAIN_ERROR)));
    } finally {
      outboundBusy.current = false;
      if (canApplyConversationDetail(targetId) && actorIdRef.current === actorId) {
        setOutboundReadback((current) => ({
          ...current,
          [actorId + ":" + targetId]: hasStoredOutboundRequest(actorId, targetId),
        }));
        setMutatingAction(null);
      }
    }
  }

  const needsOutboundReadback = Boolean(
    selectedId &&
    (outboundReadback[staffUserId + ":" + selectedId] ||
      outboundReservations[staffUserId + ":" + selectedId] !== "ready"),
  );
  const readingOutbound =
    mutatingAction === "reply-readback" ||
    outboundReservations[staffUserId + ":" + selectedId] === "loading";
  const isMutating = mutatingAction !== null;
  // The inbox had no search and no status filter at all -- the toolbar's filter
  // slot held two static badges -- so finding a conversation meant scrolling a
  // silently-capped list of 100.
  const filteredRows = rows;
  const hasInboxFilters =
    inboxQuery.trim() !== "" ||
    inboxStatus !== "all" ||
    inboxStaff !== "hide" ||
    inboxQuality !== "hide";

  const replyBody = selectedId ? (replyDrafts[selectedId] ?? "") : "";
  const setReplyBody = useCallback((value: string) => {
    const id = selectedIdRef.current;
    if (!id) return;
    setReplyDrafts((current) => ({ ...current, [id]: value }));
  }, []);
  const panelTitle =
    selectedRow?.customer_display_name ??
    selectedRow?.name ??
    detail?.name ??
    selectedRow?.phone ??
    "WhatsApp 對話";
  const panelDescription = selectedRow
    ? `${statusLabel(selectedRow.status)} · ${formatDate(selectedRow.last_message_at)}`
    : "查看訊息紀錄、更新負責代理並回覆客戶。";

  /**
   * Pull history that predates the webhook into the inbox.
   *
   * Loops here rather than asking the server for everything at once: one run is
   * capped so it finishes inside the platform's function timeout and hands back
   * a cursor, so draining a long history is the client's job. Bounded at 20
   * calls (up to ~20,000 messages) so a runaway cursor cannot spin forever --
   * if that bound is hit the toast says so and the button can simply be pressed
   * again, since every run is idempotent.
   */
  const runBackfill = useCallback(async () => {
    if (!isWorkspaceCurrent()) return;
    setBackfilling(true);
    const toastId = toast.loading("正在從 Woztell 匯入歷史訊息…");

    try {
      const result = await runAdminWoztellBackfill(
        { data: { mode: "forward" } },
        isWorkspaceCurrent,
      );
      if (!isWorkspaceCurrent()) {
        toast.dismiss(toastId);
        return;
      }
      if (!result.ok) {
        toast.error(result.hint ?? result.error ?? "匯入失敗", { id: toastId });
        return;
      }
      toast.success(
        result.reachedEnd
          ? "歷史匯入已完成"
          : "歷史匯入已加入背景工作，進度會自動保存；可於操作中心查看。",
        { id: toastId },
      );

      await refreshConversations();
    } catch (err) {
      if (isWorkspaceCurrent()) toast.error(errorText(err), { id: toastId });
      else toast.dismiss(toastId);
    } finally {
      if (isWorkspaceCurrent()) setBackfilling(false);
    }
  }, [refreshConversations, isWorkspaceCurrent]);

  return (
    <AdminShell
      contentWidth="wide"
      title="WhatsApp 收件匣"
      description="專注處理 WhatsApp 訊息、回覆及發送狀態；查詢名單及主管跟進請用上方入口。"
      actions={
        <>
          {/* History import. Deliberately not automatic: it reaches out to
                Woztell and writes to crm_contacts, so it stays an explicit,
                admin-initiated action rather than something a page load does. */}
          {canBackfill ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 lg:h-9"
              disabled={backfilling}
              onClick={() => void runBackfill()}
              title="匯入 Woztell 上早於本系統的歷史對話"
            >
              <History className={backfilling ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
              {backfilling ? "匯入中…" : "匯入歷史訊息"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 lg:h-9"
            disabled={loadingRows}
            // Refreshing only the list left the open conversation frozen, so
            // an agent could stare at a stale thread and answer a question the
            // customer had already followed up on.
            onClick={() => {
              void refreshConversations();
              const openId = selectedIdRef.current;
              if (openId) void loadConversationDetail(openId, { background: true });
            }}
          >
            <RefreshCw className={loadingRows ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            重新整理
          </Button>
        </>
      }
    >
      <CustomerWorkflowNav
        current="whatsapp"
        showCommandCenter={Boolean(
          staffRoles?.some((role) => role === "admin" || role === "manager"),
        )}
      />
      <div
        data-whatsapp-inbox
        className="grid h-[calc(100dvh-8.5rem)] min-h-[28rem] min-w-0 gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]"
      >
        <Card className="min-h-0 min-w-0 overflow-hidden">
          <CardContent className="flex h-full min-h-0 flex-col p-0">
            <div className="max-h-[55%] shrink-0 space-y-3 overflow-y-auto border-b p-3">
              {user ? (
                <details className="rounded-md border px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">我的接手工作</summary>
                  <StaffNotificationPanel
                    key={user.id}
                    refreshKey={handoffRefreshKey}
                    onOpen={(item) => {
                      openConversation(item.conversationId);
                      setEnquirySelections((current) => ({
                        ...current,
                        [item.conversationId]: item.inquiryId,
                      }));
                      setWhatsappSearch({
                        conversation: item.conversationId,
                        enquiry: item.inquiryId,
                        notification: item.id,
                      });
                    }}
                  />
                </details>
              ) : null}
              <div className="space-y-3">
                <Input
                  value={queryDraft}
                  onChange={(event) => setQueryDraft(event.target.value)}
                  onCompositionStart={() => {
                    queryCompositionActive.current = true;
                    setQueryIsComposing(true);
                  }}
                  onCompositionEnd={(event) => {
                    queryCompositionActive.current = false;
                    setQueryDraft(event.currentTarget.value);
                    setQueryIsComposing(false);
                  }}
                  placeholder="搜尋客戶、電話、樓盤編號或訊息"
                  aria-label="搜尋 WhatsApp 對話"
                  className="h-11 w-full lg:h-9"
                />
                <div
                  role="group"
                  aria-label="快速篩選"
                  className="flex flex-wrap items-center gap-2"
                >
                  {INBOX_PRIMARY_FILTERS.map((filter) => {
                    const active =
                      filter.value === "all" ? inboxStatus === "all" : inboxStatus === filter.value;
                    const count =
                      filter.value === "awaiting"
                        ? attentionCounts?.unansweredConversations
                        : filter.value === "handoff"
                          ? attentionCounts?.awaitingHandoff
                          : filter.value === "backlog"
                            ? attentionCounts?.backlogConversations
                            : undefined;
                    return (
                      <Button
                        key={filter.value}
                        type="button"
                        size="sm"
                        variant={active ? "default" : "outline"}
                        aria-pressed={active}
                        className="h-11 lg:h-9"
                        onClick={() =>
                          setWhatsappSearch({
                            status: filter.value === "all" ? undefined : filter.value,
                          })
                        }
                      >
                        {filter.label}
                        {typeof count === "number" ? (
                          <>
                            {" "}
                            <span className="tabular-nums">{count}</span>
                          </>
                        ) : null}
                      </Button>
                    );
                  })}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-expanded={showMoreFilters}
                    aria-controls="inbox-more-filters"
                    className="h-11 lg:h-9"
                    onClick={() => setShowMoreFilters((open) => !open)}
                  >
                    {showMoreFilters ? "收合篩選" : "更多篩選"}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  「待回覆」只計系統未見經 WOZTELL 發出的人手回覆；私人
                  WhatsApp／電話跟進請記錄在客戶查詢。
                </p>
                {showMoreFilters ? (
                  <div id="inbox-more-filters" className="grid gap-2 sm:grid-cols-3">
                    <AdminStatusSelect
                      ariaLabel="按對話狀態篩選"
                      value={inboxStatus}
                      options={inboxStatusFilterOptions}
                      onChange={(value) =>
                        setWhatsappSearch({ status: value === "all" ? undefined : value })
                      }
                    />
                    <AdminStatusSelect
                      ariaLabel="同事號碼篩選"
                      value={inboxStaff}
                      options={staffPhoneFilterOptions}
                      onChange={(value) =>
                        setWhatsappSearch({
                          staff: value === "hide" ? undefined : (value as StaffPhoneFilter),
                        })
                      }
                    />
                    <AdminStatusSelect
                      ariaLabel="垃圾／測試篩選"
                      value={inboxQuality}
                      options={leadQualityFilterOptions}
                      onChange={(value) =>
                        setWhatsappSearch({
                          quality: value === "hide" ? undefined : (value as LeadQualityFilter),
                        })
                      }
                    />
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Staff-facing wording: this used to read "WOZTELL_ENABLED: false",
                which tells a non-technical agent neither what is wrong nor what
                to do. The variable name stays in the title for support. */}
                  <Badge
                    variant={
                      woztellEnabled
                        ? "secondary"
                        : woztellEnabled === false
                          ? "destructive"
                          : "outline"
                    }
                    className="h-11 px-3 lg:h-9"
                    title="WOZTELL_ENABLED"
                  >
                    WhatsApp 發送：
                    {woztellEnabled === null
                      ? "檢查中"
                      : woztellEnabled
                        ? "可用"
                        : "暫停（請聯絡技術支援）"}
                  </Badge>
                  {listUpdatedAt ? (
                    <span className="text-xs text-muted-foreground">
                      最後更新 {formatClock(listUpdatedAt)}
                    </span>
                  ) : null}
                </div>
              </div>

              {listCursor ? (
                <p className="text-sm text-muted-foreground">
                  你正查看較舊頁面。按「第一頁」查看最新活動。
                </p>
              ) : null}
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  disabled={!listCursor || loadingRows}
                  onClick={() => void refreshConversations(null)}
                >
                  第一頁
                </Button>
                <Button
                  variant="outline"
                  disabled={!nextListCursor || loadingRows}
                  onClick={() => void refreshConversations(nextListCursor)}
                >
                  下一頁
                </Button>
              </div>
              {error ? <AdminError message={error} /> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ConversationList
                rows={filteredRows}
                totalLoaded={listTotal}
                hasFilters={hasInboxFilters}
                onClearFilters={() => {
                  setQueryDraft("");
                  setShowMoreFilters(false);
                  setWhatsappSearch({
                    q: undefined,
                    status: undefined,
                    staff: undefined,
                    quality: undefined,
                  });
                }}
                selectedId={selectedId}
                loading={loadingRows}
                onOpen={openConversation}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="hidden min-h-0 min-w-0 overflow-hidden lg:block">
          <CardContent className="h-full min-h-0 p-0">
            <ConversationWorkspace
              propertyReviewCurrent={
                staffRoles?.some((role) => role === "admin" || role === "manager")
                  ? isWorkspaceCurrent
                  : undefined
              }
              selectedEnquiryId={selectedId ? (enquirySelections[selectedId] ?? "") : ""}
              onEnquirySelect={(id) => {
                if (selectedId)
                  setEnquirySelections((current) => ({ ...current, [selectedId]: id }));
              }}
              detail={detail}
              olderCursor={olderCursor}
              loadingOlder={loadingOlder}
              onLoadOlder={loadOlderMessages}
              agents={agents}
              loading={detailLoading}
              error={detailError}
              replyBody={replyBody}
              aiAssistLoading={aiAssistLoading}
              aiAssistError={aiAssistError}
              onRetryAiAssist={() => {
                if (selectedIdRef.current) void loadConversationAiAssist(selectedIdRef.current);
              }}
              replyError={replyError}
              aiAssist={aiAssist}
              woztellEnabled={woztellEnabled}
              templates={templates}
              templatesLoading={templatesLoading}
              templatesError={templatesError}
              onRetryTemplates={() => void loadTemplates()}
              disabled={isMutating || needsOutboundReadback}
              needsOutboundReadback={needsOutboundReadback}
              readingOutbound={readingOutbound}
              onReadOutbound={() => void readOutboundOutcome()}
              savingConversation={mutatingAction === "conversation"}
              sendingReply={mutatingAction === "reply"}
              sendingTemplate={mutatingAction === "template"}
              onReplyBodyChange={setReplyBody}
              onSendReply={sendReply}
              onSendTemplate={sendTemplate}
              onConsentSaved={() => {
                if (selectedIdRef.current) void loadConversationDetail(selectedIdRef.current);
                if (staffUserId && selectedIdRef.current)
                  void checkOutboundReservation(selectedIdRef.current, staffUserId).catch(() => {});
              }}
              onStatusChange={(status) =>
                detail
                  ? saveConversationUpdate({
                      status,
                      assigned_agent_id: detail.assigned_agent_id,
                    })
                  : undefined
              }
              onAgentChange={(assignedAgentId) =>
                detail
                  ? saveConversationUpdate({
                      status: detail.status,
                      assigned_agent_id: assignedAgentId,
                    })
                  : undefined
              }
            />
          </CardContent>
        </Card>
      </div>

      <AdminDetailPanel
        layout="workspace"
        open={!isDesktop && panelOpen}
        title={panelTitle}
        description={panelDescription}
        onOpenChange={handlePanelOpenChange}
      >
        <ConversationWorkspace
          propertyReviewCurrent={
            staffRoles?.some((role) => role === "admin" || role === "manager")
              ? isWorkspaceCurrent
              : undefined
          }
          selectedEnquiryId={selectedId ? (enquirySelections[selectedId] ?? "") : ""}
          onEnquirySelect={(id) => {
            if (selectedId) setEnquirySelections((current) => ({ ...current, [selectedId]: id }));
          }}
          detail={detail}
          olderCursor={olderCursor}
          loadingOlder={loadingOlder}
          onLoadOlder={loadOlderMessages}
          agents={agents}
          loading={detailLoading}
          error={detailError}
          replyBody={replyBody}
          aiAssistLoading={aiAssistLoading}
          aiAssistError={aiAssistError}
          onRetryAiAssist={() => {
            if (selectedIdRef.current) void loadConversationAiAssist(selectedIdRef.current);
          }}
          replyError={replyError}
          aiAssist={aiAssist}
          woztellEnabled={woztellEnabled}
          templates={templates}
          templatesLoading={templatesLoading}
          templatesError={templatesError}
          onRetryTemplates={() => void loadTemplates()}
          disabled={isMutating || needsOutboundReadback}
          needsOutboundReadback={needsOutboundReadback}
          readingOutbound={readingOutbound}
          onReadOutbound={() => void readOutboundOutcome()}
          savingConversation={mutatingAction === "conversation"}
          sendingReply={mutatingAction === "reply"}
          sendingTemplate={mutatingAction === "template"}
          onReplyBodyChange={setReplyBody}
          onSendReply={sendReply}
          onSendTemplate={sendTemplate}
          onConsentSaved={() => {
            if (selectedIdRef.current) void loadConversationDetail(selectedIdRef.current);
            if (staffUserId && selectedIdRef.current)
              void checkOutboundReservation(selectedIdRef.current, staffUserId).catch(() => {});
          }}
          onStatusChange={(status) =>
            detail
              ? saveConversationUpdate({
                  status,
                  assigned_agent_id: detail.assigned_agent_id,
                })
              : undefined
          }
          onAgentChange={(assignedAgentId) =>
            detail
              ? saveConversationUpdate({
                  status: detail.status,
                  assigned_agent_id: assignedAgentId,
                })
              : undefined
          }
        />
      </AdminDetailPanel>
    </AdminShell>
  );
}

function ConversationList({
  rows,
  totalLoaded,
  hasFilters,
  onClearFilters,
  selectedId,
  loading,
  onOpen,
}: {
  rows: AdminConversationRow[] | null;
  totalLoaded: number;
  hasFilters: boolean;
  onClearFilters: () => void;
  selectedId: string | null;
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  if (!rows && loading) return <Skeleton className="h-72 w-full rounded-none" />;
  if (!rows || rows.length === 0) {
    return (
      <div className="p-4">
        <AdminEmptyState
          title={hasFilters ? "沒有符合條件的對話" : "未有 WhatsApp 對話"}
          description={
            hasFilters
              ? "請調整搜尋字詞或篩選，或清除篩選查看全部對話。"
              : "Woztell webhook 收到客戶訊息後會在這裡建立對話。"
          }
          action={
            hasFilters ? (
              <Button type="button" variant="outline" onClick={onClearFilters}>
                清除篩選
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="divide-y">
      {/* The inbox silently capped at 100 with no count anywhere, so a busy day
          looked identical to a quiet one and older conversations simply did not
          exist as far as the UI was concerned. */}
      <p className="px-4 py-2 text-xs text-muted-foreground">
        顯示 {rows.length} 個對話 / 共 {totalLoaded} 個符合條件
      </p>
      {rows.map((conversation) => {
        const attention = conversationAttention({
          lastDirection: conversation.last_direction,
          awaitingHumanResponse: conversation.awaiting_human_response,
          lastInboundAt: conversation.last_inbound_at,
        });
        const waited = formatDuration(attention.waitedMs);
        const followUpActions = [
          ["phone", "已電話聯絡"],
          ["external_whatsapp", "已另行 WhatsApp"],
          ["later", "稍後跟進"],
        ] as const;
        return (
          <div key={conversation.id} className="border-b">
            <button
              type="button"
              className={[
                "grid w-full gap-2 border-l-2 px-4 py-3 text-left transition hover:bg-muted/50",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                // The accent bar is the thing that makes a queue scannable at a
                // glance -- badges alone all sit at different x positions once
                // names wrap, so the eye has to read each row to find the ones
                // that need work.
                attention.awaitingReply
                  ? "border-l-amber-500 bg-amber-50/50 dark:bg-amber-950/20"
                  : "border-l-transparent",
                selectedId === conversation.id ? "bg-muted/70" : "",
              ].join(" ")}
              aria-current={selectedId === conversation.id ? "true" : undefined}
              onClick={() => onOpen(conversation.id)}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-2">
                  {attention.awaitingReply ? (
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="min-w-0">
                    <span
                      className={[
                        "block truncate text-sm",
                        attention.awaitingReply ? "font-bold" : "font-semibold",
                      ].join(" ")}
                    >
                      {conversation.customer_display_name ?? conversation.name ?? "WhatsApp 客戶"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {conversation.phone ?? "未有電話"}
                    </span>
                  </span>
                </span>
                <StatusBadge status={conversation.status} />
              </span>

              <span
                className={[
                  "line-clamp-2 text-sm",
                  attention.awaitingReply ? "text-foreground" : "text-muted-foreground",
                ].join(" ")}
              >
                {/* last_text is only ever the TEXT of the latest message. A
                  photo/voice/sticker message leaves it null too, which used to
                  render as "未有訊息內容" (no message at all) -- indistinguishable
                  from a conversation with nothing to see, so a real unread
                  message could read as an empty row in a busy queue. Mirrors
                  the same fallback MessageTimeline already uses for a message
                  with no text. */}
                {conversation.last_text ??
                  (conversation.last_message_at ? "（非文字訊息）" : "未有訊息內容")}
              </span>

              <NoLinkInboxSummary row={conversation} />
              <span className="flex flex-wrap items-center gap-2">
                {attention.awaitingReply ? (
                  <Badge className="border-transparent bg-amber-500 text-amber-950 hover:bg-amber-500">
                    待回覆{waited ? ` · 已等 ${waited}` : ""}
                  </Badge>
                ) : (
                  <Badge variant="outline">{formatDirection(conversation.last_direction)}</Badge>
                )}
                {conversation.marked_lead ? (
                  <Badge variant="outline" title="此客戶的查詢已全部標為垃圾／測試">
                    已標為垃圾／測試
                  </Badge>
                ) : null}
                {conversation.handoff_state === "pending" ? (
                  <Badge className="border-transparent bg-amber-600 text-white hover:bg-amber-600">
                    待接手
                  </Badge>
                ) : null}
                {conversation.handoff_state === "acknowledged" ? (
                  <Badge variant="outline">已確認接手</Badge>
                ) : null}

                {/* Only worth showing while someone is actually waiting: on a
                  conversation we already answered, the window is not a task. */}
                {attention.awaitingReply && attention.windowState === "expired" ? (
                  <Badge variant="outline" className="border-destructive/40 text-destructive">
                    已過 24 小時回覆窗口
                  </Badge>
                ) : null}
                {attention.awaitingReply && attention.windowState === "closing" ? (
                  <Badge variant="destructive">
                    回覆窗口剩 {formatDuration(attention.windowRemainingMs)}
                  </Badge>
                ) : null}

                {conversation.opted_out_whatsapp ? (
                  <Badge variant="destructive">已拒收</Badge>
                ) : null}
                {conversation.identity_review ? (
                  <Badge variant="destructive">{IDENTITY_REVIEW_BADGE}</Badge>
                ) : null}
                <span className="ml-auto text-xs text-muted-foreground">
                  {formatDate(conversation.last_message_at)}
                </span>
              </span>
            </button>
            <div className="flex flex-wrap gap-1 px-4 pb-3">
              {followUpActions.map(([action, label]) => (
                <Button
                  key={action}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void recordConversationFollowUp({
                      data: {
                        conversationId: conversation.id,
                        action,
                        reason: null,
                        dueAt:
                          action === "later" ? new Date(Date.now() + 86400000).toISOString() : null,
                      },
                    })
                  }
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ConversationWorkspace({
  propertyReviewCurrent,
  selectedEnquiryId,
  onEnquirySelect,
  detail,
  olderCursor,
  loadingOlder,
  onLoadOlder,
  agents,
  loading,
  error,
  replyBody,
  aiAssistLoading,
  aiAssistError,
  onRetryAiAssist,
  replyError,
  aiAssist,
  woztellEnabled,
  templates,
  templatesLoading,
  templatesError,
  onRetryTemplates,
  disabled,
  needsOutboundReadback,
  readingOutbound,
  onReadOutbound,
  savingConversation,
  sendingReply,
  sendingTemplate,
  onReplyBodyChange,
  onSendReply,
  onSendTemplate,
  onStatusChange,
  onAgentChange,
  onConsentSaved,
}: {
  propertyReviewCurrent?: () => boolean;
  selectedEnquiryId: string;
  onEnquirySelect: (id: string) => void;
  detail: AdminConversationDetail | null;
  olderCursor: string | null;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<void>;
  agents: AdminAgentRow[];
  loading: boolean;
  error: string | null;
  replyBody: string;
  aiAssistLoading: boolean;
  aiAssistError: string | null;
  onRetryAiAssist: () => void;
  replyError: string | null;
  aiAssist: AdminConversationAiAssist | null;
  woztellEnabled: boolean | null;
  templates: AdminWhatsappTemplateRow[];
  templatesLoading: boolean;
  templatesError: string | null;
  onRetryTemplates: () => void;
  disabled: boolean;
  needsOutboundReadback: boolean;
  readingOutbound: boolean;
  onReadOutbound: () => void;
  savingConversation: boolean;
  sendingReply: boolean;
  sendingTemplate: boolean;
  onReplyBodyChange: (value: string) => void;
  onSendReply: () => void;
  onSendTemplate: (templateId: string) => Promise<void>;
  onStatusChange: (status: string) => void;
  onAgentChange: (assignedAgentId: string | null) => void;
  onConsentSaved: () => void;
}) {
  const replyInputId = useId();
  const replyCountId = useId();
  const [enquiryOpenCount, setEnquiryOpenCount] = useState(0);
  if (loading && !detail) return <Skeleton className="h-[32rem] w-full rounded-none" />;
  if (error)
    return selectedEnquiryId ? (
      <div
        role="region"
        aria-label="查詢訊息"
        tabIndex={0}
        className="h-full min-h-0 overflow-y-auto overscroll-contain"
      >
        <EnquiryOnlyPanel inquiryId={selectedEnquiryId} />
      </div>
    ) : (
      <div className="p-4">
        <AdminError message={error} />
      </div>
    );
  if (!detail) {
    return (
      <div className="p-4">
        <AdminEmptyState
          title="選擇 WhatsApp 對話"
          description="在左邊收件匣選擇客戶後，可查看訊息、更新狀態及回覆。"
        />
      </div>
    );
  }

  const availability = replyAvailability(detail, woztellEnabled);
  const canSendReply = !disabled && !availability.reason && Boolean(replyBody.trim());
  const windowRemaining = replyWindowRemaining(detail.last_inbound_at);
  // Only the window-closed case routes to a template: the other block reasons
  // (integration disabled, opted out, no Woztell member id) would fail a
  // template send for the exact same underlying reason, so offering the
  // picker there would just be a second dead end instead of one.
  const showTemplateSend = availability.code === "OUTSIDE_24_HOUR_WINDOW";
  // FX-12: a 「身分待核對」 conversation shows why replies are blocked and hides the composer.
  const identityReview = Boolean(detail.identity_review_id);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      {/* Plain divs, not <header>/<footer>: nested inside AdminShell's own
          <header> and the outer site <header>/<footer>, the semantic tags
          produced three "banner" and two "contentinfo" landmarks on one page,
          which a screen reader's landmark navigation cannot disambiguate. */}
      <div className="shrink-0 border-b p-4 pr-14 lg:pr-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold">{detail.name ?? "WhatsApp 客戶"}</h2>
              <StatusBadge status={detail.status} />
              <OptOutEvidenceNotice detail={detail} onChanged={onConsentSaved} />
              {detail.can_clear_opt_out && detail.contact_id ? (
                <WhatsappConsentDialog
                  key={detail.contact_id}
                  contactId={detail.contact_id}
                  onSaved={onConsentSaved}
                  customer={customerConfirmLabel({
                    name: detail.customer_display_name ?? detail.name,
                    phone: detail.phone,
                  })}
                />
              ) : null}
              <ResolveUnknownOutboundDialog detail={detail} onChanged={onConsentSaved} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{detail.phone ?? "未有電話"}</p>
          </div>
          <div className="text-sm text-muted-foreground">
            客戶最後來訊：{formatDate(detail.last_inbound_at)}
          </div>
        </div>

        <details className="mt-3 rounded border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">對話設定</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="對話狀態">
              <AdminStatusSelect
                ariaLabel="WhatsApp 對話狀態"
                value={detail.status}
                options={statusOptionsFor(detail.status)}
                disabled={disabled}
                onChange={onStatusChange}
              />
            </Field>
            <Field label="要求更改負責代理（待確認）">
              <Select
                value={detail.assigned_agent_id ?? "none"}
                disabled={disabled}
                onValueChange={(value) => onAgentChange(value === "none" ? null : value)}
              >
                <SelectTrigger aria-label="負責代理">
                  <SelectValue placeholder="選擇代理" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">未指派</SelectItem>
                  {agents.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agentLabel(agent)}
                      {agent.active ? "" : "（停用）"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </details>
        {savingConversation ? (
          <p className="mt-3 text-xs text-muted-foreground">正在儲存對話設定…</p>
        ) : null}
      </div>

      {identityReview ? <IdentityReviewNotice detail={detail} /> : null}
      {/* Sibling keys must differ. With the conditional notice slot above, a shared
          key={detail.id} sent React's keyed reconcile path to drop one fiber: every
          refresh leaked another 查詢跟進 block and remounted the timeline. */}
      <details
        key={`enquiry-panel:${detail.id}`}
        onToggle={(event) => {
          if (event.currentTarget.open && event.target === event.currentTarget)
            setEnquiryOpenCount((count) => count + 1);
        }}
        className="max-h-[24dvh] shrink-0 overflow-y-auto border-b"
      >
        <summary className="cursor-pointer px-4 py-2 text-sm font-medium">查詢跟進</summary>
        <WhatsappEnquiryContext
          propertyReviewCurrent={propertyReviewCurrent}
          hideHeading
          key={`enquiry:${detail.id}`}
          conversationId={detail.id}
          refreshKey={
            enquiryOpenCount +
            ":" +
            detail.last_message_at +
            ":" +
            detail.messages.map((m) => m.id + ":" + m.status).join(",") +
            ":" +
            savingConversation
          }
          selectedId={selectedEnquiryId}
          onSelect={onEnquirySelect}
        />
      </details>
      <MessageTimeline
        key={`timeline:${detail.id}`}
        messages={detail.messages}
        olderCursor={olderCursor}
        loadingOlder={loadingOlder}
        onLoadOlder={onLoadOlder}
      />

      <div className="max-h-[36dvh] shrink-0 overflow-y-auto border-t bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="mb-2 text-xs leading-5 text-muted-foreground">
          回覆只可在客戶最後一次來訊後 24 小時內發送。
          {windowRemaining ? <span className="ml-2 inline-block">{windowRemaining}</span> : null}
          {availability.reason ? (
            <span className="block font-medium text-destructive">{availability.reason}</span>
          ) : null}
        </div>
        {showTemplateSend ? (
          <TemplateSendPanel
            key={detail.id}
            customer={templateRecipientLabel({
              name: detail.customer_display_name ?? detail.name,
              memberId: detail.woztell_member_id,
            })}
            templates={templates}
            loading={templatesLoading}
            error={templatesError}
            onRetry={onRetryTemplates}
            disabled={disabled}
            sending={sendingTemplate}
            onSend={onSendTemplate}
          />
        ) : null}
        {needsOutboundReadback ? (
          <div className="mb-3 space-y-2 rounded-md border p-3 text-sm">
            <p>
              {readingOutbound
                ? "正在核對傳送狀態…"
                : "傳送要求結果未確認，請先核對傳送狀態。核對不會重新傳送。"}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={sendingReply || sendingTemplate || readingOutbound}
              onClick={onReadOutbound}
            >
              {readingOutbound ? "正在核對…" : "核對傳送狀態"}
            </Button>
          </div>
        ) : null}
        {replyError ? (
          <p
            role="alert"
            className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
          >
            {replyError}
          </p>
        ) : null}
        {identityReview ? null : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
              <label htmlFor={replyInputId} className="col-span-2 text-sm font-semibold">
                回覆客戶
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  按「傳送回覆」才會發送
                </span>
              </label>
              <Textarea
                id={replyInputId}
                aria-label="WhatsApp 回覆"
                rows={2}
                className="min-h-16 text-base"
                value={replyBody}
                // Only the send itself disables the composer. Disabling on any
                // in-flight mutation meant changing 負責代理 froze the textarea the
                // agent was typing in.
                disabled={sendingReply || needsOutboundReadback || Boolean(availability.reason)}
                maxLength={REPLY_MAX_LENGTH}
                aria-describedby={replyCountId}
                placeholder="輸入回覆內容"
                onChange={(event) => onReplyBodyChange(event.target.value)}
              />
              <div className="sticky bottom-0 flex flex-col items-end gap-1 bg-background">
                <span
                  id={replyCountId}
                  className={[
                    "text-xs tabular-nums",
                    replyBody.length >= REPLY_MAX_LENGTH
                      ? "text-destructive"
                      : "text-muted-foreground",
                  ].join(" ")}
                >
                  {replyBody.length} / {REPLY_MAX_LENGTH}
                </span>
                <Button
                  type="button"
                  disabled={!canSendReply || sendingReply}
                  onClick={onSendReply}
                >
                  <Send className="h-4 w-4" />
                  {sendingReply ? "傳送中…" : "傳送回覆"}
                </Button>
              </div>
            </div>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer">規則回覆建議（只作草稿）</summary>
              <AiAssistPanel
                aiAssist={aiAssist}
                loading={aiAssistLoading}
                error={aiAssistError}
                onRetry={onRetryAiAssist}
                onUseSuggestedReply={(value) => {
                  if (
                    replyBody.trim() &&
                    !window.confirm("將會覆蓋你已輸入的回覆內容，確定繼續？")
                  ) {
                    return;
                  }
                  onReplyBodyChange(value);
                }}
              />
            </details>
          </>
        )}
      </div>
    </div>
  );
}

// FX-12 [owner copy]
const IDENTITY_REVIEW_BADGE = "身分待核對";
const IDENTITY_REVIEW_ALERT = "此對話身分待核對：訊息已保存，但未連結客戶，暫時不能回覆。";
const IDENTITY_REVIEW_LINK = "前往核對";

/** Shown to every reader of the conversation; only managers and admins get the link. */
function IdentityReviewNotice({ detail }: { detail: AdminConversationDetail }) {
  return (
    <div className="shrink-0 border-b px-4 py-2">
      <Alert variant="destructive" className="py-2 [&>svg]:top-3">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{IDENTITY_REVIEW_ALERT}</span>
          {detail.can_resolve_identity_review && detail.identity_review_id ? (
            <Button asChild size="sm" variant="outline" className="h-11 lg:h-9">
              <Link
                to="/admin/leads"
                search={{ review: "identity", item: detail.identity_review_id }}
              >
                {IDENTITY_REVIEW_LINK}
              </Link>
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    </div>
  );
}

function AiAssistPanel({
  aiAssist,
  loading,
  error,
  onRetry,
  onUseSuggestedReply,
}: {
  aiAssist: AdminConversationAiAssist | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onUseSuggestedReply: (value: string) => void;
}) {
  return (
    <WhatsappAiSuggestions
      loading={loading}
      error={error}
      onRetry={onRetry}
      summary={aiAssist?.summary}
      method={aiAssist?.method}
      checkedAt={aiAssist?.checkedAt}
      suggestedReply={aiAssist?.suggestedReply}
      intentLabel={aiAssist ? intentLabel(aiAssist.detectedIntent) : undefined}
      urgencyLabel={aiAssist ? urgencyLabel(aiAssist.urgency) : undefined}
      handoffNote={aiAssist?.handoffNote}
      onUseSuggestedReply={onUseSuggestedReply}
    />
  );
}

/**
 * Offered in place of the free-text composer once the 24-hour window has
 * closed. Backed by the same whatsapp_templates rows the 推廣活動 campaign
 * picker uses (fetchAdminWhatsappTemplates), so a template only appears here
 * once it is genuinely approved and configured -- no more pointing an agent at
 * a template name that does not exist anywhere in the system.
 */
function TemplateSendPanel({
  customer,
  templates,
  loading,
  error,
  onRetry,
  disabled,
  sending,
  onSend,
}: {
  /** The open conversation's customer and send target (its member id), from the detail sent to. */
  customer: CustomerConfirmLabel;
  templates: AdminWhatsappTemplateRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  disabled: boolean;
  sending: boolean;
  onSend: (templateId: string) => Promise<void>;
}) {
  const [templateId, setTemplateId] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const selected = templates.find((template) => template.id === templateId) ?? null;

  if (loading) {
    return (
      <div className="mb-3 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
        正在載入已審批範本…
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="mb-3 rounded-md border border-destructive/30 p-3 text-sm">
        <p>
          {/403|forbidden|權限/i.test(error)
            ? "沒有查看範本的權限。"
            : "未能載入範本，請稍後重試。"}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          重新載入範本
        </Button>
      </div>
    );
  }
  if (templates.length === 0) {
    return (
      <div className="mb-3 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
        目前未有已審批範本，請聯絡技術支援新增範本，或改用其他方式聯絡客戶。
      </div>
    );
  }

  const parameters = selected ? describeTemplateParameters(selected.components) : [];

  return (
    <div className="mb-3 grid gap-2 rounded-md border p-3">
      <p className="text-xs font-medium">傳送已審批範本</p>
      <Select value={templateId} onValueChange={setTemplateId} disabled={disabled || sending}>
        <SelectTrigger aria-label="選擇範本">
          <SelectValue placeholder="選擇範本" />
        </SelectTrigger>
        <SelectContent>
          {templates.map((template) => (
            <SelectItem key={template.id} value={template.id}>
              {template.element_name}（{template.language_code}）
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* No approved body text to preview (see template-preview.ts) -- this is
          every value the system will substitute into it, which is the closest
          staff can get to knowing what the customer will actually receive. */}
      {selected && parameters.length > 0 ? (
        <dl className="grid gap-1 text-xs text-muted-foreground">
          {parameters.map((line) => (
            <p key={line.label}>
              {line.label}：{line.value}
            </p>
          ))}
        </dl>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!selected || disabled || sending}
        onClick={() => setConfirmOpen(true)}
      >
        <Send className="h-4 w-4" />
        {sending ? "傳送中…" : "傳送範本"}
      </Button>
      <AdminConfirmDialog
        open={confirmOpen}
        title="確認傳送範本？"
        description={
          selected
            ? `將向 ${customer.name}（${customer.phone}）傳送已審批範本「${selected.element_name}」。範本一經傳送即無法收回。`
            : `將向 ${customer.name}（${customer.phone}）傳送已審批範本。範本一經傳送即無法收回。`
        }
        confirmLabel="傳送"
        disabled={disabled || !selected}
        isPending={sending}
        onOpenChange={setConfirmOpen}
        onConfirm={() => {
          if (!selected) return;
          void (async () => {
            await onSend(selected.id);
            setConfirmOpen(false);
          })();
        }}
      >
        <CustomerConfirmDetails customer={customer} />
      </AdminConfirmDialog>
    </div>
  );
}

function MessageTimeline({
  messages,
  olderCursor,
  loadingOlder,
  onLoadOlder,
}: {
  messages: AdminConversationMessageRow[];
  olderCursor: string | null;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<void>;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const observedScrollTop = useRef(0);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    if (anchor.current) {
      element.scrollTop = anchor.current.top + element.scrollHeight - anchor.current.height;
      anchor.current = null;
    } else if (pinned.current) element.scrollTop = element.scrollHeight;
    observedScrollTop.current = element.scrollTop;
  }, [messages]);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    // Enquiry evidence and the mobile sheet settle after the messages load.
    // Keep the newest message in view as the pane changes size, unless the
    // reader has scrolled back or an older-page anchor is being restored.
    const observer = new ResizeObserver(() => {
      if (pinned.current && !anchor.current) {
        element.scrollTop = element.scrollHeight;
        observedScrollTop.current = element.scrollTop;
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  async function older() {
    const element = container.current;
    if (element) anchor.current = { height: element.scrollHeight, top: element.scrollTop };
    const captured = anchor.current;
    await onLoadOlder();
    requestAnimationFrame(() => {
      if (anchor.current === captured) anchor.current = null;
    });
  }
  return (
    <div
      ref={container}
      onScroll={() => {
        const e = container.current;
        // A pane resize can emit scroll before ResizeObserver without moving
        // the reader. Only a changed offset may change their pinned intent.
        if (e && e.scrollTop !== observedScrollTop.current) {
          observedScrollTop.current = e.scrollTop;
          pinned.current = e.scrollHeight - e.scrollTop - e.clientHeight < 80;
        }
      }}
      role="log"
      aria-label="WhatsApp 訊息"
      tabIndex={0}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-muted/20 p-4"
      style={{ overflowAnchor: "none" }}
    >
      {olderCursor ? (
        <Button variant="outline" disabled={loadingOlder} onClick={() => void older()}>
          {loadingOlder ? "載入中…" : "載入較早訊息"}
        </Button>
      ) : null}
      {messages.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">未有訊息紀錄</p>
      ) : (
        <div className="space-y-3">
          {messages.map((message) => (
            <MessageBubble key={message.id} message={message} />
          ))}
        </div>
      )}
    </div>
  );
}

function MessageBubble({ message }: { message: AdminConversationMessageRow }) {
  const outbound = message.direction === "outbound";
  const failed =
    message.status === "failed" ||
    ["unknown", "blocked"].includes(message.status) ||
    (message.status === "cancelled" && Boolean(message.error));

  // A failed send used to differ from a delivered one by `font-semibold` alone:
  // same bubble colour, same size, no icon. On the surface that decides whether
  // a customer was actually answered, that is invisible. It now gets the
  // destructive palette, an icon, and role="alert".
  return (
    <article className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
      <div
        role={failed ? "alert" : undefined}
        className={[
          "min-w-0 max-w-[90%] rounded-lg border px-3 py-2 text-base leading-6 shadow-sm [overflow-wrap:anywhere]",
          failed
            ? "border-destructive bg-destructive/10 text-foreground"
            : outbound
              ? "bg-primary text-primary-foreground"
              : "bg-background",
        ].join(" ")}
      >
        {/* opacity-80 on primary composited to ~4.05:1, under the 4.5:1 floor,
            and this row is exactly where send status lives. */}
        <div
          className={[
            "mb-1 flex flex-wrap items-center gap-2 text-xs",
            failed
              ? "text-destructive"
              : outbound
                ? "text-primary-foreground"
                : "text-muted-foreground",
          ].join(" ")}
        >
          {failed ? (
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{formatDirection(message.direction)}</span>
          <span>{formatDate(message.created_at)}</span>
          <span className={failed ? "font-semibold" : message.status === "sending" ? "italic" : ""}>
            {messageStatusLabel(message.status)}
          </span>
        </div>
        <p className="whitespace-pre-wrap break-words">{message.text ?? "（非文字訊息）"}</p>
        {message.error ? (
          <p
            className={[
              "mt-2 text-xs",
              failed ? "font-medium text-destructive" : "text-muted-foreground",
            ].join(" ")}
            title={message.error}
          >
            {providerErrorText(message.error)}
          </p>
        ) : null}
      </div>
    </article>
  );
}

// Provider failure codes reach the bubble verbatim. Staff cannot act on
// WOZTELL_DELIVERY_UNKNOWN; the raw code stays in `title` for support.
const PROVIDER_ERROR_LABELS: Record<string, string> = {
  WOZTELL_DELIVERY_UNKNOWN: "傳送結果未確認，請先核對狀態或聯絡支援，勿直接重送。",
  OUTBOUND_RECONCILIATION_REQUIRED: "本次要求未送出：同一對話有未確認的傳送要求，請先核對狀態。",
  OUTBOUND_CONFLICT_OR_NOT_FOUND: "本次要求未送出：對話負責人或權限已變更，請重新載入並核對。",
  IDENTITY_REVIEW_REQUIRED: "此對話身分待核對，請先確認客戶身分再回覆。",
  WOZTELL_CONFIGURATION_UNAVAILABLE: "WhatsApp 尚未設定完成，請聯絡技術支援。",
  WOZTELL_RECIPIENT_MISSING: "此客戶沒有可用的 WhatsApp 號碼。",
  CONTACT_OPTED_OUT: "客戶已退訂推廣，訊息未送出。",
  WOZTELL_PROVIDER_REJECTED: "WhatsApp 供應商拒絕了這次傳送，訊息未送出，可以修正後再試。",
  WOZTELL_REFUSED: "WhatsApp 供應商拒絕傳送，訊息未送出。",
  OUTSIDE_24_HOUR_WINDOW: "已超過 24 小時回覆窗口。",
};

function providerErrorText(error: string) {
  return PROVIDER_ERROR_LABELS[error] ?? `發送失敗：${error}`;
}

const REPLY_MAX_LENGTH = 1000;

const AI_INTENT_LABELS: Record<string, string> = {
  buyer: "買家",
  tenant: "租客",
  seller: "業主放售",
  landlord: "業主放租",
  viewing: "睇樓",
  valuation: "估價",
  unknown: "未能判斷",
};

const AI_URGENCY_LABELS: Record<string, string> = {
  urgent: "緊急",
  high: "高",
  normal: "一般",
  low: "低",
};

function intentLabel(intent: string | null | undefined) {
  if (!intent) return "未能判斷";
  return AI_INTENT_LABELS[intent] ?? intent;
}

function urgencyLabel(urgency: string | null | undefined) {
  if (!urgency) return "一般";
  return AI_URGENCY_LABELS[urgency] ?? urgency;
}

/** How much of the 24-hour reply window is left. It was computed once at render
 * and never shown, so agents had no way to see the clock they were racing. */
function replyWindowRemaining(lastInboundAt: string | null) {
  if (!lastInboundAt) return null;
  const inbound = new Date(lastInboundAt).getTime();
  if (Number.isNaN(inbound)) return null;
  const remaining = inbound + 24 * 60 * 60 * 1000 - Date.now();
  if (remaining <= 0) return "回覆窗口已結束，只能使用已審批範本聯絡客戶。";
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
  return `距離窗口結束尚餘 ${hours} 小時 ${minutes} 分鐘。`;
}

function formatClock(timestamp: number) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-2 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "open" ? "default" : status === "closed" ? "outline" : "secondary"}>
      {statusLabel(status)}
    </Badge>
  );
}

function statusOptionsFor(status: string) {
  if (conversationStatusOptions.some((option) => option.value === status)) {
    return conversationStatusOptions;
  }
  return [{ value: status, label: statusLabel(status) }, ...conversationStatusOptions];
}

// Delegates to canReplyToConversation -- the same guard /api/admin/woztell/send
// enforces server-side -- instead of re-deriving the same checks with their own
// reason strings. The duplication used to let the two drift: this pre-flight
// copy leaked the raw env-var name and the raw Woztell field name straight
// into the reply footer, while the real send path already had a proper
// Chinese label for the same failure in replyErrorLabels above.
function replyAvailability(
  detail: AdminConversationDetail,
  woztellEnabled: boolean | null,
): { reason: string | null; code: string | null } {
  // FX-12: the server refuses every reply until a manager links the conversation.
  if (detail.identity_review_id) {
    return {
      reason: replyErrorLabels.IDENTITY_REVIEW_REQUIRED,
      code: "IDENTITY_REVIEW_REQUIRED",
    };
  }
  if (woztellEnabled === null) {
    return { reason: "正在確認 WhatsApp 發送狀態…", code: "LOADING" };
  }
  if (!detail.woztell_member_id) {
    return {
      reason: replyErrorLabels.MISSING_WOZTELL_MEMBER_ID,
      code: "MISSING_WOZTELL_MEMBER_ID",
    };
  }
  const guard = canReplyToConversation({
    woztellEnabled,
    optedOut: detail.opted_out_whatsapp === true,
    optedOutAt: detail.opted_out_at ?? null,
    lastInboundAt: detail.last_inbound_at,
  });
  if (!guard.ok) return { reason: formatReplyError(guard.reason), code: guard.reason };
  return { reason: null, code: null };
}

function useDesktopBreakpoint() {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return isDesktop;
}

function statusLabel(status: string) {
  return CONVERSATION_STATUS_LABELS[status] ?? status;
}

function messageStatusLabel(status: string) {
  if (status === "queued") return "等待傳送";
  if (status === "dispatching") return "傳送中（未確認）";
  if (status === "accepted") return HANDED_TO_WHATSAPP;
  if (status === "unknown") return "傳送結果未明，請核對，勿重發";
  if (status === "cancelled") return "已取消";
  if (status === "resolved_sent") return "經理已核對：已送達";
  if (status === "resolved_not_sent") return "經理已核對：未送出";
  return messageStatusLabels[status] ?? status;
}

function formatDirection(direction: string | null) {
  if (direction === "inbound") return "客戶";
  if (direction === "outbound") return "客服";
  return "未有方向";
}

/**
 * Coarse, glanceable durations -- "3 小時", not "3 小時 12 分鐘". This is read
 * while scanning a queue, where the extra precision costs reading time and
 * changes no decision.
 */
function formatDuration(ms: number | null) {
  if (ms === null) return null;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "少於 1 分鐘";
  if (minutes < 60) return `${minutes} 分鐘`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時`;
  return `${Math.floor(hours / 24)} 日`;
}

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function agentLabel(agent: AdminAgentRow) {
  return agent.name ?? agent.email ?? "未命名代理";
}

function formatReplyError(value: string) {
  if (value.includes("OUTBOUND_RECONCILIATION_REQUIRED"))
    return "此對話有未確認的傳送要求，請先核對狀態；本次要求未加入佇列。";
  if (value.includes("ENQUIRY_SELECTION_REQUIRED"))
    return "此對話有多項查詢，請先選擇本次回覆對應的查詢。";
  if (value.includes("ENQUIRY_ASSOCIATION_INVALID")) return "查詢關聯已變更，請重新選擇。";
  return replyErrorLabels[value] ?? value;
}

function assertNoMutationError(result: unknown) {
  if (!result || typeof result !== "object") return;
  const maybeError = (result as { error?: unknown }).error;
  if (maybeError)
    throw Object.assign(new Error(formatReplyError(String(maybeError))), {
      code: String(maybeError),
    });
  if ((result as { ok?: unknown }).ok === false) throw new Error("操作失敗");
}

function rawMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "";
}

/** A send that fails with an unknown reason may still have been delivered. */
const SEND_UNCERTAIN_ERROR = "未能確認傳送結果，請先核對狀態，不要直接重送。";

function errorText(error: unknown, fallback?: string) {
  // This screen's own codes map first; the rest (and any status) goes through the shared rule.
  // On a send path (a fallback is given), a network or 401 failure may come after the request
  // reached the server, so it must not invite a retry.
  if (fallback && sendMayHaveReachedServer(error)) return fallback;
  const raw = rawMessage(error);
  const mapped = formatReplyError(raw);
  return adminErrorMessage(mapped !== raw ? mapped : error, fallback);
}

const REPLY_DRAFT_STORAGE_PREFIX = "earnest:whatsapp:reply-drafts";

/**
 * Drafts are namespaced per authenticated user. sessionStorage is shared by
 * every page in the tab, so a single unnamespaced key meant that on a shared
 * office machine the next person to sign in was shown -- and could send -- the
 * previous agent's half-written reply to a customer.
 */
function replyDraftStorageKey(userId: string | null | undefined) {
  return userId ? `${REPLY_DRAFT_STORAGE_PREFIX}:${userId}` : null;
}

/**
 * Reply drafts survive reload and navigation away from the inbox. Reads are
 * defensive: sessionStorage throws in private-mode Safari and the stored JSON
 * can be anything a previous version wrote, and a corrupt draft cache must
 * never stop the inbox from rendering.
 */
function readStoredReplyDrafts(userId: string | null | undefined): Record<string, string> {
  if (typeof window === "undefined") return {};
  const key = replyDraftStorageKey(userId);
  if (!key) return {};
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter(([, value]) => typeof value === "string" && value.trim())
        .map(([key, value]) => [key, value as string]),
    );
  } catch {
    return {};
  }
}

function writeStoredReplyDrafts(drafts: Record<string, string>, userId: string | null | undefined) {
  if (typeof window === "undefined") return;
  const key = replyDraftStorageKey(userId);
  if (!key) return;
  try {
    // Drop sent/empty drafts so the key does not grow without bound.
    const kept = Object.fromEntries(Object.entries(drafts).filter(([, value]) => value.trim()));
    if (Object.keys(kept).length === 0) {
      window.sessionStorage.removeItem(key);
      return;
    }
    window.sessionStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Quota or private-mode failure: the draft simply is not persisted.
  }
}

function hasStoredOutboundRequest(userId: string | undefined | null, conversationId: string) {
  if (!userId) return true;
  try {
    return ["text", "template"].some((kind) =>
      Boolean(sessionStorage.getItem(outboundStorageKey(userId, conversationId, kind))),
    );
  } catch {
    return true;
  }
}
function readOutboundJournal(userId: string, conversationId: string, kind: string) {
  const raw = sessionStorage.getItem(outboundStorageKey(userId, conversationId, kind));
  if (!raw) return null;
  const saved = JSON.parse(raw) as { requestId: string; value: string };
  if (!saved || typeof saved.requestId !== "string" || typeof saved.value !== "string")
    throw new Error("傳送要求資料未能核對，請聯絡支援。");
  const original: unknown = JSON.parse(saved.value);
  if (!Array.isArray(original) || original.length !== 2 || typeof original[0] !== "string")
    throw new Error("傳送要求資料未能核對，請聯絡支援。");
  return { ...saved, original: original as [string, unknown] };
}
function assertKnownOutboundResult(result: unknown) {
  assertNoMutationError(result);
  const intent = (result as { intent?: { state?: string } })?.intent;
  if (!intent || !["queued", "accepted"].includes(intent.state ?? ""))
    throw new Error("傳送結果仍未確認，請先核對狀態。沒有重送要求。");
}
function outboundResultNotice(result: unknown, label: string) {
  return (result as { intent?: { state?: string } })?.intent?.state === "accepted"
    ? HANDED_TO_WHATSAPP_NOTICE
    : `${label}已加入傳送佇列`;
}

// Persist before POST. Storage failure blocks dispatch so page recovery cannot mint a duplicate.
function outboundStorageKey(userId: string | undefined, conversationId: string, kind: string) {
  if (!userId) throw new Error("STAFF_IDENTITY_REQUIRED");
  return `earnest:outbound:${userId}:${conversationId}:${kind}`;
}
function stableOutboundRequestId(
  userId: string | undefined,
  conversationId: string,
  kind: string,
  value: string,
) {
  const key = outboundStorageKey(userId, conversationId, kind);
  const raw = sessionStorage.getItem(key);
  if (raw) {
    const saved = JSON.parse(raw) as { requestId: string; value: string };
    if (saved.value === value && typeof saved.requestId === "string") return saved.requestId;
    throw new Error("尚有未確認的傳送要求，請先恢復原訊息並確認狀態。");
  }
  const requestId = crypto.randomUUID();
  sessionStorage.setItem(key, JSON.stringify({ requestId, value }));
  return requestId;
}
function clearOutboundRequestId(userId: string | undefined, conversationId: string, kind: string) {
  sessionStorage.removeItem(outboundStorageKey(userId, conversationId, kind));
}

function releaseRejectedOutboundRequest(
  error: unknown,
  userId: string | undefined,
  conversationId: string,
  kind: string,
) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : null;
  if (
    code === "ENQUIRY_SELECTION_REQUIRED" ||
    code === "ENQUIRY_ASSOCIATION_INVALID" ||
    code === "OUTBOUND_RECONCILIATION_REQUIRED"
  )
    clearOutboundRequestId(userId, conversationId, kind);
}

function outboundReservationRefused(error: unknown) {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "OUTBOUND_RECONCILIATION_REQUIRED",
  );
}
