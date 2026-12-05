import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { onDbTarget } from "../../../scripts/acceptance/owned-postgres-test.mjs";
import {
  applyMigrations,
  isolatedDatabase,
  migrationsAfter,
  migrationsBefore,
} from "../../../scripts/acceptance/migrated-schema.mjs";
import { maybeHandleOwnerValuation } from "./owner-valuation.server.ts";

const SERVICE = "20260912150000_whatsapp_service_workflow.sql";
const LEAD = `你好，我想查詢物業估價及放盤建議。
地區：青山公路
實用面積：675’
樓層/景觀：20/F
打算放售或放租：放租
方便聯絡時間：after 1200
來源：homepage-owner-valuation`;

test(
  "owner valuation lead classifies, alerts staff and queues one acknowledgement",
  onDbTarget(async (target, t) => {
    const { sql: db, end } = await isolatedDatabase(target),
      schema = "wa_owner_" + randomUUID().replaceAll("-", "");
    const tx = async (statements) =>
      (
        await db.transaction((q) => [
          q.query("SELECT set_config('search_path',$1,true)", [schema]),
          ...statements.map((s) => q.query(s.statement, s.params ?? [])),
        ])
      ).slice(1);
    const query = async (statement, params = []) => (await tx([{ statement, params }]))[0];
    const contact = randomUUID(),
      conversation = randomUUID(),
      message = randomUUID(),
      inquiry = randomUUID(),
      event = randomUUID(),
      lead = randomUUID(),
      policy = randomUUID(),
      activation = randomUUID(),
      admin = randomUUID();
    try {
      await db.query(`CREATE SCHEMA ${schema}`);
      await applyMigrations(db, schema, [
        ...migrationsBefore(SERVICE),
        SERVICE,
        ...migrationsAfter(SERVICE),
      ]);
      await query("INSERT INTO crm_contacts(id,phone,normalized_phone) VALUES($1,$2,$2)", [
        contact,
        "85290001111",
      ]);
      await query(
        "INSERT INTO whatsapp_conversations(id,contact_id,channel_id,woztell_member_id,last_inbound_at) VALUES($1,$2,'fixture','synthetic',now())",
        [conversation, contact],
      );
      await query(
        "INSERT INTO whatsapp_messages(id,conversation_id,contact_id,direction,message_type,text,external_message_id,channel_id,woztell_member_id) VALUES($1,$2,$3,'inbound','TEXT',$4,$5,'fixture','synthetic')",
        [message, conversation, contact, LEAD, "ext-owner-1"],
      );
      await query(
        "INSERT INTO inquiries(id,source,status,conversation_id,crm_contact_id,intake_message_id,association_review,created_at) VALUES($1,'whatsapp','new',$2,$3,$4,true,now())",
        [inquiry, conversation, contact, message],
      );
      await query(
        "INSERT INTO crm_leads(id,contact_id,source,intent,created_at) VALUES($1,$2,'whatsapp','unknown',now())",
        [lead, contact],
      );
      await query(
        "INSERT INTO whatsapp_enquiry_events(id,dedupe_key,origin,app_id,channel_id,member_id,external_message_id,message_id,kind,occurred_at,received_at,timing,identity_quality,evidence,capture_mode,effects_eligible,inquiry_id) VALUES($1,$2,'live_webhook','fixture-app','fixture','synthetic',$3,$4,'customer_message',now(),now(),'fresh','provider_id','{}'::jsonb,'observe',false,$5)",
        [event, "a".repeat(64), "ext-owner-1", message, inquiry],
      );
      await query(
        "INSERT INTO whatsapp_customer_greetings(app_id,channel_id,sender_phone,body) VALUES('fixture-app','fixture','85290000000',$1)",
        ["收到你嘅估價查詢，同事會盡快聯絡你。"],
      );
      await query("INSERT INTO staff_users(id) VALUES($1)", [admin]);
      await query(
        "INSERT INTO whatsapp_service_policies(id,version,status,effective_at,rules,copy_version,approved_by) VALUES($1,1,'approved',now(),$2::jsonb,'fixture-copy',$3)",
        [policy, JSON.stringify({ freshnessSeconds: 3600 }), admin],
      );
      await query(
        "INSERT INTO whatsapp_enquiry_activations(id,mode,policy_id,cutover_at,created_by) VALUES($1,'active',$2,now()-interval '1 hour',$3)",
        [activation, policy, admin],
      );

      const result = await maybeHandleOwnerValuation(event, query, {
        force: true,
        mode: "active",
      });
      assert.equal(result.handled, true);
      assert.equal(result.alerted, true);
      assert.equal(result.acknowledged, true);

      const [savedLead] = await query("SELECT intent,note FROM crm_leads WHERE id=$1", [lead]);
      assert.equal(savedLead.intent, "owner_valuation");
      assert.match(String(savedLead.note), /青山公路/);
      assert.match(String(savedLead.note), /放租/);
      const [savedInquiry] = await query("SELECT intent FROM inquiries WHERE id=$1", [inquiry]);
      assert.equal(savedInquiry.intent, "owner_valuation");

      const alerts = await query(
        "SELECT id FROM ops_jobs WHERE job_type='lead.staff.alert' AND idempotency_key=$1",
        [`lead-alert:${lead}`],
      );
      assert.equal(alerts.length, 1);

      const [action] = await query(
        "SELECT id,state,purpose,outbound_intent_id FROM whatsapp_service_actions WHERE inquiry_id=$1",
        [inquiry],
      );
      assert.equal(action.purpose, "customer_greeting");
      assert.equal(action.state, "queued");
      const [intent] = await query(
        "SELECT payload,kind,actor_type FROM whatsapp_outbound_intents WHERE id=$1",
        [action.outbound_intent_id],
      );
      assert.equal(intent.kind, "text");
      assert.equal(intent.actor_type, "service");
      assert.equal(intent.payload.ownerValuationAck, true);
      assert.match(String(intent.payload.text), /估價查詢/);
      const replyJobs = await query(
        "SELECT id FROM ops_jobs WHERE job_type='woztell.reply.deliver' AND payload->>'actionId'=$1",
        [action.id],
      );
      assert.equal(replyJobs.length, 1);
      const transcripts = await query(
        "SELECT status,text FROM whatsapp_messages WHERE conversation_id=$1 AND direction='outbound'",
        [conversation],
      );
      assert.equal(transcripts.length, 1);
      assert.equal(transcripts[0].status, "queued");

      // A retry of the same observation must not duplicate the alert, action or reply job.
      const again = await maybeHandleOwnerValuation(event, query, { force: true, mode: "active" });
      assert.equal(again.handled, true);
      assert.equal(
        (await query("SELECT id FROM ops_jobs WHERE job_type='lead.staff.alert'")).length,
        1,
      );
      assert.equal(
        (await query("SELECT id FROM whatsapp_service_actions WHERE inquiry_id=$1", [inquiry]))
          .length,
        1,
      );
      assert.equal(
        (await query("SELECT id FROM ops_jobs WHERE job_type='woztell.reply.deliver'")).length,
        1,
      );
    } finally {
      await end?.();
    }
  }),
);
