import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildLeadFollowUpMessage } from "../lib/admin/lead-followup.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const route = read("./admin.leads.tsx");
const server = read("../lib/neon/admin-data.server.ts");
const detailQuery = server
  .split("export async function fetchAdminLead(")[1]
  .split("const activities")[0];
const editor = route.split("function LeadDetailEditor(")[1];

test("row retains agent-only badge and appends a recognized channel", () => {
  assert.ok(route.includes("shareChannelLabel(lead.share_channel)"));
  assert.ok(
    /分享：\{lead\.share_agent_name \?\? "代理"\}\s*\{channelLabel \? ` · \${channelLabel}` : ""\}/.test(
      route,
    ),
  );
});

test("all lead reads safely project the channel and detail includes the sharer", () => {
  const list = server
    .split("export async function listAdminLeads(")[1]
    .split("export async function")[0];
  for (const sql of [list, detailQuery, read("../lib/neon/admin-pagination-query.ts")]) {
    assert.ok(sql.includes("to_jsonb(l)->>'share_channel' AS share_channel"));
  }
  assert.ok(
    detailQuery.includes("AS share_agent_id") && detailQuery.includes("AS share_agent_name"),
  );
});

test("detail only builds and displays a follow-up link for customer phones", () => {
  assert.ok(detailQuery.includes('staffPhoneSql("c.phone")'));
  assert.ok(editor.includes("{followUpHref ? ("));
});

test("follow-up opens the prepared message through a plain anchor", () => {
  assert.ok(editor.includes("buildLeadFollowUpMessage({"));
  const action = editor.match(
    /<Button asChild[^>]*>\s*(<a [^>]*href=\{followUpHref\}[^>]*>\s*WhatsApp 跟進\s*<\/a>)\s*<\/Button>/,
  );
  assert.ok(action);
  assert.doesNotMatch(action[0], /onClick|onPointer|fetch\(/);
});

test("WhatsApp follow-up omits customer data throughout the URL and keeps the agent and listing", () => {
  const expression = editor.match(/\bconst followUpHref\s*=\s*([^;]+);/);
  assert.ok(expression, "expected a follow-up URL in the lead detail");
  const lead = {
    name: "合成客戶",
    phone: "9123 4567",
    email: "customer@example.test",
    staff_phone: false,
    assigned_agent_id: "assigned-agent",
    property_title: "測試大廈",
    listing_no: "B012345",
  };
  const agents = [{ id: "assigned-agent", name: "合成代理" }];
  const followUp = (lead) =>
    runInNewContext(expression[1], { lead, agents, buildLeadFollowUpMessage });
  assert.equal(followUp({ ...lead, phone: null }), null);
  assert.equal(followUp({ ...lead, staff_phone: true }), null);
  const href = followUp(lead);
  const url = new URL(href);
  const decoded = decodeURIComponent(href);
  assert.ok(!decoded.includes(lead.name));
  assert.ok(!decoded.includes(lead.email));
  assert.ok(!decoded.replace(/\D/g, "").includes("91234567"));
  assert.match(href, /^https:\/\/wa\.me\/\?text=/);
  assert.deepEqual([...url.searchParams.keys()], ["text"]);
  const message = url.searchParams.get("text");
  assert.match(message, /^你好！/);
  assert.ok(message.includes(agents[0].name));
  assert.ok(message.includes(lead.property_title));
  assert.ok(message.includes(lead.listing_no));
});
