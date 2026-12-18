import assert from "node:assert/strict";
import test from "node:test";
import { submitWithInquiryIdentity } from "./inquiry-submission.ts";

test("a response loss and subsequent retry reuse one submission identity", async () => {
  const payload = { name: "Synthetic", phone: "85260000000" };
  const ids = [];
  await assert.rejects(
    submitWithInquiryIdentity(
      payload,
      async (input) => {
        ids.push(input.submissionId);
        throw new Error("response lost");
      },
      null,
    ),
  );
  await submitWithInquiryIdentity(
    payload,
    async (input) => {
      ids.push(input.submissionId);
      return { id: "inquiry" };
    },
    null,
  );
  assert.equal(ids[0], ids[1]);
});

test("a lost response keeps one ID across channels until a confirmed save", async () => {
  const attempts = [];
  const send = (share_channel) =>
    submitWithInquiryIdentity(
      { property_id: "shared-property", share_channel },
      async (input) => {
        attempts.push(input);
        if (attempts.length === 1) throw new Error("response lost");
        return { id: "saved" };
      },
      null,
    );

  await assert.rejects(send("whatsapp"), /response lost/);
  await send("poster");
  await send("whatsapp");
  const [first, retry, next] = attempts;
  assert.equal(first.share_channel, "whatsapp");
  assert.equal(retry.share_channel, "poster");
  assert.equal(retry.submissionId, first.submissionId);
  assert.notEqual(next.submissionId, first.submissionId);
});

test("retrying with changed attribution, chosen agent or honeypot keeps one pending identity", async () => {
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  const attempts = [];
  const base = {
    name: "Synthetic",
    phone: "85260000000",
    property_id: "shared-property",
    shared_agent_id: "agent-a",
    agentId: "chosen-a",
    share_channel: "copy",
    website: "",
  };
  await assert.rejects(
    submitWithInquiryIdentity(
      base,
      async (input) => {
        attempts.push(input);
        throw new Error("response lost");
      },
      storage,
    ),
  );
  await submitWithInquiryIdentity(
    {
      ...base,
      shared_agent_id: "agent-b",
      agentId: undefined,
      share_channel: "poster",
      website: "https://spam.example",
    },
    async (input) => {
      attempts.push(input);
      return { id: "saved" };
    },
    storage,
  );
  assert.equal(attempts[0].submissionId, attempts[1].submissionId);
  assert.equal(attempts[1].shared_agent_id, "agent-b");
  assert.equal(attempts[1].share_channel, "poster");
  assert.equal(saved.size, 0);
});

test("pending persistence stores only digest keys and opaque identity", async () => {
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  await assert.rejects(
    submitWithInquiryIdentity(
      { message: "PRIVATE_TEXT" },
      async () => {
        throw new Error("offline");
      },
      storage,
    ),
  );
  assert.equal(JSON.stringify([...saved]).includes("PRIVATE_TEXT"), false);
  assert.equal(saved.size, 1);
});

test("a malformed stored identity is replaced before submitting", async () => {
  const malformed = "a".repeat(36);
  let persisted;
  const storage = {
    getItem: () => malformed,
    setItem: (_key, value) => {
      persisted = value;
    },
    removeItem: () => {},
  };
  await submitWithInquiryIdentity(
    { name: "Corrupted pending identity", phone: "85261111111" },
    async ({ submissionId }) => {
      assert.match(submissionId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
      assert.notEqual(submissionId, malformed);
      return { id: "inquiry" };
    },
    storage,
  );
  assert.match(persisted, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
});

test("a resolved value without an id (a rate-limited Response) keeps the pending identity for the retry", async () => {
  // TanStack Start resolves a rate-limited server fn with the 429 `Response` instead of
  // rejecting, so `submit` returns normally but nothing was saved. The identity must survive
  // that return, otherwise the visitor's retry would be recorded as a second, separate lead.
  const payload = { name: "Synthetic rate limited", phone: "85262222222" };
  const ids = [];
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  const first = await submitWithInquiryIdentity(
    payload,
    async (input) => {
      ids.push(input.submissionId);
      return new Response("Too Many Requests", { status: 429 });
    },
    storage,
  );
  assert.ok(first instanceof Response);
  assert.equal(saved.size, 1, "the pending key must still be stored after an id-less result");

  const second = await submitWithInquiryIdentity(
    payload,
    async (input) => {
      ids.push(input.submissionId);
      return { id: "inquiry" };
    },
    storage,
  );
  assert.equal(second.id, "inquiry");
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1], "the retry must reuse the same submissionId");
  assert.equal(saved.size, 0, "a confirmed save clears the pending key");
});

test("the listing number does not change the pending identity (C-15)", async () => {
  // A page loaded before the listing number was sent stored its pending identity
  // without it; a reload on the new bundle must still reuse that identity.
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  };
  const payload = { name: "Synthetic", phone: "85260000000", property_id: "p-1" };
  const ids = [];
  await assert.rejects(
    submitWithInquiryIdentity(
      payload,
      async (input) => {
        ids.push(input.submissionId);
        throw new Error("response lost");
      },
      storage,
    ),
  );
  await submitWithInquiryIdentity(
    { ...payload, listingNo: "EP12345-R" },
    async (input) => {
      ids.push(input.submissionId);
      assert.equal(input.listingNo, "EP12345-R");
      return { id: "inquiry" };
    },
    storage,
  );
  assert.equal(ids[0], ids[1]);
});
