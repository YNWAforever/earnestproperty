# Share Results Board (Phase 5C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give admins and managers a read-only board of share enquiries, booked viewings, and won enquiries per share salesperson, with each number linking to the matching enquiries.

**Architecture:** One migration adds `crm_leads.closed_won_at`. Three existing lead writes maintain it. A new admin/manager server read aggregates `crm_leads`, viewing `crm_activities`, and `closed_won_at` in Hong Kong periods; a new workflow route renders the rows; the leads list gains matching URL-backed share filters.

**Tech Stack:** TanStack Start server functions, raw Neon SQL, Zod/TanStack search params, PGlite, owned Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-share-results-board-design.md`

## Global Constraints

- Start from latest `main` after PR #410 (`025b9fb6`). Do not build on the stale `feat/salesman-property-share-link` checkout.
- The new read rejects anyone without role `admin` or `manager` with 403. Hiding the tab is not the gate.
- Periods use `Asia/Hong_Kong`. 本週 is Monday 00:00 inclusive to next Monday 00:00 exclusive; 本月 is the calendar month; 累計 has no start.
- One `crm_leads` row belongs to exactly one row: its `share_agent_id`, or 直接查詢 when null.
- 已約睇樓 counts a lead once when it has a viewing activity created in the period. 已成交 for week/month requires current `stage='closed_won'` and `closed_won_at` in period; 累計 accepts any current `closed_won` lead.
- Existing `closed_won` leads are not backfilled.
- Copy: tab 分享成效, columns 分享查詢 / 已約睇樓 / 已成交, periods 本週 / 本月 / 累計, last row 直接查詢. Never use 成交, 未分配, or 未分派.
- Every new test file is named in a `package.json` `test:*` script.

## Review Focus

- A legacy `closed_won` lead with null `closed_won_at` appears only in 累計.
- Editing a lead that is already `closed_won` does not rewrite `closed_won_at`.
- A lead closed, reopened, and closed again counts only in the new period.
- Several viewing activities on one lead count once, and a viewing on a `closed_lost` lead still counts.
- A number on the board and the matching leads-list page show the same total and cannot drift.

## File Structure

- `neon/migrations/20261218130000_crm_lead_closed_won_at.sql` — new nullable timestamp.
- `src/lib/control-plane/migration-versions.js` — register migration.
- `src/lib/neon/admin-data.server.ts` — maintain `closed_won_at`; add `getShareResults`.
- `src/lib/neon/admin-data.ts` — add `fetchShareResults` server function.
- `src/lib/neon/admin-data.types.ts` — share result types if not kept beside the pure helpers.
- `src/lib/admin/share-results.ts` — period types, normalization, row order and typed link parameters.
- `src/lib/neon/share-results-sql.ts` — shared period and outcome predicates for the board and leads list.
- `src/lib/neon/admin-pagination.ts` — validate `share`, `outcome`, `period` for leads.
- `src/lib/neon/admin-pagination-query.ts` — enforce the shared share-outcome predicate on leads.
- `src/routes/admin.leads_.share-results.tsx` — 分享成效 page.
- `src/components/admin/CustomerWorkflowNav.tsx` — add the 分享成效 tab under the existing manager flag.
- `src/lib/admin/glossary.ts` — add the approved labels.
- `src/routes/admin.leads.tsx` — carry the share filters in URL state and show their chips.
- `src/lib/neon/share-results.db.test.mjs` — PGlite coverage for writer timestamps, periods, and counts.

### Task 1: Closed-won timestamp

**Files:** create the migration; modify the migration list, `admin-data.server.ts`, and add PGlite cases in `share-results.db.test.mjs`; extend `test:command-center` to run the new file.

**Interfaces:**
- `crm_leads.closed_won_at timestamptz NULL`.
- `updateAdminLead`, `bulkUpdateAdminLeads`, and `markAdminLeadQuality` keep it accurate.

- [ ] **Step 1:** Write failing PGlite tests: `new` to `closed_won` sets the timestamp; editing while `closed_won` keeps it; leaving `closed_won` clears it; closing again sets a new one; bulk stage updates behave the same and an assignee-only bulk leaves timestamp untouched; quality mark clears it; unmark does not invent one.
- [ ] **Step 2:** Run `node --experimental-test-module-mocks --test src/lib/neon/share-results.db.test.mjs` and confirm the new assertions fail.
- [ ] **Step 3:** Add the migration and register it in `MIGRATION_VERSIONS`. Update the three writers with conditional `closed_won_at` assignments. `updateAdminLead`: set `now()` when leaving a non-`closed_won` stage for `closed_won`, `NULL` for any non-`closed_won` target, otherwise preserve. `bulkUpdateAdminLeads`: only when the stage flag is set. `markAdminLeadQuality`: clear when marking; leave as-is when unmarking.
- [ ] **Step 4:** Re-run the PGlite file and `node --test src/lib/control-plane/migration-versions.test.mjs`.
- [ ] **Step 5:** Commit.

### Task 2: Share results read model

**Files:** create `src/lib/admin/share-results.ts`; modify `admin-data.server.ts`, `admin-data.ts`; add PGlite cases.

**Interfaces:**
- `SHARE_RESULTS_PERIODS = ["week", "month", "all"] as const`; `ShareResultsPeriod`; `ShareResultRow { key: string; staffId: string | null; name: string; shareEnquiries: number; viewings: number; closedWon: number }`; `ShareResultsData { period; generatedAt; rows }`.
- `getShareResults(period, actor)` (server) and `fetchShareResults({ period })` (client wrapper calling `requireStaff(["admin","manager"])`).
- `normalizeShareResults(rows, period)` adds a zero 直接查詢 row when missing, drops other all-zero rows, sorts by share enquiries desc then name, and keeps 直接查詢 last.
- `shareResultSearch(row, outcome, period)` provides typed search parameters for `/admin/leads?share=direct|staffId&outcome=share|viewing|won&period=...`.

- [ ] **Step 1:** Write failing PGlite tests using fixed inserts relative to Hong Kong week/month bounds: shared lead in week counts; previous-week lead counts only in month/all; viewing activity on an older lead counts once; two viewings on one lead count once; closed_won_at inside/outside period; legacy win only in all; direct row present and last; unknown staff name renders 代理; agent actor rejects with 403.
- [ ] **Step 2:** Run the new test file and confirm failure.
- [ ] **Step 3:** Implement one SQL statement in `getShareResults` that computes per-lead period flags and groups by `share_agent_id` (null group = direct), using `date_trunc('week', now() AT TIME ZONE 'Asia/Hong_Kong')` and month equivalents for bounds. Keep role guard in the server read as well as the wrapper. Add the pure helpers and client server function.
- [ ] **Step 4:** Re-run tests and typecheck.
- [ ] **Step 5:** Commit.

### Task 3: Leads list click-through filters

**Files:** modify `admin-pagination.ts`, `admin-pagination-query.ts`, `src/routes/admin.leads.tsx`; add tests in `share-results.db.test.mjs` and `admin-pagination.test.mjs`.

**Interfaces:**
- Lead page input accepts optional `share` (`"direct"` or UUID), `outcome` (`"share"|"viewing"|"won"`), `period` (`"week"|"month"|"all"`); reject invalid values.
- Lead list URL carries the same three optional params; clearing them removes the filter.

- [ ] **Step 1:** Write failing tests: invalid share/outcome/period rejected; a lead page with `share/outcome/period` returns the same rows/total as the corresponding board cell for each outcome and period, including direct and staff rows.
- [ ] **Step 2:** Add validation and allow keys for `leads`; add computed period predicates to the leads query source and apply filters after the existing scope checks (agents remain limited to their own rows).
- [ ] **Step 3:** Extend `LeadFilters`, defaults, `parseLeadFilters`, `pageInput`, and filter chips in `admin.leads.tsx` so the URL state is preserved and visible. Use the shared predicate helpers, not a copy.
- [ ] **Step 4:** Run pagination and share-results tests, typecheck, and the existing admin lead UI tests.
- [ ] **Step 5:** Commit.

### Task 4: 分享成效 page

**Files:** create `src/routes/admin.leads_.share-results.tsx`; modify `CustomerWorkflowNav.tsx`, `glossary.ts`, route fixture `scripts/browser-fixtures/admin-layout/*`, and owned UI tests.

**Interfaces:** The `/admin/leads/share-results` route defaults to `week`, uses the admin/manager guard from 主管優先跟進, reads `fetchShareResults` and builds links with `shareResultSearch`.

- [ ] **Step 1:** Add failing browser/component assertions: tab appears beside 主管優先跟進 for admin/manager and not for agent; table renders the three columns and three period buttons; direct row always visible; a zero staff row absent; clicking a cell navigates to `/admin/leads` with share/outcome/period filters and list shows matching count.
- [ ] **Step 2:** Implement the page using existing table/card/button primitives, loading/error states, and glossary labels. Extend `CustomerWorkflowNav` with the 分享成效 item under `showCommandCenter`.
- [ ] **Step 3:** Update owned route fixtures to register the new route and return example rows for admin/manager.
- [ ] **Step 4:** Run the owned Chromium spec and verify no console or accessibility errors.
- [ ] **Step 5:** Commit.

### Task 5: Release verification

- [ ] Run `npm run test:command-center`, `npm run test:transactions`, pagination tests, TypeScript, ESLint, Prettier, and production build.
- [ ] Review diff; commit, push, open PR; wait for CI and migration drift; merge to `main`.
- [ ] Deploy production, confirm the exact merge SHA is Ready on `www.earnestproperty.com`, then read-only verify the board as admin/manager and confirm agents receive 403.
