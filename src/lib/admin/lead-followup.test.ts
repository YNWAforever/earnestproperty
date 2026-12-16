import { expect, expectTypeOf, test } from "bun:test";

import { buildLeadFollowUpMessage } from "./lead-followup";

test("the follow-up greets the customer and identifies the agent and listing", () => {
  const message = buildLeadFollowUpMessage({
    name: " 陳小姐 ",
    agentName: "夏安迪",
    listingNo: "B059390",
    listingTitle: "碧堤半島",
  });

  expect(message).toStartWith("陳小姐，你好！");
  expect(message).toContain("夏安迪");
  expect(message).toContain("B059390");
  expect(message).toContain("碧堤半島");
});

test("the follow-up can identify a listing by number or title alone", () => {
  expect(buildLeadFollowUpMessage({ listingNo: "B059390" })).toContain("B059390");
  expect(buildLeadFollowUpMessage({ listingTitle: "碧堤半島" })).toContain("碧堤半島");
});

test("the follow-up uses a generic greeting and enquiry when details are missing", () => {
  const message = buildLeadFollowUpMessage({
    name: null,
    agentName: " ",
    listingNo: " ",
  });

  expect(message).toStartWith("你好！");
  expect(message).toContain("晉誠地產");
  expect(message).toContain("跟進你嘅查詢");
  expect(message).not.toMatch(/undefined|null|樓盤|（）/);
});

test("the message input exposes only the four text fields", () => {
  type Input = Parameters<typeof buildLeadFollowUpMessage>[0];
  expectTypeOf<keyof Input>().toEqualTypeOf<"name" | "agentName" | "listingNo" | "listingTitle">();
});
