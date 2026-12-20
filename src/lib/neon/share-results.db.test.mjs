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

function privateInput(fields = {}) {
  return {
    requestId: randomUUID(),
    name: "合成客戶",
    phone: "5123 4567",
    channel: "whatsapp",
    ...fields,
  };
}

test("private records require an authenticated writer and cannot forge ownership or attribution", async () => {
  await withDb(async () => {
    const staffId = await addStaff();
    const writer = actorFor(staffId, ["agent"]);
    const input = privateInput();
    await assert.rejects(
      () => adminData.recordPrivateEnquiry(input, actorFor(staffId, ["viewer"])),
      (error) => error.status === 403,
    );
    for (const invalid of [
      { name: "  " },
      { phone: "123" },
      { phone: "51234567/91234567" },
      { channel: "website" },
      { assigned_agent_id: randomUUID() },
      { share_agent_id: staffId },
      { note: "字".repeat(1001) },
      { requestId: "invalid" },
    ]) {
      await assert.rejects(
        () => adminData.recordPrivateEnquiry({ ...input, ...invalid }, writer),
        (error) => error.status === 400,
      );
    }
    await addStaff({ phone: "51234567" });
    assert.deepEqual(await adminData.recordPrivateEnquiry(input, writer), {
      status: "staff_number",
    });
    assert.equal((await run("SELECT id FROM crm_contacts")).length, 0);
  });
});

test("private capture links an active listing, creates one CRM lead and never opts in or sends", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成代理" });
    const writer = actorFor(sales, ["agent"]);
    const input = privateInput({ listingNo: " ep123 ", note: "  約星期六  " });
    await run(`INSERT INTO properties (listing_no,title_zh,deal_type,district_slug,status)
      VALUES ('EP123','合成樓盤','sale','test','draft')`);
    await run("INSERT INTO property_public_members SELECT id, listing_no FROM properties");
    assert.deepEqual(await adminData.recordPrivateEnquiry(input, writer), {
      status: "listing_not_found",
    });
    assert.equal((await run("SELECT id FROM crm_contacts")).length, 0);
    await run("UPDATE properties SET status = 'active'");
    const created = await adminData.recordPrivateEnquiry(input, writer);
    assert.equal(created.status, "created");
    const detail = await adminData.fetchAdminLead(created.leadId, writer);
    assert.equal(detail.assigned_agent_id, sales);
    assert.equal(detail.name, input.name);
    assert.equal(detail.listing_no, "EP123");
    assert.equal(detail.intent, "buyer");
    assert.equal(detail.note, "約星期六");
    assert.equal(detail.source, "private_whatsapp");
    assert.equal(detail.share_agent_id, null);
    assert.equal(detail.share_channel, null);
    assert.equal(detail.stage, "new");
    assert.deepEqual(
      await one(`SELECT normalized_phone, opt_in_whatsapp, whatsapp_member_id
      FROM crm_contacts`),
      {
        normalized_phone: "85251234567",
        opt_in_whatsapp: false,
        whatsapp_member_id: null,
      },
    );
    assert.deepEqual(
      await adminData.recordPrivateEnquiry({ ...input, phone: "+85251234567" }, writer),
      { status: "replayed", leadId: created.leadId },
    );
    assert.deepEqual(await adminData.recordPrivateEnquiry({ ...input, name: "另一客戶" }, writer), {
      status: "conflict",
    });
    assert.deepEqual(
      await adminData.recordPrivateEnquiry(privateInput({ channel: "phone" }), writer),
      { status: "existing", leadId: created.leadId },
    );
    for (const table of ["crm_contacts", "crm_leads", "audit_logs"])
      assert.equal((await run(`SELECT id FROM ${table}`)).length, 1, table);
    for (const table of ["inquiries", "whatsapp_conversations", "whatsapp_messages"])
      assert.equal((await run(`SELECT id FROM ${table}`)).length, 0, table);
    const audit = await one("SELECT actor_id, subject_id, metadata FROM audit_logs");
    assert.equal(audit.actor_id, sales);
    assert.equal(audit.subject_id, created.leadId);
    assert.doesNotMatch(JSON.stringify(audit.metadata), /合成客戶|5123|星期六/);
  });
});

test("public numbers use the current offering and require a choice for simultaneous rent and sale", async () => {
  await withDb(async () => {
    const writer = actorFor(await addStaff(), ["agent"]);
    await run(`INSERT INTO properties (listing_no,title_zh,deal_type,district_slug,status,source_authority)
      VALUES ('internal-sale','買賣','sale','test','active','28hse'),
             ('internal-rent','出租','rent','test','active','28hse'),
             ('internal-old','舊資料','rent','test','active',null)`);
    await run("INSERT INTO property_public_members SELECT id, 'EP001' FROM properties");
    const input = privateInput({ listingNo: "ep001" });
    assert.deepEqual(await adminData.recordPrivateEnquiry(input, writer), {
      status: "choose_deal",
    });
    assert.equal((await run("SELECT id FROM crm_contacts")).length, 0);
    const result = await adminData.recordPrivateEnquiry({ ...input, dealType: "rent" }, writer);
    const detail = await adminData.fetchAdminLead(result.leadId, writer);
    assert.equal(detail.intent, "renter");
    assert.equal(detail.property_title, "出租");
    assert.equal(detail.listing_no, "EP001");
    assert.equal((await readLeadPage({ q: "EP001" }, writer)).total, 1);
    await run("UPDATE properties SET status='offline' WHERE listing_no='internal-rent'");
    assert.deepEqual(
      await adminData.recordPrivateEnquiry(
        privateInput({ phone: "91234321", listingNo: "EP001", dealType: "rent" }),
        writer,
      ),
      { status: "listing_not_found" },
    );
    const noListing = await adminData.recordPrivateEnquiry(
      privateInput({ phone: "91234321" }),
      writer,
    );
    assert.equal((await adminData.fetchAdminLead(noListing.leadId, writer)).intent, "unknown");
  });
});

test("open verified leads keep their owner and credit, closed leads reuse contact without overwrites", async () => {
  await withDb(async () => {
    const sales = await addStaff();
    const writer = actorFor(sales, ["agent"]);
    const other = actorFor(await addStaff(), ["agent"]);
    const contact = await one(
      `INSERT INTO crm_contacts (name, phone, normalized_phone, assigned_agent_id,
      opt_in_whatsapp, whatsapp_member_id) VALUES ('原名','51234567','0085251234567',$1,true,'member')
      RETURNING *`,
      [sales],
    );
    const verified = await addLead({ contactId: contact.id, shareAgentId: sales });
    await run("UPDATE crm_leads SET assigned_agent_id = $1", [sales]);
    assert.deepEqual(await adminData.recordPrivateEnquiry(privateInput(), other), {
      status: "other_owner",
    });
    assert.deepEqual(await adminData.recordPrivateEnquiry(privateInput(), writer), {
      status: "existing",
      leadId: verified,
    });
    await run("UPDATE crm_leads SET stage = 'closed_lost'");
    const input = privateInput({ channel: "phone" });
    const created = await adminData.recordPrivateEnquiry(input, writer);
    assert.equal(created.status, "created");
    assert.deepEqual(await run("SELECT * FROM crm_contacts"), [contact]);
    assert.deepEqual(
      await one("SELECT contact_id, source FROM crm_leads WHERE id = $1", [created.leadId]),
      { contact_id: contact.id, source: "private_phone" },
    );
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [
      other.staffId,
      created.leadId,
    ]);
    assert.deepEqual(await adminData.recordPrivateEnquiry(input, writer), { status: "restricted" });
    assert.equal(
      (await one("SELECT share_agent_id FROM crm_leads WHERE id = $1", [verified])).share_agent_id,
      sales,
    );
  });
});

test("manual outcomes stay separate from verified and direct counts and drill down by original recorder", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成代理" });
    const writer = actorFor(sales, ["agent"]);
    const manager = actorFor(await addStaff(), ["manager"]);
    const verified = await addLead({ shareAgentId: sales });
    const direct = await addLead();
    const input = privateInput();
    const { leadId } = await adminData.recordPrivateEnquiry(input, writer);
    await adminData.recordAdminLeadViewing({ lead_id: leadId }, writer);
    await adminData.recordAdminLeadViewing({ lead_id: leadId }, writer);
    await saveLead(leadId, writer, { assigned_agent_id: sales, stage: "closed_won" });
    assert.deepEqual(await adminData.recordPrivateEnquiry(input, writer), {
      status: "replayed",
      leadId,
    });
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [
      manager.staffId,
      leadId,
    ]);
    for (const period of ["week", "month", "all"]) {
      const board = await adminData.getShareResults(period, manager);
      assert.deepEqual(
        board.rows.map((row) => [row.key, row.shareEnquiries, row.viewings, row.closedWon]),
        [
          [sales, 1, 0, 0],
          ["direct", 1, 0, 0],
        ],
      );
      assert.deepEqual(board.privateRows, [
        {
          key: sales,
          staffId: sales,
          name: "合成代理",
          privateEnquiries: 1,
          viewings: 1,
          closedWon: 1,
        },
      ]);
      for (const outcome of ["share", "viewing", "won"]) {
        const filter = { privateRecorder: sales, outcome, period };
        assert.deepEqual(
          (await readLeadPage(filter, manager)).rows.map((row) => row.id),
          [leadId],
        );
        assert.equal((await readLeadPage(filter, writer)).total, 0);
      }
      for (const [share, id] of [
        [sales, verified],
        ["direct", direct],
      ]) {
        const page = await readLeadPage({ share, outcome: "share", period }, manager);
        assert.deepEqual(
          page.rows.map((row) => row.id),
          [id],
        );
      }
    }
    await setLeadTimes(leadId, { createdAtSql: `${WEEK_START} - interval '1 second'` });
    const week = await adminData.getShareResults("week", manager);
    assert.equal(week.privateRows[0].privateEnquiries, 0);
    assert.equal(week.privateRows[0].closedWon, 1);
    await adminData.markAdminLeadQuality(
      { id: leadId, quality: "test", expected_version: await leadVersion(leadId) },
      manager,
    );
    assert.deepEqual((await adminData.getShareResults("all", manager)).privateRows, []);
    assert.equal((await readLeadPage({ privateRecorder: sales }, manager)).total, 0);
  });
});

test("Sales personal results separate self-reported credit, current follow-up work and verified shares", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "合成甲" });
    const salesB = await addStaff({ nameZh: "合成乙" });
    const managerId = await addStaff({ nameZh: "合成經理" });
    const actorA = actorFor(salesA, ["agent"]);
    const actorB = actorFor(salesB, ["agent"]);
    const manager = actorFor(managerId, ["manager"]);
    for (const forbidden of [manager, actorFor(managerId, ["viewer"])])
      await assert.rejects(
        () => adminData.getMySalesResults("all", forbidden),
        (error) => error instanceof Response && error.status === 403,
      );
    await assert.rejects(
      () => adminData.getMySalesResults("year", actorA),
      (error) => error instanceof Response && error.status === 400,
    );

    const p1 = await adminData.recordPrivateEnquiry(privateInput({ phone: "61110001" }), actorA);
    await addViewing(p1.leadId, salesA);
    const p2 = await adminData.recordPrivateEnquiry(privateInput({ phone: "61110002" }), actorA);
    await addViewing(p2.leadId, salesA);
    await run("UPDATE crm_leads SET stage = 'closed_won', closed_won_at = now() WHERE id = $1", [
      p2.leadId,
    ]);
    const p3 = await adminData.recordPrivateEnquiry(privateInput({ phone: "61110003" }), actorA);
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [salesB, p3.leadId]);
    const p4 = await adminData.recordPrivateEnquiry(privateInput({ phone: "61110004" }), actorB);
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [salesA, p4.leadId]);

    const verified = await addLead({ shareAgentId: salesA });
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [salesB, verified]);
    await addViewing(verified, salesB);
    const organic = await addLead();
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [salesA, organic]);

    assert.deepEqual(
      (({ period, private: privateResults, verifiedShare }) => ({
        period,
        private: privateResults,
        verifiedShare,
      }))(await adminData.getMySalesResults("all", actorA)),
      {
        period: "all",
        private: { enquiries: 3, viewings: 2, closedWon: 1, pendingFollowUps: 2 },
        verifiedShare: { enquiries: 1, viewings: 1, closedWon: 0 },
      },
    );
    assert.deepEqual(
      (({ period, private: privateResults, verifiedShare }) => ({
        period,
        private: privateResults,
        verifiedShare,
      }))(await adminData.getMySalesResults("all", actorB)),
      {
        period: "all",
        private: { enquiries: 1, viewings: 0, closedWon: 0, pendingFollowUps: 1 },
        verifiedShare: { enquiries: 0, viewings: 0, closedWon: 0 },
      },
    );

    await setLeadTimes(p1.leadId, { createdAtSql: `${WEEK_START} - interval '1 second'` });
    const weekly = await adminData.getMySalesResults("week", actorA);
    assert.deepEqual(weekly.private, {
      enquiries: 2,
      viewings: 2,
      closedWon: 1,
      pendingFollowUps: 2,
    });

    await adminData.markAdminLeadQuality(
      { id: p4.leadId, quality: "test", expected_version: await leadVersion(p4.leadId) },
      manager,
    );
    const afterQuality = await adminData.getMySalesResults("all", actorA);
    assert.deepEqual(afterQuality.private, {
      enquiries: 3,
      viewings: 2,
      closedWon: 1,
      pendingFollowUps: 1,
    });
    assert.deepEqual((await adminData.getMySalesResults("all", actorB)).private, {
      enquiries: 0,
      viewings: 0,
      closedWon: 0,
      pendingFollowUps: 1,
    });
  });
});

test("Sales personal website metrics separate share actions, opens and contact clicks by period and owner", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "網站甲" });
    const salesB = await addStaff({ nameZh: "網站乙" });
    const actorA = actorFor(salesA, ["agent"]);
    const actorB = actorFor(salesB, ["agent"]);
    await run(
      `INSERT INTO share_events(actor_staff_id, agent_staff_id, entity_type, channel, listing_no, item_count, occurred_at)
       VALUES ($1,$1,'listing','copy','A1',1,now()),
              ($1,$1,'agent_hub','whatsapp',NULL,0,now()),
              ($1,$1,'agent_hub','copy',NULL,0,${WEEK_START} - interval '1 second'),
              ($1,$1,'agent_hub','copy',NULL,0,${MONTH_START} - interval '1 second'),
              ($2,$2,'agent_hub','copy',NULL,0,now())`,
      [salesA, salesB],
    );
    await run(
      `INSERT INTO share_referral_events(agent_staff_id, event_type, entity_type, listing_no, occurred_at, tracking_version)
       VALUES ($1,'link_open','agent_hub',NULL,now(),2),
              ($1,'link_open','listing','A1',now(),2),
              ($1,'whatsapp_click','agent_hub',NULL,now(),2),
              ($1,'phone_click','listing','A1',now(),2),
              ($1,'link_open','agent_hub',NULL,${WEEK_START} - interval '1 second',2),
              ($1,'link_open','agent_hub',NULL,${MONTH_START} - interval '1 second',2),
              ($1,'link_open','agent_hub',NULL,now(),1),
              ($2,'link_open','agent_hub',NULL,now(),2)`,
      [salesA, salesB],
    );
    assert.deepEqual((await adminData.getMySalesResults("week", actorA)).website, {
      shareActions: 2,
      linkOpens: 2,
      whatsappClicks: 1,
      phoneClicks: 1,
      referralAvailable: true,
    });
    assert.deepEqual((await adminData.getMySalesResults("month", actorA)).website, {
      shareActions: 3,
      linkOpens: 3,
      whatsappClicks: 1,
      phoneClicks: 1,
      referralAvailable: true,
    });
    assert.deepEqual((await adminData.getMySalesResults("all", actorA)).website, {
      shareActions: 4,
      linkOpens: 4,
      whatsappClicks: 1,
      phoneClicks: 1,
      referralAvailable: true,
    });
    assert.deepEqual((await adminData.getMySalesResults("all", actorB)).website, {
      shareActions: 1,
      linkOpens: 1,
      whatsappClicks: 0,
      phoneClicks: 0,
      referralAvailable: true,
    });
  });
});

test("legacy referral rows stay stored but do not enter the version 2 website totals", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "網站甲" });
    const actorA = actorFor(salesA, ["agent"]);
    await run(
      `INSERT INTO share_referral_events(agent_staff_id, event_type, entity_type, listing_no, tracking_version)
       VALUES ($1,'link_open','agent_hub',NULL,1),
              ($1,'whatsapp_click','agent_hub',NULL,1),
              ($1,'phone_click','agent_hub',NULL,1)`,
      [salesA],
    );
    assert.deepEqual((await adminData.getMySalesResults("all", actorA)).website, {
      shareActions: 0,
      linkOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      referralAvailable: true,
    });
    assert.equal((await one(`SELECT count(*)::int AS total FROM share_referral_events`)).total, 3);
  });
});

test("manager usage indicators measure recorded private enquiries, next steps and overdue follow-ups only", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "合成甲" });
    const salesB = await addStaff({ nameZh: "合成乙" });
    const manager = actorFor(await addStaff({ nameZh: "合成經理" }), ["manager"]);
    const actorA = actorFor(salesA, ["agent"]);
    const actorB = actorFor(salesB, ["agent"]);
    const unscheduled = await adminData.recordPrivateEnquiry(
      privateInput({ name: "未排客戶", phone: "61120001" }),
      actorA,
    );
    const scheduled = await adminData.recordPrivateEnquiry(
      privateInput({ name: "已排客戶", phone: "61120002" }),
      actorB,
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成電話跟進', now() + interval '1 day', NULL)`,
      [scheduled.leadId, salesB],
    );
    const overdue = await adminData.recordPrivateEnquiry(
      privateInput({ name: "逾期客戶", phone: "61120003" }),
      actorA,
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成電話跟進', now() - interval '2 days', NULL),
              ($1, $2, 'follow_up', '合成電話跟進', now() - interval '1 day', NULL)`,
      [overdue.leadId, salesA],
    );
    const olderViewed = await adminData.recordPrivateEnquiry(
      privateInput({ name: "舊睇樓客戶", phone: "61120004" }),
      actorA,
    );
    await addViewing(olderViewed.leadId, salesA);
    await setLeadTimes(olderViewed.leadId, {
      createdAtSql: `${WEEK_START} - interval '1 second'`,
    });
    await addLead(); // Organic, not self-reported: must never inflate Sales adoption.

    const weekly = await adminData.getShareResults("week", manager);
    assert.deepEqual(weekly.usage, {
      activeRecorders: 2,
      recordedEnquiries: 3,
      withNextStep: 2,
      overdueFollowUps: 1,
    });
    const allTime = await adminData.getShareResults("all", manager);
    assert.deepEqual(allTime.usage, {
      activeRecorders: 2,
      recordedEnquiries: 4,
      withNextStep: 3,
      overdueFollowUps: 1,
    });
    assert.equal(
      allTime.usage.recordedEnquiries,
      allTime.privateRows.reduce((sum, row) => sum + row.privateEnquiries, 0),
    );

    await adminData.markAdminLeadQuality(
      {
        id: olderViewed.leadId,
        quality: "test",
        expected_version: await leadVersion(olderViewed.leadId),
      },
      manager,
    );
    assert.deepEqual((await adminData.getShareResults("all", manager)).usage, {
      activeRecorders: 2,
      recordedEnquiries: 3,
      withNextStep: 2,
      overdueFollowUps: 1,
    });
    const rescheduledDueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await adminData.createAdminLeadActivity(
      {
        lead_id: overdue.leadId,
        activity_type: "follow_up",
        body: "重新安排跟進",
        due_at: rescheduledDueAt,
        completed_at: null,
      },
      actorA,
    );
    assert.deepEqual((await adminData.getShareResults("all", manager)).usage, {
      activeRecorders: 2,
      recordedEnquiries: 3,
      withNextStep: 2,
      overdueFollowUps: 0,
    });
    const rescheduledRow = (await adminData.getMyPrivateFollowUps(actorA)).find(
      (row) => row.id === overdue.leadId,
    );
    assert.equal(rescheduledRow?.priority, "scheduled");
    assert.equal(rescheduledRow?.nextFollowUpAt, rescheduledDueAt);
  });
});

test("Sales private follow-up worklist is assigned-scope only and orders overdue, unscheduled then scheduled", async () => {
  await withDb(async () => {
    const salesA = await addStaff({ nameZh: "合成甲" });
    const salesB = await addStaff({ nameZh: "合成乙" });
    const actorA = actorFor(salesA, ["agent"]);
    const actorB = actorFor(salesB, ["agent"]);
    const manager = actorFor(await addStaff({ nameZh: "合成經理" }), ["manager"]);
    await assert.rejects(
      () => adminData.getMyPrivateFollowUps(manager),
      (error) => error instanceof Response && error.status === 403,
    );
    await assert.rejects(
      () => adminData.getMyPrivateFollowUps(actorFor(manager.staffId, ["viewer"])),
      (error) => error instanceof Response && error.status === 403,
    );
    const property = await one(
      `INSERT INTO properties (listing_no, title_zh, deal_type, district_slug, status)
       VALUES ('EP123', '合成深灣花園 高層', 'sale', 'test', 'active') RETURNING id`,
    );
    const overdue = await adminData.recordPrivateEnquiry(
      privateInput({ name: "逾期客戶", phone: "61130001" }),
      actorA,
    );
    await run("UPDATE crm_leads SET private_listing_no = 'EP123', property_id = $1 WHERE id = $2", [
      property.id,
      overdue.leadId,
    ]);
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at, created_at)
       VALUES ($1, $2, 'follow_up', '合成逾期', now() - interval '1 day', NULL, now() - interval '2 days')`,
      [overdue.leadId, salesA],
    );
    const oldUnscheduled = await adminData.recordPrivateEnquiry(
      privateInput({ name: "最耐未更新客戶", phone: "61130002" }),
      actorA,
    );
    await run(
      "UPDATE crm_leads SET updated_at = now() - interval '8 days', created_at = now() - interval '8 days' WHERE id = $1",
      [oldUnscheduled.leadId],
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, created_at)
       VALUES ($1, $2, 'note', '合成舊備註', now() - interval '7 days')`,
      [oldUnscheduled.leadId, salesA],
    );
    const newUnscheduled = await adminData.recordPrivateEnquiry(
      privateInput({ name: "較新未排客戶", phone: "61130003" }),
      actorA,
    );
    await run("UPDATE crm_leads SET updated_at = now() - interval '2 days' WHERE id = $1", [
      newUnscheduled.leadId,
    ]);
    const dueSoon = await adminData.recordPrivateEnquiry(
      privateInput({ name: "最快到期客戶", phone: "61130004", channel: "phone" }),
      actorA,
    );
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成跟進', now() + interval '1 day', NULL)`,
      [dueSoon.leadId, salesA],
    );
    const transferred = await adminData.recordPrivateEnquiry(
      privateInput({ name: "轉交客戶", phone: "61130005" }),
      actorB,
    );
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [
      salesA,
      transferred.leadId,
    ]);
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成跟進', now() + interval '2 days', NULL)`,
      [transferred.leadId, salesA],
    );

    const closed = await adminData.recordPrivateEnquiry(
      privateInput({ name: "已結束客戶", phone: "61130006" }),
      actorA,
    );
    await run("UPDATE crm_leads SET stage = 'closed_lost' WHERE id = $1", [closed.leadId]);
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成逾期', now() - interval '1 day', NULL)`,
      [closed.leadId, salesA],
    );
    const reassignedAway = await adminData.recordPrivateEnquiry(
      privateInput({ name: "已轉走客戶", phone: "61130007" }),
      actorA,
    );
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [
      salesB,
      reassignedAway.leadId,
    ]);
    const marked = await adminData.recordPrivateEnquiry(
      privateInput({ name: "測試客戶", phone: "61130008" }),
      actorA,
    );
    await adminData.markAdminLeadQuality(
      { id: marked.leadId, quality: "test", expected_version: await leadVersion(marked.leadId) },
      manager,
    );
    const verified = await addLead({ shareAgentId: salesA });
    await run("UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2", [salesA, verified]);

    const rows = await adminData.getMyPrivateFollowUps(actorA);
    assert.deepEqual(
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        priority: row.priority,
        isReassigned: row.isReassigned,
        recorderName: row.recorderName,
      })),
      [
        {
          id: overdue.leadId,
          name: "逾期客戶",
          priority: "overdue",
          isReassigned: false,
          recorderName: "合成甲",
        },
        {
          id: oldUnscheduled.leadId,
          name: "最耐未更新客戶",
          priority: "unscheduled",
          isReassigned: false,
          recorderName: "合成甲",
        },
        {
          id: newUnscheduled.leadId,
          name: "較新未排客戶",
          priority: "unscheduled",
          isReassigned: false,
          recorderName: "合成甲",
        },
        {
          id: dueSoon.leadId,
          name: "最快到期客戶",
          priority: "scheduled",
          isReassigned: false,
          recorderName: "合成甲",
        },
        {
          id: transferred.leadId,
          name: "轉交客戶",
          priority: "scheduled",
          isReassigned: true,
          recorderName: "合成乙",
        },
      ],
    );
    assert.equal(rows[0].listingNo, "EP123");
    assert.equal(rows[0].propertyTitle, "合成深灣花園 高層");
    assert.equal(rows[0].phone, "85261130001");
    assert.equal(rows[0].source, "private_whatsapp");
    assert.equal(rows[0].stage, "new");
    assert.equal(typeof rows[0].createdAt, "string");
    assert.equal(typeof rows[0].lastTouchedAt, "string");
    assert.ok(rows[0].nextFollowUpAt);
    assert.equal(rows[1].nextFollowUpAt, null);
    assert.ok(Date.parse(rows[3].nextFollowUpAt) < Date.parse(rows[4].nextFollowUpAt));
    assert.equal(
      rows.length,
      (await adminData.getMySalesResults("week", actorA)).private.pendingFollowUps,
    );
    const rescheduledDueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    await adminData.createAdminLeadActivity(
      {
        lead_id: overdue.leadId,
        activity_type: "follow_up",
        body: "重新安排跟進",
        due_at: rescheduledDueAt,
        completed_at: null,
      },
      actorA,
    );
    const updated = await adminData.getMyPrivateFollowUps(actorA);
    assert.equal(updated.find((row) => row.id === overdue.leadId)?.priority, "scheduled");
    assert.equal(
      updated.find((row) => row.id === overdue.leadId)?.nextFollowUpAt,
      rescheduledDueAt,
    );
    assert.equal((await adminData.getShareResults("all", manager)).usage.overdueFollowUps, 0);
  });
});

test("private listing search returns active canonical rent and sale choices by estate title or public number", async () => {
  await withDb(async () => {
    const agentId = await addStaff();
    const agent = actorFor(agentId, ["agent"]);
    const manager = actorFor(await addStaff(), ["manager"]);
    const estate = await one(
      `INSERT INTO estates (slug, name_zh, name_en, district_slug)
       VALUES ('synthetic-bay', '合成深灣花園', 'Synthetic Bay', 'sham-tseng') RETURNING id`,
    );
    const otherEstate = await one(
      `INSERT INTO estates (slug, name_zh, district_slug)
       VALUES ('synthetic-ting-kau', '合成汀九村', 'ting-kau') RETURNING id`,
    );
    const properties = [
      ["EP123-SALE", "合成深灣花園 高層", "sale", "active", "EP123", estate.id],
      ["EP123-RENT", "合成深灣花園 高層", "rent", "active", "EP123", estate.id],
      ["EP555-SALE", "合成汀九村屋", "sale", "active", "EP555", otherEstate.id],
      ["EP999-DRAFT", "合成深灣花園 草稿", "sale", "draft", "EP999", estate.id],
      ["EP998-OFFLINE", "合成汀九村屋 舊盤", "sale", "offline", "EP998", otherEstate.id],
    ];
    for (const [listingNo, title, deal, status, publicNo, estateId] of properties) {
      const row = await one(
        `INSERT INTO properties (listing_no, title_zh, deal_type, district_slug, status, estate_id)
         VALUES ($1, $2, $3, 'test', $4, $5) RETURNING id`,
        [listingNo, title, deal, status, estateId],
      );
      await run(
        "INSERT INTO property_public_members (property_id, public_listing_no) VALUES ($1, $2)",
        [row.id, publicNo],
      );
    }
    assert.equal(typeof adminData.searchPrivateEnquiryListings, "function");
    for (const query of ["", "   ", "x".repeat(81), "a\tb"]) {
      await assert.rejects(
        () => adminData.searchPrivateEnquiryListings({ query }, agent),
        (error) => error instanceof Response && error.status === 400,
      );
    }
    await assert.rejects(
      () =>
        adminData.searchPrivateEnquiryListings({ query: "深灣" }, actorFor(agentId, ["viewer"])),
      (error) => error instanceof Response && error.status === 403,
    );
    const sorted = (rows) =>
      [...rows].sort((left, right) =>
        `${left.publicListingNo}-${left.dealType}`.localeCompare(
          `${right.publicListingNo}-${right.dealType}`,
        ),
      );
    assert.deepEqual(
      sorted(await adminData.searchPrivateEnquiryListings({ query: "深灣" }, agent)),
      [
        {
          publicListingNo: "EP123",
          title: "合成深灣花園 高層",
          estateName: "合成深灣花園",
          dealType: "rent",
        },
        {
          publicListingNo: "EP123",
          title: "合成深灣花園 高層",
          estateName: "合成深灣花園",
          dealType: "sale",
        },
      ],
    );
    assert.deepEqual(
      sorted(await adminData.searchPrivateEnquiryListings({ query: "  ep123  " }, manager)),
      sorted(await adminData.searchPrivateEnquiryListings({ query: "深灣" }, agent)),
    );
    assert.deepEqual(
      (await adminData.searchPrivateEnquiryListings({ query: "汀九" }, agent)).map((row) => [
        row.publicListingNo,
        row.dealType,
      ]),
      [["EP555", "sale"]],
    );
  });
});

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
    assert.equal(all.rows[0].name, "Former colleague（前同事）");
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
