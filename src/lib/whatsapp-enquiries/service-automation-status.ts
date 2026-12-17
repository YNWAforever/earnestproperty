export type WhatsappAutomationHealth = {
  schemaAvailable: boolean;
  mode: string;
  serviceEnabled: boolean;
  missingApproval: boolean;
  reasons: readonly string[];
};

export type WhatsappAutomationChannel = {
  enabled: boolean;
  serviceAutomation: boolean;
};

export type WhatsappAutomationStatus = {
  state: "active" | "off" | "blocked" | "unverified";
  label: "生效中" | "未生效" | "未能核實";
  reason: string;
};

function status(
  state: WhatsappAutomationStatus["state"],
  label: WhatsappAutomationStatus["label"],
  reason: string,
): WhatsappAutomationStatus {
  return { state, label, reason };
}

/**
 * One effective-automation verdict for both channel cards and the operations health card.
 * The per-channel switch is only one gate: it cannot make automation effective while the global
 * switch, mode, schema, policy or health checks are not ready.
 */
export function whatsappAutomationStatus(
  health: WhatsappAutomationHealth | null | undefined,
  channel?: WhatsappAutomationChannel,
): WhatsappAutomationStatus {
  if (!health) return status("unverified", "未能核實", "未能載入全站自動回覆狀態");
  if (channel) {
    if (!channel.enabled) return status("off", "未生效", "此頻道已停用");
    if (!channel.serviceAutomation) return status("off", "未生效", "此頻道自動回覆設定已關閉");
  }
  if (!health.serviceEnabled) return status("off", "未生效", "全站自動回覆開關未開啟");
  if (health.mode !== "active") return status("blocked", "未生效", "系統模式未設為 active");
  if (!health.schemaAvailable) return status("blocked", "未生效", "服務資料表尚未齊備");
  if (health.missingApproval) return status("blocked", "未生效", "自動回覆政策尚未獲批准");
  if (health.reasons.length) return status("blocked", "未生效", "服務健康檢查尚有需要處理的項目");
  return status("active", "生效中", "");
}

export function whatsappAutomationStatusText(value: WhatsappAutomationStatus): string {
  return value.reason ? `${value.label}（${value.reason}）` : value.label;
}
