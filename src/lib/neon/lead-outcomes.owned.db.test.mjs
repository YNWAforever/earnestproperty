import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import {
  mockOwnedServerDb,
  withOwnedPostgres,
} from "../../../scripts/acceptance/owned-postgres-test.mjs";

test(
  "two simultaneous Sales viewing requests on owned Postgres create exactly one record",
  { timeout: 300000 },
  async () => {
    const previousWake = process.env.OPS_WAKE_URL;
    process.env.OPS_WAKE_URL = "";
    try {
      await withOwnedPostgres(async ({ query, transaction }) => {
        await mockOwnedServerDb(mock, query, transaction);
        const server = await import("./admin-data.server.ts");
        const salesId = randomUUID();
        const leadId = randomUUID();
        await query(
          `INSERT INTO staff_users (id, auth_user_id, email, name_zh, active)
           VALUES ($1, $2, $3, '合成銷售', true)`,
          [salesId, randomUUID(), `lead-outcome-${salesId}@example.invalid`],
        );
        await query(
          `INSERT INTO crm_leads (id, stage, intent, assigned_agent_id, share_agent_id)
           VALUES ($1, 'new', 'buyer', $2, $2)`,
          [leadId, salesId],
        );
        const actor = {
          staffId: salesId,
          authUserId: "lead-outcome-owned-test",
          email: null,
          name: null,
          roles: ["agent"],
          bootstrap: false,
        };

        const results = await Promise.all([
          server.recordAdminLeadViewing({ lead_id: leadId }, actor),
          server.recordAdminLeadViewing({ lead_id: leadId }, actor),
        ]);
        for (const result of results) assert.equal(result.ok, true);
        assert.deepEqual(results.map((result) => result.alreadyRecorded).sort(), [false, true]);
        assert.equal(results[0].id, results[1].id);

        const rows = await query(
          `SELECT id, activity_type, staff_user_id, contact_id, body
             FROM crm_activities WHERE lead_id = $1`,
          [leadId],
        );
        assert.equal(rows.length, 1);
        assert.equal(rows[0].id, results[0].id);
        assert.equal(rows[0].activity_type, "viewing");
        assert.equal(rows[0].staff_user_id, salesId);
        assert.equal(rows[0].contact_id, null);
        assert.equal(rows[0].body, "已約睇樓");
        const audit = await query(
          `SELECT count(*)::int AS n FROM audit_logs
            WHERE action = 'lead.viewing.record' AND subject_id = $1`,
          [leadId],
        );
        assert.equal(audit[0].n, 1);
        const lead = await query(
          `SELECT stage::text AS stage, assigned_agent_id, share_agent_id
             FROM crm_leads WHERE id = $1`,
          [leadId],
        );
        assert.deepEqual(lead[0], {
          stage: "new",
          assigned_agent_id: salesId,
          share_agent_id: salesId,
        });
      });
    } finally {
      process.env.OPS_WAKE_URL = previousWake;
    }
  },
);
