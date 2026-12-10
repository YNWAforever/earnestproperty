import { describe, expect, test } from "bun:test";
import { isSuspectedSpamLead, staffPhoneFilterOptions } from "./crm-noise";

describe("isSuspectedSpamLead", () => {
  test("flags random-letter names with a non-Hong Kong phone", () => {
    for (const [name, phone] of [
      ["BOxwTJsZWLZTtuEluaWlJp", "9177623864"],
      ["rKmkPYBrGsKLhGgTseyZBOPT", "5612602565"],
      ["WlSQVkWVExTNAgOnLuVoTYo", "+1 981 591 3457"],
    ])
      expect(isSuspectedSpamLead({ name, phone })).toBe(true);
  });

  test("never flags ordinary names or Hong Kong numbers", () => {
    for (const [name, phone] of [
      ["麥小姐", "96622294"],
      ["Luca Moretti", "+1 202 555 0143"],
      ["MacDonaldson", "9177623864"],
      ["Christopherson", "5612602565"],
      ["BOxwTJsZWLZTtuEluaWlJp", "96622294"],
      ["BOxwTJsZWLZTtuEluaWlJp", "+852 9662 2294"],
      ["", "9177623864"],
      [null, null],
    ])
      expect(isSuspectedSpamLead({ name, phone })).toBe(false);
  });
});

test("staff filter defaults to hiding staff numbers", () => {
  expect(staffPhoneFilterOptions[0]).toEqual({ value: "hide", label: "不顯示同事號碼" });
  expect(staffPhoneFilterOptions.map((option) => option.value)).toEqual(["hide", "show", "only"]);
});
