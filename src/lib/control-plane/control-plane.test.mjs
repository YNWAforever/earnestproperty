import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { operationsCapabilitiesForRoles } from "./capabilities.ts";
import { hasPermission } from "./permissions.ts";
import { errorResponse, mapControlPlaneError, successResponse } from "./errors.ts";
import { createOperationContext } from "./request-context.ts";
import { sanitizeAuditMetadata } from "./audit.server.ts";
import { aggregateHealth } from "./health.server.ts";
import { assessJobQueueHealth, jobQueueThresholds } from "./job-queue-health.ts";
import { issueMigrationApproval, verifyMigrationApproval } from "./migration-approval.ts";
import { computeMigrationChecksum, listRegisteredMigrations } from "./migration-registry.server.ts";
import { applyMigration, planMigration } from "./migrations.server.ts";
import { canCancelJob, jobFailureTransition, manualRetryTransition, retryDelayMs } from "./jobs.ts";
import {
  createAiKnowledgeRebuildHandler,
  createWoztellCampaignDeliveryHandler,
  isRetryableJobError,
  parseRegisteredJobPayload,
  registerJobHandler,
  retryableJobError,
} from "./job-handlers.server.ts";
import * as jobsServer from "./jobs.server.ts";

test("staff audit category filters before limiting and preserves unfiltered audits", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { listAuditLogs } = await import("./audit.server.ts");
  const db = new PGlite();
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  try {
    await db.exec(`CREATE TABLE ops_audit_logs (id uuid, actor_staff_id uuid, permission text, action text, resource_type text, resource_id text, outcome text, request_id uuid, metadata jsonb, created_at timestamptz);
      INSERT INTO ops_audit_logs (id,action,created_at) SELECT gen_random_uuid(), CASE WHEN n<=2 THEN 'staff.invite' ELSE 'job.retry' END, now()+n*interval '1 second' FROM generate_series(1,8) n;`);
    assert.deepEqual(
      (await listAuditLogs({ limit: 5 }, query)).rows.map((row) => row.action),
      Array(5).fill("job.retry"),
    );
    const staff = await listAuditLogs({ limit: 1, category: "staff" }, query);
    assert.equal(staff.rows[0].action, "staff.invite");
    const next = await listAuditLogs(
      { limit: 1, category: "staff", cursor: staff.nextCursor },
      query,
    );
    assert.equal(next.rows[0].action, "staff.invite");
    assert.notEqual(next.rows[0].id, staff.rows[0].id);
    assert.equal(next.nextCursor, null);
  } finally {
    await db.close();
  }
});

test("permission matrix defaults to deny", () => {
  assert.equal(hasPermission(["agent"], "system.health.read"), true);
  assert.equal(hasPermission(["agent"], "system.jobs.retry"), false);
  assert.equal(hasPermission(["admin"], "staff.manage"), true);
  assert.equal(hasPermission(["manager"], "staff.manage"), false);
  assert.equal(hasPermission(["agent"], "staff.manage"), false);
  assert.equal(hasPermission(["unknown"], "system.health.read"), false);
});

test("operations capabilities expose no protected panels beyond each role", () => {
  assert.deepEqual(operationsCapabilitiesForRoles(["agent"]), {
    jobsRead: false,
    jobsRetry: false,
    jobsCancel: false,
    auditRead: false,
    migrationsPlan: false,
    migrationsApply: false,
    diagnosticsRead: false,
  });
  assert.deepEqual(operationsCapabilitiesForRoles(["manager"]), {
    jobsRead: true,
    jobsRetry: true,
    jobsCancel: true,
    auditRead: true,
    migrationsPlan: false,
    migrationsApply: false,
    diagnosticsRead: false,
  });
  assert.equal(operationsCapabilitiesForRoles(["admin"]).migrationsApply, true);
  assert.equal(operationsCapabilitiesForRoles(["admin"]).diagnosticsRead, true);
  assert.deepEqual(operationsCapabilitiesForRoles(["unknown"]), {
    jobsRead: false,
    jobsRetry: false,
    jobsCancel: false,
    auditRead: false,
    migrationsPlan: false,
    migrationsApply: false,
    diagnosticsRead: false,
  });
});

test("structured postgres codes map to stable public errors", () => {
  assert.deepEqual(mapControlPlaneError({ code: "42P01" }), {
    code: "SCHEMA_RELATION_MISSING",
    message: "A required database relation is missing.",
    retryable: false,
  });
  assert.equal(mapControlPlaneError(new Error("password=secret")).code, "INTERNAL_ERROR");
});

test("responses use stable success and error envelopes", async () => {
  const success = await successResponse({ value: 1 }, "request-1").json();
  assert.deepEqual(success, {
    ok: true,
    data: { value: 1 },
    requestId: "request-1",
  });

  const error = await errorResponse({ code: "23505" }, "request-2", 409).json();
  assert.deepEqual(error, {
    ok: false,
    error: {
      code: "CONFLICT_DUPLICATE",
      message: "The operation conflicts with existing data.",
      retryable: false,
    },
    requestId: "request-2",
  });
});

test("operation contexts include a UUID request id and ISO timestamp", () => {
  const context = createOperationContext();
  assert.match(context.requestId, /^[0-9a-f-]{36}$/);
  assert.doesNotThrow(() => new Date(context.startedAt).toISOString());
});

test("audit metadata recursively removes sensitive values", () => {
  assert.deepEqual(
    sanitizeAuditMetadata({
      token: "secret",
      phone: "91234567",
      nested: { title: "ok", password: "x" },
    }),
    {
      token: "[REDACTED]",
      phone: "[REDACTED]",
      nested: { title: "ok", password: "[REDACTED]" },
    },
  );
});

test("audit metadata applies bounded strings, arrays, and nesting", () => {
  const metadata = sanitizeAuditMetadata({
    description: "x".repeat(600),
    items: Array.from({ length: 55 }, (_, index) => index),
    nested: { a: { b: { c: { d: { e: "hidden" } } } } },
    accessToken: "hidden",
  });

  assert.equal(metadata.description.length, 500);
  assert.equal(metadata.items.length, 50);
  assert.equal(metadata.nested.a.b.c.d, "[TRUNCATED]");
  assert.equal(metadata.accessToken, "[REDACTED]");
});
test("audit metadata redacts recipient and provider payloads and caps object width", () => {
  const wide = Object.fromEntries(
    Array.from({ length: 60 }, (_, index) => [`key${String(59 - index).padStart(2, "0")}`, index]),
  );
  const metadata = sanitizeAuditMetadata({
    jobId: "job-1",
    migrationId: "migration-1",
    status: "queued",
    nested: {
      email: "recipient@example.test",
      memberId: "member-1",
      recipient: { id: "contact-1" },
      provider: { token: "provider-secret" },
      headers: { authorization: "Bearer secret" },
      payload: { text: "private message" },
      details: { phone: "91234567" },
    },
    wide,
  });

  assert.deepEqual(
    {
      jobId: metadata.jobId,
      migrationId: metadata.migrationId,
      status: metadata.status,
    },
    { jobId: "job-1", migrationId: "migration-1", status: "queued" },
  );
  for (const key of [
    "email",
    "memberId",
    "recipient",
    "provider",
    "headers",
    "payload",
    "details",
  ]) {
    assert.equal(metadata.nested[key], "[REDACTED]");
  }
  assert.equal(Object.keys(metadata.wide).length, 50);
  assert.deepEqual(
    Object.keys(metadata.wide),
    Array.from({ length: 50 }, (_, index) => `key${String(index).padStart(2, "0")}`),
  );
});

test("required failed checks make health failed while optional failures degrade", () => {
  assert.equal(
    aggregateHealth([
      { key: "database", required: true, status: "healthy" },
      { key: "woztell", required: false, status: "failed" },
    ]).status,
    "degraded",
  );
  assert.equal(
    aggregateHealth([{ key: "database", required: true, status: "failed" }]).status,
    "failed",
  );
});

// FX-07 owner decision 4: 10-minute sweep 08:00-21:50 HKT, hourly overnight.
// HKT is UTC+8 with no DST, so 08:00 HKT = 00:00Z and 22:00 HKT = 14:00Z.
const hkt = (date, time) => new Date(`${date}T${time}:00+08:00`);
const minutesBefore = (now, minutes) => new Date(now.getTime() - minutes * 60_000).toISOString();
const jobFacts = (now, overrides = {}) => ({
  overdueQueued: 0,
  expiredLeases: 0,
  serviceHeartbeatAt: minutesBefore(now, 2),
  generalHeartbeatAt: minutesBefore(now, 2),
  wakeConfigured: true,
  ...overrides,
});

test("job queue thresholds: health day starts at 08:30 HKT and night at 22:00 HKT", () => {
  const day = { overdueGraceMinutes: 15, heartbeatStaleMinutes: 30 };
  const night = { overdueGraceMinutes: 75, heartbeatStaleMinutes: 90 };
  // The cadence turns to every 10 minutes at 08:00, but health keeps the night
  // tolerances for one more day stale window so the 07:00 heartbeat is fair.
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "07:59")), night);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "08:00")), night);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "08:29")), night);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "08:30")), day);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "12:00")), day);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "21:59")), day);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-06", "22:00")), night);
  assert.deepEqual(jobQueueThresholds(hkt("2026-10-07", "03:00")), night);
  // The choice is made in Asia/Hong_Kong, not in the host's or UTC's calendar.
  assert.deepEqual(jobQueueThresholds(new Date("2026-10-06T00:29:00Z")), night);
  assert.deepEqual(jobQueueThresholds(new Date("2026-10-06T00:30:00Z")), day);
});

test("a 07:00 HKT heartbeat is not stale at 08:00:45 or 08:29 HKT", () => {
  const beat = new Date("2026-10-06T07:00:20+08:00").toISOString();
  for (const now of [new Date("2026-10-06T08:00:45+08:00"), hkt("2026-10-06", "08:29")]) {
    const check = assessJobQueueHealth(
      jobFacts(now, { serviceHeartbeatAt: beat, generalHeartbeatAt: beat }),
      now,
    );
    assert.equal(check.status, "healthy", now.toISOString());
  }
});

test("a missed morning sweep is caught at 08:30", () => {
  const beat = new Date("2026-10-06T07:00:20+08:00").toISOString();
  const now = hkt("2026-10-06", "08:30");
  const check = assessJobQueueHealth(
    jobFacts(now, { serviceHeartbeatAt: beat, generalHeartbeatAt: beat }),
    now,
  );
  assert.equal(check.status, "degraded");
  assert.equal(check.details.serviceHeartbeatFresh, false);
  assert.equal(check.details.generalHeartbeatFresh, false);
});

test("the overdue grace is 75 minutes at 08:15 and 15 minutes at 08:30", () => {
  assert.equal(jobQueueThresholds(hkt("2026-10-06", "08:15")).overdueGraceMinutes, 75);
  assert.equal(jobQueueThresholds(hkt("2026-10-06", "08:30")).overdueGraceMinutes, 15);
});

test("the first night tick: a 21:50 HKT heartbeat is not stale at 22:30 HKT", () => {
  const now = hkt("2026-10-06", "22:30");
  const check = assessJobQueueHealth(
    jobFacts(now, {
      serviceHeartbeatAt: hkt("2026-10-06", "21:50").toISOString(),
      generalHeartbeatAt: hkt("2026-10-06", "21:50").toISOString(),
    }),
    now,
  );
  assert.equal(check.status, "healthy");
  assert.equal(check.facts.oldestHeartbeatMinutes, 40);
  // A night heartbeat is stale only past 90 minutes.
  const late = hkt("2026-10-06", "23:21");
  assert.equal(
    assessJobQueueHealth(jobFacts(late, { generalHeartbeatAt: minutesBefore(late, 91) }), late)
      .status,
    "degraded",
  );
});

test("fresh heartbeats and nothing overdue is healthy", () => {
  const now = hkt("2026-10-06", "11:00");
  const check = assessJobQueueHealth(jobFacts(now), now);
  assert.equal(check.key, "jobs.queue");
  assert.equal(check.required, false);
  assert.equal(check.status, "healthy");
  assert.deepEqual(check.facts, { overdueQueued: 0, expiredLeases: 0, oldestHeartbeatMinutes: 2 });
  assert.ok(Object.values(check.details).every((value) => value === true));
});

test("heartbeat older than 30 min → degraded", () => {
  const now = hkt("2026-10-06", "11:00");
  for (const lane of ["serviceHeartbeatAt", "generalHeartbeatAt"]) {
    const stale = assessJobQueueHealth(jobFacts(now, { [lane]: minutesBefore(now, 31) }), now);
    assert.equal(stale.status, "degraded", lane);
    assert.equal(stale.facts.oldestHeartbeatMinutes, 31);
    assert.equal(
      assessJobQueueHealth(jobFacts(now, { [lane]: minutesBefore(now, 29) }), now).status,
      "healthy",
      lane,
    );
  }
});

test("overdue work and expired leases degrade the job queue check", () => {
  const now = hkt("2026-10-06", "11:00");
  const overdue = assessJobQueueHealth(jobFacts(now, { overdueQueued: 1 }), now);
  assert.equal(overdue.status, "degraded");
  assert.equal(overdue.facts.overdueQueued, 1);
  assert.equal(assessJobQueueHealth(jobFacts(now, { expiredLeases: 2 }), now).status, "degraded");
});

test("a missing heartbeat or wake URL is degraded, never failed", () => {
  const now = hkt("2026-10-06", "11:00");
  for (const overrides of [
    { serviceHeartbeatAt: null },
    { generalHeartbeatAt: null },
    { wakeConfigured: false },
  ]) {
    const check = assessJobQueueHealth(jobFacts(now, overrides), now);
    assert.equal(check.status, "degraded", JSON.stringify(overrides));
    assert.equal(check.required, false);
    assert.equal(aggregateHealth([check]).status, "degraded");
  }
  assert.equal(
    assessJobQueueHealth(jobFacts(now, { serviceHeartbeatAt: null }), now).facts
      .oldestHeartbeatMinutes,
    null,
  );
});

test("migration approval is bound to actor, checksum, schema and expiry", async () => {
  const input = {
    migrationId: "20260715090000_test",
    checksum: "sha256:test",
    schemaFingerprint: "schema:test",
    actorStaffId: "staff-1",
  };
  const issueDeps = { secret: "test-secret", now: () => 1_000 };
  const verifyDeps = { secret: "test-secret", now: () => 1_030 };
  const token = await issueMigrationApproval(input, issueDeps);

  assert.equal((await verifyMigrationApproval(token, input, verifyDeps)).ok, true);
  for (const changed of [
    { ...input, migrationId: "other" },
    { ...input, checksum: "sha256:other" },
    { ...input, schemaFingerprint: "schema:other" },
    { ...input, actorStaffId: "other" },
  ]) {
    const result = await verifyMigrationApproval(token, changed, verifyDeps);
    assert.deepEqual(result, {
      ok: false,
      error: "MIGRATION_APPROVAL_INVALID",
    });
  }

  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
  assert.deepEqual(await verifyMigrationApproval(tampered, input, verifyDeps), {
    ok: false,
    error: "MIGRATION_APPROVAL_INVALID",
  });
  assert.deepEqual(
    await verifyMigrationApproval(token, input, {
      secret: "test-secret",
      now: () => 1_300,
    }),
    { ok: false, error: "MIGRATION_APPROVAL_INVALID" },
  );
});

test("migration checksums are stable and registry declarations are enforced", async () => {
  const statements = [{ statement: "SELECT $1::jsonb", params: [{ zebra: 1, alpha: [2, 3] }] }];
  const checksum = await computeMigrationChecksum(statements);
  assert.equal(
    checksum,
    await computeMigrationChecksum([
      { statement: "SELECT $1::jsonb", params: [{ alpha: [2, 3], zebra: 1 }] },
    ]),
  );
  assert.notEqual(checksum, await computeMigrationChecksum([{ statement: "SELECT 2" }]));

  await assert.rejects(
    () =>
      listRegisteredMigrations([
        {
          id: "test",
          checksum: "sha256:incorrect",
          dependencies: [],
          summary: "test",
          statements,
          postconditions: [],
        },
      ]),
    (error) => error?.code === "VALIDATION_ERROR",
  );
  assert.equal(
    mapControlPlaneError({ code: "MIGRATION_APPROVAL_INVALID" }).code,
    "MIGRATION_APPROVAL_INVALID",
  );
});

test("migration service revalidates schema and applies once through a transaction", async () => {
  const defaultRegistry = await listRegisteredMigrations();
  assert.equal(defaultRegistry[0].id, "20260715120000_ops_jobs_status_updated_index");

  const statements = [{ statement: "SELECT 1" }];
  const migration = {
    id: "test_migration",
    checksum: await computeMigrationChecksum(statements),
    dependencies: [],
    summary: "Test migration",
    statements,
    postconditions: [],
  };
  const tables = [
    "app_migrations",
    "staff_users",
    "staff_roles",
    "ops_audit_logs",
    "ops_jobs",
    "ops_job_attempts",
    "ops_migration_runs",
  ];
  const columns = {
    app_migrations: ["version", "applied_at"],
    staff_users: ["id"],
    staff_roles: ["staff_user_id", "role"],
    ops_audit_logs: ["id", "permission", "action", "outcome", "request_id", "metadata"],
    ops_jobs: ["id", "job_type", "payload_version", "status", "idempotency_key"],
    ops_job_attempts: ["id", "job_id", "attempt_number", "outcome"],
    ops_migration_runs: ["id", "migration_id", "checksum", "schema_fingerprint", "result"],
  };
  let applied = false;
  let schemaChanged = false;
  const failureRuns = [];
  const transactions = [];
  const audits = [];
  const queryRows = async (statement, params = []) => {
    if (statement.includes("information_schema.tables")) {
      return tables
        .concat(schemaChanged ? ["stale_marker"] : [])
        .map((table_name) => ({ table_name }));
    }
    if (statement.includes("information_schema.columns")) {
      return Object.entries(columns).flatMap(([table_name, names]) =>
        names.map((column_name) => ({ table_name, column_name })),
      );
    }
    if (statement === "SELECT version FROM app_migrations") {
      return applied ? [{ version: migration.id }] : [];
    }
    if (statement.includes("SELECT migration_id FROM ops_migration_runs")) return [];
    if (statement.includes("INSERT INTO ops_migration_runs")) {
      failureRuns.push(params);
      return [];
    }
    throw new Error(`Unexpected query: ${statement}`);
  };
  const transactionRows = async (batch) => {
    transactions.push(batch);
    applied = true;
    return batch.map(() => []);
  };
  const writeAudit = async (entry) => {
    audits.push(entry);
  };
  const actor = {
    staffId: "staff-1",
    authUserId: "auth-1",
    email: "staff@example.test",
    name: "Staff",
    roles: ["admin"],
    bootstrap: false,
  };
  const deps = {
    registry: [migration],
    approvalSecret: "test-secret",
    queryRows,
    transactionRows,
    writeAudit,
    now: () => 1_000,
  };

  const plan = await planMigration({ migrationId: migration.id, actor }, deps);
  const result = await applyMigration(
    {
      migrationId: migration.id,
      approvalToken: plan.approvalToken,
      actor,
      context: {
        requestId: crypto.randomUUID(),
        startedAt: new Date().toISOString(),
      },
    },
    deps,
  );
  assert.equal(result.status, "succeeded");
  assert.equal(transactions.length, 1);
  assert.match(transactions[0][0].statement, /pg_advisory_xact_lock/);
  assert.match(transactions[0][1].statement, /current_fingerprint/);
  assert.ok(transactions[0].some(({ statement }) => /INSERT INTO app_migrations/.test(statement)));
  assert.match(transactions[0].at(-1).statement, /INSERT INTO ops_audit_logs/);
  assert.equal(audits.length, 0);
  await assert.rejects(
    () => planMigration({ migrationId: migration.id, actor }, deps),
    (error) => error?.code === "CONFLICT_DUPLICATE",
  );

  applied = false;
  const stalePlan = await planMigration({ migrationId: migration.id, actor }, deps);
  schemaChanged = true;
  await assert.rejects(
    () =>
      applyMigration(
        {
          migrationId: migration.id,
          approvalToken: stalePlan.approvalToken,
          actor,
          context: {
            requestId: crypto.randomUUID(),
            startedAt: new Date().toISOString(),
          },
        },
        deps,
      ),
    (error) => error?.code === "MIGRATION_APPROVAL_INVALID",
  );
  assert.equal(failureRuns.length, 1);
  assert.equal(audits.at(-1).outcome, "failure");
});

test("job workers renew leases, expose checkpoints, and stop heartbeats", () => {
  const renewSource = jobsServer.renewJobLease.toString();
  const runnerSource = jobsServer.runClaimedJobs.toString();

  assert.match(renewSource, /lease_expires_at >= now/);
  // The runner drains more than one job per invocation, but claims them ONE AT
  // A TIME. claimJobs stamps a single shared lease_expires_at across a batch
  // while the runner executes serially, so a batched claim left later jobs with
  // an expired lease before they started: they could neither run, fail, nor
  // complete (renewJobLease/failJob/completeJob all require
  // lease_expires_at >= now()), were miscounted as `cancelled`, and were
  // re-queued with the attempt burned until max_attempts failed them for good.
  assert.match(runnerSource, /for \(let index = 0; index < maxJobs/);
  assert.match(runnerSource, /claimJobs\(\{ \.\.\.input, limit: 1 \}\)/);
  assert.match(runnerSource, /MAX_JOBS_PER_RUN/);
  // Stops before the serverless timeout rather than trusting a job count.
  assert.match(runnerSource, /RUN_BUDGET_MS/);
  // The batch form must not come back.
  assert.doesNotMatch(runnerSource, /claimJobs\(\{ \.\.\.input, limit \}\)/);
  assert.match(jobsServer.completeJob.toString(), /lease_expires_at >= now/);
  assert.match(jobsServer.failJob.toString(), /lease_expires_at >= now/);
  assert.doesNotMatch(jobsServer.enqueueJob.toString(), /status IN \('cancelled', 'failed'\)/);
  assert.match(jobsServer.retryJob.toString(), /status IN \('failed', 'cancelled'\)/);
  assert.match(jobsServer.retryJob.toString(), /max_attempts = attempt_count \+ 1/);
  assert.match(runnerSource, /startLeaseHeartbeat/);
  assert.match(runnerSource, /checkpoint: heartbeat\.checkpoint/);
  assert.equal(runnerSource.match(/heartbeat\.stop/g)?.length, 2);
});

test("manual job commands couple success audits to their state transitions", () => {
  for (const command of [jobsServer.retryJob, jobsServer.cancelJob]) {
    const source = command.toString();
    assert.match(source, /WITH/);
    assert.match(source, /INSERT INTO ops_audit_logs/);
    assert.match(source, /FROM (retried|cancelled)/);
  }
});

test("retryable failures back off and exhausted failures stop", () => {
  assert.deepEqual(
    jobFailureTransition({
      attemptCount: 1,
      maxAttempts: 3,
      retryable: true,
      nowMs: 1_000,
    }),
    { status: "queued", runAfterMs: 3_000 },
  );
  assert.deepEqual(
    jobFailureTransition({
      attemptCount: 3,
      maxAttempts: 3,
      retryable: true,
      nowMs: 1_000,
    }),
    { status: "failed", runAfterMs: null },
  );
  assert.deepEqual(
    jobFailureTransition({
      attemptCount: 1,
      maxAttempts: 3,
      retryable: false,
      nowMs: 1_000,
    }),
    { status: "failed", runAfterMs: null },
  );
  assert.equal(retryDelayMs(20), 15 * 60 * 1_000);
});

test("manual retry grants exactly one additional attempt", () => {
  assert.deepEqual(
    manualRetryTransition({
      status: "failed",
      attemptCount: 5,
      maxAttempts: 5,
    }),
    {
      status: "queued",
      maxAttempts: 6,
    },
  );
  assert.deepEqual(
    manualRetryTransition({
      status: "cancelled",
      attemptCount: 2,
      maxAttempts: 5,
    }),
    { status: "queued", maxAttempts: 3 },
  );
  assert.equal(
    manualRetryTransition({
      status: "succeeded",
      attemptCount: 1,
      maxAttempts: 5,
    }),
    null,
  );
});

test("only unfinished or failed jobs can be cancelled", () => {
  assert.equal(canCancelJob("queued"), true);
  assert.equal(canCancelJob("running"), true);
  assert.equal(canCancelJob("failed"), true);
  assert.equal(canCancelJob("succeeded"), false);
  assert.equal(canCancelJob("cancelled"), false);
});

test("job handlers are versioned and validate payloads before execution", () => {
  const handler = {
    jobType: "test.controlplane",
    payloadVersion: 1,
    parsePayload(input) {
      if (!input || typeof input !== "object" || typeof input.value !== "number") {
        throw Object.assign(new Error("Invalid payload"), {
          code: "VALIDATION_ERROR",
        });
      }
      return { value: input.value };
    },
    async run() {
      return { summary: { processed: 1 } };
    },
  };
  registerJobHandler(handler);
  assert.deepEqual(parseRegisteredJobPayload("test.controlplane", 1, { value: 2 }).payload, {
    value: 2,
  });
  assert.throws(
    () => parseRegisteredJobPayload("test.controlplane", 1, { value: "bad" }),
    (error) => error?.code === "VALIDATION_ERROR",
  );
  assert.equal(isRetryableJobError(retryableJobError("TIMEOUT", "Timed out")), true);
  assert.equal(isRetryableJobError(new Error("Permanent")), false);
});

test("AI knowledge handler delegates safely and marks provider timeouts retryable", async () => {
  const payload = {
    requestedByStaffId: "11111111-1111-4111-8111-111111111111",
  };
  let checkpoints = 0;
  const handler = createAiKnowledgeRebuildHandler({
    runKnowledgeRebuild: async (input) => {
      assert.deepEqual(input, payload);
      return {
        indexedSources: 4,
        indexedChunks: 12,
        embeddingDimensionFailures: 1,
      };
    },
  });
  assert.deepEqual(
    await handler.run(payload, {
      jobId: "job-1",
      attempt: 1,
      checkpoint: async () => {
        checkpoints += 1;
      },
    }),
    {
      summary: {
        indexedSources: 4,
        indexedChunks: 12,
        embeddingDimensionFailures: 1,
      },
    },
  );

  assert.equal(checkpoints, 2);
  const timeoutHandler = createAiKnowledgeRebuildHandler({
    runKnowledgeRebuild: async () => {
      throw Object.assign(new Error("Provider timed out"), {
        code: "INTEGRATION_TIMEOUT",
      });
    },
  });
  await assert.rejects(
    () =>
      timeoutHandler.run(payload, {
        jobId: "job-2",
        attempt: 1,
        checkpoint: async () => {},
      }),
    (error) => isRetryableJobError(error) && error.code === "AI_KNOWLEDGE_REBUILD_TIMEOUT",
  );
});

test("WozTell campaign handler maps timeout to retry and permanent rejection to failure", async () => {
  const payload = { campaignId: "11111111-1111-4111-8111-111111111111" };
  const success = createWoztellCampaignDeliveryHandler({
    deliverCampaign: async () => ({
      sent: 3,
      blocked: 1,
      failed: 0,
      checked: 4,
    }),
  });
  assert.deepEqual(await success.run(payload, { jobId: "job-1", attempt: 1 }), {
    summary: { sent: 3, blocked: 1, failed: 0, checked: 4 },
  });

  const timeout = createWoztellCampaignDeliveryHandler({
    deliverCampaign: async () => {
      throw Object.assign(new Error("timeout"), {
        code: "WOZTELL_PROVIDER_TIMEOUT",
      });
    },
  });
  await assert.rejects(
    () => timeout.run(payload, { jobId: "job-2", attempt: 1 }),
    (error) => isRetryableJobError(error) && error.code === "WOZTELL_CAMPAIGN_RETRYABLE",
  );

  const rejected = createWoztellCampaignDeliveryHandler({
    deliverCampaign: async () => ({
      sent: 0,
      blocked: 0,
      failed: 1,
      checked: 1,
    }),
  });
  await assert.rejects(
    () => rejected.run(payload, { jobId: "job-3", attempt: 1 }),
    (error) => error?.code === "WOZTELL_CAMPAIGN_REJECTED" && !isRetryableJobError(error),
  );

  // FX-10b: a paused campaign must not be retried by the job runner -- the
  // job fails visibly with the pause code and staff resume from 待審核.
  const paused = createWoztellCampaignDeliveryHandler({
    deliverCampaign: async () => {
      throw Object.assign(new Error("paused"), {
        code: "WOZTELL_CAMPAIGN_PAUSED",
        reason: "WOZTELL_AUTH_REJECTED",
      });
    },
  });
  await assert.rejects(
    () => paused.run(payload, { jobId: "job-4", attempt: 1 }),
    (error) => error?.code === "WOZTELL_CAMPAIGN_PAUSED" && !isRetryableJobError(error),
  );
});

// enqueueJob returns the existing job on a duplicate key without re-arming it.
// A campaign-stable key would still prevent a later queue run from creating
// fresh work after the previous job succeeded or exhausted its attempts.
test("campaign delivery idempotency key is scoped to a queue run, not the campaign", async () => {
  const { campaignDeliveryIdempotencyKey } = await import("./jobs.ts");

  const campaign = "11111111-1111-4111-8111-111111111111";
  const firstRun = "2026-08-11T02:00:00.000Z";
  const secondRun = "2026-08-11T09:30:00.000Z";

  // Same run enqueued twice (admin button racing the send-queue cron) collapses
  // to one job -- this is what stops a campaign being delivered twice.
  assert.equal(
    campaignDeliveryIdempotencyKey(campaign, firstRun),
    campaignDeliveryIdempotencyKey(campaign, firstRun),
  );

  // A later re-queue of the same campaign is a DIFFERENT job.
  assert.notEqual(
    campaignDeliveryIdempotencyKey(campaign, firstRun),
    campaignDeliveryIdempotencyKey(campaign, secondRun),
  );

  assert.match(campaignDeliveryIdempotencyKey(campaign, firstRun), /^woztell\.campaign\.deliver:/);
});

// The two enqueue paths do NOT hand over the same string for the same row: the
// admin route passes the driver's Date via toISOString()
// ("2026-08-11T02:00:00.000Z"), while the send-queue cron reads
// timestamptz::text from Postgres ("2026-08-11 02:00:00+00", with microseconds).
// Interpolating those verbatim produced two different keys for ONE queue run,
// so both paths enqueued and the campaign was delivered twice -- billably, to
// real customers. The key normalises to epoch millis so representation drift on
// either side cannot resurrect that.
test("both enqueue paths derive the same key from the same queue run", async () => {
  const { campaignDeliveryIdempotencyKey } = await import("./jobs.ts");
  const campaign = "11111111-1111-4111-8111-111111111111";

  const fromAdminRoute = "2026-08-11T02:00:00.000Z";
  const fromCronSql = "2026-08-11 02:00:00+00";
  const fromCronSqlWithMicroseconds = "2026-08-11 02:00:00.000123+00";

  assert.equal(
    campaignDeliveryIdempotencyKey(campaign, fromAdminRoute),
    campaignDeliveryIdempotencyKey(campaign, fromCronSql),
  );
  assert.equal(
    campaignDeliveryIdempotencyKey(campaign, fromAdminRoute),
    campaignDeliveryIdempotencyKey(campaign, fromCronSqlWithMicroseconds),
  );

  // An unparseable value must not collapse every campaign onto one key, which
  // would silently suppress real enqueues.
  assert.notEqual(
    campaignDeliveryIdempotencyKey(campaign, "garbage"),
    campaignDeliveryIdempotencyKey(campaign, "other-garbage"),
  );
});

test("the send-queue cron falls back to an immutable timestamp, not updated_at", () => {
  const cron = readFileSync("src/routes/api.admin.jobs.send-queue.ts", "utf8");

  // saveAdminCampaign writes status unconditionally, so a campaign can be
  // 'queued' with reviewed_at still NULL. updated_at changes on every later
  // write and would hand the cron a fresh key -- and a fresh delivery job --
  // after any edit.
  assert.match(
    cron,
    /COALESCE\(campaign\.reviewed_at, campaign\.created_at\)::text AS queue_run_at/,
  );
  assert.doesNotMatch(cron, /COALESCE\(campaign\.reviewed_at, campaign\.updated_at\)/);
});

test("re-materializing a campaign never re-queues a possibly-delivered recipient", () => {
  const source = readFileSync("src/lib/neon/admin-data.server.ts", "utf8");
  const start = source.indexOf("INSERT INTO whatsapp_campaign_recipients (campaign_id");
  const clause = source.slice(
    start,
    source.indexOf("[campaignId, uniqueEligibleContactIds]", start),
  );

  assert.notEqual(start, -1);
  // WOZTELL_DELIVERY_UNKNOWN means the provider took the message but never
  // confirmed the outcome, so the customer may already have it. Re-queueing
  // sends (and bills) a second real WhatsApp message.
  assert.match(
    clause,
    /error = 'WOZTELL_DELIVERY_UNKNOWN'\s+THEN whatsapp_campaign_recipients\.status/,
  );
  assert.match(
    clause,
    /error = 'WOZTELL_DELIVERY_UNKNOWN'\s+THEN whatsapp_campaign_recipients\.error/,
  );
});

test("the queue flip re-asserts the same statuses canQueueAdminCampaign accepts", () => {
  const source = readFileSync("src/lib/neon/admin-data.server.ts", "utf8").replaceAll("\r\n", "\n");
  const queue = source.slice(source.indexOf("\nasync function queueAdminCampaign("));
  const start = queue.indexOf("UPDATE whatsapp_campaigns c");
  const clause = queue.slice(start, queue.indexOf("RETURNING c.id", start));

  assert.notEqual(start, -1);
  // Accepting 'draft' here contradicted the gate above it, so a concurrent
  // save-back-to-draft mid-queue still sent. Check the IN list itself rather
  // than the whole clause, which legitimately mentions 'draft' in a comment.
  const statusIn = clause.match(/AND c\.status IN \(([^)]*)\)/);
  assert.ok(statusIn, "queue flip must re-assert c.status");
  assert.equal(statusIn[1].trim(), "'review', 'scheduled'");
});

// Keyset cursors are built from a to_char(... 'US') column, not from the
// millisecond-truncated display value. Feeding a truncated timestamp back into
// `(created_at, id) < (...)` silently skipped every row whose true timestamp
// fell between the truncated and actual value -- audit entries and jobs
// vanished across page boundaries with no error.
test("keyset cursors carry microsecond precision, not truncated ISO strings", () => {
  const audit = readFileSync("src/lib/control-plane/audit.server.ts", "utf8");
  const jobs = readFileSync("src/lib/control-plane/jobs.server.ts", "utf8");

  for (const [name, source] of [
    ["audit.server.ts", audit],
    ["jobs.server.ts", jobs],
  ]) {
    assert.match(
      source,
      /to_char\(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'\) AS created_at_cursor/,
      `${name} must select a microsecond-precision cursor column`,
    );
    assert.match(source, /created_at_cursor/, `${name} must use that column for the cursor`);
  }

  // The cursor must not be rebuilt from the truncated display field.
  assert.doesNotMatch(audit, /encodeAuditCursor\(\{ createdAt: last\.created_at,/);
  assert.doesNotMatch(jobs, /encodeJobCursor\(\{ createdAt: last\.createdAt,/);
});
function injectedLeaseRecovery({ renewed = false, fail = false, alreadyFailed = false } = {}) {
  const job = {
    id: "job",
    job_type: "woztell.campaign.deliver",
    payload: { campaignId: "campaign" },
    status: alreadyFailed ? "failed" : "running",
    attempt_count: 5,
    max_attempts: 5,
    lease_owner: alreadyFailed ? null : "worker",
    previous_worker: "worker",
  };
  const recipients = [
    {
      id: "reserved",
      status: "sending",
      claim_job_id: "job",
      claim_worker_id: "worker",
      claim_attempt: 5,
      dispatch_started_at: "reserved",
    },
    {
      id: "undispatched",
      status: "sending",
      claim_job_id: "job",
      claim_worker_id: "worker",
      claim_attempt: 5,
      dispatch_started_at: null,
    },
    {
      id: "new-owner",
      status: "sending",
      claim_job_id: "job",
      claim_worker_id: "worker",
      claim_attempt: 6,
      dispatch_started_at: null,
    },
  ];
  const calls = [];
  let audits = 0;
  const db = {
    queryRows: async (sql) => {
      calls.push(sql);
      return sql.includes("terminal_campaign_candidates") ? [job] : [];
    },
    transactionRows: async (statements) => {
      calls.push(statements);
      assert.match(statements[0].statement, /whatsapp_campaigns[\s\S]*FOR UPDATE/);
      const recovery = statements[1].statement;
      assert.match(recovery, /claim_job_id = recovered.id/);
      assert.match(recovery, /claim_worker_id = recovered.previous_worker/);
      assert.match(recovery, /claim_attempt = recovered.attempt_count/);
      assert.match(recovery, /lease_expires_at < clock_timestamp\(\)/);
      assert.match(recovery, /attempt_count = \$3/);
      if (renewed) return [[], [], []];
      if (fail) throw Error("injected_audit_failure");
      for (const r of recipients)
        if (r.claim_attempt === 5) {
          r.status = "failed";
          r.error = r.dispatch_started_at
            ? "WOZTELL_DELIVERY_UNKNOWN"
            : "WOZTELL_DELIVERY_ATTEMPTS_EXHAUSTED";
          audits++;
        }
      job.status = "failed";
      return [[], [{ ...job }], []];
    },
  };
  const source = jobsServer.recoverExpiredLeases
    .toString()
    .replace('await import("../neon/db.server.ts")', "db");
  const run = new Function("db", `return (${source})`)(db);
  return {
    run,
    recipients,
    calls,
    job,
    get audits() {
      return audits;
    },
  };
}
test("exhausted campaign lease recovery terminates reserved and undispatched exact claims without another handler", async () => {
  const fixture = injectedLeaseRecovery();
  await fixture.run();
  assert.equal(fixture.recipients[0].error, "WOZTELL_DELIVERY_UNKNOWN");
  assert.equal(fixture.recipients[1].error, "WOZTELL_DELIVERY_ATTEMPTS_EXHAUSTED");
  assert.equal(fixture.recipients[2].status, "sending");
  assert.equal(fixture.audits, 2);
});
test("campaign terminal cleanup also reconciles already failed expired jobs", async () => {
  const fixture = injectedLeaseRecovery({ alreadyFailed: true });
  await fixture.run();
  assert.equal(fixture.recipients[0].status, "failed");
  assert.equal(fixture.recipients[1].status, "failed");
});
test("lease renewed after recovery discovery leaves recipient claims untouched", async () => {
  const fixture = injectedLeaseRecovery({ renewed: true });
  await fixture.run();
  assert.ok(fixture.recipients.every((r) => r.status === "sending"));
  assert.equal(fixture.audits, 0);
});
test("terminal cleanup audit failure propagates without partial successful recovery", async () => {
  const fixture = injectedLeaseRecovery({ fail: true });
  await assert.rejects(fixture.run(), /injected_audit_failure/);
  assert.equal(fixture.job.status, "running");
  assert.ok(fixture.recipients.every((r) => r.status === "sending"));
});

test("terminal campaign recovery preserves lock order, dispatched ambiguity, and generic retry isolation", () => {
  const source = jobsServer.recoverExpiredLeases.toString();
  assert.ok(
    source.indexOf("SELECT c.id FROM whatsapp_campaigns") < source.indexOf("FOR UPDATE OF j"),
  );
  assert.match(source, /dispatch_job_id=recovered.id/);
  assert.match(source, /dispatch_worker_id=recovered.previous_worker/);
  assert.match(source, /dispatch_attempt=recovered.attempt_count/);
  assert.match(
    source,
    /AND NOT \(job_type='woztell.campaign.deliver' AND attempt_count >= max_attempts\)/,
  );
  assert.match(source, /INSERT INTO audit_logs/);
  assert.match(source, /FROM recipients RETURNING id/);
  assert.match(source, /other.status='queued'/);
  assert.match(source, /r.status='sending'/);
  assert.doesNotMatch(source, /sendWoztellResponse|deliverWoztellCampaign/);
  assert.doesNotMatch(source, /SET[\s\S]*dispatch_started_at\s*=/);
});

test("jobs list can be read by id: validated UUIDs, capped at 25, read-only and same permission", async () => {
  const { MAX_JOB_ID_FILTER, parseJobIdsParam } = await import("./job-ids-filter.ts");
  const a = "40000000-0000-4000-8000-000000000001";
  const b = "40000000-0000-4000-8000-000000000002";
  assert.deepEqual(parseJobIdsParam(`${a},${b}`), [a, b]);
  assert.deepEqual(parseJobIdsParam(`${a},${a.toUpperCase()}`), [a]);
  assert.equal(parseJobIdsParam("not-a-uuid"), null);
  assert.equal(parseJobIdsParam(`${a},`), null);
  assert.equal(parseJobIdsParam(`${a}' OR 1=1`), null);
  const many = Array.from(
    { length: MAX_JOB_ID_FILTER + 1 },
    (_, i) => `40000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
  assert.equal(parseJobIdsParam(many.slice(0, MAX_JOB_ID_FILTER).join(",")).length, 25);
  assert.equal(parseJobIdsParam(many.join(",")), null);
  const route = readFileSync("src/routes/api.admin.control-plane.jobs.ts", "utf8");
  const server = readFileSync("src/lib/control-plane/jobs.server.ts", "utf8");
  assert.match(route, /requireStaffPermission\(request, "system\.jobs\.read"\)/);
  assert.match(route, /parseJobIdsParam/);
  assert.match(server, /\$6::uuid\[\] IS NULL OR id = ANY\(\$6::uuid\[\]\)/);
  assert.match(server, /input\.ids\?\.length \? input\.ids\.slice\(0, 25\) : null/);
});
