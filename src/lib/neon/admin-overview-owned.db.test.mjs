import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  withOwnedPostgres,
  mockOwnedServerDb,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";

test(
  "overview counts match the same scoped open lists and cannot expose another agent counts",
  { timeout: 120000 },
  async (t) => {
    await withOwnedPostgres(async ({ query, transaction }) => {
      await mockOwnedServerDb(mock, query, transaction);
      const { getAdminOverview } = await import("./admin-data.server.ts");
      const { readAdminPage } = await import("./admin-pagination.server.ts");
      const staff = [];
      for (const role of ["agent", "agent", "manager"]) {
        const [s] = await query(
          "INSERT INTO staff_users(auth_user_id,email) VALUES($1,$2) RETURNING id",
          ["overview-" + staff.length, "overview-" + staff.length + "@example.invalid"],
        );
        await query("INSERT INTO staff_roles(staff_user_id,role) VALUES($1,$2)", [s.id, role]);
        staff.push({ staffId: s.id, authUserId: "overview-" + staff.length, roles: [role] });
      }
      let requestLeadId = null;
      for (const [actorIndex, stage] of [
        [0, "new"],
        [0, "closed_won"],
        [1, "new"],
        [1, "contacted"],
      ]) {
        const [contact] = await query(
          "INSERT INTO crm_contacts(name) VALUES('Synthetic overview contact') RETURNING id",
        );
        const [lead] = await query(
          "INSERT INTO crm_leads(contact_id,assigned_agent_id,stage) VALUES($1,$2,$3) RETURNING id",
          [contact.id, staff[actorIndex].staffId, stage],
        );
        requestLeadId ??= lead.id;
        await query(
          "INSERT INTO whatsapp_conversations(contact_id,assigned_agent_id,status) VALUES($1,$2,$3)",
          [contact.id, staff[actorIndex].staffId, stage === "closed_won" ? "closed" : "open"],
        );
      }
      await t.test("agent sees one open lead and conversation, not all-company three", async () => {
        const result = await getAdminOverview(staff[0]);
        assert.equal(result.openLeads, 1);
        assert.equal(result.openConversations, 1);
        assert.equal(result.scope, "own");
        assert.ok(Date.parse(result.checkedAt));
      });
      await t.test("pending private requests count only for managers", async () => {
        assert.equal((await getAdminOverview(staff[0])).pendingPrivateRequests, null);
        assert.equal((await getAdminOverview(staff[2])).pendingPrivateRequests, 0);
        await query(
          `INSERT INTO crm_private_enquiry_requests
             (kind, requester_id, request_id, lead_id, prior_owner_id, expected_version)
           VALUES ('handoff', $1, $2, $3, $4, '2026-10-06T03:04:05.123456Z')`,
          [staff[0].staffId, randomUUID(), requestLeadId, staff[2].staffId],
        );
        assert.equal((await getAdminOverview(staff[2])).pendingPrivateRequests, 1);
        assert.equal((await getAdminOverview(staff[0])).pendingPrivateRequests, null);
        await query(
          "UPDATE crm_private_enquiry_requests SET status='declined', decided_by=$1, decided_at=now() WHERE lead_id=$2",
          [staff[2].staffId, requestLeadId],
        );
        assert.equal((await getAdminOverview(staff[2])).pendingPrivateRequests, 0);
      });
      for (const actor of [staff[0], staff[2]])
        await t.test(actor.roles[0] + " card/list/independent SQL equality", async () => {
          const overview = await getAdminOverview(actor);
          const leads = await readAdminPage({ resource: "leads", stage: "open", limit: 10 }, actor);
          const conversations = await readAdminPage(
            { resource: "conversations", status: "open", limit: 10 },
            actor,
          );
          const [{ n }] = await query(
            "SELECT count(*)::int n FROM crm_leads WHERE stage NOT IN('closed_won','closed_lost') AND ($1::uuid IS NULL OR assigned_agent_id=$1::uuid)",
            [actor.roles.includes("manager") ? null : actor.staffId],
          );
          assert.equal(overview.openLeads, n);
          assert.equal(leads.total, n);
          assert.equal(overview.openConversations, conversations.total);
        });
      await t.test(
        "Sales overview private follow-up summary only counts own open customer work",
        async () => {
          const addPrivateLead = async (
            recorderId,
            assigneeId,
            {
              stage = "new",
              contactName = "Synthetic private contact",
              phone = null,
              source = "manual",
            } = {},
          ) => {
            const [contact] = await query(
              "INSERT INTO crm_contacts(name, phone, source) VALUES($1,$2,$3) RETURNING id",
              [contactName, phone, source],
            );
            const [lead] = await query(
              `INSERT INTO crm_leads(
                 contact_id, assigned_agent_id, stage, source,
                 private_recorded_by, private_request_id, private_request_hash
               ) VALUES ($1,$2,$3,'private_whatsapp',$4,$5,'hash') RETURNING id`,
              [contact.id, assigneeId, stage, recorderId, randomUUID()],
            );
            return lead.id;
          };

          const overdueLead = await addPrivateLead(staff[0].staffId, staff[0].staffId);
          await query(
            `INSERT INTO crm_activities(lead_id, staff_user_id, activity_type, body, due_at, completed_at)
             VALUES ($1,$2,'follow_up','合成私人跟進', now() - interval '1 day', NULL)`,
            [overdueLead, staff[0].staffId],
          );
          await addPrivateLead(staff[1].staffId, staff[0].staffId);
          await addPrivateLead(staff[1].staffId, staff[1].staffId);
          await addPrivateLead(staff[0].staffId, staff[0].staffId, { stage: "closed_lost" });
          await addPrivateLead(staff[0].staffId, staff[0].staffId, {
            contactName: "[內部測試] 合成私人查詢",
          });
          await query("UPDATE staff_users SET phone='61230000' WHERE id=$1", [staff[2].staffId]);
          await addPrivateLead(staff[0].staffId, staff[0].staffId, { phone: "61230000" });

          assert.deepEqual((await getAdminOverview(staff[0])).myPrivateFollowUps, {
            open: 2,
            unscheduled: 1,
            overdue: 1,
          });
          assert.deepEqual((await getAdminOverview(staff[1])).myPrivateFollowUps, {
            open: 1,
            unscheduled: 1,
            overdue: 0,
          });
          assert.equal((await getAdminOverview(staff[2])).myPrivateFollowUps, null);
        },
      );
    });
  },
);
