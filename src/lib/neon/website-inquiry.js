import { leadAlertEnqueueCte } from "./lead-alert-enqueue.js";
import { readDefaultLeadAssignee, resolveAssignedAgentId } from "./lead-default-assignee.js";
import { classifyEnquiryScope, scopeFallbackAssigneeId } from "./lead-scope.js";
import { phoneMatchSql, phoneSpellingTiebreakSql } from "../phone.js";
import { normalizeShareVia } from "../property-share.js";

/**
 * Routing projection for one enquiry, mirroring the intake statement's
 * `COALESCE`: the visitor's choice wins, then the 負責經紀 shown on the listing
 * page (a property_agents row), then the listing's own active `agent_id`, then
 * the configured default assignee (`EP_LEAD_DEFAULT_ASSIGNEE_STAFF_ID`, see
 * lead-default-assignee.js). Null means "nobody owns this lead yet", which is
 * what the statement inserts in that case.
 */
export function deriveWebsiteInquiryRouting(listing, chosenAgentId = null, options = {}) {
  const { correspondentAgentId = null, defaultAssigneeId = null } = options ?? {};
  if (!listing) {
    return {
      propertyId: null,
      assignedAgentId: resolveAssignedAgentId({ defaultAssigneeId }),
      intent: "buyer",
    };
  }

  return {
    propertyId: listing.id,
    // The visitor's choice (already validated against property_agents) wins over
    // anything the listing itself carries, so the new-lead alert reaches the
    // colleague they picked.
    assignedAgentId: resolveAssignedAgentId({
      chosenAgentId,
      correspondentAgentId,
      listingAgentId: listing.agentId,
      listingAgentActive: listing.agentActive,
      defaultAssigneeId,
    }),
    intent: listing.dealType === "rent" ? "renter" : "buyer",
  };
}

export const WEBSITE_LISTING_NO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$/;

export function isValidWebsiteListingNo(value) {
  return typeof value === "string" && WEBSITE_LISTING_NO_PATTERN.test(value);
}

/** Staff timeline note for a filled honeypot (owner copy); a server constant, never user text. */
export const SUSPECTED_BOT_NOTE =
  "表格的隱藏欄位有內容，可能是自動程式提交。查詢已照常保存及通知，請照常跟進。";

function undefinedColumnMessage(error) {
  if (!error || typeof error !== "object" || !("code" in error)) return "";
  if (String(error.code) !== "42703") return "";
  return error instanceof Error
    ? error.message
    : "message" in error
      ? String(error.message ?? "")
      : "";
}

export function isMissingShareAttributionColumnError(error) {
  return undefinedColumnMessage(error).toLowerCase().includes("share_agent_id");
}

export function isMissingShareChannelColumnError(error) {
  return /\bshare_channel\b/i.test(undefinedColumnMessage(error));
}

export async function persistWebsiteInquiry(query, input, forwardingScope) {
  const shareKey =
    (input.propertyId || input.listingNo) &&
    typeof input.sharedAgentId === "string" &&
    /^[0-9a-f-]{36}$/i.test(input.sharedAgentId)
      ? input.sharedAgentId
      : null;
  let withAgent = shareKey !== null;
  let channel = withAgent ? normalizeShareVia(input.shareChannel) : null;

  // Each attempt is atomic. A missing channel column can preserve agent attribution.
  for (;;) {
    try {
      return await persistInquiry(query, input, forwardingScope, shareKey, withAgent, channel);
    } catch (error) {
      if (withAgent && isMissingShareAttributionColumnError(error)) {
        withAgent = false;
        channel = null;
      } else if (channel && isMissingShareChannelColumnError(error)) {
        channel = null;
      } else {
        throw error;
      }
    }
  }
}

async function persistInquiry(query, input, forwardingScope, shareKey, withAgent, channel) {
  const { name, phone, normalizedPhone, email, message, listingNo, propertyId, consentWhatsapp } =
    input;
  const submissionId = input.submissionId;
  if (
    submissionId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)
  ) {
    throw Object.assign(new Error("Invalid submission identity"), {
      code: "INQUIRY_SUBMISSION_INVALID",
    });
  }
  const payloadHash = submissionId
    ? Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              JSON.stringify([
                name,
                phone,
                normalizedPhone,
                email,
                message,
                consentWhatsapp === true,
                propertyId || null,
                // C-15: the listing page now sends its public number. It is a label, not
                // part of the submission identity, so this slot stays null and the hash of
                // a listing-page enquiry is byte-identical to what it was before.
                null,
              ]),
            ),
          ),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("")
    : null;
  // The visitor may pick one of the listing's correspondent agents (property_agents).
  // Only a real correspondent agent of this property is honoured, so a crafted request can
  // never route a lead to an arbitrary colleague; anything else falls back to the listing's
  // own agent_id. The table is additive: probe before reading so pre-migration databases and
  // old deployments keep working.
  let requestedAgentId = null;
  const rawAgentId = typeof input.agentId === "string" ? input.agentId.trim() : "";
  if (
    rawAgentId &&
    propertyId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAgentId)
  ) {
    const [agentTable] = await query(
      `SELECT to_regclass('property_agents') IS NOT NULL AS available`,
    );
    if (agentTable?.available === true) {
      const rows = await query(
        `SELECT a.staff_id FROM property_agents a
         JOIN staff_users s ON s.id = a.staff_id AND s.active = true
           AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
         WHERE a.property_id = $1::uuid AND a.staff_id = $2::uuid
         LIMIT 1`,
        [propertyId, rawAgentId],
      );
      requestedAgentId = rows[0]?.staff_id ?? null;
    }
  }
  const submissionCte = submissionId
    ? `submission AS (
      INSERT INTO website_inquiry_submissions (submission_id, payload_hash)
      VALUES ($9::uuid, $10)
      ON CONFLICT (submission_id) DO NOTHING
      RETURNING inquiry_id
    ),`
    : "";
  // Public phone-only requests may fill blanks but cannot rewrite an existing identity or consent.
  const sourceGuard = submissionId ? "EXISTS (SELECT 1 FROM submission)" : "true";
  const contactCte = normalizedPhone
    ? `
      matched_contact AS (
        UPDATE crm_contacts c SET
          name = COALESCE(c.name, $1),
          email = COALESCE(c.email, $4),
          updated_at = now()
        WHERE ${sourceGuard} AND c.id = (
          SELECT id FROM crm_contacts
          WHERE ${phoneMatchSql("normalized_phone", "$3")}
          ORDER BY (normalized_phone = $3) DESC,
            ${phoneSpellingTiebreakSql("normalized_phone", "$3")}, id
          LIMIT 1
        )
        RETURNING id
      ),
      inserted_contact AS (
        INSERT INTO crm_contacts (name, phone, normalized_phone, email, source, opt_in_whatsapp)
        SELECT $1, $2, $3, $4, 'website', $6
        WHERE ${sourceGuard} AND NOT EXISTS (SELECT 1 FROM matched_contact)
        ON CONFLICT (normalized_phone) DO UPDATE SET
          name = COALESCE(crm_contacts.name, EXCLUDED.name),
          email = COALESCE(crm_contacts.email, EXCLUDED.email),
          opt_in_whatsapp = crm_contacts.opt_in_whatsapp,
          updated_at = now()
        RETURNING id
      ),
      contact AS (SELECT id FROM matched_contact UNION ALL SELECT id FROM inserted_contact)`
    : `
      contact AS (
        INSERT INTO crm_contacts (name, phone, normalized_phone, email, source, opt_in_whatsapp)
        SELECT $1, $2, $3, $4, 'website', $6 WHERE ${sourceGuard}
        RETURNING id
      )`;
  // The honeypot flag and its note body are always the LAST two params ($9/$10 exist only with a
  // submissionId). The flag only adds rows; it never gates the lead, inquiry or alert job, and
  // it is not part of the replay hash above.
  const baseParamCount = submissionId ? 10 : 8;
  const botBody = `$${baseParamCount + 1}`;
  const botFlag = `$${baseParamCount + 2}::boolean`;
  // Validated above: null unless the visitor's choice is a correspondent agent of this
  // listing. When there is no choice the SQL carries a literal NULL, so the statement and its
  // parameter list are byte-identical to the pre-agent build.
  //
  // Scope fallback: the estate manager for an estate enquiry, or the dedicated
  // sales agent configured with EP_LEAD_DEFAULT_ASSIGNEE_STAFF_ID for a unit one.
  // Unset (or malformed) leaves the statement
  // exactly as before -- a literal NULL and no extra parameter -- so merging this
  // code cannot change routing until the variable is set. The SQL's
  // `AND d.active = true` is what refuses to assign a lead to a colleague who has
  // been deactivated.
  // The colleague the buyer actually sees on a listing page ("負責經紀") is a
  // property_agents row, not properties.agent_id. Production on 2026-11-24: 0 of
  // 836 active property rows had agent_id set, while 781 had an active
  // correspondent agent (417 of 454 active public listings). Routing therefore
  // prefers the correspondent agent, then properties.agent_id, then the
  // configured default assignee. property_agents is additive, so probe before
  // reading; a pre-migration database simply skips this term.
  let correspondentAgentId = null;
  if (propertyId || listingNo) {
    const [agentTable] = await query(
      `SELECT to_regclass('property_agents') IS NOT NULL AS available`,
    );
    if (agentTable?.available === true) {
      const rows = await query(
        `SELECT a.staff_id FROM property_agents a
         JOIN staff_users s ON s.id = a.staff_id AND s.active = true
           AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
         WHERE a.property_id = COALESCE($1::uuid, (SELECT id FROM properties WHERE listing_no=$2::text AND status='active' ORDER BY id LIMIT 1))
         ORDER BY a.position, a.staff_id
         LIMIT 1`,
        [propertyId || null, listingNo || null],
      );
      correspondentAgentId = rows[0]?.staff_id ?? null;
    }
  }
  // Willy's three-case rule: a listing reference is a unit enquiry, an estate slug
  // alone is an estate enquiry, and anything else is unscoped - which gets the copy
  // recipient only, never the default assignee.
  const estateSlug =
    typeof input.estateSlug === "string" && input.estateSlug.trim() !== ""
      ? input.estateSlug.trim()
      : null;
  const estateManagerStaffId =
    typeof input.estateManagerStaffId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      input.estateManagerStaffId,
    )
      ? input.estateManagerStaffId
      : null;
  const scope = classifyEnquiryScope({ propertyId, listingNo, estateSlug });
  const defaultAssigneeId = readDefaultLeadAssignee();
  const fallbackAssigneeId = scopeFallbackAssigneeId({
    scope,
    estateManagerStaffId,
    defaultAssigneeId,
  });
  let nextParam = baseParamCount + 3;
  const chosenAgentParam = requestedAgentId ? `$${nextParam++}::uuid` : "NULL::uuid";
  const correspondentAgentParam = correspondentAgentId ? `$${nextParam++}::uuid` : "NULL::uuid";
  const defaultAssigneeParam = fallbackAssigneeId ? `$${nextParam++}::uuid` : "NULL::uuid";
  const estateSlugParam = estateSlug ? `$${nextParam++}::text` : "NULL::text";
  // A scalar subquery rather than a leading CTE: the statement must still open
  // with `WITH resolved_listing`, which its contract test pins.
  const defaultAssigneeSql = `(SELECT d.id FROM staff_users d WHERE d.id = ${defaultAssigneeParam} AND d.active = true)`;
  // The migration is applied before this reader is deployed. Keep the routing
  // hint inside the one intake statement, using the existing bound values.
  const contextKind =
    input.propertyReferenceRequested === true
      ? "'property'::text"
      : "CASE WHEN $7::uuid IS NOT NULL OR $8::text IS NOT NULL THEN 'property' ELSE 'general' END";
  const staffAlertsEnabled = process.env.EP_WA_STAFF_NOTIFICATIONS_ENABLED === "true";
  const usePolicy = staffAlertsEnabled && forwardingScope?.appId && forwardingScope?.channelId;
  let notificationRoute = staffAlertsEnabled ? "'staff_phone'" : "'staff_phone_paused'";
  if (usePolicy) {
    const app = `$${nextParam++}::text`;
    const channel = `$${nextParam++}::text`;
    // An installed policy owns new website notifications as well as WhatsApp ones.
    // A paused policy must not fall back to a second sender.
    notificationRoute = `COALESCE((SELECT CASE WHEN p.decision='armed' AND enquiry_forwarding_is_enabled(${channel})
      THEN 'enquiry_forward' ELSE 'staff_phone_paused' END
      FROM enquiry_info_head(${app},${channel},'policy','policy') p WHERE p.id IS NOT NULL),'staff_phone')`;
  }
  const sharedAgent = shareKey
    ? `(SELECT s.id FROM staff_users s WHERE s.id::text = $${nextParam++}::text AND s.active AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean,false))`
    : "NULL::uuid";
  const shareColumn = withAgent ? ", share_agent_id" : "";
  const shareValue = withAgent ? ", (SELECT share_agent_id FROM resolved_listing)" : "";
  const channelColumn = channel ? ", share_channel" : "";
  const channelValue = channel
    ? `, CASE WHEN (SELECT share_agent_id FROM resolved_listing) IS NOT NULL THEN $${nextParam++}::text END`
    : "";
  const routingContext = `jsonb_build_object('kind',${contextKind},'scope','${scope}'::text,'requestedPropertyId',$7::text,'requestedPublicListingNo',$8::text,'requestedEstateSlug',${estateSlugParam},'selectedAgentId',${chosenAgentParam}::text,'notificationRoute',${notificationRoute}::text)`;
  const rows = await query(
    `
    WITH resolved_listing AS (
      SELECT
        p.id AS property_id,
        ${shareColumn ? `${sharedAgent} AS share_agent_id,` : ""}
        -- The visitor's chosen correspondent agent wins; then the 負責經紀 shown on
        -- the listing page; then the listing's own agent; then the scope fallback:
        -- the estate's manager for an estate enquiry, the configured default
        -- assignee for a unit enquiry, NULL for an unscoped one (copy only).
        COALESCE(${shareKey ? `${sharedAgent}, ` : ""}${chosenAgentParam}, ${correspondentAgentParam}, s.id, ${defaultAssigneeSql}) AS assigned_agent_id,
        CASE WHEN p.deal_type = 'rent' THEN 'renter' ELSE 'buyer' END AS intent
      FROM properties p
      LEFT JOIN staff_users s ON s.id = p.agent_id AND s.active = true
      WHERE p.status = 'active'
        AND (
          ($7::uuid IS NOT NULL AND p.id = $7::uuid)
          -- A page's own id decides routing: its number routes only when no id
          -- was sent, as before C-15 (a withdrawn page never borrows the agent
          -- of an active row that shares its public number).
          OR ($7::uuid IS NULL AND $8::text IS NOT NULL AND p.listing_no = $8::text)
        )
      ORDER BY CASE WHEN p.id = $7::uuid THEN 0 ELSE 1 END, p.id
      LIMIT 1
    ),
    -- C-15: the listing the enquiry was about, in any status. It only links the
    -- enquiry; agent and intent still come from an active listing above.
    requested_listing AS (
      SELECT p.id, p.listing_no
      FROM properties p
      WHERE ($7::uuid IS NOT NULL AND p.id = $7::uuid)
        OR ($8::text IS NOT NULL AND p.listing_no = $8::text)
      ORDER BY (p.id = $7::uuid) DESC NULLS LAST, (p.status = 'active') DESC, p.id
      LIMIT 1
    ),
    routing AS (
      SELECT property_id, assigned_agent_id, intent FROM resolved_listing
      UNION ALL
      SELECT (SELECT id FROM requested_listing), ${defaultAssigneeSql}, 'buyer'::text
      WHERE NOT EXISTS (SELECT 1 FROM resolved_listing)
    ),
    ${submissionCte}
    ${contactCte},
    new_lead AS (
      INSERT INTO crm_leads (contact_id, property_id, assigned_agent_id, stage, intent, source, note, enquiry_routing_context${shareColumn}${channelColumn})
      SELECT contact.id, routing.property_id, routing.assigned_agent_id,
        'new', routing.intent, 'website', $5, ${routingContext}${shareValue}${channelValue}
      FROM contact
      CROSS JOIN routing
      RETURNING id, contact_id, enquiry_routing_context->>'notificationRoute' AS notification_route
    ),
    bot_note AS (
      INSERT INTO crm_activities (lead_id, contact_id, activity_type, body)
      SELECT new_lead.id, new_lead.contact_id, 'suspected_bot', ${botBody}
      FROM new_lead WHERE ${botFlag}
      RETURNING id
    ),
    bot_audit AS (
      INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata)
      SELECT NULL, 'public_form.suspected_bot', 'crm_lead', new_lead.id, '{"form":"website_inquiry"}'::jsonb
      FROM new_lead WHERE ${botFlag}
      RETURNING id
    ),
    ${leadAlertEnqueueCte("new_lead")}
    INSERT INTO inquiries (
${submissionId ? "id, marketing_consent_requested, consent_copy_version," : ""}
      crm_lead_id, source, property_id, intent, name, phone, email, message, assigned_agent_id, crm_contact_id,
      public_listing_no${shareColumn}${channelColumn}
    )
    SELECT ${submissionId ? "(SELECT inquiry_id FROM submission), $6, 'website-whatsapp-v1'," : ""}
      (SELECT id FROM new_lead), 'website', routing.property_id, routing.intent, $1, $2, $4, $5,
      routing.assigned_agent_id, contact.id,
      COALESCE($8::text, (SELECT listing_no FROM requested_listing))${shareValue}${channelValue}
    FROM contact
    CROSS JOIN routing
    RETURNING id, (SELECT count(*) FROM lead_alert) > 0 AS lead_alert_queued,
      (SELECT notification_route='enquiry_forward' FROM new_lead) AS forwarding_queued
    `,
    [
      name,
      phone,
      normalizedPhone,
      email,
      message,
      consentWhatsapp === true,
      propertyId || null,
      listingNo || null,
      ...(submissionId ? [submissionId, payloadHash] : []),
      SUSPECTED_BOT_NOTE,
      input.suspectedBot === true,
      ...(requestedAgentId ? [requestedAgentId] : []),
      ...(correspondentAgentId ? [correspondentAgentId] : []),
      ...(fallbackAssigneeId ? [fallbackAssigneeId] : []),
      ...(estateSlug ? [estateSlug] : []),
      ...(usePolicy ? [forwardingScope.appId, forwardingScope.channelId] : []),
      ...(shareKey ? [shareKey] : []),
      ...(channel ? [channel] : []),
    ],
  );

  if (submissionId && !rows[0]) {
    // A concurrent ON CONFLICT wait uses the statement's old snapshot. Resolve
    // the committed original in a fresh read, never retry the intake insert.
    const existing = await query(
      `SELECT i.id, s.payload_hash, s.created_at > now() - interval '72 hours' AS replayable
       FROM website_inquiry_submissions s JOIN inquiries i ON i.id = s.inquiry_id
       WHERE s.submission_id = $1::uuid AND $2::text IS NOT NULL`,
      [submissionId, payloadHash],
    );
    const prior = existing[0];
    if (!prior || prior.payload_hash !== payloadHash) {
      throw Object.assign(new Error("Submission identity has already been used."), {
        code: "INQUIRY_SUBMISSION_CONFLICT",
      });
    }
    if (!prior.replayable) {
      throw Object.assign(
        new Error("Submission replay window expired; contact staff to verify the earlier enquiry."),
        { code: "INQUIRY_REPLAY_EXPIRED" },
      );
    }
    return { id: String(prior.id), leadAlertQueued: false };
  }
  return {
    id: rows[0]?.id == null ? "" : String(rows[0].id),
    leadAlertQueued: rows[0]?.lead_alert_queued === true,
    ...(rows[0]?.forwarding_queued === true ? { forwardingQueued: true } : {}),
  };
}
