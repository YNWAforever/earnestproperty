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
- A link whose agent is unknown, unpublished or has no slug renders the listing's
  normal branch card. A salesman whose account is public but has no `public_slug`
  cannot generate a link (the admin button explains why).
- Share and 公開預覽 links use the canonical public listing number when the DB
  supplies one (the same single-active-offering rule as below), so a copied link does
  not take a redirect hop; everything else falls back to `/property/<listing_no>`.
- Unpublished/departed agents stay hidden: no new column or policy is required, and
  links for them simply stop resolving.
- Enquiries from a shared link are routed to the agent only when that staff row is
  active + publicly listed; otherwise the enquiry keeps the listing's own routing.

## Public listing numbers (`/property/<public_listing_no>`)

The public URL for a listing is its `property_public_members.public_listing_no` when
that number identifies exactly one active offering. In that case the old listing URL
(`/property/<listing_no>`) `301`s to the public number, keeping `?agent=`/`?deal=`,
and the canonical link/JSON-LD use the public number.

- Groups with more than one active offering are not redirected — those listings keep
  their own URL. This is deliberate: there is no offering selector yet, so a redirect
  would have to pick a sibling.
- The alias tables are created outside this repository's migrations. If they are
  missing, the property page still renders from `listing_no` (the alias lookup catches
  the missing-table error), so this change is safe to deploy ahead of the data.
- Internal links (similar listings, estate/homepage cards) still point at
  `listing_no` and take the single 301 hop; the sitemap does not list property URLs,
  so there is no sitemap change to make.

After a deploy, verify both rollouts against the live site (reads only — every query
is a `SELECT`):

```
npm run build
node .output/server/index.mjs        # separate terminal
npm run test:share-link:live         # SHARE_VERIFY_BASE to point elsewhere
```

The live check asserts branded rendering on every contact surface, unknown-agent
fallback, UUID/`&deal=` handling, the canonical/JSON-LD guard, the 301 →
public-number hop (with `agent` preserved), that a multi-offering group does not
redirect, and that the admin alias batch lookup returns exactly the same numbers.

## Analytics tag (optional)

`VITE_GA4_MEASUREMENT_ID` (GA4 measured directly) or `VITE_GTM_CONTAINER_ID` (GTM)
activates the listing analytics. Leave both blank to ship no tag at all — the
default. If both are set GA4 wins, because loading GTM as well would double-count
every view. IDs are validated; a malformed value is ignored. See
`src/lib/analytics/vendor.ts` and the `.env.example` section.

See `docs/implementation/2026-11-29-salesman-property-share-links.md` for the URL
contract, SEO guardrails and the remaining aggregate-group work.
