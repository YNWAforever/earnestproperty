# 業主估價／放盤 WhatsApp lead 規則

2026-12-05 owner decision（A+B+C）：官網「業主放盤／免費估價」CTA 的預填訊息是一個結構性業主 lead，要有分類、職員 alert 同自動回覆。

## 觸發條件

訊息文字符合以下任一項（`src/lib/whatsapp-enquiries/owner-valuation.ts`）：

- 含預填標題 `我想查詢物業估價及放盤建議`；或
- 含 `來源：…owner-valuation`（`homepage-owner-valuation`、`estate-owner-valuation`、`owner-valuation-panel` 等）。

## 效果（`owner-valuation.server.ts`）

1. `crm_leads.intent = 'owner_valuation'`，note 寫入地區／實用面積／樓層景觀／租售意向／聯絡時間／來源；`inquiries.intent` 同步。
2. 排 `lead.staff.alert`（與網站 lead 同一 job，recipient 規則不變：assigned agent、duty manager、指定 copy；冇 endpoint 會記錄 suppressed）。
3. 24 小時客服窗內排一則 `customer_greeting` 自動回覆，內文用該頻道 `whatsapp_customer_greetings.body`；條件：有 greeting row、有 active activation、contact 未 opt-out、inquiry 未 closed/resolved/spam、未有 first human response、`last_inbound_at` 在 24 小時內。

## 為何遲到 webhook 都生效

一般自動效果要求 `freshnessSeconds`（現時 300 秒）內；provider 重送常見遲 14–18 小時。業主 lead 的回覆 claim（`reserveOwnerValuationAck`）**不依賴 active capture 快照**，改為在發送前重新核對：

- 仍是同一個 app/channel/member；
- `whatsapp_messages.text` 與 intent payload 完全一致；
- `last_inbound_at` 在 24 小時內、無人手回覆、未 opt-out、無 open identity review、無其他 dispatching intent。

`outbound intent` payload 帶 `ownerValuationAck: true`，delivery 由 `woztell.reply.deliver@2` 的分支處理。

## 閘門

- `EP_WA_ENQUIRY_MODE=active`、`VERCEL_ENV=production`、`WOZTELL_ENABLED=true`；測試用 `force: true`。
- 頻道要有 greeting row（`/admin/whatsapp-settings` 可設定）。
- 超出 24 小時窗：不發文字，只 alert；要模板 follow-up 需另外核准 template。

## 停用

- 移除該頻道 greeting row → 只 alert 不回覆；
- 或 revert 模組（classification/alert 亦停）。

## 測試

- `npm run test:whatsapp-enquiries`（含 `owner-valuation.test.mjs`）
- `npm run test:whatsapp-enquiries:db`（含 `owner-valuation.db.test.mjs`）
- `npm run test:staff-notifications`（lead-alert contract allowlist）
