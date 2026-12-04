import assert from "node:assert/strict";
import test from "node:test";
import {
  forwardingPhone,
  forwardingSubjectKey,
  uniqueForwardingRecipients,
  forwardingSourceLabel,
} from "./enquiry-forwarding-policy.mjs";

test("the fixed copy and the responsible Sales share one normalized destination", () => {
  const recipients = uniqueForwardingRecipients([
    { key: "sales:fixture", kind: "sales", phone: "+852 9798 7774" },
    { key: "copy", kind: "copy", phone: "97987774" },
    { key: "manager:1", kind: "manager", phone: "66442444" },
  ]);
  assert.deepEqual(
    recipients.map((r) => [r.key, r.phone]),
    [
      ["copy", "85297987774"],
      ["manager:1", "85266442444"],
    ],
  );
});

test("recipient normalization rejects malformed, foreign and placeholder destinations", () => {
  for (const value of [
    null,
    "",
    "85200000000",
    "85211111111",
    "8521234567",
    "6591234567",
    "85297987774x",
    "name@example.com",
  ])
    assert.equal(forwardingPhone(value), null);
  assert.equal(forwardingPhone("+852 (9100) 5322"), "85291005322");
});

test("deduplication does not merge different colleagues or invent an unavailable recipient", () => {
  assert.deepEqual(uniqueForwardingRecipients([{ kind: "sales", phone: "" }]), []);
  assert.equal(
    uniqueForwardingRecipients([
      { kind: "sales", phone: "66442444" },
      { kind: "copy", phone: "97987774" },
    ]).length,
    2,
  );
});

test("the work identity distinguishes website leads from WhatsApp enquiries", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  assert.notEqual(forwardingSubjectKey("website", id), forwardingSubjectKey("whatsapp", id));
  assert.throws(() => forwardingSubjectKey("history", id), /SUBJECT_INVALID/);
  assert.throws(() => forwardingSubjectKey("website", "untrusted"), /SUBJECT_INVALID/);
});

test("dispatch distinguishes rent from sale and delivery from an unknown outcome", async () => {
  const { dispatchStatus, listingDetails, dispatchSource } = await import("./dispatch-details.ts");
  assert.equal(
    listingDetails({
      estate_name: "測試苑",
      saleable_area: "524",
      gross_area: "703",
      deal_type: "rent",
      rent: "18000",
      price: 6500000,
    }),
    "測試苑 · 實用 524 呎 · 建築 703 呎 · 月租 $18,000",
  );
  assert.equal(listingDetails({}), "");
  for (const [state, expected] of [
    ["unknown", "待核實"],
    ["dispatching", "待核實"],
    ["queued", "已安排"],
    ["suppressed", "未成功"],
    ["failed", "未成功"],
    ["accepted", "已交 WhatsApp"],
    ["delivered", "已送達"],
  ]) {
    const status = dispatchStatus([
      { kind: "sales", staff_name: "測試同事", dispatch_state: state },
    ]);
    assert.ok(status.includes(expected) && status.includes("測試同事"));
  }
  const source = dispatchSource(
    { params: ["name", "source", "phone", "link"] },
    "網站查詢",
    "",
    dispatchStatus([]),
    "想租一房\n月租預算 16k\n聖誕入住",
  );
  assert.equal(
    source,
    "網站查詢 · 只通知總機，未另發同事 · 客人留言：想租一房 月租預算 16k 聖誕入住",
  );
});

test("the approved source field carries the listing and a one-line enquiry summary", () => {
  assert.equal(
    forwardingSourceLabel({ source: "website", propertyNo: "C014574", summary: "想約睇\n星期六" }),
    "網站查詢 · C014574 · 想約睇 星期六",
  );
  assert.equal(forwardingSourceLabel({ source: "whatsapp", summary: null }), "WhatsApp 查詢");
  assert.equal(
    forwardingSourceLabel({
      source: "whatsapp",
      propertyNo: "C014574",
      summary: "聽日可以睇樓嗎？",
      followup: true,
    }),
    "WhatsApp 跟進 · C014574",
  );
});
