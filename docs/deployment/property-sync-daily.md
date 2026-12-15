# Daily 28hse collection operations

> 2026-12-16: the owner approved the complete daily incremental sale index as homepage inventory evidence. The incremental job now publishes the 黃金必走盤 snapshot after its receipt, public verification, and cache acceptance succeed. See [daily homepage inventory](../implementation/2026-12-16-daily-homepage-inventory.md).

> 2026-11-14: the workflow also supports a separately gated **daily incremental** path. It reads fresh sale/rent indexes and fetches only new/changed/retry/periodic-verification details. See [incremental operation and rollout](28hse-incremental.md). The owner-capture schedule descriptions below refer to that existing branch; when the new incremental gate is enabled, the workflow also performs live collection in its isolated incremental job.

T5 Phase 0 adds a separate manual-first `property-price-status-sync.yml` report
workflow at 07:00 HKT, scheduled only when `PRICE_STATUS_SYNC_ENABLED=true` (default
false). It consumes existing complete captures, waits on the shared MLS lock and
produces sanitized price/rent/status diffs under a read-only transaction. Property.hk
Ask A Yes permits normal headless ≥3s detail reads for the required later fallback;
the box tools remain dry-run only. Neither path is wired to this 09:00 owner/gold
workflow. Daily 28Hse Firecrawl-basic remains a separate later T5 workflow.
See the [T5 runbook](../runbooks/t5-price-status-dry-run.md).

## Cadence from 2026-12-11: weekly full capture + daily incremental

Two crons now split the Firecrawl budget; neither changes the other's gates.

- `.github/workflows/property-sync-daily.yml` `0 1 * * *` (09:00 Asia/Hong_Kong): the
  incremental job reads the sale/rent indexes and fetches only new/changed/retry/
  periodic-verification details (about 105 requests a day), applies the delta, and
  after acceptance publishes the complete sale-index homepage inventory snapshot.
  The separate owner-publish job replays the frozen owner capture without Firecrawl.
- `.github/workflows/property-weekly-capture.yml` `0 1 * * 1` (Monday 09:00
  Asia/Hong_Kong): dispatches the read-only full capture (`mode=shadow`, scope
  `agent:540`; about 265 requests = 19 index pages + every detail). It writes nothing to
  production and does not advance the python-v2.2 receipt.

Expected usage is roughly 3.4k Firecrawl credits a month (weekly 265 + daily 105 × 30),
which fits the 5k Hobby plan; a daily full capture would need the 100k Standard plan.
The weekly capture's request asset is the input for the weekly homepage owner-capture
republish (`owner-publication`), which remains available for operator-approved full
captures with an explicit hash.

## Homepage 黃金必走盤 refresh from 2026-12-16

The owner approved using the complete daily incremental sale index as homepage
inventory evidence. During collection, the full sale index is paired in source card
order with the validated `agent_listing_ref` from fresh details or the accepted detail
cache and the observed raw promotion badge. The normalized incremental request carries
`meta.incremental.homepage_inventory`. After the incremental receipt, public
verification, and cache acceptance succeed, `incremental-daily.mjs homepage-inventory`
publishes that complete snapshot through `saveHomepageInventory` (parser
`owner-homepage-inventory-v1`). The homepage reads the newest healthy snapshot, so no
deployment is needed for a refresh.

If the sale index is incomplete, the count differs, a company reference is missing or
invalid, or a badge is unrecognized, the collector emits `homepage_inventory: null` for
that run. Listing synchronization still completes, but the post-accept homepage step
fails visibly and the previous snapshot remains active. The daily index publication and
the approved owner-capture publication share the same strict snapshot writer.
An owner-capture bundle whose snapshot is older than an already active daily snapshot
is recorded as `superseded-newer` instead of failing or overwriting the newer snapshot.

The homepage keeps serving the newest healthy snapshot and logs
`HOMEPAGE_INVENTORY_STALE` after 36 hours. The workflow schedule must therefore keep
producing fresh complete sale evidence; it does not hide the band or fall back to
ordinary listings.

See the original [root cause and rollout](../reports/2026-10-27-homepage-gold-inventory.md)
for the historical design.

## Scheduled path from 2026-10-25: 09:00 Hong Kong owner-capture publication

The workflow file is still `.github/workflows/property-sync-daily.yml`. Its cron is `0 1 * * *` (09:00 Asia/Hong_Kong; Actions cron is UTC and can start late). The scheduled `owner-publish` job does **not** call `run_28hse_sync.py`, does **not** read `PROPERTY_SYNC_28HSE_TRANSPORT`, and does **not** use Firecrawl; the separate `incremental` job performs the approved daily index collection. Plain GitHub runners receive `SOURCE_ROBOTS_HTTP_403` from 28hse `robots.txt`. This schedule does not try to unblock the old full collector.

The scheduled job downloads one private release asset and runs `scripts/mls/owner-publication.mjs --apply --driver=neon-ws`. That is the same owner-capture writer as `npm run import:28hse-owner`. It creates a missing ref+deal listing and updates a matching draft or inactive row, sets the row active, and stores every validated captured photo on the configured Blob host. It does not install `scripts/mls/sql/prepare-28hse-saved-import-policy.sql` and it does not advance the python-v2.2 full-snapshot receipt. The 08:15 Hong Kong watchdog still reads that full receipt, so it can report the HTTP snapshot as stale; it does not unpublish owner-capture listings.

Owner rules that the job does not bypass:

- Sold source `4028435` is skipped.
- Ambiguous ref+deal rows stay held unless `OWNER_PUBLICATION_CHOICES` supplies `REF=<property-uuid>` for a candidate of that ref and deal.
- A changed active row that is not already owner-published for this exact input hash is held, not overwritten.
- Unresolved districts stay held, except the approved empty district for source ids `4044249` and `4062592`.
- Unmatched estates stay `NULL`. Manual overrides and unreviewed conflicts stay held.
- An unchanged retry uploads nothing and writes no extra audit.
- A listing that already has an `owner-publication-v1` audit for this exact input hash stays as staff left it, including `inactive` or `draft`. A different capture hash can update it.
- Photo files are read from `photos/<source-id>/<filename>` inside the extracted archive. Absolute paths stored in the frozen JSON are not opened, and the JSON is not rewritten.

The schedule starts only when `PROPERTY_SYNC_DAILY_ENABLED=true`. It writes only when `OWNER_PUBLICATION_DAILY_ENABLED=true` and the capture hash, asset, and `IMPORT_*` settings below agree. Leave both false until the private asset and secrets are in place. Manual HTTP `apply` / `replay-apply` / `publication-only` remain workflow_dispatch-only behind `PROPERTY_SYNC_MANUAL_APPLY_ENABLED` and `PROPERTY_SYNC_POLICY_APPROVED=python-v2.2`. They are not the 09:00 path.

### Operator settings (GitHub repository variables and Actions secrets)

Set these in GitHub settings. Do not put the secret values in Vercel or in git.

| Name                                     | Kind     | Required value                                                                            |
| ---------------------------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `PROPERTY_SYNC_DAILY_ENABLED`            | variable | `true` to arm the 09:00 schedule                                                          |
| `PROPERTY_SYNC_EXPECTED_BRANCH`          | variable | `main`                                                                                    |
| `OWNER_PUBLICATION_DAILY_ENABLED`        | variable | `true` to allow the scheduled write                                                       |
| `OWNER_PUBLICATION_MANUAL_APPLY_ENABLED` | variable | `true` only for a manual `owner-publication` dispatch                                     |
| `OWNER_PUBLICATION_INPUT_SHA256`         | variable | SHA-256 of `import_ready.frozen.json`                                                     |
| `OWNER_PUBLICATION_CAPTURE_ASSET`        | variable | `owner-capture-<that same sha256>.tar.gz`                                                 |
| `OWNER_PUBLICATION_CHOICES`              | variable | optional `B047469=<uuid>,A074799=<uuid>` with no spaces                                   |
| `IMPORT_TARGET_ENV`                      | variable | `production`                                                                              |
| `IMPORT_BLOB_TARGET_ENV`                 | variable | `production`                                                                              |
| `IMPORT_BLOB_STORE_ID`                   | variable | store id inside the blob token                                                            |
| `IMPORT_BLOB_HOST`                       | variable | `<store-id-lowercase>.public.blob.vercel-storage.com`                                     |
| `IMPORT_DATABASE_URL`                    | secret   | Neon **direct** URL, `sslmode=require` (or verify-ca / verify-full), not a `-pooler` host |
| `IMPORT_BLOB_READ_WRITE_TOKEN`           | secret   | Blob read/write token whose store id matches `IMPORT_BLOB_STORE_ID`                       |
| `FIRECRAWL_API_KEY_2`                    | secret   | optional backup Firecrawl key for the collect step (the adapter rotates on a 402)         |
| `FIRECRAWL_API_KEY_3`                    | secret   | optional second backup key; the pool tries it after `_2` runs out (also `_4`..`_5`)       |

The collect job (manual apply) and the correspondent-agents refresh job declare the `Production`
environment, which has no protection rules, so the optional backup keys `FIRECRAWL_API_KEY_2` /
`FIRECRAWL_API_KEY_3` may be stored there as an environment secret; repository secrets work too.
`PROPERTY_SYNC_EVIDENCE_REPO` and `PROPERTY_SYNC_EVIDENCE_TOKEN` stay as they are for the
private `property-sync-evidence` release. The owner job does not receive `DATABASE_URL`,
`DATABASE_URL_UNPOOLED`, `BLOB_READ_WRITE_TOKEN`, or `FIRECRAWL_API_KEY`. The importer rejects
an `IMPORT_*` value that is simultaneously present under those ordinary names, and it rejects a
pooler URL.

Pack the bundle from the capture directory that contains `import_ready.frozen.json` and `photos/<source-id>/`:

```bash
HASH=$(sha256sum import_ready.frozen.json | awk '{print $1}')
tar -czf "owner-capture-${HASH}.tar.gz" import_ready.frozen.json photos
```

Upload that exact asset to the private `property-sync-evidence` release, then set the two hash variables to match. A manual `owner-publication-dry-run` dispatch reads the database and writes nothing. A manual `owner-publication` dispatch uses the same `--apply` path as the schedule and needs `OWNER_PUBLICATION_MANUAL_APPLY_ENABLED=true`.

The job fails if it neither publishes nor finds the capture already current. Policy holds on other rows do not fail a run that did publish or confirm current rows; the private `owner-publication-<run>-<attempt>.json` report lists them. Exit 2 from the CLI is that hold signal. Unknown commit outcome fails the job. Rerun only the same frozen bytes after a dry-run.

## Historical HTTP collector

The checked-in workflow is inactive until repository variables are deliberately configured. Older revisions collected agent:540 at 04:17 Hong Kong time (20:17 UTC) on a standard Linux runner using Python 3.14 and Node 24. Manual dispatch can still select those HTTP modes. The workflow does not run the application build, AI or a browser. Property.hk remains disabled.

## Activation prerequisites

These steps are for the manual HTTP collector. They do not pack an owner-capture bundle. Setting `PROPERTY_SYNC_DAILY_ENABLED=true` now arms the 09:00 owner-capture schedule, which still writes nothing until `OWNER_PUBLICATION_DAILY_ENABLED` and the `IMPORT_*` settings above are in place.

1. Merge the reviewed implementation to the intended protected branch. Set `PROPERTY_SYNC_EXPECTED_BRANCH` to that exact branch (normally `main`). Branch validation applies to manual shadow runs too.
2. Provision a private evidence repository release with tag `property-sync-evidence`, restricted to authorized repository readers. GitHub release assets inherit repository access; this implementation intentionally rejects public repositories. Use PROPERTY_SYNC_EVIDENCE_REPO and a separately managed PROPERTY_SYNC_EVIDENCE_TOKEN restricted to evidence contents read/write. Code workflow tokens stay contents-read; protect workflow changes and verify upload/download readback. Do not enable a public mirror of these files.
3. Verify production schema, versioned source policy, owned-field guards and authoritative baseline through the existing operator process. Approve parser `python-v2.2` there before setting `PROPERTY_SYNC_POLICY_APPROVED=python-v2.2`. The workflow never edits policy or schema. An old python-v2.0 historical receipt/payload cannot be rewritten or promoted as a new compatible baseline; perform the separately approved policy/baseline upgrade first.
4. Verify the existing managed Actions secret named `DATABASE_URL_UNPOOLED` is scoped to the intended database. Its value must never be copied into runbooks, outputs or repository variables. It is injected only into the apply step, after collection and immutable request upload finish.
5. Dispatch `shadow`, scope `agent:540`, from the approved branch. Inspect source access from the Linux runner, complete sale/rent terminal pagination, unique details, lifecycle counts and completeness gates. The live-access smoke test remains an operator gate; offline tests do not establish it. Shadow never advances the accepted database baseline.
6. Coordinate and record one handoff from the old MLS source schedule to this workflow. Disable only the old 28hse collection trigger using its own approved operations procedure. Never change CRM or WhatsApp drain schedules. Confirm no competing source collector remains active.
7. Set `PROPERTY_SYNC_DAILY_ENABLED=true`, then dispatch controlled `apply`. For a first compatible baseline only, explicitly select manual `bootstrap=true` after approving the database's corresponding starting state. Schedule runs never bootstrap automatically. All subsequent apply runs require a restored accepted full baseline. Confirm the full successful receipt, canonical differences and `accepted-<UTC-snapshot-stamp>-<run>-<attempt>.tar.gz` asset before considering activation complete.

Do not set any of these variables merely to test this code. If policy, migration, ownership, release access, baseline upgrade or schedule handoff is unresolved, remain in shadow and record the missing gate.

## Frozen replay and recovery

Every eligible request is pinned as `request-<run-id>-<attempt>.json` on the private evidence release before database access. On failure, inspect the immutable request and receipt. Dispatch `replay-shadow` with that exact asset name first, then `replay-apply` when the permanent error has been resolved through its approved process. Replay validates branch, agent scope and parser and reads the same bytes; it never collects again. The replay worker bounds transient retries to three attempts and bounded Retry-After delays. Outcome-unknown must reuse the same request identity and bytes. Never edit a request, snapshot timestamp or batch ID to force an import.

A missing release/request pin aborts before apply. If apply succeeded but accepted-baseline publication failed, the database receipt remains authoritative. Restore the missing evidence by replaying the same request and checking the receipt; do not silently use a failed request as a baseline. A replay older than the restored baseline must not replace it. The operator must investigate all failed jobs, including evidence upload failures; GitHub's failed workflow status is the notification mechanism, with no external messages sent.

The workflow selects only `accepted-<UTC-snapshot-stamp>-<run>-<attempt>.tar.gz` baseline assets by the captured snapshot chronology, using workflow run/attempt only to break timestamp ties. The stamp is UTC `YYYYMMDDTHHMMSSffffffZ`; an old workflow rerun with a newer collection therefore takes precedence over a newer workflow ID with older data. The selected archive timestamp must exactly match its payload before extraction, and its SHA-256 manifest, scope/parser and successful full receipt are revalidated. Legacy accepted filenames without timestamps fail closed and require operator reconciliation, never silent bootstrap. The workflow then restores `baselines/28hse/agent-540/baseline.json` before collecting. The database's transactional ingestion state and receipt are the authority; this runner copy only supports local completeness and difference checks. Do not infer acceptance from artifact creation, latest run ID, a dry-run receipt or a partial receipt. Bootstrap and recovery must be reconciled with the database by an operator.

## Evidence and retention

Ordinary restricted raw evidence is gzip-compressed and retained as an Actions artifact for 7 days. Compact request/receipt/baseline evidence, including each immutable `replays/<run>/attempts/<number>.json` receipt, is compressed separately for 90 days. A successful final retry does not discard preceding transient-failure receipts. Request files contain full source records and are sensitive even though called compact. Job summaries include only outcome and evidence references, never contacts or raw source records.

The latest accepted full baseline, all frozen request assets and failed-run `unresolved-*` bundles persist on the private evidence release independently of Actions artifact expiry. Release storage is not an independent database. Operators must retain the latest accepted compatible full baseline and all unresolved/replay-needed evidence until resolution; only after recording receipt reconciliation may they manually remove superseded/resolved assets. No automatic inventory/history deletion or release cleanup runs here. Ensure repository access, backup and storage quotas cover these retained assets. An upload/network failure can prevent durable retention, so a failed evidence step requires recovery within the ordinary artifact window.

## Rollback and cost limits

Set `PROPERTY_SYNC_DAILY_ENABLED=false` to stop scheduled runs and block manual applies. A running import is allowed to finish (`cancel-in-progress: false`); inspect its final receipt before changing the handoff. Shadow and replay-shadow remain available. Restore the old collector only after an explicit single-owner handoff; do not run both schedules. Disabling automation does not undo accepted property changes.

The initial per-job limits are preflight10, collect120, ingest20, publish45 and verify10 minutes, with 2–3 second request delay, at most 100 index pages and three request attempts from the checked-in source configuration. Expected work is proportional to index pages plus distinct property details; no measured hosted-run time or monetary estimate is claimed yet. Record elapsed runner minutes, network request count, source throttling and compressed artifact/release sizes on the controlled smoke run. Review monthly Actions/storage consumption after activation; persistent unresolved assets can grow until reconciled. A timeout can leave import outcome unknown, requiring frozen replay rather than recollection.

## Local verification

Run `node --test scripts/property-sync-daily.test.mjs` and the Python `tests/test_daily_artifacts.py` suite. These cover disabled/gated scheduling, branch/scope checks, secret phase placement, immutable replay wiring, retention, receipt/hash validation and failed evidence archiving. They do not prove production policy, provider access, GitHub upload permissions or actual daily cost.

Historical production read-only preflight on 2026-09-07 found the v2 ingestion tables absent and zero rows in the existing `property_source_links` table. That historical blocker is superseded by the current2026-10-01 read-only receipt verification in the implementation report. Fresh hosted execution and private baseline recovery remain required. Link bootstrap must use exact source listing identity and complete unit evidence; never automatically attach inventory using agency number alone. The2026-10-01 session verified the managed host and current full receipt without production mutation.

## Company-number writer and target guard

Parser python-v2.2 adds observed agency_property_no while preserving each advertisement ID. The operator-approved company_number_identity rule applies only to 28hse agent540. Existing company/public groups and authoritative offer rows are reused; new offers remain draft and have no automatic public activation. Consistent duplicate advertisements select a deterministic whole advertisement; price, identity or explicit lifecycle conflicts hold projection and create reviews. Property.hk keeps its exact-unit rules and remains disabled. A single explicit 物業編號 that is not the canonical `^[A-Z][0-9]{6}$` (a source typo such as `R07628r`) is treated as unobserved: the advertisement stays in the full snapshot and is held as `company_number_missing` for review, instead of rejecting the whole snapshot. A missing, malformed label or a contradictory page still rejects the detail.

For apply, configure PROPERTY_SYNC_EXPECTED_DATABASE_HOST to the verified direct production Neon endpoint hostname (no password or connection URL). Before opening the database, the apply step requires that exact direct host and neondb. The managed connection must not be pooled. Missing/mismatched configuration aborts before ingestion; shadow has no database credential.

The company rule requires approved=true, version=company-number-v1 and approved_by. Its optional legacy_field_ownership contains explicitly reviewed per-property field baselines reconstructed from original source evidence; only exact current matches without staff overrides or existing field ownership may be adopted. Never seed these baselines blindly from current production values. Verified estate_mappings use exact source estate labels with existing estate IDs/district slugs; unknown mappings stage new observations rather than inventing locations.

The v2 migration was applied to production on 2026-09-07 with all1,067 properties and public memberships unchanged. Source writer activation is a distinct gate: publish_enabled is the ingestion write permission, not permission to make new draft inventory public. The2026-10-01 disposable branch rehearsal now passes with synthetic schema-local fixture approvals; it is separate from production first apply. Do not enable the daily apply until the rehearsal, first receipt/baseline and runner checks succeed.

## 2026-10-01 staged implementation / private handoff

The authoritative plan and per-task evidence are in `docs/superpowers/plans/2026-10-01-full-property-sync.md` and `docs/reports/2026-10-01-full-sync-implementation-status.md`. Historical activation prose above is not evidence of current operational readiness.

RunManifest v1 stores request AND raw byte hashes/sizes, source/scope/parser/policy, exact collected timestamp and commit. `daily_artifacts.py freeze` atomically writes the manifest; `verify` checks bounded paths, full collection and every local object. `pin` verifies a private repository with push permission, uploads request/raw, downloads each for exact readback, then uploads/downloads the ready manifest. Missing permissions or transport failures use safe codes, without gh stderr or credentials.

Ingestion canonical payload hashes and raw byte SHA256 are separate. `authority` validates an accepted full receipt against server-read current scope identity; a successful-looking receipt file alone is insufficient. Restored legacy bundles require this database reconciliation before apply. Missing private baseline with an existing database receipt is recovery, not bootstrap permission.

`retention_candidates` implements release-specific7-day raw/90-day compact/request selection. Current baseline assets and every unresolved run's objects are pinned. Accepted/unresolved bundles are never automatically deleted. Selection is a reviewable dry-run; do not authorize deletion without reconciling all outstanding receipt/request pairs and approving exact names. Actions artifact expiry does not purge releases.

Production destination credential/release and baseline recovery remain BLOCKED_EXTERNAL; no private assets were uploaded or removed by local tests.

### Phase jobs / retry / watchdog

Jobs use separate runner environments: preflight read-only target+current receipt reconciliation; collect120m; ingest20m; publish45m; verification/report10m. These are initial caps, not measured SLAs. Collect lacks DB/Blob secrets. Downstream jobs download and verify the exact private handoff instead of collecting. The workflow-level agent540 concurrency fence covers the whole chain and does not cancel an active transaction.

Modes shadow/apply/replay-shadow/replay-apply remain; publication-only requires the original request asset and its verified handoff, current accepted full receipt and unchanged36-hour freshness. It does not ingest or collect. Existing request assets without a verified handoff require reviewed recovery, not an invented timestamp or manifest.

The independent08:15HK watchdog reads authority only and writes an internal Actions summary. It detects absent/stale ingestion without a callback. No WhatsApp/email channel is enabled. Last full ingestion success uses receipt accepted_at; source scraped_at and publication time are separate.

Code repo GitHub token remains contents-read. Configure PROPERTY_SYNC_EVIDENCE_TOKEN for contents read/write restricted to the private evidence repository (even when the evidence repository happens to be the private code repo). Automatic approval review rejected widening the code repo token; absent managed write capability fails closed. No raw evidence Actions artifact is created in a public code repository. All ready request/raw assets are downloaded after upload for byte/size checks; missing checkpoints after a hard runner termination stay missing evidence.

### Reviewed private-release cleanup

`python scripts/property-sync/evidence_retention.py --out PRIVATE/retention-preview.json` performs read-only paginated inventory checks against GH_REPO and rejects a public destination, missing push capability, partial uploads, duplicate metadata or unversioned accepted baselines. Preview expires after1h. A separate operator can review exact asset IDs and use `--apply-reviewed PRIVATE/retention-preview.json --selected ID ... --out PRIVATE/retention-result.json` only with managed `PROPERTY_SYNC_EVIDENCE_RETENTION_APPROVED=true` after explicit cleanup approval. This session ran synthetic ports only; it did not delete/upload release assets.

This conservative initial policy pins supporting raw/compact/request objects for ALL accepted baseline archives, ready handoffs and unresolved runs, plus explicit `--pin NAME` exceptions.7-day raw and90-day compact/request ages apply only to unpinned orphan/abandoned objects. Accepted history therefore can grow; review storage separately. No automatic cron cleanup or accepted-history purge is enabled. Pause new source dispatch while reviewing cleanup, then use one approved operator. Each selected object is checked again against current private inventory/pins immediately before deletion. A failed request stops remaining deletes, persists UNKNOWN first, and requires read-only `--reconcile-report PRIVATE/retention-result.json --out PRIVATE/reconciled.json`. Use a new output file; no blind repeat with the old preview. Remote DELETE acknowledgement is separate from confirmed absence readback.

See `../runbooks/property-source-daily-recovery.md` for current stage recovery, exact migration/activation gates, manual withdrawal and rollback; historical dates above are retained as audit context.

## 2026-10-02 manual canary 與每日開關

`PROPERTY_SYNC_MANUAL_APPLY_ENABLED`是新增off-default GitHub variable。修復合併後，workflow_dispatch的apply/replay-apply/publication-only只接受此開關=true；schedule仍只接受PROPERTY_SYNC_DAILY_ENABLED=true。兩種apply都保留branch、scope、private evidence、DB host及python-v2.2 policy gates。Shadow仍不需要apply開關。

依序：daily=false → managed evidence token/private baseline readback → manual shadow → manual apply=true且daily=false的canary → accepted receipt/private readback/public驗證 → daily=true → 三次scheduled cycles。Rollback同時設兩個apply開關false。Token存在不等於已核對權限，manual成功不計入scheduled cycle。
