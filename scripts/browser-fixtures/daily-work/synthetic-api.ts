// Synthetic Auth/API ports only. Actual route/shell/staff store and SQL are separate evidence layers.
export * from "../no-link/synthetic-api";
import { fetchAdminLead as baseLead } from "../no-link/synthetic-api";
import { fetchAdminPage as basePage } from "../no-link/synthetic-api";
import { fetchAdminAttentionCounts as baseAttention } from "../no-link/synthetic-api";
import { fetchAdminDailyTasks as baseDailyTasks } from "../no-link/synthetic-api";
import { syntheticIdentityReviewsOpen } from "./identity-review-api";
import { ServerFnResponseError } from "@/lib/neon/server-fn-response";
// FX-19d-1 H-08: the real page's payload must pass the server function's own schema.
import {
  adminLeadActivitySchema,
  adminLeadViewingSchema,
  privateEnquirySchema,
  privateFollowUpCompleteSchema,
  privateFollowUpRescheduleSchema,
  privateHandoffRequestSchema,
  privateCorrectionRequestSchema,
  privateDirectCorrectionSchema,
  privateRequestDecisionSchema,
  privateVoidSchema,
  type PrivateEnquiryInput,
  type PrivateEnquiryResult,
  type PrivateHandoffRequestResult,
  type PrivateMutationResult,
  adminLeadUpdateSchema,
} from "../../../src/lib/neon/admin-write-schemas";
import type {
  PrivateFollowUpCompleteResult,
  PrivateFollowUpScheduleResult,
} from "../../../src/lib/admin/private-followups";
const now = "2026-10-03T00:00:00.000Z";
const state = {
  actor: sessionStorage.getItem("daily-work-actor") ?? "actor-a",
  role: sessionStorage.getItem("daily-work-role") ?? "manager",
  binding: "staff-a",
  denied: false,
  staffMode: sessionStorage.getItem("daily-work-staff-mode") ?? "ok",
  leadsMode: "ok",
  noteMode: "ok",
  viewingMode: "ok",
  privateMode: "ok",
  followUpMode: "ok",
  completedFollowUpLeadIds: [] as string[],
  mutationPending: [] as { release: () => void }[],
  acceptedNotes: [] as { actor: string; input: Record<string, unknown> }[],
  leadUpdates: [] as { actor: string; input: Record<string, unknown> }[],
  empty: false,
  overviewMode: "ok",
  teamMode: "ok",
  calls: [] as { name: string; actor: string; role: string; binding: string; input: unknown }[],
  pending: [] as { release: () => void; actor: string; role: string }[],
  changeContext: async (_actor: string, _role: string, _binding?: string, _denied?: boolean) => {},
};
declare global {
  interface Window {
    dailyWorkFixture: typeof state;
  }
}
window.dailyWorkFixture = state;
const call = (name: string, input?: unknown) =>
  state.calls.push({ name, actor: state.actor, role: state.role, binding: state.binding, input });
const scopedCount = () =>
  state.empty
    ? 0
    : ["admin", "manager"].includes(state.role)
      ? 7
      : state.binding === "staff-a"
        ? 2
        : 3;
export async function fetchStaffSession() {
  call("staff-session");
  const mode = state.staffMode;
  if (mode === "delayed")
    await new Promise<void>((release) =>
      state.pending.push({ release, actor: state.actor, role: state.role }),
    );
  if (mode === "failure") throw Error("owned staff verification unavailable");
  return state.denied
    ? { status: "denied", reason: "not-staff" }
    : { status: "ok", staffId: state.binding, roles: [state.role] };
}
export async function fetchAdminOverview() {
  call("overview");
  const mode = state.overviewMode;
  const snapshot = {
    publicProperties: 2,
    publicOffers: 3,
    inventoryCheckedAt: now,
    openLeads: scopedCount(),
    openConversations: scopedCount(),
    contacts: scopedCount(),
    activeCampaigns: null,
    pendingPrivateRequests: state.empty ? 0 : ["admin", "manager"].includes(state.role) ? 1 : null,
    myPrivateFollowUps: ["admin", "manager"].includes(state.role)
      ? null
      : state.empty
        ? { open: 0, unscheduled: 0, overdue: 0 }
        : { open: 3, unscheduled: 1, overdue: 1 },
    scope: ["admin", "manager"].includes(state.role) ? "all" : "own",
    checkedAt: now,
  };
  if (mode.startsWith("delayed"))
    await new Promise<void>((release) =>
      state.pending.push({ release, actor: state.actor, role: state.role }),
    );
  if (mode === "failure") throw Error("owned overview unavailable");
  if (mode === "denied" || mode === "delayed-denied")
    throw new Response("Owned forbidden", { status: 403 });
  return snapshot;
}
function requireManager() {
  if (state.denied || !["admin", "manager"].includes(state.role))
    throw new Response("Owned forbidden", { status: 403 });
}
export async function listAdminTeam() {
  call("team");
  requireManager();
  if (state.teamMode === "failure") throw Error("owned directory unavailable");
  return {
    members: [
      {
        id: "20000000-0000-4000-8000-000000000091",
        name: "受限合成團隊成員",
        needsAttention: true,
      },
    ],
    counts: { active: 7, invited: 1, suspended: 0, attention: 1 },
    nextCursor: null,
  };
}
// Mirrors the server: system.health.read is held by every staff role; audit.read by
// admin, manager and viewer (not agent). Only the team directory is admin/manager.
export async function fetchOperationsHealth() {
  call("health");
  if (state.denied) throw new Response("Owned forbidden", { status: 403 });
  return { data: { status: "healthy", checks: [], checkedAt: now }, requestId: "owned-health" };
}
export async function fetchOperationsAudit() {
  call("audit");
  if (state.denied || state.role === "agent")
    throw new Response("Owned forbidden", { status: 403 });
  return {
    data: {
      rows: [{ id: "audit-owned", action: "staff.roles_changed", outcome: "success" }],
      nextCursor: null,
    },
    requestId: "owned-audit",
  };
}
export async function fetchAdminPage({ data }: { data: { resource: string; stage?: string } }) {
  if (data.resource !== "leads") return basePage({ data });
  call("leads", data);
  const rows = Array.from({ length: scopedCount() }, (_, n) => ({
    id: `40000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`,
    name: "每日工作合成查詢" + n,
    stage: n === 0 ? "contacted" : "new",
    intent: "buyer",
    source: "website",
    created_at: now,
    assigned_agent_id: "20000000-0000-4000-8000-000000000001",
    phone: null,
    email: null,
    opt_in_whatsapp: false,
  }));
  const mode = state.leadsMode;
  if (mode.startsWith("delayed"))
    await new Promise<void>((release) =>
      state.pending.push({ release, actor: state.actor, role: state.role }),
    );
  if (mode === "delayed-denied") throw new Response("Owned forbidden", { status: 403 });
  return { rows, total: rows.length, nextCursor: null };
}

// FX-09: version and last-saved fields live in localStorage so a second tab (same
// browser context) sees the first tab's save, like a shared database row.
const leadVersionKey = (id: string) => `fx09-lead-version:${id}`;
const leadUpdateKey = (id: string) => `fx09-lead-update:${id}`;
const INITIAL_LEAD_VERSION = "2026-10-03T00:00:00.000001Z";
const leadVersion = (id: string) =>
  localStorage.getItem(leadVersionKey(id)) ?? INITIAL_LEAD_VERSION;
function bumpLeadVersion(id: string) {
  const [head, micros] = leadVersion(id).replace("Z", "").split(".");
  const next = `${head}.${String(Number(micros) + 1).padStart(6, "0")}Z`;
  localStorage.setItem(leadVersionKey(id), next);
  return next;
}

export async function fetchAdminLead({ data }: { data: { id: string } }) {
  if (!data.id.startsWith("40000000-0000-4000-8000-")) return baseLead({ data });
  call("lead-detail", data);
  const ordinal = Number(data.id.slice(-12)) - 1;
  if (state.denied || ordinal < 0 || ordinal >= scopedCount())
    throw new Response("Owned forbidden", { status: 403 });
  const stored = localStorage.getItem(leadUpdateKey(data.id));
  const update = stored ? (JSON.parse(stored) as Record<string, unknown>) : undefined;
  return {
    id: data.id,
    name: "每日工作合成查詢" + ordinal,
    stage: "contacted",
    intent: "buyer",
    source: "website",
    created_at: now,
    assigned_agent_id: "20000000-0000-4000-8000-000000000001",
    contact_id: null,
    phone: null,
    email: null,
    budget_min: null,
    budget_max: null,
    opt_in_whatsapp: false,
    note: null,
    preferred_estates: [],
    ...update,
    version: leadVersion(data.id),
    activities: state.acceptedNotes
      .filter((x) => x.input.lead_id === data.id)
      .map((x, n) => ({
        id: String(x.input.id ?? n),
        activity_type: typeof x.input.activity_type === "string" ? x.input.activity_type : "note",
        body: typeof x.input.body === "string" ? x.input.body : null,
        staff_name: x.actor,
        created_at: now,
      })),
  };
}
export async function createAdminLeadActivity({ data }: { data: Record<string, unknown> }) {
  adminLeadActivitySchema.parse(data);
  call("lead-note", data);
  const mode = state.noteMode;
  if (mode !== "delayed-failure")
    state.acceptedNotes.push({ actor: state.actor, input: { ...data } });
  if (mode.startsWith("delayed"))
    await new Promise<void>((release) => state.mutationPending.push({ release }));
  call("lead-note-return");
  if (mode === "delayed-failure") throw Error("Owned old note failed");
  return { ok: true };
}
export async function recordPrivateEnquiry({
  data,
}: {
  data: PrivateEnquiryInput;
}): Promise<PrivateEnquiryResult> {
  privateEnquirySchema.parse(data);
  call("private-enquiry", data);
  const mode = state.privateMode;
  if (state.denied || !["agent", "manager", "admin"].includes(state.role))
    throw new Response("Owned forbidden", { status: 403 });
  if (mode === "failure") throw Error("Owned private save unavailable");
  if (mode === "delayed")
    await new Promise<void>((release) => state.mutationPending.push({ release }));
  if (
    mode === "restricted" ||
    mode === "other_owner" ||
    mode === "listing_not_found" ||
    mode === "choose_deal" ||
    mode === "staff_number" ||
    mode === "conflict"
  )
    return { status: mode };
  return {
    status: mode === "existing" ? "existing" : "created",
    leadId: "40000000-0000-4000-8000-000000000001",
  };
}

export async function requestPrivateEnquiryHandoff({
  data,
}: {
  data: { requestId: string; phone: string };
}): Promise<PrivateHandoffRequestResult> {
  privateHandoffRequestSchema.parse(data);
  call("private-handoff", data);
  if (state.denied || state.role !== "agent")
    throw new Response("Owned forbidden", { status: 403 });
  return { status: "pending", requestId: data.requestId };
}

export async function requestPrivateEnquiryCorrection({
  data,
}: {
  data: Record<string, unknown>;
}): Promise<PrivateMutationResult> {
  privateCorrectionRequestSchema.parse(data);
  call("private-correction", data);
  if (state.denied || state.role !== "agent")
    throw new Response("Owned forbidden", { status: 403 });
  return { ok: true, requestId: String(data.requestId), status: "pending" };
}

export async function resolvePrivateEnquiryRequest({
  data,
}: {
  data: { id: string; action: "approve" | "decline" };
}): Promise<PrivateMutationResult> {
  privateRequestDecisionSchema.parse(data);
  call("private-decision", data);
  if (state.denied || !["admin", "manager"].includes(state.role))
    throw new Response("Owned forbidden", { status: 403 });
  return {
    ok: true,
    requestId: data.id,
    status: data.action === "approve" ? "approved" : "declined",
  };
}

export async function voidPrivateEnquiryRecord({
  data,
}: {
  data: Record<string, unknown>;
}): Promise<PrivateMutationResult> {
  privateVoidSchema.parse(data);
  call("private-void", data);
  if (state.denied || !["admin", "manager"].includes(state.role))
    throw new Response("Owned forbidden", { status: 403 });
  return { ok: true, requestId: String(data.requestId), status: "approved" };
}

export async function correctPrivateEnquiryRecord({
  data,
}: {
  data: Record<string, unknown>;
}): Promise<PrivateMutationResult> {
  privateDirectCorrectionSchema.parse(data);
  call("private-manage-correct", data);
  if (state.denied || !["admin", "manager"].includes(state.role))
    throw new Response("Owned forbidden", { status: 403 });
  return { ok: true, requestId: String(data.requestId), status: "approved" };
}

export async function recordAdminLeadViewing({ data }: { data: { lead_id: string } }) {
  adminLeadViewingSchema.parse(data);
  call("lead-viewing", data);
  const ordinal = Number(data.lead_id.slice(-12)) - 1;
  if (
    state.denied ||
    !data.lead_id.startsWith("40000000-0000-4000-8000-") ||
    ordinal < 0 ||
    ordinal >= scopedCount()
  )
    throw new Response("Owned forbidden", { status: 403 });
  const mode = state.viewingMode;
  if (mode === "failure") throw Error("Owned viewing save unavailable");
  if (mode === "delayed")
    await new Promise<void>((release) => state.mutationPending.push({ release }));
  const existing = state.acceptedNotes.find(
    (entry) =>
      entry.input.lead_id === data.lead_id && (entry.input.activity_type ?? "note") === "viewing",
  );
  if (existing) {
    call("lead-viewing-return", data);
    return { ok: true, id: String(existing.input.id), alreadyRecorded: true };
  }
  const id = `owned-viewing-${state.acceptedNotes.length + 1}`;
  state.acceptedNotes.push({
    actor: state.actor,
    input: {
      id,
      lead_id: data.lead_id,
      activity_type: "viewing",
      body: "已約睇樓",
    },
  });
  call("lead-viewing-return", data);
  return { ok: true, id, alreadyRecorded: false };
}

function assertSyntheticFollowUpLead(leadId: string) {
  const ordinal = Number(leadId.slice(-12)) - 1;
  if (!leadId.startsWith("40000000-0000-4000-8000-") || ordinal < 0 || ordinal >= 3)
    throw new Response("Owned forbidden", { status: 403 });
  return ordinal;
}

export async function completePrivateFollowUp({
  data,
}: {
  data: { lead_id: string };
}): Promise<PrivateFollowUpCompleteResult> {
  privateFollowUpCompleteSchema.parse(data);
  call("private-followup-complete", data);
  const privileged = state.role === "admin" || state.role === "manager";
  if (state.denied || !(privileged || state.role === "agent"))
    throw new Response("Owned forbidden", { status: 403 });
  if (!privileged) assertSyntheticFollowUpLead(data.lead_id);
  const mode = state.followUpMode;
  if (mode === "failure") throw Error("Owned follow-up save unavailable");
  if (mode === "delayed" || mode === "delayed-failure")
    await new Promise<void>((release) => state.mutationPending.push({ release }));
  if (mode === "delayed-failure") throw Error("Owned follow-up save failed");
  if (mode === "not_eligible") return { ok: false, error: "NOT_ELIGIBLE" };
  const already = state.completedFollowUpLeadIds.includes(data.lead_id);
  if (!already) state.completedFollowUpLeadIds.push(data.lead_id);
  const openNotes = state.acceptedNotes.filter(
    (entry) => entry.input.lead_id === data.lead_id && entry.input.activity_type === "follow_up",
  ).length;
  return { ok: true, completed: already ? 0 : Math.max(1, openNotes + 1) };
}

export async function reschedulePrivateFollowUp({
  data,
}: {
  data: { lead_id: string; due_at: string };
}): Promise<PrivateFollowUpScheduleResult> {
  privateFollowUpRescheduleSchema.parse(data);
  call("private-followup-reschedule", data);
  const privileged = state.role === "admin" || state.role === "manager";
  if (state.denied || !(privileged || state.role === "agent"))
    throw new Response("Owned forbidden", { status: 403 });
  if (!privileged) assertSyntheticFollowUpLead(data.lead_id);
  const mode = state.followUpMode;
  if (mode === "failure") throw Error("Owned follow-up save unavailable");
  if (mode === "delayed" || mode === "delayed-failure")
    await new Promise<void>((release) => state.mutationPending.push({ release }));
  if (mode === "delayed-failure") throw Error("Owned follow-up save failed");
  if (mode === "not_eligible") return { ok: false, error: "NOT_ELIGIBLE" };
  const dueMs = Date.parse(data.due_at);
  if (!Number.isFinite(dueMs) || dueMs <= Date.now()) return { ok: false, error: "DUE_IN_PAST" };
  const completed = state.completedFollowUpLeadIds.includes(data.lead_id);
  const previousFollowUps = state.acceptedNotes.filter(
    (entry) => entry.input.lead_id === data.lead_id && entry.input.activity_type === "follow_up",
  );
  const latest = previousFollowUps[previousFollowUps.length - 1];
  if (
    !completed &&
    latest &&
    latest.input.completed_at === null &&
    latest.input.due_at === data.due_at
  ) {
    return {
      ok: true,
      activityId: String(latest.input.id),
      dueAt: data.due_at,
      completed: 0,
      alreadyScheduled: true,
    };
  }
  state.completedFollowUpLeadIds = state.completedFollowUpLeadIds.filter(
    (id) => id !== data.lead_id,
  );
  const id = `owned-followup-${state.acceptedNotes.length + 1}`;
  state.acceptedNotes.push({
    actor: state.actor,
    input: {
      id,
      lead_id: data.lead_id,
      activity_type: "follow_up",
      body: "私人查詢跟進",
      due_at: data.due_at,
      completed_at: null,
    },
  });
  return {
    ok: true,
    activityId: id,
    dueAt: data.due_at,
    completed: completed ? 0 : 1 + previousFollowUps.length,
    alreadyScheduled: false,
  };
}
export async function updateAdminLead({ data }: { data: Record<string, unknown> }) {
  adminLeadUpdateSchema.parse(data);
  call("lead-update", data);
  const id = String(data.id);
  if (data.expected_version !== leadVersion(id))
    throw new ServerFnResponseError("LEAD_CHANGED", 409);
  const version = bumpLeadVersion(id);
  const { expected_version: _expected, ...fields } = data;
  localStorage.setItem(leadUpdateKey(id), JSON.stringify(fields));
  state.leadUpdates.push({ actor: state.actor, input: { ...data } });
  return { ok: true, version, changed: [] };
}

// FX-12: the 可能重複客戶 count is a manager+ number; agents always get 0 (as on the server).
export async function fetchAdminAttentionCounts() {
  const counts = await baseAttention();
  return {
    ...counts,
    identityReviewsOpen: ["admin", "manager"].includes(state.role)
      ? syntheticIdentityReviewsOpen()
      : 0,
  };
}

export async function fetchAdminDailyTasks() {
  const result = await baseDailyTasks();
  if (!["admin", "manager"].includes(state.role) || state.denied) return result;
  const requestTask = {
    kind: "private_request" as const,
    id: "50000000-0000-4000-8000-000000000001",
    title: "合成逾期客戶",
    waitingSince: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    bucket: "recent" as const,
    detail: "接手 · 合成同事乙",
  };
  return {
    ...result,
    priority: [requestTask, ...result.priority],
    backlogTotal: result.backlogTotal,
  };
}

// FX-17a-2 G-18: the confirmation is kept per staff id in a store separate from the browser
// cache the shell writes (the shell's key is earnest:first-login-checklist:<id>), like a database
// row shared by every tab and device. Caller identity is the session binding, never an argument.
const checklistKey = (staffId: string) => `fx17a2-checklist-server:${staffId}`;
export async function fetchFirstLoginChecklistDone() {
  call("checklist-read");
  if (state.denied) throw new Response("Owned forbidden", { status: 403 });
  return localStorage.getItem(checklistKey(state.binding)) === "done";
}
export async function confirmFirstLoginChecklist() {
  call("checklist-confirm");
  if (state.denied) throw new Response("Owned forbidden", { status: 403 });
  if (state.checklistMode === "failure") throw Error("owned checklist save unavailable");
  localStorage.setItem(checklistKey(state.binding), "done");
  return { ok: true as const };
}
