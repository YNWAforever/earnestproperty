import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  dbTargetOrOwned,
  mockOwnedServerDb,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";
import { applyMigrations, isolatedDatabase } from "../../../scripts/acceptance/migrated-schema.mjs";
import { MIGRATION_VERSIONS } from "../control-plane/migration-versions.js";

// Staff phones (an active colleague's phone/WhatsApp, or a live notification recipient) must not
// show up as customers. The production audit on 2026-12-10 found the manager notification numbers
// and a colleague's opt-in message counted as open leads and unanswered conversations.
//
// One real migrated schema per run; the server modules read it through the db.server mock.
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
    const schema = "staff_noise_" + randomUUID().replaceAll("-", "");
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
  const { id: adminId } = await one(
    "INSERT INTO staff_users (auth_user_id,email) VALUES ('noise-admin','noise-admin@example.invalid') RETURNING id",
  );
  await run("INSERT INTO staff_roles (staff_user_id,role) VALUES ($1,'admin')", [adminId]);
  // An active colleague whose WhatsApp is stored in local format with a space.
  await one(
    "INSERT INTO staff_users (auth_user_id,email,whatsapp,active) VALUES ('noise-colleague','colleague@example.invalid','9123 4567',true) RETURNING id",
  );
  // A former colleague: once inactive, the number is treated as a customer again.
  await one(
    "INSERT INTO staff_users (auth_user_id,email,phone,active) VALUES ('noise-former','former@example.invalid','62223333',false) RETURNING id",
  );
  // manager:1 (85266442444) is a branch-manager notification recipient seeded by the real
  // 20261116000000_enquiry_forwarding migration; it has no staff_users row in this fixture.
  const seeded = await run(
    "SELECT phone FROM enquiry_notification_recipients WHERE recipient_key='manager:1' AND retired_at IS NULL",
  );
  assert.deepEqual(seeded, [{ phone: "85266442444" }]);
  const people = {
    customer: "85261234567",
    colleague: "85291234567",
    manager: "85266442444",
    former: "85262223333",
  };
  const ids = {};
  for (const [key, phone] of Object.entries(people)) {
    const { id: contactId } = await one(
      "INSERT INTO crm_contacts (name,phone) VALUES ($1,$2) RETURNING id",
      ["合成" + key, phone],
    );
    const { id: leadId } = await one(
      "INSERT INTO crm_leads (contact_id,stage,created_at) VALUES ($1,'new',now()-interval '3 hours') RETURNING id",
      [contactId],
    );
    const { id: conversationId } = await one(
      "INSERT INTO whatsapp_conversations (contact_id,status) VALUES ($1,'open') RETURNING id",
      [contactId],
    );
    await run(
      "INSERT INTO whatsapp_messages (conversation_id,direction,message_type,text,created_at) VALUES ($1,'inbound','text','hi',now()-interval '3 hours')",
      [conversationId],
    );
    ids[key] = { contactId, leadId, conversationId };
  }
  const actor = {
    staffId: adminId,
    authUserId: "noise-admin",
    email: null,
    name: null,
    roles: ["admin"],
    bootstrap: false,
  };
  return { actor, ids };
}

const phones = (rows) => rows.map((row) => row.phone).sort();

test("staff and notification numbers are hidden from CRM lists and counts by default", async () => {
  await withSchema(async (run) => {
    const { actor, ids } = await seed(run);
    const customerOnly = ["85261234567", "85262223333"];

    const leads = await readAdminPage({ resource: "leads" }, actor);
    assert.deepEqual(phones(leads.rows), customerOnly);
    assert.equal(leads.total, 2);

    const openLeads = await readAdminPage({ resource: "leads", stage: "open", limit: 1 }, actor);
    assert.equal(openLeads.total, 2, "overview 開放查詢 excludes staff numbers");

    const inbox = await readAdminPage({ resource: "conversations" }, actor);
    assert.deepEqual(phones(inbox.rows), customerOnly, "fast inbox page");
    assert.equal(inbox.total, 2);
    const awaiting = await readAdminPage({ resource: "conversations", status: "awaiting" }, actor);
    assert.deepEqual(phones(awaiting.rows), customerOnly, "filtered inbox page");

    const counts = await adminData.getAdminAttentionCounts(actor);
    assert.equal(counts.unansweredConversations, 2);
    assert.equal(counts.unassignedLeads, 2);
    assert.equal(counts.staleNewLeads, 2);

    const daily = await adminData.getAdminDailyTasks(actor);
    const tasks = [...daily.priority, ...daily.backlog];
    assert.ok(tasks.length > 0);
    const staffIds = new Set([
      ids.colleague.leadId,
      ids.colleague.conversationId,
      ids.manager.leadId,
      ids.manager.conversationId,
    ]);
    assert.ok(tasks.every((task) => !staffIds.has(task.id)));

    const center = await adminData.listCommandCenter(actor);
    const centerPhones = center.rows.map((row) => row.phone).sort();
    assert.deepEqual(centerPhones, customerOnly);
  });
});

test("the staff filter can show staff numbers, flagged, or only them", async () => {
  await withSchema(async (run) => {
    const { actor } = await seed(run);
    const shown = await readAdminPage({ resource: "leads", staff: "show" }, actor);
    assert.equal(shown.total, 4);
    const flagged = Object.fromEntries(shown.rows.map((row) => [row.phone, row.staff_phone]));
    assert.deepEqual(flagged, {
      85261234567: false,
      85291234567: true,
      85266442444: true,
      85262223333: false,
    });
    const only = await readAdminPage({ resource: "conversations", staff: "only" }, actor);
    assert.deepEqual(phones(only.rows), ["85266442444", "85291234567"]);
  });
});
