# Website Share Attribution Verification and Hardening

**Date:** 2026-12-19
**Status:** approved
**Predecessor:** Phase 6A Sales outcome recording, merged at `946ee789`.

## Intent

Close the website-form half of the personal share attribution loop. A customer who arrives from a Sales colleague's branded property link and submits the website enquiry form must stay attributed to that colleague through retries, CRM storage, the enquiry list and the manager 分享成效 board.

Sales continue to use their own private WhatsApp and phone numbers. This phase does not route shared-page WhatsApp clicks through the company WozTell number. Private WhatsApp and phone contacts outside the website form are intentionally not automatically attributed.

## Read-only baseline

- 23 active Sales profiles all have a public slug and `show_on_website = true`; 952 listings are active.
- `share_events` contains zero recorded share actions.
- `inquiries` contains 54 WhatsApp, 22 website and 1 manual-test rows; none has a share agent.
- The repository already carries the first implementation of personal link rendering, `via` channel capture, form payload fields, persistence into `inquiries` and `crm_leads`, and manager outcome reporting.
- The existing unit, contract and owned-database suites pass. The missing confidence is a browser-to-server proof, manager-board evidence, and retry identity consistency when attribution context changes.

## Required behaviour

1. **Link to form:** A branded property URL with `agent` and valid `via` resolves the published agent and displays that colleague on the property page and in the enquiry form.
2. **Browser payload:** The real property enquiry form sends `shared_agent_id` and valid `share_channel` to `createWebsiteInquiry` when opened for a shared agent. A direct or invalid-agent page sends neither.
3. **Storage:** A successful shared website form submission writes the same share agent and channel to both the `inquiries` row and its `crm_leads` row. The share agent is also the responsible agent when the visitor did not choose another correspondent. Organic submissions remain unattributed.
4. **Board:** The manager 分享成效 board counts the attributed website enquiry in the colleague's row, and the organic enquiry remains in 直接查詢.
5. **Retry identity:** A lost response followed by a retry reuses one pending submission identity even when attribution context changes (`shared_agent_id`, chosen `agentId`, `share_channel`), or the invisible honeypot changes. This matches the server replay hash, which already excludes those fields. The first committed enquiry and its original attribution remain the canonical result. A new distinct enquiry still gets a new identity.
6. **Fail-soft:** Invalid, hidden, inactive or missing share agent/referral parameters never block a customer enquiry and never produce attribution.

## Non-goals

- Automatic attribution for Sales private WhatsApp or phone calls, or changing their phone numbers.
- Routing shared property-page WhatsApp buttons through company WozTell.
- Manual self-attribution controls, commissions, rankings, or a new migration.
- Rewriting existing leads or backfilling historical attribution.

## Constraints

- Preserve the existing pending-submission data minimisation: browser retry state contains only an opaque ID and a digest of non-private fields.
- No schema change is expected. The existing attribution columns and migrations are already applied.
- Use the existing isolated browser fixture and owned PostgreSQL integration test; do not submit test enquiries to production.
