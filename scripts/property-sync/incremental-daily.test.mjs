import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeIncrementalPayload,
  acceptedMarkers,
  validateAcceptance,
  safeSummary,
  prepareRecoveredCapture,
  runProcess,
  reconcileUnknownReceipt,
  publicationRetryPairs,
  cacheWithPublicationRetries,
  requestAssetForBundle,
  recoveryPublicationAsset,
  verifyRecoveryBinding,
  withdrawnPublicationAliases,
  explicitTerminalPublications,
  candidateRetryPairs,
  publicationFromCandidates,
  failureClass,
  failureFrames,
} from "./incremental-daily.mjs";
import { hashPayload } from "../../src/lib/mls/ingestion-contract.mjs";
import { incrementalBatch } from "../../src/lib/mls/incremental-test-fixtures.mjs";
import { ingestSnapshot } from "../../src/lib/mls/ingestion-service.mjs";
import { publishDaily } from "../../src/lib/mls/daily-publication.mjs";

test("withdrawal recovery binds every receipt identity to the current detail page across sale and rent", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(`CREATE TYPE deal_type AS ENUM ('sale','rent');
      CREATE TABLE properties(id text,deal_type deal_type,status text,source_authority text,
        source_updated_at timestamp,last_seen_at timestamp,updated_at timestamp,created_at timestamp);
      CREATE TABLE property_public_members(property_id text,public_listing_no text);
      INSERT INTO properties(id,deal_type,status,source_authority) VALUES
        ('retired','sale','offline','28hse'),('legacy','sale','active',null),
        ('closed','sale','inactive','28hse'),('other','rent','active',null),
        ('sold','sale','sold','28hse');
      INSERT INTO property_public_members VALUES ('retired','A'),('legacy','A'),('closed','B'),('other','B'),('sold','C');`);
    const item = (publicListingNo, propertyId, dealType = "sale") => ({
      publicListingNo,
      propertyId,
      dealType,
    });
    assert.deepEqual(
      await withdrawnPublicationAliases(db, [
        item("A", "retired"),
        item("B", "closed"),
        item("C", "sold"),
      ]),
      new Set(["A"]),
    );
    for (const other of [item("A", "missing"), item("A", "closed"), item("A", "retired", "rent")]) {
      assert.deepEqual(
        await withdrawnPublicationAliases(db, [item("A", "retired"), other]),
        new Set(),
      );
    }
  } finally {
    await db.close();
  }
});

test("fresh withdrawn expectations require matching explicit terminal detail for every reported offering on a URL", () => {
  const report = {
    sourceId: "123",
    propertyNo: "A000001",
    publicListingNo: "alias-1",
    dealType: "sale",
  };
  const raw = {
    property_id: "123",
    agency_property_no: "A000001",
    deal_type: "sale",
    source_status: "delisted",
    source_status_reason: "sold",
  };
  assert.deepEqual(explicitTerminalPublications([report], [raw]), [report]);
  for (const change of [
    { source_status: "active" },
    { source_status_reason: null },
    { property_id: "124" },
    { deal_type: "rent" },
    { agency_property_no: "A000002" },
  ])
    assert.deepEqual(explicitTerminalPublications([report], [{ ...raw, ...change }]), []);
  assert.deepEqual(
    explicitTerminalPublications([report, { ...report, dealType: "rent" }], [raw]),
    [],
  );
});

function collectorPayload({ empty = false } = {}) {
  const payload = incrementalBatch(empty ? { candidates: [], listings: [] } : {});
  const old = payload.meta.incremental;
  payload.meta.full_snapshot = false;
  payload.meta.incremental = {
    mode: old.mode,
    index_complete: true,
    index_seen_at: old.index_started_at,
    index_started_at: old.index_started_at,
    index_finished_at: old.index_finished_at,
    index_membership: old.index_membership.map((row) => ({
      property_id: row.property_id,
      deal_type: row.deal_type,
      index_fingerprint: row.fingerprint,
    })),
    selected_candidates: old.candidates.map((row) => ({
      property_id: row.property_id,
      deal_type: row.deal_type,
      index_fingerprint: row.fingerprint,
      reasons: ["changed"],
      status: "fetched",
    })),
    pending_candidates: [],
  };
  payload.listings.forEach((row) => {
    row.detail_fetched_at = row.captured_at;
  });
  return payload;
}

test("immutable bundle maps to the schema-compatible exact JSON request reference", () => {
  assert.equal(
    requestAssetForBundle("incremental-bundle-43486723927-1.tar.gz"),
    "request-43486723927-1.json",
  );
  for (const value of ["../request.json", "request-123-1.json", "incremental-bundle-123-0.tar.gz"])
    assert.throws(() => requestAssetForBundle(value), /INVALID_INCREMENTAL_BUNDLE_ASSET/);
});

test("lost apply responses keep uncertainty and reconcile only the exact committed receipt", async () => {
  await assert.rejects(
    runProcess(process.execPath, [
      "-e",
      "console.error(JSON.stringify({success:false,error:'OUTCOME_UNKNOWN',status:503}));process.exit(1)",
    ]),
    (error) => error.code === "OUTCOME_UNKNOWN",
  );
  const payload = normalizeIncrementalPayload(collectorPayload());
  const response = {
    receipt_id: "native",
    success: true,
    incremental: true,
    incremental_mode: "index-delta-v1",
    full_snapshot: false,
  };
  let reads = 0;
  const receipt = await reconcileUnknownReceipt(payload, {
    read: async (id, request) => {
      reads++;
      assert.equal(id, null);
      assert.equal(request, payload);
      return { id: "native", payload_hash: hashPayload(payload), response, full_snapshot: false };
    },
  });
  assert.equal(reads, 1);
  assert.equal(receipt.reconciled, true);
  await assert.rejects(
    reconcileUnknownReceipt(payload, {
      read: async () => {
        throw Error("read unavailable");
      },
    }),
    /OUTCOME_UNKNOWN/,
  );
  await assert.rejects(
    reconcileUnknownReceipt(payload, {
      read: async () => ({
        id: "native",
        payload_hash: "other",
        response,
        full_snapshot: false,
      }),
    }),
    /OUTCOME_UNKNOWN/,
  );
});

test("publication budget carries retry IDs forward without changing verified cache facts", () => {
  const cache = {
    entries: {
      "28hse:agent:540:sale:123": {
        property_id: "123",
        deal_type: "sale",
        detail_fetched_at: "2026-11-01T00:00:00Z",
        detail_record: { price: 5000000 },
        pending_retry: false,
      },
    },
  };
  const pairs = publicationRetryPairs({
    held: [
      { sourceId: "123", dealType: "sale", reason: "daily_publication_limit" },
      { sourceId: "456", dealType: "sale", reason: "staff_or_source_review" },
      { sourceId: "789", dealType: "rent", reason: "source_authority_write_failed" },
      { sourceId: "790", dealType: "sale", reason: "publication_not_attempted" },
    ],
  });
  assert.deepEqual(pairs, [
    { property_id: "123", deal_type: "sale" },
    { property_id: "789", deal_type: "rent" },
    { property_id: "790", deal_type: "sale" },
  ]);
  const next = cacheWithPublicationRetries(cache, pairs);
  assert.equal(next.entries["28hse:agent:540:sale:123"].pending_retry, true);
  assert.equal(cache.entries["28hse:agent:540:sale:123"].pending_retry, false);
  assert.equal(
    next.entries["28hse:agent:540:sale:123"].detail_fetched_at,
    cache.entries["28hse:agent:540:sale:123"].detail_fetched_at,
  );
  assert.deepEqual(next.entries["28hse:agent:540:sale:123"].detail_record, { price: 5000000 });
});

test("stuck receipts recover only from the exact frozen bundle the database accepted", () => {
  const payload = collectorPayload();
  const padded = payload.scraped_at.replace(
    /(\.\d{1,6})?Z$/,
    (_, fraction) => "." + (fraction?.slice(1) ?? "").padEnd(6, "0") + "Z",
  );
  const authority = {
    incremental_receipt_id: "ea9efde8-1bb2-4d8e-9242-4ac9a3faca99",
    receipt_id: "551a967a-c93c-4f32-9b30-9b7b9ea49e72",
    last_incremental_scraped_at: padded,
  };
  const receipt = {
    id: authority.incremental_receipt_id,
    payload_hash: hashPayload(payload),
    full_snapshot: false,
    response: {
      success: true,
      incremental: true,
      incremental_mode: "index-delta-v1",
      full_snapshot: false,
      receipt_id: authority.incremental_receipt_id,
      scraped_at: payload.scraped_at,
    },
  };
  assert.doesNotThrow(() => verifyRecoveryBinding(authority, receipt, payload));
  for (const [edit, code] of [
    [(row) => (row.id = "other"), /INCREMENTAL_RECOVERY_RECEIPT_MISMATCH/],
    [(row) => (row.payload_hash = "0".repeat(64)), /INCREMENTAL_RECOVERY_BUNDLE_MISMATCH/],
    [(row) => (row.full_snapshot = true), /INCREMENTAL_RECOVERY_AUTHORITY_MISMATCH/],
    [(row) => (row.response.incremental = false), /INCREMENTAL_RECOVERY_AUTHORITY_MISMATCH/],
    [(row) => (row.response.receipt_id = "other"), /INCREMENTAL_RECOVERY_AUTHORITY_MISMATCH/],
    [
      (row) => (row.response.scraped_at = "2026-11-15T00:00:00Z"),
      /INCREMENTAL_RECOVERY_AUTHORITY_MISMATCH/,
    ],
  ]) {
    const candidate = structuredClone(receipt);
    edit(candidate);
    assert.throws(() => verifyRecoveryBinding(authority, candidate, payload), code);
  }
  assert.throws(
    () => verifyRecoveryBinding({ ...authority, incremental_receipt_id: null }, receipt, payload),
    /INCREMENTAL_RECOVERY_NOT_REQUIRED/,
  );
});

test("a publication that never wrote a report still retries every accepted candidate", () => {
  const payload = {
    meta: {
      incremental: {
        candidates: [
          { property_id: "123", deal_type: "sale" },
          { property_id: "456", deal_type: "rent" },
          { property_id: "not-numeric", deal_type: "sale" },
          { property_id: "789", deal_type: "other" },
        ],
      },
    },
  };
  const candidates = candidateRetryPairs(payload);
  assert.deepEqual(candidates, [
    { property_id: "123", deal_type: "sale" },
    { property_id: "456", deal_type: "rent" },
  ]);
  const publication = publicationFromCandidates("receipt-1", payload);
  assert.equal(publication.receiptId, "receipt-1");
  assert.deepEqual(publication.published, []);
  assert.deepEqual(publication.unknown, []);
  assert.equal(publication.publicationNotAttempted, true);
  assert.deepEqual(
    publicationRetryPairs(publication),
    candidates.map((pair) => ({ property_id: pair.property_id, deal_type: pair.deal_type })),
  );
  assert.deepEqual(
    candidateRetryPairs({
      meta: { incremental: { candidates: [{ property_id: "x", deal_type: "sale" }] } },
    }),
    [],
  );
});

test("operator failure classification never leaks the error message", () => {
  const coded = Object.assign(new Error("secret price 5,000,000"), {
    code: "23505",
    constraint: "properties_listing_no_key",
  });
  const classified = failureClass(coded);
  assert.match(classified, /SQLSTATE:23505/);
  assert.match(classified, /CONSTRAINT:properties_listing_no_key/);
  assert.doesNotMatch(classified, /secret|5,000,000/);
  assert.equal(failureClass(new Error("raw provider text")), "CLASS:UNCLASSIFIED");
  assert.equal(
    failureClass(Object.assign(new Error("OUTCOME_UNKNOWN"), { code: "X" })),
    "CLASS:CODED",
  );
  assert.equal(
    failureClass(
      Object.assign(new TypeError("fetch failed"), {
        cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
      }),
    ),
    "NAME:TypeError,CAUSE:UND_ERR_CONNECT_TIMEOUT",
  );
  const traced = new Error("secret scraped price");
  traced.stack = [
    "TypeError: secret scraped price",
    "    at authorityRecordsFromEvidence (file:///repo/src/lib/mls/source-authority-publication.mjs:466:20)",
    "    at reconcileSourceAuthority (file:///repo/src/lib/mls/source-authority-publication.mjs:450:30)",
    "    at async main (file:///repo/scripts/property-sync/incremental-daily.mjs:1100:5)",
    "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
  ].join("\n");
  const frames = failureFrames(traced);
  assert.deepEqual(frames, [
    "src/lib/mls/source-authority-publication.mjs:466",
    "src/lib/mls/source-authority-publication.mjs:450",
    "scripts/property-sync/incremental-daily.mjs:1100",
  ]);
  assert.doesNotMatch(frames.join(","), /secret/);
  const foreign = Object.assign(new Error("x"), {
    stack: "Error: x\n    at foo (node:internal/process/task_queues:105:5)",
  });
  assert.deepEqual(failureFrames(foreign), []);
});

test("a recovered cache with no pending retries cannot collide with collector output or leak historical counts", async () => {
  const root = await mkdtemp(join(tmpdir(), "recovered-capture-"));
  const authority = { receipt_id: "base", incremental_receipt_id: "previous" };
  try {
    const deps = {
      context: {},
      journal: async () => {},
      rebind: async (path) => {
        await mkdir(join(path, "bundle"));
        await writeFile(join(path, "bundle/cache-next.json"), '{"entries":{}}');
        await writeFile(join(path, "receipt.json"), '{"receipt_id":"previous"}');
        await writeFile(join(path, "publication.json"), '{"published":[{}]}');
        return { authority, publication: { held: [] } };
      },
    };
    await prepareRecoveredCapture(root, "frozen", authority, deps);
    const prepared = JSON.parse(await readFile(join(root, "prepared.json")));
    assert.equal(prepared.replay, false);
    assert.notEqual(prepared.cache, join(root, "bundle/cache-next.json"));
    assert.deepEqual(JSON.parse(await readFile(prepared.cache)), { entries: {} });
    await safeSummary(root);
    const summary = JSON.parse(await readFile(join(root, "summary.json")));
    assert.equal(summary.published, 0);
    assert.equal(summary.receiptId, null);
    assert.equal(summary.privateBundle, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recovery derives publication evidence from the frozen bundle name only", () => {
  assert.equal(
    recoveryPublicationAsset("incremental-bundle-43825983129-1.tar.gz"),
    "incremental-publication-43825983129-1.json",
  );
  for (const invalid of ["incremental-bundle-1.tar.gz", "../incremental-bundle-1-1.tar.gz", ""])
    assert.throws(() => recoveryPublicationAsset(invalid), /INVALID_INCREMENTAL_RECOVERY_BUNDLE/);
});

test("Python evidence normalizes to a guarded partial request without modifying original data", async () => {
  const original = collectorPayload(),
    before = structuredClone(original);
  const wire = normalizeIncrementalPayload(original);
  assert.deepEqual(original, before);
  assert.equal(wire.listings[0].captured_at, original.listings[0].detail_fetched_at);
  const receipt = await ingestSnapshot(wire, { incremental: true });
  assert.equal(receipt.full_snapshot, false);
  assert.equal(receipt.incremental, true);
  assert.equal(receipt.summary.fresh_detail_count, 1);
  await assert.rejects(ingestSnapshot(wire), /incremental_mode_required/);
});

test("complete unchanged membership produces zero fresh rows rather than copying cached details", async () => {
  const wire = normalizeIncrementalPayload(collectorPayload({ empty: true }));
  const receipt = await ingestSnapshot(wire, { incremental: true });
  assert.equal(wire.listings.length, 0);
  assert.equal(receipt.summary.fresh_detail_count, 0);
  assert.equal(receipt.summary.index_offer_count, 1);
  assert.equal(receipt.full_snapshot, false);
});

test("partial index, failed candidates, pending required details, and stale reused captures are rejected", () => {
  for (const edit of [
    (payload) => {
      payload.meta.incremental.index_complete = false;
    },
    (payload) => {
      payload.meta.incremental.selected_candidates[0].status = "error";
    },
    (payload) => {
      payload.meta.incremental.pending_candidates = [{ property_id: "456" }];
    },
    (payload) => {
      payload.listings[0].detail_fetched_at = "2026-09-06T01:00:00Z";
    },
  ]) {
    const payload = collectorPayload();
    edit(payload);
    assert.throws(() => normalizeIncrementalPayload(payload));
  }
});

test("cache selection only considers immutable acceptance markers and authority must exactly match", () => {
  assert.deepEqual(
    acceptedMarkers([
      { name: "incremental-bundle-20-1.tar.gz" },
      { name: "incremental-accepted-10-1.json", createdAt: "2026-11-10T00:00:00Z" },
      { name: "incremental-accepted-20-1.json", createdAt: "2026-11-11T00:00:00Z" },
    ]).map((row) => row.name),
    ["incremental-accepted-20-1.json", "incremental-accepted-10-1.json"],
  );
  const authority = {
    incremental_receipt_id: "inc",
    receipt_id: "full",
    last_incremental_scraped_at: "2026-11-10T00:00:00.000000Z",
  };
  const marker = {
    kind: "28hse-incremental-accepted-v1",
    receipt_id: "inc",
    full_receipt_id: "full",
    bundle_asset: "incremental-bundle-20-1.tar.gz",
    bundle_sha256: "a".repeat(64),
    scraped_at: authority.last_incremental_scraped_at,
  };
  assert.doesNotThrow(() => validateAcceptance(marker, authority));
  for (const patch of [
    { receipt_id: "old" },
    { full_receipt_id: "other" },
    { bundle_asset: "../../cache.json" },
    { bundle_sha256: "invalid" },
  ])
    assert.throws(
      () => validateAcceptance({ ...marker, ...patch }, authority),
      /AUTHORITY_MISMATCH/,
    );
});

test("publication requires a current accepted incremental receipt and keeps inactive targets held", async () => {
  const payload = normalizeIncrementalPayload(collectorPayload());
  const now = () => Date.parse("2026-09-07T02:00:00Z");
  let calls = 0;
  const missing = {
    query: async () => {
      calls++;
      return { rows: [] };
    },
  };
  await assert.rejects(
    publishDaily({ payload, client: missing, now }),
    /incremental_mode_required/,
  );
  assert.equal(calls, 0);
  await assert.rejects(
    publishDaily({ payload, client: missing, now, incremental: true }),
    /ACCEPTED_CURRENT_INCREMENTAL_RECEIPT_REQUIRED/,
  );
  const client = {
    query: async (sql) => ({
      rows: sql.includes("SELECT r.id FROM mls_ingestion_receipts")
        ? [{ id: "receipt" }]
        : [{ status: "inactive" }],
    }),
  };
  const report = await publishDaily({ payload, client, now, incremental: true, apply: true });
  assert.equal(report.published.length, 0);
  assert.equal(report.held[0].reason, "not_imported_draft");
});

test("public artifact contains counts and evidence references, never private raw report contents", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ep-incremental-summary-"));
  try {
    const bundle = join(directory, "bundle");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(bundle);
    await writeFile(
      join(bundle, "report.json"),
      JSON.stringify({
        success: true,
        index_complete: true,
        membership_count: 256,
        sale_ids_seen: 206,
        rent_ids_seen: 50,
        index_pages_verified: 20,
        candidate_counts: {
          new: 0,
          changed: 0,
          retry: 0,
          cache_expired: 0,
          contact: "PRIVATE PHONE",
        },
        selected_count: 0,
        fetched_count: 0,
        unchanged_count: 256,
        privateAddress: "PRIVATE HOME",
        errors: [{ contact: "PRIVATE PHONE" }],
      }),
    );
    await safeSummary(directory);
    const text = await readFile(join(directory, "summary.json"), "utf8");
    assert.doesNotMatch(text, /PRIVATE HOME|PRIVATE PHONE|privateAddress|contact/);
    const summary = JSON.parse(text);
    assert.equal(summary.unchangedSkipped, 256);
    assert.equal(summary.saleIdsSeen, 206);
    assert.equal(summary.rentIdsSeen, 50);
    assert.equal(summary.indexPagesVerified, 20);
    assert.equal(summary.newCandidates, 0);
    const report = JSON.parse(await readFile(join(bundle, "report.json"), "utf8"));
    await writeFile(
      join(bundle, "report.json"),
      JSON.stringify({ ...report, requests_used: 52, fetched_count: 27 }),
    );
    await writeFile(join(directory, "prepared.json"), JSON.stringify({ replay: true }));
    await safeSummary(directory);
    const replay = JSON.parse(await readFile(join(directory, "summary.json"), "utf8"));
    assert.equal(replay.reusedCapture, true);
    assert.equal(replay.providerRequests, 0);
    assert.equal(replay.detailFetched, 0);
    assert.equal(replay.captureProviderRequests, 52);
    assert.equal(replay.captureDetailFetched, 27);
  } finally {
    assert.ok(directory.startsWith(join(tmpdir(), "ep-incremental-summary-")));
    await rm(directory, { recursive: true, force: true });
  }
});

test("incremental scheduling isolates paid collection from DB credentials and legacy full ingestion", async () => {
  const { createRequire } = await import("node:module");
  const yaml = createRequire(import.meta.url)("js-yaml");
  const workflow = yaml.load(
    await readFile(
      new URL("../../.github/workflows/property-sync-daily.yml", import.meta.url),
      "utf8",
    ),
  );
  assert.match(workflow.jobs.incremental.if, /PROPERTY_SYNC_28HSE_INCREMENTAL_ENABLED/);
  assert.match(workflow.jobs.incremental.if, /incremental-shadow/);
  assert.match(workflow.jobs.incremental.if, /incremental-recover/);
  assert.match(workflow.jobs.collect.if, /!startsWith\(inputs.mode, 'incremental-'\)/);
  assert.match(workflow.jobs.ingest.if, /!startsWith\(inputs.mode, 'incremental-'\)/);
  const job = workflow.jobs.incremental;
  assert.equal(job.env.DATABASE_URL_UNPOOLED, undefined);
  const collect = job.steps.find((step) => step.id === "incremental-collect");
  assert.ok(collect.env.FIRECRAWL_API_KEY);
  assert.equal(collect.env.DATABASE_URL_UNPOOLED, undefined);
  assert.equal(collect.env.BLOB_READ_WRITE_TOKEN, undefined);
  for (const step of job.steps.filter((step) => step.env?.DATABASE_URL_UNPOOLED))
    assert.equal(step.env.FIRECRAWL_API_KEY, undefined);
  const publication = job.steps.find((step) => step.id === "incremental-publish");
  assert.equal(
    publication.if,
    "env.INCREMENTAL_APPLY == 'true' && inputs.mode != 'incremental-recover'",
  );
  assert.ok(publication.env.BLOB_READ_WRITE_TOKEN);
  // Recovery reuses the accepted receipt, so it must skip replaying stale captures
  // while still running public verification and acceptance.
  const prepare = job.steps.find((step) => step.id === "incremental-prepare");
  assert.equal(prepare.if, "inputs.mode != 'incremental-recover'");
  const recovery = job.steps.find((step) => step.id === "incremental-recover");
  assert.equal(recovery.if, "inputs.mode == 'incremental-recover'");
  assert.match(String(recovery.run), /incremental-daily\.mjs recover --replay/);
  assert.ok(recovery.env.DATABASE_URL_UNPOOLED);
  assert.equal(recovery.env.FIRECRAWL_API_KEY, undefined);
  for (const id of ["incremental-collect", "incremental-ingest"])
    assert.equal(
      job.steps.find((step) => step.id === id).if,
      "inputs.mode != 'incremental-recover'",
    );
  assert.equal(job.steps.find((step) => step.id === "incremental-verify").if, publication.if);
  const accept = job.steps.find((step) => step.id === "incremental-accept");
  assert.equal(accept.if, "env.INCREMENTAL_APPLY == 'true'");
  assert.ok(job.env.PROPERTY_SYNC_28HSE_INCREMENTAL_AUTO_RECOVERY_ENABLED);
  const source = await readFile(
    new URL("../../.github/workflows/property-sync-daily.yml", import.meta.url),
    "utf8",
  );
  assert.match(source, /- incremental-recover/);
  assert.match(source, /incremental-recover\)/);
});
