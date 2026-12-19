import assert from "node:assert/strict";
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
].map(sql);
// Minimal columns/tables the unified attention and daily-task reads rely on. Real-schema
// coverage lives in the full-migration tests (crm-staff-noise, contact-identity).
const SHIM = `
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES whatsapp_conversations(id);
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS first_human_response_at timestamptz;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS association_review boolean NOT NULL DEFAULT false;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS public_listing_no text;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS crm_lead_id uuid REFERENCES crm_leads(id);
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS provider_thread_review boolean NOT NULL DEFAULT false;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS requested_staff_id uuid;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS enquiry_owner_staff_id uuid;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS placement_source text;
ALTER TABLE whatsapp_conversations ADD COLUMN IF NOT EXISTS assignment_version bigint NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_conversations ADD COLUMN IF NOT EXISTS confirmed_staff_id uuid;
CREATE TABLE IF NOT EXISTS whatsapp_enquiry_reference_links (
  event_id uuid,
  ref_index int,
  conversation_id uuid,
  inquiry_id uuid,
  source text,
  external_listing_id text,
  created_at timestamptz
);
CREATE TABLE IF NOT EXISTS staff_notification_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid,
  conversation_id uuid,
  recipient_staff_id uuid,
  assignment_version bigint DEFAULT 0,
  activation_generation uuid,
  purpose text DEFAULT 'action_required',
  acknowledgement_required boolean DEFAULT true,
  work_state text DEFAULT 'pending',
  created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS whatsapp_enquiry_activations (id uuid PRIMARY KEY, ended_at timestamptz);
CREATE TABLE IF NOT EXISTS whatsapp_staff_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid,
  channel_id text,
  eligible boolean DEFAULT true,
  retired_at timestamptz
);
CREATE TABLE IF NOT EXISTS crm_private_enquiry_requests (
  id uuid PRIMARY KEY,
  kind text NOT NULL,
  requester_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);`;
const ACCESS = sql("20260929104000_whatsapp_enquiry_access.sql");
const REPLY_SHIM =
  "CREATE OR REPLACE FUNCTION wa_can_reply_enquiry(p_actor uuid,p_inquiry uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_inquiry IS NOT NULL $$;";
// FX-12: the 可能重複客戶 count reads the review table (real migration).
const REVIEWS = sql("20261013100000_contact_identity_review.sql");
const ACKS = sql("20261218120000_conversation_work_acknowledgements.sql");

let db;
let queryCount = 0;
const query = async (statement, params = []) => {
  queryCount += 1;
  return (await db.query(statement, params)).rows;
};
const transaction = async (statements) =>
  db.transaction(async (tx) => {
    const out = [];
    for (const { statement, params = [] } of statements)
      out.push((await tx.query(statement, params)).rows);
    return out;
  });
await mockOwnedServerDb(mock, query, transaction);
const adminData = await import("./admin-data.server.ts");

async function freshDb() {
  db = new PGlite({ extensions: { pgcrypto } });
  for (const statement of [...BASE, SHIM, STAFF_PHONE_SHIM, ACCESS, REPLY_SHIM, REVIEWS, ACKS])
    await db.exec(statement);
  queryCount = 0;
}

// Seeding talks to PGlite directly so it never counts as a production read.
const run = async (statement, params = []) => (await db.query(statement, params)).rows;
const one = async (statement, params = []) => (await run(statement, params))[0];

async function addActivity(leadId, staffId, type, minutesAgo) {
  await run(
    `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, created_at)
     VALUES ($1, $2, $3, now() - make_interval(mins => $4::int))`,
    [leadId, staffId, type, minutesAgo],
  );
}

async function addMessage(conversationId, direction, minutesAgo) {
  await run(
    `INSERT INTO whatsapp_messages (conversation_id, direction, message_type, created_at)
     VALUES ($1, $2, 'text', now() - make_interval(mins => $3::int))`,
    [conversationId, direction, minutesAgo],
  );
}

async function addLead(stage, assignee, minutesAgo) {
  const row = await one(
    `INSERT INTO crm_leads (stage, assigned_agent_id, created_at)
     VALUES ($1, $2, now() - make_interval(mins => $3::int)) RETURNING id`,
    [stage, assignee, minutesAgo],
  );
  return row.id;
}

async function seed() {
  const branchId = async (slug) =>
    (await one("SELECT id FROM branches WHERE slug = $1", [slug])).id;
  const lido = await branchId("lido");
  const rhine = await branchId("rhine");
  const actors = {};
  for (const [key, role, branch] of [
    ["admin", "admin", null],
    ["managerLido", "manager", lido],
    ["agentA", "agent", lido],
    ["agentB", "agent", rhine],
  ]) {
    const authUserId = "attention-" + key;
    const { id } = await one(
      "INSERT INTO staff_users (auth_user_id, email, branch_id) VALUES ($1, $2, $3) RETURNING id",
      [authUserId, authUserId + "@example.invalid", branch],
    );
    await run("INSERT INTO staff_roles (staff_user_id, role) VALUES ($1, $2)", [id, role]);
    actors[key] = {
      staffId: id,
      authUserId,
      email: null,
      name: null,
      roles: [role],
      bootstrap: false,
    };
  }
  const { agentA, agentB } = actors;

  const leads = {
    L1: await addLead("new", null, 300),
    L2: await addLead("new", agentA.staffId, 240),
    L3: await addLead("new", agentA.staffId, 240),
    L4: await addLead("new", agentB.staffId, 60),
    L5: await addLead("contacted", null, 600),
    L6: await addLead("closed_lost", null, 600),
    L7: await addLead("new", agentB.staffId, 180),
  };
  await addActivity(leads.L3, agentA.staffId, "note", 30);
  await addActivity(leads.L7, null, "follow_up", 180);

  const contact = async (name, phone) =>
    (
      await one("INSERT INTO crm_contacts (name, phone) VALUES ($1, $2) RETURNING id", [
        name,
        phone,
      ])
    ).id;
  const conversation = async (status, assignee, contactId = null) =>
    (
      await one(
        "INSERT INTO whatsapp_conversations (status, assigned_agent_id, contact_id) VALUES ($1, $2, $3) RETURNING id",
        [status, assignee, contactId],
      )
    ).id;
  const conversations = {
    C1: await conversation("open", agentA.staffId, await contact("合成客戶甲", null)),
    C2: await conversation("open", agentA.staffId),
    C3: await conversation("open", agentB.staffId),
    C4: await conversation("closed", agentA.staffId),
    C5: await conversation("open", null, await contact("", "61234567")),
    C6: await conversation("open", agentA.staffId),
  };
  await addMessage(conversations.C1, "inbound", 360);
  await addMessage(conversations.C2, "inbound", 300);
  await addMessage(conversations.C2, "outbound", 290);
  await addMessage(conversations.C3, "inbound", 30);
  await addMessage(conversations.C4, "inbound", 20);
  await addMessage(conversations.C5, "inbound", 120);

  return { actors, leads, conversations };
}

async function withSeed(fn) {
  await freshDb();
  try {
    await fn(await seed());
  } finally {
    await db.close();
  }
}

test("migrations and the real wa_can_read_conversation load on PGlite", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const canRead = async (actor, conversationId) =>
      (await one("SELECT wa_can_read_conversation($1, $2) AS ok", [actor.staffId, conversationId]))
        .ok;
    assert.equal(await canRead(actors.admin, conversations.C5), true);
    assert.equal(await canRead(actors.managerLido, conversations.C5), false);
    assert.equal(await canRead(actors.managerLido, conversations.C1), true);
    assert.equal(await canRead(actors.managerLido, conversations.C3), false);
  });
});

const counts = (actor) => adminData.getAdminAttentionCounts(actor);
const tasks = (actor) => adminData.getAdminDailyTasks(actor);
const allTaskIds = async (actor) => {
  const data = await tasks(actor);
  return [...data.priority, ...data.backlog].map((task) => task.id);
};
const readConversationPage = async (input, actor) => {
  const { buildAdminPageQuery } = await import("./admin-pagination-query.ts");
  const built = buildAdminPageQuery({ resource: "conversations", limit: 50, ...input }, actor, {
    enquiries: true,
  });
  const [result] = await run(built.statement, built.params);
  const rows = typeof result.rows === "string" ? JSON.parse(result.rows) : result.rows;
  return { rows, total: Number(result.total) };
};
const baseCounts = {
  urgentConversations: 0,
  backlogConversations: 0,
  awaitingHandoff: 0,
  todayFollowups: 0,
  identityReviewsOpen: 0,
  actionableUnansweredConversations: 0,
};

test("counts follow each role's read scope and the unified awaiting rule", async () => {
  await withSeed(async ({ actors }) => {
    // C1/C3/C4/C5 await a human reply: C4 is closed but has a fresh inbound message.
    assert.deepEqual(await counts(actors.admin), {
      ...baseCounts,
      unansweredConversations: 4,
      actionableUnansweredConversations: 4,
      unassignedLeads: 2,
      staleNewLeads: 3,
      leadsNeedingAttention: 4,
    });
    // managerLido can read C1/C4 only; leads are unscoped.
    assert.deepEqual(await counts(actors.managerLido), {
      ...baseCounts,
      unansweredConversations: 2,
      actionableUnansweredConversations: 2,
      unassignedLeads: 2,
      staleNewLeads: 3,
      leadsNeedingAttention: 4,
    });
    // agentA: C1/C4 · L2.
    assert.deepEqual(await counts(actors.agentA), {
      ...baseCounts,
      unansweredConversations: 2,
      actionableUnansweredConversations: 2,
      unassignedLeads: 0,
      staleNewLeads: 1,
      leadsNeedingAttention: 1,
    });
    // agentB: C3 · L7.
    assert.deepEqual(await counts(actors.agentB), {
      ...baseCounts,
      unansweredConversations: 1,
      actionableUnansweredConversations: 1,
      unassignedLeads: 0,
      staleNewLeads: 1,
      leadsNeedingAttention: 1,
    });
  });
});

test("a lead that is both unassigned and stale counts once in leadsNeedingAttention", async () => {
  await withSeed(async ({ actors, leads }) => {
    const before = await counts(actors.admin);
    assert.equal(before.unassignedLeads + before.staleNewLeads, 5);
    assert.equal(before.leadsNeedingAttention, 4);
    await run("UPDATE crm_leads SET stage = 'closed_lost' WHERE id = $1", [leads.L1]);
    const after = await counts(actors.admin);
    assert.equal(after.unassignedLeads + after.staleNewLeads, 3);
    assert.equal(after.leadsNeedingAttention, 3);
  });
});

test("an awaiting conversation follows the shared rule regardless of last direction", async () => {
  await withSeed(async ({ actors, conversations }) => {
    assert.equal((await counts(actors.admin)).unansweredConversations, 4);
    assert.equal((await counts(actors.agentA)).unansweredConversations, 2);

    // C1 is answered by a human: no active inquiry, latest message outbound → no longer awaiting.
    await addMessage(conversations.C1, "outbound", 0);
    assert.equal((await counts(actors.admin)).unansweredConversations, 3);
    assert.equal((await counts(actors.agentA)).unansweredConversations, 1);

    // C2 gets a new inbound message → awaiting again.
    await addMessage(conversations.C2, "inbound", 0);
    assert.equal((await counts(actors.admin)).unansweredConversations, 4);
    assert.equal((await counts(actors.agentA)).unansweredConversations, 2);
  });
});

test("an active inquiry stays awaiting after an auto outbound greeting until a human reply is recorded", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const { id: inquiryId } = await one(
      "INSERT INTO inquiries (conversation_id, source, status, name) VALUES ($1, 'whatsapp', 'open', '合成') RETURNING id",
      [conversations.C2],
    );
    // C2's latest message is outbound; an active inquiry without a human response still counts.
    assert.equal((await counts(actors.admin)).unansweredConversations, 5);
    await addMessage(conversations.C2, "outbound", 0);
    assert.equal((await counts(actors.admin)).unansweredConversations, 5);
    await run("UPDATE inquiries SET first_human_response_at = now() WHERE id = $1", [inquiryId]);
    assert.equal((await counts(actors.admin)).unansweredConversations, 4);
  });
});

test("any activity in the last 2 hours keeps a new lead off the stale count", async () => {
  await withSeed(async ({ actors, leads }) => {
    await addActivity(leads.L2, actors.agentA.staffId, "note", 0);
    assert.equal((await counts(actors.agentA)).staleNewLeads, 0);
    assert.equal((await counts(actors.admin)).staleNewLeads, 2);
  });
});

test("each count read is a single statement and rejects missing actors", async () => {
  await withSeed(async ({ actors }) => {
    queryCount = 0;
    await counts(actors.agentA);
    assert.equal(queryCount, 1);
    await tasks(actors.agentA);
    assert.equal(queryCount, 5);
    for (const read of [counts, tasks])
      await assert.rejects(
        read(null),
        (error) => error instanceof Response && error.status === 403,
      );
    assert.equal(queryCount, 5);
  });
});

test("daily tasks follow the same scope and split priority from the older backlog", async () => {
  await withSeed(async ({ actors, leads, conversations }) => {
    const name = new Map(
      [...Object.entries(conversations), ...Object.entries(leads)].map(([key, id]) => [id, key]),
    );
    const sequence = (list) => list.map((task) => `${task.kind}:${name.get(task.id) ?? "?"}`);
    const admin = await tasks(actors.admin);
    assert.deepEqual(sequence(admin.priority), [
      "conversation:C1",
      "conversation:C5",
      "conversation:C3",
      "conversation:C4",
      "lead:L5",
      "lead:L1",
      "lead:L2",
      "lead:L7",
    ]);
    assert.equal(admin.backlog.length, 0);
    assert.equal(admin.scope, "all");
    assert.ok(admin.priority.every((task) => task.bucket === "recent"));
    assert.deepEqual(sequence((await tasks(actors.managerLido)).priority), [
      "conversation:C1",
      "conversation:C4",
      "lead:L5",
      "lead:L1",
      "lead:L2",
      "lead:L7",
    ]);
    assert.deepEqual(sequence((await tasks(actors.agentA)).priority), [
      "conversation:C1",
      "conversation:C4",
      "lead:L2",
    ]);
    assert.equal((await tasks(actors.agentA)).scope, "own");
    assert.deepEqual(sequence((await tasks(actors.agentB)).priority), [
      "conversation:C3",
      "lead:L7",
    ]);

    const title = (id) => admin.priority.find((task) => task.id === id)?.title;
    assert.equal(title(conversations.C1), "合成客戶甲");
    assert.equal(title(conversations.C5), "61234567");
    assert.equal(title(conversations.C3), "WhatsApp 客戶");
    assert.equal(title(leads.L1), "未命名客戶");
    for (const task of admin.priority)
      assert.ok(Number.isFinite(Date.parse(task.waitingSince)), task.waitingSince);

    for (let n = 0; n < 12; n += 1) await addLead("new", null, 210);
    const expanded = await tasks(actors.admin);
    assert.equal(expanded.priority.length, 20);
    assert.equal(expanded.backlog.length, 0);
    assert.ok(expanded.priority.every((task) => task.bucket === "recent"));
  });
});

test("daily tasks place older backlog separately from priority work", async () => {
  await withSeed(async ({ actors }) => {
    const before = await tasks(actors.admin);
    const oldLead = await addLead("new", null, 60 * 30);
    const oldContact = (
      await one("INSERT INTO crm_contacts (name, source) VALUES ('舊客戶', 'website') RETURNING id")
    ).id;
    const oldConversation = (
      await one(
        "INSERT INTO whatsapp_conversations (contact_id, status, assigned_agent_id) VALUES ($1, 'open', $2) RETURNING id",
        [oldContact, actors.agentA.staffId],
      )
    ).id;
    await addMessage(oldConversation, "inbound", 60 * 48);
    const regularContactId = (
      await one("INSERT INTO crm_contacts (name, source) VALUES ('陳測試', 'website') RETURNING id")
    ).id;
    const regularLead = (
      await one(
        "INSERT INTO crm_leads (contact_id, stage, source, created_at) VALUES ($1, 'new', 'website', now() - interval '220 minutes') RETURNING id",
        [regularContactId],
      )
    ).id;

    const actual = await tasks(actors.admin);
    assert.equal(actual.priority.length, before.priority.length + 1);
    assert.ok(actual.priority.some((task) => task.id === regularLead));
    assert.deepEqual(
      actual.backlog.map((task) => task.id),
      [oldConversation, oldLead],
    );
    assert.ok(actual.backlog.every((task) => task.bucket === "backlog"));
    assert.ok(actual.priority.every((task) => task.bucket !== "backlog"));
  });
});

test("urgent and backlog conversation counts match the reply window", async () => {
  await withSeed(async ({ actors }) => {
    const contact = async (name) =>
      (await one("INSERT INTO crm_contacts (name) VALUES ($1) RETURNING id", [name])).id;
    const urgent = (
      await one(
        "INSERT INTO whatsapp_conversations (contact_id, status, assigned_agent_id) VALUES ($1,'open',$2) RETURNING id",
        [await contact("緊急客戶"), actors.agentA.staffId],
      )
    ).id;
    const backlog = (
      await one(
        "INSERT INTO whatsapp_conversations (contact_id, status, assigned_agent_id) VALUES ($1,'open',$2) RETURNING id",
        [await contact("積壓客戶"), actors.agentA.staffId],
      )
    ).id;
    await addMessage(urgent, "inbound", 23 * 60);
    await addMessage(backlog, "inbound", 30 * 60);
    const result = await counts(actors.admin);
    assert.equal(result.urgentConversations, 1);
    assert.equal(result.backlogConversations, 1);
    const daily = await tasks(actors.admin);
    assert.equal(daily.priority.find((task) => task.id === urgent)?.bucket, "urgent");
    assert.equal(daily.backlog.find((task) => task.id === backlog)?.bucket, "backlog");
    const urgentPage = await readConversationPage({ status: "urgent" }, actors.admin);
    assert.equal(urgentPage.total, 1);
    assert.equal(urgentPage.rows[0].id, urgent);
    const backlogPage = await readConversationPage({ status: "backlog" }, actors.admin);
    assert.equal(backlogPage.total, 1);
    assert.equal(backlogPage.rows[0].id, backlog);
  });
});

test("a private acknowledgement leaves actionable work without becoming a system reply", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const before = await counts(actors.admin);
    await run(
      `INSERT INTO conversation_work_acknowledgements
         (conversation_id, actor_staff_id, reason, acknowledged_at)
       VALUES ($1, $2, 'private_phone', now())`,
      [conversations.C1, actors.agentA.staffId],
    );
    const inquiry = await one(
      `INSERT INTO inquiries (conversation_id, source, status, name)
       VALUES ($1, 'whatsapp', 'open', '私人跟進') RETURNING first_human_response_at`,
      [conversations.C1],
    );

    const after = await counts(actors.admin);
    assert.equal(after.unansweredConversations, before.unansweredConversations);
    assert.equal(after.actionableUnansweredConversations, before.unansweredConversations - 1);
    assert.equal(inquiry.first_human_response_at, null);
    assert.equal((await allTaskIds(actors.admin)).includes(conversations.C1), false);
    const awaitingPage = await readConversationPage({ status: "awaiting" }, actors.admin);
    assert.equal(awaitingPage.total, 3);
    assert.equal(
      awaitingPage.rows.some((row) => row.id === conversations.C1),
      false,
    );
    assert.equal(
      (await readConversationPage({}, actors.admin)).rows.find((row) => row.id === conversations.C1)
        ?.private_ack_active,
      true,
    );
    assert.equal((await readConversationPage({}, actors.admin)).total, 6);

    await addMessage(conversations.C1, "inbound", 0);
    assert.equal(
      (await counts(actors.admin)).actionableUnansweredConversations,
      before.unansweredConversations,
    );
    assert.equal((await allTaskIds(actors.admin)).includes(conversations.C1), true);
  });
});

test("private follow-up writes are scoped, audited, idempotent, and reversible", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const lead = await one(
      "INSERT INTO crm_leads (stage, assigned_agent_id) VALUES ('new', $1) RETURNING id",
      [actors.agentA.staffId],
    );
    await run("UPDATE whatsapp_conversations SET contact_id=NULL WHERE id=$1", [conversations.C1]);
    await run(
      "INSERT INTO inquiries (conversation_id, source, status, name, crm_lead_id) VALUES ($1, 'whatsapp', 'open', '私人客戶', $2)",
      [conversations.C1, lead.id],
    );
    const input = {
      conversationId: conversations.C1,
      action: "phone",
      reason: null,
      dueAt: null,
    };
    const first = await adminData.recordConversationFollowUp(input, actors.agentA);
    const second = await adminData.recordConversationFollowUp(input, actors.agentA);
    assert.equal(first.acknowledgementId, second.acknowledgementId);
    assert.equal((await counts(actors.agentA)).actionableUnansweredConversations, 1);
    const activity = await one(
      "SELECT activity_type, completed_at IS NOT NULL AS completed FROM crm_activities WHERE lead_id=$1",
      [lead.id],
    );
    assert.equal(activity.activity_type, "call");
    assert.equal(activity.completed, true);
    const inquiry = await one(
      "SELECT first_human_response_at FROM inquiries WHERE conversation_id=$1",
      [conversations.C1],
    );
    assert.equal(inquiry.first_human_response_at, null);
    await assert.rejects(
      () => adminData.recordConversationFollowUp(input, actors.agentB),
      (error) => error instanceof Response && error.status === 403,
    );
    await adminData.undoConversationFollowUp({ conversationId: conversations.C1 }, actors.agentA);
    assert.equal((await counts(actors.agentA)).actionableUnansweredConversations, 2);
    const undone = await one(
      "SELECT undone_at IS NOT NULL AS undone FROM conversation_work_acknowledgements WHERE id=$1",
      [first.acknowledgementId],
    );
    assert.equal(undone.undone, true);
  });
});

test("manager exception counts are company-wide and batch undo is bounded", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const counts = await adminData.getManagerExceptionCounts(actors.managerLido);
    assert.equal(counts.unassignedLeads >= 2, true);
    assert.equal(counts.companyPendingHandoffs, 0);
    assert.equal(counts.closingReplyWindow, 0);
    assert.equal(counts.managerHelp, 0);
    assert.equal(counts.historicalBacklog, 0);
    const result = await adminData.recordPrivateFollowUpBatch(
      { conversationIds: [conversations.C1, conversations.C3] },
      actors.managerLido,
    );
    assert.deepEqual(result.conversationIds, [conversations.C1]);
    const undone = await adminData.undoPrivateFollowUpBatch(
      { conversationIds: [conversations.C1, conversations.C3] },
      actors.managerLido,
    );
    assert.deepEqual(undone.conversationIds, [conversations.C1]);
    await assert.rejects(
      () => adminData.getManagerExceptionCounts(actors.agentA),
      (error) => error instanceof Response && error.status === 403,
    );
  });
});
test("internal test records stay out of attention counts and daily tasks", async () => {
  await withSeed(async ({ actors }) => {
    const beforeCounts = await counts(actors.admin);
    const beforeTasks = await allTaskIds(actors.admin);
    const contact = async (name, tags = "{}") =>
      (
        await one(
          "INSERT INTO crm_contacts (name, source, tags) VALUES ($1, 'website', $2::text[]) RETURNING id",
          [name, tags],
        )
      ).id;
    const lead = async (contactId, source, minutesAgo) =>
      (
        await one(
          "INSERT INTO crm_leads (contact_id, stage, source, created_at) VALUES ($1, 'new', $2, now() - make_interval(mins => $3::int)) RETURNING id",
          [contactId, source, minutesAgo],
        )
      ).id;

    const prefixedContact = await contact("[內部測試] A065407 售盤指派驗證");
    await lead(prefixedContact, "website", 150);
    const sourceContact = await contact("普通姓名");
    await lead(sourceContact, "manual_test", 120);
    const taggedContact = await contact("內部核對", "{internal-test}");
    await lead(taggedContact, "website", 90);
    const testConversation = (
      await one(
        "INSERT INTO whatsapp_conversations (contact_id, status, assigned_agent_id) VALUES ($1, 'open', $2) RETURNING id",
        [prefixedContact, actors.agentA.staffId],
      )
    ).id;
    await addMessage(testConversation, "inbound", 15);

    assert.deepEqual(await counts(actors.admin), beforeCounts);
    assert.deepEqual(await allTaskIds(actors.admin), beforeTasks);

    // The inbox default and awaiting filter exclude the same internal test conversation.
    assert.equal((await readConversationPage({}, actors.admin)).total, 6);
    assert.equal((await readConversationPage({ status: "awaiting" }, actors.admin)).total, 4);
    assert.equal((await readConversationPage({ quality: "show" }, actors.admin)).total, 7);
    const shown = await readConversationPage({ quality: "show" }, actors.admin);
    assert.equal(
      shown.rows.find((row) => row.id === testConversation)?.internal_test_contact,
      true,
    );
  });
});

test("pending actionable handoffs are counted for their staff member and appear as daily tasks", async () => {
  await withSeed(async ({ actors, conversations }) => {
    const { id: inquiryId } = await one(
      "INSERT INTO inquiries (conversation_id, source, status, name) VALUES ($1, 'whatsapp', 'open', '合成') RETURNING id",
      [conversations.C1],
    );
    const { id: activationId } = await one(
      "INSERT INTO whatsapp_enquiry_activations (id) VALUES (gen_random_uuid()) RETURNING id",
    );
    await run(
      "UPDATE whatsapp_conversations SET assignment_version=1, confirmed_staff_id=$2, assigned_agent_id=$2, channel_id='test-channel' WHERE id=$1",
      [conversations.C1, actors.agentA.staffId],
    );
    await run(
      "INSERT INTO whatsapp_staff_channels (staff_id, channel_id, eligible) VALUES ($1, 'test-channel', true)",
      [actors.agentA.staffId],
    );
    const { id: notificationId } = await one(
      `INSERT INTO staff_notification_intents
        (inquiry_id, conversation_id, recipient_staff_id, assignment_version, activation_generation, purpose, acknowledgement_required, work_state)
       VALUES ($1, $2, $3, 1, $4, 'action_required', true, 'pending') RETURNING id`,
      [inquiryId, conversations.C1, actors.agentA.staffId, activationId],
    );
    assert.equal((await counts(actors.agentA)).awaitingHandoff, 1);
    assert.equal((await counts(actors.admin)).awaitingHandoff, 0);
    const handoffPage = await readConversationPage({ status: "handoff" }, actors.agentA);
    assert.equal(handoffPage.total, 1);
    assert.equal(handoffPage.rows[0].id, conversations.C1);
    assert.equal(handoffPage.rows[0].handoff_state, "pending");
    assert.equal((await readConversationPage({ status: "handoff" }, actors.admin)).total, 0);
    const agentDaily = await tasks(actors.agentA);
    const handoff = agentDaily.priority.find((task) => task.kind === "handoff");
    assert.equal(handoff?.id, notificationId);
    assert.equal(handoff?.conversationId, conversations.C1);
    assert.equal(handoff?.inquiryId, inquiryId);

    // A newer acknowledged notification must not hide the pending one, and an internal test
    // handoff excluded by the inbox default filters must not inflate the count.
    await run(
      `INSERT INTO staff_notification_intents
        (inquiry_id, conversation_id, recipient_staff_id, assignment_version, activation_generation, purpose, acknowledgement_required, work_state, created_at)
       VALUES ($1, $2, $3, 1, $4, 'action_required', true, 'acknowledged', now() + interval '1 minute')`,
      [inquiryId, conversations.C1, actors.agentA.staffId, activationId],
    );
    const testContact = await one(
      "INSERT INTO crm_contacts (name, source) VALUES ('[內部測試] 接手', 'manual_test') RETURNING id",
    );
    const testConversation = await one(
      `INSERT INTO whatsapp_conversations
        (contact_id, status, assigned_agent_id, assignment_version, confirmed_staff_id, channel_id)
       VALUES ($1, 'open', $2, 1, $2, 'test-channel') RETURNING id`,
      [testContact.id, actors.agentA.staffId],
    );
    const testInquiry = await one(
      "INSERT INTO inquiries (conversation_id, source, status, name) VALUES ($1, 'whatsapp', 'open', '合成') RETURNING id",
      [testConversation.id],
    );
    await run(
      `INSERT INTO staff_notification_intents
        (inquiry_id, conversation_id, recipient_staff_id, assignment_version, activation_generation, purpose, acknowledgement_required, work_state)
       VALUES ($1, $2, $3, 1, $4, 'action_required', true, 'pending')`,
      [testInquiry.id, testConversation.id, actors.agentA.staffId, activationId],
    );
    assert.equal((await counts(actors.agentA)).awaitingHandoff, 1);
    const filteredHandoff = await readConversationPage({ status: "handoff" }, actors.agentA);
    assert.equal(filteredHandoff.total, 1);
    assert.equal(filteredHandoff.rows[0].id, conversations.C1);
    assert.equal(filteredHandoff.rows[0].handoff_state, "pending");
    assert.equal(
      (await tasks(actors.agentA)).priority.filter((task) => task.kind === "handoff").length,
      1,
    );

    await run("UPDATE staff_notification_intents SET work_state='acknowledged' WHERE id=$1", [
      notificationId,
    ]);
    assert.equal((await counts(actors.agentA)).awaitingHandoff, 0);
    assert.equal((await readConversationPage({ status: "handoff" }, actors.agentA)).total, 0);
    assert.equal(
      (await tasks(actors.agentA)).priority.some((task) => task.kind === "handoff"),
      false,
    );
  });
});

test("due follow-ups count distinct leads and surface as daily follow-up tasks", async () => {
  await withSeed(async ({ actors, leads }) => {
    await run(
      "INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at) VALUES ($1, $2, 'follow_up', '致電確認', now() - interval '1 hour')",
      [leads.L1, actors.agentA.staffId],
    );
    // Notes and future-due activities are not today's follow-ups.
    await run(
      "INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at) VALUES ($1, $2, 'note', '備註', now() - interval '1 hour')",
      [leads.L2, actors.agentA.staffId],
    );
    await run(
      "INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at) VALUES ($1, $2, 'follow_up', '明日再問', now() + interval '30 hours')",
      [leads.L1, actors.agentA.staffId],
    );
    assert.equal((await counts(actors.admin)).todayFollowups, 1);
    assert.equal((await counts(actors.agentA)).todayFollowups, 0);
    const adminDaily = await tasks(actors.admin);
    const due = adminDaily.priority.find((task) => task.kind === "follow_up");
    assert.equal(due?.leadId, leads.L1);
    assert.equal(due?.detail, "今日跟進：致電確認");
    await run(
      "UPDATE crm_activities SET completed_at = now() WHERE lead_id = $1 AND activity_type = 'follow_up' AND due_at < now()",
      [leads.L1],
    );
    assert.equal((await counts(actors.admin)).todayFollowups, 0);
  });
});

test("pending private enquiry requests appear as manager daily tasks only", async () => {
  await withSeed(async ({ actors, leads }) => {
    const id = "50000000-0000-4000-8000-000000000001";
    await run(
      `INSERT INTO crm_private_enquiry_requests (id, kind, requester_id, lead_id, status, created_at)
       VALUES ($1, 'handoff', $2, $3, 'pending', now() - interval '30 minutes')`,
      [id, actors.agentA.staffId, leads.L1],
    );
    for (const actor of [actors.admin, actors.managerLido]) {
      const result = await tasks(actor);
      const task = result.priority.find((item) => item.id === id);
      assert.equal(task?.kind, "private_request");
      assert.equal(task?.bucket, "recent");
      assert.match(task?.detail ?? "", /接手/);
    }
    for (const actor of [actors.agentA, actors.agentB]) {
      const result = await tasks(actor);
      assert.equal(
        [...result.priority, ...result.backlog].some((task) => task.kind === "private_request"),
        false,
      );
    }
  });
});
