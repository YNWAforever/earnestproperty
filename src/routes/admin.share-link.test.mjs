import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/**
 * Source-contract tests for the admin half of salesman-branded property links.
 *
 * The public half (the `/property/<listing_no>` route and PropertyDecisionActions)
 * is covered by its own suites; this file pins the admin side: the server resolves
 * the share identity from the caller's own staff row, never leaks private staff
 * columns, and both the listings table and the detail page actually render the
 * button. Strings are asserted because a silently dropped button is invisible in
 * a typecheck.
 */

const root = process.cwd();

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start > -1, `expected to find ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  return end === -1 ? source.slice(start) : source.slice(start, end);
}

const buttonFile = "src/components/admin/AgentShareLinkButton.tsx";
const tableFile = "src/components/admin/AdminPropertyTable.tsx";
const hookFile = "src/components/admin/use-agent-share-context.ts";
const clientFile = "src/lib/neon/admin-data.ts";
const serverFile = "src/lib/neon/admin-data.server.ts";
const typesFile = "src/lib/neon/admin-data.types.ts";

test("admin share-link endpoint is staff-gated and resolves the caller server-side", () => {
  const client = read(clientFile);
  const block = sliceBetween(
    client,
    "const fetchAgentShareLinkContextServer",
    "const fetchAdminPublicListingAliasesServer",
  );

  assert.match(block, /createServerFn\(\{ method: "GET" \}\)/);
  // All three staff roles may share a listing, but the role set must be explicit:
  // a missing "agent" would silently disable the feature for the people it is for.
  assert.match(block, /requireStaff\(\["admin", "manager", "agent"\]\)/);
  assert.match(block, /const data = await import\("\.\/admin-data\.server"\)/);
  assert.match(block, /data\.fetchAgentShareLinkContext\(staff\)/);
  assert.match(
    block,
    /export async function fetchAgentShareLinkContext\(\): Promise<AgentShareLinkContext>/,
  );
  assert.match(
    block,
    /callStaffServerFn\(async \(\) =>\s*fetchAgentShareLinkContextServer\(await withStaffAuthHeaders\(\)\)/,
  );

  // No client-supplied agent id: the identity comes from the verified JWT.
  assert.doesNotMatch(block, /inputValidator|input\.agent|readBody/);

  const types = read(typesFile);
  assert.match(types, /import type \{ ShareAgentProfile \} from "@\/lib\/property-share\.js"/);
  assert.match(types, /export type AgentShareLinkContext = \{/);
  assert.match(types, /me: ShareAgentProfile \| null/);
  assert.match(types, /selectableAgents: ShareAgentProfile\[\]/);
});

test("admin share and preview links use the canonical public listing number", () => {
  const client = read(clientFile);
  const clientBlock = sliceBetween(
    client,
    "const fetchAdminPublicListingAliasesServer",
    "const fetchAdminWoztellStatusServer",
  );
  assert.match(clientBlock, /requireStaff\(\["admin", "manager", "agent"\]\)/);
  assert.match(clientBlock, /fetchAdminPublicListingAliases\(data\)/);
  assert.match(clientBlock, /z\.array\(z\.string\(\)\.trim\(\)\.min\(1\)\.max\(64\)\)\.max\(200\)/);
  assert.match(client, /export async function fetchAdminPublicListingAliases\(/);

  const server = read(serverFile);
  const serverBlock = sliceBetween(
    server,
    "export async function fetchAdminPublicListingAliases",
    "export async function fetchAgentShareLinkContext",
  );
  // Same rule as the public page: the alias is only safe when exactly one active
  // offering carries the public number.
  assert.match(serverBlock, /property_public_members/);
  assert.match(serverBlock, /counts\.active_members = 1/);
  assert.match(serverBlock, /p\.status = 'active'/);
  assert.match(serverBlock, /p\.listing_no = ANY\(\$1::text\[\]\)/);
  // Rollout: the alias tables live outside this repo's migrations, so a missing
  // table yields "no aliases" instead of breaking the listings screen.
  assert.match(serverBlock, /isMissingPublicListingIdentityError/);
  assert.match(serverBlock, /return \{\};/);

  assert.match(read(typesFile), /export type AdminPublicListingAliases = Record<string, string>/);

  const button = read(buttonFile);
  assert.match(button, /publicListingNo\?: string \| null/);
  assert.match(
    button,
    /const shareListingNo = \(publicListingNo \?\? ""\)\.trim\(\) \|\| listingNo/,
  );
  assert.match(button, /listingNo: shareListingNo/);

  const table = read(tableFile);
  assert.match(table, /listingAliases\?: Record<string, string>/);
  assert.match(table, /publicListingNo=\{listingAliases\[listing\.listing_no\] \?\? null\}/);
  assert.match(table, /publicListingNo=\{publicListingNo\}/);
  assert.match(table, /params=\{\{ listingNo: publicPath \}\}/);

  const route = read("src/routes/admin.listings.tsx");
  assert.match(route, /fetchAdminPublicListingAliases\(\{/);
  assert.match(route, /listingAliases=\{listingAliases\}/);

  const detail = read("src/routes/admin.listings_.$id.tsx");
  assert.match(
    detail,
    /fetchAdminPublicListingAliases\(\{ data: \{ listingNos: \[listingNo\] \} \}\)/,
  );
  assert.match(detail, /publicListingNo=\{publicListingNo\}/);
});

test("share context SQL only ever exposes active + published public profiles", () => {
  const server = read(serverFile);
  const block = sliceBetween(
    server,
    "export async function fetchAgentShareLinkContext",
    "\nexport async function",
  );

  // "me" is looked up by the staff id on the verified request, parameterized.
  assert.match(block, /WHERE s\.id = \$1/);
  assert.match(block, /\[actor\.staffId\]/);
  assert.match(block, /LIMIT 1/);

  // Both the self lookup and the selectable list only return profiles that are
  // switched on and published; anything else has no public page to link to.
  assert.equal((block.match(/s\.active = true/g) ?? []).length, 2);
  assert.equal((block.match(/s\.show_on_website = true/g) ?? []).length, 2);

  // Only admin/manager may generate a link on another agent's behalf.
  assert.match(
    block,
    /actor\.roles\.includes\("admin"\)\s*\|\|\s*actor\.roles\.includes\("manager"\)/,
  );
  assert.match(block, /if \(canPickAnyAgent\) \{[\s\S]*?queryRows\(/);
  assert.match(block, /s\.public_slug IS NOT NULL/);
  assert.match(
    block,
    /ORDER BY s\.display_order ASC, COALESCE\(s\.name_zh, s\.name_en\) ASC NULLS LAST, s\.id ASC/,
  );

  // A share link is public marketing material: private staff columns must not
  // travel with it.
  assert.doesNotMatch(block, /\bemail\b/, "share context must not select email");
  assert.doesNotMatch(block, /\bauth_user_id\b/, "share context must not select auth_user_id");
  assert.doesNotMatch(block, /getRequest\(|readBody|input\./, "identity must not come from input");

  for (const column of [
    "public_slug",
    "name_zh",
    "name_en",
    "phone",
    "whatsapp",
    "licence_no",
    "avatar_url",
    "branch",
  ]) {
    assert.match(block, new RegExp(`s\\.${column}\\b`), `share context should select s.${column}`);
  }
  assert.match(block, /Promise<AgentShareLinkContext>/);
});

test("the share button builds the branded URL from the shared helper", () => {
  const button = read(buttonFile);

  assert.match(button, /import \{ SITE_URL \} from "@\/content\/seo"/);
  assert.match(button, /from "@\/lib\/property-share\.js"/);
  for (const name of [
    "AGENT_SHARE_MESSAGES",
    "agentShareUnavailableReason",
    "buildPropertyShareUrl",
    "normalizeAgentShareParam",
  ]) {
    assert.match(button, new RegExp(`\\b${name}\\b`), `share button should use ${name}`);
  }

  // Both the async Clipboard API and the legacy fallback, because the admin
  // panel is used from tablets/embedded browsers where `navigator.clipboard`
  // is missing or permission-blocked.
  assert.match(button, /navigator\.clipboard\?\.writeText/);
  assert.match(button, /document\.execCommand\("copy"\)/);
  assert.match(button, /typeof navigator !== "undefined"/);
  assert.match(button, /const COPIED_LABEL_MS = 2_000;/);
  assert.match(button, /toast\.success\(AGENT_SHARE_MESSAGES\.copied\)/);
  assert.match(button, /"複製失敗，請手動選取連結。"|複製失敗，請手動選取連結。/);

  // Dual offering support is opt-in per caller; today's single offerings omit it.
  assert.match(button, /deal\?: "sale" \| "rent" \| null/);
  assert.match(
    button,
    /buildPropertyShareUrl\(\{ siteUrl: SITE_URL, listingNo: shareListingNo, agentSlug, deal \}\)/,
  );

  // Native share and WhatsApp are conditional triggers, not always-on buttons.
  assert.match(button, /typeof navigator\.share === "function"/);
  assert.match(button, /navigator\.share\(\{ title: shareListingNo, url: shareUrl \}\)/);
  assert.match(button, /https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(/);

  // Accessibility: labelled picker, labelled URL field, and the disabled reason
  // readable without hovering.
  assert.match(button, /aria-label="選擇代理"/);
  assert.match(button, /aria-label="分享連結"/);
  assert.match(button, /className="sr-only"/);
  assert.match(button, /data-agent-share-link/);
  assert.match(button, /data-share-url=/);
  assert.match(button, /data-share-disabled=/);
});

test("the share button enforces agent / admin / manager role behaviour", () => {
  const button = read(buttonFile);

  // Agent -> own profile only.
  assert.match(button, /const managerMode = canPickAnyAgent\(context\?\.roles \?\? \[\]\)/);
  assert.match(button, /pickedAgent \?\? context\?\.me \?\? selectableAgents\[0\] \?\? null/);
  // Dropdown only for admin/manager with more than one selectable agent.
  assert.match(button, /managerMode && selectableAgents\.length > 1/);
  assert.match(button, /selectableAgents\.map\(\(agent\) => \(/);
  assert.match(button, /function canPickAnyAgent\(roles: AgentShareLinkContext\["roles"\]\)/);
});

test("listings table renders one share button per row", () => {
  const table = read(tableFile);

  assert.match(table, /export function AdminPropertyTable\(/);
  assert.match(table, /<AgentShareLinkButton/);
  assert.match(table, /listingNo=\{listing\.listing_no\}/);
  assert.match(table, /status=\{listing\.status\}/);
  assert.match(table, /context=\{shareContext\}/);
  assert.match(table, /size="sm"/);
  // The button is defined once inside the per-row component, so exactly one
  // instance renders for every listing the table maps.
  assert.equal((table.match(/<AgentShareLinkButton/g) ?? []).length, 1);
  assert.match(table, /\{rows\.map\(\(listing\) => \(/);
  // Single-offering rows must not append a deal param they do not have.
  assert.doesNotMatch(table, /<AgentShareLinkButton[\s\S]*?deal=/);
  // The row action group still lives with the row.
  for (const label of ["公開預覽", "下架", "已售", "已租", "編輯"]) {
    assert.match(table, new RegExp(label), `table should still render ${label}`);
  }
});

test("listings route delegates the table and still owns filters, paging and confirmation", () => {
  const route = read("src/routes/admin.listings.tsx");

  assert.match(route, /useAgentShareContext\(\)/);
  assert.match(route, /<AdminPropertyTable/);
  assert.match(route, /rows=\{rows\}/);
  assert.match(route, /shareContext=\{shareContext\}/);
  assert.match(route, /onStatusChange=\{/);
  // Unchanged route responsibilities.
  assert.match(route, /overflow-x-auto/);
  assert.match(route, /requestIdRef/);
  assert.match(route, /validateSearch/);
  assert.match(route, /AdminConfirmDialog/);
  // The row markup moved out instead of being duplicated.
  assert.doesNotMatch(route, /function ListingRow/);
  assert.doesNotMatch(route, /function formatPrice/);
});

test("listing detail page shows the share link above the edit form", () => {
  const detail = read("src/routes/admin.listings_.$id.tsx");

  const buttonIndex = detail.indexOf("<AgentShareLinkButton");
  const formIndex = detail.indexOf("<PropertyForm");
  assert.ok(buttonIndex > -1, "detail page must render AgentShareLinkButton");
  assert.ok(formIndex > -1, "detail page must still render PropertyForm");
  assert.ok(buttonIndex < formIndex, "the share link belongs above the edit form");

  assert.match(detail, /showUrl/);
  assert.match(detail, /listingNo=\{property\.listing_no \?\? ""\}/);
  assert.match(detail, /context=\{shareContext\}/);
  // This page edits one specific offering, and the public page already knows the
  // deal type, so the single-offering URL is the exact link to hand out. `deal` is
  // reserved for a listing advertised for sale AND rent at the same time.
  const buttonJsx = detail.slice(buttonIndex, detail.indexOf("/>", buttonIndex));
  assert.doesNotMatch(buttonJsx, /\bdeal=/);
  // Existing async-race guards must not be disturbed by the new component.
  assert.match(detail, /let cancelled = false/);
  assert.match(detail, /if \(cancelled\) return/);
  assert.match(detail, /cancelled = true/);
});

test("share context hook loads for signed-in staff without throwing", () => {
  const hook = read(hookFile);

  assert.match(hook, /useNeonAuth\(\)/);
  assert.match(hook, /fetchAgentShareLinkContext\(\)/);
  assert.match(hook, /let cancelled = false/);
  assert.match(hook, /if \(cancelled\) return/);
  assert.match(hook, /cancelled = true/);
  assert.match(hook, /return \{ context, error \}/);
  assert.doesNotMatch(hook, /throw /);
});

test("the admin leads list labels share-attributed leads and survives a pre-migration deploy", () => {
  const server = read(serverFile);
  const block = sliceBetween(
    server,
    "export async function listAdminLeads",
    "export async function fetchAdminLead(",
  );

  assert.match(block, /l\.share_agent_id/);
  assert.match(block, /sharer\.name AS share_agent_name/);
  assert.match(block, /LEFT JOIN staff_users sharer ON sharer\.id = l\.share_agent_id/);
  // Deploy-order fallback: the list still renders before the migration, with the
  // attribution projected as NULL rather than the page failing.
  assert.match(block, /NULL::uuid AS share_agent_id/);
  assert.match(block, /NULL::text AS share_agent_name/);
  assert.match(block, /isMissingShareAttributionColumnError\(error\)/);
  assert.match(block, /leadsQuery\(false\)/);

  const types = read(typesFile);
  assert.match(types, /share_agent_id: string \| null/);
  assert.match(types, /share_agent_name: string \| null/);

  const leadsRoute = read("src/routes/admin.leads.tsx");
  assert.match(leadsRoute, /lead\.share_agent_id/);
  assert.match(leadsRoute, /分享：\{lead\.share_agent_name \?\? "代理"\}/);
  // The badge must be labelled as attribution, not confused with the lead owner.
  assert.match(leadsRoute, /LeadRow[\s\S]*?負責代理|title=\{`由/);
});

test("zh-HK share copy comes from the shared constants", () => {
  const share = read("src/lib/property-share.js");
  for (const text of [
    "此帳戶尚未連結代理個人檔案",
    "此代理未有公開網址，請先於代理檔案設定公開連結。",
    "只有已上架放盤可以分享。",
    "已複製分享連結",
  ]) {
    assert.match(share, new RegExp(text), `property-share.js should define ${text}`);
  }

  const button = read(buttonFile);
  assert.match(button, /複製個人分享連結/);
  assert.match(button, /已複製/);
  // The disabled messages are not duplicated inline -- a second copy is how the
  // tooltip and the shared constant drift apart.
  assert.doesNotMatch(button, /此帳戶尚未連結代理個人檔案/);
  assert.doesNotMatch(button, /只有已上架放盤可以分享。/);
  assert.doesNotMatch(button, /此代理未有公開網址/);

  for (const file of [buttonFile, tableFile, hookFile, "src/routes/admin.share-link.test.mjs"]) {
    assert.equal(existsSync(join(root, file)), true, `${file} should exist`);
  }
});
