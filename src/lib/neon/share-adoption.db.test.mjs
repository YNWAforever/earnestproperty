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
  "20260710090000_agent_profiles.sql",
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
const { getShareAdoptionBoard } = await import("../analytics/share-adoption.server.ts");

const hkDate = (dayOffset = 0) =>
  new Date(Date.now() + 8 * 60 * 60 * 1000 + dayOffset * 86400000).toISOString().slice(0, 10);
const RANGE = { start: hkDate(-6), end: hkDate(0) };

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

const actorFor = (staffId, roles = ["admin"]) => ({
  staffId,
  authUserId: "share-adoption-test",
  email: null,
  name: null,
  roles,
  bootstrap: false,
});

async function addStaff({
  nameZh,
  role = "agent",
  publicSlug = null,
  showOnWebsite = false,
  displayOrder = 0,
  active = true,
  createdAtDays = 30,
} = {}) {
  const id = randomUUID();
  const createdAt = new Date(Date.now() - createdAtDays * 86400000).toISOString();
  await run(
    `INSERT INTO staff_users (
       id, auth_user_id, email, name_zh, active, public_slug, show_on_website, display_order, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)`,
    [
      id,
      id,
      `share-adoption-${id}@example.invalid`,
      nameZh,
      active,
      publicSlug,
      showOnWebsite,
      displayOrder,
      createdAt,
    ],
  );
  await run(`INSERT INTO staff_roles (staff_user_id, role) VALUES ($1, $2::staff_role)`, [
    id,
    role,
  ]);
  return id;
}

async function addLead({
  shareAgentId = null,
  stage = "new",
  createdAtSql = "now()",
  closedWonAtSql = null,
} = {}) {
  const row = await one(
    `INSERT INTO crm_leads (
       contact_id, assigned_agent_id, share_agent_id, stage, created_at, closed_won_at
     ) VALUES (NULL, $1, $1, $2::crm_lead_stage, ${createdAtSql}, ${closedWonAtSql ?? "NULL"})
     RETURNING id`,
    [shareAgentId, stage],
  );
  return row.id;
}

async function addViewing(leadId, staffId, atSql = "now()") {
  await run(
    `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, completed_at, created_at)
     VALUES ($1, $2, 'viewing', '合成睇樓', now(), ${atSql})`,
    [leadId, staffId],
  );
}

function privateInput(fields = {}) {
  return {
    requestId: randomUUID(),
    name: "合成私人客戶",
    phone: "61120001",
    channel: "whatsapp",
    ...fields,
  };
}

test("adoption board joins only active agent Sales and keeps all result flavours distinct", async () => {
  await withDb(async () => {
    const salesA = await addStaff({
      nameZh: "合成甲",
      publicSlug: "alpha",
      showOnWebsite: true,
      displayOrder: 1,
    });
    const salesB = await addStaff({
      nameZh: "合成乙",
      displayOrder: 2,
      createdAtDays: 2,
    });
    const salesC = await addStaff({
      nameZh: "合成丙",
      publicSlug: "gamma",
      showOnWebsite: false,
      displayOrder: 3,
    });
    const manager = await addStaff({
      nameZh: "合成經理",
      role: "manager",
      publicSlug: "manager-only",
      showOnWebsite: true,
      displayOrder: 4,
    });
    const former = await addStaff({
      nameZh: "前同事",
      publicSlug: "former",
      showOnWebsite: true,
      displayOrder: 5,
      active: false,
    });
    const actorA = actorFor(salesA, ["agent"]);
    const actorB = actorFor(salesB, ["agent"]);
    const managerActor = actorFor(manager, ["manager"]);

    await run(
      `INSERT INTO share_events (actor_staff_id, agent_staff_id, entity_type, channel, listing_no, item_count, occurred_at)
       VALUES ($1, $1, 'listing', 'copy', 'EP1', 1, now()),
              ($1, $1, 'agent_hub', 'whatsapp', NULL, 0, now()),
              ($2, $1, 'agent_hub', 'copy', NULL, 0, now()),
              ($1, $1, 'listing', 'copy', 'EP1', 1, now() - interval '20 days')`,
      [salesA, manager],
    );
    await run(
      `INSERT INTO share_referral_events (agent_staff_id, event_type, entity_type, listing_no, tracking_version, occurred_at)
       VALUES ($1, 'link_open', 'agent_hub', NULL, 2, now()),
              ($1, 'link_open', 'listing', 'EP1', 2, now()),
              ($1, 'whatsapp_click', 'agent_hub', NULL, 2, now()),
              ($1, 'phone_click', 'agent_hub', NULL, 2, now()),
              ($1, 'link_open', 'agent_hub', NULL, 1, now()),
              ($1, 'link_open', 'agent_hub', NULL, 2, now() - interval '20 days'),
              ($2, 'link_open', 'agent_hub', NULL, 2, now())`,
      [salesA, former],
    );

    const sharedWon = await addLead({
      shareAgentId: salesA,
      stage: "closed_won",
      closedWonAtSql: "now()",
    });
    await addViewing(sharedWon, salesA);
    await addLead({ shareAgentId: null });
    await addLead({ shareAgentId: former });

    const privateViewed = await adminData.recordPrivateEnquiry(
      privateInput({ name: "私人甲一", phone: "61120001" }),
      actorA,
    );
    await addViewing(privateViewed.leadId, salesA);
    await adminData.recordPrivateEnquiry(
      privateInput({ name: "私人甲二", phone: "61120002" }),
      actorA,
    );
    const privateReassigned = await adminData.recordPrivateEnquiry(
      privateInput({ name: "私人甲三", phone: "61120003" }),
      actorA,
    );
    await run(`UPDATE crm_leads SET assigned_agent_id = $1 WHERE id = $2`, [
      salesC,
      privateReassigned.leadId,
    ]);
    await run(
      `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at)
       VALUES ($1, $2, 'follow_up', '合成逾期跟進', now() - interval '2 days', NULL)`,
      [privateReassigned.leadId, salesC],
    );
    const privateVoided = await adminData.recordPrivateEnquiry(
      privateInput({ name: "私人作廢", phone: "61120004" }),
      actorA,
    );
    await run(
      `UPDATE crm_leads
          SET private_voided_at = now(), private_voided_by = $2, private_void_reason = 'test_internal'
        WHERE id = $1`,
      [privateVoided.leadId, manager],
    );
    const privateQuality = await adminData.recordPrivateEnquiry(
      privateInput({ name: "私人測試", phone: "61120005" }),
      actorB,
    );
    await run(
      `UPDATE crm_leads
          SET quality = 'test', quality_marked_at = now(), quality_marked_by = $2,
              quality_prior_stage = stage
        WHERE id = $1`,
      [privateQuality.leadId, manager],
    );

    const board = await getShareAdoptionBoard(RANGE, managerActor);
    assert.equal(board.range.start, RANGE.start);
    assert.equal(board.range.end, RANGE.end);
    assert.equal(typeof board.generatedAt, "string");
    assert.equal(board.shareEventsAvailable, true);
    assert.equal(board.referralEventsAvailable, true);
    assert.deepEqual(
      board.rows.map((item) => item.staffId),
      [salesA, salesB, salesC],
    );
    assert.deepEqual(board.rows[0], {
      staffId: salesA,
      name: "合成甲",
      publicSlug: "alpha",
      publicPageReady: true,
      newJoiner: false,
      selfShareActions: 2,
      assistedShareActions: 1,
      sessionOpens: 2,
      whatsappClicks: 1,
      phoneClicks: 1,
      verifiedShareEnquiries: 1,
      verifiedViewings: 1,
      verifiedClosedWon: 1,
      privateEnquiries: 3,
      privateWithNextStep: 2,
      overduePrivateFollowUps: 0,
    });
    assert.deepEqual(board.rows[1], {
      staffId: salesB,
      name: "合成乙",
      publicSlug: null,
      publicPageReady: false,
      newJoiner: true,
      selfShareActions: 0,
      assistedShareActions: 0,
      sessionOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      verifiedShareEnquiries: 0,
      verifiedViewings: 0,
      verifiedClosedWon: 0,
      privateEnquiries: 0,
      privateWithNextStep: 0,
      overduePrivateFollowUps: 0,
    });
    assert.deepEqual(board.rows[2], {
      staffId: salesC,
      name: "合成丙",
      publicSlug: "gamma",
      publicPageReady: false,
      newJoiner: false,
      selfShareActions: 0,
      assistedShareActions: 0,
      sessionOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      verifiedShareEnquiries: 0,
      verifiedViewings: 0,
      verifiedClosedWon: 0,
      privateEnquiries: 0,
      privateWithNextStep: 0,
      overduePrivateFollowUps: 1,
    });
    assert.deepEqual(board.summary, {
      eligibleSales: 3,
      publicPageReady: 1,
      needsSetup: 2,
      selfShareObserved: 1,
      assistedShareObserved: 1,
      sessionOpenObserved: 1,
      contactClickObserved: 1,
      verifiedShareEnquiries: 1,
      verifiedViewings: 1,
      verifiedClosedWon: 1,
      privateRecorders: 1,
      privateEnquiries: 3,
      privateWithNextStep: 2,
      overduePrivateFollowUps: 1,
    });
  });
});

test("adoption board marks unavailable telemetry without hiding resolved follow-up counts", async () => {
  await withDb(async () => {
    const sales = await addStaff({ nameZh: "合成甲", publicSlug: "alpha", showOnWebsite: true });
    const manager = await addStaff({ nameZh: "合成經理", role: "manager" });
    const managerActor = actorFor(manager, ["manager"]);
    await run("DROP TABLE share_events");
    await run("ALTER TABLE share_referral_events DROP COLUMN tracking_version");

    const board = await getShareAdoptionBoard(RANGE, managerActor);
    assert.equal(board.shareEventsAvailable, false);
    assert.equal(board.referralEventsAvailable, false);
    assert.equal(board.rows[0].staffId, sales);
    for (const key of [
      "selfShareActions",
      "assistedShareActions",
      "sessionOpens",
      "whatsappClicks",
      "phoneClicks",
    ])
      assert.equal(board.rows[0][key], null, key);
    for (const key of [
      "selfShareObserved",
      "assistedShareObserved",
      "sessionOpenObserved",
      "contactClickObserved",
    ])
      assert.equal(board.summary[key], null, key);
    assert.equal(board.summary.eligibleSales, 1);
    assert.equal(board.summary.needsSetup, 0);
  });
});

test("adoption board rejects agent and viewer actors before reading data", async () => {
  await withDb(async () => {
    for (const role of ["agent", "viewer"]) {
      await assert.rejects(
        () => getShareAdoptionBoard(RANGE, actorFor(randomUUID(), [role])),
        (error) => error instanceof Response && error.status === 403,
      );
    }
  });
});

test("adoption board ignores unknown share actors and excluded customer records", async () => {
  await withDb(async () => {
    const sales = await addStaff({
      nameZh: "合成甲",
      publicSlug: "alpha",
      showOnWebsite: true,
    });
    const colleague = await addStaff({ nameZh: "合成乙", displayOrder: 2 });
    const manager = await addStaff({ nameZh: "合成經理", role: "manager" });
    const managerActor = actorFor(manager, ["manager"]);
    await run(`UPDATE staff_users SET phone = '61234567' WHERE id = $1`, [sales]);

    await run(
      `INSERT INTO share_events (actor_staff_id, agent_staff_id, entity_type, channel, listing_no, item_count)
       VALUES ($1, $1, 'listing', 'copy', 'EP1', 1),
              ($2, $1, 'agent_hub', 'copy', NULL, 0),
              (NULL, $1, 'agent_hub', 'whatsapp', NULL, 0)`,
      [sales, colleague],
    );

    const staffContact = await one(
      `INSERT INTO crm_contacts (name, phone) VALUES ('合成同事聯絡人', '61234567') RETURNING id`,
    );
    const internalContact = await one(
      `INSERT INTO crm_contacts (name, phone) VALUES ('[內部測試] 合成', '61129999') RETURNING id`,
    );
    const customerContact = await one(
      `INSERT INTO crm_contacts (name, phone) VALUES ('合成客戶', '61128888') RETURNING id`,
    );
    await run(
      `INSERT INTO crm_leads (contact_id, assigned_agent_id, share_agent_id, stage)
       VALUES ($1, $4, $4, 'new'),
              ($2, $4, $4, 'new'),
              ($3, $4, $4, 'new')`,
      [staffContact.id, internalContact.id, customerContact.id, sales],
    );
    await run(
      `UPDATE crm_leads
          SET quality = 'test', quality_marked_at = now(), quality_marked_by = $2,
              quality_prior_stage = stage
        WHERE contact_id = $1`,
      [customerContact.id, manager],
    );
    const kept = await one(
      `INSERT INTO crm_contacts (name, phone) VALUES ('合成保留客戶', '61127777') RETURNING id`,
    );
    await run(
      `INSERT INTO crm_leads (contact_id, assigned_agent_id, share_agent_id, stage)
       VALUES ($1, $2, $2, 'new')`,
      [kept.id, sales],
    );

    const board = await getShareAdoptionBoard(RANGE, managerActor);
    const row = board.rows.find((item) => item.staffId === sales);
    assert.equal(row.selfShareActions, 1);
    assert.equal(row.assistedShareActions, 1);
    assert.equal(row.verifiedShareEnquiries, 1);
    assert.equal(board.summary.verifiedShareEnquiries, 1);
    assert.equal(board.summary.assistedShareObserved, 1);
  });
});
