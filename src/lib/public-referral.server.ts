import "@tanstack/react-start/server-only";
import { getRequest, setCookie } from "@tanstack/react-start/server";

import type { NeonPublicAgentProfile } from "./neon/public-data.types";
import {
  PUBLIC_REFERRAL_COOKIE,
  publicReferralCookieOptions,
  publicReferralTarget,
  resolvePublicReferralIdentity,
} from "./public-referral-cookie.js";

type QueryRows = (statement: string, params?: unknown[]) => Promise<unknown[]>;

export type PublicReferralEntry = {
  agentStaffId: string;
  entityType: "listing" | "shortlist" | "agent_hub";
  listingNo: string | null;
};

export type PublicReferralResolution = {
  profile: NeonPublicAgentProfile | null;
  preview: boolean;
  entry: PublicReferralEntry | null;
};

function isMissingTelemetryTable(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "");
  return (
    code === "42P01" ||
    code === "42703" ||
    (message.includes("share_referral_events") && message.includes("does not exist")) ||
    message.includes("tracking_version")
  );
}

async function lookupPublicProfile(key: string): Promise<NeonPublicAgentProfile | null> {
  const { fetchPublicAgentProfileForShare } = await import("./neon/public-data.server");
  return fetchPublicAgentProfileForShare({ key });
}

/**
 * Resolve the visitor's current Sales from a fresh personal link or their
 * 30-day cookie. Only a validated customer link writes the cookie. Staff
 * preview and loader preloads never write it. Link-open telemetry is recorded
 * later by the browser, not by this GET.
 */
export async function resolvePublicReferralProfileServer(input: {
  requested?: unknown;
  preview?: unknown;
  preload?: unknown;
  pathname?: unknown;
  cookieHeader?: string | null;
  requestUrl?: string;
  lookup?: (key: string) => Promise<NeonPublicAgentProfile | null>;
  query?: QueryRows;
  writeCookie?: typeof setCookie;
}): Promise<PublicReferralResolution> {
  const request = input.cookieHeader === undefined ? getRequest() : null;
  const cookieHeader = input.cookieHeader ?? request?.headers.get("cookie") ?? "";
  const requestUrl = input.requestUrl ?? request?.url ?? "http://127.0.0.1/";
  const identity = await resolvePublicReferralIdentity({
    requested: input.requested,
    cookieHeader,
    lookup: input.lookup ?? lookupPublicProfile,
    preview: input.preview,
  });

  const preload = input.preload === true;
  if (identity.persistKey && !preload) {
    (input.writeCookie ?? setCookie)(
      PUBLIC_REFERRAL_COOKIE,
      identity.persistKey,
      publicReferralCookieOptions(requestUrl),
    );
  }
  const target = publicReferralTarget(input.pathname);
  const entry =
    identity.openedViaRequested && identity.profile && !identity.preview && !preload
      ? {
          agentStaffId: identity.profile.id,
          entityType: target.entityType,
          listingNo: target.listingNo,
        }
      : null;
  return { profile: identity.profile, preview: identity.preview, entry };
}

const REFERRAL_EVENT_INSERT = `INSERT INTO share_referral_events(
  agent_staff_id, event_type, entity_type, listing_no, tracking_version
)
SELECT s.id, $2, $3, $4, 2
FROM staff_users s
WHERE s.id = $1::uuid
  AND s.active = true
  AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
RETURNING id`;

async function insertReferralEvent(
  input: {
    agentStaffId: string;
    eventType: "link_open" | "whatsapp_click" | "phone_click";
    entityType: "listing" | "shortlist" | "agent_hub";
    listingNo: string | null;
  },
  injectedQuery?: QueryRows,
): Promise<{ recorded: boolean; available: boolean }> {
  const query = injectedQuery ?? ((await import("./neon/db.server")).queryRows as QueryRows);
  try {
    const rows = await query(REFERRAL_EVENT_INSERT, [
      input.agentStaffId,
      input.eventType,
      input.entityType,
      input.listingNo,
    ]);
    return { recorded: rows.length > 0, available: true };
  } catch (error) {
    if (isMissingTelemetryTable(error)) return { recorded: false, available: false };
    throw error;
  }
}

/** Browser-session open after a real page load. GET resolution never writes this. */
export async function recordPublicReferralOpenServer(
  input: {
    agentStaffId: string;
    entityType: "listing" | "shortlist" | "agent_hub";
    listingNo: string | null;
  },
  injectedQuery?: QueryRows,
): Promise<{ recorded: boolean; available: boolean }> {
  return insertReferralEvent({ ...input, eventType: "link_open" }, injectedQuery);
}

/**
 * Anonymous contact CTA telemetry from a visitor who has a referred Sales.
 * The database is the source of truth for whether that Sales is publishable;
 * forged or inactive ids insert nothing. No visitor identifiers are accepted.
 */
export async function recordPublicReferralClickServer(
  input: {
    agentStaffId: string;
    eventType: "whatsapp_click" | "phone_click";
    entityType: "listing" | "shortlist" | "agent_hub";
    listingNo: string | null;
  },
  injectedQuery?: QueryRows,
): Promise<{ recorded: boolean; available: boolean }> {
  return insertReferralEvent(input, injectedQuery);
}
