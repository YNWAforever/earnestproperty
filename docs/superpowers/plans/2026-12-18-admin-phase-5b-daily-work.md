# Admin Phase 5B.1–5B.3 Implementation Plan

> **For agentic workers:** Execute task-by-task and keep the public read contracts tested. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify waiting-work classification across the admin, add a focused sales daily workbench, and simplify the WhatsApp inbox filters while preserving private-follow-up reality.

**Architecture:** One shared conversation-awaiting rule and one staff-scoped attention count endpoint feed the sidebar, overview workbench, inbox chips, and task lists. New daily-task kinds cover pending handoffs and due follow-ups without adding automatic sends or changing lead/conversation write paths.

**Tech Stack:** TanStack Start, React, raw Neon SQL, Zod, Playwright owned fixtures, PGlite/Postgres tests.

**Spec:** Approved Phase 5B.1 + 5B.2 + 5B.3 brainstorm (2026-12-18): unified rules, Sales daily workbench, simplified WhatsApp Inbox; Sales mainly follow up by private WhatsApp/phone.

## Global Constraints

- Do not add automatic closing, follow-up logging, outbound sends, or data deletion in this batch.
- Keep existing permissions, `wa_can_read_*` gates, test/staff exclusions, and profile scopes unchanged.
- Keep legacy inbox deep links and search params working; new filters stay URL-backed.
- Do not add a migration unless the data model proves it necessary. Prefer preview-safe reads over new columns.
- Keep copy concise; explain that 「待回覆」 only counts system-recorded human replies and private follow-ups belong in CRM notes.

## Review Focus

- A bot/greeting outbound must not clear an awaiting inquiry (`first_human_response_at` remains null).
- Internal test contacts and staff/number recipients stay out of counts and actionable queues.
- A closed conversation with a fresh awaiting inquiry/customer message still surfaces consistently.
- Handoff counts and the inbox 待接手 filter match the signed-in staff's actionable notifications.
- Workbench and inbox counts use the same scope and rules for admin, manager, and agent.

### Task 1: Unified waiting-work rules (5B.1)

**Files:**
- Create: `src/lib/admin/daily-work.ts`
- Create: `src/lib/neon/conversation-work-sql.ts`
- Modify: `src/lib/neon/admin-data.server.ts`
- Modify: `src/lib/neon/admin-pagination.ts`
- Modify: `src/lib/neon/admin-pagination-query.ts`
- Test: `src/lib/neon/admin-attention.db.test.mjs`
- Test: `src/lib/neon/admin-pagination.test.mjs`

- [ ] Add pure bucket/label/status validation helpers + SQL fragments shared by counts and the inbox.
- [ ] Update `getAdminAttentionCounts` to use the shared awaiting rule and return urgent/backlog/handoff/today-followup counts.
- [ ] Add `urgent`, `backlog`, `handoff` inbox filters and `handoff_state`; exclude internal tests from actionable totals/filters.
- [ ] Add `getAdminDailyTasks` returning priority/backlog tasks for conversations, leads, actionable handoffs, and due follow-ups.
- [ ] Extend PGlite coverage and run `node --test src/lib/neon/admin-attention.db.test.mjs src/lib/neon/admin-pagination.test.mjs`.

### Task 2: Sales daily workbench (5B.2)

**Files:**
- Modify: `src/lib/neon/admin-data.types.ts`
- Modify: `src/lib/neon/admin-data.ts`
- Modify: `src/routes/admin.index.tsx`
- Test: `e2e/admin-daily-work.spec.ts`
- Fixture: `scripts/browser-fixtures/no-link/synthetic-api.ts`
- Contract tests: `src/routes/admin.routes.test.mjs`, `src/lib/neon/admin-data.contract.test.mjs`

- [ ] Add 待回覆 / 待接手 / 今日跟進 tiles sourced from the shared attention store.
- [ ] Show priority tasks without the old ten-item cap and expose older backlog through a collapsible region + full-list link.
- [ ] Add task renderers/links for conversations, leads, handoffs, and follow-ups.
- [ ] Update owned fixtures and browser coverage.

### Task 3: Simplified WhatsApp Inbox (5B.3)

**Files:**
- Modify: `src/routes/admin.whatsapp.tsx`
- Test: `e2e/admin-layout.spec.ts`, `e2e/admin-whatsapp-mobile.spec.ts`, `scripts/test-whatsapp-no-link-synthetic-browser.mjs`
- Fixture: `scripts/browser-fixtures/no-link/synthetic-api.ts`

- [ ] Replace the primary status select with URL-backed chips: 全部 / 待回覆 N / 我的對話 / 待接手 N / 歷史積壓 N, plus a 更多篩選 disclosure for advanced filters.
- [ ] Keep search visible and add the private-follow-up helper line.
- [ ] Show handoff state on rows and remove the page-only awaiting banner.
- [ ] Update browser tests for chips, filtering, empty states, mobile layout, and URL reload.

### Final Verification

- [ ] Run PGlite/Postgres tests for admin attention, pagination, lead quality, staff noise, and owned overview/inbox contracts.
- [ ] Run owned Chromium suites: admin layout, daily work, attention, WhatsApp mobile, navigation.
- [ ] Run TypeScript, ESLint, Prettier, production build, and review `git diff`.
- [ ] Commit, push, open PR, wait for CI + migration checks, merge, confirm Vercel production, and read-only verify live admin workbench + inbox filters.
