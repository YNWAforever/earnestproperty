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
const shareProfileFile = "src/lib/admin/agent-share-profile.ts";
const hookFile = "src/components/admin/use-agent-share-context.ts";
const clientFile = "src/lib/neon/admin-data.ts";
const serverFile = "src/lib/neon/admin-data.server.ts";
const typesFile = "src/lib/neon/admin-data.types.ts";

test("admin share-link endpoint is staff-gated and resolves the caller server-side", () => {
  const client = read(clientFile);
  const block = sliceBetween(
    client,
    "const fetchAgentShareLinkContextServer",
    "const fetchAdminWoztellStatusServer",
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

test("share and preview use the same public property number", () => {
  const table = read(tableFile);
  assert.match(table, /listingNo=\{row.propertyNo\}/);
  assert.match(table, /params=\{\{ listingNo: row.propertyNo \}\}/);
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
    "buildAgentShareMessage",
    "buildPropertyShareUrl",
    "normalizeAgentShareParam",
  ]) {
    assert.match(button, new RegExp(`\\b${name}\\b`), `share button should use ${name}`);
  }

  // Clipboard writes use the shared helper with both the async Clipboard API
  // and the legacy execCommand fallback for tablets/embedded browsers.
  assert.match(button, /from "@\/lib\/clipboard"/);
  const clipboard = read("src/lib/clipboard.ts");
  assert.match(clipboard, /navigator\.clipboard\?\.writeText/);
  assert.match(clipboard, /document\.execCommand\("copy"\)/);
  assert.match(clipboard, /typeof navigator !== "undefined"/);
  assert.match(clipboard, /typeof document === "undefined"/);
  assert.match(button, /const COPIED_LABEL_MS = 2_000;/);
  assert.match(button, /toast\.success\(AGENT_SHARE_MESSAGES\.copied\)/);
  assert.match(button, /"複製失敗，請手動選取連結。"|複製失敗，請手動選取連結。/);

  // Dual offering support is opt-in per caller; today's single offerings omit it.
  assert.match(button, /deal\?: "sale" \| "rent" \| null/);
  assert.match(
    button,
    /buildPropertyShareUrl\([\s\S]*?siteUrl: SITE_URL,[\s\S]*?listingNo: shareListingNo,[\s\S]*?agentSlug,[\s\S]*?deal[\s\S]*?\)/,
  );

  // Native share and WhatsApp are conditional triggers, not always-on buttons.
  assert.match(button, /typeof navigator\.share === "function"/);
  const nativeShareBlock = sliceBetween(button, "async function handleNativeShare", "return (");
  assert.match(
    nativeShareBlock,
    /navigator\.share\(\{ title: shareTitle, text: messageForUrl\(nativeUrl\) \}\)/,
  );
  assert.match(button, /writeToClipboard\(copyUrl\)/);
  assert.match(button, /shareUrl=\{posterUrl\}/);
  assert.doesNotMatch(nativeShareBlock, /url: shareUrl/);
  assert.match(button, /https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(/);

  // Accessibility: labelled picker, labelled URL field, and the disabled reason
  // readable without hovering.
  assert.match(button, /aria-label="選擇代理"/);
  assert.match(button, /aria-label="分享連結"/);
  assert.match(button, /className="sr-only"/);
  assert.match(button, /aria-describedby=\{disabledReason \? reasonId : undefined\}/);
  assert.match(button, /data-share-disabled-reason/);
  assert.match(button, /data-share-preview/);
  assert.match(button, /data-agent-share-sticky/);
  assert.match(button, /data-agent-share-native/g);
  assert.match(button, /data-agent-share-link/);
  assert.match(button, /data-share-url=/);
  assert.match(button, /data-share-disabled=/);
});

test("the share button enforces agent / admin / manager role behaviour", () => {
  const button = read(buttonFile);
  const shareProfile = read(shareProfileFile);

  // Agent -> own profile only.
  assert.match(shareProfile, /const managerMode = canPickAnyAgent\(context\?\.roles \?\? \[\]\)/);
  assert.match(shareProfile, /pickedAgent \?\? context\?\.me \?\? selectableAgents\[0\] \?\? null/);
  // Dropdown only for admin/manager with more than one selectable agent.
  assert.match(shareProfile, /managerMode && selectableAgents\.length > 1/);
  assert.match(shareProfile, /function canPickAnyAgent\(roles: AgentShareLinkContext\["roles"\]\)/);
  assert.match(button, /resolveShareAgent\(\s*context,\s*selectedAgentId,?\s*\)/);
  assert.match(button, /selectableAgents\.map\(\(agent\) => \(/);
});

test("both listing table layouts and the property workspace expose branded links", () => {
  const table = read(tableFile);
  assert.match(table, /function Actions\(/);
  assert.match(table, /function MobileActions\(/);
  assert.equal((table.match(/<ShareButton\b/g) ?? []).length, 2);
  assert.match(table, /<Actions row=\{row\} context=\{shareContext\}/);
  assert.match(table, /<MobileActions row=\{row\} context=\{shareContext\}/);
  assert.match(table, /agentShareProfileReady\(context\)/);
  assert.match(table, /data-property-share-toggle/);
  assert.match(table, /data-property-share-panel/);
  assert.match(table, /useAgentShareContext\(\)/);
  assert.match(table, /<AgentShareLinkButton[\s\S]*?listingNo=\{row.propertyNo\}/);
  assert.match(table, /listingTitle=\{neutralPropertyTitle\(row\.title\)\}/);
  assert.match(table, /salePrice=\{saleActive \? sale\.price : null\}/);
  assert.match(table, /rentPrice=\{rentActive \? rent\.rent : null\}/);
  assert.match(table, /\bcompact\b/);

  const detail = read("src/routes/admin.listings_.$id.tsx");
  assert.match(
    detail,
    /<AgentShareLinkButton[\s\S]*?listingNo=\{property.propertyNo\}[\s\S]*?<AdminPropertyWorkspace/,
  );
  assert.match(
    detail,
    /listingTitle=\{neutralPropertyTitle\(property\.shared\.title_zh \|\| property\.title\)\}/,
  );
  assert.match(
    detail,
    /saleableArea=\{property\.shared\.saleable_area \?\? property\.saleableArea\}/,
  );
  assert.match(detail, /bedrooms=\{property\.shared\.bedrooms\}/);
  assert.match(detail, /\bshowPreview\b/);
  assert.match(detail, /\bshowUrl\b/);
  assert.match(detail, /\bstickyMobile\b/);
  assert.match(detail, /className="pb-28 lg:pb-0"/);
  assert.match(detail, /onPropertyUpdated=\{setProperty\}/);

  const workspace = read("src/components/admin/AdminPropertyWorkspace.tsx");
  assert.match(workspace, /onPropertyUpdated\?: \(property: ManagedPropertyDetail\) => void/);
  assert.match(
    sliceBetween(workspace, "async function reload", "async function save"),
    /onPropertyUpdated\?\.\(fresh\)/,
  );
});

test("share context hook loads for signed-in staff without throwing", () => {
  const hook = read(hookFile);

  assert.match(hook, /useNeonAuth\(\)/);
  assert.match(hook, /fetchAgentShareLinkContext\(\)/);
  assert.match(hook, /let cancelled = false/);
  assert.match(hook, /if \(cancelled\) return/);
  assert.match(hook, /cancelled = true/);
  assert.match(hook, /setLoading\(true\)/);
  assert.match(hook, /setLoading\(false\)/);
  assert.match(hook, /return \{ context, error, loading \}/);
  assert.doesNotMatch(hook, /throw /);
});

test("agent profile form exposes an explicit public-slug suggestion control", () => {
  const form = read("src/components/admin/AgentProfileForm.tsx");
  assert.match(form, /import \{ suggestAgentPublicSlug \} from "@\/lib\/property-share\.js"/);
  assert.match(form, /const suggestedSlug = suggestAgentPublicSlug\(\{/);
  assert.match(form, /nameEn: form\.name_en/);
  assert.match(form, /staffId: profile\?\.id/);
  assert.match(form, /set\("public_slug", suggestedSlug\)/);
  assert.match(form, /套用建議/);
});

test("the admin leads list labels share-attributed leads and survives a pre-migration deploy", () => {
  const server = read(serverFile);
  const block = sliceBetween(
    server,
    "export async function listAdminLeads",
    "export async function fetchAdminLead(",
  );

  assert.match(block, /l\.share_agent_id/);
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
