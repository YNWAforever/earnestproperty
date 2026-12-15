# Daily 黃金必走盤 inventory from the incremental sale index

Date: 2026-12-16 (HKT). Owner approved using the complete daily incremental agent:540 sale index as homepage inventory evidence.

## Rule

1. The daily incremental collector already fetches the complete sale and rent indexes. For every sale card, it now pairs the source card order and raw 28Hse promotion badge with `agent_listing_ref` from that run's fresh detail or the previously accepted detail cache.
2. The request includes `meta.incremental.homepage_inventory` with `complete: true` only when the sale index is complete, the advertised count matches, every source id is unique, and every company reference and badge is valid. Otherwise it is `null`.
3. The normalized incremental envelope validates the evidence against the indexed sale membership. It is part of the immutable private bundle and receipt hash.
4. After the incremental receipt, public verification, and cache acceptance succeed, the `incremental` workflow job runs `incremental-daily.mjs homepage-inventory`. That phase writes the snapshot through `saveHomepageInventory` using `owner-homepage-inventory-v1`, which the existing homepage query already reads.
5. Missing or invalid evidence fails the post-accept homepage step visibly and leaves the prior snapshot untouched. The listing sync acceptance remains valid so the next day's run can retry.
6. The approved owner-capture publication path remains supported. Both writers use `allowNewerExisting`; an older snapshot is reported as `superseded-newer` instead of overwriting a newer daily snapshot or failing the run.

## Verification

- Python incremental collector tests cover card order, cached/fresh company references, empty complete sale indexes, and missing company references.
- Node contract and phase tests cover envelope validation, idempotent apply/replay, missing evidence before DB access, and newer-snapshot superseding.
- The daily workflow test asserts the homepage phase runs only after acceptance with the guarded database target.
