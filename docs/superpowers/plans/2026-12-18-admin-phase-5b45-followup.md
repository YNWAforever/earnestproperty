# Phase 5B.4 + 5B.5 Follow-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let staff record private follow-ups that leave today's actionable queue, and give managers exact company-wide exception lists with audited undo.

**Architecture:** One reversible `conversation_work_acknowledgements` row suppresses actionable inbox/daily work until a newer inbound message. CRM activities continue to carry phone, viewing, due-date, manager-help, and outcome history. A separate exact-count read feeds five manager links without changing the capped command-center board.

**Tech Stack:** TanStack Start server functions, Neon SQL migrations, Zod, PGlite, Playwright owned fixtures.

**Spec:** `docs/superpowers/specs/2026-12-18-admin-phase-5b45-followup-design.md`

## Global Constraints

- Private acknowledgement never sets `first_human_response_at` and never sends, assigns, closes, or deletes.
- Sidebar inbox badge remains the raw unanswered count; 今日工作 and actionable filters use the suppressed count.
- Preserve staff, test, marked-lead, ACL, and role scope.
- Every write is audited and reversible. Repeating an unchanged action is idempotent.
- 暫無需要 requires a non-empty reason. 需要主管協助 creates an open `task` activity only.

## Review Focus

- A private acknowledgement must not be counted as a reply metric.
- A newer inbound message must override an older acknowledgement.
- An agent cannot acknowledge or undo another agent's conversation or lead.
- Manager handoff count is company-wide, while an agent's actionable handoff remains personal.
- Batch undo restores every selected conversation and cannot suppress a conversation outside the requested ids.

## File Structure

- `src/lib/admin/follow-up-actions.ts`: action ids, labels, validation, and CRM activity mapping.
- `src/lib/neon/conversation-work-sql.ts`: active acknowledgement predicate shared by counts and inbox.
- `src/lib/neon/admin-data.server.ts`: actionable filters, quick action, undo, and manager counts.
- `src/lib/neon/admin-data.ts`: authorized server-function wrappers.
- `src/routes/admin.index.tsx`: per-task quick actions.
- `src/routes/admin.whatsapp.tsx`: row actions and batch private-follow-up controls.
- `src/routes/admin.leads_.command-center.tsx`: five exact manager links above existing queues.
- `neon/migrations/20261218120000_conversation_work_acknowledgements.sql`: durable acknowledgement.

### Task 1: Acknowledgement rules

**Files:** create migration and SQL helper; modify attention counts, daily tasks, inbox query, pagination status list, and PGlite tests.

**Interfaces:**
- Produces `activePrivateAcknowledgementSql(w = "w")` and inbox status `acknowledged`.
- Produces `AdminAttentionCounts.actionableUnansweredConversations`.

- [ ] Add failing PGlite cases for suppression, newer inbound override, undo, non-response evidence, and scope.
- [ ] Run the targeted PGlite test and verify the new assertion fails.
- [ ] Implement the migration, predicate, counts, tasks, and inbox filter.
- [ ] Re-run the targeted test and verify pass.

### Task 2: Quick follow-up writes

**Files:** create action helper; modify write schema, server writes, client wrappers, and schema tests.

**Interfaces:**
- Consumes action ids `phone`, `external_whatsapp`, `viewing`, `later`, `manager_help`, `not_needed`.
- Produces `recordConversationFollowUp({ conversationId, action, reason, dueAt })` and `undoConversationFollowUp({ conversationId })`.

- [ ] Add failing schema and PGlite cases for required fields, idempotency, permissions, audit, and CRM mapping.
- [ ] Verify failure, implement minimal writes, then verify pass.

### Task 3: Sales surfaces

**Files:** modify overview and inbox; extend daily-work browser fixture and specs.

**Interfaces:** Consumes Task 2 client functions. Quick actions render only for conversation tasks and rows.

- [ ] Add failing browser assertions for dialogs, URL/list refresh, and mobile reachability.
- [ ] Verify failure, implement UI, then verify pass.

### Task 4: Manager exceptions and batch undo

**Files:** modify command-center data and page; add batch server functions and browser coverage.

**Interfaces:**
- Produces `ManagerExceptionCounts` with `unassignedLeads`, `companyPendingHandoffs`, `closingReplyWindow`, `managerHelp`, `historicalBacklog`.
- Produces `recordPrivateFollowUpBatch({ conversationIds })` and `undoPrivateFollowUpBatch({ conversationIds })`.

- [ ] Add failing exact-count and batch tests, including partial authorization.
- [ ] Verify failure, implement reads/actions/links, then verify pass.

### Task 5: Release verification

- [ ] Run targeted PGlite, schema, pagination, browser, typecheck, lint, and build commands.
- [ ] Review `git diff`, commit, push, and open a PR. Wait for CI and migration checks before merge.
