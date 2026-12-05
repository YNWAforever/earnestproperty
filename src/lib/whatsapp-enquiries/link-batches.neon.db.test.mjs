import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { onDbTarget } from "../../../scripts/acceptance/owned-postgres-test.mjs";
import { MIGRATION_VERSIONS } from "../control-plane/migration-versions.js";
import { applyMigrations, isolatedDatabase } from "../../../scripts/acceptance/migrated-schema.mjs";
import {
  previewWhatsappLinkBatch,
  commitWhatsappLinkChunk,
  getWhatsappLinkBatchResult,
} from "../neon/whatsapp-link-batches.server.ts";

// The on-demand Neon run keeps its ASTRA_TEST_DATABASE_URL contract.
const neonRun = { urlVar: "ASTRA_TEST_DATABASE_URL" };
// Owned Docker Postgres by default (a fresh database in the container, two clients on separate
// pooled connections); ASTRA_TEST_DATABASE_URL (behind the disposable guard) for an explicit Neon
// run with two HTTP clients. In CI a missing database fails instead of skipping. The isolated
// schema is built from every real migration, in order.
test(
  "real database batch 50+10 recovery and independent-connection placement race",
  onDbTarget(async (target, t) => {
    const { sql: primary, pool, end } = await isolatedDatabase(target);
    const schema = "wa_batch_" + randomUUID().replaceAll("-", "");
    const secondary = target.owned
      ? (await import("../../../scripts/acceptance/owned-postgres-test.mjs")).ownedNeonSql(pool)
      : (await import("@neondatabase/serverless")).neon(target.url);
    const queryFor =
      (db) =>
      async (statement, params = []) => {
        const results = await db.transaction((tx) => [
          tx.query("SELECT set_config('search_path',$1,true)", [schema]),
          tx.query(statement, params),
        ]);
        return results[1];
      };
    const query = queryFor(primary);
    const secondQuery = queryFor(secondary);
    const adminId = randomUUID();
    const managerId = randomUUID();
    const agentId = randomUUID();
    const propertyId = randomUUID();
    const admin = { staffId: adminId, roles: ["admin"] };
    const manager = { staffId: managerId, roles: ["manager"] };
    const makeRow = (value) => ({
      rowKey: randomUUID(),
      placementId: "website:test-" + value,
      input: {
        placementSource: "website",
        entryPointType: "sales",
        publicListingNo: "SYNTHETIC-1",
        propertyId,
        dealType: "sale",
        requestedStaffId: agentId,
        placementVerified: true,
        enabled: true,
      },
    });
    const previousChannel = process.env.EP_WA_COMPANY_CHANNEL_ID;
    process.env.EP_WA_COMPANY_CHANNEL_ID = "synthetic-company";
    let schemaCreated = false;
    try {
      await primary.query("CREATE SCHEMA " + schema);
      schemaCreated = true;
      await applyMigrations(primary, schema, MIGRATION_VERSIONS);
      await query(
        "INSERT INTO staff_users(id,active,name_zh,name_en) VALUES($1,true,'Admin',null),($2,true,'Manager',null),($3,true,'Agent',null)",
        [adminId, managerId, agentId],
      );
      await query(
        "INSERT INTO staff_roles(staff_user_id,role) VALUES($1,'admin'),($2,'manager'),($3,'agent')",
        [adminId, managerId, agentId],
      );
      await query(
        "INSERT INTO whatsapp_staff_channels(staff_id,channel_id,inbox_user_id,folder_id,routing_node_id,eligible,retired_at,verified_at,verification_ref) VALUES($1,'synthetic-company','synthetic-inbox-user','synthetic-folder','synthetic-node',true,null,now(),'synthetic')",
        [agentId],
      );
      // The real public-identity trigger makes listing SYNTHETIC-1 its own public group.
      await query(
        "INSERT INTO properties(id,listing_no,title_zh,deal_type,district_slug,status,source_updated_at,last_seen_at,updated_at,created_at) VALUES($1,'SYNTHETIC-1','Synthetic','sale','synthetic','active',now(),now(),now(),now())",
        [propertyId],
      );
      assert.deepEqual(
        await query("SELECT public_listing_no FROM property_public_members WHERE property_id=$1", [
          propertyId,
        ]),
        [{ public_listing_no: "SYNTHETIC-1" }],
      );

      const rows = Array.from({ length: 60 }, (_, index) => makeRow(index));
      const batchId = randomUUID();
      const preview = await previewWhatsappLinkBatch({ batchId, rows }, admin, query);
      assert.deepEqual(preview.counts, { create: 60, reuse: 0, blocked: 0 });
      const firstChunkId = randomUUID();
      const firstStart = performance.now();
      const first = await commitWhatsappLinkChunk(
        {
          batchId,
          chunkId: firstChunkId,
          previewToken: preview.previewToken,
          rows: rows.slice(0, 50),
        },
        admin,
        query,
      );
      t.diagnostic(
        (target.owned ? "owned Postgres" : "real Neon") +
          " 50-row chunk " +
          Math.round(performance.now() - firstStart) +
          " ms",
      );
      assert.equal(first.state, "committed");
      assert.equal(first.rows.length, 50);
      const replay = await commitWhatsappLinkChunk(
        {
          batchId,
          chunkId: firstChunkId,
          previewToken: preview.previewToken,
          rows: rows.slice(0, 50),
        },
        admin,
        secondQuery,
      );
      assert.deepEqual(replay, first);
      const second = await commitWhatsappLinkChunk(
        {
          batchId,
          chunkId: randomUUID(),
          previewToken: preview.previewToken,
          rows: rows.slice(50),
        },
        admin,
        secondQuery,
      );
      assert.equal(second.state, "committed");
      assert.equal(second.rows.length, 10);
      assert.equal((await query("SELECT count(*)::int n FROM whatsapp_tracking_links"))[0].n, 60);
      assert.equal((await getWhatsappLinkBatchResult(batchId, admin, query)).operations.length, 2);

      const rival = makeRow("race");
      const rivalCopy = { ...rival, rowKey: randomUUID() };
      const rivalA = await previewWhatsappLinkBatch(
        { batchId: randomUUID(), rows: [rival] },
        admin,
        query,
      );
      const rivalB = await previewWhatsappLinkBatch(
        { batchId: randomUUID(), rows: [rivalCopy] },
        manager,
        secondQuery,
      );
      const [a, b] = await Promise.all([
        commitWhatsappLinkChunk(
          {
            batchId: rivalA.batchId,
            chunkId: randomUUID(),
            previewToken: rivalA.previewToken,
            rows: [rival],
          },
          admin,
          query,
        ),
        commitWhatsappLinkChunk(
          {
            batchId: rivalB.batchId,
            chunkId: randomUUID(),
            previewToken: rivalB.previewToken,
            rows: [rivalCopy],
          },
          manager,
          secondQuery,
        ),
      ]);
      assert.equal(a.state, "committed");
      assert.equal(b.state, "committed");
      assert.deepEqual([a.rows[0].outcome, b.rows[0].outcome].sort(), ["created", "reused"]);
      assert.equal(a.rows[0].linkId, b.rows[0].linkId);
      assert.equal((await query("SELECT count(*)::int n FROM whatsapp_tracking_links"))[0].n, 61);
    } finally {
      if (previousChannel === undefined) delete process.env.EP_WA_COMPANY_CHANNEL_ID;
      else process.env.EP_WA_COMPANY_CHANNEL_ID = previousChannel;
      try {
        if (schemaCreated) await primary.query("DROP SCHEMA " + schema + " CASCADE");
      } finally {
        await end();
      }
    }
  }, neonRun),
);

test(
  "multi-channel registry: the chosen channel owns the link version",
  onDbTarget(async (target) => {
    const { sql: primary, end } = await isolatedDatabase(target);
    const schema = "wa_chan_" + randomUUID().replaceAll("-", "");
    const queryFor =
      (db) =>
      async (statement, params = []) => {
        const results = await db.transaction((tx) => [
          tx.query("SELECT set_config('search_path',$1,true)", [schema]),
          tx.query(statement, params),
        ]);
        return results[1];
      };
    const query = queryFor(primary);
    const adminId = randomUUID();
    const admin = { staffId: adminId, roles: ["admin"] };
    const previous = {
      multi: process.env.EP_WA_MULTI_CHANNEL_ENABLED,
      channel: process.env.EP_WA_COMPANY_CHANNEL_ID,
    };
    let schemaCreated = false;
    try {
      await primary.query("CREATE SCHEMA " + schema);
      schemaCreated = true;
      await applyMigrations(primary, schema, MIGRATION_VERSIONS);
      await query(
        "INSERT INTO staff_users(id,active,name_zh,name_en) VALUES($1,true,'Admin',null)",
        [adminId],
      );
      await query("INSERT INTO staff_roles(staff_user_id,role) VALUES($1,'admin')", [adminId]);
      // The migration seeds the production channels; this test owns an isolated synthetic registry.
      await query("DELETE FROM whatsapp_channels");
      await query(
        `INSERT INTO whatsapp_channels(channel_id,app_id,label,enabled,is_primary,is_link_default,sort_order)
         VALUES('synthetic-company','synthetic-app','Company',true,true,false,0),
               ('synthetic-sam','synthetic-app','Sam',true,false,true,1),
               ('synthetic-off','synthetic-app','Off',false,false,false,2)`,
      );
      process.env.EP_WA_COMPANY_CHANNEL_ID = "synthetic-company";
      process.env.EP_WA_MULTI_CHANNEL_ENABLED = "true";
      // A registered card channel reuses the primary channel's verified copy recipient for
      // forwarding eligibility; a disabled or unknown channel never does.
      const copyStaffId = "64d5a2d6-e602-4760-9709-63b0414f6a83";
      await query(
        "INSERT INTO staff_users(id,active,name_zh,name_en,phone,whatsapp) VALUES($1,true,'Copy',null,'85291110000','85291110000') ON CONFLICT(id) DO NOTHING",
        [copyStaffId],
      );
      await query("DELETE FROM enquiry_notification_recipients WHERE recipient_key='copy'");
      await query(
        `INSERT INTO enquiry_notification_recipients
           (recipient_key,kind,staff_id,phone,channel_id,destination_reference,enabled,verified_at,verification_ref,permission_granted,permission_ref,enabled_since)
         VALUES('copy','copy',$1,'85291110000','synthetic-company','85291110000',true,now(),'provider-proof','true','permission',now())`,
        [copyStaffId],
      );
      const [eligibility] = await query(
        `SELECT enquiry_forwarding_is_enabled('synthetic-company') AS primary_ok,
                enquiry_forwarding_is_enabled('synthetic-sam') AS card_ok,
                enquiry_forwarding_is_enabled('synthetic-off') AS off_ok,
                enquiry_forwarding_is_enabled('synthetic-missing') AS unknown_ok`,
      );
      assert.deepEqual(eligibility, {
        primary_ok: true,
        card_ok: true,
        off_ok: false,
        unknown_ok: false,
      });
      const makeRow = () => ({
        rowKey: randomUUID(),
        placementId: "LP-7788",
        input: {
          placementSource: "propertyhk",
          entryPointType: "reception",
          externalListingId: "LP-7788",
          placementVerified: true,
          enabled: true,
        },
      });
      const chosen = makeRow();
      const preview = await previewWhatsappLinkBatch(
        { batchId: randomUUID(), channelId: "synthetic-sam", rows: [chosen] },
        admin,
        query,
      );
      assert.equal(preview.rows[0].decision, "create");
      const committed = await commitWhatsappLinkChunk(
        {
          batchId: preview.batchId,
          chunkId: randomUUID(),
          previewToken: preview.previewToken,
          channelId: "synthetic-sam",
          rows: [chosen],
        },
        admin,
        query,
      );
      assert.equal(committed.state, "committed");
      assert.equal(committed.rows[0].outcome, "created");
      const [version] = await query(
        `SELECT v.channel_id,v.placement_source FROM whatsapp_tracking_link_versions v
           JOIN whatsapp_tracking_links l ON l.id=v.link_id AND l.current_version=v.version`,
      );
      assert.equal(version.channel_id, "synthetic-sam");
      assert.equal(version.placement_source, "propertyhk");
      // Without an explicit channel the link-default channel wins.
      const fallback = makeRow();
      const fallbackPreview = await previewWhatsappLinkBatch(
        { batchId: randomUUID(), rows: [fallback] },
        admin,
        query,
      );
      const fallbackCommit = await commitWhatsappLinkChunk(
        {
          batchId: fallbackPreview.batchId,
          chunkId: randomUUID(),
          previewToken: fallbackPreview.previewToken,
          rows: [fallback],
        },
        admin,
        query,
      );
      assert.equal(fallbackCommit.state, "committed");
      const channels = await query(
        "SELECT DISTINCT channel_id FROM whatsapp_tracking_link_versions ORDER BY 1",
      );
      assert.deepEqual(
        channels.map((row) => row.channel_id),
        ["synthetic-sam"],
      );
      // A disabled (or unknown) channel never receives a link.
      await assert.rejects(
        previewWhatsappLinkBatch(
          { batchId: randomUUID(), channelId: "synthetic-off", rows: [makeRow()] },
          admin,
          query,
        ),
        /WA_LINK_CHANNEL_UNAVAILABLE/,
      );
      await assert.rejects(
        previewWhatsappLinkBatch(
          { batchId: randomUUID(), channelId: "synthetic-missing", rows: [makeRow()] },
          admin,
          query,
        ),
        /WA_LINK_CHANNEL_UNAVAILABLE/,
      );
    } finally {
      if (previous.multi === undefined) delete process.env.EP_WA_MULTI_CHANNEL_ENABLED;
      else process.env.EP_WA_MULTI_CHANNEL_ENABLED = previous.multi;
      if (previous.channel === undefined) delete process.env.EP_WA_COMPANY_CHANNEL_ID;
      else process.env.EP_WA_COMPANY_CHANNEL_ID = previous.channel;
      try {
        if (schemaCreated) await primary.query("DROP SCHEMA " + schema + " CASCADE");
      } finally {
        await end();
      }
    }
  }, neonRun),
);
