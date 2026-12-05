import "@tanstack/react-start/server-only";
import {
  normalizeWoztellEvent,
  verifyWoztellSignature,
  woztellConfig,
  type NormalizedWoztellEvent,
} from "../woztell/woztell.server.ts";
import { ingestWoztellEvent } from "../woztell/woztell-ingest.server.ts";
import {
  channelSecretFor,
  enabledChannel,
  multiChannelEnabled,
  parseChannelSecrets,
  type WhatsappChannel,
} from "./channels.ts";
import { listWhatsappChannels } from "../neon/whatsapp-channels.server.ts";
import { createHash } from "node:crypto";
import { enquiryMode } from "./contracts.ts";
import { classifyWoztellEvent } from "./event-classification.ts";
import { markInboundReceipt, storeInboundReceipt } from "./inbound-receipts.server.ts";
import { eventForReceiptProjection } from "./inbound-identity.ts";
import type { ReceiptResult } from "./no-link.types.ts";
import { isEnquiryInfoReviewOutcome } from "./enquiry-info-intake.types.ts";
import { wakeAfterCommit } from "../control-plane/job-wake.server.ts";
const MAX_BODY_BYTES = 1024 * 1024;
async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
function consistentScope(
  payload: Record<string, unknown>,
  config: { channelId?: string; appId?: string },
) {
  const wrapped = payload.messageEvent;
  const candidates = [
    payload,
    ...(wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)
      ? [wrapped as Record<string, unknown>]
      : []),
  ];
  return candidates.every((source) =>
    [
      ["channelId", "channel"],
      ["appId", "app"],
    ].every((keys, index) => {
      const expected = index === 0 ? config.channelId : config.appId;
      if (!expected) return true;
      return keys.every((key) => {
        const value = source[key];
        if (value === undefined || value === null) return true;
        const record =
          value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
        const actual = record ? (record.id ?? record._id ?? record.channelId) : value;
        return actual === expected;
      });
    }),
  );
}
function parseJsonPayload(raw: Buffer): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}
export async function handleWoztellWebhook(
  request: Request,
  deps: {
    config?: { channelSecret?: string; channelId?: string; appId?: string };
    /** Tests inject the channel registry; production reads it from the database. */
    channels?: WhatsappChannel[];
    ingest?: typeof ingestWoztellEvent;
    storeReceipt?: typeof storeInboundReceipt;
    markReceipt?: typeof markInboundReceipt;
  } = {},
) {
  const raw = await readBody(request);
  if (raw === null) return Response.json({ ok: false, error: "BODY_TOO_LARGE" }, { status: 413 });
  const signature = request.headers.get("x-woztell-signature");
  let config = deps.config ?? { ...woztellConfig(), appId: process.env.WOZTELL_APP_ID };
  let payload: Record<string, unknown>;
  let event: NormalizedWoztellEvent;
  if (!deps.config && multiChannelEnabled()) {
    // The body names the channel and the channel selects the secret that signed it, so the body
    // has to be parsed before verification. Nothing is written until the signature verifies.
    const parsed = parseJsonPayload(raw);
    if (!parsed) return Response.json({ ok: false, error: "INVALID_JSON" }, { status: 400 });
    payload = parsed;
    event = normalizeWoztellEvent(payload);
    const channels = deps.channels ?? (await listWhatsappChannels());
    const channel = enabledChannel(channels, event.channelId);
    if (!channel || !event.appId || channel.appId !== event.appId) {
      // Ids and sizes only, never message content. A provider keeps retrying an unknown channel,
      // and without this line the retries would be invisible.
      console.warn(
        "[woztell] webhook REJECTED (403): channel not registered. " +
          `event channelId: ${event.channelId ?? "MISSING"}; ` +
          `event appId: ${event.appId ?? "MISSING"}; body bytes: ${raw.length}`,
      );
      return Response.json({ ok: false, error: "WOZTELL_CHANNEL_NOT_REGISTERED" }, { status: 403 });
    }
    const secret = channelSecretFor(
      channel,
      parseChannelSecrets(process.env.WOZTELL_CHANNEL_SECRETS),
      process.env.WOZTELL_CHANNEL_SECRET,
    );
    if (!secret || !verifyWoztellSignature(raw, signature, secret)) {
      console.warn(
        "[woztell] webhook REJECTED (401): signature did not verify. " +
          `channel: ${channel.channelId}; ` +
          `signature header: ${signature ? "present" : "MISSING"}; ` +
          `per-channel or legacy secret: ${secret ? "configured" : "NOT SET"}; body bytes: ${raw.length}`,
      );
      return Response.json({ ok: false, error: "Invalid signature" }, { status: 401 });
    }
    const scopeConsistent = consistentScope(payload, channel);
    if (!scopeConsistent) {
      console.warn(
        "[woztell] webhook REJECTED (403): nested scope mismatch. " +
          `channel: ${channel.channelId}; body bytes: ${raw.length}`,
      );
      return Response.json({ ok: false, error: "WOZTELL_SCOPE_MISMATCH" }, { status: 403 });
    }
    config = { channelId: channel.channelId, appId: channel.appId };
  } else {
    if (!verifyWoztellSignature(raw, signature, config.channelSecret)) {
      console.warn(
        "[woztell] webhook REJECTED (401): signature did not verify. " +
          `signature header: ${signature ? "present" : "MISSING"}; ` +
          `WOZTELL_CHANNEL_SECRET: ${config.channelSecret ? "configured" : "NOT SET"}; body bytes: ${raw.length}`,
      );
      return Response.json({ ok: false, error: "Invalid signature" }, { status: 401 });
    }
    const parsed = parseJsonPayload(raw);
    if (!parsed) return Response.json({ ok: false, error: "INVALID_JSON" }, { status: 400 });
    payload = parsed;
    event = normalizeWoztellEvent(payload);
    const scopeConsistent = consistentScope(payload, config);
    if (
      !scopeConsistent ||
      (config.channelId && event.channelId !== config.channelId) ||
      (config.appId && event.appId !== config.appId)
    ) {
      // Without this line a scope mismatch is invisible: the provider keeps retrying,
      // no receipt is stored, and the inbox simply goes quiet. Ids and sizes only, never
      // message content.
      console.warn(
        "[woztell] webhook REJECTED (403): scope mismatch. " +
          `consistent: ${scopeConsistent}; ` +
          `event channelId: ${event.channelId ?? "MISSING"}; ` +
          `expected channelId: ${config.channelId ?? "NOT SET"}; ` +
          `event appId: ${event.appId ?? "MISSING"}; ` +
          `expected appId: ${config.appId ?? "NOT SET"}; body bytes: ${raw.length}`,
      );
      return Response.json({ ok: false, error: "WOZTELL_SCOPE_MISMATCH" }, { status: 403 });
    }
  }

  // Injected ingest is used by existing isolated contract tests. The production
  // path always commits a minimum receipt before optional transcript/workflow work.
  const store = deps.storeReceipt ?? (deps.ingest ? null : storeInboundReceipt);
  if (store && (!config.channelId || !config.appId))
    return Response.json(
      { ok: false, error: "WA_RECEIPT_SCOPE_CONFIGURATION_REQUIRED" },
      { status: 503 },
    );
  let receipt: ReceiptResult | null = null;
  let receiptId: string | null = null;
  let captureMode: ReturnType<typeof enquiryMode> | undefined;
  const receivedAt = new Date();
  const classified = classifyWoztellEvent(payload, { now: receivedAt });
  if (store) {
    const activationId = process.env.EP_WA_ACTIVATION_ID;
    try {
      captureMode = enquiryMode();
      receipt = await store({
        tenantKey: `woztell:${config.appId}`,
        appId: config.appId!,
        channelId: config.channelId!,
        event,
        eventKind: classified.kind,
        providerEventId: typeof payload.eventId === "string" ? payload.eventId : null,
        providerOccurredAt: classified.occurredAt,
        origin: "live_webhook",
        bodyDigest: createHash("sha256").update(raw).digest("hex"),
        receivedAt,
        capture: {
          mode: captureMode,
          activationId:
            activationId &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              activationId,
            )
              ? activationId
              : null,
          effectsEligible: false,
        },
      });
      receiptId = receipt.receiptId;
    } catch {
      return Response.json({ ok: false, error: "WA_RECEIPT_STORE_UNAVAILABLE" }, { status: 503 });
    }
  }
  if (receipt?.blockReason === "REVIEW_REQUIRED")
    return Response.json({
      ok: true,
      receiptId,
      projection: "review_required",
      skipped: "sender-identity-unresolved",
    });
  if (receipt?.disposition === "duplicate" && receipt.projectionState === "projected")
    return Response.json({ ok: true, skipped: "duplicate" });
  const projectionEvent = receipt
    ? eventForReceiptProjection(
        event,
        receipt.receiptId,
        classified.kind,
        receipt.identityKey ?? null,
      )
    : event;
  const mark = deps.markReceipt ?? markInboundReceipt;
  async function finish(state: "projected" | "blocked_schema" | "failed", reason: string | null) {
    if (!receiptId) return;
    try {
      await mark(receiptId, state, reason);
    } catch {
      // The committed receipt stays pending and is eligible for the bounded repair scan.
      console.error("[woztell] WA_RECEIPT_PROJECTION_STATUS_PENDING");
    }
  }
  try {
    const outcome = await (deps.ingest ?? ingestWoztellEvent)(
      projectionEvent,
      "live_webhook",
      undefined,
      {
        signedEvent: true,
        mode: captureMode,
        ...(receiptId ? { receiptContext: { receiptId } } : {}),
      },
    );
    if (isEnquiryInfoReviewOutcome(outcome)) {
      await finish("failed", "REVIEW_REQUIRED");
      return Response.json({
        ok: true,
        receiptId,
        projection: "review_required",
        skipped: outcome.skipped,
      });
    }
    await finish("projected", null);
    return Response.json(outcome.skipped ? { ok: true, skipped: outcome.skipped } : { ok: true });
  } catch (error) {
    if (!receiptId) {
      if (error instanceof Error && error.message === "WA_ENQUIRY_SCHEMA_REQUIRED")
        return Response.json({ ok: false, error: error.message }, { status: 503 });
      throw error;
    }
    const schemaBlocked = error instanceof Error && error.message === "WA_ENQUIRY_SCHEMA_REQUIRED";
    await finish(
      schemaBlocked ? "blocked_schema" : "failed",
      schemaBlocked ? "WA_ENQUIRY_SCHEMA_REQUIRED" : "PROJECTION_FAILED",
    );
    if (!deps.ingest) wakeAfterCommit("service");
    return Response.json({
      ok: true,
      receiptId,
      projection: schemaBlocked ? "blocked_schema" : "failed",
    });
  }
}
