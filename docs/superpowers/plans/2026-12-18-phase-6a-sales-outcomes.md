# Phase 6A Sales Outcomes Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Sales record 已約睇樓 once and 已成交 on their own assigned leads so the live 分享成效 board reflects real outcomes.

**Architecture:** A new idempotent server mutation records one `viewing` activity under a row lock on the lead. The existing `updateAdminLead` stage path remains the sole win writer. The existing lead detail panel gains the 已約睇樓 control and labels the existing won action 已成交. No migration or board query change is needed.

**Tech Stack:** TanStack Start server functions, raw Neon SQL, PGlite integration tests, owned Playwright browser fixtures.

**Spec:** `docs/superpowers/specs/2026-12-18-sales-outcomes-design.md`

## Global Constraints

- Only admin, manager or assigned agent may record viewing. Non-owner and unassigned agent requests refuse with 403 and insert nothing.
- At most one viewing activity per lead, even across concurrent requests. Existing viewing activities are reused, not duplicated.
- Viewing never changes stage, timestamps, owner or share attribution. Winning keeps the existing stage save and `closed_won_at` rules.
- Preserve unsaved draft fields when the viewing action refreshes detail; ignore responses after a workspace changes.
- No new schema migration, WhatsApp send path, or share attribution change.

## Review Focus

- A double click or two concurrent requests on one lead create exactly one viewing and both report success.
- An agent trying another agent's lead or an unassigned lead cannot mutate it, while admin/manager can record.
- A pre-existing manager-recorded viewing causes the button and mutation to report already recorded without adding a row.
- An unsaved form draft survives clicking 已約睇樓, and a stale or failed refresh does not overwrite newer panel state.
- Winning uses existing optimistic stage saving, and a won timestamp is not rewritten merely by recording a viewing.

## File Structure

- `src/lib/neon/admin-write-schemas.ts` — `adminLeadViewingSchema` input contract.
- `src/lib/neon/admin-data.types.ts` — `AdminLeadViewingResult` shape.
- `src/lib/neon/admin-data.server.ts` — `recordAdminLeadViewing` row-lock and idempotent insert with audit.
- `src/lib/neon/admin-data.ts` — `recordAdminLeadViewing` staff server function and client wrapper.
- `src/routes/admin.leads.tsx` — 已約睇樓 action with recorded state, 已成交 label, request/lifetime guards.
- The no-link and daily-work browser fixture API modules — fixture support; no real provider or Auth.
- `src/lib/neon/lead-outcomes.db.test.mjs` — PGlite server tests.
- `src/lib/neon/lead-outcomes.owned.db.test.mjs` — real concurrent PostgreSQL regression.
- `e2e/admin-layout.spec.ts` — owned browser flow and mobile fit.
- `package.json` — wire the PGlite test into `test:lead-integrity` and the concurrent test into `test:lead-integrity:db`.

### Task 1: Idempotent viewing server mutation

**Files:** modify `admin-write-schemas.ts`, `admin-data.types.ts`, `admin-data.server.ts`, `admin-data.ts`, `admin-data.contract.test.mjs`, `admin-write-schemas.test.ts`, `package.json`; create `src/lib/neon/lead-outcomes.db.test.mjs` and `src/lib/neon/lead-outcomes.owned.db.test.mjs`.

**Interfaces:**

- `recordAdminLeadViewing(input: { lead_id: string }, actor: StaffAccess): Promise<AdminLeadViewingResult>`
- `AdminLeadViewingResult = { ok: true; id: string; alreadyRecorded: boolean }` (server errors are Responses 403/404).
- Wrapper `recordAdminLeadViewing(options: { data: { lead_id: string } })` with Zod strict validation and `requireStaff(["admin","manager","agent"])`.

- [x] **Step 1:** Add PGlite tests covering: agent own lead inserts one viewing row with actor and contact and returns `alreadyRecorded:false`; second call returns true with same id and still one row; existing viewing reused; other agent / unassigned / viewer refused with 403 and zero inserts; admin can record on another's lead; lead stage, owner, share attribution, updated_at and version unchanged; manager 分享成效 direct-row viewings increment once and repeat call does not increment again.
- [x] **Step 2:** Run the new test file and confirm the missing export / behavior failures.
- [x] **Step 3:** Add the strict schema, type, server mutation and wrapper. Lock the lead row (`SELECT ... FOR UPDATE`) in the first transaction statement, validate role/ownership from that row, then insert the viewing only if no existing viewing and only while assignment still matches scope. Keep the audit insert in the same statement as the activity. Return the existing activity as already recorded. Reuse the existing stage save path for 已成交.
- [x] **Step 4:** Add the client export to the contract list, add the strict schema case, and wire the tests into `test:lead-integrity` / `test:lead-integrity:db`. Run PGlite, schema, and owned Postgres concurrent tests; both simultaneous calls succeed with exactly one row, one new-write result and one already-recorded result.

### Task 2: Sales detail controls and browser-backed coverage

**Files:** modify `src/routes/admin.leads.tsx`, the no-link and daily-work browser fixture API modules, and `e2e/admin-layout.spec.ts`.

**Interfaces:** `recordAdminLeadViewing` from `@/lib/neon/admin-data`; button 已約睇樓 disabled while recorded or mutating; recorded label 已記錄睇樓; existing won action labelled 已成交.

- [x] **Step 1:** Add owned browser tests: agent opens own lead, sees enabled 已約睇樓 and 已成交 in the top outcome area, clicks 已約睇樓 once, timeline shows one viewing record and button disables as 已記錄睇樓; an unsaved internal draft survives; clicking 已成交 sends stage `closed_won`; mobile width 320/390 keeps the outcome controls and panel within viewport and touch targets without increasing the pinned footer height.
- [x] **Step 2:** Implement fixture exports: no-link rejects mutations; daily-work models one viewing per lead, records actor, returns already-recorded on repeat, and maps `fetchAdminLead` activity types from input. Wire the UI handler with request id / workspace lifetime / target lead guards, refresh detail only, and error toasts.
- [x] **Step 3:** Run the owned browser suite (431 layout/daily-work cases) and re-run the PGlite server tests; fix mobile footer measurement during the sheet entrance transition.

### Task 3: Verification and release

- [x] Run `npm run test:command-center`, `npm run test:lead-integrity`, `npm run test:transactions`, `npm run typecheck`, targeted `eslint`, Prettier check, `npm run test:control-plane`, `npm run test:staff-server-fn`, `npm run test:lead-integrity:db`, `npm run build`, and owned browser tests. All passed; full layout/daily-work run had 431 passing cases.
- [ ] Review the full diff, commit on `codex/admin-phase-6a-sales-outcomes-20261218`, push, open a draft PR; wait for CI and migration checks.
- [ ] After checks pass, merge to `main` and verify production deployment for the merge SHA. Live verification must not write to real customer leads; report exactly what was verified read-only and what remains covered only by isolated tests.
