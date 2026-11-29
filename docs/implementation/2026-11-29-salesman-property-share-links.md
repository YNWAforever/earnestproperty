# Salesman-branded property share links (`?agent=<slug>`)

Status: implemented. No database migration required.
Owner area: public property page (`src/routes/property.$listingNo.tsx`) + admin listings.

## 1. Problem

Every public property page showed the listing's branch contact card. Active listings
currently have no `properties.agent_id`, so the page always fell back to the branch:
there was no way for an individual salesman to hand a client a link that reaches
_them_, and enquiries from a shared link could not be credited to them.

## 2. URL contract

```
/property/<listing_no>?agent=<public_slug>            single offering (the default)
/property/<listing_no>?agent=<slug>&deal=<sale|rent>  only for a genuine dual offering
```

- `agent` is a `staff_users.public_slug` (clean, printable) with the staff UUID as a
  fallback for older links.
- Both params are validated with the repo's fail-soft `fallback(..., undefined)`
  (`@tanstack/zod-adapter`), so a stale or hand-edited value renders the listing
  normally instead of an error page. Values that are not a plausible slug/UUID are
  dropped before any query.
- `agent` and `deal` are `loaderDeps`, so a client-side navigation between a plain
  and a branded URL re-runs the loader instead of reusing branch-level data.
- `deal` is preserved through redirects and re-shares. It does not select an
  offering yet — see §10.
- Re-sharing (the page's 分享 button) rebuilds the URL from `SITE_URL` and the
  resolved listing identity instead of the address bar, so an in-app navigation that
  drops the query string (or a preview-deployment host) can never anonymise the link.
- **Public listing number.** When the offering has an unambiguous public listing
  number (`property_public_members` reports exactly one active member for it), the
  listing URL `301`s to `/property/<public_listing_no>` with `agent`/`deal` kept,
  and that number becomes the canonical URL. Groups with more than one active
  offering keep their own listing URL, so the redirect can never land on a page that
  silently picked one sibling. Both URLs resolve: the loader tries the listing
  number first, then the public alias (null when unknown or ambiguous → 404).

## 3. Resolution rules

- Share agent: `fetchPublicAgentProfileForShare` (slug or UUID) restricted to
  `active = true AND show_on_website = true`, i.e. exactly the set published on
  `/agents`. A miss (unknown, departed, unpublished, or a DB hiccup) resolves to
  `null` and never throws.
- Rendered agent: `sharedAgent ?? property.profiles ?? null`. The repo has no
  `correspondentAgents` concept, so the documented middle fallback does not exist.
- Contact precedence in `PropertyDecisionActions`:
  - `tel:`: agent's phone, else branch phone.
  - WhatsApp: for a branded link, the agent's WhatsApp, then the **company**
    WhatsApp — never a branch landline. (Branch WhatsApp numbers are `null` today
    because the published branch numbers are landlines.)
- `503`/`500` never happen for a bad share link; the new lookup is wrapped and the
  loader's only `throw` remains `notFound()`.

## 4. SEO and caching guardrails

- `<link rel="canonical">` and JSON-LD `url` are built from `publicListingNo(property)`
  and never include `agent`/`deal`; covered by contract tests and the live check.
  That resolves to the unambiguous public listing number when the DB supplies one,
  otherwise to `listing_no`.
- A public cache policy still does not exist: the app sets no `Cache-Control` on SSR
  routes (only the sitemap does — verified in `vercel.ts` and by test), so
  personalised HTML cannot be served from a shared cache. Nothing needs to vary on
  `?agent=` until such a policy is added; if that happens, bypass or vary on the
  query string.

## 5. Admin behaviour

| Role            | Behaviour                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| agent           | Shares their own linked profile only. Disabled with `此帳戶尚未連結代理個人檔案` when the account has no active+published profile, and with `此代理未有公開網址…` when the profile has no `public_slug`. |
| admin / manager | Defaults to their own profile when present, plus a 選擇代理 dropdown of every active+published agent with a slug.                                                                                        |

The acting staff member is resolved **server-side** from the verified Neon Auth JWT
(`requireStaffAccess` → `StaffAccess.staffId`); the client never names the agent it
wants to be branded as. Only public identity columns are returned (no email,
`auth_user_id`, roles).

Copy/share surfaces: 複製個人分享連結 (Clipboard API with `execCommand` fallback,
inline 已複製 + toast), WhatsApp share, native `navigator.share` when available, and
a readonly URL field on the listing detail page. Only `status = 'active'` listings
are shareable in the UI.

**Link shape.** The table and detail page ask the server for the canonical public
listing number of the rows on screen (`fetchAdminPublicListingAliases`) and brand that
number: `/property/<public_listing_no>?agent=<slug>`. This is the same single-active-
offering rule the public page uses, so a copied link is exactly the URL the page
canonicalises to and does not spend a 301 hop. Ambiguous groups, unaliased rows and
environments without the alias tables simply fall back to `/property/<listing_no>`,
which the public page redirects once. The lookup is a read-only batch call, capped at
200 numbers, and a failure never surfaces as an error — the links stay usable.

## 6. Analytics events

`src/lib/analytics/events.ts` is the only funnel. It pushes to `window.dataLayer`
and calls `window.gtag` when present and dispatches a
`earnest:listing-analytics` CustomEvent.

| Event                    | Where                                          | Attribution fields                 |
| ------------------------ | ---------------------------------------------- | ---------------------------------- |
| `listing_view`           | property page mount                            | `sharedAgentSlug`, `sharedAgentId` |
| `listing_whatsapp_click` | desktop card, mobile summary, fixed mobile bar | + `surface`                        |
| `listing_share`          | page 分享 button                               | `sharedAgentSlug`, `sharedAgentId` |

Empty attribution keys are omitted rather than sent as `null`, so organic traffic is
not counted as branded. Analytics can never throw into the UI.

**Vendor wiring.** `src/lib/analytics/vendor.ts` builds the tag and
`src/components/site/AnalyticsTags.tsx` renders it in the SSR shell (loader + inline
bootstrap in `<head>`, GTM's `<noscript>` fallback in `<body>`). Set
`VITE_GA4_MEASUREMENT_ID` or `VITE_GTM_CONTAINER_ID` to activate it; with neither set
(the default) no tag and no markup change ships. GA4 wins if both are set, malformed
ids are ignored, and the event contract above is identical either way.

## 7. Lead attribution

The enquiry payload may include `shared_agent_id` (only from the resolved
`?agent=` agent, never from form fields — the old payload allow-list still strips
`agent_id`/`assigned_agent_id`). In `persistWebsiteInquiry` the id is a `$9`
parameter and the `shared_agent` CTE accepts it only when it names an active,
publicly listed staff row; `routing.assigned_agent_id` becomes
`COALESCE(shared agent, listing agent, NULL)`. A forged or stale id therefore cannot
move a lead to a private/departed account, and cannot break the atomic single-query
insert (contacts + lead + inquiry).

**Branded-vs-organic reporting.** Both `inquiries` and `crm_leads` carry a nullable
`share_agent_id` (migration `20261129190000_inquiry_share_attribution.sql`, in the
migration manifest), written from the same validated `shared_agent` CTE — no extra
caller parameter, so the atomic write is unchanged. A lead with
`share_agent_id IS NOT NULL` came from a branded link; organic enquiries leave it
NULL even when the listing itself gains an assigned agent later:

```sql
SELECT a.name_zh,
       count(*) FILTER (WHERE i.share_agent_id IS NOT NULL) AS branded,
       count(*) FILTER (WHERE i.share_agent_id IS NULL)     AS organic
FROM inquiries i
JOIN staff_users a ON a.id = COALESCE(i.share_agent_id, i.assigned_agent_id)
GROUP BY a.name_zh;
```

Run `npm run neon:migrate` before deploying this code (the deployment note repeats
it). If a deploy does land first, the write path detects the missing column (`42703`
on `share_agent_id`), logs that the migration is pending, and records the enquiry
without the attribution instead of failing the public contact form.

**Where staff see it.** The admin leads list (`/admin/leads`) renders a small
`分享：<name>` badge on the 來源 cell for share-attributed leads, sourced from
`listAdminLeads` (`l.share_agent_id` + the sharer's name). It is deliberately
separate from 負責代理: the share attribution is historical and never moves on a
handover. The list query degrades to `NULL` attribution before the migration is
applied, so the screen never breaks on deploy order.

## 8. File map

New:

- `src/lib/property-share.{js,d.ts}` — pure helpers (validation, URLs, canonical
  redirect target, precedence, admin disabled reasons); `src/lib/property-share.test.mjs`.
- `src/lib/analytics/events.ts` (+ `events.test.ts`), `src/lib/analytics/vendor.ts`
  (+ `vendor.test.ts`), `src/components/site/AnalyticsTags.tsx`.
- `src/lib/neon/public-listing-identity.ts` — the shared alias rule (join, alias
  column expression, active-group count CTE, missing-table predicate) used by both
  the public and the admin data layers.
- `src/components/admin/AgentShareLinkButton.tsx` (+ test), `AdminPropertyTable.tsx`,
  `use-agent-share-context.ts`.
- `src/routes/property-share.contract.test.mjs`, `src/routes/admin.share-link.test.mjs`.
- `neon/migrations/20261129190000_inquiry_share_attribution.sql` — `share_agent_id`
  on `inquiries` + `crm_leads` (additive, idempotent, in the migration manifest).
- `scripts/verify/property-share-live.mjs` (opt-in `npm run test:share-link:live`).

Changed:

- `src/routes/property.$listingNo.tsx` — search schema, loader (listing number +
  public alias), 301 hook, share handler.
- `src/components/property/PropertyDecisionActions.tsx` — shared-agent precedence,
  data attributes for the three surfaces, analytics.
- `src/lib/neon/public-data.{ts,server.ts}` — public share-agent lookup and public
  listing-number resolver.
- `src/lib/neon/admin-data.{ts,server.ts,types.ts}` — share context server function
  and public listing-number alias lookup.
- `src/routes/admin.listings.tsx`, `src/routes/admin.listings_.$id.tsx`.
- `src/lib/neon/website-inquiry.{js,d.ts}`, `src/components/property/property-decision.{js,d.ts}`.
- Test wiring: `package.json` (`test:share-link`, `test:share-link:live`,
  additions to `test:property-experience` and `test:seo`).

## 9. Verification

- Unit/contract: `npm run test:share-link` (pure helpers, route/component contracts,
  admin role matrix and canonical-public-number link shape, canonical/SEO guard,
  analytics payloads, enquiry routing SQL, plus DB-free public-listing-number
  resolution and missing-table fallback tests with an injected query).
- `npm run test:seo` also covers the analytics vendor wiring (`vendor.test.ts`: no
  tag without ids, malformed ids ignored, GA4 precedence over GTM, and the SSR shell
  placement). The migration manifest test fails if the new migration is not listed.
- Area suites: `npm run test:property-experience`, `npm run test:seo`,
  `npm run test:command-center`, `npm run test:content-copilot`.
- Live: build, start `.output/server/index.mjs`, then
  `npm run test:share-link:live` — branded rendering on all three surfaces, UUID
  fallback, `&deal=` tolerance, canonical/JSON-LD guard, unknown-agent fallback, the
  301 → public-number hop (agent preserved), a branded request against the public
  number, the admin alias batch lookup agreeing with that rule, and a SELECT-only
  replica of the lead-routing CTE against real data.

### Verification snapshot (2026-11-29)

Green: `test:share-link`, `test:share-link:live`, the bun half of
`test:property-experience`, `test:seo`, `test:command-center`,
`test:content-copilot`, `test:woztell`, `test:cms`, `test:listing-search`,
`test:operations`, `test:youtube-sync`, `test:migration`, `test:mls`, `test:cron`,
`test:neon-auth`, and `node --test src/test-wiring.test.mjs`.

Seven suites fail on this branch for reasons that predate this work and whose
asserted files are untouched by it (checked with
`git diff --name-only <branch-base>..HEAD`):

| Suites                                                               | Pre-existing failure                                  | Root cause                                                                                       |
| -------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `test:property-experience`, `test:contact`, `test:estate-conversion` | homepage 精選筍盤 / featured-video eyebrow assertions | `src/routes/index.tsx` no longer carries those headings on this branch                           |
| `test:corridor`                                                      | “nothing in src links into a retired corridor URL”    | the test builds a literal `C:\C:\…` scandir path                                                 |
| `test:blog`                                                          | “every route with children … renders an Outlet”       | expects `src/routes/api.youtube-sync.tsx`; the route is `.ts`                                    |
| `test:team`                                                          | “listAdminTeam … keyset cursor”                       | fixture invitation expiry `2026-08-17` is now in the past, so the state is `expired`, not `sent` |
| `test:control-plane`                                                 | “every path scheduled in vercel.ts has a GET handler” | asserts `CRON_SECRET` in `api.youtube-sync.ts`, which now delegates to the server handler module |

`tsc` carries one pre-existing error outside this feature (`admin.team.tsx:400`).

- Authenticated admin smoke testing requires a staff login and stays manual; the
  component/contract tests cover the role matrix and exact generated URL.

## 10. Known deviations and deferred work

1. **Public listing identity is enabled for unambiguous aliases only.** The brief
   assumed a `property.public_listing_no`; the data layer has none, but the DB-only
   `property_public_groups`/`property_public_members` tables map offerings to public
   numbers. 272 of 884 active offerings are the sole active member of their public
   number: those `301` to `/property/<public_listing_no>` and use it as canonical.
   The remaining 612 are members of multi-offering groups (up to 18), so they keep
   their listing URL — a redirect there would have to guess an offering. **Decision
   (2026-11-29): leave those group numbers as internal identifiers that do not
   resolve (plan option 4c).** An aggregate group page or a `deal`-aware selector can
   be added later on the existing `canonicalListingHref`/loader/resolver seam; the
   live verifier pins today's 404 so that becomes a deliberate change. Rollout note:
   the alias tables are created outside this repo's
   migrations. If they are absent, `fetchPropertyByListingNo` catches `42P01` and
   serves the listing exactly as before (no alias, no redirect).
2. **Dual-offering selector not implemented.** `deal` is preserved but the page
   renders one `properties` row; every admin link therefore uses the single-offering
   URL shape and `&deal=` is only produced when a caller explicitly supplies a deal.
3. **Analytics tag is env-gated, not installed.** Set `VITE_GA4_MEASUREMENT_ID` or
   `VITE_GTM_CONTAINER_ID` to activate it; with neither set, no vendor loads and the
   event contract is unchanged.
4. **Branded-vs-organic reporting has data but no screen yet.** `inquiries` /
   `crm_leads.share_agent_id` now records the share link (see §7); an admin report is
   a straightforward query, not new write-path work.
