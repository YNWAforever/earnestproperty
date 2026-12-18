# Website Share Attribution Verification and Hardening Plan

> **For agentic workers:** Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove and harden automatic attribution for website-form enquiries arriving from a Sales colleague's personal property link, without changing private WhatsApp or phone behaviour.

**Architecture:** Reuse the existing `agent`/`via` link primitives, property form payload, `website-inquiry.js` persistence and `getShareResults` board. Fix the browser retry digest so attribution context does not create a new pending identity. Add a real-browser form test and strengthen the owned Postgres integration test through the manager board.

**Tech Stack:** TanStack Start, React form components, Vite-owned browser fixture, Playwright, Bun integration test with isolated PostgreSQL, PGlite unit/contract suites.

**Spec:** `docs/superpowers/specs/2026-12-19-share-website-attribution-design.md`

## Global Constraints

- Keep Sales private WhatsApp and phone numbers unchanged.
- Do not add or change schema; all share attribution columns are already migrated.
- No customer PII in logs, analytics or test fixtures; use synthetic contacts and agents only.
- Any invalid attribution input fails soft and never blocks or loses the website enquiry.

## Review Focus

- A browser-retried submission after a lost response keeps one ID when attribution context or the honeypot changes, with original committed attribution preserved by the server.
- A real rendered property form opened for a shared agent sends the correct `shared_agent_id` and channel to the server client.
- An owned Postgres submission stores attribution on both `inquiries` and `crm_leads`, and manager 分享成效 counts it in the colleague's row rather than 直接查詢.
- Organic, invalid-agent and hidden/inactive-agent submissions remain direct and still save.

## File Structure

- `src/lib/inquiry-submission.ts` — retry digest context exclusions.
- `src/lib/inquiry-submission.test.mjs` — lost-response retry regression.
- `scripts/browser-fixtures/public-forms/main.tsx` — real property form fixture reads optional share preview props from the page URL.
- `e2e/public-form-feedback.spec.ts` — browser assertion for payload attribution.
- `src/lib/neon/share-attribution.integration.test.mjs` — owned DB assertions for attribution, channel, and manager board.

### Task 1: Retry identity with attribution context

**Files:** modify `src/lib/inquiry-submission.ts`, `src/lib/inquiry-submission.test.mjs`.

**Interfaces:** `submitWithInquiryIdentity(payload, submit, storage)` continues returning the submit result and preserving only an opaque ID plus digest in storage.

- [x] **Step 1:** Add a failing test where the first submit with `shared_agent_id`, `agentId`, `share_channel` and an empty honeypot loses its response, then a retry uses a different agent/choice/honeypot. Assert both calls receive the same `submissionId`, the retry carries its new attribution context, and the pending key clears after success.
- [x] **Step 2:** Run `node --test src/lib/inquiry-submission.test.mjs` and confirm the new test fails because the IDs differ.
- [x] **Step 3:** Exclude `shared_agent_id`, `agentId`, `website` (alongside existing `submissionId`, `listingNo`, `share_channel`) from the pending digest; comment that these are retry context and server replay hash excludes them.
- [x] **Step 4:** Re-run `node --test src/lib/inquiry-submission.test.mjs` and confirm all pass.

### Task 2: Browser proof and owned database integration

**Files:** modify `scripts/browser-fixtures/public-forms/main.tsx`, `e2e/public-form-feedback.spec.ts`, `src/lib/neon/share-attribution.integration.test.mjs`.

- [x] **Step 1:** Extend the public-forms fixture `PropertyInquiryForm` to accept `sharedAgentId`, `via` and `sharedAgentName` from its page query only for the fixture preview; defaults remain unattributed.
- [x] **Step 2:** Add a Playwright case at both owned viewports with a test shared agent and `via=poster`, assert the personal referral sentence appears, fill and submit the property form, assert success, and inspect the recorded server call for `shared_agent_id`, `share_channel`, `property_id`, name and phone.
- [x] **Step 3:** Extend `share-attribution.integration.test.mjs` so branded website submissions include `share_channel: "poster"`, assert both `inquiries` and `crm_leads` store `share_agent_id` + `share_channel` while organic stays null, and assert manager `getShareResults("all")` increments the shared colleague's share count by one while direct increases by one.
- [x] **Step 4:** Run the owned public-form browser test (38 passed) and the owned Postgres attribution test (1 passed, including manager board).

### Task 3: Full verification and release

- [x] Run focused Node/Bun tests: `test:share-link`, `test:property-experience`, `test:public-forms:ui`; run TypeScript, targeted ESLint, Prettier check, `test:control-plane` (wiring), `test:lead-integrity`, and production build. All passed.
- [ ] Review diff for unintended private-WhatsApp/WozTell changes or schema changes. Commit, push, open a draft PR, inspect CI and migration drift.
- [ ] After required checks pass, merge to `main` and verify Vercel production success for the merge SHA. Live verification is read-only: confirm a branded property link renders the right agent/referral form and do not submit a production enquiry. Report explicitly that real Sales private WhatsApp/phone contacts are not automatically attributed.
