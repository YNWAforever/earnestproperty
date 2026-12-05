import assert from "node:assert/strict";
import test from "node:test";

import {
  isOwnerValuationMessage,
  ownerValuationNote,
  parseOwnerValuationMessage,
} from "./owner-valuation.ts";

const LEAD = `你好，我想查詢物業估價及放盤建議。
地區：青山公路 
實用面積：675’
樓層/景觀：20/F
打算放售或放租：放租
方便聯絡時間：after 1200
來源：homepage-owner-valuation`;

test("the homepage valuation prefill is recognised and parsed", () => {
  assert.equal(isOwnerValuationMessage(LEAD), true);
  const fields = parseOwnerValuationMessage(LEAD);
  assert.deepEqual(fields, {
    district: "青山公路",
    area: "675’",
    floor: "20/F",
    deal: "放租",
    contactTime: "after 1200",
    source: "homepage-owner-valuation",
  });
  const note = ownerValuationNote(fields);
  assert.match(note, /業主估價／放盤查詢/);
  assert.match(note, /青山公路/);
  assert.match(note, /675/);
  assert.match(note, /放租/);
});

test("the source line alone identifies a valuation lead", () => {
  assert.equal(isOwnerValuationMessage("想了解估價\n來源：owner-valuation-panel"), true);
  assert.equal(isOwnerValuationMessage("你好\n來源：homepage-owner-valuation"), true);
});

test("orders, buyer enquiries and unrelated messages are not valuation leads", () => {
  for (const text of [
    "你好，我想查詢樓盤 B049533（出售）：縉皇居 第01座 售盤 #B049533。",
    "想問下呢個盤可唔可以睇樓",
    "大家好",
  ])
    assert.equal(isOwnerValuationMessage(text), false);
  assert.equal(isOwnerValuationMessage(null), false);
  assert.equal(isOwnerValuationMessage(""), false);
  assert.equal(parseOwnerValuationMessage("你好"), null);
});

test("the header alone is enough when the customer deleted the source line", () => {
  assert.equal(isOwnerValuationMessage("你好，我想查詢物業估價及放盤建議。"), true);
  const fields = parseOwnerValuationMessage("你好，我想查詢物業估價及放盤建議。");
  assert.deepEqual(fields, {
    district: null,
    area: null,
    floor: null,
    deal: null,
    contactTime: null,
    source: null,
  });
  assert.equal(ownerValuationNote(fields), "業主估價／放盤查詢");
});

test("parsing tolerates full-width colons and spacing", () => {
  const fields = parseOwnerValuationMessage(
    "我想查詢物業估價及放盤建議\n地區：　屯門　\n實用面積: 500 呎\n來源：estate-owner-valuation",
  );
  assert.equal(fields?.district, "屯門");
  assert.equal(fields?.area, "500 呎");
  assert.equal(fields?.source, "estate-owner-valuation");
});
