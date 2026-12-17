import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";

import {
  formatDriftReport,
  isTransientDatabaseError,
  resolveDatabaseUrl,
  withTransientDatabaseRetry,
} from "./check-migration-drift.mjs";

test("a fully migrated database passes", () => {
  const report = formatDriftReport([]);
  assert.equal(report.ok, true);
  assert.match(report.message, /up to date/i);
});

// The message is the entire product of a failed CI run: whoever opens the
// notification sees this and nothing else. It has to name the files and say what
// to do, or it is just a red tick that gets muted.
test("pending migrations are named in the failure message", () => {
  const report = formatDriftReport([
    "20260817130000_youtube_channel_sync.sql",
    "20260818090000_something_else.sql",
  ]);
  assert.equal(report.ok, false);
  assert.match(report.message, /20260817130000_youtube_channel_sync\.sql/);
  assert.match(report.message, /20260818090000_something_else\.sql/);
  assert.match(report.message, /neon:migrate/, "the message must say how to apply them");
});

// DATABASE_URL_UNPOOLED wins, matching apply-migrations.mjs. If the two
// disagreed, the drift check could pass against one database while migrations
// were applied to another.
test("resolveDatabaseUrl matches apply-migrations.mjs precedence", () => {
  assert.equal(
    resolveDatabaseUrl({
      DATABASE_URL_UNPOOLED: "postgres://direct",
      DATABASE_URL: "postgres://pooled",
    }),
    "postgres://direct",
  );
  assert.equal(resolveDatabaseUrl({ DATABASE_URL: "postgres://pooled" }), "postgres://pooled");
});

// Both of these cost real debugging time on 2026-08-19. An exported-but-empty
// variable overrides the file value in apply-migrations.mjs's env merge, and a
// setup placeholder reaches neon() as a literal string, which fails with
// "not a valid URL" and sends you looking at the connection instead of the file.
test("empty and placeholder values are treated as unset, not as a connection string", () => {
  assert.equal(
    resolveDatabaseUrl({ DATABASE_URL_UNPOOLED: "", DATABASE_URL: "postgres://real" }),
    "postgres://real",
  );
  assert.equal(
    resolveDatabaseUrl({ DATABASE_URL_UNPOOLED: "   ", DATABASE_URL: "postgres://real" }),
    "postgres://real",
  );
  assert.equal(
    resolveDatabaseUrl({
      DATABASE_URL_UNPOOLED: "<paste neon direct connection string>",
      DATABASE_URL: "postgres://real",
    }),
    "postgres://real",
  );
  assert.equal(resolveDatabaseUrl({}), null);
});

test("direct CLI actually executes on Windows and fails without a configured database", () => {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.DATABASE_URL_UNPOOLED;
  const result = spawnSync(process.execPath, ["scripts/neon/check-migration-drift.mjs"], {
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_URL.*required/);
});

test("only connection transport failures are classified as transient", () => {
  const fetchFailure = new TypeError("fetch failed", {
    cause: new AggregateError([{ code: "ETIMEDOUT" }, { code: "ENETUNREACH" }]),
  });
  const neonWrapper = Object.assign(
    new Error("Error connecting to database: TypeError: fetch failed"),
    {
      sourceError: fetchFailure,
    },
  );
  assert.equal(isTransientDatabaseError(neonWrapper), true);
  assert.equal(isTransientDatabaseError({ code: "EAI_AGAIN" }), true);
  assert.equal(isTransientDatabaseError(new Error('column "retired_at" does not exist')), false);
  assert.equal(
    isTransientDatabaseError({ code: "28P01", message: "password authentication failed" }),
    false,
  );
  assert.equal(isTransientDatabaseError(null), false);
});

test("the drift query retries transient transport failures with bounded backoff", async () => {
  const waits = [];
  let calls = 0;
  const result = await withTransientDatabaseRetry(
    async () => {
      calls += 1;
      if (calls < 3)
        throw Object.assign(new Error("Error connecting to database: TypeError: fetch failed"), {
          code: "ETIMEDOUT",
        });
      return "migrated";
    },
    { attempts: 4, baseDelayMs: 25, sleep: async (ms) => waits.push(ms) },
  );
  assert.equal(result, "migrated");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [25, 50]);
});

test("persistent transport failure and real database errors remain red", async () => {
  const waits = [];
  const transportError = Object.assign(new Error("fetch failed"), { code: "ETIMEDOUT" });
  let calls = 0;
  await assert.rejects(
    withTransientDatabaseRetry(
      async () => {
        calls += 1;
        throw transportError;
      },
      { attempts: 3, baseDelayMs: 25, sleep: async (ms) => waits.push(ms) },
    ),
    transportError,
  );
  assert.equal(calls, 3);
  assert.deepEqual(waits, [25, 50]);

  const configurationError = Object.assign(new Error("28P01 invalid password"), {
    code: "28P01",
  });
  let nonTransientCalls = 0;
  await assert.rejects(
    withTransientDatabaseRetry(
      async () => {
        nonTransientCalls += 1;
        throw configurationError;
      },
      { attempts: 4, sleep: async () => assert.fail("must not back off") },
    ),
    configurationError,
  );
  assert.equal(nonTransientCalls, 1);
});
