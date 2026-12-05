# WhatsApp 多頻道（電話卡）上線

三個電話卡號碼各自係一個 Woztell 頻道，客戶訊息、追蹤連結同客服 bot 都以頻道為單位。

| 頻道 | Woztell channel id | 號碼 | 經理 |
|---|---|---|---|
| Earnest Property（公司主線） | `6ad6c56645bc37e79936664a` | 公司號碼 | — |
| Earnest Property 1 | `6b10d8512cb53eee3832a2e5` | 69907544 | Sam |
| Earnest Property 2 | `6b10dbd1c0089eb1824a5ae0` | 69943302 | Terence |
| Earnest Property 3 | `6b10dd9c9949586e791a81f4` | 69984947 | Tommy |

## 上線步驟（Phase 1：接收、連結、追蹤）

1. **套用遷移** `20261205100000_whatsapp_multi_channel.sql`（要明確批准）。它新增 `whatsapp_channels`、種入上面四個頻道，並開放 `propertyhk` 投放來源。
2. **設定逐頻道 secret**：Vercel Production 加 `WOZTELL_CHANNEL_SECRETS`，
   `{"6b10d8512cb53eee3832a2e5":"…","6b10dbd1c0089eb1824a5ae0":"…","6b10dd9c9949586e791a81f4":"…"}`。
   三個 Woztell 頻道各自喺 Channel Info 攞 secret；主線可以繼續用 `WOZTELL_CHANNEL_SECRET`。
3. 三個頻道嘅 webhook 全部指去 `https://www.earnestproperty.com/api/woztell/webhook`。
4. **開關**：`EP_WA_MULTI_CHANNEL_ENABLED=true`（未開之前行為同單一頻道一樣）。
5. **驗證**：每個頻道各發一條測試訊息（用內部／同事同意嘅號碼），確認
   - webhook 回 200、`whatsapp_inbound_receipts` 有該 channel_id；
   - 對話同 enquiry 出現喺後台；
   - 喺 `/admin/whatsapp-settings`「頻道與電話卡」見到四個頻道、號碼正確。
6. **連結**：`/admin/whatsapp-links` 揀頻道（預設 Sam）生成連結，放上 28hse／Property.hk。
   點擊後 redirect 會用該頻道號碼開 WhatsApp，並記低 link open 嘅 channel_id。

## 失敗模式

- 未登記／停用頻道：webhook 403 `WOZTELL_CHANNEL_NOT_REGISTERED`，唔會寫任何資料。
- secret 錯：401；用 A 頻道 secret 簽 B 頻道事件都會 401。
- 連結所屬頻道停用：redirect 回退公司號碼（untracked），唔會 500。
- 開關開咗但 registry 未 seed：全部入站 403 —— 次序一定要「遷移 → seed → 開關」。

## Rollback

1. `EP_WA_MULTI_CHANNEL_ENABLED=false`：即刻回到單一頻道（webhook 只認 `WOZTELL_CHANNEL_ID`，新連結 fallback）。
2. 或者只停用個別頻道（`enabled=false`），其他頻道不受影響。
3. 無資料改寫：已建立嘅 open／enquiry 保留。

## Phase 2 — 新頻道查詢通知（已實作）

新頻道收到查詢時，通知仍然由**公司主線**發出：Sales／經理 copy 收件人同已核准模板完全不變，唔需要逐頻道 arm／provider proof／模板。

- **模板**：`staff_enquiry_followup`（Utility，`zh_HK`）已喺所有頻道可用；生產嘗試全部用呢個模板，由公司主線 `6ad6c56645bc37e79936664a` 發出。
- 卡頻道嘅收據會 fallback 用主線嘅 armed policy（`enquiry_info_head` / `enquiry_info_latest_arm`），所以 `enquiry_forwarding_is_enabled(<卡頻道>)` 成立。
- 證據鏈仍然係主線 (app, channel)；causal guards 只要求來源事件係「主線頻道或已登記＋啟用頻道」。
- 上線次序：套用 `20261205110000_whatsapp_card_channel_forwarding.sql`（已套用）→ `EP_WA_MULTI_CHANNEL_ENABLED=true` → 用測試號碼向每個新頻道發訊息，確認 Sales／經理收到通知、後台 enquiry 有 channel 標示。
- 停用個別頻道（`enabled=false`）後，該頻道嘅新 enquiry 唔會再派單；已排隊嘅 attempt 會按現有 lease 規則完成或抑制。
- 如果將來想改為「由收訊頻道自己發出通知」：模板已具備，但仍要改 `enquiry_notification_recipients` 主鍵模型（每頻道一套收件人）同逐頻道 arm／readiness，屬另一個 migration。

## Phase 3 — 自動回覆／客服 bot

- `whatsapp_channels.service_automation=true` 嘅頻道會納入現有 activation（`workflow.server.ts` 嘅條件由「等於公司頻道」改為「已登記＋啟用＋service_automation」）。
- 遷移已經為三個新頻道 seed 咗 `whatsapp_customer_greetings`（body 同公司線一樣，sender_phone 係該號碼）；要改文案就改嗰行。
- 開啟步驟：`/admin/whatsapp-settings` →「頻道與電話卡」→ 開啟該頻道嘅「自動回覆」。冇開嘅頻道只會 observe，唔會自動回覆。
- 前提：`EP_WA_SERVICE_AUTOMATION_ENABLED=true`、`EP_WA_ENQUIRY_MODE=active`、`EP_WA_ACTIVATION_ID` 指向現有 activation。
- 驗證：用測試號碼向新頻道發訊息，確認收到 greeting、`whatsapp_service_actions` 有 `customer_greeting`（state accepted），後台 enquiry 出現。
