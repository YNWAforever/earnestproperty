import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

test("public shortlist route resolves live listings and keeps agent attribution on every link", () => {
  const file = "src/routes/shortlist.tsx";
  assert.equal(existsSync(join(root, file)), true);
  const source = read(file);
  assert.match(source, /parseShortlistListingNos/);
  assert.match(source, /fetchPropertyByListingNo/);
  assert.match(source, /const sharedAgent = context\.referralAgent \?\? null/);
  assert.doesNotMatch(source, /fetchNeonPublicAgentProfileForShare/);
  assert.match(source, /property\.status === "active"/);
  assert.match(source, /name: "robots", content: "noindex,follow"/);
  assert.match(source, /ShortlistShareActions/);
  assert.match(source, /agentStaffId=\{agent\?\.id \?\? null\}/);
  assert.match(source, /listingCount=\{properties\.length\}/);
  assert.match(source, /agent: agentSlug/);
  assert.equal((source.match(/via: "shortlist"/g) ?? []).length, 2);
  assert.match(source, /href=\{enquiryHref\}/);
  assert.match(source, /問 \{agentName\} 關於呢批樓盤/);
  assert.match(source, /deal,\s*\n?\s*\}/);
});

test("admin bulk selection exposes shortlist sharing for staff", () => {
  const adminListings = read("src/routes/admin.listings.tsx");
  assert.match(adminListings, /import \{ AdminShortlistShareButton \}/);
  assert.match(adminListings, /const selectedRows = data/);
  assert.match(adminListings, /<AdminShortlistShareButton rows=\{selectedRows\} \/>/);

  const component = read("src/components/admin/AdminShortlistShareButton.tsx");
  assert.match(component, /buildShortlistUrl/);
  assert.match(component, /trackStaffShareActionInBackground\(\{/);
  assert.match(component, /entityType: "shortlist"/);
  assert.match(component, /MAX_SHORTLIST_LISTINGS/);
  assert.match(component, /row\.offerings\.sale\?\.status === "active"/);
});

test("agent profile is a listing hub with share actions and attributed listing links", () => {
  const source = read("src/routes/agents_.$slug.tsx");
  assert.match(source, /fetchListingsForAgent\(profile\.id, 24\)/);
  assert.match(source, /AgentHubShareActions/);
  assert.match(source, /agentStaffId=\{profile\.id\}/);
  assert.match(source, /id="listings"/);
  assert.match(source, /agent: agentSlug/);
  assert.match(source, /via: "hub"/);
  assert.match(source, /buildAgentHubShareMessage/);
});

test("listing detail wires poster/QR generation and share channels", () => {
  const detail = read("src/routes/admin.listings_.$id.tsx");
  assert.match(detail, /\bshowPoster\b/);
  assert.match(detail, /coverImageUrl=\{property\.shared\.images\[0\] \?\? null\}/);

  const button = read("src/components/admin/AgentShareLinkButton.tsx");
  assert.match(button, /AgentSharePosterDialog/);
  assert.match(button, /recordShare\("copy", "listing"\)/);
  assert.match(button, /recordShare\("whatsapp", "listing"\)/);
  assert.match(button, /recordPosterAction/);
  assert.match(button, /data-share-agent-hub/);

  const poster = read("src/components/admin/AgentSharePosterDialog.tsx");
  assert.match(poster, /buildSharePosterSvg/);
  assert.match(poster, /buildShareQrSvg/);
  assert.match(poster, /svgToPngBlob/);
  assert.match(poster, /printPoster/);
});

test("share analytics ledger is additive, role-scoped and rendered on admin analytics", () => {
  const migration = read("neon/migrations/20261216120000_share_events.sql");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS share_events/);
  assert.match(migration, /entity_type IN \('listing', 'shortlist', 'agent_hub'\)/);
  assert.match(migration, /channel IN \('copy', 'whatsapp', 'native', 'poster', 'print', 'qr'\)/);

  const versions = read("src/lib/control-plane/migration-versions.js");
  assert.match(versions, /"20261216120000_share_events\.sql"/);
  const idempotency = read("neon/migrations/20261221170000_share_event_client_action_id.sql");
  assert.match(idempotency, /ADD COLUMN IF NOT EXISTS client_action_id uuid/);
  assert.match(idempotency, /UNIQUE \(actor_staff_id, client_action_id\)/);
  assert.match(versions, /"20261221170000_share_event_client_action_id\.sql"/);

  const server = read("src/lib/analytics/share-events.server.ts");
  assert.match(server, /parsed\.agentStaffId !== actor\.staffId/);
  assert.match(server, /ON CONFLICT \(actor_staff_id, client_action_id\) DO NOTHING/);
  assert.match(server, /new Response\("Forbidden", \{ status: 403 \}\)/);
  assert.match(server, /isMissingShareTableError/);
  assert.match(server, /inquiries/);
  assert.match(server, /crm_leads/);
  assert.doesNotMatch(server, /\b(phone|email|customer_message)\b/);

  const analytics = read("src/routes/admin.analytics.tsx");
  assert.match(analytics, /fetchShareAnalytics/);
  assert.match(analytics, /SharePerformancePanel/);
  assert.match(analytics, /分享成效/);
});
