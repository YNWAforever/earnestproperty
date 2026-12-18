# Sales Outcome Recording Design

**Date:** 2026-12-18
**Status:** approved
**Start from:** `main` after Phase 5C (`crm_leads.closed_won_at`, PR #411).

## Intent

Sales staff log bookings and wins themselves on their own assigned enquiries. The manager 分享成效 board then reflects recorded facts instead of showing zero viewings and zero wins.

## Read-only baseline

Before this phase, production had 79 leads: 73 included in 分享成效 (68 `new`, 5 `closed_lost`), 6 excluded only because their phone belongs to a colleague/notification number, and none marked spam/test. All 73 included leads, and all 77 inquiries, had no share agent. None of the 79 leads had a viewing activity, a won stage, or a won timestamp. The live board and the list counts agreed: 4 this week, 22 this month, 73 all time, all in 直接查詢.

## Who can record

- A Sales agent records 已約睇樓 or 已成交 only on a lead currently assigned to that agent.
- Admins and managers keep their existing ability to update any lead.
- Viewers and unauthenticated callers are refused.
- An unassigned lead must be assigned before an agent can open or record it.

## 已約睇樓

- The lead detail panel shows 已約睇樓 beside 已成交. When a viewing activity already exists for the lead, the button is disabled and reads 已記錄睇樓.
- Clicking it calls a dedicated server mutation that inserts at most one `crm_activities` row with `activity_type = 'viewing'` for that lead. The lead row is locked while the mutation checks for an existing viewing and inserts, so concurrent requests cannot create duplicates.
- An existing viewing activity from any source counts as already recorded: the mutation returns that activity without inserting another.
- The activity stores the acting staff member, the lead's contact, the label 已約睇樓 and the database creation time. It does not send WhatsApp, change `share_agent_id`, or change the responsible agent.
- Recording a viewing does not change lead stage, stage timestamps or the lead version. Stage remains a separate field controlled by the existing select and save. The 分享成效 board counts viewing activities independently of stage.
- Repeating or retrying the action is safe: the second call adds no row and the board count stays unchanged.
- The panel reloads the lead detail after success without replacing the user's unsaved draft fields. It ignores late responses from a closed or rebound workspace.
- If a lead has no viewing yet, 已約睇樓 stays available even when its stage is already advanced or closed; the board counts the booking fact regardless of stage.

## 已成交

- The existing footer action is labelled 已成交 and continues to use the existing stage save. If the form has other unsaved edits, the existing confirmation explains that saving will include them.
- Saving to `closed_won` from any other stage records `closed_won_at` as the current time. Editing an existing won lead preserves its original timestamp. Moving away from won clears it; closing again records a new time.
- Agents remain scoped by the existing update query. Attempts to save someone else's lead are refused and write nothing.

## Board effect

No new board query or attribution field is introduced. A recorded viewing is the existing `viewing` activity already counted by the share results board. A won stage with its existing timestamp is already counted by the board. A lead without a share agent stays in 直接查詢; the board's salesperson attribution is not rewritten by this phase.

## Goals

- A Sales agent can record 已約睇樓 on an assigned lead once, with clear recorded state.
- A Sales agent can record 已成交 with the existing timestamp rules.
- The manager board and drill-down enquiries reflect those facts immediately.

## Non-goals

- Changing share attribution, assignment priority, or how leads are assigned.
- Backfilling viewings or wins, or rewriting historical lead stages.
- Sending WhatsApp messages, creating external partner actions, commissions or rankings.
- A new schema migration, table or sidebar destination.
- Changing the existing manager bulk-stage workflow.
- Changing the existing WhatsApp inbox or follow-up workbench scheduling flow. Those workflows keep their own follow-up activities and due dates; the board already counts each lead at most once.

## Constraints

- Use the existing TanStack Start server functions, Neon SQL, audit logging and browser fixtures.
- A fourth click or concurrent double-click must not add a second viewing row.
- Preserve optimistic concurrency and dirty-form protections when 已成交 saves the draft.
- Keep the existing admin wording: 已約睇樓, 已成交, 睇樓紀錄, and existing terms from `ADMIN_TERMS`.
