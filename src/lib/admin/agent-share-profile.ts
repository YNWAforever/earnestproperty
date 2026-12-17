import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import { agentShareUnavailableReason } from "@/lib/property-share.js";
import type { ShareAgentProfile } from "@/lib/property-share.js";

export function canPickAnyAgent(roles: AgentShareLinkContext["roles"]) {
  return roles.includes("admin") || roles.includes("manager");
}

/** Sort guard for the admin picker: names first, then the public slug. */
export function compareAgents(a: ShareAgentProfile, b: ShareAgentProfile) {
  const nameA = a.name_zh ?? a.name_en ?? "";
  const nameB = b.name_zh ?? b.name_en ?? "";
  if (nameA !== nameB) return nameA.localeCompare(nameB, "zh-HK");
  return (a.public_slug ?? "").localeCompare(b.public_slug ?? "");
}

export function resolveShareAgent(
  context: AgentShareLinkContext | null,
  selectedAgentId: string | null,
) {
  const managerMode = canPickAnyAgent(context?.roles ?? []);
  const selectableAgents = managerMode
    ? [...(context?.selectableAgents ?? [])].sort(compareAgents)
    : [];
  const pickedAgent = selectedAgentId
    ? (selectableAgents.find((agent) => agent.id === selectedAgentId) ?? null)
    : null;
  const effectiveAgent = managerMode
    ? (pickedAgent ?? context?.me ?? selectableAgents[0] ?? null)
    : (context?.me ?? null);
  const canSelect =
    (managerMode && selectableAgents.length > 1) ||
    (selectableAgents.length === 1 && !!context?.me && context.me.id !== selectableAgents[0].id);
  return { managerMode, selectableAgents, effectiveAgent, canSelect };
}

/** Whether a compact listing action can open with usable copy/WhatsApp controls. */
export function agentShareProfileReady(context: AgentShareLinkContext | null) {
  const { effectiveAgent } = resolveShareAgent(context, null);
  return (
    effectiveAgent !== null &&
    agentShareUnavailableReason({ status: "active", profile: effectiveAgent }) === null
  );
}
