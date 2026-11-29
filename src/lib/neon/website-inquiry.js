export function deriveWebsiteInquiryRouting(listing) {
  if (!listing) {
    return {
      propertyId: null,
      assignedAgentId: null,
      intent: "buyer",
    };
  }

  return {
    propertyId: listing.id,
    assignedAgentId: listing.agentActive && listing.agentId ? listing.agentId : null,
    intent: listing.dealType === "rent" ? "renter" : "buyer",
  };
}

export const WEBSITE_LISTING_NO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$/;

export function isValidWebsiteListingNo(value) {
  return typeof value === "string" && WEBSITE_LISTING_NO_PATTERN.test(value);
}

/**
 * KNOWN GAP -- needs a product decision, do not assume it is handled.
 *
 * Because the ON CONFLICT branch below carries name/email/opt_in_whatsapp over
 * unchanged, an EXISTING contact cannot change any of them through the public
 * form. For consent specifically that is a one-way door today: there is no
 * admin screen and no server fn anywhere that sets crm_contacts.opt_in_whatsapp,
 * so the only remaining way for it to become true is the customer sending an
 * inbound WhatsApp message (api.woztell.webhook.ts, `opt_in_whatsapp OR $6`).
 *
 * Concretely: a customer who submits once WITHOUT ticking the consent box, and
 * later returns and ticks it, has that consent silently discarded, and the form
 * still reports success.
 *
 * Deliberately left as-is rather than papered over: allowing the public form to
 * raise consent is exactly the forgery this guards against. The fix is a
 * staff-side, audited mutation (mirror clearContactWhatsappOptOut in
 * admin-data.server.ts) plus a control in the admin -- not a change here.
 */
const INQUIRY_SHARE_COLUMN = "share_agent_id";

/**
 * True when Postgres reports that the share-attribution migration has not been
 * applied yet (42703 / undefined_column on `share_agent_id`).
 *
 * The public contact form is a business-critical path: a deploy that lands before
 * the migration must still record the enquiry, just without the attribution. The
 * caller (admin-data.server.ts) retries with `includeShareAgentColumn: false`.
 */
export function isMissingShareAttributionColumnError(error) {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  if (String(error.code) !== "42703") return false;
  const message =
    error instanceof Error ? error.message : "message" in error ? String(error.message ?? "") : "";
  return message.toLowerCase().includes(INQUIRY_SHARE_COLUMN);
}

export async function persistWebsiteInquiry(query, input, options = {}) {
  const {
    name,
    phone,
    normalizedPhone,
    email,
    message,
    listingNo,
    propertyId,
    consentWhatsapp,
    sharedAgentId,
  } = input;
  // Deploy-order fallback: when the migration has not run yet the attribution
  // column is omitted, never the enquiry itself.
  const includeShareColumn = options.includeShareAgentColumn !== false;
  const shareColumn = includeShareColumn ? ", share_agent_id" : "";
  const shareValue = includeShareColumn ? ", (SELECT id FROM shared_agent)" : "";
  const contactCte = normalizedPhone
    ? `
      contact AS (
        INSERT INTO crm_contacts (name, phone, normalized_phone, email, source, opt_in_whatsapp)
        VALUES ($1, $2, $3, $4, 'website', $6)
        ON CONFLICT (normalized_phone) DO UPDATE SET
          -- Existing values win. This endpoint is unauthenticated: the only
          -- thing a submitter proves is that they typed a phone number, so
          -- letting EXCLUDED win meant anyone who knew a customer's number
          -- could rewrite that contact's name and email in the CRM. New values
          -- still fill blanks, which is the case the public form is for.
          name = COALESCE(crm_contacts.name, EXCLUDED.name),
          email = COALESCE(crm_contacts.email, EXCLUDED.email),
          -- Deliberately NOT "OR EXCLUDED.opt_in_whatsapp". Raising consent here
          -- let an unauthenticated caller forge WhatsApp marketing opt-in for
          -- any number already in the CRM, and a forged opt-in feeds straight
          -- into real blast delivery (see campaign-delivery.server.ts).
          opt_in_whatsapp = crm_contacts.opt_in_whatsapp,
          updated_at = now()
        RETURNING id
      )`
    : `
      contact AS (
        INSERT INTO crm_contacts (name, phone, normalized_phone, email, source, opt_in_whatsapp)
        VALUES ($1, $2, $3, $4, 'website', $6)
        RETURNING id
      )`;

  const rows = await query(
    `
    WITH resolved_listing AS (
      SELECT
        p.id AS property_id,
        s.id AS assigned_agent_id,
        CASE WHEN p.deal_type = 'rent' THEN 'renter' ELSE 'buyer' END AS intent
      FROM properties p
      LEFT JOIN staff_users s ON s.id = p.agent_id AND s.active = true
      WHERE p.status = 'active'
        AND (
          ($7::uuid IS NOT NULL AND p.id = $7::uuid)
          OR ($8::text IS NOT NULL AND p.listing_no = $8::text)
        )
      ORDER BY CASE WHEN p.id = $7::uuid THEN 0 ELSE 1 END
      LIMIT 1
    ),
    shared_agent AS (
      -- Salesman attribution for a branded share link (/property/<no>?agent=<slug>).
      -- The client sends the resolved staff id, so this is caller-influenced: the
      -- filters below are the security boundary. Only an ACTIVE, publicly listed
      -- agent can receive a lead -- exactly the set of people already published on
      -- /agents -- so a forged id cannot route a customer's enquiry to a private or
      -- departed staff row. A stale id simply resolves to no row and the listing's
      -- own assignment (or no assignment) stands.
      SELECT s.id
      FROM staff_users s
      WHERE $9::uuid IS NOT NULL
        AND s.id = $9::uuid
        AND s.active = true
        AND COALESCE((to_jsonb(s)->>'show_on_website')::boolean, false) = true
    ),
    routing AS (
      SELECT
        resolved_listing.property_id,
        COALESCE((SELECT id FROM shared_agent), resolved_listing.assigned_agent_id)
          AS assigned_agent_id,
        resolved_listing.intent
      FROM resolved_listing
      UNION ALL
      SELECT NULL::uuid, (SELECT id FROM shared_agent), 'buyer'::text
      WHERE NOT EXISTS (SELECT 1 FROM resolved_listing)
    ),
    ${contactCte},
    new_lead AS (
      INSERT INTO crm_leads (
        contact_id, property_id, assigned_agent_id, stage, intent, source, note${shareColumn}
      )
      SELECT contact.id, routing.property_id, routing.assigned_agent_id,
        'new', routing.intent, 'website', $5${shareValue}
      FROM contact
      CROSS JOIN routing
    )
    INSERT INTO inquiries (
      source, property_id, intent, name, phone, email, message, assigned_agent_id,
      crm_contact_id${shareColumn}
    )
    SELECT 'website', routing.property_id, routing.intent, $1, $2, $4, $5,
      routing.assigned_agent_id, contact.id${shareValue}
    FROM contact
    CROSS JOIN routing
    RETURNING id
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
      sharedAgentId || null,
    ],
  );

  return { id: rows[0]?.id == null ? "" : String(rows[0].id) };
}
