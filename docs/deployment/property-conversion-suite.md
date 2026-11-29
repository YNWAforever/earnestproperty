# Property conversion suite deployment

Run `npm run neon:migrate` in the target environment before enabling the full public agent profiles and agent CMS.

This rollout keeps unpublished agents hidden while the migration is pending. The live migration is an explicit deployment step and is not run as part of this code change.

## Personal share links (`?agent=`)

No migration is required for salesman-branded property links
(`/property/<listing_no>?agent=<public_slug>`). They reuse `staff_users`:

- A profile is shareable only when `active = true`, `show_on_website = true` and
  `public_slug` is set — the same set published on `/agents`.
- A link whose agent is unknown, unpublished or has no slug renders the listing's
  normal branch card. A salesman whose account is public but has no `public_slug`
  cannot generate a link (the admin button explains why).
- Unpublished/departed agents stay hidden: no new column or policy is required, and
  links for them simply stop resolving.
- Enquiries from a shared link are routed to the agent only when that staff row is
  active + publicly listed; otherwise the enquiry keeps the listing's own routing.

After a deploy, verify the rollout against the live site (reads only — every query
is a `SELECT`):

```
npm run build
node .output/server/index.mjs        # separate terminal
npm run test:share-link:live         # SHARE_VERIFY_BASE to point elsewhere
```

See `docs/implementation/2026-11-29-salesman-property-share-links.md` for the URL
contract, SEO guardrails and the deferred public-listing-number work.
