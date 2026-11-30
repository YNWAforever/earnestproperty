import { expect, test } from "bun:test";
import { validGtmContainerId } from "./vendor";
test("only valid GTM container IDs may load a tag", () => {
  expect(validGtmContainerId("GTM-XYZ9876")).toBe(true);
  for (const value of [undefined, "", "GTM-", "G-ABC1234", "GTM-XYZ;alert(1)", "gtm-abcdef"])
    expect(validGtmContainerId(value)).toBe(false);
});
