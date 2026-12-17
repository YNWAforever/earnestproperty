import assert from "node:assert/strict";
import test from "node:test";
import {
  whatsappAutomationStatus,
  whatsappAutomationStatusText,
} from "./service-automation-status.ts";

const activeHealth = {
  schemaAvailable: true,
  mode: "active",
  serviceEnabled: true,
  missingApproval: false,
  reasons: [],
};
const requestedChannel = { enabled: true, serviceAutomation: true };

test("global automation switch off keeps every requested channel not in effect", () => {
  const value = whatsappAutomationStatus(
    { ...activeHealth, serviceEnabled: false },
    requestedChannel,
  );
  assert.deepEqual(value, {
    state: "off",
    label: "未生效",
    reason: "全站自動回覆開關未開啟",
  });
  assert.equal(whatsappAutomationStatusText(value), "未生效（全站自動回覆開關未開啟）");
});

test("a channel must be enabled and opted in before it can be effective", () => {
  assert.deepEqual(
    whatsappAutomationStatus(activeHealth, { enabled: false, serviceAutomation: true }),
    {
      state: "off",
      label: "未生效",
      reason: "此頻道已停用",
    },
  );
  assert.deepEqual(
    whatsappAutomationStatus(activeHealth, { enabled: true, serviceAutomation: false }),
    {
      state: "off",
      label: "未生效",
      reason: "此頻道自動回覆設定已關閉",
    },
  );
});

test("mode, schema, policy and health reasons each block global automation", () => {
  assert.equal(
    whatsappAutomationStatus({ ...activeHealth, mode: "observe" }).reason,
    "系統模式未設為 active",
  );
  assert.equal(
    whatsappAutomationStatus({ ...activeHealth, schemaAvailable: false }).reason,
    "服務資料表尚未齊備",
  );
  assert.equal(
    whatsappAutomationStatus({ ...activeHealth, missingApproval: true }).reason,
    "自動回覆政策尚未獲批准",
  );
  assert.equal(
    whatsappAutomationStatus({ ...activeHealth, reasons: ["SERVICE_WORKER_STALE"] }).reason,
    "服務健康檢查尚有需要處理的項目",
  );
});

test("active is reported only when every gate is ready", () => {
  assert.deepEqual(whatsappAutomationStatus(activeHealth), {
    state: "active",
    label: "生效中",
    reason: "",
  });
  assert.deepEqual(whatsappAutomationStatus(activeHealth, requestedChannel), {
    state: "active",
    label: "生效中",
    reason: "",
  });
  assert.equal(whatsappAutomationStatusText(whatsappAutomationStatus(activeHealth)), "生效中");
});

test("missing health is unverified rather than claiming active or off", () => {
  assert.deepEqual(whatsappAutomationStatus(null, requestedChannel), {
    state: "unverified",
    label: "未能核實",
    reason: "未能載入全站自動回覆狀態",
  });
});
