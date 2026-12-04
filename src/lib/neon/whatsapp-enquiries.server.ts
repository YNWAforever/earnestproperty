import "@tanstack/react-start/server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  dateOrNull,
  queryRows,
  transactionRows,
  type DbRow,
  type TransactionStatement,
} from "./db.server.ts";
import type { StaffAccess } from "./auth.server.ts";
import type { TrackingLinkInput, TrackingLink } from "./whatsapp-enquiries.types.ts";
import {
  mintReference,
  shouldMintReference,
  companyWhatsappHref,
} from "../whatsapp-enquiries/links.ts";
import {
  resolvePublicWaAction,
  resolveWebsiteActions,
  type PublicWaOffer,
} from "../whatsapp-enquiries/public-context.ts";
import { websiteCandidateLateral } from "./whatsapp-coverage-query.mjs";
import {
  CURRENT_PUBLIC_OFFERING_ORDER,
  currentPublicOfferingOrder,
} from "./public-listing-query.js";
import {
  classifyTrackingGaps,
  trackingGapLogEntries,
  unprovisionedLogDue,
} from "../whatsapp-enquiries/tracking-gap-log.mjs";
import {
  redirectBucketKey,
  redirectCapacity,
  redirectCapacityDecision,
  maybePruneRedirectBuckets,
} from "../whatsapp-enquiries/redirect-capacity.ts";
import { whatsappPhoneProblem } from "../../config/whatsapp-phone.js";
import {
  companyChannelId,
  companyPhone as configuredCompanyPhone,
  trackedLinksEnabled,
} from "../whatsapp-enquiries/wa-config.server.ts";
import {
  defaultLinkChannel,
  enabledChannel,
  multiChannelEnabled,
  usableWaPhone,
} from "../whatsapp-enquiries/channels.ts";
import { listWhatsappChannels } from "./whatsapp-channels.server.ts";
const fields = `l.id,l.code,v.*,l.created_at`;
export function companyChannel() {
  const channel = companyChannelId();
  if (!channel || channel.length > 160) throw new Error("WA_COMPANY_CHANNEL_REQUIRED");
  return channel;
}
/**
 * The channel a new link belongs to. With the registry live the admin's choice wins, defaulting to
 * the link-default channel; without it every link stays on the legacy company channel.
 */
export async function resolveLinkChannelId(
  channelId: string | null | undefined,
  query = queryRows,
): Promise<string> {
  if (!multiChannelEnabled()) return companyChannel();
  const channels = await listWhatsappChannels(query);
  if (!channelId) return defaultLinkChannel(channels)?.channelId ?? companyChannel();
  const channel = enabledChannel(channels, channelId);
  if (!channel) throw new Error("WA_LINK_CHANNEL_UNAVAILABLE");
  return channel.channelId;
}
export function trackingEnabled() {
  return trackedLinksEnabled();
}
const GENERAL_ENQUIRY_TEXT = "您好，我想向晉誠地產查詢。樓盤供應請向職員確認。";
/**
 * The one strict validity check for a company WhatsApp number taken from env:
 * bare digits /^[1-9]\d{7,14}$/ AND whatsappPhoneProblem(value) === null (rejects the
 * .env.example placeholder, branch landlines and repeated digits). Returns the phone
 * or null. Never throws. Callers pass env values only, never link, request or DB data.
 */
export function usableCompanyPhone(value: unknown): string | null {
  try {
    return typeof value === "string" &&
      /^[1-9]\d{7,14}$/.test(value) &&
      whatsappPhoneProblem(value) === null
      ? value
      : null;
  } catch {
    return null;
  }
}
/**
 * The only place a fallback WhatsApp target is chosen. Reads env only:
 * companyPhone() (EP_WA_COMPANY_PHONE while set, else VITE_CONTACT_WHATSAPP_PHONE) if valid,
 * else VITE_CONTACT_WHATSAPP_PHONE if valid, else "/contact".
 * Valid = /^[1-9]\d{7,14}$/ AND whatsappPhoneProblem(value) === null. Never throws.
 * Never derives a number from the link, the request or the database: a fallback must
 * never open a chat with anyone but the company.
 */
export function companyFallbackLocation(
  env: Record<string, string | undefined> = process.env,
): string {
  try {
    for (const candidate of [configuredCompanyPhone(env ?? {}), env?.VITE_CONTACT_WHATSAPP_PHONE]) {
      const phone = usableCompanyPhone(candidate);
      if (phone) return companyWhatsappHref(phone, GENERAL_ENQUIRY_TEXT);
    }
  } catch {
    // Fall through: /contact is always safe.
  }
  return "/contact";
}
const noStoreHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};
function admin(actor: StaffAccess) {
  if (!actor.roles.some((r) => r === "admin" || r === "manager"))
    throw new Response("Forbidden", { status: 403 });
}
export function linkDto(row: DbRow): TrackingLink {
  return {
    id: String(row.id),
    referenceMappingId: row.reference_mapping_id ? String(row.reference_mapping_id) : null,
    code: String(row.code),
    version: Number(row.version),
    channelId: String(row.channel_id),
    placementSource: row.placement_source as TrackingLink["placementSource"],
    entryPointType: row.entry_point_type as TrackingLink["entryPointType"],
    publicListingNo: row.public_listing_no as string | null,
    propertyId: row.property_id as string | null,
    dealType: row.deal_type as TrackingLink["dealType"],
    requestedStaffId: row.requested_staff_id as string | null,
    branchId: row.branch_id as string | null,
    externalListingId: row.external_listing_id as string | null,
    videoId: row.video_id as string | null,
    placementVerifiedAt: dateOrNull(row.placement_verified_at),
    placementVerified: Boolean(row.placement_verified_at),
    enabled: row.enabled === true,
    createdAt: String(row.created_at),
  };
}
export async function listTrackingLinks(actor: StaffAccess) {
  admin(actor);
  return (
    await queryRows(
      `SELECT ${fields} FROM whatsapp_tracking_links l JOIN whatsapp_tracking_link_versions v ON v.link_id=l.id AND v.version=l.current_version ORDER BY l.created_at DESC LIMIT 500`,
    )
  ).map(linkDto);
}
/** Same current-offer ordering as public detail; never substitutes a different source row. */
export const currentOfferSql = `SELECT p.id,p.title_zh,p.agent_id FROM properties p JOIN property_public_members m ON m.property_id=p.id WHERE p.id=$1::uuid AND m.public_listing_no=$2 AND p.deal_type::text=$3 AND p.status::text='active' AND p.id=(SELECT x.id FROM property_public_members pm JOIN properties x ON x.id=pm.property_id WHERE pm.public_listing_no=$2 AND x.deal_type::text=$3 ORDER BY ${currentPublicOfferingOrder("x")} LIMIT 1)`;
async function validateLink(input: TrackingLinkInput, query = queryRows) {
  if (input.referenceMappingId) {
    const [ref] = await query(
      "SELECT staff_id FROM staff_external_references WHERE id=$1::uuid AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()) AND verified_at<=now()",
      [input.referenceMappingId],
    );
    if (!ref || (input.requestedStaffId && input.requestedStaffId !== ref.staff_id))
      throw new Error("STAFF_REFERENCE_CONFLICT_OR_EXPIRED");
  }
  if (
    Boolean(input.propertyId) !== Boolean(input.publicListingNo) ||
    Boolean(input.propertyId) !== Boolean(input.dealType)
  )
    throw new Error("WA_LINK_OFFER_CONTEXT_REQUIRED");
  if (
    input.enabled &&
    input.propertyId &&
    !(await query(currentOfferSql, [input.propertyId, input.publicListingNo, input.dealType]))
      .length
  )
    throw new Error("WA_LINK_PUBLIC_OFFER_UNAVAILABLE");
  if (
    input.enabled &&
    input.requestedStaffId &&
    !(
      await query("SELECT id FROM staff_users WHERE id=$1::uuid AND active=true", [
        input.requestedStaffId,
      ])
    ).length
  )
    throw new Error("WA_LINK_STAFF_UNAVAILABLE");
}
function versionStatement(
  id: string,
  version: number,
  input: TrackingLinkInput,
  actor: StaffAccess,
  channel: string,
  verifiedAt?: string | null,
): TransactionStatement {
  const statement: TransactionStatement = {
    statement: `INSERT INTO whatsapp_tracking_link_versions(link_id,version,channel_id,placement_source,entry_point_type,public_listing_no,property_id,deal_type,requested_staff_id,branch_id,external_listing_id,video_id,enabled,created_by,placement_verified_at) SELECT $1::uuid,$2,$3,$4,$5,$6,$7::uuid,$8,$9::uuid,$10,$11,$12,$13,$14::uuid,$15::timestamptz WHERE EXISTS(SELECT 1 FROM whatsapp_tracking_links WHERE id=$1::uuid AND current_version=$2) RETURNING *`,
    params: [
      id,
      version,
      channel,
      input.placementSource,
      input.entryPointType,
      input.publicListingNo ?? null,
      input.propertyId ?? null,
      input.dealType ?? null,
      input.requestedStaffId ?? null,
      input.branchId ?? null,
      input.externalListingId ?? null,
      input.videoId ?? null,
      input.enabled,
      actor.staffId,
      verifiedAt === undefined
        ? input.placementVerified
          ? new Date().toISOString()
          : null
        : verifiedAt,
    ],
  };
  if (input.referenceMappingId) {
    statement.statement = statement.statement
      .replace("placement_verified_at)", "placement_verified_at,reference_mapping_id)")
      .replace("$15::timestamptz WHERE", "$15::timestamptz,$16::uuid WHERE");
    statement.params!.push(input.referenceMappingId);
  }
  return statement;
}
export async function saveTrackingLink(
  input: TrackingLinkInput & { id?: string; expectedVersion?: number },
  actor: StaffAccess,
  dependencies = { query: queryRows, transaction: transactionRows },
) {
  const { query, transaction } = dependencies;
  admin(actor);
  if (input.id && !input.expectedVersion) throw new Error("WA_LINK_VERSION_REQUIRED");
  if (input.enabled || !input.id) await validateLink(input, query);
  const previous =
    input.id && !input.enabled
      ? (
          await query(
            "SELECT v.* FROM whatsapp_tracking_link_versions v JOIN whatsapp_tracking_links l ON l.id=v.link_id AND l.current_version=v.version WHERE v.link_id=$1::uuid AND v.version=$2",
            [input.id, input.expectedVersion],
          )
        )[0]
      : null;
  if (input.id && !input.enabled && !previous) throw new Error("WA_LINK_VERSION_CONFLICT");
  // Disable copies the prior immutable identity. The caller may omit or alter stale
  // offer/reference fields; neither can prevent an authorized shutdown.
  const effectiveInput: TrackingLinkInput = previous
    ? {
        referenceMappingId: previous.reference_mapping_id as string | null,
        placementSource: previous.placement_source as TrackingLinkInput["placementSource"],
        entryPointType: previous.entry_point_type as TrackingLinkInput["entryPointType"],
        publicListingNo: previous.public_listing_no as string | null,
        propertyId: previous.property_id as string | null,
        dealType: previous.deal_type as TrackingLinkInput["dealType"],
        requestedStaffId: previous.requested_staff_id as string | null,
        branchId: previous.branch_id as string | null,
        externalListingId: previous.external_listing_id as string | null,
        videoId: previous.video_id as string | null,
        placementVerified: Boolean(previous.placement_verified_at),
        enabled: false,
      }
    : input;
  const channel = previous
      ? String(previous.channel_id)
      : await resolveLinkChannelId(input.channelId),
    id = input.id ?? randomUUID(),
    version = input.id ? (input.expectedVersion ?? 0) + 1 : 1;
  const first: TransactionStatement = input.id
    ? {
        statement:
          "UPDATE whatsapp_tracking_links SET current_version=current_version+1 WHERE id=$1::uuid AND current_version=$2 RETURNING id",
        params: [id, input.expectedVersion],
      }
    : {
        statement:
          "INSERT INTO whatsapp_tracking_links(id,code,created_by) VALUES($1::uuid,$2,$3::uuid) RETURNING id",
        params: [id, mintReference(), actor.staffId],
      };
  // The immutable version is inserted only when the optimistic update succeeded. Lock/read current version in one CTE.
  const result = await transaction([
    first,
    versionStatement(id, version, effectiveInput, actor, channel),
  ]);
  if (!result[0].length) throw new Error("WA_LINK_VERSION_CONFLICT");
  const [row] = await query(
    `SELECT ${fields} FROM whatsapp_tracking_links l JOIN whatsapp_tracking_link_versions v ON v.link_id=l.id WHERE l.id=$1::uuid AND v.version=$2`,
    [id, version],
  );
  return linkDto(row);
}
export async function provisionTrackingLinks(inputs: TrackingLinkInput[], actor: StaffAccess) {
  admin(actor);
  if (inputs.length < 1 || inputs.length > 50) throw new Error("WA_LINK_BATCH_LIMIT");
  for (const input of inputs) await validateLink(input);
  const ids = inputs.map(() => randomUUID());
  const channels: string[] = [];
  for (const input of inputs) channels.push(await resolveLinkChannelId(input.channelId));
  const statements = inputs.flatMap((input, i) => [
    {
      statement:
        "INSERT INTO whatsapp_tracking_links(id,code,created_by) VALUES($1::uuid,$2,$3::uuid)",
      params: [ids[i], mintReference(), actor.staffId],
    },
    versionStatement(ids[i], 1, input, actor, channels[i]),
  ]);
  await transactionRows(statements);
  return (
    await queryRows(
      `SELECT ${fields} FROM whatsapp_tracking_links l JOIN whatsapp_tracking_link_versions v ON v.link_id=l.id AND v.version=l.current_version WHERE l.id=ANY($1::uuid[])`,
      [ids],
    )
  ).map(linkDto);
}
export async function resolveTrackingLinks(
  offers: (Omit<PublicWaOffer, "title"> & { title?: string })[],
  query = queryRows,
) {
  const enabled = trackingEnabled();
  const companyPhone = configuredCompanyPhone();
  const fallbackHref = enabled
    ? companyPhone
      ? companyWhatsappHref(companyPhone, "您好，我想向晉誠地產查詢。")
      : "/contact"
    : null;
  if (!enabled)
    return { enabled, fallbackHref, ...resolveWebsiteActions(offers, [], companyPhone) };
  const channel = companyChannel();
  // One batch read. Only an exact current, verified website:primary sales link is usable.
  const rows = await query(
    `WITH wanted AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb)
         AS x("propertyId" uuid,"publicListingNo" text,"dealType" text)
     ), ranked AS (
       SELECT p.id,m.public_listing_no,p.deal_type,p.status,
         row_number() OVER(
           PARTITION BY m.public_listing_no,p.deal_type
           ORDER BY ${CURRENT_PUBLIC_OFFERING_ORDER}
         ) rn
       FROM properties p JOIN property_public_members m ON m.property_id=p.id
       WHERE m.public_listing_no IN(SELECT "publicListingNo" FROM wanted)
     )
     SELECT w."propertyId",site.candidate_count AS "candidateCount",site.code
     FROM wanted w JOIN ranked p ON p.id=w."propertyId"
       AND p.public_listing_no=w."publicListingNo"
       AND p.deal_type::text=w."dealType" AND p.rn=1 AND p.status::text='active'
     ${websiteCandidateLateral("p.id", "p.public_listing_no", "p.deal_type::text", "$2")}`,
    [JSON.stringify(offers), channel],
  );
  const candidates = rows.map((row) => ({
    propertyId: String(row.propertyId),
    candidateCount: Number(row.candidateCount ?? 0),
    code: row.code ? String(row.code) : null,
  }));
  const resolved = resolveWebsiteActions(offers, candidates, companyPhone);
  logTrackingCoverage(candidates);
  return { enabled, fallbackHref, ...resolved };
}

/**
 * Coverage logging for the listings on one page.
 *
 * "No listing has a link" is a configuration state (tracking was never
 * provisioned) and is logged at most once per instance per interval. "Some
 * listings have a link and some do not" is a regression and is always logged.
 * The previous code treated both as the same per-request warning, which at
 * production traffic buried real errors behind ~one line per property page view.
 */
let lastUnprovisionedTrackingLogAt = 0;
function logTrackingCoverage(
  candidates: ReadonlyArray<{ propertyId: string; candidateCount: number }>,
) {
  for (const entry of trackingGapLogEntries(classifyTrackingGaps(candidates))) {
    const now = Date.now();
    if (entry.throttled && !unprovisionedLogDue(now, lastUnprovisionedTrackingLogAt)) continue;
    if (entry.throttled) lastUnprovisionedTrackingLogAt = now;
    console.warn(entry.code, JSON.stringify(entry.payload));
  }
}

type TrackedRedirectStage = "config" | "rate" | "link" | "offer" | "phone" | "alias" | "open";
/** Never throws. Any error → 302 companyFallbackLocation() + X-WA-Tracking: untracked + one log line. */
export async function trackedRedirect(
  request: Request,
  code: string,
  query = queryRows,
): Promise<Response> {
  const progress: { stage: TrackedRedirectStage } = { stage: "config" };
  try {
    return await trackedRedirectOrThrow(request, code, query, progress);
  } catch (error) {
    try {
      return trackedRedirectFallback(error, progress.stage);
    } catch {
      // Last resort so "never throws" holds unconditionally (e.g. the log sink throws).
      return new Response(null, { status: 302, headers: { Location: "/contact" } });
    }
  }
}
function trackedRedirectFallback(error: unknown, stage: TrackedRedirectStage): Response {
  // Logs the stage and a fixed reason only: never the code, URL, phone or error text.
  const reason =
    error instanceof Error && error.message === "WA_COMPANY_CHANNEL_REQUIRED"
      ? "company_channel_missing"
      : error instanceof Error && error.message === "WA_COMPANY_PHONE_REQUIRED"
        ? "company_phone_invalid"
        : "unexpected";
  const name = error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : "Error";
  console.error("WA_TRACKED_REDIRECT_FALLBACK", JSON.stringify({ reason, stage, errorName: name }));
  return new Response(null, {
    status: 302,
    headers: {
      ...noStoreHeaders,
      Location: companyFallbackLocation(),
      "X-WA-Tracking": "untracked",
    },
  });
}
async function trackedRedirectOrThrow(
  request: Request,
  code: string,
  query: typeof queryRows,
  progress: { stage: TrackedRedirectStage },
) {
  const headers = noStoreHeaders;
  const fallback = () =>
    new Response(null, {
      status: 302,
      headers: { ...headers, Location: companyFallbackLocation() },
    });
  if (!shouldMintReference(request)) return new Response(null, { status: 204, headers });
  if (!trackingEnabled() || !/^[A-Za-z0-9_-]{16,64}$/.test(code)) return fallback();
  progress.stage = "config";
  const multi = multiChannelEnabled();
  // Legacy mode keeps the single-channel gate. With the registry live a link resolves by its code
  // alone and uses the number of the channel it was issued for.
  const channel = multi ? null : companyChannel();
  // Fixed-size global shards bound arbitrary-code traffic without one hot row.
  // Per-link buckets are created only after a registered enabled link is found.
  progress.stage = "rate";
  const capacity = redirectCapacity();
  const rateSql =
    "INSERT INTO whatsapp_link_rate_buckets(bucket_key,window_start,request_count) VALUES($1,date_trunc('minute',now()),1) ON CONFLICT(bucket_key) DO UPDATE SET window_start=date_trunc('minute',now()),request_count=CASE WHEN whatsapp_link_rate_buckets.window_start=date_trunc('minute',now()) THEN whatsapp_link_rate_buckets.request_count+1 ELSE 1 END RETURNING request_count";
  const globalKey = redirectBucketKey("global", code, capacity.globalShards);
  const [globalRate] = await query(rateSql, [globalKey]);
  await maybePruneRedirectBuckets((sql) => query(sql), Number(globalRate.request_count));
  if (
    redirectCapacityDecision(Number(globalRate.request_count), null, capacity) === "global_limited"
  )
    return new Response("請稍後再試，或聯絡公司總台。", {
      status: 429,
      headers: { ...headers, "Retry-After": "60", "X-WA-Tracking": "untracked" },
    });
  progress.stage = "link";
  const [row] = await query(
    multi
      ? `SELECT ${fields} FROM whatsapp_tracking_links l JOIN whatsapp_tracking_link_versions v ON v.link_id=l.id AND v.version=l.current_version WHERE l.code=$1 AND v.enabled`
      : `SELECT ${fields} FROM whatsapp_tracking_links l JOIN whatsapp_tracking_link_versions v ON v.link_id=l.id AND v.version=l.current_version WHERE l.code=$1 AND v.enabled AND v.channel_id=$2`,
    multi ? [code] : [code, channel],
  );
  if (!row) return fallback();
  const linkChannel = multi
    ? enabledChannel(await listWhatsappChannels(query), String(row.channel_id))
    : null;
  if (multi && !linkChannel) return fallback();
  let title = "";
  let propertyResponsibleStaffIdAtIntake: string | null = null;
  if (row.property_id) {
    progress.stage = "offer";
    const [offer] = await query(currentOfferSql, [
      row.property_id,
      row.public_listing_no,
      row.deal_type,
    ]);
    if (!offer) return fallback();
    title = String(offer.title_zh).slice(0, 160);
    propertyResponsibleStaffIdAtIntake = offer.agent_id ? String(offer.agent_id) : null;
  }
  progress.stage = "rate";
  const [linkRate] = await query(rateSql, [redirectBucketKey("registered", String(row.id))]);
  if (
    redirectCapacityDecision(
      Number(globalRate.request_count),
      Number(linkRate.request_count),
      capacity,
    ) === "link_limited"
  ) {
    // Same strict check as the fallback: an invalid company phone (placeholder,
    // landline, spaced/+ form) never becomes a wa.me target here.
    const limitedPhone = usableCompanyPhone(configuredCompanyPhone());
    const location =
      row.property_id && limitedPhone
        ? resolvePublicWaAction(
            {
              propertyId: String(row.property_id ?? ""),
              publicListingNo: String(row.public_listing_no ?? ""),
              dealType: row.deal_type === "rent" ? "rent" : "sale",
              title,
            },
            null,
            limitedPhone,
          ).href
        : companyFallbackLocation();
    console.warn("WA_REDIRECT_LINK_LIMITED", JSON.stringify({ linkId: String(row.id) }));
    return new Response(null, {
      status: 302,
      headers: { ...headers, Location: location, "X-WA-Tracking": "untracked" },
    });
  }
  progress.stage = "phone";
  // Strict check before the open INSERT: an invalid company phone throws, so the
  // wrapper's catch sends the customer to companyFallbackLocation() with no orphan open.
  const phone = multi
    ? linkChannel!.waPhone
      ? usableWaPhone(linkChannel!.waPhone)
      : linkChannel!.isPrimary
        ? usableCompanyPhone(configuredCompanyPhone())
        : null
    : usableCompanyPhone(configuredCompanyPhone());
  if (!phone) throw new Error("WA_COMPANY_PHONE_REQUIRED");
  const reference = mintReference(),
    snapshot = { ...linkDto(row), propertyResponsibleStaffIdAtIntake };
  let aliasContext = {};
  progress.stage = "alias";
  if (snapshot.referenceMappingId) {
    const [ref] = await query(
      "SELECT namespace,external_reference,staff_id,mapping_version FROM staff_external_references WHERE id=$1::uuid AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()) AND verified_at<=now()",
      [snapshot.referenceMappingId],
    );
    if (!ref || (snapshot.requestedStaffId && snapshot.requestedStaffId !== ref.staff_id))
      return fallback();
    aliasContext = {
      referenceNamespace: ref.namespace,
      incomingStaffReference: ref.external_reference,
      referenceMappingVersion: ref.mapping_version,
    };
  }
  progress.stage = "open";
  await query(
    `INSERT INTO whatsapp_link_opens(reference_hash,link_id,link_version,channel_id,context_snapshot) VALUES($1,$2::uuid,$3,$4,$5::jsonb)`,
    [
      createHash("sha256").update(reference).digest("hex"),
      row.id,
      row.version,
      multi ? linkChannel!.channelId : channel,
      JSON.stringify({ ...snapshot, ...aliasContext }),
    ],
  );
  const text = title
    ? `您好，我想查詢${row.deal_type === "rent" ? "租盤" : "售盤"}：${title}（${row.public_listing_no}）。\nEPWA:${reference}`
    : `您好，我想向晉誠地產查詢。\nEPWA:${reference}`;
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: companyWhatsappHref(phone, text) },
  });
}

/** Authenticated administration only; selection remains revalidated when saving. */
export async function searchLinkOffers(q: string) {
  const rows = await queryRows(
    `WITH ranked AS (
 SELECT p.id,p.title_zh,p.deal_type,p.status,p.price,p.rent,p.agent_id,m.public_listing_no,row_number() OVER(PARTITION BY m.public_listing_no,p.deal_type ORDER BY ${CURRENT_PUBLIC_OFFERING_ORDER}) rn
 FROM properties p JOIN property_public_members m ON m.property_id=p.id
 ) SELECT r.id,r.title_zh,r.deal_type,r.public_listing_no,r.price,r.rent,r.agent_id,COALESCE(s.name_zh,s.name_en) AS agent_name FROM ranked r LEFT JOIN staff_users s ON s.id=r.agent_id WHERE r.rn=1 AND r.status::text='active' AND (r.public_listing_no ILIKE $1 OR r.title_zh ILIKE $1) ORDER BY r.public_listing_no,r.deal_type LIMIT 50`,
    ["%" + q.slice(0, 100) + "%"],
  );
  return rows.map((r) => ({
    propertyId: String(r.id),
    publicListingNo: String(r.public_listing_no),
    dealType: r.deal_type as "sale" | "rent",
    title: String(r.title_zh),
    price:
      r.deal_type === "sale"
        ? r.price == null
          ? null
          : Number(r.price)
        : r.rent == null
          ? null
          : Number(r.rent),
    agentId: r.agent_id ? String(r.agent_id) : null,
    agentName: r.agent_name ? String(r.agent_name) : null,
  }));
}
