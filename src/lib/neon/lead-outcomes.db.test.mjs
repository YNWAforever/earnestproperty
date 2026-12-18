import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { mockOwnedServerDb, repoRoot } from "../../../scripts/acceptance/owned-postgres-test.mjs";
import { STAFF_PHONE_SHIM } from "../../../scripts/acceptance/staff-phone-shim.mjs";

const sql = (file) => readFileSync(new URL("neon/migrations/" + file, repoRoot), "utf8");
const BASE = [
  "20260622060000_public_content.sql",
  "20260623090000_neon_admin_crm_whatsapp.sql",
  "20260830160000_branches_entity.sql",
  "20261210160000_crm_lead_quality.sql",
  "20261129190000_inquiry_share_attribution.sql",
  "20261216130000_share_channel_attribution.sql",
  "20261218130000_crm_lead_closed_won_at.sql",
  "20261219090000_crm_private_enquiries.sql",
].map(sql);
const SHIM = `
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS public_listing_no text;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS crm_lead_id uuid;`;

let db;
const query = async (statement, params = []) => (await db.query(statement, params)).rows;
const transaction = async (statements) =>
  db.transaction(async (tx) => {
    const out = [];
    for (const { statement, params = [] } of statements)
      out.push((await tx.query(statement, params)).rows);
    return out;
  });
await mockOwnedServerDb(mock, query, transaction);
const adminData = await import("./admin-data.server.ts");
const { adminLeadViewingSchema } = await import("./admin-write-schemas.ts");

async function withDb(fn) {
  db = new PGlite({ extensions: { pgcrypto } });
  try {
    for (const statement of [...BASE, SHIM, STAFF_PHONE_SHIM]) await db.exec(statement);
    await fn();
  } finally {
    await db.close();
  }
}

const run = async (statement, params = []) => (await db.query(statement, params)).rows;
const one = async (statement, params = []) => (await run(statement, params))[0];

async function addStaff(nameZh) {
  const id = randomUUID();
  const row = await one(
    `INSERT INTO staff_users (auth_user_id, email, name_zh, active)
     VALUES ($1, $2, $3, true) RETURNING id`,
    [id, `lead-outcome-${id}@example.invalid`, nameZh],
  );
  return row.id;
}

function actorFor(staffId, roles) {
  return {
    staffId,
    authUserId: "lead-outcome-test",
    email: null,
    name: null,
    roles,
    bootstrap: false,
  };
}

async function addLead({
  contactId = null,
  stage = "new",
  assignedAgentId = null,
  shareAgentId = null,
} = {}) {
  const row = await one(
    `INSERT INTO crm_leads (contact_id, stage, intent, assigned_agent_id, share_agent_id)
     VALUES ($1, $2::crm_lead_stage, 'buyer', $3, $4) RETURNING id`,
    [contactId, stage, assignedAgentId, shareAgentId],
  );
  return row.id;
}

async function viewingRows(leadId) {
  return run(
    `SELECT id, contact_id, staff_user_id, activity_type, body, due_at, completed_at, created_at::text
       FROM crm_activities WHERE lead_id = $1 ORDER BY created_at, id`,
    [leadId],
  );
}

async function saveLead(leadId, actor, fields = {}) {
  const detail = await adminData.fetchAdminLead(leadId, actor);
  assert.ok(detail, "the actor can read the lead version before saving");
  return adminData.updateAdminLead(
    {
      id: leadId,
      stage: detail.stage,
      intent: detail.intent,
      budget_min: detail.budget_min,
      budget_max: detail.budget_max,
      preferred_estates: detail.preferred_estates,
      assigned_agent_id: detail.assigned_agent_id,
      note: detail.note,
      expected_version: detail.version,
      ...fields,
    },
    actor,
  );
}

test("viewing input schema accepts only the strict lead id payload", () => {
  const leadId = randomUUID();
  assert.equal(adminLeadViewingSchema.safeParse({ lead_id: leadId }).success, true);
  for (const payload of [
    { lead_id: "not-a-uuid" },
    { lead_id: leadId, activity_type: "viewing" },
    { lead_id: leadId, stage: "closed_won" },
    {},
  ]) {
    assert.equal(adminLeadViewingSchema.safeParse(payload).success, false, JSON.stringify(payload));
  }
});

test("Sales records one viewing on their own lead and the manager board counts it once", async () => {
  await withDb(async () => {
    const sales = await addStaff("合成銷售");
    const manager = await addStaff("合成經理");
    const contact = await one(
      "INSERT INTO crm_contacts (name, phone) VALUES ('合成客戶', '51234567') RETURNING id",
    );
    const leadId = await addLead({
      contactId: contact.id,
      assignedAgentId: sales,
      shareAgentId: sales,
    });
    const salesActor = actorFor(sales, ["agent"]);
    const managerActor = actorFor(manager, ["manager"]);
    const before = await one(
      `SELECT stage, assigned_agent_id, share_agent_id, updated_at::text, closed_won_at::text
         FROM crm_leads WHERE id = $1`,
      [leadId],
    );
    assert.equal((await adminData.getShareResults("all", managerActor)).rows[0].viewings, 0);

    const first = await adminData.recordAdminLeadViewing({ lead_id: leadId }, salesActor);
    assert.equal(first.ok, true);
    assert.equal(first.alreadyRecorded, false);
    assert.match(first.id, /^[0-9a-f-]{36}$/);

    const rows = await viewingRows(leadId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, first.id);
    assert.equal(rows[0].staff_user_id, sales);
    assert.equal(rows[0].contact_id, contact.id);
    assert.equal(rows[0].activity_type, "viewing");
    assert.equal(rows[0].body, "已約睇樓");
    assert.equal(rows[0].due_at, null);
    assert.equal(rows[0].completed_at, null);

    const again = await adminData.recordAdminLeadViewing({ lead_id: leadId }, salesActor);
    assert.deepEqual(again, { ok: true, id: first.id, alreadyRecorded: true });
    const generic = await adminData.createAdminLeadActivity(
      {
        lead_id: leadId,
        activity_type: "viewing",
        body: "另一個睇樓紀錄",
        due_at: null,
        completed_at: null,
      },
      salesActor,
    );
    assert.equal(generic.id, first.id);
    assert.equal((await viewingRows(leadId)).length, 1);
    assert.equal(
      (
        await one(
          "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'lead.viewing.record' AND subject_id = $1",
          [leadId],
        )
      ).n,
      1,
    );

    const after = await one(
      `SELECT stage, assigned_agent_id, share_agent_id, updated_at::text, closed_won_at::text
         FROM crm_leads WHERE id = $1`,
      [leadId],
    );
    assert.deepEqual(after, before);

    const board = await adminData.getShareResults("all", managerActor);
    const salesRow = board.rows.find((row) => row.staffId === sales);
    assert.equal(salesRow.shareEnquiries, 1);
    assert.equal(salesRow.viewings, 1);
    assert.equal(salesRow.closedWon, 0);
    assert.equal(board.rows.at(-1).viewings, 0);
  });
});

test("the viewing mutation locks every existing lead before checking ownership", () => {
  const source = readFileSync(new URL("./admin-data.server.ts", import.meta.url), "utf8");
  const start = source.indexOf("export async function recordAdminLeadViewing");
  const end = source.indexOf("export async function completeAdminLeadActivity", start);
  const body = source.slice(start, end);
  assert.match(
    body,
    /SELECT l\.id, l\.assigned_agent_id\s+FROM crm_leads l\s+WHERE l\.id = \$1::uuid\s+FOR UPDATE/,
  );
});

test("an existing viewing is reused without adding another activity", async () => {
  await withDb(async () => {
    const sales = await addStaff("合成銷售");
    const manager = await addStaff("合成經理");
    const leadId = await addLead({ assignedAgentId: sales, shareAgentId: sales });
    const existing = await one(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, created_at)
       VALUES ($1, $2, 'viewing', '主管早前記錄', now() - interval '2 days') RETURNING id`,
      [leadId, manager],
    );
    const result = await adminData.recordAdminLeadViewing(
      { lead_id: leadId },
      actorFor(sales, ["agent"]),
    );
    assert.deepEqual(result, { ok: true, id: existing.id, alreadyRecorded: true });
    const rows = await viewingRows(leadId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].body, "主管早前記錄");
    assert.equal(rows[0].staff_user_id, manager);
    assert.equal(
      (await adminData.getShareResults("all", actorFor(manager, ["manager"]))).rows[0].viewings,
      1,
    );
  });
});

test("viewing refuses other agents, unassigned leads, viewers and missing leads", async () => {
  await withDb(async () => {
    const salesA = await addStaff("合成銷售甲");
    const salesB = await addStaff("合成銷售乙");
    const manager = await addStaff("合成經理");
    const admin = await addStaff("合成管理員");
    const leadA = await addLead({ assignedAgentId: salesA, shareAgentId: salesA });
    const unassigned = await addLead();
    const leadB = await addLead({ assignedAgentId: salesB, shareAgentId: salesB });
    const actorA = actorFor(salesA, ["agent"]);
    const forbidden = (error) => error instanceof Response && error.status === 403;

    await assert.rejects(
      () => adminData.recordAdminLeadViewing({ lead_id: leadA }, actorFor(salesB, ["agent"])),
      forbidden,
    );
    await assert.rejects(
      () => adminData.recordAdminLeadViewing({ lead_id: unassigned }, actorA),
      forbidden,
    );
    await assert.rejects(
      () => adminData.recordAdminLeadViewing({ lead_id: leadA }, actorFor(salesA, ["viewer"])),
      forbidden,
    );
    await assert.rejects(
      () => adminData.recordAdminLeadViewing({ lead_id: leadA }, actorFor(salesA, [])),
      forbidden,
    );
    await assert.rejects(
      () =>
        adminData.recordAdminLeadViewing({ lead_id: randomUUID() }, actorFor(manager, ["manager"])),
      (error) => error instanceof Response && error.status === 404,
    );
    assert.equal((await one("SELECT count(*)::int AS n FROM crm_activities")).n, 0);
    assert.equal(
      (await one("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'lead.viewing.record'"))
        .n,
      0,
    );

    const own = await adminData.recordAdminLeadViewing({ lead_id: leadA }, actorA);
    assert.equal(own.alreadyRecorded, false);
    assert.equal(
      (
        await adminData.recordAdminLeadViewing(
          { lead_id: unassigned },
          actorFor(manager, ["manager"]),
        )
      ).alreadyRecorded,
      false,
    );
    assert.equal(
      (await adminData.recordAdminLeadViewing({ lead_id: leadB }, actorFor(admin, ["admin"])))
        .alreadyRecorded,
      false,
    );
    const recorded = await run(
      "SELECT lead_id, staff_user_id FROM crm_activities WHERE activity_type = 'viewing'",
    );
    assert.deepEqual(
      recorded.sort((a, b) => a.lead_id.localeCompare(b.lead_id)),
      [
        { lead_id: leadA, staff_user_id: salesA },
        { lead_id: leadB, staff_user_id: admin },
        { lead_id: unassigned, staff_user_id: manager },
      ].sort((a, b) => a.lead_id.localeCompare(b.lead_id)),
    );
  });
});

test("agent-owned win timestamps are honest and recording a viewing leaves them untouched", async () => {
  await withDb(async () => {
    const sales = await addStaff("合成銷售");
    const other = await addStaff("合成其他銷售");
    const manager = await addStaff("合成經理");
    const leadId = await addLead({ assignedAgentId: sales, shareAgentId: sales });
    const actor = actorFor(sales, ["agent"]);
    const managerActor = actorFor(manager, ["manager"]);

    assert.equal((await saveLead(leadId, actor, { stage: "closed_won" })).ok, true);
    const wonAt = await one("SELECT closed_won_at::text AS at FROM crm_leads WHERE id = $1", [
      leadId,
    ]);
    assert.ok(wonAt.at);

    assert.equal(
      (await adminData.recordAdminLeadViewing({ lead_id: leadId }, actor)).alreadyRecorded,
      false,
    );
    assert.deepEqual(
      await one(
        "SELECT closed_won_at::text AS at, stage::text AS stage FROM crm_leads WHERE id = $1",
        [leadId],
      ),
      { at: wonAt.at, stage: "closed_won" },
    );
    let row = (await adminData.getShareResults("week", managerActor)).rows[0];
    assert.equal(row.viewings, 1);
    assert.equal(row.closedWon, 1);

    const stale = await adminData.fetchAdminLead(leadId, managerActor);
    await assert.rejects(
      () =>
        adminData.updateAdminLead(
          {
            id: leadId,
            stage: "contacted",
            intent: stale.intent,
            budget_min: stale.budget_min,
            budget_max: stale.budget_max,
            preferred_estates: stale.preferred_estates,
            assigned_agent_id: stale.assigned_agent_id,
            note: stale.note,
            expected_version: stale.version,
          },
          actorFor(other, ["agent"]),
        ),
      (error) => error instanceof Response && error.status === 403,
    );
    assert.equal(
      (await one("SELECT stage::text AS stage FROM crm_leads WHERE id = $1", [leadId])).stage,
      "closed_won",
    );

    await saveLead(leadId, actor, { stage: "contacted" });
    assert.equal(
      (await one("SELECT closed_won_at FROM crm_leads WHERE id = $1", [leadId])).closed_won_at,
      null,
    );
    await run(
      "UPDATE crm_leads SET closed_won_at = '2026-01-02T03:04:05+00'::timestamptz WHERE id = $1",
      [leadId],
    );
    await saveLead(leadId, actor, { stage: "closed_won" });
    assert.equal(
      (
        await one(
          "SELECT closed_won_at > '2026-01-02T03:04:05+00'::timestamptz AS newer FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).newer,
      true,
    );
    row = (await adminData.getShareResults("week", managerActor)).rows[0];
    assert.equal(row.closedWon, 1);
    assert.equal(row.viewings, 1);
  });
});
