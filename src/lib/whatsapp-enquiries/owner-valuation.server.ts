import "@tanstack/react-start/server-only";
import { randomUUID } from "node:crypto";
import { enquiryMode } from "./contracts.ts";
import { queryRows } from "../neon/db.server.ts";
import { wakeAfterCommit } from "../control-plane/job-wake.server.ts";
import {
  isOwnerValuationMessage,
  ownerValuationNote,
  parseOwnerValuationMessage,
} from "./owner-valuation.ts";

type OwnerLeadContext = {
  event_id: string;
  app_id: string;
  channel_id: string;
  member_id: string;
  origin: string;
  kind: string;
  inquiry_id: string;
  conversation_id: string;
  contact_id: string;
  inquiry_status: string;
  first_human_response_at: string | null;
  last_inbound_at: string | null;
  opted_out_whatsapp: boolean | null;
  greeting_body: string | null;
  activation_id: string | null;
  policy_id: string | null;
  message_text: string | null;
};

/**
 * A+B+C of the owner-lead rule: classify the enquiry as an owner valuation,
 * enqueue the existing `lead.staff.alert` job, and queue one free-form
 * acknowledgement inside the 24-hour service window.
 *
 * The acknowledgement reuses the channel's configured greeting body and the
 * `customer_greeting` service action, but its outbound intent carries
 * `ownerValuationAck: true` so the delivery claim does NOT require the active
 * capture snapshot (these leads routinely arrive after the provider retry lag).
 */
export async function maybeHandleOwnerValuation(
  eventId: string,
  query = queryRows,
  options: { mode?: ReturnType<typeof enquiryMode>; env?: NodeJS.ProcessEnv; force?: boolean } = {},
) {
  const mode = options.mode ?? enquiryMode();
  if (mode !== "active") return { handled: false, reason: "mode_inactive" };
  const env = options.env ?? process.env;
  if (!options.force && (env.VERCEL_ENV !== "production" || env.WOZTELL_ENABLED !== "true"))
    return { handled: false, reason: "effects_disabled" };

  const [context] = await query<OwnerLeadContext>(
    `SELECT e.id AS event_id,e.app_id,e.channel_id,e.member_id,e.origin,e.kind,
  i.id AS inquiry_id,i.conversation_id,i.crm_contact_id AS contact_id,i.status AS inquiry_status,
  i.first_human_response_at,i.intent,
  w.last_inbound_at,c.opted_out_whatsapp,cfg.body AS greeting_body,
  g.id AS activation_id,g.policy_id,m.text AS message_text
 FROM whatsapp_enquiry_events e
 JOIN whatsapp_messages m ON m.id=e.message_id
 JOIN inquiries i ON i.id=e.inquiry_id
 JOIN whatsapp_conversations w ON w.id=i.conversation_id
 JOIN crm_contacts c ON c.id=i.crm_contact_id
 LEFT JOIN whatsapp_customer_greetings cfg ON cfg.app_id=e.app_id AND cfg.channel_id=e.channel_id
 LEFT JOIN LATERAL (
   SELECT id,policy_id FROM whatsapp_enquiry_activations
   WHERE ended_at IS NULL ORDER BY cutover_at DESC LIMIT 1
 ) g ON true
 WHERE e.id=$1::uuid AND e.origin='live_webhook' AND e.kind='customer_message'`,
    [eventId],
  );
  if (!context) return { handled: false, reason: "event_missing" };
  if (!isOwnerValuationMessage(context.message_text))
    return { handled: false, reason: "not_owner_valuation" };

  const fields = parseOwnerValuationMessage(context.message_text)!;
  const note = ownerValuationNote(fields);

  const [lead] = await query<{ lead_id: string | null }>(
    `WITH target AS (
   SELECT COALESCE(i.crm_lead_id,(
     SELECT l.id FROM crm_leads l WHERE l.contact_id=i.crm_contact_id
     ORDER BY l.created_at DESC LIMIT 1
   )) AS id FROM inquiries i WHERE i.id=$1::uuid
 )
 UPDATE crm_leads l SET intent='owner_valuation',note=$2,updated_at=now()
 FROM target t WHERE l.id=t.id RETURNING l.id AS lead_id`,
    [context.inquiry_id, note],
  );
  await query(`UPDATE inquiries SET intent='owner_valuation',updated_at=now() WHERE id=$1::uuid`, [
    context.inquiry_id,
  ]);
  let alerted = false;
  if (lead?.lead_id) {
    const jobs = await query<{ id: string }>(
      `INSERT INTO ops_jobs(job_type,payload_version,payload,status,max_attempts,run_after,idempotency_key)
   SELECT 'lead.staff.alert',1,jsonb_build_object('leadId',$1::text),'queued',3,now(),'lead-alert:'||$1::text
   ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [lead.lead_id],
    );
    alerted = jobs.length > 0;
    if (alerted) wakeAfterCommit("service");
  }

  let acknowledged = false;
  const withinWindow =
    context.last_inbound_at &&
    new Date(context.last_inbound_at).getTime() >= Date.now() - 86_400_000;
  const eligible =
    Boolean(context.greeting_body) &&
    Boolean(context.activation_id && context.policy_id) &&
    withinWindow &&
    !context.first_human_response_at &&
    !["closed", "resolved", "spam"].includes(context.inquiry_status) &&
    context.opted_out_whatsapp === false;
  if (eligible) {
    const intentId = randomUUID();
    const messageId = randomUUID();
    await query(
      `INSERT INTO whatsapp_service_actions(inquiry_id,purpose,due_at,policy_id,activation_id)
   SELECT $1::uuid,'customer_greeting',now(),$2::uuid,$3::uuid
   WHERE NOT EXISTS(SELECT 1 FROM whatsapp_service_actions WHERE inquiry_id=$1::uuid AND purpose='customer_greeting')
   ON CONFLICT (inquiry_id) WHERE purpose='customer_greeting' DO NOTHING`,
      [context.inquiry_id, context.policy_id, context.activation_id],
    );
    const queued = await query<{ intent_id: string }>(
      `WITH ctx AS (
     SELECT $2::uuid AS inquiry_id,$3::uuid AS conversation_id,$4::uuid AS contact_id,
       $5::text AS app_id,$6::text AS channel_id,$7::text AS member_id,$8::text AS body
   ), act AS (
     SELECT a.id FROM whatsapp_service_actions a JOIN ctx ON a.inquiry_id=ctx.inquiry_id
       WHERE a.purpose='customer_greeting' AND a.outbound_intent_id IS NULL LIMIT 1
   ), payload AS (
     SELECT a.id AS action_id,ctx.*,
       jsonb_build_object('text',ctx.body,'enquiryId',ctx.inquiry_id,'servicePurpose','customer_greeting',
         'appId',ctx.app_id,'channelId',ctx.channel_id,'memberId',ctx.member_id,'ownerValuationAck',true) AS data
     FROM act a CROSS JOIN ctx
   ), intent AS (
     INSERT INTO whatsapp_outbound_intents(id,conversation_id,actor_type,service_action_id,kind,payload,payload_hash,message_id)
     SELECT $1::uuid,conversation_id,'service',action_id,'text',data,
       encode(sha256(convert_to(data::text,'UTF8')),'hex'),$9::uuid FROM payload RETURNING *
   ), transcript AS (
     INSERT INTO whatsapp_messages(id,conversation_id,contact_id,direction,message_type,text,status,woztell_member_id,channel_id,payload)
     SELECT $9::uuid,p.conversation_id,p.contact_id,'outbound','TEXT',p.body,'queued',p.member_id,p.channel_id,
       jsonb_build_object('actorType','service','serviceActionId',p.action_id,'ownerValuationAck',true)
     FROM intent o JOIN payload p ON p.conversation_id=o.conversation_id
   ), linked AS (
     UPDATE whatsapp_service_actions a SET outbound_intent_id=(SELECT id FROM intent),state='queued',updated_at=now()
     FROM payload p WHERE a.id=p.action_id RETURNING a.id
   ), job AS (
     INSERT INTO ops_jobs(job_type,payload_version,payload,status,max_attempts,run_after,idempotency_key)
     SELECT 'woztell.reply.deliver',2,jsonb_build_object('actionId',(SELECT service_action_id FROM intent)),
       'queued',3,now(),'wa.service.reply:'||(SELECT id FROM intent) FROM intent
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
   ) SELECT (SELECT id FROM intent) AS intent_id`,
      [
        intentId,
        context.inquiry_id,
        context.conversation_id,
        context.contact_id,
        context.app_id,
        context.channel_id,
        context.member_id,
        context.greeting_body,
        messageId,
      ],
    );
    acknowledged = Boolean(queued[0]?.intent_id);
    if (acknowledged) wakeAfterCommit("service");
  }
  return { handled: true, alerted, acknowledged, fields };
}
