import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { hasUntrustedStaffOverride } from "./staff-reference.ts";
import { extractReferences } from "./links.ts";
import { parsePortalEnquiry } from "./portal-intake.ts";
import { queryRows } from "../neon/db.server.ts";
/** Only protected transcript text is inspected. No message body is copied into attribution. */
export async function observeEpisode(eventId: string, query = queryRows) {
  const [capability] = await query(
    "SELECT to_regprocedure('wa_observe_episode(uuid,text,boolean)') IS NOT NULL available",
  );
  if (!capability?.available) return null; // staged reader remains compatible before Phase 2 migration
  const propertyFollowup = process.env.EP_WA_PROPERTY_FOLLOWUP_ENABLED === "true";
  const [event] = await query(
    `SELECT m.text${propertyFollowup ? ",wa_property_prose(m.text) AS prose" : ""} FROM whatsapp_enquiry_events e JOIN whatsapp_messages m ON m.id=e.message_id WHERE e.id=$1::uuid AND e.kind='customer_message' AND e.capture_mode IN ('observe','active')`,
    [eventId],
  );
  if (!event) return null;
  const text = String(event.text ?? "");
  const prose = propertyFollowup ? String(event.prose ?? "") : text;
  const listingMention = propertyFollowup && /(?<![A-Z0-9])[A-Z]\d{6}(?![A-Z0-9])/i.test(prose);
  const parsed = extractReferences(prose);
  const portal = parsePortalEnquiry(text);
  if (
    propertyFollowup &&
    (parsed.references.length || listingMention) &&
    !hasUntrustedStaffOverride(text)
  ) {
    const [property] = await query("SELECT wa_associate_property_event($1::uuid) inquiry_id", [
      eventId,
    ]);
    if (property?.inquiry_id) return property.inquiry_id;
  }
  const invalid =
    (listingMention && !parsed.references.length) ||
    parsed.invalid ||
    parsed.references.length > 1 ||
    portal.references.length > 0 ||
    hasUntrustedStaffOverride(String(event.text ?? ""));
  const hash =
    parsed.references.length === 1 && !invalid
      ? createHash("sha256").update(parsed.references[0]).digest("hex")
      : null;
  // Unscoped replies after a property enquiry go to transcript review. A fresh search
  // or a named area/estate can still open a general enquiry through the existing intake.
  const generalSearch =
    /[搵揾找尋搜](?:緊|吓|下)?(?:樓|屋|盤)|想(?:租|買)|租盤|買盤|售盤|其他(?:樓|屋|盤|單位)|有[冇無](?:樓|屋|盤|其他)|\b(?:looking for|want to (?:rent|buy)|other (?:listings|properties|flats|apartments))\b/iu.test(
      prose,
    );
  const unscoped = propertyFollowup && !hash && !invalid && !generalSearch;
  // A later message about the one open enquiry belongs to that conversation. When the enquiry has
  // already reached its recipients, attach the message and notify them instead of filing it for
  // review; anything ambiguous keeps the existing review path untouched.
  if (
    process.env.EP_WA_ENQUIRY_FOLLOWUP_ENABLED === "true" &&
    !hash &&
    !invalid &&
    !generalSearch
  ) {
    const [capability] = await query(
      "SELECT to_regprocedure('wa_associate_enquiry_followup(uuid)') IS NOT NULL AS available",
    );
    if (capability?.available) {
      const [followup] = await query("SELECT wa_associate_enquiry_followup($1::uuid) inquiry_id", [
        eventId,
      ]);
      if (followup?.inquiry_id) return String(followup.inquiry_id);
    }
  }
  const [result] = await query(
    unscoped
      ? `SELECT wa_observe_episode($1::uuid,$2,$3 OR (EXISTS(
          SELECT 1 FROM whatsapp_enquiry_events e JOIN whatsapp_messages m ON m.id=e.message_id
          JOIN inquiries i ON i.conversation_id=m.conversation_id AND i.source='whatsapp'
          WHERE e.id=$1 AND i.property_id IS NOT NULL AND i.status NOT IN ('closed','resolved','spam')
        ) AND NOT EXISTS (
          SELECT 1 FROM (
            SELECT unnest(ARRAY[name_zh,name_en]) AS name FROM districts
            UNION ALL SELECT unnest(ARRAY[name_zh,name_en]) FROM estates
            UNION ALL SELECT unnest(aliases) FROM enquiry_estate_routes WHERE enabled
          ) names WHERE length(trim(name))>=2 AND strpos(lower($4),lower(trim(name)))>0
        ))) inquiry_id`
      : "SELECT wa_observe_episode($1::uuid,$2,$3) inquiry_id",
    unscoped ? [eventId, hash, invalid, prose] : [eventId, hash, invalid],
  );
  return result?.inquiry_id ?? null;
}
