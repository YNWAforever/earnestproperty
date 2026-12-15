# Earnest Property website audit

Reviewed December 15–16, 2026, Hong Kong time. The production deployment and `origin/main` both used `95936793` at the start of the audit. The fixes are in a separate local checkout of that revision. Production still needs a release.

## Public website

| Finding | Change | Verification |
| --- | --- | --- |
| Enter did nothing on the homepage. On a 375 px phone the search button was below the visible area. | Added a search form, visible buy and rent choices, and a field labelled for estate, street or listing number. Budget and bedroom filters remain on the results page. | Checked rent by Enter, sale by button, trimmed input and an empty search. The button fits the first screen at 320, 375 and 1440 px. |
| Opening a direct link such as `/listings?keyword=12345` silently dropped the keyword. | Preserve numeric input as text while rejecting malformed input. | Verified the actual results field and tested leading zeros, Chinese text and invalid values. |
| The mobile filter panel covered results after Enter and lacked a screen-reader title. | Use form submission for both layouts and close the labelled mobile panel when filters are applied. | Verified the dialog name, closing, URL, pagination, browser Back and saved search. |
| Six of 54 production accessibility checks failed. | Improved market pagination contrast and semantics, enabled keyboard scrolling of market tables and increased Chinese text sizes on estate and blog pages. | All 54 checks passed locally across 27 targets at 375 and 1440 px. The expanded monthly table also accepted keyboard focus. |
| Blog validation rebuilt the document schema at every node. | Reuse the schema and defer only the recursive child reference. | The registry test took about 0.25 seconds after the fix. The previous runs exceeded the unchanged five-second limit. |

## Data freshness

**Homepage promotions need fresh approved inventory.** The latest complete snapshot used by 黃金必走盤 was captured on December 11 at 22:20 HKT. It was about 98 hours old during the audit, past the 36-hour warning threshold. The page deliberately keeps the last approved set. An incremental import and a replay of the same owner capture cannot supply a newer full promotion index. Use the approved full sale capture procedure in `docs/reports/2026-10-27-homepage-gold-inventory.md` and verify that the stored capture time advances. The current reader retains stale membership, superseding that report's historical empty-band behavior.

**Two listing jobs still need review.** The December 15 incremental run `49443590554` failed while fetching changed details, before apply or publication. Its public log reports `INCREMENTAL_PROCESS_FAILED` without the underlying provider diagnostic. Check the private collection report before retrying. Old-site sync `49580141431` reported 58.39% discovery coverage and blocked withdrawals. It deactivated zero listings. Compare the source inventory with the previous successful discovery before retrying. Keep the coverage threshold in place.

**Estate registration publication recovered.** Run `49262200356` restored the previous version after 縉皇居 returned 113 records against an expected 114. The verifier stopped after about 97 seconds. The public pointer and server snapshot can each cache data for 60 seconds. Overlapping cache windows can explain this timing, though the logs do not prove that cause. The local verifier adds a final check after 150 seconds of cumulative waits. Tests simulate a delayed update and a persistent mismatch. The latter still fails verification and leaves rollback in place.

The scheduled production run `49586197526` independently succeeded on December 16. The active feed contained 8,907 source rows through December 14, including 114 for 縉皇居. The updated read-only verifier matched all 62 live estate pages, a year filter, pagination and a linked rental listing.

## Scope and release checks

- All 78 sampled public URLs responded successfully. Nine estate pages had no visible photo in their main content. Existing editorial rules exclude unverified unit and view photos from estate headers. Verified exterior photos would improve `chui-king-garden`, `hoi-wai-garden`, `kwun-hoi-villas`, `monte-carlo-villas`, `riviera`, `both-wealth-garden`, `tuen-mun-court`, `pearl-island-bungalow` and `pearl-garden`.
- Production build and TypeScript passed. Repository lint reported zero errors and nine existing Fast Refresh warnings. All 21 selected application test suites passed, including an isolated rerun of the price-formatting scan after a timeout.
- The local production bundle passed 54 accessibility and 14 public acceptance scenarios. The run with the current market feed required a serial acceptance rerun after a local network-buffer error on `/mortgage`. All 14 passed on rerun. The local database connection enforced read-only transactions.
- All 331 isolated Chromium tests for admin navigation, admin layout, mobile controls and public enquiry forms passed. Simulated submissions covered feedback and recovery. These checks do not verify delivery to staff phones or inboxes.
- The clean local build uses `/contact` when WhatsApp settings are absent. Production HTML for `/`, `/contact` and `/listings` contained `wa.me` and site tracking links. Check the configured contact paths after deployment. The audit did not send any enquiries or messages, edit production records, dispatch sync jobs or deploy code.
