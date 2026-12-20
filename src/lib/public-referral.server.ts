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

function isMissingTelemetryTable(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "");
  return (
    code === "42P01" ||
    (message.includes("share_referral_events") && message.includes("does not exist"))
  );
}

async function lookupPublicProfile(key: string): Promise<NeonPublicAgentProfile | null> {
  const { fetchPublicAgentProfileForShare } = await import("./neon/public-data.server");
  return fetchPublicAgentProfileForShare({ key });
}

/**
 * Resolve the visitor's current Sales from a fresh personal link or their
 * 30-day cookie. Only a validated link writes the cookie; a different valid
 * Sales replaces the saved identity, while an invalid/stale link leaves it
 * alone. Aggregate link-open telemetry never blocks the public page.
 */
export async function resolvePublicReferralProfileServer(input: {
  requested?: unknown;
  pathname?: unknown;
  cookieHeader?: string | null;
  requestUrl?: string;
  lookup?: (key: string) => Promise<NeonPublicAgentProfile | null>;
  query?: QueryRows;
  writeCookie?: typeof setCookie;
}): Promise<NeonPublicAgentProfile | null> {
  const request = input.cookieHeader === undefined ? getRequest() : null;
  const cookieHeader = input.cookieHeader ?? request?.headers.get("cookie") ?? "";
  const requestUrl = input.requestUrl ?? request?.url ?? "http://127.0.0.1/";
  const identity = await resolvePublicReferralIdentity({
    requested: input.requested,
    cookieHeader,
    lookup: input.lookup ?? lookupPublicProfile,
  });

  if (identity.persistKey) {
    (input.writeCookie ?? setCookie)(
      PUBLIC_REFERRAL_COOKIE,
      identity.persistKey,
      publicReferralCookieOptions(requestUrl),
    );
  }
  if (identity.openedViaRequested && identity.profile) {
    const target = publicReferralTarget(input.pathname);
    const query = input.query ?? ((await import("./neon/db.server")).queryRows as QueryRows);
    try {
      await query(
        `INSERT INTO share_referral_events(agent_staff_id, event_type, entity_type, listing_no)
         VALUES ($1::uuid, 'link_open', $2, $3)`,
        [identity.profile.id, target.entityType, target.listingNo],
      );
    } catch (error) {
      if (!isMissingTelemetryTable(error)) {
        console.warn("PUBLIC_REFERRAL_OPEN_RECORD_FAILED", {
          code:
            typeof (error as { code?: unknown })?.code === "string"
              ? (error as { code: string }).code
              : "unknown",
        });
      }
    }
  }
  return identity.profile;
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
  const query = injectedQuery ?? ((await import("./neon/db.server")).queryRows as QueryRows);
  try {
    const rows = await query(
      `INSERT INTO share_referral_events(agent_staff_id, event_type, entity_type, listing_no)
       SELECT s.id, $2, $3, $4
       FROM staff_users s
       WHERE s.id = $1::uuid
         AND s.active = true
         AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
       RETURNING id`,
      [input.agentStaffId, input.eventType, input.entityType, input.listingNo],
    );
    return { recorded: rows.length > 0, available: true };
  } catch (error) {
    if (isMissingTelemetryTable(error)) return { recorded: false, available: false };
    throw error;
  }
}
