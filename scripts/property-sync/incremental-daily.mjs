import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@neondatabase/serverless";
import { hashPayload, decodeSnapshot } from "../../src/lib/mls/ingestion-contract.mjs";
import {
  normalizeHomepageInventory,
  saveHomepageInventory,
} from "../../src/lib/mls/homepage-inventory.mjs";
import { readSyncAuthority, verifyAuthorityPayload } from "../mls/read-sync-authority.mjs";
import { CURRENT_PUBLIC_OFFERING_ORDER } from "../../src/lib/neon/public-listing-query.js";
import { HSE_PUBLICATION_SOURCE } from "../../src/lib/mls/publication-source-policy.mjs";
import { verifyDailyTarget } from "../mls/verify-daily-target.mjs";

const BUNDLE = /^incremental-bundle-([0-9]+)-([0-9]+)\.tar\.gz$/;
const MARKER = /^incremental-accepted-([0-9]+)-([0-9]+)\.json$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");
const script = (name) => resolve("scripts/property-sync", name);
const python = () =>
  process.env.PROPERTY_SYNC_PYTHON ||
  (existsSync("scripts/property-sync/.venv/Scripts/python.exe")
    ? resolve("scripts/property-sync/.venv/Scripts/python.exe")
    : "python");

export function normalizeIncrementalPayload(original) {
  const payload = structuredClone(original);
  const delta = payload.meta?.incremental;
  if (
    delta?.mode !== "index-delta-v1" ||
    delta.index_complete !== true ||
    payload.meta.crawl_complete !== true ||
    delta.pending_candidates?.length
  )
    throw Error("INCREMENTAL_COLLECTION_INCOMPLETE");
  const chosen = delta.selected_candidates;
  if (!Array.isArray(chosen) || chosen.some((row) => row.status !== "fetched"))
    throw Error("INCREMENTAL_CANDIDATES_INCOMPLETE");
  const reason = (row) =>
    row.reasons.includes("new") ? "new" : row.reasons.includes("changed") ? "changed" : "refresh";
  const start = delta.index_started_at ?? delta.index_seen_at;
  const normalizedDelta = {
    mode: "index-delta-v1",
    index_membership: delta.index_membership.map((row) => ({
      property_id: row.property_id,
      deal_type: row.deal_type,
      fingerprint: row.index_fingerprint,
    })),
    candidates: chosen.map((row) => ({
      property_id: row.property_id,
      deal_type: row.deal_type,
      fingerprint: row.index_fingerprint,
      reason: reason(row),
    })),
    index_started_at: start,
    index_finished_at: delta.index_finished_at ?? delta.index_seen_at,
  };
  if (Object.hasOwn(delta, "homepage_inventory"))
    normalizedDelta.homepage_inventory = delta.homepage_inventory;
  payload.meta.incremental = normalizedDelta;
  for (const row of payload.listings) {
    row.captured_at = row.detail_fetched_at;
  }
  const decoded = decodeSnapshot(payload, { incremental: true });
  if (decoded.rejects.length || decoded.duplicates) throw Error("INCREMENTAL_DETAIL_REJECTED");
  return payload;
}

// A budget hold and a rolled-back write both leave a known ad that was never
// published. Carrying them into the next collection is what stops an item from
// being silently treated as unchanged forever. Review holds stay manual.
const RETRYABLE_PUBLICATION_HOLDS = new Set([
  "daily_publication_limit",
  "source_authority_write_failed",
  "source_owned_media_incomplete",
  // A run that died before writing any report published nothing, so every
  // candidate of its accepted request still needs a publication attempt.
  "publication_not_attempted",
]);

/**
 * Publication can die before it writes any report, in which case no per-item
 * hold names the ads that still need publishing. Every candidate in the
 * accepted request is then a retry candidate: publishing them again with fresh
 * details is harmless, skipping them would leave them unpublished forever.
 */
export function candidateRetryPairs(payload) {
  const candidates = payload?.meta?.incremental?.candidates;
  if (!Array.isArray(candidates)) return [];
  return candidates
    .filter(
      (row) =>
        /^[0-9]+$/.test(String(row?.property_id ?? "")) &&
        ["sale", "rent"].includes(row?.deal_type),
    )
    .map((row) => ({ property_id: String(row.property_id), deal_type: row.deal_type }));
}

export function publicationFromCandidates(receiptId, payload) {
  return {
    receiptId,
    authority: null,
    published: [],
    ready: [],
    held: candidateRetryPairs(payload).map((pair) => ({
      sourceId: pair.property_id,
      dealType: pair.deal_type,
      reason: "publication_not_attempted",
    })),
    unknown: [],
    publicationNotAttempted: true,
  };
}

/**
 * Repo-relative frames of a failure. File and line are code metadata; messages,
 * SQL text and scraped values never appear here.
 */
export function failureFrames(error, limit = 3) {
  const frames = [];
  for (const line of String(error?.stack ?? "").split("\n")) {
    const match = /\(?((?:src|scripts)\/[A-Za-z0-9_./-]+):(\d+):(\d+)\)?\s*$/.exec(line.trim());
    if (!match) continue;
    frames.push(`${match[1]}:${match[2]}`);
    if (frames.length >= limit) break;
  }
  return frames;
}

/** Safe, value-free classification for operator logs. */
export function failureClass(error) {
  const parts = [];
  const code = String(error?.code ?? "");
  if (/^[0-9A-Z]{5}$/.test(code)) parts.push(`SQLSTATE:${code}`);
  const name = String(error?.name ?? "");
  // "Error" is the base class and says nothing an operator can act on.
  if (name !== "Error" && /^[A-Za-z][A-Za-z.]{1,40}$/.test(name)) parts.push(`NAME:${name}`);
  const constraint = String(error?.constraint ?? "");
  if (/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(constraint)) parts.push(`CONSTRAINT:${constraint}`);
  // A wrapped provider/network failure carries its own code (e.g. UND_ERR_CONNECT_TIMEOUT);
  // the code only ever reaches operator logs through this validated, value-free label.
  const causeCode = String(error?.cause?.code ?? "");
  if (/^[A-Za-z0-9_]{1,40}$/.test(causeCode)) parts.push(`CAUSE:${causeCode}`);
  return parts.length
    ? parts.join(",")
    : "CLASS:" + (/^[A-Z_]+$/.test(error?.message ?? "") ? "CODED" : "UNCLASSIFIED");
}
export function publicationRetryPairs(report) {
  return (report?.held ?? [])
    .filter((row) => RETRYABLE_PUBLICATION_HOLDS.has(row.reason))
    .map((row) => ({ property_id: row.sourceId, deal_type: row.dealType }));
}
export function cacheWithPublicationRetries(cache, pairs) {
  if (!Array.isArray(pairs) || pairs.length > 10000) throw Error("INVALID_PUBLICATION_RETRY_PAIRS");
  const next = structuredClone(cache);
  for (const row of pairs) {
    if (!/^[0-9]+$/.test(row?.property_id ?? "") || !["sale", "rent"].includes(row.deal_type))
      throw Error("INVALID_PUBLICATION_RETRY_PAIRS");
    const key = `28hse:agent:540:${row.deal_type}:${row.property_id}`;
    if (next.entries[key]) next.entries[key].pending_retry = true;
  }
  return next;
}

export function acceptedMarkers(assets) {
  return assets
    .filter((asset) => MARKER.test(asset.name))
    .sort(
      (a, b) =>
        String(b.createdAt ?? b.created_at ?? "").localeCompare(
          String(a.createdAt ?? a.created_at ?? ""),
        ) || b.name.localeCompare(a.name, "en", { numeric: true }),
    );
}

export function validateAcceptance(marker, authority) {
  if (
    marker?.kind !== "28hse-incremental-accepted-v1" ||
    !BUNDLE.test(marker.bundle_asset ?? "") ||
    !/^[a-f0-9]{64}$/.test(marker.bundle_sha256 ?? "") ||
    marker.receipt_id !== authority.incremental_receipt_id ||
    marker.full_receipt_id !== authority.receipt_id ||
    marker.scraped_at !== authority.last_incremental_scraped_at
  )
    throw Error("INCREMENTAL_CACHE_AUTHORITY_MISMATCH");
}

export function runProcess(file, args, { env = process.env, cwd = process.cwd() } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(file, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = [],
      errors = [];
    let size = 0;
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > 20 * 1024 * 1024) child.kill();
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (errors.length < 30) errors.push(chunk);
    });
    child.on("error", () => fail(Error("INCREMENTAL_PROCESS_START_FAILED")));
    child.on("exit", (code) => {
      const stdout = Buffer.concat(output).toString("utf8");
      if (code === 0 && size <= 20 * 1024 * 1024) return done(stdout);
      // The bridge emits sanitized typed errors. Preserve uncertainty without logging
      // arbitrary child stderr, private HTML, paths, tokens or command arguments.
      for (const line of [
        ...stdout.split("\n"),
        ...Buffer.concat(errors).toString("utf8").split("\n"),
      ].reverse()) {
        try {
          const result = JSON.parse(line);
          if (
            result.success === false &&
            typeof result.error === "string" &&
            /^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(result.error) &&
            !Number.isInteger(result.status)
          ) {
            const error = Error(result.error);
            error.code = result.error;
            return fail(error);
          }
          if (
            result.success === false &&
            /^[A-Za-z0-9_]{1,100}$/.test(result.error ?? "") &&
            Number.isInteger(result.status) &&
            result.status >= 400 &&
            result.status <= 599
          ) {
            const error = Error(result.error);
            error.code = result.error;
            error.status = result.status;
            return fail(error);
          }
        } catch {
          /* Non-protocol diagnostics remain private. */
        }
      }
      fail(Error("INCREMENTAL_PROCESS_FAILED"));
    });
  });
}

function evidenceRepo() {
  const repo = process.env.GH_REPO;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? ""))
    throw Error("PRIVATE_EVIDENCE_REPO_REQUIRED");
  return repo;
}
async function gh(args) {
  return runProcess("gh", args);
}
async function download(name, directory) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(name)) throw Error("INVALID_EVIDENCE_ASSET");
  await mkdir(directory, { recursive: true });
  await gh([
    "release",
    "download",
    "property-sync-evidence",
    "--repo",
    evidenceRepo(),
    "--pattern",
    name,
    "--dir",
    directory,
  ]);
  return join(directory, name);
}
async function upload(path) {
  await gh(["release", "upload", "property-sync-evidence", path, "--repo", evidenceRepo()]);
}
export function requestAssetForBundle(asset) {
  const match = /^incremental-bundle-([0-9]+)-([1-9][0-9]*)\.tar\.gz$/.exec(asset ?? "");
  if (!match) throw Error("INVALID_INCREMENTAL_BUNDLE_ASSET");
  return `request-${match[1]}-${match[2]}.json`;
}
async function pinRequestAlias(root, prepared, assets) {
  const name = requestAssetForBundle(prepared.bundle_asset);
  const body = await readFile(join(root, "bundle/request.json"));
  const path = join(root, name);
  await writeFile(path, body);
  if (!assets.some((entry) => entry.name === name)) await upload(path);
  const readback = await download(name, join(root, "request-alias-readback"));
  if (sha256(body) !== sha256(await readFile(readback)))
    throw Error("INCREMENTAL_REQUEST_ALIAS_MISMATCH");
  return { ...prepared, request_asset: name };
}
async function checkPrivateEvidence() {
  const repo = JSON.parse(await gh(["api", `repos/${evidenceRepo()}`]));
  if (repo.private !== true) throw Error("EVIDENCE_REPOSITORY_MUST_BE_PRIVATE");
  return JSON.parse(
    await gh([
      "release",
      "view",
      "property-sync-evidence",
      "--repo",
      evidenceRepo(),
      "--json",
      "assets",
    ]),
  ).assets;
}
async function py(args) {
  return runProcess(python(), args);
}
export async function verifySourceAuthorityFacts(root, payload, { run = runProcess } = {}) {
  const requestPath = join(root, "bundle/request.json");
  const evidencePath = join(root, "bundle/evidence.json");
  const proofPath = join(root, "source-authority-facts.json");
  const requestBytes = await readFile(requestPath),
    evidenceBytes = await readFile(evidencePath);
  const payloadHash = hashPayload(payload);
  if (hashPayload(JSON.parse(requestBytes.toString("utf8"))) !== payloadHash)
    throw Error("SOURCE_AUTHORITY_REQUEST_CHANGED");
  const safeEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|SystemRoot|WINDIR|TEMP|TMP|LANG|LC_ALL|VIRTUAL_ENV|PYTHONPATH)$/i.test(key),
    ),
  );
  safeEnv.PYTHONUTF8 = "1";
  await run(
    python(),
    [
      script("source_authority_verify.py"),
      "--request",
      requestPath,
      "--evidence",
      evidencePath,
      "--output",
      proofPath,
    ],
    { env: safeEnv },
  );
  const proof = await json(proofPath);
  if (
    proof.version !== "28hse-authority-semantic-v1" ||
    proof.status !== "verified" ||
    proof.request_sha256 !== sha256(requestBytes) ||
    proof.evidence_sha256 !== sha256(evidenceBytes) ||
    proof.parser_version !== payload.meta.parser_version ||
    proof.record_count !== payload.listings.length ||
    sha256(await readFile(requestPath)) !== sha256(requestBytes) ||
    sha256(await readFile(evidencePath)) !== sha256(evidenceBytes) ||
    hashPayload(payload) !== payloadHash
  )
    throw Error("SOURCE_AUTHORITY_FACT_PROOF_MISMATCH");
  return { payloadHash, parserVersion: payload.meta.parser_version, semanticProof: proof };
}
async function unpackBundle(archive, directory) {
  await py([
    script("incremental_evidence.py"),
    "unpack",
    "--archive",
    archive,
    "--directory",
    directory,
  ]);
}
async function verifyBundle(directory) {
  await py([script("incremental_evidence.py"), "verify", "--directory", directory]);
}
function nativeContext() {
  const id = process.env.GITHUB_RUN_ID,
    attempt = process.env.GITHUB_RUN_ATTEMPT;
  if (
    !/^[0-9]+$/.test(id ?? "") ||
    !/^[1-9][0-9]*$/.test(attempt ?? "") ||
    !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? "") ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    process.env.PROPERTY_SYNC_EXPECTED_BRANCH !== "main"
  )
    throw Error("UNAPPROVED_INCREMENTAL_CONTEXT");
  return { id, attempt, gitSha: process.env.GITHUB_SHA };
}
async function withReadOnlyClient(read) {
  verifyDailyTarget(
    process.env.DATABASE_URL_UNPOOLED,
    process.env.PROPERTY_SYNC_EXPECTED_DATABASE_HOST,
  );
  const client = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED,
    connectionTimeoutMillis: 15000,
    query_timeout: 30000,
  });
  client.neonConfig.webSocketConstructor = globalThis.WebSocket;
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const result = await read(client);
    await client.query("COMMIT");
    return result;
  } finally {
    await client.end();
  }
}

async function readReceipt(id, payload) {
  return withReadOnlyClient(async (client) => {
    const clause = payload ? "scraped_at=$1::timestamptz AND payload_hash=$2" : "id=$1";
    const params = payload
      ? [payload.scraped_at, hashPayload(payload), HSE_PUBLICATION_SOURCE.source]
      : [id, HSE_PUBLICATION_SOURCE.source];
    const row = (
      await client.query(
        `SELECT id,payload_hash,response,full_snapshot FROM mls_ingestion_receipts WHERE ${clause}
        AND source=$${params.length} AND scope_id='agent:540' AND policy_version='no-hermes-v2'
        AND parser_version='python-v2.2'`,
        params,
      )
    ).rows[0];
    if (!row) throw Error("INCREMENTAL_RECEIPT_NOT_FOUND");
    return row;
  });
}

// The public detail page selects one current offering per deal, then prefers an active offering.
// Only excuse a historical page when both the published identities and their public group have withdrawn.
export async function withdrawnPublicationAliases(client, published) {
  if (!published.length) return new Set();
  const { rows } = await client.query(
    `WITH report AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS r("propertyId" text, "publicListingNo" text, "dealType" text)
     ), current_offerings AS (
       SELECT DISTINCT ON (m.public_listing_no,p.deal_type) m.public_listing_no, p.status, p.id,
         p.source_authority,p.source_updated_at,p.last_seen_at,p.updated_at,p.created_at
       FROM property_public_members m JOIN properties p ON p.id=m.property_id
       WHERE m.public_listing_no IN (SELECT "publicListingNo" FROM report)
       ORDER BY m.public_listing_no,p.deal_type,${CURRENT_PUBLIC_OFFERING_ORDER}
     ), pages AS (
       SELECT DISTINCT ON (p.public_listing_no) p.public_listing_no,p.status FROM current_offerings p
       ORDER BY p.public_listing_no,(p.status='active') DESC,${CURRENT_PUBLIC_OFFERING_ORDER}
     )
     SELECT r."publicListingNo" AS alias FROM report r
     JOIN pages ON pages.public_listing_no=r."publicListingNo" AND pages.status IN ('offline','inactive','draft')
     LEFT JOIN property_public_members m ON m.public_listing_no=r."publicListingNo" AND m.property_id::text=r."propertyId"
     LEFT JOIN properties p ON p.id=m.property_id AND p.deal_type::text=r."dealType"
     GROUP BY r."publicListingNo"
     HAVING bool_and(p.id IS NOT NULL AND p.status IN ('offline','inactive','draft'))`,
    [JSON.stringify(published)],
  );
  return new Set(rows.map((row) => row.alias));
}

// Only a terminal detail from the same frozen request can expect a withdrawn URL.
// Fresh active, mixed-deal and unrecognized report entries keep strict live-page checks.
export function explicitTerminalPublications(published, listings) {
  const terminal = published.filter((item) =>
    listings.some(
      (raw) =>
        raw.property_id === item.sourceId &&
        raw.agency_property_no === item.propertyNo &&
        raw.deal_type === item.dealType &&
        raw.source_status === "delisted" &&
        ["sold", "rented"].includes(raw.source_status_reason),
    ),
  );
  const needsLivePage = new Set(
    published.filter((item) => !terminal.includes(item)).map((item) => item.publicListingNo),
  );
  return terminal.filter((item) => !needsLivePage.has(item.publicListingNo));
}

export async function prepareRecoveredCapture(
  root,
  bundleAsset,
  authority,
  { rebind = rebindAuthorityCache, journal = writeRecoveryJournal, context = nativeContext() } = {},
) {
  // The collector writes bundle/cache-next.json and the run summary reads top-level receipts.
  // Keep all historical evidence outside both paths, including when no ads require another fetch.
  const historical = join(root, "historical");
  await mkdir(historical, { recursive: true });
  const bound = await rebind(historical, bundleAsset);
  if (
    bound.authority.incremental_receipt_id !== authority.incremental_receipt_id ||
    bound.authority.receipt_id !== authority.receipt_id
  )
    throw Error("INCREMENTAL_CACHE_AUTHORITY_CHANGED");
  await journal(root, context, bound, bundleAsset);
  let cache = join(historical, "bundle/cache-next.json");
  const pairs = publicationRetryPairs(bound.publication);
  if (pairs.length) {
    const next = cacheWithPublicationRetries(await json(cache), pairs);
    cache = join(root, "cache-with-retries.json");
    await save(cache, next);
  }
  await save(join(root, "prepared.json"), { replay: false, cache });
}

export async function prepare(root, replayAsset) {
  nativeContext();
  const assets = await checkPrivateEvidence();
  const authority = await readSyncAuthority();
  await save(join(root, "authority.json"), authority);
  if (replayAsset) {
    if (!BUNDLE.test(replayAsset)) throw Error("INVALID_INCREMENTAL_REPLAY_ASSET");
    const archive = await download(replayAsset, join(root, "download"));
    await unpackBundle(archive, join(root, "bundle"));
    decodeSnapshot(await json(join(root, "bundle/request.json")), { incremental: true });
    const prepared = await pinRequestAlias(
      root,
      { replay: true, bundle_asset: replayAsset, archive },
      assets,
    );
    await save(join(root, "prepared.json"), prepared);
    return;
  }
  const incrementalIsCurrent =
    authority.incremental_receipt_id &&
    authority.last_incremental_scraped_at >= (authority.scraped_at ?? "");
  if (incrementalIsCurrent) {
    let accepted = await acceptedMarkerFor(assets, root, authority.incremental_receipt_id);
    if (!accepted && process.env.PROPERTY_SYNC_28HSE_INCREMENTAL_AUTO_RECOVERY_ENABLED === "true") {
      // Ingestion committed, publication failed, and the acceptance marker was
      // never written. Rebind that receipt's frozen bundle instead of stalling
      // every later daily run until an operator notices.
      const bundleAsset = await recoveryBundleForReceipt(
        root,
        assets,
        authority.incremental_receipt_id,
      );
      await prepareRecoveredCapture(root, bundleAsset, authority);
      return;
    }
    if (!accepted) throw Error("INCREMENTAL_CACHE_RECOVERY_REQUIRED");
    validateAcceptance(accepted, authority);
    const archive = await download(accepted.bundle_asset, join(root, "cache-download"));
    if (sha256(await readFile(archive)) !== accepted.bundle_sha256)
      throw Error("INCREMENTAL_CACHE_HASH_MISMATCH");
    await unpackBundle(archive, join(root, "accepted"));
    const request = await json(join(root, "accepted/request.json"));
    const receipt = await readReceipt(accepted.receipt_id);
    if (
      receipt.payload_hash !== hashPayload(request) ||
      receipt.full_snapshot ||
      receipt.response?.incremental !== true ||
      receipt.response?.success !== true
    )
      throw Error("INCREMENTAL_CACHE_AUTHORITY_MISMATCH");
    let cachePath = join(root, "accepted/cache-next.json");
    if (accepted.publication_retry_pairs?.length) {
      const cache = cacheWithPublicationRetries(
        await json(cachePath),
        accepted.publication_retry_pairs,
      );
      cachePath = join(root, "cache-with-retries.json");
      await save(cachePath, cache);
    }
    await save(join(root, "prepared.json"), { replay: false, cache: cachePath });
    return;
  }
  if (!authority.receipt_id) throw Error("VERIFIED_FULL_BASELINE_REQUIRED");
  const assetsPath = join(root, "release-assets.json");
  await save(assetsPath, { assets });
  // Reuse the established chronology, including approved operator baseline archives.
  const asset = (
    await py([script("daily_artifacts.py"), "latest", "--request", assetsPath])
  ).trim();
  if (!asset) throw Error("VERIFIED_FULL_BASELINE_REQUIRED");
  const baselineArchive = await download(asset, join(root, "bootstrap-download"));
  await py([
    script("daily_artifacts.py"),
    "unpack",
    "--request",
    baselineArchive,
    "--destination",
    join(root, "bootstrap"),
  ]);
  const baselinePath = join(root, "bootstrap/baseline/request.json");
  const receipt = await json(join(root, "bootstrap/baseline/receipt.json"));
  const payload = await json(baselinePath);
  verifyAuthorityPayload(authority, payload, receipt);
  // A replay's accepted archive uses the applying run ID, while its raw handoff
  // retains the original collecting run. Bind by exact request bytes, not names.
  const expectedHash = sha256(await readFile(baselinePath));
  const handoffRoot = join(root, "bootstrap-handoff");
  const handoffs = assets
    .filter((entry) => /^handoff-[A-Za-z0-9._-]+\.json$/.test(entry.name))
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  let manifest, manifestPath;
  for (const entry of handoffs.slice(0, 100)) {
    const path = await download(entry.name, handoffRoot);
    if ((await readFile(path)).length > 64 * 1024) throw Error("BOOTSTRAP_MANIFEST_TOO_LARGE");
    const candidate = await json(path);
    if (
      candidate.request?.sha256 === expectedHash &&
      candidate.runId === payload.meta.run_id &&
      candidate.source === "28hse" &&
      candidate.scopeId === "agent:540"
    ) {
      manifest = candidate;
      manifestPath = path;
      break;
    }
  }
  if (!manifest) throw Error("BOOTSTRAP_MATCHING_RAW_HANDOFF_REQUIRED");
  for (const field of ["request", "raw"]) await download(manifest[field].key, handoffRoot);
  await py([
    script("daily_artifacts.py"),
    "verify",
    "--request",
    manifestPath,
    "--root",
    handoffRoot,
  ]);
  if (hashPayload(await json(join(handoffRoot, manifest.request.key))) !== hashPayload(payload))
    throw Error("BOOTSTRAP_HANDOFF_AUTHORITY_MISMATCH");
  await save(join(root, "prepared.json"), {
    replay: false,
    baseline: baselinePath,
    raw: join(handoffRoot, manifest.raw.key),
  });
}

export async function collect(root) {
  const context = nativeContext(),
    prepared = await json(join(root, "prepared.json"));
  if (prepared.replay) return;
  // This phase receives provider/evidence credentials only, never DB or Blob credentials.
  if (process.env.DATABASE_URL_UNPOOLED || process.env.BLOB_READ_WRITE_TOKEN)
    throw Error("COLLECTOR_CREDENTIAL_BOUNDARY_VIOLATION");
  const bundle = join(root, "bundle");
  const args = [
    script("run_28hse_incremental.py"),
    "--output-dir",
    bundle,
    "--transport",
    process.env.PROPERTY_SYNC_28HSE_TRANSPORT || "firecrawl-basic",
    "--max-detail",
    process.env.PROPERTY_SYNC_INCREMENTAL_MAX_DETAIL || "100",
    "--max-requests",
    process.env.PROPERTY_SYNC_INCREMENTAL_MAX_REQUESTS || "250",
    "--cache-ttl-days",
    process.env.PROPERTY_SYNC_INCREMENTAL_CACHE_TTL_DAYS || "7",
    "--max-refresh",
    process.env.PROPERTY_SYNC_INCREMENTAL_MAX_REFRESH || "40",
  ];
  if (prepared.cache) args.push("--cache", prepared.cache);
  else args.push("--bootstrap-baseline", prepared.baseline, "--bootstrap-raw", prepared.raw);
  await py(args);
  const report = await json(join(bundle, "report.json"));
  if (report.success !== true) throw Error("INCREMENTAL_COLLECTION_INCOMPLETE");
  const payload = normalizeIncrementalPayload(await json(join(bundle, "request.json")));
  await save(join(bundle, "request.json"), payload);
  const cache = await json(join(bundle, "cache-next.json"));
  const authority = await json(join(root, "authority.json"));
  cache.authority = {
    full_receipt_id: authority.receipt_id,
    incremental_receipt_id: authority.incremental_receipt_id ?? null,
  };
  await save(join(bundle, "cache-next.json"), cache);
  const asset = `incremental-bundle-${context.id}-${context.attempt}.tar.gz`;
  const archive = join(root, asset);
  await py([
    script("incremental_evidence.py"),
    "pack",
    "--directory",
    bundle,
    "--archive",
    archive,
    "--git-sha",
    context.gitSha,
  ]);
  await upload(archive);
  // Read back immutable bytes before giving any database stage this evidence.
  const readback = await download(asset, join(root, "pin-readback"));
  if (sha256(await readFile(readback)) !== sha256(await readFile(archive)))
    throw Error("INCREMENTAL_PIN_READBACK_FAILED");
  const pinned = await pinRequestAlias(
    root,
    { ...prepared, bundle_asset: asset, archive },
    await checkPrivateEvidence(),
  );
  await save(join(root, "prepared.json"), pinned);
}

export async function reconcileUnknownReceipt(payload, { read = readReceipt } = {}) {
  try {
    const row = await read(null, payload);
    if (
      row.payload_hash === hashPayload(payload) &&
      row.full_snapshot === false &&
      row.response?.success === true &&
      row.response.incremental === true &&
      row.response.incremental_mode === "index-delta-v1" &&
      row.response.receipt_id === row.id
    )
      return { ...row.response, reconciled: true };
  } catch {
    /* Missing or unavailable readback must retain uncertainty. */
  }
  const error = Error("OUTCOME_UNKNOWN");
  error.code = "OUTCOME_UNKNOWN";
  throw error;
}

export async function ingest(root, apply) {
  await verifyBundle(join(root, "bundle"));
  const path = join(root, "bundle/request.json"),
    payload = await json(path);
  decodeSnapshot(payload, { incremental: true });
  if (Date.now() - Date.parse(payload.scraped_at) > 36 * 3600000)
    throw Error("INCREMENTAL_CAPTURE_STALE");
  const args = [
    resolve("scripts/mls/ingest-28hse-incremental.mjs"),
    "--payload",
    path,
    "--out",
    join(root, "receipt.json"),
  ];
  if (apply) args.push("--apply");
  try {
    await runProcess(process.execPath, args);
  } catch (error) {
    if (
      !apply ||
      !["OUTCOME_UNKNOWN", "INGESTION_UNAVAILABLE", "INCREMENTAL_PROCESS_FAILED"].includes(
        error.message,
      )
    )
      throw error;
    const reconciled = await reconcileUnknownReceipt(payload);
    await save(join(root, "receipt.json"), reconciled);
  }
  if (apply) {
    const context = nativeContext();
    const receiptPath = join(root, `incremental-receipt-${context.id}-${context.attempt}.json`);
    await save(receiptPath, await json(join(root, "receipt.json")));
    await upload(receiptPath);
  }
}

export async function publish(root) {
  nativeContext();
  await verifyBundle(join(root, "bundle"));
  const receipt = await json(join(root, "receipt.json"));
  if (receipt.success !== true || receipt.incremental !== true || receipt.full_snapshot !== false)
    throw Error("INCREMENTAL_RECEIPT_REQUIRED");
  verifyDailyTarget(
    process.env.DATABASE_URL_UNPOOLED,
    process.env.PROPERTY_SYNC_EXPECTED_DATABASE_HOST,
  );
  const { publishDaily } = await import("../../src/lib/mls/daily-publication.mjs");
  const { createVercelBlobStore } = await import("../../src/lib/media/vercel-blob.mjs");
  const payload = await json(join(root, "bundle/request.json"));
  const client = new Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
  client.neonConfig.webSocketConstructor = globalThis.WebSocket;
  try {
    await client.connect();
    const { reconcileSourceAuthority } =
      await import("../../src/lib/mls/source-authority-publication.mjs");
    const onReport = async (report) => {
      await save(join(root, "publication.json"), report);
    };
    const authoritative = await reconcileSourceAuthority(client, payload, {
      receiptId: receipt.receipt_id,
      evidence: await json(join(root, "bundle/evidence.json")),
      blobStore: createVercelBlobStore({
        token: process.env.SOURCE_AUTHORITY_BLOB_TOKEN || process.env.BLOB_READ_WRITE_TOKEN,
      }),
      expectedHost: process.env.SOURCE_AUTHORITY_BLOB_HOST,
      verifyFacts: () => verifySourceAuthorityFacts(root, payload),
      onReport,
    });
    const result =
      authoritative ??
      (await publishDaily({
        payload,
        client,
        apply: true,
        incremental: true,
        blobStore: createVercelBlobStore({ token: process.env.BLOB_READ_WRITE_TOKEN }),
        onReport,
      }));
    await save(join(root, "publication.json"), result);
    if (result.unknown?.length) throw Error("INCREMENTAL_PUBLICATION_OUTCOME_UNKNOWN");
  } finally {
    try {
      if (existsSync(join(root, "publication.json"))) {
        const context = nativeContext();
        const reportPath = join(
          root,
          `incremental-publication-${context.id}-${context.attempt}.json`,
        );
        await save(reportPath, await json(join(root, "publication.json")));
        await upload(reportPath);
      }
    } finally {
      await client.end();
    }
  }
}

async function defaultHomepageInventoryClient() {
  verifyDailyTarget(
    process.env.DATABASE_URL_UNPOOLED,
    process.env.PROPERTY_SYNC_EXPECTED_DATABASE_HOST,
  );
  const client = new Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
  client.neonConfig.webSocketConstructor = globalThis.WebSocket;
  return client;
}

export async function publishHomepageInventory(
  root,
  { createClient = defaultHomepageInventoryClient } = {},
) {
  const raw = await readFile(join(root, "bundle/request.json"));
  const payload = JSON.parse(raw.toString("utf8"));
  decodeSnapshot(payload, { incremental: true });
  const receiptPath = join(root, "receipt.json");
  const receipt = existsSync(receiptPath) ? await json(receiptPath) : null;
  if (receipt?.success !== true || receipt.incremental !== true || receipt.full_snapshot !== false)
    throw Error("INCREMENTAL_RECEIPT_REQUIRED");
  const delta = payload.meta?.incremental;
  if (!delta || !Object.hasOwn(delta, "homepage_inventory")) {
    const result = { state: "not-supplied" };
    await save(join(root, "homepage-inventory.json"), result);
    return result;
  }
  if (!delta.homepage_inventory) {
    const result = { state: "incomplete", error: "HOMEPAGE_INVENTORY_EVIDENCE_INCOMPLETE" };
    await save(join(root, "homepage-inventory.json"), result);
    throw Error("HOMEPAGE_INVENTORY_EVIDENCE_INCOMPLETE");
  }
  const inventory = normalizeHomepageInventory(delta.homepage_inventory, {
    now: Date.parse(payload.scraped_at),
  });
  const client = await createClient();
  try {
    await client.connect();
    const result = await saveHomepageInventory(client, inventory, {
      inputSha256: sha256(raw),
      allowNewerExisting: true,
    });
    const record = {
      state: result.superseded ? "superseded-newer" : result.replayed ? "replayed" : "applied",
      capturedAt: inventory.capturedAt,
      advertisedCount: inventory.advertisedCount,
      fingerprint: inventory.fingerprint,
      gold: inventory.entries.filter((entry) => entry.promotionTier === "gold").length,
      pinned: inventory.entries.filter((entry) => entry.promotionTier === "pinned").length,
      result,
    };
    await save(join(root, "homepage-inventory.json"), record);
    return record;
  } catch (error) {
    await save(join(root, "homepage-inventory.json"), {
      state: "failed",
      error: /^[A-Z_]+$/.test(error.message ?? "") ? error.message : "HOMEPAGE_INVENTORY_FAILED",
    });
    throw error;
  } finally {
    await client.end();
  }
}

export function canPreserveNewerCache(publication, receipt, authority, prepared) {
  return (
    prepared?.replay === true &&
    publication?.authority === "28hse-authority-v1" &&
    publication.receiptId === receipt?.receipt_id &&
    receipt.success === true &&
    receipt.incremental === true &&
    receipt.full_snapshot === false &&
    Array.isArray(publication.held) &&
    publication.held.length === 0 &&
    Array.isArray(publication.unknown) &&
    publication.unknown.length === 0 &&
    typeof authority?.incremental_receipt_id === "string" &&
    authority.incremental_receipt_id !== receipt.receipt_id &&
    Number.isFinite(Date.parse(receipt.scraped_at)) &&
    Date.parse(authority.last_incremental_scraped_at) >= Date.parse(receipt.scraped_at)
  );
}
export function recoveryPublicationAsset(bundleAsset) {
  const match = BUNDLE.exec(bundleAsset ?? "");
  if (!match) throw Error("INVALID_INCREMENTAL_RECOVERY_BUNDLE");
  return `incremental-publication-${match[1]}-${match[2]}.json`;
}

const canonicalTimestamp = (value) =>
  String(value ?? "").replace(
    /(\.\d{1,6})?Z$/,
    (_, fraction) => "." + (fraction?.slice(1) ?? "").padEnd(6, "0") + "Z",
  );

/**
 * A run that ingests and then fails publication advances the database authority
 * without writing an acceptance marker, so every later collector refuses to
 * start. Recovery is only allowed for the exact frozen bundle whose request the
 * database receipt already accepted; the cache is never rebuilt from a guess.
 */
export function verifyRecoveryBinding(authority, receipt, payload) {
  if (!authority?.incremental_receipt_id) throw Error("INCREMENTAL_RECOVERY_NOT_REQUIRED");
  if (receipt?.id !== authority.incremental_receipt_id)
    throw Error("INCREMENTAL_RECOVERY_RECEIPT_MISMATCH");
  if (receipt.payload_hash !== hashPayload(payload))
    throw Error("INCREMENTAL_RECOVERY_BUNDLE_MISMATCH");
  const response = receipt.response ?? {};
  if (
    receipt.full_snapshot !== false ||
    response.success !== true ||
    response.incremental !== true ||
    response.incremental_mode !== "index-delta-v1" ||
    response.full_snapshot !== false ||
    response.receipt_id !== receipt.id ||
    canonicalTimestamp(response.scraped_at) !==
      canonicalTimestamp(authority.last_incremental_scraped_at)
  )
    throw Error("INCREMENTAL_RECOVERY_AUTHORITY_MISMATCH");
}

async function acceptedMarkerFor(assets, root, receiptId) {
  for (const asset of acceptedMarkers(assets).slice(0, 60)) {
    const marker = await json(await download(asset.name, join(root, "markers")));
    if (marker.receipt_id === receiptId) return marker;
  }
  return undefined;
}

export async function recoveryBundleForReceipt(root, assets, receiptId) {
  const receipts = assets
    .filter((asset) => /^incremental-receipt-[0-9]+-[0-9]+\.json$/.test(asset.name))
    .sort(
      (a, b) =>
        String(b.createdAt ?? b.created_at ?? "").localeCompare(
          String(a.createdAt ?? a.created_at ?? ""),
        ) || b.name.localeCompare(a.name, "en", { numeric: true }),
    );
  for (const asset of receipts.slice(0, 60)) {
    const receipt = await json(await download(asset.name, join(root, "recovery-receipts")));
    if (receipt.receipt_id !== receiptId) continue;
    const bundleAsset = asset.name
      .replace(/^incremental-receipt-/, "incremental-bundle-")
      .replace(/\.json$/, ".tar.gz");
    if (!assets.some((entry) => entry.name === bundleAsset))
      throw Error("INCREMENTAL_RECOVERY_BUNDLE_REQUIRED");
    return bundleAsset;
  }
  throw Error("INCREMENTAL_RECOVERY_BUNDLE_REQUIRED");
}

async function writeAcceptance(root, { authority, receiptId, publication, prepared, context }) {
  const marker = {
    kind: "28hse-incremental-accepted-v1",
    receipt_id: receiptId,
    full_receipt_id: authority.receipt_id,
    scraped_at: authority.last_incremental_scraped_at,
    bundle_asset: prepared.bundle_asset,
    bundle_sha256: sha256(await readFile(prepared.archive)),
    accepted_at: authority.last_incremental_accepted_at,
    publication_retry_pairs: publicationRetryPairs(publication),
  };
  validateAcceptance(marker, authority);
  const path = join(root, `incremental-accepted-${context.id}-${context.attempt}.json`);
  await save(path, marker);
  await upload(path);
  const readback = await download(path.split(/[\\/]/).at(-1), join(root, "accepted-readback"));
  if (sha256(await readFile(path)) !== sha256(await readFile(readback)))
    throw Error("INCREMENTAL_ACCEPTANCE_READBACK_FAILED");
  return marker;
}

/**
 * Rebind the frozen bundle of the current authority receipt. Publication is
 * deliberately not replayed: a bundle older than the 36-hour capture window
 * must never overwrite newer production data. Held ads become
 * `publication_retry_pairs` so the next live collection refreshes and
 * republishes them with fresh captures.
 */
export async function rebindAuthorityCache(root, bundleAsset) {
  if (!BUNDLE.test(bundleAsset ?? "")) throw Error("INVALID_INCREMENTAL_RECOVERY_BUNDLE");
  const assets = await checkPrivateEvidence();
  const authority = await readSyncAuthority();
  await save(join(root, "authority.json"), authority);
  if (!authority.incremental_receipt_id) throw Error("INCREMENTAL_RECOVERY_NOT_REQUIRED");
  const archive = await download(bundleAsset, join(root, "recovery-download"));
  const bundleSha = sha256(await readFile(archive));
  await unpackBundle(archive, join(root, "bundle"));
  await verifyBundle(join(root, "bundle"));
  const payload = await json(join(root, "bundle/request.json"));
  decodeSnapshot(payload, { incremental: true });
  const receipt = await readReceipt(authority.incremental_receipt_id);
  verifyRecoveryBinding(authority, receipt, payload);
  await save(join(root, "receipt.json"), receipt.response);

  const publicationAsset = recoveryPublicationAsset(bundleAsset);
  const { verifyPublicReport } = await import("../mls/verify-sync-publication.mjs");
  let publication;
  let basis = "publication-report";
  if (assets.some((asset) => asset.name === publicationAsset)) {
    publication = await json(await download(publicationAsset, join(root, "recovery-publication")));
    if (
      publication.receiptId !== receipt.id ||
      publication.unknown?.length ||
      !Array.isArray(publication.published) ||
      !Array.isArray(publication.held)
    )
      throw Error("INCREMENTAL_RECOVERY_PUBLICATION_INVALID");
  } else {
    // Publication died before writing a report, so nothing from this receipt was
    // published. Retry every candidate with fresh details next run.
    basis = "receipt-candidates";
    publication = publicationFromCandidates(receipt.id, payload);
  }
  await save(join(root, "publication.json"), publication);
  const withdrawnAliases = await withReadOnlyClient((client) =>
    withdrawnPublicationAliases(client, publication.published),
  );
  await save(
    join(root, "verification.json"),
    await verifyPublicReport(publication, { withdrawnAliases }),
  );
  return {
    authority,
    receipt,
    payload,
    publication,
    publicationAsset: basis === "publication-report" ? publicationAsset : null,
    basis,
    bundleSha,
    archive,
  };
}

async function writeRecoveryJournal(root, context, bound, bundleAsset) {
  const journal = {
    kind: "28hse-incremental-recovery-v1",
    receipt_id: bound.authority.incremental_receipt_id,
    full_receipt_id: bound.authority.receipt_id,
    bundle_asset: bundleAsset,
    bundle_sha256: bound.bundleSha,
    payload_sha256: hashPayload(bound.payload),
    publication_asset: bound.publicationAsset,
    retry_basis: bound.basis,
    publication_retry_pairs: publicationRetryPairs(bound.publication),
    recovered_at: new Date().toISOString(),
    workflowRunId: context.id,
    workflowAttempt: context.attempt,
  };
  const path = join(root, `incremental-recovery-${context.id}-${context.attempt}.json`);
  await save(path, journal);
  await upload(path);
  return journal;
}

/**
 * Manual phase: rebind the receipt's frozen bundle, then let the normal verify
 * and accept steps write the single acceptance marker.
 */
export async function recover(root, bundleAsset) {
  const context = nativeContext();
  const bound = await rebindAuthorityCache(root, bundleAsset);
  await save(join(root, "prepared.json"), {
    replay: true,
    bundle_asset: bundleAsset,
    archive: bound.archive,
  });
  return writeRecoveryJournal(root, context, bound, bundleAsset);
}

export async function accept(root) {
  const context = nativeContext();
  await verifyBundle(join(root, "bundle"));
  const verification = await json(join(root, "verification.json"));
  const publication = await json(join(root, "publication.json"));
  if (verification.homepageVerified !== true || publication.unknown?.length)
    throw Error("INCREMENTAL_PUBLIC_VERIFICATION_REQUIRED");
  const payload = await json(join(root, "bundle/request.json"));
  const result = await json(join(root, "receipt.json"));
  if (
    result.success !== true ||
    result.incremental !== true ||
    result.full_snapshot !== false ||
    !result.receipt_id
  )
    throw Error("INCREMENTAL_RECEIPT_REQUIRED");
  const authority = await readSyncAuthority();
  const receipt = await readReceipt(result.receipt_id);
  if (receipt.payload_hash !== hashPayload(payload))
    throw Error("INCREMENTAL_RECEIPT_HASH_MISMATCH");
  const prepared = await json(join(root, "prepared.json"));
  if (authority.incremental_receipt_id !== result.receipt_id) {
    if (!canPreserveNewerCache(publication, result, authority, prepared))
      throw Error("INCREMENTAL_CACHE_AUTHORITY_CHANGED");
    const reconciliation = {
      kind: "28hse-authority-reconciliation-v1",
      reconciled_receipt_id: result.receipt_id,
      preserved_current_receipt_id: authority.incremental_receipt_id,
      full_receipt_id: authority.receipt_id,
      bundle_asset: prepared.bundle_asset,
      checked_at: new Date().toISOString(),
    };
    await save(join(root, "cache-reconciliation.json"), reconciliation);
    const path = join(root, `incremental-reconciliation-${context.id}-${context.attempt}.json`);
    await save(path, reconciliation);
    await upload(path);
    return;
  }
  await writeAcceptance(root, {
    authority,
    receiptId: result.receipt_id,
    publication,
    prepared,
    context,
  });
}

export async function safeSummary(root) {
  const maybe = async (path) => (existsSync(path) ? json(path) : null);
  const report = await maybe(join(root, "bundle/report.json"));
  const receipt = await maybe(join(root, "receipt.json"));
  const publication = await maybe(join(root, "publication.json"));
  const verification = await maybe(join(root, "verification.json"));
  const prepared = await maybe(join(root, "prepared.json"));
  const homepageInventory = await maybe(join(root, "homepage-inventory.json"));
  const summary = {
    source: "28hse",
    mode: "incremental",
    checkedAt: new Date().toISOString(),
    dryRun: process.env.INCREMENTAL_APPLY !== "true",
    indexComplete: report?.index_complete ?? false,
    collectionError: report?.error ?? null,
    indexOffers: report?.membership_count ?? 0,
    indexPagesVerified: report?.index_pages_verified ?? 0,
    saleIdsSeen: report?.sale_ids_seen ?? 0,
    rentIdsSeen: report?.rent_ids_seen ?? 0,
    newCandidates: report?.candidate_counts?.new ?? 0,
    changedCandidates: report?.candidate_counts?.changed ?? 0,
    retryCandidates: report?.candidate_counts?.retry ?? 0,
    periodicCandidates: report?.candidate_counts?.cache_expired ?? 0,
    indexStartedAt: report?.index_started_at ?? null,
    indexFinishedAt: report?.index_finished_at ?? null,
    lastFreshDetailAt: report?.last_fresh_detail_at ?? null,
    detailCandidates: report?.selected_count ?? 0,
    detailFetched: prepared?.replay ? 0 : (report?.fetched_count ?? 0),
    captureDetailFetched: report?.fetched_count ?? 0,
    reusedCapture: prepared?.replay === true,
    unchangedSkipped: report?.unchanged_count ?? 0,
    pendingDetails: report?.pending_count ?? 0,
    deferredRefresh: report?.deferred_refresh_count ?? 0,
    withdrawalCandidates: report?.withdrawal_candidate_count ?? 0,
    providerRequests: prepared?.replay ? 0 : (report?.requests_used ?? 0),
    captureProviderRequests: report?.requests_used ?? 0,
    fullSnapshot: false,
    absenceAllowed: false,
    receiptId: receipt?.receipt_id ?? null,
    created: receipt?.summary?.properties_created ?? 0,
    updated: receipt?.summary?.properties_changed ?? 0,
    published: publication?.published?.length ?? 0,
    held: publication?.held?.length ?? 0,
    publicationRetries: publicationRetryPairs(publication).length,
    eligiblePublicationBacklog: publication?.eligibleBacklog ?? 0,
    verification: verification ?? null,
    homepageInventoryComplete: report?.homepage_inventory_complete ?? null,
    homepageInventoryCount:
      homepageInventory?.advertisedCount ?? report?.homepage_inventory_count ?? 0,
    homepageInventoryCapturedAt:
      homepageInventory?.capturedAt ?? report?.homepage_inventory_captured_at ?? null,
    homepageInventoryState: homepageInventory?.state ?? null,
    homepageInventoryError: homepageInventory?.error ?? report?.homepage_inventory_error ?? null,
    privateBundle: prepared?.bundle_asset ?? null,
  };
  await save(join(root, "summary.json"), summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      "### 28hse 每日增量同步\n\n```json\n" + JSON.stringify(summary, null, 2) + "\n```\n",
    );
  console.log(JSON.stringify(summary));
}

export async function record(root) {
  const context = nativeContext();
  verifyDailyTarget(
    process.env.DATABASE_URL_UNPOOLED,
    process.env.PROPERTY_SYNC_EXPECTED_DATABASE_HOST,
  );
  const maybe = async (path) => (existsSync(path) ? json(path) : null);
  const clocks = (await maybe(join(root, "clocks.json"))) ?? {};
  const payload = await maybe(join(root, "bundle/request.json"));
  const receipt = await maybe(join(root, "receipt.json"));
  const publication = await maybe(join(root, "publication.json"));
  const prepared = await maybe(join(root, "prepared.json"));
  const stages = Object.fromEntries(
    [
      ["collect", "collection"],
      ["ingest", "ingestion"],
      ["publish", "publication"],
      ["verify", "verification"],
    ].map(([phase, stage]) => [
      stage,
      clocks[phase] ? { ...clocks[phase] } : { status: "pending" },
    ]),
  );
  if (publication?.unknown?.length)
    stages.publication = {
      ...stages.publication,
      status: "unknown",
      errorCode: "PUBLICATION_OUTCOME_UNKNOWN",
    };
  if (clocks.prepare?.status === "failed")
    stages.collection = {
      ...clocks.prepare,
      status: "blocked",
      errorCode: "INCREMENTAL_PREFLIGHT_FAILED",
    };
  if (payload && stages.collection.status === "succeeded") {
    stages.collection.startedAt = new Date(payload.meta.incremental.index_started_at).toISOString();
    stages.collection.finishedAt = new Date(payload.scraped_at).toISOString();
    stages.collection.indexFinishedAt = new Date(
      payload.meta.incremental.index_finished_at,
    ).toISOString();
    stages.collection.pagesRead = payload.meta.pages.length;
    stages.collection.pagesFailed = payload.meta.pages_failed;
  }
  if (receipt?.receipt_id) {
    stages.ingestion.receiptId = receipt.receipt_id;
    stages.ingestion.reconciled = receipt.reconciled === true;
  } else if (stages.ingestion.status === "succeeded")
    stages.ingestion = { ...stages.ingestion, status: "blocked", errorCode: "DRY_RUN_NO_WRITES" };
  const summary = {
    source: HSE_PUBLICATION_SOURCE.source,
    scopeId: "agent:540",
    incremental: true,
    workflowRunId: context.id,
    workflowAttempt: Number(context.attempt),
    gitSha: context.gitSha,
    requestHash: payload ? hashPayload(payload) : undefined,
    privateEvidenceRef: prepared?.request_asset
      ? { requestAsset: prepared.request_asset }
      : undefined,
    stages,
    counts: {
      advertisementsObserved: receipt?.summary?.index_advertisement_count ?? 0,
      canonicalCreated: receipt?.summary?.properties_created ?? 0,
      canonicalUpdated: receipt?.summary?.properties_changed ?? 0,
      published: publication?.published?.length ?? 0,
      held: publication?.held?.length ?? 0,
    },
    startedAt: clocks.prepare?.startedAt,
    finishedAt: new Date().toISOString(),
  };
  const hex = sha256(Buffer.from(`incremental:${context.id}:${context.attempt}`));
  const runId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  const { recordSyncRun } = await import("../../src/lib/mls/sync-run-repository.mjs");
  const client = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED,
    connectionTimeoutMillis: 15000,
    query_timeout: 30000,
  });
  client.neonConfig.webSocketConstructor = globalThis.WebSocket;
  try {
    await client.connect();
    await recordSyncRun({ client, runId, summary });
  } finally {
    await client.end();
  }
}

export async function main(args = process.argv.slice(2)) {
  const [phase, ...rest] = args;
  const allowed = [
    "prepare",
    "recover",
    "collect",
    "ingest",
    "publish",
    "verify",
    "accept",
    "homepage-inventory",
    "record",
    "summary",
  ];
  if (!allowed.includes(phase) || rest.length % 2) throw Error("INVALID_ARGUMENTS");
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--root", "--replay", "--apply"].includes(rest[i]) || options[rest[i]] !== undefined)
      throw Error("INVALID_ARGUMENTS");
    options[rest[i]] = rest[i + 1];
  }
  const root = resolve(options["--root"] || ".private-sync-evidence/incremental");
  await mkdir(root, { recursive: true });
  const measured = !["record", "summary"].includes(phase);
  const clock = { status: "succeeded", startedAt: new Date().toISOString() };
  try {
    if (phase === "prepare") await prepare(root, options["--replay"]);
    if (phase === "recover") await recover(root, options["--replay"]);
    if (phase === "collect") await collect(root);
    if (phase === "ingest") await ingest(root, options["--apply"] === "true");
    if (phase === "publish") await publish(root);
    if (phase === "homepage-inventory") await publishHomepageInventory(root);
    if (phase === "verify") {
      const { verifyPublicReport } = await import("../mls/verify-sync-publication.mjs");
      const publication = await json(join(root, "publication.json"));
      const payload = await json(join(root, "bundle/request.json"));
      const terminal = explicitTerminalPublications(publication.published, payload.listings);
      const withdrawnAliases = terminal.length
        ? await withReadOnlyClient(async (client) => {
            const { rows } = await client.query(
              `SELECT count(*)::int AS matched FROM jsonb_to_recordset($1::jsonb) AS r("propertyId" text,"publicListingNo" text,"dealType" text)
          JOIN property_public_members m ON m.property_id::text=r."propertyId" AND m.public_listing_no=r."publicListingNo"
          JOIN properties p ON p.id=m.property_id AND p.deal_type::text=r."dealType" AND p.status='inactive' AND p.source_authority='28hse'`,
              [JSON.stringify(terminal)],
            );
            if (rows[0].matched !== terminal.length)
              throw Error("INCREMENTAL_TERMINAL_STATE_UNVERIFIED");
            return withdrawnPublicationAliases(client, terminal);
          })
        : new Set();
      await save(
        join(root, "verification.json"),
        await verifyPublicReport(publication, { withdrawnAliases }),
      );
    }
    if (phase === "accept") await accept(root);
    if (phase === "record") await record(root);
    if (phase === "summary") await safeSummary(root);
  } catch (error) {
    clock.status =
      error.code === "OUTCOME_UNKNOWN" || error.message === "OUTCOME_UNKNOWN"
        ? "unknown"
        : "failed";
    clock.errorCode = /^[A-Z_]+$/.test(error.message) ? error.message : "INCREMENTAL_STAGE_FAILED";
    throw error;
  } finally {
    if (measured) {
      const clocksPath = join(root, "clocks.json");
      const clocks = existsSync(clocksPath) ? await json(clocksPath) : {};
      clocks[phase] = { ...clock, finishedAt: new Date().toISOString() };
      await save(clocksPath, clocks);
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(/^[A-Z_]+$/.test(error.message) ? error.message : "INCREMENTAL_DAILY_FAILED");
    // Values, SQL text and scraped content stay private; SQLSTATE, error name and
    // constraint name are schema metadata an operator needs to fix a stuck run.
    console.error("INCREMENTAL_FAILURE_CLASS=" + failureClass(error));
    console.error("INCREMENTAL_FAILURE_AT=" + (failureFrames(error).join(",") || "UNKNOWN"));
    process.exitCode = 1;
  });
}
