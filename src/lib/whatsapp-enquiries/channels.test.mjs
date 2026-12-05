import assert from "node:assert/strict";
import test from "node:test";
import {
  channelLabel,
  channelPhone,
  channelSecretFor,
  defaultLinkChannel,
  enabledChannel,
  parseChannelSecrets,
  usableWaPhone,
} from "./channels.ts";

const channel = (overrides = {}) => ({
  channelId: "chan-primary",
  appId: "fixture-app",
  label: "Earnest Property",
  waPhone: null,
  managerStaffId: null,
  enabled: true,
  isPrimary: true,
  isLinkDefault: false,
  serviceAutomation: true,
  sortOrder: 0,
  ...overrides,
});
const secondary = channel({
  channelId: "chan-sam",
  label: "Earnest Property 1",
  waPhone: "85269907544",
  isPrimary: false,
  isLinkDefault: true,
  serviceAutomation: false,
  sortOrder: 1,
});

test("usableWaPhone only accepts bare international digits", () => {
  assert.equal(usableWaPhone("85269907544"), "85269907544");
  assert.equal(usableWaPhone("+852 6990 7544"), "85269907544");
  assert.equal(usableWaPhone("069907544"), "69907544");
  assert.equal(usableWaPhone("852"), null);
  assert.equal(usableWaPhone("85200000000"), "85200000000");
  assert.equal(usableWaPhone(""), null);
  assert.equal(usableWaPhone(null), null);
});

test("parseChannelSecrets keeps only well-formed channel ids and secrets", () => {
  assert.deepEqual(parseChannelSecrets('{"chan-sam":"s1","chan-terence":"s2"}'), {
    "chan-sam": "s1",
    "chan-terence": "s2",
  });
  // Malformed JSON, arrays, blank values and invalid ids are ignored instead of throwing.
  assert.deepEqual(parseChannelSecrets("not-json"), {});
  assert.deepEqual(parseChannelSecrets('["s1"]'), {});
  assert.deepEqual(parseChannelSecrets('{"bad id":"s","chan-ok":"  "}'), {});
  assert.deepEqual(parseChannelSecrets(null), {});
});

test("channelSecretFor never lets a secondary channel fall back to the legacy secret", () => {
  const secrets = { "chan-sam": "sam-secret" };
  assert.equal(channelSecretFor(secondary, secrets, "legacy-secret"), "sam-secret");
  // A secondary channel without its own entry has no secret at all.
  assert.equal(
    channelSecretFor({ channelId: "chan-unknown", isPrimary: false }, secrets, "legacy-secret"),
    null,
  );
  // Only the primary channel may keep using the deployed single secret.
  assert.equal(channelSecretFor(channel(), secrets, "legacy-secret"), "legacy-secret");
  assert.equal(channelSecretFor(channel(), secrets, null), null);
});

test("enabledChannel hides disabled and unknown channels", () => {
  const channels = [channel(), secondary, channel({ channelId: "chan-off", enabled: false })];
  assert.equal(enabledChannel(channels, "chan-sam")?.label, "Earnest Property 1");
  assert.equal(enabledChannel(channels, "chan-off"), null);
  assert.equal(enabledChannel(channels, "missing"), null);
  assert.equal(enabledChannel(channels, null), null);
});

test("defaultLinkChannel prefers the link default, then the primary, then the first enabled", () => {
  assert.equal(defaultLinkChannel([channel(), secondary])?.channelId, "chan-sam");
  assert.equal(
    defaultLinkChannel([channel(), { ...secondary, isLinkDefault: false }])?.channelId,
    "chan-primary",
  );
  assert.equal(
    defaultLinkChannel([
      { ...channel(), enabled: false },
      { ...secondary, isLinkDefault: false },
    ])?.channelId,
    "chan-sam",
  );
  assert.equal(defaultLinkChannel([]), null);
});

test("channelPhone only falls back to the company number for the primary channel", () => {
  assert.equal(channelPhone(secondary, "85224962283"), "85269907544");
  assert.equal(channelPhone(channel(), "85224962283"), "85224962283");
  // A secondary channel without a usable number must never borrow the company number.
  assert.equal(channelPhone({ waPhone: null, isPrimary: false }, "85224962283"), null);
  assert.equal(channelPhone(channel(), "not-a-phone"), null);
});

test("channelLabel falls back to the raw id so stale links stay traceable", () => {
  assert.equal(channelLabel([channel(), secondary], "chan-sam"), "Earnest Property 1");
  assert.equal(channelLabel([channel()], "chan-missing"), "chan-missing");
  assert.equal(channelLabel([channel()], null), "");
});
