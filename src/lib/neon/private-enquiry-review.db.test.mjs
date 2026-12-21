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
  "20261219100000_crm_private_enquiry_workflows.sql",
  "20261216120000_share_events.sql",
  "20261220120000_share_referral_events.sql",
  "20261221120000_share_referral_tracking_version.sql",
].map(sql);
const SHIM = `
ALTER TABLE properties ADD COLUMN IF NOT EXISTS source_authority text;
CREATE TABLE property_public_members (property_id uuid PRIMARY KEY, public_listing_no text NOT NULL);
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
const { buildAdminPageQuery } = await import("./admin-pagination-query.ts");

async function freshDb() {
  db = new PGlite({ extensions: { pgcrypto } });
  for (const statement of [...BASE, SHIM, STAFF_PHONE_SHIM]) await db.exec(statement);
}

async function withDb(fn) {
  await freshDb();
  try {
    await fn();
  } finally {
    await db.close();
  }
}

const run = async (statement, params = []) => (await db.query(statement, params)).rows;
const one = async (statement, params = []) => (await run(statement, params))[0];

async function addStaff({ nameZh = null, active = true } = {}) {
  const id = randomUUID();
  const row = await one(
    `INSERT INTO staff_users (auth_user_id, email, name_zh, active)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [id, `review-${id}@example.invalid`, nameZh, active],
  );
  return row.id;
}

const actorFor = (staffId, roles = ["agent"]) => ({
  staffId,
  authUserId: "private-review-test",
  email: null,
  name: null,
  roles,
  bootstrap: false,
});

function privateInput(fields = {}) {
  return {
    requestId: randomUUID(),
    name: "合成客戶",
    phone: "5123 4567",
    channel: "whatsapp",
    ...fields,
  };
}

async function leadVersion(leadId) {
  const row = await one(
    `SELECT to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS v
       FROM crm_leads WHERE id = $1`,
    [leadId],
  );
  return row.v;
}

async function readLeadPage(input, actor) {
  const built = buildAdminPageQuery({ resource: "leads", limit: 50, ...input }, actor);
  const result = await one(built.statement, built.params);
  const rows = typeof result.rows === "string" ? JSON.parse(result.rows) : result.rows;
  return { rows, total: Number(result.total) };
}

test("cross-owner capture offers a private handoff without revealing the other lead", async () => {
  await withDb(async () => {
    const owner = await addStaff({ nameZh: "原負責" });
    const requester = await addStaff({ nameZh: "申請人" });
    const ownerActor = actorFor(owner);
    const requesterActor = actorFor(requester);
    const created = await adminData.recordPrivateEnquiry(privateInput(), ownerActor);
    assert.equal(created.status, "created");
    assert.deepEqual(await adminData.recordPrivateEnquiry(privateInput(), requesterActor), {
      status: "other_owner",
    });
    await assert.rejects(
      () =>
        adminData.requestPrivateEnquiryHandoff(
          { requestId: randomUUID(), phone: "51234567" },
          actorFor(requester, ["viewer"]),
        ),
      (error) => error.status === 403,
    );
    const requestId = randomUUID();
    const pending = await adminData.requestPrivateEnquiryHandoff(
      { requestId, phone: "+852 5123 4567" },
      requesterActor,
    );
    assert.deepEqual(pending, { status: "pending", requestId });
    assert.deepEqual(
      await adminData.requestPrivateEnquiryHandoff(
        { requestId, phone: "51234567" },
        requesterActor,
      ),
      pending,
    );
    const mine = await adminData.getMyPrivateEnquiryRequests(requesterActor);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].leadId, null);
    assert.equal(mine[0].status, "pending");
    assert.doesNotMatch(JSON.stringify(mine), /合成客戶|5123|原負責/);
    const stored = await one(
      "SELECT prior_owner_id, lead_id, reason FROM crm_private_enquiry_requests WHERE request_id = $1",
      [requestId],
    );
    assert.equal(stored.prior_owner_id, owner);
    assert.equal(stored.lead_id, created.leadId);
    assert.equal(stored.reason, null);
    assert.equal((await run("SELECT id FROM crm_leads")).length, 1);
    for (const table of ["inquiries", "whatsapp_conversations", "whatsapp_messages"])
      assert.equal((await run(`SELECT id FROM ${table}`)).length, 0, table);
  });
});

test("manager approval reassigns the open lead and keeps original private credit", async () => {
  await withDb(async () => {
    const owner = await addStaff({ nameZh: "原負責" });
    const requester = await addStaff({ nameZh: "接手人" });
    const manager = await addStaff({ nameZh: "主管" });
    const created = await adminData.recordPrivateEnquiry(privateInput(), actorFor(owner));
    const requestId = randomUUID();
    await adminData.requestPrivateEnquiryHandoff(
      { requestId, phone: "51234567" },
      actorFor(requester),
    );
    const review = await adminData.getPrivateEnquiryReview(actorFor(manager, ["manager"]));
    assert.equal(review.requests.length, 1);
    assert.equal(review.requests[0].kind, "handoff");
    assert.equal(review.requests[0].requesterName, "接手人");
    assert.equal(review.requests[0].currentOwnerName, "原負責");
    assert.equal(review.requests[0].leadPhone, "85251234567");
    await assert.rejects(
      () => adminData.getPrivateEnquiryReview(actorFor(requester)),
      (error) => error.status === 403,
    );
    const decided = await adminData.resolvePrivateEnquiryRequest(
      { id: review.requests[0].id, action: "approve" },
      actorFor(manager, ["manager"]),
    );
    assert.equal(decided.ok, true);
    assert.equal(decided.status, "approved");
    const lead = await one(
      "SELECT assigned_agent_id, private_recorded_by, share_agent_id, source FROM crm_leads WHERE id = $1",
      [created.leadId],
    );
    assert.equal(lead.assigned_agent_id, requester);
    assert.equal(lead.private_recorded_by, owner);
    assert.equal(lead.share_agent_id, null);
    assert.equal(lead.source, "private_whatsapp");
    const replay = await adminData.requestPrivateEnquiryHandoff(
      { requestId, phone: "51234567" },
      actorFor(requester),
    );
    assert.deepEqual(replay, { status: "approved", requestId, leadId: created.leadId });
    const board = await adminData.getShareResults("all", actorFor(manager, ["manager"]));
    assert.equal(board.privateRows.length, 1);
    assert.equal(board.privateRows[0].staffId, owner);
    assert.equal(board.privateRows[0].privateEnquiries, 1);
    assert.equal((await adminData.getMyPrivateFollowUps(actorFor(requester))).length, 1);
    assert.equal((await adminData.getMyPrivateFollowUps(actorFor(owner))).length, 0);
  });
});

test("declined or stale handoffs stay private and do not create a second open lead", async () => {
  await withDb(async () => {
    const owner = await addStaff({ nameZh: "原負責" });
    const requester = await addStaff({ nameZh: "申請人" });
    const manager = actorFor(await addStaff(), ["manager"]);
    const created = await adminData.recordPrivateEnquiry(privateInput(), actorFor(owner));
    const requestId = randomUUID();
    await adminData.requestPrivateEnquiryHandoff(
      { requestId, phone: "51234567" },
      actorFor(requester),
    );
    const pending = (await adminData.getPrivateEnquiryReview(manager)).requests[0];
    assert.equal(
      (await adminData.resolvePrivateEnquiryRequest({ id: pending.id, action: "decline" }, manager))
        .status,
      "declined",
    );
    const declined = await adminData.getMyPrivateEnquiryRequests(actorFor(requester));
    assert.equal(declined[0].status, "declined");
    assert.equal(declined[0].leadId, null);
    assert.equal(
      (await one("SELECT assigned_agent_id FROM crm_leads WHERE id = $1", [created.leadId]))
        .assigned_agent_id,
      owner,
    );

    const secondId = randomUUID();
    await adminData.requestPrivateEnquiryHandoff(
      { requestId: secondId, phone: "51234567" },
      actorFor(requester),
    );
    await run("UPDATE crm_leads SET assigned_agent_id = $1, updated_at = now() WHERE id = $2", [
      manager.staffId,
      created.leadId,
    ]);
    const stale = (await adminData.getPrivateEnquiryReview(manager)).requests[0];
    const superseded = await adminData.resolvePrivateEnquiryRequest(
      { id: stale.id, action: "approve" },
      manager,
    );
    assert.equal(superseded.status, "superseded");
    assert.equal(
      (await one("SELECT assigned_agent_id FROM crm_leads WHERE id = $1", [created.leadId]))
        .assigned_agent_id,
      manager.staffId,
    );
    assert.equal((await run("SELECT id FROM crm_leads")).length, 1);
  });
});

test("current assignee can request a channel correction and a stale version is not applied", async () => {
  await withDb(async () => {
    const recorder = await addStaff({ nameZh: "原記錄" });
    const assignee = await addStaff({ nameZh: "現跟進" });
    const manager = actorFor(await addStaff(), ["manager"]);
    const created = await adminData.recordPrivateEnquiry(privateInput(), actorFor(recorder));
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [
      assignee,
      created.leadId,
    ]);
    const version = await leadVersion(created.leadId);
    const missing = await adminData.requestPrivateEnquiryCorrection(
      {
        requestId: randomUUID(),
        leadId: created.leadId,
        expectedVersion: version,
        channel: "phone",
        reason: "其實係電話",
      },
      actorFor(recorder),
    );
    assert.deepEqual(missing, { ok: false, error: "NOT_FOUND" });
    const requestId = randomUUID();
    const submitted = await adminData.requestPrivateEnquiryCorrection(
      {
        requestId,
        leadId: created.leadId,
        expectedVersion: version,
        channel: "phone",
        reason: "其實係電話",
      },
      actorFor(assignee),
    );
    assert.equal(submitted.ok, true);
    assert.equal(submitted.status, "pending");
    const pending = (await adminData.getPrivateEnquiryReview(manager)).requests[0];
    assert.equal(pending.requestedChannel, "phone");
    await run(
      "UPDATE crm_leads SET note = '其後更新', updated_at = GREATEST(now(), updated_at + interval '1 microsecond') WHERE id = $1",
      [created.leadId],
    );
    const stale = await adminData.resolvePrivateEnquiryRequest(
      { id: pending.id, action: "approve" },
      manager,
    );
    assert.equal(stale.status, "superseded");
    assert.equal(
      (await one("SELECT source FROM crm_leads WHERE id = $1", [created.leadId])).source,
      "private_whatsapp",
    );

    const freshVersion = await leadVersion(created.leadId);
    const again = await adminData.requestPrivateEnquiryCorrection(
      {
        requestId: randomUUID(),
        leadId: created.leadId,
        expectedVersion: freshVersion,
        channel: "phone",
        reason: "其實係電話",
      },
      actorFor(assignee),
    );
    assert.equal(again.status, "pending");
    const next = (await adminData.getPrivateEnquiryReview(manager)).requests[0];
    assert.equal(
      (await adminData.resolvePrivateEnquiryRequest({ id: next.id, action: "approve" }, manager))
        .status,
      "approved",
    );
    const corrected = await one(
      "SELECT source, private_recorded_by, assigned_agent_id, stage FROM crm_leads WHERE id = $1",
      [created.leadId],
    );
    assert.equal(corrected.source, "private_phone");
    assert.equal(corrected.private_recorded_by, recorder);
    assert.equal(corrected.assigned_agent_id, assignee);
    assert.equal(corrected.stage, "new");
    const revision = await one(
      "SELECT action, before_data, after_data FROM crm_private_enquiry_revisions WHERE lead_id = $1",
      [created.leadId],
    );
    assert.equal(revision.action, "correct");
    assert.equal(revision.before_data.channel, "whatsapp");
    assert.equal(revision.after_data.channel, "phone");
    await assert.rejects(
      () =>
        run("UPDATE crm_private_enquiry_revisions SET reason = '改寫' WHERE lead_id = $1", [
          created.leadId,
        ]),
      /append-only/,
    );
  });
});

test("Sales completes every open follow-up on their own private enquiry and retries safely", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成甲" });
    const actor = actorFor(sales);
    const created = await adminData.recordPrivateEnquiry(
      privateInput({ name: "跟進客戶", phone: "61140001" }),
      actor,
    );
    const leadId = created.leadId;
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at, created_at)
       VALUES ($1, $2, 'follow_up', '舊逾期', now() - interval '2 days', NULL, now() - interval '3 days'),
              ($1, $2, 'follow_up', '最新未來', now() + interval '1 day', NULL, now() - interval '1 day')`,
      [leadId, sales],
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'note', '普通備註', NULL, NULL)`,
      [leadId, sales],
    );
    const before = (await adminData.getMyPrivateFollowUps(actor)).find((row) => row.id === leadId);
    assert.equal(before?.priority, "scheduled");
    assert.equal(before?.agentName, "合成甲");
    assert.deepEqual(await adminData.completePrivateFollowUp({ lead_id: leadId }, actor), {
      ok: true,
      completed: 2,
    });
    assert.equal(
      (
        await one(
          `SELECT count(*)::int AS n FROM crm_activities
            WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
          [leadId],
        )
      ).n,
      0,
    );
    assert.equal(
      (
        await one(
          "SELECT completed_at FROM crm_activities WHERE lead_id = $1 AND activity_type = 'note'",
          [leadId],
        )
      ).completed_at,
      null,
    );
    const after = (await adminData.getMyPrivateFollowUps(actor)).find((row) => row.id === leadId);
    assert.equal(after?.priority, "unscheduled");
    assert.equal(after?.nextFollowUpAt, null);
    assert.deepEqual(await adminData.completePrivateFollowUp({ lead_id: leadId }, actor), {
      ok: true,
      completed: 0,
    });
    const audits = await run(
      `SELECT metadata FROM audit_logs
        WHERE subject_id = $1 AND action = 'lead.private.followup.complete' ORDER BY id`,
      [leadId],
    );
    assert.equal(audits.length, 2);
    assert.equal(new Set(audits.map((row) => row.metadata.activityId)).size, 2);
    for (const table of ["inquiries", "whatsapp_messages", "whatsapp_conversations"])
      assert.equal((await run(`SELECT id FROM ${table}`)).length, 0, table);
  });
});

test("Sales rescheduling closes stale follow-ups, keeps one new due and replays safely", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成甲" });
    const actor = actorFor(sales);
    const created = await adminData.recordPrivateEnquiry(
      privateInput({ name: "改期客戶", phone: "61140002" }),
      actor,
    );
    const leadId = created.leadId;
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at, created_at)
       VALUES ($1, $2, 'follow_up', '舊逾期', now() - interval '2 days', NULL, now() - interval '3 days')`,
      [leadId, sales],
    );
    const due = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    due.setUTCSeconds(0, 0);
    const dueIso = due.toISOString();
    const scheduled = await adminData.reschedulePrivateFollowUp(
      { lead_id: leadId, due_at: dueIso },
      actor,
    );
    assert.equal(scheduled.ok, true);
    assert.equal(scheduled.completed, 1);
    assert.equal(scheduled.alreadyScheduled, false);
    assert.equal(scheduled.dueAt, dueIso);
    assert.equal(typeof scheduled.activityId, "string");
    const afterDue = (await adminData.getMyPrivateFollowUps(actor)).find(
      (row) => row.id === leadId,
    );
    assert.equal(afterDue?.priority, "scheduled");
    assert.equal(new Date(afterDue?.nextFollowUpAt).toISOString(), dueIso);
    const openAfter = await run(
      `SELECT id::text AS id, due_at FROM crm_activities
        WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
      [leadId],
    );
    assert.equal(openAfter.length, 1);
    assert.equal(new Date(openAfter[0].due_at).toISOString(), dueIso);
    assert.equal(openAfter[0].id, scheduled.activityId);

    const replay = await adminData.reschedulePrivateFollowUp(
      { lead_id: leadId, due_at: dueIso },
      actor,
    );
    assert.equal(replay.ok, true);
    assert.equal(replay.completed, 0);
    assert.equal(replay.alreadyScheduled, true);
    assert.equal(replay.activityId, scheduled.activityId);
    assert.equal(
      (
        await one(
          `SELECT count(*)::int AS n FROM crm_activities
            WHERE lead_id = $1 AND activity_type = 'follow_up'`,
          [leadId],
        )
      ).n,
      2,
    );

    const laterIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const moved = await adminData.reschedulePrivateFollowUp(
      { lead_id: leadId, due_at: laterIso },
      actor,
    );
    assert.equal(moved.ok, true);
    assert.equal(moved.completed, 1);
    assert.equal(moved.alreadyScheduled, false);
    const openMoved = await run(
      `SELECT id::text AS id, due_at FROM crm_activities
        WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
      [leadId],
    );
    assert.equal(openMoved.length, 1);
    assert.equal(new Date(openMoved[0].due_at).toISOString(), laterIso);

    const rescheduleAudits = await one(
      `SELECT count(*)::int AS n FROM audit_logs
        WHERE subject_id = $1 AND action = 'lead.private.followup.reschedule'`,
      [leadId],
    );
    assert.equal(rescheduleAudits.n, 2);
    assert.deepEqual(
      await adminData.reschedulePrivateFollowUp(
        { lead_id: leadId, due_at: new Date(Date.now() - 60_000).toISOString() },
        actor,
      ),
      { ok: false, error: "DUE_IN_PAST" },
    );
    assert.equal(
      (
        await one(
          `SELECT count(*)::int AS n FROM crm_activities
            WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
          [leadId],
        )
      ).n,
      1,
    );
  });
});

test("private follow-up actions are limited to the assigned Sales and eligible open enquiries", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "合成甲" });
    const salesB = await addStaff({ nameZh: "合成乙" });
    const manager = actorFor(await addStaff({ nameZh: "合成經理" }), ["manager"]);
    const actorA = actorFor(salesA);
    const actorB = actorFor(salesB);
    const viewer = actorFor(salesA, ["viewer"]);
    const dualRole = actorFor(salesA, ["admin", "agent"]);
    const created = await adminData.recordPrivateEnquiry(
      privateInput({ name: "權限客戶", phone: "61140003" }),
      actorA,
    );
    const leadId = created.leadId;
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '逾期', now() - interval '1 day', NULL)`,
      [leadId, salesA],
    );
    const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const rejects403 = (fn) =>
      assert.rejects(fn, (error) => error instanceof Response && error.status === 403);
    for (const actor of [actorB, viewer]) {
      await rejects403(() => adminData.completePrivateFollowUp({ lead_id: leadId }, actor));
      await rejects403(() =>
        adminData.reschedulePrivateFollowUp({ lead_id: leadId, due_at: futureIso }, actor),
      );
    }
    const otherLead = await adminData.recordPrivateEnquiry(
      privateInput({ name: "另一位客戶", phone: "61140005" }),
      actorB,
    );
    const dualRescheduled = await adminData.reschedulePrivateFollowUp(
      { lead_id: otherLead.leadId, due_at: futureIso },
      dualRole,
    );
    assert.equal(dualRescheduled.ok, true);
    assert.equal(dualRescheduled.completed, 0);
    assert.equal(
      (
        await one(
          `SELECT count(*)::int AS n FROM crm_activities
            WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
          [leadId],
        )
      ).n,
      1,
    );
    assert.deepEqual(await adminData.completePrivateFollowUp({ lead_id: leadId }, manager), {
      ok: true,
      completed: 1,
    });

    const voided = await adminData.voidPrivateEnquiryRecord(
      {
        requestId: randomUUID(),
        leadId,
        expectedVersion: await leadVersion(leadId),
        reason: "wrong_listing",
      },
      manager,
    );
    assert.equal(voided.ok, true);
    assert.deepEqual(await adminData.completePrivateFollowUp({ lead_id: leadId }, actorA), {
      ok: false,
      error: "NOT_ELIGIBLE",
    });
    assert.deepEqual(
      await adminData.reschedulePrivateFollowUp({ lead_id: leadId, due_at: futureIso }, actorA),
      { ok: false, error: "NOT_ELIGIBLE" },
    );

    const second = await adminData.recordPrivateEnquiry(
      privateInput({ name: "垃圾標記", phone: "61140004" }),
      actorA,
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '逾期', now() - interval '1 day', NULL)`,
      [second.leadId, salesA],
    );
    await run(
      "UPDATE crm_leads SET quality = 'spam', quality_marked_at = now(), quality_prior_stage = stage WHERE id = $1",
      [second.leadId],
    );
    assert.deepEqual(await adminData.completePrivateFollowUp({ lead_id: second.leadId }, actorA), {
      ok: false,
      error: "NOT_ELIGIBLE",
    });
    assert.deepEqual(
      await adminData.reschedulePrivateFollowUp(
        { lead_id: second.leadId, due_at: futureIso },
        actorA,
      ),
      { ok: false, error: "NOT_ELIGIBLE" },
    );
    assert.equal(
      (
        await one(
          `SELECT count(*)::int AS n FROM crm_activities
            WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
          [second.leadId],
        )
      ).n,
      1,
    );
  });
});

test("manager void keeps historical stage and removes the record from operational counts", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成代理" });
    const managerId = await addStaff({ nameZh: "主管" });
    const writer = actorFor(sales);
    const manager = actorFor(managerId, ["manager"]);
    const created = await adminData.recordPrivateEnquiry(privateInput(), writer);
    await adminData.recordAdminLeadViewing({ lead_id: created.leadId }, writer);
    await run("UPDATE crm_leads SET stage = 'closed_won', closed_won_at = now() WHERE id = $1", [
      created.leadId,
    ]);
    const version = await leadVersion(created.leadId);
    await assert.rejects(
      () =>
        adminData.voidPrivateEnquiryRecord(
          {
            requestId: randomUUID(),
            leadId: created.leadId,
            expectedVersion: version,
            reason: "test_internal",
          },
          writer,
        ),
      (error) => error.status === 403,
    );
    const voided = await adminData.voidPrivateEnquiryRecord(
      {
        requestId: randomUUID(),
        leadId: created.leadId,
        expectedVersion: version,
        reason: "test_internal",
      },
      manager,
    );
    assert.equal(voided.ok, true);
    const lead = await one(
      "SELECT stage, closed_won_at, private_void_reason, private_recorded_by FROM crm_leads WHERE id = $1",
      [created.leadId],
    );
    assert.equal(lead.stage, "closed_won");
    assert.ok(lead.closed_won_at);
    assert.equal(lead.private_void_reason, "test_internal");
    assert.equal(lead.private_recorded_by, sales);
    const board = await adminData.getShareResults("all", manager);
    assert.deepEqual(board.privateRows, []);
    assert.equal(board.usage.recordedEnquiries, 0);
    assert.deepEqual((await adminData.getMySalesResults("all", writer)).private, {
      enquiries: 0,
      viewings: 0,
      closedWon: 0,
      pendingFollowUps: 0,
    });
    assert.equal(
      (await readLeadPage({ privateRecorder: sales, outcome: "won", period: "all" }, manager))
        .total,
      0,
    );
    const blocked = await adminData.updateAdminLead(
      {
        id: created.leadId,
        expected_version: await leadVersion(created.leadId),
        stage: "new",
        intent: "unknown",
        budget_min: null,
        budget_max: null,
        preferred_estates: [],
        assigned_agent_id: sales,
        note: null,
      },
      manager,
    );
    assert.equal(blocked.ok, false);
    assert.equal(
      (await one("SELECT stage FROM crm_leads WHERE id = $1", [created.leadId])).stage,
      "closed_won",
    );
  });
});

test("departed colleagues stay credited and are labelled as former staff", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "離職同事" });
    const manager = actorFor(await addStaff({ nameZh: "主管" }), ["manager"]);
    await adminData.recordPrivateEnquiry(privateInput(), actorFor(sales));
    await run("UPDATE staff_users SET active = false WHERE id = $1", [sales]);
    const board = await adminData.getShareResults("all", manager);
    assert.equal(board.privateRows.length, 1);
    assert.equal(board.privateRows[0].staffId, sales);
    assert.equal(board.privateRows[0].name, "離職同事（前同事）");
    assert.equal(board.privateRows[0].privateEnquiries, 1);
  });
});

test("manager review searches records and records direct channel and listing corrections", async () => {
  await withDb(async () => {
    const recorder = await addStaff({ nameZh: "負責代理" });
    const managerId = await addStaff({ nameZh: "合成主管" });
    const manager = actorFor(managerId, ["manager"]);
    const writer = actorFor(recorder);
    const first = await adminData.recordPrivateEnquiry(
      privateInput({ name: "陳大文", phone: "61110001" }),
      writer,
    );
    const second = await adminData.recordPrivateEnquiry(
      privateInput({ name: "李小明", phone: "61110002" }),
      writer,
    );
    assert.equal(first.status, "created");
    assert.equal(second.status, "created");

    await assert.rejects(
      () =>
        adminData.correctPrivateEnquiryRecord(
          {
            requestId: randomUUID(),
            leadId: first.leadId,
            expectedVersion: "2026-10-06T03:04:05.123456Z",
            channel: "phone",
            reason: "渠道記錯",
          },
          writer,
        ),
      (error) => error.status === 403,
    );

    await run(
      `INSERT INTO properties (listing_no,title_zh,deal_type,district_slug,status,source_authority)
       VALUES ('internal-sale','買賣','sale','test','active','28hse')`,
    );
    await run("INSERT INTO property_public_members SELECT id, 'EP900' FROM properties");

    const firstVersion = await leadVersion(first.leadId);
    const corrected = await adminData.correctPrivateEnquiryRecord(
      {
        requestId: randomUUID(),
        leadId: first.leadId,
        expectedVersion: firstVersion,
        channel: "phone",
        reason: "渠道記錯",
      },
      manager,
    );
    assert.equal(corrected.ok, true);
    assert.equal(corrected.status, "approved");
    const lead = await one(
      "SELECT source, private_recorded_by, assigned_agent_id, stage FROM crm_leads WHERE id = $1",
      [first.leadId],
    );
    assert.equal(lead.source, "private_phone");
    assert.equal(lead.private_recorded_by, recorder);
    assert.equal(lead.assigned_agent_id, recorder);
    assert.equal(lead.stage, "new");

    assert.deepEqual(
      await adminData.correctPrivateEnquiryRecord(
        {
          requestId: randomUUID(),
          leadId: first.leadId,
          expectedVersion: firstVersion,
          channel: "whatsapp",
          reason: "改回",
        },
        manager,
      ),
      { ok: false, error: "SUPERSEDED" },
    );
    assert.deepEqual(
      await adminData.correctPrivateEnquiryRecord(
        {
          requestId: randomUUID(),
          leadId: first.leadId,
          expectedVersion: await leadVersion(first.leadId),
          channel: "phone",
          reason: "沒有改動",
        },
        manager,
      ),
      { ok: false, error: "NO_CHANGES" },
    );

    const listingCorrected = await adminData.correctPrivateEnquiryRecord(
      {
        requestId: randomUUID(),
        leadId: second.leadId,
        expectedVersion: await leadVersion(second.leadId),
        channel: "whatsapp",
        listingNo: "EP900",
        dealType: "sale",
        reason: "樓盤記錯",
      },
      manager,
    );
    assert.equal(listingCorrected.ok, true);
    const secondLead = await one(
      "SELECT private_listing_no, intent, private_recorded_by FROM crm_leads WHERE id = $1",
      [second.leadId],
    );
    assert.equal(secondLead.private_listing_no, "EP900");
    assert.equal(secondLead.intent, "buyer");
    assert.equal(secondLead.private_recorded_by, recorder);

    const all = await adminData.getPrivateEnquiryReview(manager);
    assert.equal(all.records.length, 2);
    assert.equal(all.revisions.length, 2);
    assert.deepEqual(
      (await adminData.getPrivateEnquiryReview(manager, { q: "陳大" })).records.map(
        (row) => row.name,
      ),
      ["陳大文"],
    );
    assert.deepEqual(
      (await adminData.getPrivateEnquiryReview(manager, { q: "6111 0002" })).records.map(
        (row) => row.name,
      ),
      ["李小明"],
    );
    assert.deepEqual(
      (await adminData.getPrivateEnquiryReview(manager, { q: "EP900" })).records.map(
        (row) => row.name,
      ),
      ["李小明"],
    );
    const none = await adminData.getPrivateEnquiryReview(manager, { q: "不存在嘅查詢" });
    assert.deepEqual(none.records, []);
    assert.equal(none.revisions.length, 2);

    const channelRevision = all.revisions.find((row) => row.leadId === first.leadId);
    assert.equal(channelRevision?.action, "correct");
    assert.equal(channelRevision?.actorName, "合成主管");
    assert.equal(channelRevision?.leadName, "陳大文");
    assert.equal(channelRevision?.before.channel, "whatsapp");
    assert.equal(channelRevision?.after.channel, "phone");
    assert.equal(channelRevision?.reason, "渠道記錯");
    const listingRevision = all.revisions.find((row) => row.leadId === second.leadId);
    assert.equal(listingRevision?.before.listingNo, null);
    assert.equal(listingRevision?.after.listingNo, "EP900");
    assert.equal(listingRevision?.reason, "樓盤記錯");

    const voided = await adminData.voidPrivateEnquiryRecord(
      {
        requestId: randomUUID(),
        leadId: second.leadId,
        expectedVersion: await leadVersion(second.leadId),
        reason: "wrong_listing",
      },
      manager,
    );
    assert.equal(voided.ok, true);
    const afterVoid = await adminData.getPrivateEnquiryReview(manager);
    assert.equal(afterVoid.records.length, 1);
    const voidRevision = afterVoid.revisions.find(
      (row) => row.leadId === second.leadId && row.action === "void",
    );
    assert.equal(voidRevision?.reason, "wrong_listing");
    assert.equal(voidRevision?.actorName, "合成主管");
    assert.equal(voidRevision?.after.voided, true);
  });
});
