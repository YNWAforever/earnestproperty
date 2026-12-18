# 分享成效板 Design

**Date:** 2026-12-18
**Status:** approved
**Start from:** `main` after Phase 5B.4 / 5B.5 (PR #410) has merged. Do not build this on the stale `feat/salesman-property-share-link` checkout.

## Intent

Managers need one place to see whether a salesperson's branded share link became a booked viewing or a won enquiry. Sales already log private calls, private WhatsApp, and viewings, and each enquiry already stores who shared the link. This board only reads those facts. It does not add another follow-up button.

## Who it is for

Admins and managers see every salesperson, plus one row for enquiries that have no share link. Sales staff do not see the page and do not see a ranking. Visibility matches 主管優先跟進: the signed-in staff session has role `admin` or `manager`. The server refuses everyone else with 403. Hiding the link is not the access check.

## What they see

A new workflow tab, 分享成效, beside 查詢名單, 主管優先跟進, and WhatsApp 對話. It is shown only when 主管優先跟進 is shown.

The page opens on 本週. Two other periods: 本月 and 累計. Each row is one share salesperson, using the staff display name already shown on the enquiry (中文名， otherwise English name, otherwise 代理). The last row is always 直接查詢, even when every count is zero. Other rows with all three counts at zero are omitted. Cells show `0`, never a dash.

```
本週
陳生      12 分享查詢    4 已約睇樓    1 已成交
李生       3             0            0
直接查詢     8             1            0
```

Rows sort by 分享查詢 descending, then display name. 直接查詢 stays last.

Choosing a number opens 查詢名單 with that row, period, and column already applied. The list the manager lands on contains exactly the enquiries that produced the number. The filter is enforced by the server.

## Counting

The unit is one `crm_leads` row. A lead belongs to its `share_agent_id`. A null `share_agent_id` belongs only to 直接查詢. A lead is never in two rows.

The board uses the same default exclusions as 查詢名單: a lead marked 垃圾／測試 (`quality IS NOT NULL`) and a contact whose phone is a colleague/notification number are left out. This keeps each board number equal to the matching 查詢名單 total.

Periods use `Asia/Hong_Kong`. 本週 is Monday 00:00 inclusive through the next Monday 00:00 exclusive. 本月 is the first of the calendar month, same rule. 累計 has no start.

- **分享查詢:** the lead's `created_at` is inside the period.
- **已約睇樓:** the lead has at least one `crm_activities` row with `activity_type = 'viewing'` whose `created_at` is inside the period. Several viewing activities in the same period still count once. The enquiry may have arrived in an earlier period. The current stage does not matter.
- **已成交, 本週 and 本月:** `stage` is `closed_won` and `closed_won_at` is inside the period.
- **已成交, 累計:** `stage` is `closed_won`, whether or not `closed_won_at` is set.

`closed_won_at` is a new nullable timestamp on `crm_leads`. It is set to the current time only when a staff write changes the stage to `closed_won`. It is cleared when a staff write changes the stage to anything else, including a quality close to `closed_lost`. Existing `closed_won` leads are not backfilled, so they appear in 累計 and in no week or month. Every stage write must do this. A path that can set `closed_won` without the timestamp is a bug.

Re-closing a lead replaces `closed_won_at`. The lead counts in the new period only.

## Copy

Use the existing stage labels: 已約睇樓 and 已成交. Do not write 成交, 未分配, or 未分派. New labels used by this page are 分享成效, 分享查詢, 直接查詢, 本週, 本月, and 累計. Define them once with the other admin terms.

## Goals

- A manager can answer, for this week, this month, and all time: how many enquiries each share link brought, how many of those leads were booked for a viewing, and how many are won.
- Each number opens the matching enquiries.
- Won dates are honest from the ship date forward.

## Non-goals

- Commission, ranking shown to sales, or a public leaderboard.
- Page views, share-channel breakdown, or private-call counts.
- Changing the lead owner, the share agent, or how sales log a follow-up.
- Using the public transactions table or verified finance attribution.
- Backfilling `closed_won_at`.
- Sending a viewing or a win back into the WhatsApp inbox.

## Approaches

1. **Share-results board.** Chosen. One read-only manager page over `share_agent_id`, viewing activities, and a win timestamp.
2. **Reopen the WhatsApp conversation when a due date arrives.** Rejected. 今日待辦 already returns dated follow-ups, and reopening the inbox undoes the private-follow-up separation.
3. **Tenancy renewal tasks.** Rejected for this phase. Enquiries do not carry a tenancy end date.

## Builder calls

- The page route is `/admin/leads/share-results`.
- Empty periods still render the 直接查詢 row and the period switch. No extra empty-state illustration.
- Inactive or deleted-name staff still get a row when their counts are non-zero. Deleted staff display as 代理.
- 累計 已約睇樓 means at least one viewing activity at any time, still one lead once.
- The leads-list click-through is a new server-side filter. It must use the same predicates as the board, including the Hong Kong period bounds.

## Constraints

- Phase 5B.4 / 5B.5 is merged before this work starts.
- Agents remain limited to their own leads on 查詢名單. This page does not widen that scope.
- The new timestamp is an explicit migration registered with the other Neon migrations.
