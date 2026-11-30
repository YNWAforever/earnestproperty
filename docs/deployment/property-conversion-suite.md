# Property conversion suite deployment

Run `npm run neon:migrate` in the target environment before enabling the full public agent profiles and agent CMS.

This rollout keeps unpublished agents hidden while the migration is pending. The live migration is an explicit deployment step and is not run as part of this code change.

Two later additions also depend on that step:

- `20261129190000_inquiry_share_attribution.sql` adds the nullable `share_agent_id`
  column to `inquiries` and `crm_leads`. Apply it **before** deploying the code that
  writes the column. If a deploy lands first, the enquiry write path detects the
  missing column and records the enquiry without the attribution (logging that the
  migration is pending) rather than failing the public contact form. The migration is
  additive and idempotent, so a re-run is safe.
- The analytics tag (below) is env-gated and needs no migration.

## Personal share links (`?agent=`)

No migration is required for salesman-branded property links
(`/property/<listing_no>?agent=<public_slug>`), apart from the share-attribution
column above. They reuse `staff_users`:

- A profile is shareable only when `active = true`, `show_on_website = true` and
  `public_slug` is set — the same set published on `/agents`.
- Unknown or unpublished agents fall back to the ordinary listing contacts. Staff need a published slug to copy a new link. Existing links can also resolve a public profile by UUID.
- Both the admin preview and share actions use the current public group number.
- Enquiries from a shared link are routed to the agent only when that staff row is
  active + publicly listed; otherwise the enquiry keeps the listing's own routing.

## Public listing numbers (`/property/<public_listing_no>`)

The property workspace and listing table copy the public group number. Older offering URLs redirect to that number with HTTP 301 and retain the agent and selected deal. The page supports active sale and rent offerings under the same public number. Its canonical link and JSON-LD identify the group without query parameters.

Run `npm run test:share-link:live` against a running build with `SHARE_VERIFY_BASE` and a matching read-only database connection. It checks the rendered desktop and mobile contacts, fallback behavior, redirects, branded cache headers and canonical URLs. `npm run test:share-link:db` exercises enquiry persistence and staff-scoped lead lists in disposable Postgres.

## Optional analytics

Set `VITE_GA4_MEASUREMENT_ID` or `VITE_GTM_CONTAINER_ID`, verify that automatic collection is disabled, and set `VITE_GA4_MANUAL_EVENTS_CONFIRMED=true`. The public analytics provider gives GA4 precedence when both IDs are configured. Listing views, shares and WhatsApp clicks carry the published agent slug on branded visits.
