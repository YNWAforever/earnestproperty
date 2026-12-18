import type {
  CrmAiProfile,
  CrmAiTag,
  CrmSegment,
  CrmSegmentEligibility,
  CrmSegmentFilters,
} from "@/lib/ai/ai-types";
import type { ShareAgentProfile } from "@/lib/property-share.js";
import type { LeadPriority, WhatsappLinkStatus } from "./command-center";
import type { StaffRole as StaffRoleName } from "@/lib/control-plane/role-permissions";
import type { DailyTaskBucket, DailyTaskKind } from "@/lib/admin/daily-work";

export type StaffRole = "admin" | "manager" | "agent";

/**
 * The identities the admin panel may brand a public property link with.
 *
 * `me` is always resolved server-side from the acting staff member's own row, so
 * an agent cannot generate a link that attributes a listing to somebody else.
 * `selectableAgents` is populated for admin/manager only (the roles that may act
 * on another agent's behalf elsewhere in the admin panel); it stays empty for a
 * plain agent.
 */
export type AgentShareLinkContext = {
  roles: StaffRole[];
  me: ShareAgentProfile | null;
  selectableAgents: ShareAgentProfile[];
};

export type AdminPropertyInput = {
  id?: string;
  listing_no: string;
  title_zh: string;
  title_en: string | null;
  deal_type: "sale" | "rent";
  estate_id: string | null;
  district_slug: string;
  address: string | null;
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floor: string | null;
  description: string | null;
  features: string[];
  status: "draft" | "active" | "sold" | "rented" | "offline";
  featured: boolean;
  images: string[];
  agent_id: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  video_url?: string | null;
};

export type AdminListingRow = {
  id: string;
  listing_no: string;
  title_zh: string;
  deal_type: string;
  price: number | null;
  rent: number | null;
  saleable_area: number | null;
  status: string;
  featured: boolean;
  images: string[];
  updated_at: string;
  estate_name_zh: string | null;
  agent_name: string | null;
};

export type AdminTransactionRow = {
  id: string;
  estate_id: string | null;
  estate_name_zh: string | null;
  deal_type: string;
  price: number | null;
  saleable_area: number | null;
  saleable_psf: number | null;
  deal_date: string | null;
  unit: string | null;
  block: string | null;
  floor_band: string | null;
  source: string | null;
  source_url: string | null;
  verification_state: string;
  published: boolean;
  agent_id: string | null;
  agent_name: string | null;
  attribution_status: string | null;
  finance_visible: boolean;
};

export type AdminTransactionInput = {
  id?: string;
  estate_id: string;
  deal_type: "sale" | "rent";
  price: number;
  saleable_area: number;
  deal_date: string;
  unit: string | null;
  block: string | null;
  floor_band: string | null;
  source: string | null;
  source_url: string | null;
  verified: boolean;
  published?: boolean;
};

export type AdminTransactionFiltersInput = {
  q?: string;
  deal_type?: "sale" | "rent" | "all";
  estate_id?: string;
  verification_state?: "unverified" | "pending" | "verified" | "all";
  attribution_status?:
    | "all"
    | "missing"
    | "draft"
    | "verified_attributed"
    | "verified_unattributed"
    | "cancelled";
};

export type AdminEstateCmsRow = AdminEstateInput & {
  id: string;
  updated_at: string | null;
};

export type AdminArticleCmsRow = AdminArticleInput & {
  id: string;
  updated_at: string | null;
};

export type AdminFaqGroupRow = {
  scope: string;
  /** Published FAQs in the scope. */
  total: number;
  /** Archived (unpublished) FAQs in the scope. */
  archived: number;
};

export type AdminFaqCmsRow = AdminFaqInput & {
  id: string;
  created_at: string | null;
  published: boolean;
  /** Opaque row-hash token (cms-row-version.ts). */
  version: string;
};

export type AdminCmsVideoInput = {
  id?: string;
  title: string;
  video_url: string;
  description: string | null;
  sort_order: number;
  published: boolean;
  category: string | null;
  /** Required with `id`: the row version the edit started from. */
  expected_version?: string;
};

export type AdminCmsVideoRow = AdminCmsVideoInput & {
  id: string;
  created_at: string | null;
  updated_at: string | null;
  /** Opaque row-hash token (cms-row-version.ts). */
  version: string;
};

export type AdminCmsData = {
  estates: AdminEstateCmsRow[];
  articles: AdminArticleCmsRow[];
  faqGroups: AdminFaqGroupRow[];
  faqs: AdminFaqCmsRow[];
};

export type AdminLeadRow = {
  id: string;
  /** Marked 垃圾／測試 (lead-quality.ts); null for a real customer. */
  quality?: import("./lead-quality").LeadQuality | null;
  /** Phone belongs to an active colleague or notification recipient (staff-phone-sql.ts). */
  staff_phone?: boolean;
  stage: string;
  intent: string;
  budget_min: number | null;
  budget_max: number | null;
  source: string;
  note: string | null;
  created_at: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  opt_in_whatsapp: boolean | null;
  assigned_agent_id: string | null;
  /**
   * The salesman whose branded share link produced the enquiry, and their display
   * name. Null for organic enquiries. Distinct from `assigned_agent_id`, which is
   * the current owner of the lead (they can differ after a handover).
   */
  share_agent_id: string | null;
  share_agent_name: string | null;
  share_channel: string | null;
  listing_no: string | null;
  property_title: string | null;
};

export type AdminConversationRow = {
  /** Phone belongs to an active colleague or notification recipient (staff-phone-sql.ts). */
  staff_phone?: boolean;
  /** Every lead of this contact is marked 垃圾／測試 (lead-quality-sql.ts). */
  marked_lead?: boolean;
  awaiting_human_response?: boolean | null;
  waiting_since?: string | null;
  internal_test_contact?: boolean;
  /** Current actionable handoff state for the signed-in staff member on this conversation. */
  handoff_state?: "pending" | "acknowledged" | null;
  association_review?: boolean;
  assigned_agent_id?: string | null;
  customer_display_name?: string;
  public_listing_no?: string | null;
  source_label?: string | null;
  external_listing_id?: string | null;
  requested_staff_name?: string | null;
  confirmed_owner_name?: string | null;
  next_action?: "review" | "reply" | "triage" | "follow_up";
  /** FX-12: the conversation awaits 身分待核對; replies are refused until a manager links it. */
  identity_review?: boolean;
  identity_review_id?: string | null;
  capabilities?: { canReply: boolean; canCorrect: boolean };
  id: string;
  status: string;
  last_message_at: string | null;
  last_inbound_at: string | null;
  name: string | null;
  phone: string | null;
  opted_out_whatsapp: boolean | null;
  last_text: string | null;
  last_direction: string | null;
};

export type AdminCampaignRow = {
  id: string;
  name: string;
  status: string;
  scheduled_at: string | null;
  created_at: string;
  template_id: string | null;
  audience_id: string | null;
  element_name: string | null;
  language_code: string | null;
  template_status: string | null;
  audience_name: string | null;
  recipients: number;
  /** Per-recipient delivery outcome. Without these a blast where most sends
   * failed looked identical to a clean one. */
  sent: number;
  unknown?: number;
  cancelled?: number;
  dispatching?: number;
  failed: number;
  blocked: number;
  pending: number;
  /** FX-10b: failed rows a retry may re-queue (retry-safe code, never dispatched). */
  retryable_failed?: number;
  /** FX-10b: rows held back by a systemic stop (queued / WOZTELL_CAMPAIGN_PAUSED). */
  paused?: number;
  /** FX-10b: some recipient may have reached WhatsApp; template and audience are frozen. */
  delivery_started?: boolean;
  /**
   * FX-10b: 待審核 with history and, by the server's count, nothing 「發送…」
   * could send (no dispatchable waiting row, or an inactive template or a
   * missing audience). finishCampaignWithoutSending may close it.
   */
  finishable?: boolean;
};

export type AdminCampaignRetryPreview = {
  campaignId: string;
  status: string;
  /** Exactly what requeueFailedCampaignRecipients would move now. */
  retryable: number;
  /** Rows already queued (e.g. paused) that a re-approval would also send. */
  alreadyQueued: number;
  /** Retry-safe failure, but consent or identity now fails. */
  excludedOptedOut: number;
  /** Retry-safe failure, but not the primary row for its phone. */
  excludedDuplicatePhone: number;
  /** Retry-safe failure, but the contact changed after the attempt (reason CONTACT_CHANGED_SINCE_ATTEMPT). */
  excludedContactChanged: number;
  /** The non-zero exclusions, by reason code, for the UI to render. */
  exclusions: {
    reason: "OPTED_OUT" | "DUPLICATE_PHONE" | "CONTACT_CHANGED_SINCE_ATTEMPT";
    count: number;
  }[];
  unknownTotal: number;
  /** At most 100, oldest dispatch first. No phone or member id. */
  unknown: { recipientId: string; name: string | null; dispatchedAt: string | null }[];
};

export type AdminCampaignRequeueResult =
  | {
      ok: true;
      requeued: number;
      excludedUnknown: number;
      /** Every other failed row left behind, including excludedContactChanged. */
      excludedOther: number;
      excludedContactChanged: number;
    }
  | {
      ok: false;
      error:
        | "Campaign not found"
        | "CAMPAIGN_STILL_SENDING"
        | "CAMPAIGN_NOT_RETRYABLE"
        | "NOTHING_TO_RETRY"
        /** The re-sent rows could never be sent: refused before anything moves. */
        | "TEMPLATE_NOT_ACTIVE"
        | "AUDIENCE_NOT_FOUND";
    }
  | {
      /** The confirmed count no longer matches; nothing moved (a 409 in effect). */
      ok: false;
      error: "RETRY_COUNT_CHANGED";
      /** What the re-queue would move now. */
      retryable: number;
    };

/** FX-10b: what 「發送…」 would dispatch now for one campaign. */
export type AdminCampaignSendPreview = {
  campaignId: string;
  /** Some recipient may already have been reached; the send is frozen to waiting rows. */
  deliveryStarted: boolean;
  /**
   * For a campaign with history: queued rows that still pass dispatch
   * eligibility and the current audience, exactly what the queue would count.
   * Without history it is null and the audience preview is the count.
   */
  sendable: number | null;
  /**
   * 待審核 with history, nothing in flight and nothing 「發送…」 could send now
   * (sendable 0, an inactive template or a missing audience): the campaign can
   * be finished without sending (finishCampaignWithoutSending).
   */
  finishable: boolean;
};

/** FX-10b: closing a stuck 待審核 campaign that has nothing left to send. */
export type AdminCampaignFinishResult =
  | {
      ok: true;
      /** completed, or failed when nothing was ever sent (classifyCampaignDeliveryStatus). */
      status: "completed" | "failed";
      /** Waiting rows blocked as CAMPAIGN_FINISHED_NOT_SENDABLE by this call. */
      blocked: number;
      /** A repeat of an earlier finish: nothing changed. */
      alreadyFinished?: true;
    }
  | {
      ok: false;
      error:
        | "Campaign not found"
        | "CAMPAIGN_NOT_FINISHABLE"
        | "CAMPAIGN_STILL_SENDING"
        | "FINISH_STATE_CHANGED";
    }
  | {
      /** Something can still be sent; use 「發送…」 instead. */
      ok: false;
      error: "CAMPAIGN_HAS_SENDABLE";
      sendable: number;
    };

export type AdminAgentRow = {
  id: string;
  name: string | null;
  email: string | null;
  roles: StaffRole[];
  active: boolean;
};

export type AdminAgentProfileInput = {
  id?: string;
  auth_user_id: string | null;
  email: string | null;
  name_zh: string | null;
  name_en: string | null;
  job_title: string | null;
  phone: string | null;
  whatsapp: string | null;
  licence_no: string | null;
  avatar_url: string | null;
  /** Free-text branch label -- the legacy field, kept as the fallback when
   * `branch_id` is unset. Never dropped; see 20260830160000_branches_entity.sql. */
  branch: string | null;
  /** FK into `branches.id`, nullable. Starts NULL for every existing agent --
   * no backfill/guess of which real branch they belong to. Set by a human via
   * this form's 分行 dropdown (see AgentProfileForm.tsx), never inferred. */
  branch_id: string | null;
  bio: string | null;
  specialties: string[];
  served_estate_slugs: string[];
  public_slug: string | null;
  show_on_website: boolean;
  /** null means "append to the end" on create, and "leave unchanged" on update. */
  display_order: number | null;
  active: boolean;
};

export type AdminAgentProfileMutationInput = Omit<
  AdminAgentProfileInput,
  "auth_user_id" | "email" | "active"
> &
  Partial<Pick<AdminAgentProfileInput, "auth_user_id" | "email" | "active">>;

export type AdminAgentEditorContext = {
  canManageIdentity: boolean;
};

/** A row from the `branches` table, as offered to the admin agent-profile
 * form's 分行 dropdown -- see fetchAdminBranches(). */
export type AdminBranchOption = {
  id: string;
  slug: string;
  name: string;
};

export type AdminAgentProfileRow = AdminAgentProfileInput & {
  id: string;
  created_at: string | null;
  updated_at: string | null;
};

export type AdminEstateInput = {
  id?: string;
  slug: string;
  name_zh: string;
  name_en: string | null;
  district_slug: string;
  developer: string | null;
  year_completed: number | null;
  phases: number | null;
  total_units: number | null;
  area_min: number | null;
  area_max: number | null;
  description: string | null;
  hero_image: string | null;
  facilities: string[];
  seo_title: string | null;
  seo_description: string | null;
};

export type AdminArticleInput = {
  id?: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: string | null;
  cover_image: string | null;
  category: string | null;
  reading_minutes: number | null;
  published: boolean;
  published_at: string | null;
  seo_title: string | null;
  seo_description: string | null;
};

export type AdminFaqInput = {
  id?: string;
  scope: string;
  question: string;
  answer: string;
  sort_order: number;
  /**
   * Bulk import only. Without it, creating a question that already exists in the
   * scope is refused rather than silently overwriting the existing row's answer.
   */
  upsert?: boolean;
  /** Required with `id`: the row version the edit started from. */
  expected_version?: string;
};

export type AdminMediaAssetRow = {
  id: string;
  url: string;
  pathname: string;
  content_type: string | null;
  size_bytes: number | null;
  alt_text: string | null;
  owner_type: string;
  owner_id: string | null;
  created_at: string;
};

export type AdminListingFiltersInput = {
  q?: string;
  status?: string;
  deal_type?: "sale" | "rent" | "all";
  estate_id?: string;
  featured?: "yes" | "no" | "all";
  agent_id?: string;
};

export type AdminLeadDetail = AdminLeadRow & {
  contact_id: string | null;
  quality_marked_at?: string | null;
  quality_marked_by_name?: string | null;
  /** Opaque lead version (src/lib/neon/lead-version.ts). Never parse it as a date. */
  version: string;
  preferred_estates: string[];
  activities: AdminLeadActivityRow[];
};

export type AdminLeadActivityRow = {
  id: string;
  activity_type: string;
  body: string | null;
  due_at: string | null;
  completed_at: string | null;
  created_at: string;
  staff_name: string | null;
};

export type AdminLeadUpdateInput = {
  id: string;
  stage: string;
  intent: string;
  budget_min: number | null;
  budget_max: number | null;
  preferred_estates: string[];
  assigned_agent_id: string | null;
  note: string | null;
  /** The version this draft was read at. A stale one is refused with 409 LEAD_CHANGED. */
  expected_version: string;
};

export type AdminLeadField =
  | "stage"
  | "intent"
  | "budget_min"
  | "budget_max"
  | "preferred_estates"
  | "assigned_agent_id"
  | "note";

export type AdminLeadUpdateResult =
  | { ok: true; version: string; changed: AdminLeadField[] }
  | { ok: false; error: "Not found" };

export type AdminLeadViewingResult = {
  ok: true;
  id: string;
  alreadyRecorded: boolean;
};

export type AdminLeadActivityInput = {
  lead_id: string;
  /** Ignored by the server since FX-12 (B-10); the lead decides. */
  contact_id?: string | null;
  activity_type: "note" | "call" | "viewing" | "follow_up";
  body: string;
  due_at: string | null;
  completed_at: string | null;
};

export type AdminConversationMessageRow = {
  id: string;
  direction: "inbound" | "outbound";
  message_type: string;
  text: string | null;
  status: string;
  error: string | null;
  created_at: string;
};

export type AdminConversationDetail = AdminConversationRow & {
  contact_id: string | null;
  assigned_agent_id: string | null;
  woztell_member_id: string | null;
  messages: AdminConversationMessageRow[];
  /**
   * Server-computed: whether the viewer may clear this contact's WhatsApp
   * opt-out (admin/manager only). Computed here rather than from client-side
   * roles for the same reason admin.operations.tsx reads health.capabilities --
   * the client never sees the role list, and the server fn enforces it again.
   */
  can_clear_opt_out: boolean;
  // FX-08 evidence. Optional so older clients and the browser fixture still compile.
  opted_out_at?: string | null;
  /** Exact microsecond UTC version of opted_out_at; the only value the clear accepts. */
  opted_out_version?: string | null;
  opted_out_text?: string | null;
  opted_out_source?: "customer_message" | "staff_recorded" | "legacy" | null;
  /** Server-computed, same role rule as can_clear_opt_out. The server fn enforces it again. */
  can_resolve_unknown_outbound?: boolean;
  /** Server-computed, admin/manager only. The resolution server fn enforces it again. */
  can_resolve_identity_review?: boolean;
  /** Managers and above only; agents get null. */
  unknown_outbound?: {
    id: string;
    kind: "text" | "template";
    actor_type: "staff" | "service";
    dispatch_started_at: string | null;
    error: string | null;
    resolvable: boolean;
  } | null;
  opt_out_near_miss?: { messageId: string; text: string; at: string; exact?: boolean } | null;
};

export type AdminConversationUpdateInput = {
  id: string;
  status: string;
  assigned_agent_id: string | null;
};

export type AdminConversationAiAssist = {
  method?: "deterministic_rules";
  checkedAt?: string;
  urgencyEvidence?: string | null;
  summary: string;
  detectedIntent: string | null;
  urgency: string | null;
  suggestedReply: string | null;
  handoffNote: string | null;
};

export type AdminAudienceInput = {
  id?: string;
  name: string;
  description: string | null;
  filters: {
    intent?: string;
    source?: string;
    /** Multiple estate slugs are OR'd together. Renamed from the old singular
     * `estate` so a segment's preferred_estates list translates without loss
     * -- see createAudienceFromSegment. */
    estates?: string[];
    district_slug?: string;
    assigned_agent_id?: string;
    budget_min?: number;
    budget_max?: number;
    last_activity_days?: number;
    require_whatsapp_opt_in?: boolean;
  };
};

export type AdminAudiencePreview = {
  total: number;
  eligible: number;
  optedOut: number;
  missingPhone: number;
  notOptedIn: number;
  uniqueExcluded: number;
  identityUnsafe: number;
  duplicatePhone: number;
};

export type AdminCampaignInput = {
  id?: string;
  name: string;
  template_id: string | null;
  audience_id: string | null;
  status: "draft" | "review" | "scheduled";
  scheduled_at: string | null;
};

export type AdminBlastOptions = {
  templates: Array<{
    id: string;
    element_name: string;
    language_code: string;
    status: string;
    category: string;
    description: string | null;
    /** WhatsApp send-time parameter substitutions, forwarded verbatim to
     * Woztell. Not the approved body text — that is never stored locally. */
    components: unknown;
  }>;
  audiences: Array<{
    id: string;
    name: string;
    description: string | null;
    updated_at: string | null;
    filters: AdminAudienceInput["filters"];
  }>;
  estates: Array<{ slug: string; name: string; district_slug: string }>;
  districts: Array<{ slug: string; name: string }>;
  agents: Array<{ id: string; name: string; branch: string | null }>;
};

/** An approved WhatsApp template an agent can send outside the 24-hour reply
 * window. Same shape as AdminBlastOptions["templates"][number], scoped down to
 * what a 1:1 send needs -- no `status`, since the server only ever returns
 * templates whose status already starts with "active". */
export type AdminWhatsappTemplateRow = {
  id: string;
  element_name: string;
  language_code: string;
  category: string;
  description: string | null;
  components: unknown;
};

export type AdminAiKnowledgeStatus = {
  enabled: boolean;
  sources: number;
  chunks: number;
  publicChunks: number;
  staleChunks: number;
  lastIndexedAt: string | null;
};

export type AdminAiKnowledgeRebuildResult = { jobId: string; status: string };

export type AdminLeadAiProfile = {
  analysis?: Partial<import("../ai/ai-types").CrmAnalysisRunMeta> & {
    status: import("../ai/ai-types").CrmAnalysisRunMeta["status"];
  };
  profile: CrmAiProfile | null;
  tags: CrmAiTag[];
};

export type AdminCrmSegmentPreview = {
  filters: CrmSegmentFilters;
  total: number;
  eligible: number;
  contacts: Array<{
    contact_id: string;
    lead_id: string | null;
    name: string | null;
    phone: string | null;
    eligibility_status: CrmSegmentEligibility;
    confidence: number;
    reason: string;
  }>;
};

/** The input of saveAdminCrmSegment; adminCrmSegmentSaveSchema satisfies it. */
export type AdminCrmSegmentSaveInput = {
  id?: string;
  name: string;
  description: string | null;
  natural_language_prompt: string;
  structured_filters: AdminCrmSegmentPreview["filters"];
  status: "draft" | "active" | "archived";
};

export type AdminCrmSegmentRow = CrmSegment & {
  members: number;
  eligible_members: number;
  /** Whether a WhatsApp audience already exists for this segment (see
   * createAdminAudienceFromSegment) -- toggles 建立收件群組/更新收件群組 in the
   * segments UI so a second click reads as a sync, not a fresh creation. */
  has_audience: boolean;
};

export type CommandCenterFilterKey =
  | "today"
  | "high_score"
  | "overdue"
  | "unassigned"
  | "live_agent"
  | "whatsapp_blocked"
  | "whatsapp"
  | "all";

export type CommandCenterRow = {
  lead_id: string;
  contact_id: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  stage: string;
  intent: string | null;
  budget_min: number | null;
  budget_max: number | null;
  preferred_estates: string[];
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  lead_score: number | null;
  urgency: string | null;
  timeline: string | null;
  budget_band: string | null;
  summary: string | null;
  next_best_action: string | null;
  last_analyzed_at: string | null;
  has_overdue_followup: boolean;
  next_followup_due_at: string | null;
  last_activity_at: string | null;
  handoff_status: string | null;
  handoff_at: string | null;
  whatsapp: WhatsappLinkStatus;
  priority: LeadPriority;
};

export type CommandCenterKpis = {
  hot: number;
  overdue: number;
  unassigned: number;
  handoffs: number;
  whatsapp_blocked: number;
};

export type CommandCenterData = {
  rows: CommandCenterRow[];
  kpis: CommandCenterKpis;
  generated_at: string;
  woztell_enabled: boolean;
};

/** Waiting work within the caller's read scope (agents see only their own rows). */
export type AdminAttentionCounts = {
  /** All conversations awaiting a system-recorded human reply in the caller's scope. */
  unansweredConversations: number;
  /** Awaiting conversations not covered by a current private follow-up. */
  actionableUnansweredConversations: number;
  /** Awaiting conversations whose 24h reply window has less than 2h remaining. */
  urgentConversations: number;
  /** Awaiting conversations whose 24h reply window has expired (waited over 24h). */
  backlogConversations: number;
  /** Actionable unacknowledged handoffs assigned to the signed-in staff member. */
  awaitingHandoff: number;
  /** Open leads with an uncompleted non-note activity due by the end of today (HKT), incl. overdue. */
  todayFollowups: number;
  unassignedLeads: number;
  staleNewLeads: number;
  /** Distinct open leads that are unassigned or stale-new; a lead that is both counts once. */
  leadsNeedingAttention: number;
  /** FX-12: open 可能重複客戶 / 身分待核對 reviews. Admin and manager only; 0 for agents. */
  identityReviewsOpen: number;
};

export type AdminTodayTask = {
  kind: DailyTaskKind;
  id: string;
  title: string;
  waitingSince: string; // ISO timestamp
  /** urgent = closing within 2h; recent = within 24h; backlog = older than 24h. */
  bucket: DailyTaskBucket;
  detail?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  inquiryId?: string | null;
  notificationId?: string | null;
};

export type AdminDailyTasks = {
  priority: AdminTodayTask[];
  backlog: AdminTodayTask[];
  backlogTotal: number;
  checkedAt: string;
  scope: "own" | "all";
};

export type StaffAccessRole = StaffRoleName;

/**
 * Why the signed-in Neon Auth account is not (yet) a usable staff account.
 * "staff-email-unverified" mirrors auth.server.ts's StaffAccessDenialReason;
 * "forbidden" is "no active staff row for this account"; "unauthorized" is
 * "the server could not see a valid session at all".
 */
export type StaffSessionDenialReason = "unauthorized" | "forbidden" | "staff-email-unverified";

/** The signed-in user's own staff identity, as the server resolves it. */
export type StaffSession =
  | {
      status: "ok";
      staffId: string;
      email: string | null;
      name: string | null;
      roles: StaffAccessRole[];
    }
  | { status: "denied"; reason: StaffSessionDenialReason };

/** One key per entry in STAFF_OWNERSHIP_COLUMNS, keyed by table name. */
export type StaffOwnedCounts = {
  properties: number;
  crm_contacts: number;
  crm_leads: number;
  inquiries: number;
  whatsapp_conversations: number;
  live_agent_sessions: number;
  transactions: number;
};

export type StaffAccessSummary = {
  staffId: string;
  roles: StaffAccessRole[];
  active: boolean;
  /** True when the viewer is looking at their own record. */
  isSelf: boolean;
  /** True when removing this person's admin would leave the system with none. */
  isLastAdmin: boolean;
  /** True when this email is in ADMIN_BOOTSTRAP_EMAILS -- an owner account that
   * cannot be demoted or deactivated through the UI by anyone. */
  isProtected: boolean;
  owned: StaffOwnedCounts;
  ownedTotal: number;
};

/** One message of the public website chat, as staff read it on a live_agent lead. */
export type AdminLeadTranscriptMessage = {
  role: "visitor" | "assistant" | "staff" | "system";
  text: string;
  created_at: string;
};
