# Development plan — salesman-branded property share links

Status: delivered for the public path, admin panel, lead attribution and canonical
public numbers. Three follow-ups remain blocked on product/credential decisions.
Design details live in
[`docs/implementation/2026-11-29-salesman-property-share-links.md`](../implementation/2026-11-29-salesman-property-share-links.md).

## 1. Objective & success criteria

A logged-in salesman in the admin panel can copy `/property/<number>?agent=<slug>`.
The public page then renders **that salesman's** profile, licence, phone and WhatsApp
(desktop card, mobile contact summary, fixed mobile bar), keeps the attribution on
re-share, and routes enquiries from the link to the salesman — without creating
duplicate-content URLs.

| #   | Acceptance criterion                                                                                    | Status | Evidence                                                     |
| --- | ------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------ |
| 1   | `?agent=<valid-slug>` renders the salesman's name/licence/phone/WhatsApp on desktop and mobile surfaces | Done   | `PropertyDecisionActions.test.tsx`, live verifier            |
| 2   | `?agent=<invalid>` falls back to the branch card with 200                                               | Done   | route contract test, live verifier                           |
| 3   | Canonical / JSON-LD URL stays `/property/<number>` with no `agent`                                      | Done   | contract test, live verifier                                 |
| 4   | Admin row/detail generates the exact branded URL and copies it cleanly                                  | Done   | `admin.share-link.test.mjs`, `AgentShareLinkButton.test.tsx` |

## 2. Delivered work packages

| WP    | Scope                                                                                                                                          | Status | Commits / key files                                                                                                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| WP-1  | Shared pure helpers, public route (`validateSearch`, fail-soft agent lookup), contact precedence, analytics, admin UI, lead attribution        | Done   | `f5507d28`; `src/lib/property-share.{js,d.ts}`, `src/routes/property.$listingNo.tsx`, `src/components/property/PropertyDecisionActions.tsx`, `src/components/admin/*`, `src/lib/analytics/events.ts`, `src/lib/neon/website-inquiry.js` |
| WP-2  | Retained live verifier (`npm run test:share-link:live`), implementation + deployment docs, PR prep                                             | Done   | `f5507d28`; `scripts/verify/property-share-live.mjs`                                                                                                                                                                                    |
| WP-3  | Canonical public listing numbers: 301 only for groups with exactly one active offering, alias resolution in the loader, missing-table fallback | Done   | `97208649`; `src/lib/neon/public-data.{ts,server.ts}`, shared `src/lib/neon/public-listing-identity.ts`                                                                                                                                 |
| WP-3b | Admin share/preview links use the canonical public number (batch lookup, same rule, fallback to listing number)                                | Done   | `46e024b5`; `src/lib/neon/admin-data.{ts,server.ts}`, `src/components/admin/AdminPropertyTable.tsx`                                                                                                                                     |
| WP-4  | Multi-offering public numbers (612 active listings in groups with siblings)                                                                    |        | **Decided: 4c** — keep listing URLs; group numbers are not public URLs                                                                                                                                                                  | see §3 |
| WP-5  | Env-gated analytics tag (GA4 direct or GTM), rendered in the SSR shell and inert without an id                                                 | Done   | `src/lib/analytics/vendor.ts`, `src/components/site/AnalyticsTags.tsx`, `src/routes/__root.tsx`; see §4                                                                                                                                 |
| WP-6  | Branded-vs-organic lead attribution: dedicated `share_agent_id` column on inquiries + crm_leads (migration)                                    | Done   | `neon/migrations/20261129190000_inquiry_share_attribution.sql`; see §5                                                                                                                                                                  |

## 3. WP-4 — multi-offering public numbers (decided: 4c)

884 active offerings map to 465 public numbers; 272 numbers resolve to a single
active offering and are canonicalised. The other 612 listings belong to multi-offering
groups (up to 18 siblings). Today:

- `/property/<listing_no>` renders normally and keeps its own canonical URL;
- `/property/<public_listing_no>` for those groups returns 404 (it never worked
  before this feature, so this is not a regression).

**Decision (2026-11-29): option 4c.** Keep the listing URLs as the public surface and
leave multi-offering group numbers as internal identifiers that do not resolve. The
live verifier now asserts this ("multi-offering group numbers are not public URLs"), so
adding an aggregate page later is a deliberate change with a failing test to update
rather than a silent behaviour change.

For reference, the alternatives were:

| Option                       | Behaviour                                                                                                      | Trade-off                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ~~4a~~ Aggregate page        | `/property/<public_no>` lists every active offering with links to each listing page; group page self-canonical | Best UX/SEO for groups, but new public page design and thin-content risk |
| ~~4b~~ Deal-scoped offerings | Redirect to `?deal=sale`/`?deal=rent` offering pages with a switcher                                           | Does not disambiguate groups where several units share one deal type     |
| **4c** Leave as-is (chosen)  | Group numbers stay 404; listing URLs are the public surface                                                    | No work; public numbers remain internal                                  |

Implementation seam for 4a/4b already exists: `fetchPropertyByPublicListingNo`
returns the members when the loader asks, and the router already carries `?deal=`
through redirects and share links.

## 4. WP-5 — env-gated analytics tag (delivered)

`src/lib/analytics/events.ts` emits `listing_view`, `listing_whatsapp_click` and
`listing_share` with `sharedAgentSlug`/`sharedAgentId` to `window.dataLayer` /
`window.gtag` when present. `src/lib/analytics/vendor.ts` now builds the tag and
`src/components/site/AnalyticsTags.tsx` renders it in the SSR shell: `<head>` gets the
loader plus the inline bootstrap that defines `dataLayer`/`gtag`, and `<body>` gets
GTM's `<noscript>` fallback.

- Activate by setting `VITE_GA4_MEASUREMENT_ID` (GA4 measured directly) or
  `VITE_GTM_CONTAINER_ID` (GTM). Both blank — the default — ships no tag at all and
  leaves the page markup unchanged.
- If both are set, GA4 wins: loading GTM as well would double-count every view.
- IDs are pattern-validated; a malformed value is ignored rather than injected.
- The event contract needs no change either way, so the measurement ID is a
  deployment value rather than a code decision.

## 5. WP-6 — branded-vs-organic lead attribution (delivered)

Decision: a **dedicated nullable column**, not a free-text note marker. `inquiries`
and `crm_leads` gain `share_agent_id UUID REFERENCES staff_users(id) ON DELETE SET
NULL` (`neon/migrations/20261129190000_inquiry_share_attribution.sql`, added to the
migration manifest) with partial indexes where it is not null. `persistWebsiteInquiry`
writes the id from the validated `shared_agent` CTE into both rows, so no caller
parameter was added and the atomic single-query write is unchanged.

Reporting no longer has to infer anything from `assigned_agent_id`:

```sql
SELECT a.name_zh,
       count(*) FILTER (WHERE i.share_agent_id IS NOT NULL) AS branded,
       count(*) FILTER (WHERE i.share_agent_id IS NULL)     AS organic
FROM inquiries i
JOIN staff_users a ON a.id = COALESCE(i.share_agent_id, i.assigned_agent_id)
GROUP BY a.name_zh;
```

Deployment: run `npm run neon:migrate` before deploying the code that writes the
column (the deployment note says so). Organic enquiries leave it NULL. If a deploy
lands first, `createWebsiteInquiry` detects the missing column, logs that the
migration is pending, and records the enquiry without the attribution — the public
contact form never fails because of deploy order. The admin leads list surfaces the
attribution as a `分享：<name>` badge next to 來源 (and degrades to no badge before
the migration), so staff can tell branded enquiries from organic ones without a
separate report screen.

## 6. Verification gate

- `.\node_modules\.bin\tsc --noEmit` — only the pre-existing `admin.team.tsx(400)`.
- `npm run test:share-link` — node contracts + 23 bun tests.
- `npm run test:share-link:live` — 37 checks against a production build + live Neon
  (branded rendering, failure fallbacks, canonical/JSON-LD guard, 301 hop with agent
  preserved, ambiguous group no-redirect, multi-offering group numbers staying 404,
  admin alias lookup, lead-routing SQL).
- Area suites: `test:property-experience` (bun half), `test:seo`,
  `test:command-center`, `test:content-copilot`.
- Three suites still fail on the homepage 精選筍盤 / featured-video copy assertions
  (`test:property-experience`, `test:contact`, `test:estate-conversion`); that copy
  rule belongs to the content owner. The four other suites that were failing for
  test-side reasons (`test:corridor`, `test:blog`, `test:team`,
  `test:control-plane`) were repaired test-only and are green — see the
  implementation note.

## 7. Risks & mitigations

- **Lead misattribution** — caller-supplied `shared_agent_id` is honoured only for
  active, publicly listed agents (SQL filter); rate limits unchanged.
- **Duplicate-content SEO** — canonical/JSON-LD pinned to the bare listing URL;
  personalised responses carry no `Cache-Control`.
- **Redirect ambiguity** — 301s only fire for single-active-offering groups.
- **Missing alias tables** — every alias query degrades (`42P01` fallback) so the
  feature is deployable ahead of the data.
- **Stale share links** — unknown/unpublished agents fall back to the branch card;
  never a 404/500.
