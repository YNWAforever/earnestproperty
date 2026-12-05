import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { handleWoztellWebhook } from "./webhook.server.ts";
const config = {
  channelSecret: "synthetic-secret",
  channelId: "fixture-channel",
  appId: "fixture-app",
};
const payload = {
  type: "TEXT",
  member: "fixture-member",
  channel: "fixture-channel",
  app: "fixture-app",
  data: { text: "Synthetic" },
};
function request(p = payload, signature = true) {
  const body = JSON.stringify(p);
  return new Request("https://example.invalid/api/woztell/webhook", {
    method: "POST",
    body,
    headers: {
      "x-woztell-signature": signature
        ? createHmac("sha256", config.channelSecret).update(body).digest("base64")
        : "invalid",
    },
  });
}
test("AT-01 signature validation precedes parsing and mutation", async () => {
  let calls = 0;
  const r = await handleWoztellWebhook(request(payload, false), {
    config,
    ingest: async () => {
      calls++;
    },
  });
  assert.equal(r.status, 401);
  assert.equal(calls, 0);
});
test("AT-02 wrong or missing expected channel/app never ingests", async () => {
  for (const p of [
    { ...payload, channel: "other" },
    { ...payload, app: "other" },
    { ...payload, app: undefined },
  ]) {
    let calls = 0;
    const r = await handleWoztellWebhook(request(p), {
      config,
      ingest: async () => {
        calls++;
      },
    });
    assert.equal(r.status, 403);
    assert.equal(calls, 0);
  }
});
test("a scope mismatch is logged so a silent 403 stays diagnosable", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args.join(" ")));
  const r = await handleWoztellWebhook(request({ ...payload, channel: "other" }), {
    config,
    ingest: async () => {
      throw new Error("must not ingest");
    },
  });
  assert.equal(r.status, 403);
  const line = warnings.find((entry) => entry.includes("REJECTED (403): scope mismatch"));
  assert.ok(line, `expected a 403 warning, got ${JSON.stringify(warnings)}`);
  assert.match(line, /event channelId: other/);
  assert.match(line, /expected channelId: fixture-channel/);
  // Ids and sizes only -- never message content.
  assert.equal(line.includes("Synthetic"), false);
});
test("Trusted live origin cannot be overridden by signed payload content", async () => {
  let origin;
  const r = await handleWoztellWebhook(request({ ...payload, origin: "history_import" }), {
    config,
    ingest: async (e, o) => {
      origin = o;
      return { skipped: null };
    },
  });
  assert.equal(r.status, 200);
  assert.equal(origin, "live_webhook");
});
test("Body budget and malformed envelopes fail before ingestion", async () => {
  let calls = 0;
  const deps = {
    config,
    ingest: async () => {
      calls++;
    },
  };
  assert.equal(
    (
      await handleWoztellWebhook(
        new Request("https://example.invalid", { method: "POST", body: "x".repeat(1048577) }),
        deps,
      )
    ).status,
    413,
  );
  assert.equal((await handleWoztellWebhook(request([]), deps)).status, 400);
  assert.equal(calls, 0);
});

test("AT-02 contradictory wrapped scope cannot be hidden by outer aliases", async () => {
  let calls = 0;
  const r = await handleWoztellWebhook(
    request({ ...payload, messageEvent: { ...payload, channel: "different" } }),
    {
      config,
      ingest: async () => {
        calls++;
        return { skipped: null };
      },
    },
  );
  assert.equal(r.status, 403);
  assert.equal(calls, 0);
});

// Multi-channel: the body names the channel, the channel selects its own secret. `deps.config`
// stays the legacy escape hatch, so these tests drive the registry path through `deps.channels`.
const registry = [
  {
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
  },
  {
    channelId: "chan-sam",
    appId: "fixture-app",
    label: "Earnest Property 1",
    waPhone: "85269907544",
    managerStaffId: null,
    enabled: true,
    isPrimary: false,
    isLinkDefault: true,
    serviceAutomation: false,
    sortOrder: 1,
  },
  {
    channelId: "chan-off",
    appId: "fixture-app",
    label: "Earnest Property 2",
    waPhone: "85269943302",
    managerStaffId: null,
    enabled: false,
    isPrimary: false,
    isLinkDefault: false,
    serviceAutomation: false,
    sortOrder: 2,
  },
];
function multiRequest(channelId, secret, app = "fixture-app") {
  const body = JSON.stringify({
    type: "TEXT",
    member: "fixture-member",
    channel: channelId,
    app,
    data: { text: "Synthetic" },
  });
  return new Request("https://example.invalid/api/woztell/webhook", {
    method: "POST",
    body,
    headers: {
      "x-woztell-signature": secret
        ? createHmac("sha256", secret).update(body).digest("base64")
        : "invalid",
    },
  });
}
async function withMultiChannelEnv(t, fn) {
  const previous = {
    flag: process.env.EP_WA_MULTI_CHANNEL_ENABLED,
    secrets: process.env.WOZTELL_CHANNEL_SECRETS,
    legacy: process.env.WOZTELL_CHANNEL_SECRET,
  };
  process.env.EP_WA_MULTI_CHANNEL_ENABLED = "true";
  process.env.WOZTELL_CHANNEL_SECRETS = JSON.stringify({ "chan-sam": "sam-secret" });
  process.env.WOZTELL_CHANNEL_SECRET = "legacy-secret";
  t.after(() => {
    for (const [key, value] of [
      ["EP_WA_MULTI_CHANNEL_ENABLED", previous.flag],
      ["WOZTELL_CHANNEL_SECRETS", previous.secrets],
      ["WOZTELL_CHANNEL_SECRET", previous.legacy],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  return fn();
}

test("multi-channel: each channel must be signed with its own secret", async (t) => {
  await withMultiChannelEnv(t, async () => {
    let ingested = 0;
    const ingest = async () => {
      ingested++;
      return { skipped: null };
    };
    // chan-sam signed with its own secret verifies.
    assert.equal(
      (
        await handleWoztellWebhook(multiRequest("chan-sam", "sam-secret"), {
          channels: registry,
          ingest,
        })
      ).status,
      200,
    );
    // The other channel's secret cannot verify chan-sam, and the legacy secret cannot either.
    assert.equal(
      (
        await handleWoztellWebhook(multiRequest("chan-sam", "primary-secret"), {
          channels: registry,
          ingest,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await handleWoztellWebhook(multiRequest("chan-sam", "legacy-secret"), {
          channels: registry,
          ingest,
        })
      ).status,
      401,
    );
    assert.equal(ingested, 1);
  });
});

test("multi-channel: unknown/disabled channels and wrong app are rejected before ingest", async (t) => {
  await withMultiChannelEnv(t, async () => {
    let ingested = 0;
    const deps = {
      channels: registry,
      ingest: async () => {
        ingested++;
        return { skipped: null };
      },
    };
    assert.equal(
      (await handleWoztellWebhook(multiRequest("chan-unknown", "sam-secret"), deps)).status,
      403,
    );
    assert.equal(
      (await handleWoztellWebhook(multiRequest("chan-off", "sam-secret"), deps)).status,
      403,
    );
    assert.equal(
      (await handleWoztellWebhook(multiRequest("chan-sam", "sam-secret", "other-app"), deps))
        .status,
      403,
    );
    assert.equal(ingested, 0);
    // The primary channel keeps the legacy secret fallback once the registry is live.
    assert.equal(
      (await handleWoztellWebhook(multiRequest("chan-primary", "legacy-secret"), deps)).status,
      200,
    );
  });
});
