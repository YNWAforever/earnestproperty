# Phase 5B.4 + 5B.5 — 快速跟進與主管例外工作台

**Status:** Approved 2026-12-18. Option B selected.

## Outcome

Sales record a private phone or WhatsApp follow-up in two or three actions. That record leaves today's actionable queue without pretending the company WhatsApp inbox has sent a reply. A new customer message makes the conversation actionable again, and every action can be undone.

Managers see five company-wide exception counts and open each matching list. They can mark selected backlog conversations as privately followed up, with the same audit and undo. Nothing closes, reassigns, deletes, or sends automatically.

## Rules

- A private acknowledgement is not a WOZTELL human response and never sets `first_human_response_at`.
- It suppresses only actionable daily work and the Inbox 待回覆 / 即將逾期 / 歷史積壓 filters.
- 全部, 我的對話, and explicit stored-status filters still show the conversation.
- A newer inbound WhatsApp message, or undoing the acknowledgement, restores the conversation.
- Phone, external WhatsApp, viewing, and later-follow-up actions also create the existing CRM activity and due date.
- 需要主管協助 creates an open manager task only. It does not assign or notify automatically.
- 暫無需要 requires a reason, records the outcome, and does not close the lead.
- Existing staff, test, marked-lead, and `wa_can_read_*` exclusions remain.
- Sidebar 待回覆 stays the raw system-unanswered count. 今日工作 uses the actionable count.

## Manager counts

未分派查詢, 已分派但未接手, 即將超過回覆窗口, Sales 要求協助, and 歷史積壓 are company-wide for admin/manager. They are not capped at 200 and are not limited to the signed-in manager's own handoff. Existing command-center queues stay available.
