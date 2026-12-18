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
  "20261218130000_crm_lead_closed_won_at.sql",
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
const { buildAdminPageQuery } = await import("./admin-pagination-query.ts");

const WEEK_START = `(date_trunc('week', now() AT TIME ZONE 'Asia/Hong_Kong') AT TIME ZONE 'Asia/Hong_Kong')`;
const MONTH_START = `(date_trunc('month', now() AT TIME ZONE 'Asia/Hong_Kong') AT TIME ZONE 'Asia/Hong_Kong')`;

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

async function addStaff({ nameZh = null, nameEn = null, phone = null } = {}) {
  const id = randomUUID();
  const row = await one(
    `INSERT INTO staff_users (auth_user_id, email, name_zh, name_en, phone, active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [id, `share-${id}@example.invalid`, nameZh, nameEn, phone],
  );
  return row.id;
}

const actorFor = (staffId, roles = ["admin"]) => ({
  staffId,
  authUserId: "share-results-test",
  email: null,
  name: null,
  roles,
  bootstrap: false,
});

async function addLead({
  contactId = null,
  stage = "new",
  shareAgentId = null,
  createdAt = null,
  closedWonAt = null,
} = {}) {
  const row = await one(
    `INSERT INTO crm_leads (contact_id, stage, share_agent_id, created_at, closed_won_at)
     VALUES ($1, $2::crm_lead_stage, $3, COALESCE($4::timestamptz, now()), $5::timestamptz)
     RETURNING id`,
    [contactId, stage, shareAgentId, createdAt, closedWonAt],
  );
  return row.id;
}

async function setLeadTimes(leadId, { createdAtSql = null, closedWonAtSql = null } = {}) {
  if (createdAtSql)
    await run(`UPDATE crm_leads SET created_at = ${createdAtSql} WHERE id = $1`, [leadId]);
  if (closedWonAtSql)
    await run(`UPDATE crm_leads SET closed_won_at = ${closedWonAtSql} WHERE id = $1`, [leadId]);
}

async function addViewing(leadId, staffId, atSql = "now()") {
  await run(
    `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, completed_at, created_at)
     VALUES ($1, $2, 'viewing', '合成睇樓', now(), ${atSql})`,
    [leadId, staffId],
  );
}

async function leadVersion(leadId) {
  const row = await one(
    `SELECT to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS v
       FROM crm_leads WHERE id = $1`,
    [leadId],
  );
  return row.v;
}

async function saveLead(leadId, actor, fields = {}) {
  return adminData.updateAdminLead(
    {
      id: leadId,
      stage: "new",
      intent: "buyer",
      budget_min: null,
      budget_max: null,
      preferred_estates: [],
      assigned_agent_id: null,
      note: null,
      expected_version: await leadVersion(leadId),
      ...fields,
    },
    actor,
  );
}

async function readLeadPage(input, actor) {
  const built = buildAdminPageQuery({ resource: "leads", limit: 50, ...input }, actor);
  const [result] = await run(built.statement, built.params);
  const rows = typeof result.rows === "string" ? JSON.parse(result.rows) : result.rows;
  return { rows, total: Number(result.total), input: built.input };
}

test("closed_won_at is set, preserved, cleared, and reset by lead edits", async () => {
  await withDb(async () => {
    const adminId = await addStaff({ nameZh: "合成管理員" });
    const actor = actorFor(adminId);
    const leadId = await addLead();

    await saveLead(leadId, actor, { stage: "closed_won" });
    assert.equal(
      (await one("SELECT closed_won_at IS NOT NULL AS set FROM crm_leads WHERE id = $1", [leadId]))
        .set,
      true,
    );

    await run(
      "UPDATE crm_leads SET closed_won_at = '2026-01-02T03:04:05+00'::timestamptz WHERE id = $1",
      [leadId],
    );
    await saveLead(leadId, actor, { stage: "closed_won", note: "編輯備註" });
    assert.equal(
      (
        await one(
          "SELECT closed_won_at = '2026-01-02T03:04:05+00'::timestamptz AS kept FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).kept,
      true,
    );

    await saveLead(leadId, actor, { stage: "contacted", note: "聯絡" });
    assert.equal(
      (await one("SELECT closed_won_at FROM crm_leads WHERE id = $1", [leadId])).closed_won_at,
      null,
    );

    await saveLead(leadId, actor, { stage: "closed_won", note: "再成交" });
    assert.equal(
      (
        await one(
          "SELECT closed_won_at > '2026-01-02T03:04:05+00'::timestamptz AS newer FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).newer,
      true,
    );
  });
});

test("bulk stage updates and quality marking keep closed_won_at honest", async () => {
  await withDb(async () => {
    const adminId = await addStaff({ nameZh: "合成管理員" });
    const actor = actorFor(adminId);
    const leadId = await addLead();

    await adminData.bulkUpdateAdminLeads({ ids: [leadId], stage: "closed_won" }, actor);
    assert.equal(
      (await one("SELECT closed_won_at IS NOT NULL AS set FROM crm_leads WHERE id = $1", [leadId]))
        .set,
      true,
    );

    await run(
      "UPDATE crm_leads SET closed_won_at = '2026-01-02T03:04:05+00'::timestamptz WHERE id = $1",
      [leadId],
    );
    await adminData.bulkUpdateAdminLeads(
      { ids: [leadId], assignAgent: true, assigned_agent_id: null },
      actor,
    );
    assert.equal(
      (
        await one(
          "SELECT closed_won_at = '2026-01-02T03:04:05+00'::timestamptz AS kept FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).kept,
      true,
    );

    await adminData.bulkUpdateAdminLeads({ ids: [leadId], stage: "closed_won" }, actor);
    assert.equal(
      (
        await one(
          "SELECT closed_won_at = '2026-01-02T03:04:05+00'::timestamptz AS kept FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).kept,
      true,
    );

    await adminData.bulkUpdateAdminLeads({ ids: [leadId], stage: "contacted" }, actor);
    assert.equal(
      (await one("SELECT closed_won_at FROM crm_leads WHERE id = $1", [leadId])).closed_won_at,
      null,
    );

    await adminData.bulkUpdateAdminLeads({ ids: [leadId], stage: "closed_won" }, actor);
    assert.equal(
      (
        await one(
          "SELECT closed_won_at > '2026-01-02T03:04:05+00'::timestamptz AS newer FROM crm_leads WHERE id = $1",
          [leadId],
        )
      ).newer,
      true,
    );

    await adminData.markAdminLeadQuality(
      { id: leadId, quality: "spam", expected_version: await leadVersion(leadId) },
      actor,
    );
    assert.equal(
      (await one("SELECT closed_won_at FROM crm_leads WHERE id = $1", [leadId])).closed_won_at,
      null,
    );
    await adminData.markAdminLeadQuality(
      { id: leadId, quality: null, expected_version: await leadVersion(leadId) },
      actor,
    );
    const restored = await one("SELECT stage, closed_won_at FROM crm_leads WHERE id = $1", [
      leadId,
    ]);
    assert.equal(restored.stage, "closed_won");
    assert.equal(restored.closed_won_at, null);
    await saveLead(leadId, actor, { stage: "closed_won", note: "更新備註" });
    assert.equal((await adminData.getShareResults("week", actor)).rows.at(-1).closedWon, 0);
    assert.equal((await adminData.getShareResults("all", actor)).rows.at(-1).closedWon, 1);
  });
});

test("the next Hong Kong week and month start outside the current board and list", async () => {
  await withDb(async () => {
    const adminId = await addStaff();
    const actor = actorFor(adminId);
    const staff = await addStaff({ nameEn: "Former colleague", nameZh: " " });
    await run("UPDATE staff_users SET active = false WHERE id = $1", [staff]);
    const leadId = await addLead({ shareAgentId: staff, stage: "closed_won" });
    for (const period of ["week", "month"]) {
      const next = `((date_trunc('${period}', now() AT TIME ZONE 'Asia/Hong_Kong') + interval '1 ${period}') AT TIME ZONE 'Asia/Hong_Kong')`;
      await setLeadTimes(leadId, { createdAtSql: next, closedWonAtSql: next });
      await addViewing(leadId, adminId, next);
      const board = await adminData.getShareResults(period, actor);
      assert.deepEqual(
        board.rows.map((row) => row.key),
        ["direct"],
      );
      for (const outcome of ["share", "viewing", "won"]) {
        const page = await readLeadPage({ period, outcome, share: staff }, actor);
        assert.equal(page.total, 0);
      }
      await run("DELETE FROM crm_activities WHERE lead_id = $1", [leadId]);
    }
    const all = await adminData.getShareResults("all", actor);
    assert.equal(all.rows[0].name, "Former colleague");
    assert.equal(all.rows[0].closedWon, 1);
    await assert.rejects(
      () => adminData.getShareResults("all", actorFor(adminId, ["viewer"])),
      (error) => error instanceof Response && error.status === 403,
    );
  });
});

test("share results count share enquiries once in Hong Kong week, month and all time", async () => {
  await withDb(async () => {
    const managerId = await addStaff({ nameZh: "合成經理" });
    const actor = actorFor(managerId, ["manager"]);
    const agentActor = actorFor(managerId, ["agent"]);

    const empty = await adminData.getShareResults("week", actor);
    assert.deepEqual(empty.rows, [
      {
        key: "direct",
        staffId: null,
        name: "直接查詢",
        shareEnquiries: 0,
        viewings: 0,
        closedWon: 0,
      },
    ]);
    await assert.rejects(
      () => adminData.getShareResults("week", agentActor),
      (error) => error instanceof Response && error.status === 403,
    );

    const weekStaff = await addStaff({ nameZh: "合成週" });
    await addLead({ shareAgentId: weekStaff });
    const beforeWeek = await addLead({ shareAgentId: weekStaff });
    await setLeadTimes(beforeWeek, { createdAtSql: `${WEEK_START} - interval '1 second'` });
    const atWeekStart = await addLead({ shareAgentId: weekStaff });
    await setLeadTimes(atWeekStart, { createdAtSql: WEEK_START });
    const ancient = await addLead({ shareAgentId: weekStaff });
    await setLeadTimes(ancient, { createdAtSql: `now() - interval '60 days'` });

    const monthStaff = await addStaff({ nameZh: "合成月" });
    const atMonthStart = await addLead({ shareAgentId: monthStaff });
    await setLeadTimes(atMonthStart, { createdAtSql: MONTH_START });
    const beforeMonth = await addLead({ shareAgentId: monthStaff });
    await setLeadTimes(beforeMonth, { createdAtSql: `${MONTH_START} - interval '1 second'` });
    const monthOld = await addLead({ shareAgentId: monthStaff });
    await setLeadTimes(monthOld, { createdAtSql: `now() - interval '60 days'` });

    const oldOnlyStaff = await addStaff({ nameZh: "合成舊" });
    const oldOnly = await addLead({ shareAgentId: oldOnlyStaff });
    await setLeadTimes(oldOnly, { createdAtSql: `now() - interval '60 days'` });

    const week = await adminData.getShareResults("week", actor);
    const weekRow = week.rows.find((row) => row.staffId === weekStaff);
    assert.equal(weekRow.shareEnquiries, 2, "the lead just before week start must not count");
    assert.equal(week.rows.at(-1).key, "direct");
    assert.equal(
      week.rows.some((row) => row.staffId === oldOnlyStaff),
      false,
    );

    const month = await adminData.getShareResults("month", actor);
    assert.equal(month.rows.find((row) => row.staffId === monthStaff).shareEnquiries, 1);

    const all = await adminData.getShareResults("all", actor);
    assert.equal(all.rows.find((row) => row.staffId === weekStaff).shareEnquiries, 4);
    assert.equal(all.rows.find((row) => row.staffId === monthStaff).shareEnquiries, 3);
    assert.equal(all.rows.find((row) => row.staffId === oldOnlyStaff).shareEnquiries, 1);
    assert.equal(all.rows[0].staffId, weekStaff, "rows sort by share enquiries descending");
    assert.equal(all.rows.at(-1).key, "direct");
  });
});

test("viewings, wins, direct enquiries, names and exclusions are accurate", async () => {
  await withDb(async () => {
    const managerId = await addStaff({ nameZh: "合成經理" });
    const actor = actorFor(managerId, ["manager"]);

    const viewingStaff = await addStaff({ nameZh: "合成睇樓" });
    const oldWonLead = await addLead({ shareAgentId: viewingStaff, stage: "closed_lost" });
    await setLeadTimes(oldWonLead, { createdAtSql: `now() - interval '60 days'` });
    await addViewing(oldWonLead, managerId, "now()");
    await addViewing(oldWonLead, managerId, "now() - interval '1 minute'");
    const oldViewLead = await addLead({ shareAgentId: viewingStaff });
    await setLeadTimes(oldViewLead, { createdAtSql: `now() - interval '60 days'` });
    await addViewing(oldViewLead, managerId, `now() - interval '60 days'`);
    const weekViewLead = await addLead({ shareAgentId: viewingStaff });
    await setLeadTimes(weekViewLead, { createdAtSql: `${WEEK_START} - interval '1 second'` });
    await addViewing(weekViewLead, managerId, WEEK_START);
    const week = await adminData.getShareResults("week", actor);
    const viewingRowWeek = week.rows.find((row) => row.staffId === viewingStaff);
    assert.equal(viewingRowWeek.viewings, 2);
    assert.equal(viewingRowWeek.shareEnquiries, 0);
    const all = await adminData.getShareResults("all", actor);
    assert.equal(all.rows.find((row) => row.staffId === viewingStaff).viewings, 3);

    const wonStaff = await addStaff({ nameZh: "合成成交" });
    const wonLead = await addLead({ shareAgentId: wonStaff, stage: "closed_won" });
    await setLeadTimes(wonLead, {
      createdAtSql: `now() - interval '60 days'`,
      closedWonAtSql: "now()",
    });
    const legacyStaff = await addStaff({ nameZh: "合成舊成交" });
    const legacyLead = await addLead({ shareAgentId: legacyStaff, stage: "closed_won" });
    await setLeadTimes(legacyLead, { createdAtSql: `now() - interval '60 days'` });
    const weekBoundaryStaff = await addStaff({ nameZh: "合成週界" });
    const wonAtWeekStart = await addLead({ shareAgentId: weekBoundaryStaff, stage: "closed_won" });
    await setLeadTimes(wonAtWeekStart, { closedWonAtSql: WEEK_START });
    const wonBeforeWeekStart = await addLead({
      shareAgentId: weekBoundaryStaff,
      stage: "closed_won",
    });
    await setLeadTimes(wonBeforeWeekStart, {
      closedWonAtSql: `${WEEK_START} - interval '1 second'`,
    });
    const monthBoundaryStaff = await addStaff({ nameZh: "合成月界" });
    const wonAtMonthStart = await addLead({
      shareAgentId: monthBoundaryStaff,
      stage: "closed_won",
    });
    await setLeadTimes(wonAtMonthStart, { closedWonAtSql: MONTH_START });
    const wonBeforeMonthStart = await addLead({
      shareAgentId: monthBoundaryStaff,
      stage: "closed_won",
    });
    await setLeadTimes(wonBeforeMonthStart, {
      closedWonAtSql: `${MONTH_START} - interval '1 second'`,
    });
    const notWonStaff = await addStaff({ nameZh: "合成未成交" });
    const notWon = await addLead({ shareAgentId: notWonStaff, stage: "contacted" });
    await setLeadTimes(notWon, { closedWonAtSql: "now()" });

    const weekWins = await adminData.getShareResults("week", actor);
    assert.equal(weekWins.rows.find((row) => row.staffId === wonStaff).closedWon, 1);
    assert.equal(
      weekWins.rows.find((row) => row.staffId === legacyStaff),
      undefined,
    );
    assert.equal(weekWins.rows.find((row) => row.staffId === weekBoundaryStaff).closedWon, 1);
    assert.equal(weekWins.rows.find((row) => row.staffId === notWonStaff).closedWon, 0);

    const month = await adminData.getShareResults("month", actor);
    assert.equal(month.rows.find((row) => row.staffId === wonStaff).closedWon, 1);
    assert.equal(month.rows.find((row) => row.staffId === monthBoundaryStaff).closedWon, 1);
    assert.equal(
      month.rows.find((row) => row.staffId === legacyStaff),
      undefined,
    );

    const allWins = await adminData.getShareResults("all", actor);
    assert.equal(allWins.rows.find((row) => row.staffId === wonStaff).closedWon, 1);
    assert.equal(allWins.rows.find((row) => row.staffId === legacyStaff).closedWon, 1);
    assert.equal(allWins.rows.find((row) => row.staffId === weekBoundaryStaff).closedWon, 2);
    assert.equal(allWins.rows.find((row) => row.staffId === monthBoundaryStaff).closedWon, 2);
    assert.equal(allWins.rows.find((row) => row.staffId === notWonStaff).closedWon, 0);

    const directLead = await addLead();
    await setLeadTimes(directLead, { createdAtSql: "now()" });
    const unnamedStaff = await addStaff({});
    await addLead({ shareAgentId: unnamedStaff });

    const excludedStaff = await addStaff({ nameZh: "合成排除" });
    const markedLead = await addLead({ shareAgentId: excludedStaff });
    await adminData.markAdminLeadQuality(
      { id: markedLead, quality: "test", expected_version: await leadVersion(markedLead) },
      actor,
    );
    await addStaff({ nameZh: "合成同事手機", phone: "61234567" });
    const staffContact = await one(
      "INSERT INTO crm_contacts (name, phone) VALUES ('合成同事聯絡人', '61234567') RETURNING id",
    );
    await addLead({ shareAgentId: excludedStaff, contactId: staffContact.id });

    const finalWeek = await adminData.getShareResults("week", actor);
    const directRow = finalWeek.rows.at(-1);
    assert.deepEqual(directRow, {
      key: "direct",
      staffId: null,
      name: "直接查詢",
      shareEnquiries: 1,
      viewings: 0,
      closedWon: 0,
    });
    assert.equal(finalWeek.rows.find((row) => row.staffId === unnamedStaff).name, "代理");
    assert.equal(
      finalWeek.rows.some((row) => row.staffId === excludedStaff),
      false,
    );
    assert.equal(
      (await readLeadPage({ share: excludedStaff, period: "week", outcome: "share" }, actor)).total,
      0,
    );
  });
});

test("leads page share filters match every share-results board cell", async () => {
  await withDb(async () => {
    const managerId = await addStaff({ nameZh: "合成經理" });
    const actor = actorFor(managerId, ["manager"]);
    const staff = await addStaff({ nameZh: "合成分享" });
    const sharedLead = await addLead({ shareAgentId: staff, stage: "closed_won" });
    await addViewing(sharedLead, staff, "now()");
    await setLeadTimes(sharedLead, { closedWonAtSql: "now()" });
    const oldShared = await addLead({ shareAgentId: staff });
    await setLeadTimes(oldShared, { createdAtSql: `now() - interval '60 days'` });
    const directLead = await addLead({ stage: "closed_won" });
    await setLeadTimes(directLead, { closedWonAtSql: "now()" });

    for (const period of ["week", "month", "all"]) {
      const board = await adminData.getShareResults(period, actor);
      for (const row of board.rows) {
        for (const [outcome, field] of [
          ["share", "shareEnquiries"],
          ["viewing", "viewings"],
          ["won", "closedWon"],
        ]) {
          const page = await readLeadPage(
            { share: row.staffId ?? "direct", outcome, period },
            actor,
          );
          assert.equal(page.total, row[field], `${period} ${row.key} ${outcome}`);
        }
      }
    }

    const sales = actorFor(staff, ["agent"]);
    const cell = { share: staff, outcome: "share", period: "all" };
    assert.equal((await readLeadPage(cell, sales)).total, 0);
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [staff, oldShared]);
    assert.deepEqual(
      (await readLeadPage(cell, sales)).rows.map((row) => row.id),
      [oldShared],
    );
    await run("ALTER TABLE crm_leads DROP COLUMN closed_won_at");
    assert.equal((await readLeadPage({}, actor)).total, 3);
  });
});
