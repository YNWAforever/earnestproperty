/**
 * The company WhatsApp number used to be a single environment value. Additional phone cards are
 * their own Woztell channels (own id, own webhook secret, own number), so the channel list lives in
 * `whatsapp_channels` and everything that resolves a channel reads it through these helpers.
 *
 * Pure logic only: the DB loader is `src/lib/neon/whatsapp-channels.server.ts` so `node --test`
 * can cover the selection rules without a database.
 */
export type WhatsappChannel = {
  channelId: string;
  appId: string;
  label: string;
  /** wa.me target digits (no +, spaces or leading zero padding). Null = company-number fallback. */
  waPhone: string | null;
  managerStaffId: string | null;
  enabled: boolean;
  isPrimary: boolean;
  isLinkDefault: boolean;
  serviceAutomation: boolean;
  sortOrder: number;
};

const channelIdPattern = /^[A-Za-z0-9_-]{6,64}$/;

export function multiChannelEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.EP_WA_MULTI_CHANNEL_ENABLED === "true";
}

/** Bare digits only: wa.me rejects "+", spaces and dashes, and a fallback number must never be guessed. */
export function usableWaPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/[^0-9]/g, "").replace(/^0+/, "");
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : null;
}

/**
 * `WOZTELL_CHANNEL_SECRETS` is a JSON object of channelId -> secret. A malformed value is treated as
 * "no per-channel secrets" rather than crashing the webhook: the fallback secret still applies.
 */
export function parseChannelSecrets(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const secrets: Record<string, string> = {};
  for (const [key, secret] of Object.entries(value as Record<string, unknown>)) {
    if (!channelIdPattern.test(key)) continue;
    if (typeof secret !== "string" || !secret.trim()) continue;
    secrets[key] = secret.trim();
  }
  return secrets;
}

/**
 * The secret a channel's webhook must be signed with: its own entry, else the legacy single secret
 * (only the primary channel may rely on that fallback, so a new channel can never be verified with
 * another channel's shared secret).
 */
export function channelSecretFor(
  channel: Pick<WhatsappChannel, "channelId" | "isPrimary">,
  secrets: Record<string, string>,
  legacySecret: string | null | undefined,
): string | null {
  return secrets[channel.channelId] ?? (channel.isPrimary ? (legacySecret ?? null) : null);
}

/** An enabled channel by id; a disabled channel is invisible to the webhook, redirect and wizard. */
export function enabledChannel(
  channels: readonly WhatsappChannel[],
  channelId: string | null | undefined,
): WhatsappChannel | null {
  if (!channelId) return null;
  return channels.find((channel) => channel.enabled && channel.channelId === channelId) ?? null;
}

/**
 * The channel the admin link wizard preselects: the designated default, else the primary company
 * channel, else the first enabled channel. Null means "no channel configured" and the caller keeps
 * the legacy single-channel behaviour.
 */
export function defaultLinkChannel(
  channels: readonly WhatsappChannel[],
): WhatsappChannel | null {
  const enabled = channels.filter((channel) => channel.enabled);
  return (
    enabled.find((channel) => channel.isLinkDefault) ??
    enabled.find((channel) => channel.isPrimary) ??
    enabled[0] ??
    null
  );
}

/** The wa.me number for a channel. Only the primary may fall back to the deployed company phone. */
export function channelPhone(
  channel: Pick<WhatsappChannel, "waPhone" | "isPrimary">,
  companyPhone: string | null | undefined,
): string | null {
  return usableWaPhone(channel.waPhone) ?? (channel.isPrimary ? usableWaPhone(companyPhone) : null);
}

/** Display label for a channel id; unknown channels render their raw id so a stale link is traceable. */
export function channelLabel(
  channels: readonly WhatsappChannel[],
  channelId: string | null | undefined,
): string {
  if (!channelId) return "";
  return channels.find((channel) => channel.channelId === channelId)?.label ?? channelId;
}
