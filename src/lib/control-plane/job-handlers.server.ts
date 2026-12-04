import "@tanstack/react-start/server-only";
import { LEAD_ALERT_JOB_TYPE, LEAD_ALERT_RECONCILE_JOB_TYPE } from "../neon/lead-alert-enqueue.js";
import {
  channelEtag,
  channelState,
  platformSubscribeEnabled,
  platformSubscribePayload,
  subscribeInput,
  subscribeOutcome,
} from "../whatsapp-enquiries/enquiry-platform-subscribe.js";

export type JobHandler<T = unknown> = {
  jobType: string;
  payloadVersion: number;
  parsePayload(input: unknown): T;
  run(
    payload: T,
    context: { jobId: string; attempt: number; workerId?: string; checkpoint: () => Promise<void> },
  ): Promise<{ summary: Record<string, number> }>;
};

const handlers = new Map<string, JobHandler>();

function invalidCanary() {
  return Object.assign(new Error("Invalid canary send job"), { code: "VALIDATION_ERROR" });
}

function handlerKey(jobType: string, payloadVersion: number) {
  return `${jobType}@${payloadVersion}`;
}

export function registerJobHandler<T>(handler: JobHandler<T>) {
  if (!/^[a-z][a-z0-9]*(?:\.[a-z0-9]+)+$/.test(handler.jobType)) {
    throw Object.assign(new Error("Job type is invalid."), { code: "VALIDATION_ERROR" });
  }
  if (!Number.isInteger(handler.payloadVersion) || handler.payloadVersion < 1) {
    throw Object.assign(new Error("Job payload version is invalid."), {
      code: "VALIDATION_ERROR",
    });
  }
  const key = handlerKey(handler.jobType, handler.payloadVersion);
  const existing = handlers.get(key);
  if (existing && existing !== handler) {
    throw Object.assign(new Error(`Job handler is already registered: ${key}`), {
      code: "CONFLICT_DUPLICATE",
    });
  }
  handlers.set(key, handler as JobHandler);
  return handler;
}

export function getJobHandler(jobType: string, payloadVersion: number) {
  return handlers.get(handlerKey(jobType, payloadVersion)) ?? null;
}

export function parseRegisteredJobPayload(
  jobType: string,
  payloadVersion: number,
  payload: unknown,
) {
  const handler = getJobHandler(jobType, payloadVersion);
  if (!handler) {
    throw Object.assign(new Error("No handler is registered for this job payload."), {
      code: "VALIDATION_ERROR",
    });
  }
  return { handler, payload: handler.parsePayload(payload) };
}

export function retryableJobError(code: string, message: string) {
  return Object.assign(new Error(message), { code, retryable: true as const });
}

export function isRetryableJobError(error: unknown) {
  return Boolean(
    error && typeof error === "object" && "retryable" in error && error.retryable === true,
  );
}

type AiKnowledgeRebuildPayload = { requestedByStaffId: string };
type AiKnowledgeRebuildResult = {
  indexedSources: number;
  indexedChunks: number;
  embeddingDimensionFailures: number;
};

function parseAiKnowledgeRebuildPayload(input: unknown): AiKnowledgeRebuildPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Object.assign(new Error("AI knowledge rebuild payload is invalid."), {
      code: "VALIDATION_ERROR",
    });
  }
  const payload = input as Record<string, unknown>;
  if (
    Object.keys(payload).length !== 1 ||
    typeof payload.requestedByStaffId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      payload.requestedByStaffId,
    )
  ) {
    throw Object.assign(new Error("AI knowledge rebuild payload is invalid."), {
      code: "VALIDATION_ERROR",
    });
  }
  return { requestedByStaffId: payload.requestedByStaffId };
}

function isProviderTimeout(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const name = "name" in error ? String(error.name) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "INTEGRATION_TIMEOUT" ||
    code === "OPENCODE_GO_TIMEOUT" ||
    name === "AbortError" ||
    /timed?\s*out/i.test(message)
  );
}

export function createAiKnowledgeRebuildHandler(
  deps: {
    runKnowledgeRebuild?: (
      payload: AiKnowledgeRebuildPayload,
      options: { checkpoint: () => Promise<void> },
    ) => Promise<AiKnowledgeRebuildResult>;
  } = {},
): JobHandler<AiKnowledgeRebuildPayload> {
  return {
    jobType: "ai.knowledge.rebuild",
    payloadVersion: 1,
    parsePayload: parseAiKnowledgeRebuildPayload,
    async run(payload, context) {
      await context.checkpoint();
      try {
        const run =
          deps.runKnowledgeRebuild ??
          (async (
            input: AiKnowledgeRebuildPayload,
            options: { checkpoint: () => Promise<void> },
          ) => {
            const module = await import("../ai/knowledge.server.ts");
            return module.runAiKnowledgeRebuildOperation(input, {
              checkpoint: options.checkpoint,
            });
          });
        const result = await run(payload, { checkpoint: context.checkpoint });
        await context.checkpoint();
        return { summary: result };
      } catch (error) {
        if (isProviderTimeout(error)) {
          throw retryableJobError(
            "AI_KNOWLEDGE_REBUILD_TIMEOUT",
            "AI knowledge rebuild timed out.",
          );
        }
        throw error;
      }
    },
  };
}

export const aiKnowledgeRebuildHandler = registerJobHandler(createAiKnowledgeRebuildHandler());

export const aiKnowledgeRepairHandler = registerJobHandler({
  jobType: "ai.knowledge.repair",
  payloadVersion: 1,
  parsePayload(input: unknown) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 1 ||
      !("batchId" in input) ||
      typeof input.batchId !== "string" ||
      !/^[0-9]{1,30}$/.test(input.batchId)
    ) {
      throw Object.assign(new Error("Knowledge repair payload is invalid."), {
        code: "VALIDATION_ERROR",
      });
    }
    return { batchId: input.batchId };
  },
  async run(_payload: { batchId: string }, context: { checkpoint: () => Promise<void> }) {
    await context.checkpoint();
    const { repairPublicKnowledgeIndex } = await import("../ai/knowledge.server.ts");
    const summary = await repairPublicKnowledgeIndex({ checkpoint: context.checkpoint });
    await context.checkpoint();
    return { summary };
  },
});

type WoztellCampaignDeliveryPayload = { campaignId: string };
type WoztellCampaignDeliveryResult = {
  sent: number;
  blocked: number;
  failed: number;
  checked: number;
};

function parseWoztellCampaignDeliveryPayload(input: unknown): WoztellCampaignDeliveryPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Object.assign(new Error("WozTell campaign delivery payload is invalid."), {
      code: "VALIDATION_ERROR",
    });
  }
  const payload = input as Record<string, unknown>;
  if (
    Object.keys(payload).length !== 1 ||
    typeof payload.campaignId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      payload.campaignId,
    )
  ) {
    throw Object.assign(new Error("WozTell campaign delivery payload is invalid."), {
      code: "VALIDATION_ERROR",
    });
  }
  return { campaignId: payload.campaignId };
}

function isRetryableWoztellError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const name = "name" in error ? String(error.name) : "";
  // A paused campaign (FX-10b) is never retried by the runner: the job fails
  // with WOZTELL_CAMPAIGN_PAUSED, visible in 系統運作, and staff resume it from
  // 待審核. WOZTELL_CONFIGURATION_UNAVAILABLE below stays retryable only for the
  // rare run where the pause could not apply (e.g. the campaign was cancelled).
  if (code === "WOZTELL_CAMPAIGN_PAUSED") return false;
  return (
    name === "AbortError" ||
    code === "WOZTELL_PROVIDER_TIMEOUT" ||
    code === "WOZTELL_PROVIDER_UNAVAILABLE" ||
    code === "WOZTELL_CONFIGURATION_UNAVAILABLE" ||
    code === "WOZTELL_DELIVERY_INCOMPLETE"
  );
}

export function createWoztellCampaignDeliveryHandler(
  deps: {
    deliverCampaign?: (
      campaignId: string,
      options: {
        checkpoint: () => Promise<void>;
        job?: { jobId: string; workerId: string; attempt: number };
      },
    ) => Promise<WoztellCampaignDeliveryResult>;
  } = {},
): JobHandler<WoztellCampaignDeliveryPayload> {
  return {
    jobType: "woztell.campaign.deliver",
    payloadVersion: 1,
    parsePayload: parseWoztellCampaignDeliveryPayload,
    async run(payload, context) {
      try {
        const deliver =
          deps.deliverCampaign ??
          (async (
            campaignId: string,
            options: {
              checkpoint: () => Promise<void>;
              job?: { jobId: string; workerId: string; attempt: number };
            },
          ) => {
            const module = await import("../woztell/campaign-delivery.server.ts");
            return module.deliverWoztellCampaign(campaignId, options);
          });
        const result = await deliver(payload.campaignId, {
          checkpoint: context.checkpoint,
          job: context.workerId
            ? { jobId: context.jobId, workerId: context.workerId, attempt: context.attempt }
            : undefined,
        });
        if (result.failed > 0) {
          throw Object.assign(new Error("One or more campaign recipients were rejected."), {
            code: "WOZTELL_CAMPAIGN_REJECTED",
          });
        }
        return { summary: result };
      } catch (error) {
        if (isRetryableWoztellError(error)) {
          throw retryableJobError(
            "WOZTELL_CAMPAIGN_RETRYABLE",
            "WozTell campaign delivery could not be completed yet.",
          );
        }
        throw error;
      }
    },
  };
}

export const woztellCampaignDeliveryHandler = registerJobHandler(
  createWoztellCampaignDeliveryHandler(),
);

export const woztellReplyDeliveryHandler = registerJobHandler<{ intentId: string }>({
  jobType: "woztell.reply.deliver",
  payloadVersion: 1,
  parsePayload(input) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 1 ||
      !("intentId" in input) ||
      typeof input.intentId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(input.intentId)
    )
      throw Object.assign(new Error("Reply intent payload is invalid."), {
        code: "VALIDATION_ERROR",
      });
    return { intentId: input.intentId };
  },
  async run(payload, context) {
    const { deliverOutboundIntent } = await import("../woztell/outbound-intent.server.ts");
    const summary = await deliverOutboundIntent(payload.intentId, {
      checkpoint: context.checkpoint,
      job: context.workerId ? { jobId: context.jobId, workerId: context.workerId } : undefined,
    });
    return { summary };
  },
});

export const woztellHistoryImportHandler = registerJobHandler<
  import("../woztell/history-import.server.ts").HistoryJobPayload
>({
  jobType: "woztell.history.import",
  payloadVersion: 1,
  parsePayload(input) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Error("Invalid history job");
    const p = input as Record<string, unknown>;
    if (
      Object.keys(p).length !== 4 ||
      typeof p.importId !== "string" ||
      !/^[a-f0-9]{64}$/.test(p.importId) ||
      (p.cursor !== null && (typeof p.cursor !== "string" || p.cursor.length > 4096)) ||
      (p.mode !== "forward" && p.mode !== "backward") ||
      typeof p.channelId !== "string" ||
      !p.channelId ||
      p.channelId.length > 512
    )
      throw new Error("Invalid history job");
    return { importId: p.importId, cursor: p.cursor, mode: p.mode, channelId: p.channelId };
  },
  async run(payload, context) {
    const { runHistoryImportPage } = await import("../woztell/history-import.server.ts");
    try {
      return { summary: await runHistoryImportPage(payload, context.checkpoint) };
    } catch {
      throw retryableJobError(
        "WOZTELL_HISTORY_IMPORT_RETRYABLE",
        "History import paused; retry resumes its persisted cursor.",
      );
    }
  },
});

export const woztellEnquiryProcessHandler = registerJobHandler<{ eventId: string }>({
  jobType: "woztell.enquiry.process",
  payloadVersion: 1,
  parsePayload(input) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 1 ||
      !("eventId" in input) ||
      typeof input.eventId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.eventId)
    )
      throw Object.assign(new Error("Invalid enquiry event payload"), { code: "VALIDATION_ERROR" });
    return { eventId: input.eventId };
  },
  async run(payload, context) {
    const { observeEnquiryEvent } = await import("../whatsapp-enquiries/workflow.server.ts");
    try {
      return await observeEnquiryEvent(payload.eventId, context.checkpoint);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["WA_ENQUIRY_MODE_UNSUPPORTED", "JOB_OWNERSHIP_LOST"].includes(String(error.code))
      )
        throw error;
      throw retryableJobError(
        "WA_ENQUIRY_OBSERVATION_RETRYABLE",
        "Observation could not complete.",
      );
    }
  },
});

export const SERVICE_CAPABILITIES = [
  "woztell.enquiry.forward@1",
  "woztell.enquiry.forward@2",
  "woztell.enquiry.forward@3",
  "woztell.enquiry.forward.reconcile@1",
  "woztell.enquiry.forward.readiness@1",
  "woztell.enquiry.canary.send@1",
  "woztell.enquiry.platform.subscribe@1",
  "woztell.enquiry.staff.test@1",
  "woztell.enquiry.staff.notify@1",
  "woztell.enquiry.staff.notify.reconcile@1",
  "woztell.enquiry.staff.ack.check@1",
  "woztell.enquiry.process@1",
  "woztell.enquiry.process@2",
  "woztell.enquiry.service@1",
  "woztell.enquiry.sla.check@1",
  "woztell.reply.deliver@1",
  "woztell.reply.deliver@2",
  "woztell.enquiry.assign@1",
];
function idPayload(input: unknown, key: string) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    typeof (input as Record<string, unknown>)[key] !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      String((input as Record<string, unknown>)[key]),
    )
  )
    throw Object.assign(new Error("Invalid service job"), { code: "VALIDATION_ERROR" });
  return { [key]: String((input as Record<string, unknown>)[key]) };
}
registerJobHandler({ ...woztellEnquiryProcessHandler, payloadVersion: 2 });
registerJobHandler({
  jobType: "woztell.enquiry.service",
  payloadVersion: 1,
  parsePayload: (input) => idPayload(input, "actionId"),
  async run(payload, context) {
    await context.checkpoint();
    const { prepareServiceAction } =
      await import("../whatsapp-enquiries/service-workflow.server.ts");
    const summary = await prepareServiceAction(payload.actionId);
    if (summary.blocked)
      throw Object.assign(new Error("Service action blocked; inspect its retained reason."), {
        code: "WA_SERVICE_ACTION_BLOCKED",
      });
    return { summary };
  },
});
registerJobHandler({
  jobType: "woztell.reply.deliver",
  payloadVersion: 2,
  parsePayload: (input) => idPayload(input, "actionId"),
  async run(payload, context) {
    const { deliverServiceAction } =
      await import("../whatsapp-enquiries/service-workflow.server.ts");
    return {
      summary: await deliverServiceAction(payload.actionId, {
        checkpoint: context.checkpoint,
        job: context.workerId ? { jobId: context.jobId, workerId: context.workerId } : undefined,
      }),
    };
  },
});
registerJobHandler({
  jobType: "woztell.enquiry.assign",
  payloadVersion: 1,
  parsePayload: (input) => idPayload(input, "requestId"),
  async run(payload, context) {
    await context.checkpoint();
    const { createLiveAssignmentProvider, executeAssignment, reconcileAssignment } =
      await import("../whatsapp-enquiries/assignment.server.ts");
    const provider = createLiveAssignmentProvider();
    await executeAssignment(payload.requestId, provider);
    const result = await reconcileAssignment(payload.requestId, provider);
    return { summary: { confirmed: result.confirmed ? 1 : 0 } };
  },
});

registerJobHandler({
  jobType: "woztell.enquiry.sla.check",
  payloadVersion: 1,
  parsePayload: (input) => idPayload(input, "inquiryId"),
  async run(payload, context) {
    await context.checkpoint();
    const { checkServiceObligation } =
      await import("../whatsapp-enquiries/service-workflow.server.ts");
    return { summary: await checkServiceObligation(payload.inquiryId) };
  },
});

for (const jobType of [
  "woztell.enquiry.staff.notify",
  "woztell.enquiry.staff.notify.reconcile",
  "woztell.enquiry.staff.ack.check",
]) {
  registerJobHandler({
    jobType,
    payloadVersion: 1,
    parsePayload: (input) => idPayload(input, "notificationId"),
    async run(payload, context) {
      await context.checkpoint();
      const api = await import("../whatsapp-enquiries/staff-notifications.server.ts");
      if (!(await api.staffNotificationSchemaAvailable())) return { summary: { blocked: 1 } };
      const summary =
        jobType === "woztell.enquiry.staff.notify"
          ? await api.dispatchStaffNotification(payload.notificationId, {
              checkpoint: context.checkpoint,
              job: context.workerId
                ? { jobId: context.jobId, workerId: context.workerId }
                : undefined,
            })
          : jobType === "woztell.enquiry.staff.notify.reconcile"
            ? await api.reconcileStaffNotification(payload.notificationId)
            : await api.checkStaffAcknowledgement(payload.notificationId);
      return { summary };
    },
  });
}

// FX-05b: one staff WhatsApp alert per new lead (general lane via laneForJob).
for (const jobType of [LEAD_ALERT_JOB_TYPE, LEAD_ALERT_RECONCILE_JOB_TYPE]) {
  registerJobHandler({
    jobType,
    payloadVersion: 1,
    parsePayload: (input) => idPayload(input, "leadId"),
    async run(payload, context) {
      await context.checkpoint();
      if (!context.workerId)
        throw Object.assign(new Error("Lead alert requires a leased job"), {
          code: "JOB_LEASE_REQUIRED",
        });
      const api = await import("../whatsapp-enquiries/lead-alert.server.ts");
      if (jobType === LEAD_ALERT_JOB_TYPE)
        return api.handleLeadStaffAlert(
          { leadId: payload.leadId },
          { jobId: context.jobId, workerId: context.workerId, checkpoint: context.checkpoint },
        );
      return { summary: await api.reconcileLeadStaffAlert(payload.leadId) };
    },
  });
}

for (const jobType of ["woztell.enquiry.forward", "woztell.enquiry.forward.reconcile"]) {
  registerJobHandler({
    jobType,
    payloadVersion: 1,
    parsePayload(input) {
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        Object.keys(input).length !== 2 ||
        !("source" in input) ||
        !("subjectId" in input) ||
        (input.source !== "website" && input.source !== "whatsapp")
      )
        throw Object.assign(new Error("Invalid enquiry forwarding job"), {
          code: "VALIDATION_ERROR",
        });
      const { subjectId } = idPayload({ subjectId: input.subjectId }, "subjectId");
      return { source: input.source, subjectId };
    },
    async run(payload, context) {
      await context.checkpoint();
      if (!context.workerId)
        throw Object.assign(new Error("Forwarding requires a leased job"), {
          code: "JOB_LEASE_REQUIRED",
        });
      const api = await import("../whatsapp-enquiries/enquiry-forwarding.server.ts");
      const lease = {
        jobId: context.jobId,
        workerId: context.workerId,
        checkpoint: context.checkpoint,
      };
      if (jobType === "woztell.enquiry.forward")
        return api.dispatchEnquiryForwarding(payload, lease);
      return { summary: await api.reconcileEnquiryForwarding(payload) };
    },
  });
}

registerJobHandler({
  jobType: "woztell.enquiry.forward",
  payloadVersion: 2,
  parsePayload(input) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 3 ||
      !("source" in input) ||
      input.source !== "whatsapp" ||
      !("subjectId" in input) ||
      !("triggerEventId" in input)
    )
      throw Object.assign(Error("Invalid property enquiry"), { code: "VALIDATION_ERROR" });
    return {
      source: "whatsapp" as const,
      ...idPayload({ subjectId: input.subjectId }, "subjectId"),
      ...idPayload({ triggerEventId: input.triggerEventId }, "triggerEventId"),
    };
  },
  async run(payload, context) {
    if (!context.workerId) throw Error("JOB_LEASE_REQUIRED");
    const { dispatchEnquiryForwarding } =
      await import("../whatsapp-enquiries/enquiry-forwarding.server.ts");
    return dispatchEnquiryForwarding(payload, {
      jobId: context.jobId,
      workerId: context.workerId,
      checkpoint: context.checkpoint,
    });
  },
});

registerJobHandler({
  jobType: "woztell.enquiry.forward",
  payloadVersion: 3,
  parsePayload(input) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 4 ||
      !("source" in input) ||
      input.source !== "whatsapp" ||
      !("subjectId" in input) ||
      !("triggerEventId" in input) ||
      !("followup" in input) ||
      input.followup !== true
    )
      throw Object.assign(Error("Invalid enquiry follow-up"), { code: "VALIDATION_ERROR" });
    return {
      source: "whatsapp" as const,
      followup: true as const,
      ...idPayload({ subjectId: input.subjectId }, "subjectId"),
      ...idPayload({ triggerEventId: input.triggerEventId }, "triggerEventId"),
    };
  },
  async run(payload, context) {
    if (!context.workerId) throw Error("JOB_LEASE_REQUIRED");
    const { dispatchEnquiryForwarding } =
      await import("../whatsapp-enquiries/enquiry-forwarding.server.ts");
    return dispatchEnquiryForwarding(payload, {
      jobId: context.jobId,
      workerId: context.workerId,
      checkpoint: context.checkpoint,
    });
  },
});

// Safe provider inspection runs inside the deployment; sensitive credentials never leave it.
registerJobHandler({
  jobType: "woztell.enquiry.forward.readiness",
  payloadVersion: 1,
  parsePayload(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length)
      throw Object.assign(new Error("Invalid forwarding readiness job"), {
        code: "VALIDATION_ERROR",
      });
    return {};
  },
  async run(_payload, context) {
    await context.checkpoint();
    const { queryRows } = await import("../neon/db.server.ts");
    const live = await queryRows(
      "SELECT id FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.forward.readiness' AND payload_version=1 AND payload='{}'::jsonb AND status='running' AND lease_owner=$2 AND lease_expires_at>now()",
      [context.jobId, context.workerId ?? null],
    );
    if (!live.length)
      throw Object.assign(new Error("Readiness job ownership lost"), {
        code: "JOB_OWNERSHIP_LOST",
      });
    const { getTrustedEnquiryForwardingRecipientPhones } =
      await import("../neon/enquiry-forwarding.server.ts");
    const roster = await getTrustedEnquiryForwardingRecipientPhones();
    const { inspectEnquiryForwardingProvider } =
      await import("../whatsapp-enquiries/enquiry-forwarding-provider.server.ts");
    const { providerChannelId } = await import("../whatsapp-enquiries/wa-config.server.ts");
    const appId = process.env.WOZTELL_APP_ID;
    const channelId = providerChannelId();
    const informationalInstallation =
      appId && channelId
        ? await (
            await import("../neon/enquiry-info-installation.server.ts")
          ).getCurrentEnquiryInfoInstallationEvidence({ appId, channelId }, { query: queryRows })
        : null;
    const check = await inspectEnquiryForwardingProvider({
      ...roster,
      informationalInstallation,
    });
    await context.checkpoint();
    const proof = await queryRows(
      "INSERT INTO audit_logs(actor_id,action,subject_type,subject_id,metadata) SELECT NULL,'whatsapp.enquiry_forwarding.provider_checked','ops_job',$1,$2::jsonb WHERE EXISTS(SELECT 1 FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.forward.readiness' AND payload_version=1 AND payload='{}'::jsonb AND status='running' AND lease_owner=$3 AND lease_expires_at>now()) RETURNING id",
      [context.jobId, JSON.stringify(check), context.workerId],
    );
    if (!proof.length)
      throw Object.assign(new Error("Readiness job ownership lost"), {
        code: "JOB_OWNERSHIP_LOST",
      });
    return {
      summary: {
        ready: check.infoForwarding?.ready ? 1 : 0,
        blockers: check.infoForwarding?.reasonCodes.length ?? check.reasonCodes.length,
      },
    };
  },
});

// Purpose-specific test work has no customer conversation or SLA side effects.
registerJobHandler({
  jobType: "woztell.enquiry.staff.test",
  payloadVersion: 1,
  parsePayload: (input) => idPayload(input, "attemptId"),
  async run(payload, context) {
    await context.checkpoint();
    if (!context.workerId)
      throw Object.assign(new Error("Test notification requires a leased job"), {
        code: "JOB_LEASE_REQUIRED",
      });
    const { dispatchStaffTestNotification } =
      await import("../neon/whatsapp-test-notification.server.ts");
    return dispatchStaffTestNotification(payload.attemptId, {
      jobId: context.jobId,
      workerId: context.workerId,
      checkpoint: context.checkpoint,
    });
  },
});

// One-off operator delivery canary. It proves the configured staff template can actually be
// delivered by the company channel to the owner-nominated number before any staff alert is
// enabled. The destination comes only from the server-only env value, never from the payload,
// so a queued job cannot be redirected. It never touches CRM conversations and the queue runs
// it once (max_attempts=1) so a provider answer is recorded, not retried into a duplicate send.
registerJobHandler({
  jobType: "woztell.enquiry.canary.send",
  payloadVersion: 1,
  parsePayload(input) {
    // The destination must be one of the operator-authorized numbers listed in
    // EP_WA_CANARY_PHONES; a queued job can never be redirected to anything else.
    if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidCanary();
    const keys = Object.keys(input);
    const phone = (input as { phone?: unknown }).phone;
    if (keys.length !== 1 || keys[0] !== "phone") throw invalidCanary();
    if (typeof phone !== "string" || !/^852[456789]\d{7}$/.test(phone)) throw invalidCanary();
    return { phone };
  },
  async run(payload, context) {
    await context.checkpoint();
    if (!context.workerId)
      throw Object.assign(new Error("Canary send requires a leased job"), {
        code: "JOB_LEASE_REQUIRED",
      });
    const { canarySendPlan, maskCanaryPhone } =
      await import("../whatsapp-enquiries/enquiry-canary.js");
    const { queryRows } = await import("../neon/db.server.ts");
    const allowed = new Set(
      (process.env.EP_WA_CANARY_PHONES ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter((value) => /^852[456789]\d{7}$/.test(value)),
    );
    if (!allowed.has(payload.phone))
      throw Object.assign(new Error("Canary destination is not authorized."), {
        code: "CANARY_PHONE_INVALID",
      });
    const live = await queryRows(
      "SELECT id FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.canary.send' AND payload_version=1 AND payload->>'phone'=$3 AND status='running' AND lease_owner=$2 AND lease_expires_at>now()",
      [context.jobId, context.workerId, payload.phone],
    );
    if (!live.length)
      throw Object.assign(new Error("Canary job ownership lost"), { code: "JOB_OWNERSHIP_LOST" });
    const plan = canarySendPlan({
      EP_WA_CANARY_ENABLED: process.env.EP_WA_CANARY_ENABLED,
      EP_WA_CANARY_PHONE: payload.phone,
    });
    if (!plan.allowed)
      throw Object.assign(new Error("Canary send is not enabled."), { code: plan.reason });
    const { parseStaffAlertTemplate, buildStaffTemplateResponse } =
      await import("../woztell/staff-alert-template.ts");
    const template = parseStaffAlertTemplate(process.env.EP_WA_STAFF_ALERT_TEMPLATE);
    if (!template)
      throw Object.assign(new Error("Staff alert template is not configured."), {
        code: "CANARY_TEMPLATE_MISSING",
      });
    const { providerChannelId } = await import("../whatsapp-enquiries/wa-config.server.ts");
    const channelId = providerChannelId();
    if (!channelId)
      throw Object.assign(new Error("Company channel is not configured."), {
        code: "CANARY_CHANNEL_MISSING",
      });
    const { sendWoztellResponse } = await import("../woztell/woztell.server.ts");
    const { parseWoztellProviderResult } = await import("../woztell/provider-result.ts");
    const templateResponse = buildStaffTemplateResponse(template, {
      name: "［測試］Earnest 內部",
      source: "系統轉發核對",
      context: "測試查詢：星期六下午可以睇樓嗎？",
      phone: plan.phone,
      link: "https://www.earnestproperty.com/admin/leads",
    });
    const sent = await sendWoztellResponse({
      channelId,
      recipientId: plan.phone,
      response: [templateResponse],
    });
    const parsed = parseWoztellProviderResult("body" in sent ? sent.body : null, {
      expectedResponseCount: 1,
    });
    const accepted =
      parsed.outcome === "execution_accepted" || parsed.outcome === "identifiable_acceptance";
    await context.checkpoint();
    const proof = await queryRows(
      `INSERT INTO audit_logs(actor_id,action,subject_type,subject_id,metadata)
       SELECT NULL,'whatsapp.enquiry_forwarding.canary_sent','ops_job',$1,$2::jsonb
       WHERE EXISTS(SELECT 1 FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.canary.send' AND payload_version=1 AND payload->>'phone'=$4 AND status='running' AND lease_owner=$3 AND lease_expires_at>now())
       RETURNING id`,
      [
        context.jobId,
        JSON.stringify({
          purpose: "canary",
          recipient: maskCanaryPhone(plan.phone),
          template: { name: template.name, language: template.language, params: template.params },
          outcome: parsed.outcome,
          accepted,
          refused: parsed.outcome === "definitive_refusal",
          hasProviderMessageId: parsed.primaryMessageId !== null,
          channelId,
        }),
        context.workerId,
        payload.phone,
      ],
    );
    if (!proof.length)
      throw Object.assign(new Error("Canary job ownership lost"), { code: "JOB_OWNERSHIP_LOST" });
    if (!accepted)
      throw Object.assign(new Error("Canary delivery was not accepted."), {
        code: "CANARY_NOT_ACCEPTED",
      });
    return { summary: { accepted: 1 } };
  },
});

// Operator-authorized, one-off platform subscription probe. Every Cloud Public API credential
// path is refused while the Open API works, so exactly one documented `subscribeChannel` is
// attempted and the outcome recorded. The queue runs it once (max_attempts=1) and the handler
// never retries the mutation. It sends no message and cannot enable forwarding.
registerJobHandler({
  jobType: "woztell.enquiry.platform.subscribe",
  payloadVersion: 1,
  parsePayload(input) {
    return platformSubscribePayload(input);
  },
  async run(_payload, context) {
    await context.checkpoint();
    if (!context.workerId)
      throw Object.assign(new Error("Platform subscribe probe requires a leased job"), {
        code: "JOB_LEASE_REQUIRED",
      });
    if (!platformSubscribeEnabled(process.env))
      throw Object.assign(new Error("Platform subscribe probe is not enabled."), {
        code: "PLATFORM_SUBSCRIBE_DISABLED",
      });
    const { queryRows } = await import("../neon/db.server.ts");
    const live = await queryRows(
      "SELECT id FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.platform.subscribe' AND payload_version=1 AND payload='{}'::jsonb AND status='running' AND lease_owner=$2 AND lease_expires_at>now()",
      [context.jobId, context.workerId],
    );
    if (!live.length)
      throw Object.assign(new Error("Platform subscribe job ownership lost"), {
        code: "JOB_OWNERSHIP_LOST",
      });
    const { providerChannelId } = await import("../whatsapp-enquiries/wa-config.server.ts");
    const channelId = providerChannelId();
    const appId = process.env.WOZTELL_APP_ID;
    const openToken = process.env.WOZTELL_OPEN_API_TOKEN;
    if (!channelId || !appId || !openToken)
      throw Object.assign(new Error("Platform subscribe probe is not configured."), {
        code: "PLATFORM_SUBSCRIBE_CONFIG_INCOMPLETE",
      });
    const { boundedProviderFetch } = await import("../woztell/provider-fetch.ts");
    const call = async (body: unknown) => {
      const { text } = await boundedProviderFetch(
        "https://open.api.woztell.com/v3",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${openToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        { timeoutMs: 20_000, maxBytes: 262_144 },
      );
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    };
    const stateQuery = `query EarnestProbeChannelState($app:ID,$channel:ID){
      apiViewer(appId:$app){channel(channelId:$channel){
        _id etag connected archived
        environments{envId on integrationInstalled info integration{integrationId}}
      }}
    }`;
    const before = channelState(
      await call({ query: stateQuery, variables: { app: appId, channel: channelId } }),
    );
    // Exactly one mutation attempt: a lease or transport failure is recorded, never retried.
    let mutation = {
      responded: false,
      accepted: false,
      hasErrors: false,
      errorCodes: [] as string[],
      channelState: channelState(null),
    };
    let mutationFailed = false;
    const etag = channelEtag(
      await call({ query: stateQuery, variables: { app: appId, channel: channelId } }),
    );
    // The documented input takes an optional etag; this channel exposes none, so it is omitted
    // rather than guessed. Still exactly one mutation attempt.
    if (!before.observed) mutationFailed = true;
    else {
      try {
        mutation = subscribeOutcome(
          await call({
            query: `mutation EarnestProbeSubscribeChannel($input:SubscribeChannelInput!){
              subscribeChannel(input:$input){clientMutationId error{code name} channel{
                _id etag connected archived
                environments{envId on integrationInstalled info integration{integrationId}}
              }}
            }`,
            variables: { input: subscribeInput(channelId, etag) },
          }),
        );
      } catch {
        mutationFailed = true;
      }
      if (!mutation.responded) mutationFailed = true;
    }
    await context.checkpoint();
    const after = channelState(
      await call({ query: stateQuery, variables: { app: appId, channel: channelId } }),
    );
    const { inspectEnquiryForwardingProvider } =
      await import("../whatsapp-enquiries/enquiry-forwarding-provider.server.ts");
    const check = await inspectEnquiryForwardingProvider();
    const sender = check.requests.find((entry) => entry.stage === "SENDER");
    const proof = await queryRows(
      `INSERT INTO audit_logs(actor_id,action,subject_type,subject_id,metadata)
       SELECT NULL,'whatsapp.enquiry_forwarding.platform_subscribe_probe','ops_job',$1,$2::jsonb
       WHERE EXISTS(SELECT 1 FROM ops_jobs WHERE id=$1::uuid AND job_type='woztell.enquiry.platform.subscribe' AND payload_version=1 AND payload='{}'::jsonb AND status='running' AND lease_owner=$3 AND lease_expires_at>now())
       RETURNING id`,
      [
        context.jobId,
        JSON.stringify({
          purpose: "platform_subscribe_probe",
          channelId,
          before,
          mutation: {
            responded: mutation.responded,
            accepted: mutation.accepted,
            hasErrors: mutation.hasErrors,
            errorCodes: mutation.errorCodes,
            etagUsed: etag !== null,
            failed: mutationFailed,
          },
          after,
          readiness: {
            ready: check.ready,
            infoReady: check.infoForwarding?.ready === true,
            senderStatus: sender?.httpStatus ?? null,
            senderOk: sender?.providerOk ?? null,
            senderSignals: sender?.providerError?.signals ?? [],
            reasonCodes: check.reasonCodes.slice(0, 12),
          },
        }),
        context.workerId,
      ],
    );
    if (!proof.length)
      throw Object.assign(new Error("Platform subscribe job ownership lost"), {
        code: "JOB_OWNERSHIP_LOST",
      });
    if (mutationFailed || !mutation.accepted)
      throw Object.assign(new Error("Platform subscription was not accepted."), {
        code: "PLATFORM_SUBSCRIBE_REFUSED",
      });
    return { summary: { accepted: 1, subscribed: after.subscribed === true ? 1 : 0 } };
  },
});
