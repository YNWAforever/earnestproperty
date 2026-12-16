const reasonLabels: Record<string, string> = {
  SERVICE_POLICY_UNAPPROVED: "自動回覆政策尚未獲批准；請管理員批核後再啟用。",
  SERVICE_SCHEMA_UNAVAILABLE: "服務資料表尚未齊備；請管理員完成資料庫設定。",
  STAFF_READINESS_UNAVAILABLE: "暫時未能核實同事的接單設定，請稍後再更新。",
  SERVICE_LEASE_EXPIRED: "背景服務的租約已過期，服務已暫停；請管理員檢查背景服務。",
  SERVICE_DUE_WORK_OVERDUE: "有到期工作逾期未處理，請管理員檢查背景服務。",
  SERVICE_WORKER_STALE: "工作程序太久未有回報，請管理員檢查背景服務。",
  SERVICE_WORKER_NOT_OBSERVED: "到期工作未見工作程序回報，請管理員檢查背景服務。",
  SERVICE_CONFIG_MODE_MISMATCH: "服務開關與運作模式不一致，請管理員核對設定。",
  ASSIGNMENT_RECONCILIATION_REQUIRED: "有對話分派結果未明，請先核對供應商紀錄，不要直接重試。",
  SEND_RECONCILIATION_REQUIRED: "有訊息發送結果未明，請先核對供應商紀錄，不要直接重發。",
};

export function whatsappHealthReasonLabel(reason: string) {
  return reasonLabels[reason] ?? `其他服務設定問題；請管理員核對（代碼：${reason}）。`;
}

export function whatsappHealthStateLabel(value: string) {
  return value === "ready" ? "就緒" : value === "blocked" ? "受阻" : "未核實";
}
