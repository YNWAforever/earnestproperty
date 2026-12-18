/**
 * One definition of "this conversation is waiting for a human reply".
 *
 * Auto greetings and service messages never set `first_human_response_at`, so an
 * outbound bot message must not clear an active enquiry. When there is no active
 * WhatsApp enquiry (legacy/no-link rows), fall back to who spoke last.
 */
export function conversationAwaitingHumanReplySql(w = "w"): string {
  return `CASE
    WHEN EXISTS(SELECT 1 FROM inquiries active_i
      WHERE active_i.conversation_id=${w}.id AND active_i.source='whatsapp'
        AND active_i.status NOT IN ('closed','resolved','spam'))
    THEN EXISTS(SELECT 1 FROM inquiries awaiting_i
      WHERE awaiting_i.conversation_id=${w}.id AND awaiting_i.source='whatsapp'
        AND awaiting_i.status NOT IN ('closed','resolved','spam')
        AND awaiting_i.first_human_response_at IS NULL)
    ELSE COALESCE((SELECT latest_m.direction::text='inbound'
      FROM whatsapp_messages latest_m WHERE latest_m.conversation_id=${w}.id
      ORDER BY latest_m.created_at DESC, latest_m.id DESC LIMIT 1), false)
  END`;
}

/** The time the customer started waiting; falls back to the latest inbound message for older rows. */
export function conversationWaitingSinceSql(w = "w"): string {
  return `COALESCE(${w}.last_inbound_at, (SELECT max(inbound_m.created_at)
    FROM whatsapp_messages inbound_m
    WHERE inbound_m.conversation_id=${w}.id AND inbound_m.direction='inbound'))`;
}

/** Internal test contacts stay visible in CRM cleanup lists but never inflate actionable work. */
export function internalTestConversationSql(w = "w"): string {
  return `COALESCE((SELECT (
      COALESCE(test_c.source='manual_test', false)
      OR COALESCE(test_c.name LIKE '[內部測試]%', false)
      OR COALESCE('internal-test' = ANY(test_c.tags), false)
    ) FROM crm_contacts test_c WHERE test_c.id=${w}.contact_id), false)`;
}

/** Shared validity conditions for a notification a staff member can still acknowledge/act on. */
export function actionableHandoffConditionsSql(input: {
  w?: string;
  n?: string;
  i?: string;
  onlyPending?: boolean;
}): string {
  const w = input.w ?? "handoff_w";
  const n = input.n ?? "handoff_n";
  const i = input.i ?? "handoff_i";
  const pending = input.onlyPending === false ? "" : `AND ${n}.work_state = 'pending'`;
  return `${n}.purpose = 'action_required'
    AND ${n}.acknowledgement_required
    ${pending}
    AND ${i}.status NOT IN ('closed','resolved','spam')
    AND NOT COALESCE(${i}.association_review, false)
    AND ${i}.first_human_response_at IS NULL
    AND ${n}.assignment_version = ${w}.assignment_version
    AND ${w}.confirmed_staff_id = ${n}.recipient_staff_id
    AND ${w}.assigned_agent_id = ${n}.recipient_staff_id
    AND EXISTS(SELECT 1 FROM whatsapp_enquiry_activations handoff_a
      WHERE handoff_a.id = ${n}.activation_generation AND handoff_a.ended_at IS NULL)
    AND EXISTS(SELECT 1 FROM whatsapp_staff_channels handoff_m
      WHERE handoff_m.staff_id = ${n}.recipient_staff_id
        AND handoff_m.channel_id = ${w}.channel_id
        AND handoff_m.eligible AND handoff_m.retired_at IS NULL)`;
}

/** Latest current handoff state for the signed-in staff member, for badges and the 待接手 filter. */
export function myHandoffStateSql(w: string, ownExpr: string): string {
  return `(SELECT handoff_n.work_state
    FROM staff_notification_intents handoff_n
    JOIN inquiries handoff_i ON handoff_i.id = handoff_n.inquiry_id
    JOIN whatsapp_conversations handoff_w ON handoff_w.id = handoff_n.conversation_id
    WHERE handoff_n.conversation_id = ${w}.id
      AND handoff_n.recipient_staff_id = ${ownExpr}::uuid
      AND ${actionableHandoffConditionsSql({ w: "handoff_w", n: "handoff_n", i: "handoff_i", onlyPending: false })}
      AND handoff_n.work_state IN ('pending','acknowledged')
    ORDER BY CASE WHEN handoff_n.work_state = 'pending' THEN 0 ELSE 1 END,
      handoff_n.created_at DESC, handoff_n.id DESC
    LIMIT 1)`;
}

/** End of today in Hong Kong, as a timestamptz (exclusive). */
export function todayFollowupCutoffSql(): string {
  return `((date_trunc('day', now() AT TIME ZONE 'Asia/Hong_Kong') + interval '1 day') AT TIME ZONE 'Asia/Hong_Kong')`;
}
/** Active private follow-up that is still newer than the customer's latest message. */
export function activePrivateAcknowledgementSql(w = "w"): string {
  return `EXISTS(SELECT 1 FROM conversation_work_acknowledgements ack
    WHERE ack.conversation_id=${w}.id AND ack.undone_at IS NULL
      AND ack.acknowledged_at >= COALESCE(${conversationWaitingSinceSql(w)}, '-infinity'::timestamptz))`;
}

/** Awaiting a human reply and not covered by a current private follow-up. */
export function actionableAwaitingHumanReplySql(w = "w"): string {
  return `(${conversationAwaitingHumanReplySql(w)} AND NOT ${activePrivateAcknowledgementSql(w)})`;
}
