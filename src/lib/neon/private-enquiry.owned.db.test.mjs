import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  mockOwnedServerDb,
  withOwnedPostgres,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";

test(
  "concurrent private submissions create one assigned lead, including cross-agent retries",
  { timeout: 300000 },
  async () => {
    await withOwnedPostgres(async ({ query, transaction }) => {
      await mockOwnedServerDb(mock, query, transaction);
      const { recordPrivateEnquiry, getShareResults } = await import("./admin-data.server.ts");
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
    });
  },
);
