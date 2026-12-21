import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  mockOwnedServerDb,
  withOwnedPostgres,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";

test(
  "concurrent private submissions and follow-up actions stay idempotent on owned Postgres",
  { timeout: 300000 },
  async () => {
    await withOwnedPostgres(async ({ query, transaction }) => {
      await mockOwnedServerDb(mock, query, transaction);
      const {
        recordPrivateEnquiry,
        completePrivateFollowUp,
        reschedulePrivateFollowUp,
        getMyPrivateFollowUps,
        getAdminDailyTasks,
        getShareResults,
      } = await import("./admin-data.server.ts");
      const staff = [randomUUID(), randomUUID()];
      for (const staffId of staff) {
        await query(
          `INSERT INTO staff_users (id, auth_user_id, email, active)
          VALUES ($1, $2, $3, true)`,
          [staffId, randomUUID(), `${staffId}@example.invalid`],
        );
      }
      const actors = staff.map((staffId) => ({ staffId, roles: ["agent"] }));
      const input = {
        requestId: randomUUID(),
        phone: "6123 4321",
        name: "合成客戶",
        channel: "phone",
      };
      const concurrent = await Promise.all([
        recordPrivateEnquiry(input, actors[0]),
        recordPrivateEnquiry({ ...input, phone: "+852 6123 4321" }, actors[0]),
      ]);
      assert.deepEqual(concurrent.map((result) => result.status).sort(), ["created", "replayed"]);
      assert.equal(concurrent[0].leadId, concurrent[1].leadId);
      const competing = await Promise.all([
        recordPrivateEnquiry({ ...input, requestId: randomUUID(), phone: "51231111" }, actors[0]),
        recordPrivateEnquiry(
          { ...input, requestId: randomUUID(), phone: "0085251231111", channel: "whatsapp" },
          actors[1],
        ),
      ]);
      assert.deepEqual(competing.map((result) => result.status).sort(), ["created", "other_owner"]);
      assert.deepEqual(
        competing.find((result) => result.status === "other_owner"),
        { status: "other_owner" },
      );
      assert.equal((await query("SELECT id FROM crm_leads")).length, 2);
      assert.equal((await query("SELECT id FROM crm_contacts")).length, 2);
      assert.equal(
        (await query("SELECT id FROM audit_logs WHERE action = 'lead.private.record'")).length,
        2,
      );
      for (const table of ["inquiries", "whatsapp_messages", "whatsapp_conversations"])
        assert.equal((await query(`SELECT id FROM ${table}`)).length, 0, table);
      assert.equal(
        (await query("SELECT id FROM ops_jobs WHERE job_type = 'woztell.enquiry.forward'")).length,
        0,
      );
      await assert.rejects(
        query("UPDATE crm_leads SET share_agent_id = $1", [staff[0]]),
        (error) => error.constraint === "crm_private_enquiry_provenance",
      );
      const manager = { staffId: staff[0], roles: ["manager"] };
      const board = await getShareResults("all", manager);
      assert.equal(board.rows.length, 1);
      assert.equal(board.rows[0].shareEnquiries, 0);
      assert.equal(
        board.privateRows.reduce((sum, row) => sum + row.privateEnquiries, 0),
        2,
      );

      const followLead = await recordPrivateEnquiry(
        {
          requestId: randomUUID(),
          phone: "6234 5678",
          name: "合成跟進",
          channel: "whatsapp",
        },
        actors[0],
      );
      assert.equal(followLead.status, "created");
      const leadId = followLead.leadId;
      await query(
        `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at, created_at)
         VALUES ($1, $2, 'follow_up', '舊一', now() - interval '2 days', NULL, now() - interval '3 days'),
                ($1, $2, 'follow_up', '舊二', now() - interval '1 day', NULL, now() - interval '2 days')`,
        [leadId, staff[0]],
      );
      assert.equal(
        (await getAdminDailyTasks(manager)).priority.some(
          (task) => task.kind === "follow_up" && task.leadId === leadId,
        ),
        true,
      );
      await assert.rejects(
        () => completePrivateFollowUp({ lead_id: leadId }, actors[1]),
        (error) => error.status === 403,
      );
      const completed = await Promise.all([
        completePrivateFollowUp({ lead_id: leadId }, actors[0]),
        completePrivateFollowUp({ lead_id: leadId }, actors[0]),
      ]);
      assert.ok(completed.every((result) => result.ok));
      assert.equal(
        completed.reduce((sum, result) => sum + result.completed, 0),
        2,
      );
      assert.equal(
        (await getAdminDailyTasks(manager)).priority.some((task) => task.leadId === leadId),
        false,
      );
      assert.equal(
        (
          await query(
            `SELECT id FROM crm_activities
              WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
            [leadId],
          )
        ).length,
        0,
      );
      assert.equal(
        (
          await query(
            `SELECT id FROM audit_logs
              WHERE subject_id = $1 AND action = 'lead.private.followup.complete'`,
            [leadId],
          )
        ).length,
        2,
      );

      await query(
        `INSERT INTO crm_activities (lead_id, staff_user_id, activity_type, body, due_at, completed_at, created_at)
         VALUES ($1, $2, 'follow_up', '再舊一', now() - interval '2 days', NULL, now() - interval '1 day'),
                ($1, $2, 'follow_up', '再舊二', now() - interval '3 hours', NULL, now())`,
        [leadId, staff[0]],
      );
      assert.equal(
        (await getAdminDailyTasks(manager)).priority.some(
          (task) => task.kind === "follow_up" && task.leadId === leadId,
        ),
        true,
      );
      const due = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
      due.setUTCMilliseconds(0);
      const dueIso = due.toISOString();
      await assert.rejects(
        () => reschedulePrivateFollowUp({ lead_id: leadId, due_at: dueIso }, actors[1]),
        (error) => error.status === 403,
      );
      const raced = await Promise.all([
        reschedulePrivateFollowUp({ lead_id: leadId, due_at: dueIso }, actors[0]),
        reschedulePrivateFollowUp({ lead_id: leadId, due_at: dueIso }, actors[0]),
      ]);
      assert.ok(raced.every((result) => result.ok));
      assert.deepEqual(raced.map((result) => result.alreadyScheduled).sort(), [false, true]);
      assert.equal(
        raced.reduce((sum, result) => sum + result.completed, 0),
        2,
      );
      assert.equal(raced[0].activityId, raced[1].activityId);
      assert.equal(
        (await getAdminDailyTasks(manager)).priority.some((task) => task.leadId === leadId),
        false,
      );
      const open = await query(
        `SELECT id::text AS id, due_at FROM crm_activities
          WHERE lead_id = $1 AND activity_type = 'follow_up' AND completed_at IS NULL`,
        [leadId],
      );
      assert.equal(open.length, 1);
      assert.equal(new Date(open[0].due_at).toISOString(), dueIso);
      assert.equal(open[0].id, raced[0].activityId);
      assert.equal(
        (
          await query(
            `SELECT id FROM audit_logs
              WHERE subject_id = $1 AND action = 'lead.private.followup.reschedule'`,
            [leadId],
          )
        ).length,
        1,
      );
      const row = (await getMyPrivateFollowUps(actors[0])).find((item) => item.id === leadId);
      assert.equal(row?.priority, "scheduled");
      assert.equal(row?.nextFollowUpAt, dueIso);
      for (const table of ["inquiries", "whatsapp_messages", "whatsapp_conversations"])
        assert.equal((await query(`SELECT id FROM ${table}`)).length, 0, table);
    });
  },
);
