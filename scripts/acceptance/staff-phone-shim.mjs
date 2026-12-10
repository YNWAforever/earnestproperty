/**
 * For hand-built PGlite fixtures that run CRM list/count SQL: those statements now hide
 * staff/notification numbers (src/lib/neon/staff-phone-sql.ts). The normaliser is verbatim from
 * neon/migrations/20261116000000_enquiry_forwarding.sql:47-51; the recipients table and the
 * staff_users columns are only the ones the filter reads (real columns: same migration, and
 * 20260623090000_neon_admin_crm_whatsapp.sql). Real-schema coverage of the filter lives in
 * src/lib/neon/crm-staff-noise.db.test.mjs.
 *
 * The same statements also hide conversations whose contact has only leads marked 垃圾／測試
 * (src/lib/neon/lead-quality-sql.ts), so crm_leads needs `contact_id` and `quality` (real column:
 * 20261210160000_crm_lead_quality.sql). Real-schema coverage: crm-lead-quality.db.test.mjs.
 */
export const STAFF_PHONE_SHIM = `
CREATE OR REPLACE FUNCTION enquiry_notification_phone(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 WITH cleaned AS (SELECT regexp_replace(value,'[[:space:]()+.-]','','g') AS p)
 SELECT CASE WHEN p ~ '^852[456789][0-9]{7}$' THEN p
   WHEN p ~ '^[456789][0-9]{7}$' THEN '852'||p
   WHEN p ~ '^00852[456789][0-9]{7}$' THEN substr(p,3) ELSE NULL END FROM cleaned
$$;
CREATE TABLE IF NOT EXISTS enquiry_notification_recipients (phone text, retired_at timestamptz);
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS whatsapp text;
CREATE TABLE IF NOT EXISTS crm_leads (contact_id uuid);
ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS quality text;`;
