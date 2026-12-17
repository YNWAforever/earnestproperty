import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  dbTargetOrOwned,
  mockOwnedServerDb,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";
import { applyMigrations, isolatedDatabase } from "../../../scripts/acceptance/migrated-schema.mjs";
import { MIGRATION_VERSIONS } from "../control-plane/migration-versions.js";

// 「標為垃圾／測試」 (20261210160000_crm_lead_quality.sql): marking closes a lead, hides it from
// 客戶查詢 and 跟進工作台 by default, records who did it, and 取消標記 puts the old stage back.
//
// One real migrated schema per test; the server modules read it through the db.server mock.
let current = null;
const query = async (statement, params = []) => current.query(statement, params);
const transaction = async (statements) => current.transaction(statements);
await mockOwnedServerDb(mock, query, transaction);
const { readAdminPage } = await import("./admin-pagination.server.ts");
const adminData = await import("./admin-data.server.ts");

async function withSchema(run) {
  await dbTargetOrOwned(async (target) => {
    if (!target.owned) {
      assert.equal(process.env.CRM_TEST_DATABASE_CONFIRMED, "true");
      assert.notEqual(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);
      assert.notEqual(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL_UNPOOLED);
    }
    const { sql, end } = await isolatedDatabase(target);
    const schema = "lead_quality_" + randomUUID().replaceAll("-", "");
    const scoped = (q, statement, params) => [
      q.query("SELECT set_config('search_path',$1,true)", [schema]),
      q.query(statement, params),
    ];
    current = {
      query: async (statement, params = []) =>
        (await sql.transaction((q) => scoped(q, statement, params)))[1],
      transaction: async (statements) => {
        const out = await sql.transaction((q) => [
          q.query("SELECT set_config('search_path',$1,true)", [schema]),
          ...statements.map(({ statement, params = [] }) => q.query(statement, params)),
        ]);
        return out.slice(1);
      },
    };
    try {
      await sql.query(`CREATE SCHEMA ${schema}`);
      await applyMigrations(sql, schema, MIGRATION_VERSIONS);
      await run(current.query);
    } finally {
      current = null;
      try {
        await sql.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await end();
      }
    }
  });
}

async function seed(run) {
  const one = async (statement, params) => (await run(statement, params))[0];
  const { id: managerId } = await one(
    "INSERT INTO staff_users (auth_user_id,email,name_zh) VALUES ('quality-manager','quality-manager@example.invalid','合成經理') RETURNING id",
  );
  await run("INSERT INTO staff_roles (staff_user_id,role) VALUES ($1,'manager')", [managerId]);
  const leads = {};
  for (const [key, phone, stage] of [
    ["customer", "85261234567", "contacted"],
    ["bot", "447700900123", "new"],
  ]) {
    const { id: contactId } = await one(
      "INSERT INTO crm_contacts (name,phone) VALUES ($1,$2) RETURNING id",
      ["合成" + key, phone],
    );
    const { id } = await one(
      "INSERT INTO crm_leads (contact_id,stage,created_at) VALUES ($1,$2,now()-interval '3 hours') RETURNING id",
      [contactId, stage],
    );
    leads[key] = id;
  }
  const actor = {
    staffId: managerId,
    authUserId: "quality-manager",
    email: null,
    name: null,
    roles: ["manager"],
    bootstrap: false,
  };
  return { actor, leads };
}

const versionOf = async (id, actor) => (await adminData.fetchAdminLead(id, actor)).version;
const mark = async (id, quality, actor) =>
  adminData.markAdminLeadQuality(
    { id, quality, expected_version: await versionOf(id, actor) },
    actor,
  );
const phones = (rows) => rows.map((row) => row.phone).sort();

test("marking closes the lead, hides it by default and 取消標記 restores its stage", async () => {
  await withSchema(async (run) => {
    const { actor, leads } = await seed(run);
    const before = await adminData.getAdminAttentionCounts(actor);

    const marked = await mark(leads.bot, "spam", actor);
    assert.equal(marked.ok, true);
    assert.equal(marked.changed, true);

    const [row] = await run(
      "SELECT quality,stage,quality_prior_stage,quality_marked_by,quality_marked_at IS NOT NULL AS stamped FROM crm_leads WHERE id=$1",
      [leads.bot],
    );
    assert.deepEqual(row, {
      quality: "spam",
      stage: "closed_lost",
      quality_prior_stage: "new",
      quality_marked_by: actor.staffId,
      stamped: true,
    });
    const detail = await adminData.fetchAdminLead(leads.bot, actor);
    assert.equal(detail.quality, "spam");
    assert.equal(detail.quality_marked_by_name, "合成經理");

    const audit = await run(
      "SELECT actor_id,metadata FROM audit_logs WHERE action='lead.quality' AND subject_id=$1",
      [leads.bot],
    );
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor_id, actor.staffId);
    assert.deepEqual(audit[0].metadata.before, { quality: null, stage: "new" });
    assert.deepEqual(audit[0].metadata.after, { quality: "spam", stage: "closed_lost" });

    const list = await readAdminPage({ resource: "leads" }, actor);
    assert.deepEqual(phones(list.rows), ["85261234567"]);
    assert.equal(list.total, 1);
    const shown = await readAdminPage({ resource: "leads", quality: "show" }, actor);
    assert.equal(shown.total, 2);
    const only = await readAdminPage({ resource: "leads", quality: "only" }, actor);
    assert.deepEqual(
      only.rows.map((r) => [r.phone, r.quality]),
      [["447700900123", "spam"]],
    );

    const center = await adminData.listCommandCenter(actor);
    assert.deepEqual(phones(center.rows), ["85261234567"]);
    const after = await adminData.getAdminAttentionCounts(actor);
    assert.equal(after.unassignedLeads, before.unassignedLeads - 1);

    // spam -> test keeps the stage from before the first mark.
    assert.equal((await mark(leads.bot, "test", actor)).changed, true);
    const [switched] = await run(
      "SELECT quality,stage,quality_prior_stage FROM crm_leads WHERE id=$1",
      [leads.bot],
    );
    assert.deepEqual(switched, {
      quality: "test",
      stage: "closed_lost",
      quality_prior_stage: "new",
    });
    // Re-sending the same mark changes nothing and writes no audit row.
    assert.equal((await mark(leads.bot, "test", actor)).changed, false);

    assert.equal((await mark(leads.bot, null, actor)).changed, true);
    const [cleared] = await run(
      "SELECT quality,stage,quality_prior_stage,quality_marked_by,quality_marked_at FROM crm_leads WHERE id=$1",
      [leads.bot],
    );
    assert.deepEqual(cleared, {
      quality: null,
      stage: "new",
      quality_prior_stage: null,
      quality_marked_by: null,
      quality_marked_at: null,
    });
    const audits = await run(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action='lead.quality' AND subject_id=$1",
      [leads.bot],
    );
    assert.equal(audits[0].n, 3);
    assert.equal((await readAdminPage({ resource: "leads" }, actor)).total, 2);
  });
});

test("取消標記 keeps a stage someone set while the lead was marked", async () => {
  await withSchema(async (run) => {
    const { actor, leads } = await seed(run);
    await mark(leads.customer, "test", actor);
    await run("UPDATE crm_leads SET stage='viewing', updated_at=now() WHERE id=$1", [
      leads.customer,
    ]);
    await mark(leads.customer, null, actor);
    const [row] = await run("SELECT quality,stage FROM crm_leads WHERE id=$1", [leads.customer]);
    assert.deepEqual(row, { quality: null, stage: "viewing" });
  });
});

test("a stale version is refused and nothing changes; the schema rejects other values", async () => {
  await withSchema(async (run) => {
    const { actor, leads } = await seed(run);
    const stale = await versionOf(leads.customer, actor);
    await run(
      "UPDATE crm_leads SET note='edited', updated_at=now()+interval '1 second' WHERE id=$1",
      [leads.customer],
    );
    await assert.rejects(
      adminData.markAdminLeadQuality(
        { id: leads.customer, quality: "spam", expected_version: stale },
        actor,
      ),
      (err) => err instanceof Response && err.status === 409,
    );
    const [row] = await run("SELECT quality,stage FROM crm_leads WHERE id=$1", [leads.customer]);
    assert.deepEqual(row, { quality: null, stage: "contacted" });

    await assert.rejects(
      run(
        "UPDATE crm_leads SET quality='junk',quality_marked_at=now(),quality_prior_stage='new' WHERE id=$1",
        [leads.customer],
      ),
      /crm_leads_quality_check/,
    );
    await assert.rejects(
      run("UPDATE crm_leads SET quality='spam' WHERE id=$1", [leads.customer]),
      /crm_leads_quality_check/,
    );
  });
});

test("the WhatsApp inbox hides a contact whose leads are all marked, and its counts follow", async () => {
  await withSchema(async (run) => {
    const { actor, leads } = await seed(run);
    for (const id of Object.values(leads)) {
      const [{ contact_id }] = await run("SELECT contact_id FROM crm_leads WHERE id=$1", [id]);
      const [{ id: conversationId }] = await run(
        "INSERT INTO whatsapp_conversations (contact_id,status) VALUES ($1,'open') RETURNING id",
        [contact_id],
      );
      await run(
        "INSERT INTO whatsapp_messages (conversation_id,direction,message_type,text,created_at) VALUES ($1,'inbound','text','hi',now()-interval '3 hours')",
        [conversationId],
      );
    }
    const inbox = (filters = {}) => readAdminPage({ resource: "conversations", ...filters }, actor);
    assert.equal((await inbox()).total, 2);
    const before = await adminData.getAdminAttentionCounts(actor);
    const dailyBefore = await adminData.getAdminDailyTasks(actor);
    const tasksBefore = [...dailyBefore.priority, ...dailyBefore.backlog];

    await mark(leads.bot, "spam", actor);
    // Both the fast id-first page (no search, no status) and the filtered page drop it.
    for (const filters of [{}, { status: "awaiting" }]) {
      const page = await inbox(filters);
      assert.deepEqual(phones(page.rows), ["85261234567"], JSON.stringify(filters));
      assert.equal(page.total, 1);
    }
    assert.equal((await inbox({ quality: "show" })).total, 2);
    const only = await inbox({ quality: "only" });
    assert.deepEqual(
      only.rows.map((row) => [row.phone, row.marked_lead]),
      [["447700900123", true]],
    );
    const after = await adminData.getAdminAttentionCounts(actor);
    assert.equal(after.unansweredConversations, before.unansweredConversations - 1);
    const dailyAfter = await adminData.getAdminDailyTasks(actor);
    const tasksAfter = [...dailyAfter.priority, ...dailyAfter.backlog];
    assert.equal(tasksAfter.length, tasksBefore.length - 2);
    assert.ok(tasksAfter.every((task) => task.phone !== "447700900123"));

    // A second, unmarked lead for the same contact brings the conversation back.
    const [{ contact_id: botContact }] = await run("SELECT contact_id FROM crm_leads WHERE id=$1", [
      leads.bot,
    ]);
    await run("INSERT INTO crm_leads (contact_id,stage) VALUES ($1,'new')", [botContact]);
    assert.equal((await inbox()).total, 2);
  });
});
