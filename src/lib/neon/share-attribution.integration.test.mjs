import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "bun:test";
import { migrateTestDatabase } from "../../../scripts/test-db/migrate.mjs";

test("branded, organic and self-reported enquiries retain distinct attribution and outcomes", async () => {
  const url = process.env.TEST_DATABASE_URL;
  await migrateTestDatabase(url);
  process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED = url;
  const { queryRows } = await import("./db.server.ts");
  const {
    createWebsiteInquiry,
    getShareResults,
    listAdminLeads,
    recordPrivateEnquiry,
    recordAdminLeadViewing,
  } = await import("./admin-data.server.ts");
  const { readAdminPage } = await import("./admin-pagination.server.ts");
  const sharingAgent = randomUUID();
  const listingOwner = randomUUID();
  const listingNo = `T${randomUUID().slice(0, 8)}`.toUpperCase();
  const propertyId = randomUUID();
  const email = `${randomUUID()}@example.test`;
  const phone = `852${randomInt(60000000, 70000000)}`;
  const privatePhone = `852${randomInt(50000000, 60000000)}`;
  const manager = { staffId: randomUUID(), roles: ["manager"] };
  try {
    await queryRows(
      `INSERT INTO staff_users (id, name_en, active, show_on_website)
       VALUES ($1, 'Share Agent', true, true), ($2, 'Listing Owner', true, true)`,
      [sharingAgent, listingOwner],
    );
    await queryRows(
      `INSERT INTO properties (id, listing_no, title_zh, deal_type, district_slug, status, agent_id)
       VALUES ($1, $2, '測試', 'sale', 'test', 'active', $3)`,
      [propertyId, listingNo, listingOwner],
    );
    const boardBefore = await getShareResults("all", manager);
    for (const [message, shareId, channel, assignee] of [
      ["branded", sharingAgent, "poster", sharingAgent],
      ["organic", null, null, listingOwner],
    ]) {
      const { id } = await createWebsiteInquiry({
        name: "Test visitor",
        property_id: propertyId,
        submissionId: randomUUID(),
        phone,
        email,
        listingNo,
        message,
        shared_agent_id: shareId,
        ...(channel ? { share_channel: channel } : {}),
      });
      const [inquiry] = await queryRows(
        `SELECT i.property_id, i.assigned_agent_id, i.share_agent_id, i.share_channel,
                l.id AS lead_id, l.assigned_agent_id AS lead_assigned_agent_id,
                l.share_agent_id AS lead_share_agent_id, l.share_channel AS lead_share_channel
           FROM inquiries i JOIN crm_leads l ON l.id = i.crm_lead_id
          WHERE i.id = $1`,
        [id],
      );
      const { lead_id: leadId } = inquiry;
      assert.match(leadId, /^[0-9a-f-]{36}$/i);
      assert.deepEqual(inquiry, {
        property_id: propertyId,
        assigned_agent_id: assignee,
        share_agent_id: shareId,
        share_channel: channel,
        lead_id: leadId,
        lead_assigned_agent_id: assignee,
        lead_share_agent_id: shareId,
        lead_share_channel: channel,
      });
    }
    const boardAfter = await getShareResults("all", manager);
    const sharedBefore = boardBefore.rows.find((row) => row.staffId === sharingAgent);
    const sharedAfter = boardAfter.rows.find((row) => row.staffId === sharingAgent);
    assert.equal(sharedAfter?.name, "Share Agent");
    assert.equal(
      sharedAfter.shareEnquiries,
      (sharedBefore?.shareEnquiries ?? 0) + 1,
      "the shared-agent website enquiry adds one board row count",
    );
    assert.equal(
      boardAfter.rows.find((row) => row.key === "direct").shareEnquiries,
      (boardBefore.rows.find((row) => row.key === "direct")?.shareEnquiries ?? 0) + 1,
      "the organic website enquiry stays in direct",
    );
    for (const [staffId, expected] of [
      [sharingAgent, ["branded", sharingAgent, "Share Agent"]],
      [listingOwner, ["organic", null, null]],
    ]) {
      const actor = { roles: ["agent"], staffId };
      const leads = await listAdminLeads(actor);
      const page = await readAdminPage({ resource: "leads" }, actor);
      assert.deepEqual(
        page.rows.map((lead) => [lead.note, lead.share_agent_id, lead.share_agent_name]),
        [expected],
      );
      assert.deepEqual(
        leads.map((lead) => [lead.note, lead.share_agent_id, lead.share_agent_name]),
        [expected],
      );
    }
    const actor = { staffId: sharingAgent, roles: ["agent"] };
    const input = {
      requestId: randomUUID(),
      name: "Private visitor",
      phone: privatePhone,
      channel: "whatsapp",
      listingNo,
    };
    const duplicate = await recordPrivateEnquiry({ ...input, phone }, actor);
    assert.equal(duplicate.status, "existing");
    const created = await recordPrivateEnquiry(input, actor);
    assert.equal(created.status, "created");
    await recordAdminLeadViewing({ lead_id: created.leadId }, actor);
    const finalBoard = await getShareResults("all", manager);
    assert.deepEqual(finalBoard.rows, boardAfter.rows);
    assert.deepEqual(
      finalBoard.privateRows.find((row) => row.staffId === sharingAgent),
      {
        key: sharingAgent,
        staffId: sharingAgent,
        name: "Share Agent",
        privateEnquiries: 1,
        viewings: 1,
        closedWon: 0,
      },
    );
    const manual = await readAdminPage(
      { resource: "leads", privateRecorder: sharingAgent, outcome: "viewing", period: "all" },
      manager,
    );
    assert.deepEqual(
      manual.rows.map((lead) => [lead.id, lead.listing_no, lead.source, lead.share_agent_id]),
      [[created.leadId, listingNo, "private_whatsapp", null]],
    );
  } finally {
    await queryRows("DELETE FROM inquiries WHERE property_id = $1", [propertyId]);
    await queryRows("DELETE FROM crm_leads WHERE property_id = $1", [propertyId]);
    await queryRows("DELETE FROM crm_contacts WHERE email = $1", [email]);
    await queryRows(
      "DELETE FROM crm_contacts WHERE normalized_phone = $1 AND assigned_agent_id = $2",
      [privatePhone, sharingAgent],
    );
    await queryRows("DELETE FROM properties WHERE id = $1", [propertyId]);
    await queryRows("DELETE FROM staff_users WHERE id IN ($1, $2)", [sharingAgent, listingOwner]);
  }
});
