import { execFileSync } from "node:child_process";
import "./local-proxy.mjs";
import assert from "node:assert/strict";
import { neon } from "@neondatabase/serverless";
import { assertDisposableNeonTestTarget } from "../../src/lib/neon/disposable-test-target.mjs";

export async function assertTestDatabase(url) {
  const target = new URL(url);
  if (target.hostname !== "db.localtest.me") return assertDisposableNeonTestTarget(url);
  assert.ok(target.port && target.pathname === "/integration");
  const run = process.env.TEST_DB_RUN_ID;
  assert.match(run ?? "", /^earnest-test-[a-f0-9-]{36}$/);
  const [identity] = await neon(url).query(
    "SELECT current_database() AS db, current_setting('earnest.test_run', true) AS run",
  );
  assert.deepEqual(identity, { db: "integration", run });
}

let migratedUrl;
export async function migrateTestDatabase(url) {
  if (!url) throw new Error("A disposable TEST_DATABASE_URL is required");
  if (url === migratedUrl) return;
  await assertTestDatabase(url);
  execFileSync(
    "node",
    ["--import", "./scripts/test-db/local-proxy.mjs", "scripts/neon/apply-migrations.mjs"],
    {
      env: {
        ...process.env,
        TEST_DATABASE_URL: url,
        DATABASE_URL: url,
        DATABASE_URL_UNPOOLED: url,
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  migratedUrl = url;
}
