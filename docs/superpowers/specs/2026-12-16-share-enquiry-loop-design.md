# Share → Enquiry Loop Design

Date: 2026-12-16

## Intent

Turn the existing personal sharing links, shortlists, posters and agent hubs
into a visible, measurable enquiry loop: the visitor sees who shared the
listing, the enquiry stays attributed to that Sales colleague, and the agent
and manager can tell which sharing method produced the lead.

The current foundations already work: `?agent=<slug>` personalises the public
property page, assigns the lead to that agent, stores `share_agent_id` on both
`inquiries` and `crm_leads`, and queues the normal lead alert. This phase
closes the gaps around the visitor's personal context, channel attribution and
follow-up.

## Goals

- Make personal referrals obvious on the property page and enquiry form.
- Record a small, validated `via` channel on shared links and persist it with
  the enquiry and CRM lead.
- Carry `via=shortlist` and `via=hub` from the shortlist and agent profile pages.
- Show the sharing channel in Admin Leads and provide a manual WhatsApp
  follow-up action.
- Add channel-level outcome reporting to the existing Share Performance panel.

## Non-goals

- No unique per-share recipient tokens or new redirect service.
- No automated WhatsApp sends, bulk sending, AI follow-up sequences or changes
  to lead assignment priority / rate limits / alert enqueueing.
- No change to public canonical URLs, JSON-LD URLs or SEO indexing of
  personalised links.
- No new customer PII in share analytics or share events.

## Constraints

- Use the existing TanStack Start / React / raw Neon SQL stack.
- Existing links with `agent` and no `via` must keep working unchanged.
- Invalid or unknown `via` values are dropped and never echoed.
- A deploy before the new migration must still save the enquiry without
  channel attribution.
- Channel values are limited to `copy`, `whatsapp`, `native`, `poster`,
  `shortlist`, `hub`.
- WhatsApp follow-up buttons open `wa.me` only; a human sends the message.
- Copy is natural Hong Kong Cantonese where it is customer-facing.

## Approaches

### A. Simple channel tag — chosen

Add `via=<channel>` to the personal property link. Short URLs remain readable,
there is no token ledger, and the data answers whether WhatsApp, posters,
shortlists or the agent hub produce enquiries.

### B. Unique token per share action — deferred

Each copy/poster gets a unique token and lookup, enabling per-recipient
performance. This is more accurate but requires a token table, redirect/lookup
logic and longer URLs. It is unnecessary until channel-level reporting proves
useful.

## Design

### 1. Share channels and link rules

The base branded link remains `/property/<listingNo>?agent=<slug>` (plus
optional `deal`). Action links add `via`:

- Copy button and readonly share link: `via=copy`
- WhatsApp share: `via=whatsapp`
- Native share: `via=native`
- Poster / QR code: `via=poster`
- Property link clicked from a shared shortlist: `via=shortlist`
- Property link clicked from an agent hub: `via=hub`

`normalizeShareVia` validates the enum; `shareChannelLabel` maps values to
zh-HK labels (`WhatsApp`, `海報／QR`, `精選清單`, `代理主頁`, `複製連結`,
`手機分享`). Canonical links and JSON-LD never include `agent`, `deal` or
`via`.

### 2. Visitor-facing personal context

When a property page loads with a valid shared agent:

- Add a compact personal referral strip near the top of the property page:
  agent name/avatar/branch/licence, “由 {name} 為你推薦”, a direct WhatsApp
  action, and a “查詢此樓盤” action that focuses the enquiry form.
- Contact cards use “由 {name} 負責” instead of generic “負責經紀” and keep
  the existing direct phone / WhatsApp actions.
- The enquiry form tells the visitor “你正在向 {name} 查詢，回覆會直接交俾佢”.
- If the listing is unavailable, keep the existing unavailable notice and do
  not show an active enquiry CTA.

### 3. Enquiry persistence

Add nullable `share_channel` columns to `inquiries` and `crm_leads` in an
additive, idempotent migration. The enquiry form sends `share_channel` only when
it is a valid channel and the listing has a shared agent. The SQL writes both
`share_agent_id` and `share_channel` when available.

The intake retries safely for rollout order:

1. both share columns;
2. agent only if `share_channel` is missing;
3. neither if `share_agent_id` is missing.

Existing assignment priority (shared agent → visitor choice → correspondent →
listing agent → scope fallback) and the single lead-alert job remain unchanged.

### 4. Shortlists and agent hubs

- Shortlist property links add `via=shortlist`.
- Shortlist pages add a “問 {agent} 關於呢批樓盤” manual WhatsApp action with a
  Cantonese prefill containing the live listing count and numbers.
- Agent hub property links add `via=hub`.

### 5. Admin lead follow-up and reporting

- `AdminLeadRow` gains `share_channel`. Lead-row badges show
  “分享：{agent} · {channel}” when a channel exists, and keep the old agent-only
  badge for older leads.
- Lead detail shows the sharing source and, when a customer phone exists and is
  not a staff/notification number, a manual “WhatsApp 跟進” button with a
  prefilled Cantonese follow-up mentioning the agent and listing where known.
  The button only opens WhatsApp.
- Share Performance adds channel-level attributed enquiry/lead counts, using
  the new `share_channel` column with a pre-migration-safe read. Existing
  “attribution, not proven causation” wording remains.

## Success Check

- Opening a poster link shows the sharing agent and submitting the form saves
  the lead with `share_agent_id` and `share_channel=poster`.
- WhatsApp, shortlist and hub links each carry their channel through to the
  lead; invalid `via` is ignored.
- Admin Leads shows the agent and channel and can open a manual WhatsApp
  follow-up.
- Share Performance shows channel-level enquiries/leads without leaking PII.
- Existing personal links without `via` continue to work, and a pre-migration
  database still accepts enquiries.
