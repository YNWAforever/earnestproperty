import "@tanstack/react-start/server-only";
import { queryRows, transactionRows } from "./db.server.ts";
import type { StaffAccess } from "./auth.server.ts";
import type { WhatsappChannel } from "../whatsapp-enquiries/channels.ts";
import { multiChannelEnabled, usableWaPhone } from "../whatsapp-enquiries/channels.ts";

const columns =
  "channel_id,app_id,label,wa_phone,manager_staff_id,enabled,is_primary,is_link_default,service_automation,sort_order";

function channelFrom(row: Record<string, unknown>): WhatsappChannel {
  return {
    channelId: String(row.channel_id),
    appId: String(row.app_id),
    label: String(row.label),
    waPhone: row.wa_phone ? String(row.wa_phone) : null,
    managerStaffId: row.manager_staff_id ? String(row.manager_staff_id) : null,
    enabled: row.enabled === true,
    isPrimary: row.is_primary === true,
    isLinkDefault: row.is_link_default === true,
    serviceAutomation: row.service_automation === true,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

let availability: boolean | null = null;

/** The channel registry arrives with migration 20261205100000; before it applies, fall back to env. */
export async function channelsTableAvailable(query = queryRows) {
  if (availability !== null) return availability;
  const [row] = await query(
    // Schema-qualified name would miss the isolated-schema test harness; resolve via search_path.
    "SELECT to_regclass('whatsapp_channels') IS NOT NULL AS available",
  );
  availability = row?.available === true;
  return availability;
}

export async function listWhatsappChannels(query = queryRows): Promise<WhatsappChannel[]> {
  if (!(await channelsTableAvailable(query))) return [];
  return (await query(`SELECT ${columns} FROM whatsapp_channels ORDER BY sort_order,label`)).map(
    (row) => channelFrom(row as Record<string, unknown>),
  );
}

export async function whatsappChannelById(
  channelId: string,
  query = queryRows,
): Promise<WhatsappChannel | null> {
  if (!(await channelsTableAvailable(query))) return null;
  const [row] = await query(`SELECT ${columns} FROM whatsapp_channels WHERE channel_id=$1`, [
    channelId,
  ]);
  return row ? channelFrom(row as Record<string, unknown>) : null;
}

/**
 * Service-automation channel ids for the live-event activation gate. Null keeps the legacy
 * single-channel condition, so behaviour does not move until the registry flag is on.
 */
export async function serviceAutomationChannelIds(query = queryRows): Promise<string[] | null> {
  if (!multiChannelEnabled()) return null;
  return (await listWhatsappChannels(query))
    .filter((channel) => channel.enabled && channel.serviceAutomation)
    .map((channel) => channel.channelId);
}

export type WhatsappChannelUpdate = {
  channelId: string;
  label?: string;
  waPhone?: string | null;
  managerStaffId?: string | null;
  enabled?: boolean;
  isLinkDefault?: boolean;
  serviceAutomation?: boolean;
  sortOrder?: number;
};

function requireManager(actor: StaffAccess) {
  if (!actor.roles.some((role) => role === "admin" || role === "manager"))
    throw new Response("Forbidden", { status: 403 });
}

/**
 * Edits the operator-facing half of a channel. The id, app id and primary flag are immutable: a
 * channel id is what the provider signs and what existing links point at.
 */
export async function updateWhatsappChannel(
  actor: StaffAccess,
  input: WhatsappChannelUpdate,
  ports: { query?: typeof queryRows; transaction?: typeof transactionRows } = {},
) {
  requireManager(actor);
  const query = ports.query ?? queryRows;
  const transaction = ports.transaction ?? transactionRows;
  if (!(await channelsTableAvailable(query)))
    throw new Response("CHANNEL_REGISTRY_UNAVAILABLE", { status: 503 });
  const [currentRow] = await query(`SELECT ${columns} FROM whatsapp_channels WHERE channel_id=$1`, [
    input.channelId,
  ]);
  if (!currentRow) throw new Response("CHANNEL_NOT_FOUND", { status: 404 });
  const current = channelFrom(currentRow as Record<string, unknown>);
  const label = input.label?.trim() ?? current.label;
  if (!label || label.length > 120) throw new Response("CHANNEL_LABEL_INVALID", { status: 400 });
  const waPhone =
    input.waPhone === undefined
      ? current.waPhone
      : input.waPhone === null || input.waPhone.trim() === ""
        ? null
        : usableWaPhone(input.waPhone);
  if (
    input.waPhone !== undefined &&
    input.waPhone !== null &&
    input.waPhone.trim() !== "" &&
    !waPhone
  )
    throw new Response("CHANNEL_PHONE_INVALID", { status: 400 });
  const enabled = input.enabled ?? current.enabled;
  if (current.isPrimary && !enabled)
    throw new Response("PRIMARY_CHANNEL_REQUIRED", { status: 409 });
  const serviceAutomation = input.serviceAutomation ?? current.serviceAutomation;
  if (serviceAutomation && !enabled) throw new Response("CHANNEL_DISABLED", { status: 409 });
  const statements = [
    {
      statement: `UPDATE whatsapp_channels SET label=$2,wa_phone=$3,manager_staff_id=$4,enabled=$5,service_automation=$6,sort_order=$7,updated_at=now() WHERE channel_id=$1`,
      params: [
        input.channelId,
        label,
        waPhone,
        input.managerStaffId === undefined ? current.managerStaffId : input.managerStaffId,
        enabled,
        serviceAutomation,
        input.sortOrder ?? current.sortOrder,
      ],
    },
  ];
  if (input.isLinkDefault === true) {
    statements.push({
      statement: `UPDATE whatsapp_channels SET is_link_default=false,updated_at=now() WHERE is_link_default AND channel_id<>$1`,
      params: [input.channelId],
    });
    statements.push({
      statement:
        "UPDATE whatsapp_channels SET is_link_default=true,updated_at=now() WHERE channel_id=$1",
      params: [input.channelId],
    });
  } else if (input.isLinkDefault === false) {
    statements.push({
      statement:
        "UPDATE whatsapp_channels SET is_link_default=false,updated_at=now() WHERE channel_id=$1",
      params: [input.channelId],
    });
  }
  await transaction(statements);
  return whatsappChannelById(input.channelId, query);
}
