# Share → Enquiry Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make shared links visibly personal, record which sharing channel produced each website enquiry, and surface that channel in Admin Leads and Share Performance.

**Architecture:** Keep `?agent=<slug>` as the identity and add an optional validated `via` channel. Carry `via` through the property page to the enquiry payload, add nullable `share_channel` columns with rollout-safe retries, and reuse existing shared-agent assignment/alert behavior. Shortlist and hub links add their own `via` values; lead UI and analytics read the new column through pre-migration-safe projections.

**Tech Stack:** React, TypeScript, TanStack Start/Router, raw Neon PostgreSQL SQL, Node `node:test`, Bun tests, Zod, existing UI components and share helpers.

**Spec:** `docs/superpowers/specs/2026-12-16-share-enquiry-loop-design.md`

## Global Constraints

- Channel enum is exactly `copy`, `whatsapp`, `native`, `poster`, `shortlist`, `hub`.
- Existing links with `agent` and no `via` must keep working and stay unattributed to a channel.
- Invalid/unknown `via` must be dropped, never echoed.
- Canonical URLs and JSON-LD never include `agent`, `deal` or `via`.
- A pre-migration database must still save enquiries without channel attribution.
- WhatsApp follow-up buttons open `wa.me` only; no automatic sending.
- Do not alter lead assignment priority, rate limits, or lead-alert enqueueing.
- Do not store customer PII in share analytics or share events.
- Register every new test file in an existing `test:*` script.
- Do not create git commits unless the user explicitly requests them.

## Review Focus

- An unknown `via` in a copied URL must not break the property page or reach the enquiry row.
- An enquiry on a database without `share_channel` must fall back to agent-only attribution, and then no-attribution attribution, without losing the lead.
- Existing `/property/B059390?agent=andy-hah` links must continue to assign and display Andy.
- A manager sharing for a colleague must keep the colleague as the attributed agent; a channel must not override the server-side role boundary.
- Follow-up and share links must not put phone numbers or customer PII into analytics, URLs or logs.

---

### Task 1: Share channel primitives and follow-up message

**Files:**
- Modify: `src/lib/property-share.js`
- Modify: `src/lib/property-share.d.ts`
- Modify: `src/lib/property-share.test.mjs`
- Create: `src/lib/admin/lead-followup.ts`
- Create: `src/lib/admin/lead-followup.test.ts`

**Interfaces:**
- Produces: `SHARE_VIA_VALUES: readonly ["copy","whatsapp","native","poster","shortlist","hub"]`
- Produces: `normalizeShareVia(value: unknown): ShareChannel | null`
- Produces: `shareChannelLabel(value: unknown): string` (returns `""` for missing/unknown)
- Extends `PropertySharePathInput` and `PropertyShareUrlInput` with `via?: ShareChannel | string | null`
- Extends `PropertyShareSearch` with `via?: ShareChannel`
- Extends `buildPropertySharePath`, `buildPropertyShareUrl`, `buildPropertyShareSearch` to include valid `via`
- Produces: `buildLeadFollowUpMessage(input: { name?: string | null; agentName?: string | null; listingNo?: string | null; listingTitle?: string | null }): string`

- [ ] **Step 1: Write failing helper tests**

Add to `property-share.test.mjs`: `normalizeShareVia` accepts each enum and rejects missing, uppercase-to-normalized values, unknown values, whitespace and non-strings; `buildPropertySharePath({ listingNo: "B059390", agentSlug: "andy-hah", via: "poster" }) === "/property/B059390?agent=andy-hah&via=poster"`; `buildPropertyShareSearch({ agent: "andy-hah", deal: "sale", via: "shortlist", junk: "x" })` returns only valid keys; invalid `via` is omitted; `shareChannelLabel` maps all six values to non-empty zh-HK labels.

Create `lead-followup.test.ts`: message includes customer name when present, agent name, listing number/title when present, and remains natural/generic when listing or name is missing. Assert no phone/email parameter exists in the function signature.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `node --test src/lib/property-share.test.mjs && bun test --no-env-file src/lib/admin/lead-followup.test.ts`

Expected: FAIL because the new helpers/exports do not exist.

- [ ] **Step 3: Implement the pure helpers**

Add `SHARE_VIA_VALUES`, `normalizeShareVia` and `shareChannelLabel` in `property-share.js`; add `via` to `PropertySharePathInput`, `PropertyShareSearch`, `buildPropertySharePath` and `buildPropertyShareSearch`. Labels: `copy: "複製連結"`, `whatsapp: "WhatsApp"`, `native: "手機分享"`, `poster: "海報／QR"`, `shortlist: "精選清單"`, `hub: "代理主頁"`.

Implement `buildLeadFollowUpMessage` in `lead-followup.ts` with a concise Cantonese greeting using optional customer name, agent name, and listing reference.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `node --test src/lib/property-share.test.mjs && bun test --no-env-file src/lib/admin/lead-followup.test.ts`

Expected: PASS.

---

### Task 2: Persist share_channel with rollout-safe intake

**Files:**
- Create: `neon/migrations/20261216130000_share_channel_attribution.sql`
- Modify: `src/lib/control-plane/migration-versions.js`
- Modify: `src/lib/neon/admin-data.ts`
- Modify: `src/lib/neon/admin-data.server.ts`
- Modify: `src/lib/neon/website-inquiry.js`
- Modify: `src/lib/neon/website-inquiry.d.ts`
- Modify: `src/lib/neon/website-inquiry.test.mjs`

**Interfaces:**
- `WebsiteInquiryPersistenceInput` adds `shareChannel?: string | null`
- `websiteInquirySchema` accepts `share_channel: z.enum(["copy","whatsapp","native","poster","shortlist","hub"]).optional().catch(undefined)`
- `createWebsiteInquiry` passes `shareChannel: input.share_channel` into `persistWebsiteInquiry`
- `persistWebsiteInquiry` writes `share_channel` to `crm_leads` and `inquiries` only when a valid shared agent and channel are present
- Add `isMissingShareChannelColumnError(error: unknown): boolean` for 42703 / `share_channel` undefined-column

- [ ] **Step 1: Write failing persistence and migration tests**

Add migration file test assertions: migration is idempotent (`ADD COLUMN IF NOT EXISTS` on both `inquiries` and `crm_leads`), adds indexes, and is listed in `MIGRATION_VERSIONS`.

In `website-inquiry.test.mjs`, add cases that assert:
1. a shared-agent enquiry with `shareChannel: "poster"` writes `share_channel` and the channel value into both inserts;
2. when the DB reports missing `share_channel`, the retry keeps `share_agent_id` and saves the lead;
3. when the DB reports missing `share_agent_id`, the retry saves without either share column;
4. an invalid channel is ignored but the shared agent is still persisted;
5. no shared agent means no `share_channel` is written.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `node --test src/lib/neon/website-inquiry.test.mjs src/lib/control-plane/migration-versions.test.mjs`

Expected: FAIL on the new SQL/migration/channel assertions.

- [ ] **Step 3: Implement migration and retry flow**

Create the additive migration with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS share_channel TEXT` for `inquiries` and `crm_leads`, plus partial indexes. Register it in `MIGRATION_VERSIONS`.

Refactor `persistWebsiteInquiry` to attempt `(withAgent, withChannel)` combinations in order and retry only on the existing/new missing-column predicates. Keep `share_channel` out of the SQL entirely when no valid `shareChannel` is supplied.

Update `admin-data.ts`'s public schema and `admin-data.server.ts` handoff to include the validated optional channel.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `node --test src/lib/neon/website-inquiry.test.mjs src/lib/control-plane/migration-versions.test.mjs`

Expected: PASS.

---

### Task 3: Carry via through the property page and enquiry payload

**Files:**
- Modify: `src/components/property/property-decision.js`
- Modify: `src/components/property/property-decision.d.ts`
- Modify: `src/components/property/PropertyInquiryForm.tsx`
- Modify: `src/routes/property.$listingNo.tsx`
- Modify: `src/components/property/property-decision.test.mjs`
- Modify: `src/routes/property.listing-detail.contract.test.mjs`

**Interfaces:**
- `buildPropertyInquiryPayload` accepts `shareChannel?: string | null` and includes `share_channel` only when `normalizeShareVia` accepts it and `sharedAgentId` is present
- `PropertyInquiryForm` accepts `shareChannel?: string | null` and `sharedAgentName?: string | null`; when `sharedAgentName` is present it renders “你正在向 {name} 查詢，回覆會直接交俾佢。”
- Property page passes `shareChannel={search.via}` and `sharedAgentName={sharedAgentName}` to the form

- [ ] **Step 1: Write failing payload and route-tests**

Add tests to `property-decision.test.mjs` asserting valid `shareChannel` produces `share_channel`, invalid/missing values are omitted, and a channel without `sharedAgentId` is omitted. Add a route contract assertion that `PropertyInquiryForm` receives `search.via` and shared agent name.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `node --test src/components/property/property-decision.test.mjs src/routes/property.listing-detail.contract.test.mjs`

Expected: FAIL because the payload/form/route props are missing.

- [ ] **Step 3: Implement propagation**

Update `buildPropertyInquiryPayload` and its declarations; update `PropertyInquiryForm` to pass `shareChannel` and show the shared-agent helper sentence; update the property route to read `search.via`, derive `sharedAgentName`, and pass both props.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `node --test src/components/property/property-decision.test.mjs src/routes/property.listing-detail.contract.test.mjs`

Expected: PASS.

---

### Task 4: Show personal referral context on the property page

**Files:**
- Create: `src/components/property/PropertyShareIntro.tsx`
- Create: `src/components/property/PropertyShareIntro.test.tsx`
- Modify: `src/routes/property.$listingNo.tsx`
- Modify: `src/components/property/PropertyDecisionActions.tsx`
- Modify: `src/components/property/PropertyDecisionActions.test.tsx`
- Modify: `src/routes/property.listing-detail.contract.test.mjs`

**Interfaces:**
- `PropertyShareIntro` accepts `agent` (public agent shape with id/slug/name/avatar/licence/branch), `whatsappHref`, and `onInquiry: () => void`; renders nothing without an agent
- `PropertyDecisionActions` and `PropertyMobileContactSummary` show “由 {name} 負責” when `sharedAgent` exists, otherwise retain “負責經紀”

- [ ] **Step 1: Write failing component tests**

Create SSR tests for `PropertyShareIntro`: renders agent name, recommendation copy, WhatsApp link and inquiry button; returns empty markup without an agent. Update `PropertyDecisionActions.test.tsx` to assert the shared-agent card heading and unchanged generic heading for organic listings. Add a route contract asserting the intro is rendered only for an available shared listing.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `bun test --no-env-file src/components/property/PropertyShareIntro.test.tsx src/components/property/PropertyDecisionActions.test.tsx && node --test src/routes/property.listing-detail.contract.test.mjs`

Expected: FAIL due to the missing component/headings.

- [ ] **Step 3: Implement the personal referral UI**

Build `PropertyShareIntro` with the existing agent avatar fallback, concise “由 {name} 為你推薦” copy, branch/licence line, direct WhatsApp link, and a “查詢此樓盤” button wired to `focusInquiry`. Insert it near the top of `property.$listingNo.tsx` only when `sharedAgent && !isUnavailable`. Update both contact card titles/aria labels for shared agents.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `bun test --no-env-file src/components/property/PropertyShareIntro.test.tsx src/components/property/PropertyDecisionActions.test.tsx && node --test src/routes/property.listing-detail.contract.test.mjs`

Expected: PASS.

---

### Task 5: Add channel-specific links and shortlist enquiry action

**Files:**
- Modify: `src/components/admin/AgentShareLinkButton.tsx`
- Modify: `src/components/admin/AgentShareLinkButton.test.tsx`
- Modify: `src/components/admin/AgentSharePosterDialog.tsx`
- Modify: `src/lib/property-shortlist.js`
- Modify: `src/lib/property-shortlist.d.ts`
- Modify: `src/lib/property-shortlist.test.mjs`
- Modify: `src/routes/shortlist.tsx`
- Modify: `src/routes/agents_.$slug.tsx`
- Modify: `src/routes/shortlist.contract.test.mjs`
- Modify: `src/routes/admin.share-link.test.mjs`

**Interfaces:**
- `AgentShareLinkButton` derives copy/whatsapp/native/poster URLs with `via=copy|whatsapp|native|poster` while retaining the base URL for `data-share-url`, preview and existing canonical assertions; adds `data-share-url-copy`, `data-share-url-whatsapp`, `data-share-url-native`, `data-share-url-poster`; `showUrl` displays the `via=copy` URL
- Poster dialog receives/uses the `via=poster` URL for its QR code
- Shortlist property links include `via=shortlist`
- Agent hub property links include `via=hub`
- `buildShortlistEnquiryMessage({ listingNos: string[]; listingCount: number }): string`
- Shortlist page adds a manual WhatsApp enquiry CTA built with `buildShortlistEnquiryMessage`

- [ ] **Step 1: Write failing link/contract tests**

Update `AgentShareLinkButton.test.tsx`: copy URL, WhatsApp decode, native share and poster URL each contain the correct `via`; preview still opens the base branded link. Add a role-boundary assertion that an agent's channel links always carry their own slug and a manager-selected colleague's links carry the colleague's slug (the channel never changes identity). Add helper tests for shortlist enquiry message. Add contract assertions for shortlist/hub `via` values and the shortlist WhatsApp CTA.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `bun test --no-env-file src/components/admin/AgentShareLinkButton.test.tsx && node --test src/lib/property-shortlist.test.mjs src/routes/shortlist.contract.test.mjs src/routes/admin.share-link.test.mjs`

Expected: FAIL on missing `via` links and shortlist CTA.

- [ ] **Step 3: Implement channel-specific links**

In `AgentShareLinkButton`, compute channel URLs from the base share URL using `buildPropertyShareUrl`/`buildPropertySharePath`; copy uses `via=copy`, WhatsApp message uses `via=whatsapp`, native uses `via=native`, and poster/QR uses `via=poster`. Pass the poster URL into `AgentSharePosterDialog`. Add `via=shortlist` and `via=hub` on the respective listing links. Add `buildShortlistEnquiryMessage` and render the shortlist manual WhatsApp CTA using the existing normalized agent phone/fallback.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `bun test --no-env-file src/components/admin/AgentShareLinkButton.test.tsx && node --test src/lib/property-shortlist.test.mjs src/routes/shortlist.contract.test.mjs src/routes/admin.share-link.test.mjs`

Expected: PASS.

---

### Task 6: Show sharing channel in Admin Leads and add manual WhatsApp follow-up

**Files:**
- Modify: `src/lib/neon/admin-data.types.ts`
- Modify: `src/lib/neon/admin-data.server.ts`
- Modify: `src/lib/neon/admin-pagination-query.ts`
- Modify: `src/routes/admin.leads.tsx`
- Create: `src/routes/admin.leads.share.test.mjs`

**Interfaces:**
- `AdminLeadRow` adds `share_channel: string | null`
- Lead list/pagination/detail projections expose `share_channel` via `to_jsonb(...)->>'share_channel'` so pre-migration reads return NULL; detail also projects `share_agent_id`/`share_agent_name`
- Shared-lead badge text becomes `分享：{agent} · {channelLabel}` when a valid channel exists
- Lead detail shows a manual `WhatsApp 跟進` link only when a customer phone exists and `staff_phone` is not true

- [ ] **Step 1: Write failing lead contract tests**

Create `admin.leads.share.test.mjs` asserting:
1. the row badge uses `shareChannelLabel` and retains agent-only fallback;
2. the lead projections include `share_channel` safely;
3. detail renders a manual `toWhatsAppHref` follow-up only for customer phones;
4. the follow-up message uses `buildLeadFollowUpMessage` and the follow-up button does not call a send API.

- [ ] **Step 2: Run the focused test to verify failure**

Run: `node --test src/routes/admin.leads.share.test.mjs`

Expected: FAIL because the channel field/label/follow-up are missing.

- [ ] **Step 3: Implement lead display and follow-up**

Add `share_channel` to types and projections using `to_jsonb` extraction, and ensure `fetchAdminLead` also returns `share_agent_id`/`share_agent_name` alongside the channel. Update the lead row badge and detail copy. Add a conditional `Button asChild` anchor using `toWhatsAppHref` and `buildLeadFollowUpMessage`; use the assigned agent name where available and guard against staff numbers.

- [ ] **Step 4: Run the focused test to verify pass**

Run: `node --test src/routes/admin.leads.share.test.mjs`

Expected: PASS.

---

### Task 7: Add channel-level outcomes to Share Performance

**Files:**
- Modify: `src/lib/analytics/share-events.ts`
- Modify: `src/lib/analytics/share-events.server.ts`
- Modify: `src/components/admin/analytics/SharePerformancePanel.tsx`
- Modify: `src/lib/analytics/share-events.test.ts`
- Modify: `src/components/admin/analytics/SharePerformancePanel.test.tsx`

**Interfaces:**
- `ShareAnalyticsReport` adds `channels: Array<{ channel: ShareChannel | "unknown"; inquiries: number; leads: number }>`
- `mergeShareAnalyticsRows` and report assembly preserve existing agent totals and add channel outcome totals
- Panel renders a compact “分享渠道帶來嘅查詢” table with channel labels (via `shareChannelLabel` from `property-share.js`), inquiries and leads, plus unavailable/empty states

- [ ] **Step 1: Write failing analytics/panel tests**

Extend `share-events.test.ts` with channel outcome merging (including `unknown` for null/invalid channels and integer validation). Extend `SharePerformancePanel.test.tsx` to assert the channel table shows labels, counts, and explicit empty/unavailable states.

- [ ] **Step 2: Run the focused tests to verify failure**

Run: `bun test --no-env-file src/lib/analytics/share-events.test.ts src/components/admin/analytics/SharePerformancePanel.test.tsx`

Expected: FAIL because channel outcomes/UI are missing.

- [ ] **Step 3: Implement channel outcome aggregation and display**

Add a grouped outcome query using `to_jsonb(i)->>'share_channel'` and `to_jsonb(l)->>'share_channel'` (safe before migration). Merge/sum valid enum values and collapse missing/invalid to `unknown`. Add the channel table to the panel while keeping the existing attribution caveat and agent totals.

- [ ] **Step 4: Run the focused tests to verify pass**

Run: `bun test --no-env-file src/lib/analytics/share-events.test.ts src/components/admin/analytics/SharePerformancePanel.test.tsx`

Expected: PASS.

---

### Task 8: Final wiring and verification

**Files:**
- Modify: `package.json` test scripts so every new test file is registered
- Verify all changed files

- [ ] **Step 1: Register new tests**

Ensure `src/lib/admin/lead-followup.test.ts`, `src/components/property/PropertyShareIntro.test.tsx`, `src/routes/admin.leads.share.test.mjs`, and any migration contract test are named in appropriate `test:*` scripts.

- [ ] **Step 2: Run focused and broader suites**

Run: `npm run test:share-link`, `npm run test:property-experience`, `npm run test:analytics`, `npm run test:control-plane`, `npm run typecheck`, `npm run lint`.

Expected: all pass; lint may show only pre-existing warnings.

- [ ] **Step 3: Run production build and formatting**

Run: `npm run build` and `npx prettier --check` on changed files.

Expected: build succeeds and formatting is clean.
