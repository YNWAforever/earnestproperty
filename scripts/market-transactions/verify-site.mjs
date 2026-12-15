import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { inspect } from "./verify-page.mjs";
import {
  buildMarketSnapshot,
  getEstateMarketTransactions,
} from "../../src/content/market-transactions.ts";

const [input, output] = process.argv.slice(2);
const snapshot = buildMarketSnapshot(JSON.parse(await readFile(input, "utf8")));
const receipt = [];
function checkTable(section, market) {
  assert.equal(section.length, 1);
  if (!market.total) {
    assert.equal(section.find('[aria-label="市場註冊成交紀錄表，可橫向捲動"] table').length, 0);
    assert.match(section.text(), /未有此屋苑紀錄|沒有符合的紀錄/);
    return;
  }
  const rows = section.find("table").first().find("tbody tr");
  assert.equal(rows.length, market.rows.length);
  assert.equal(
    section
      .text()
      .match(/共\s*([\d,]+)\s*筆/)?.[1]
      .replaceAll(",", ""),
    String(market.total),
  );
  for (let i = 0; i < rows.length; i++)
    assert.equal(
      rows.eq(i).find("td").first().find("time").attr("datetime"),
      market.rows[i].registrationDate,
    );
}
let listing;
for (let i = 0; i < snapshot.estates.length; i += 4) {
  await Promise.all(
    snapshot.estates.slice(i, i + 4).map(async (estate) => {
      const market = getEstateMarketTransactions(snapshot, estate.slug);
      await inspect(`/estate/${estate.slug}`, ($) => {
        checkTable($("#market-registrations-heading").closest("section"), market);
        if (estate.slug === "bellagio") listing = $("a[href^='/property/']").first().attr("href");
      });
      receipt.push({ slug: estate.slug, total: market.total, latest: estate.registrationThrough });
    }),
  );
}
const year = Number(snapshot.rowsByEstate.bellagio[0].registrationDate.slice(0, 4));
for (const [query, filters] of [
  ["mtPage=2", { page: 2 }],
  [`mtYear=${year}`, { year }],
]) {
  const market = getEstateMarketTransactions(snapshot, "bellagio", filters);
  await inspect(`/estate/bellagio?${query}`, ($) =>
    checkTable($("#market-registrations-heading").closest("section"), market),
  );
}
assert(listing?.startsWith("/property/"));
await inspect(listing, ($) => {
  const section = $("#listing-estate-market-heading").closest("section");
  assert.match(section.text(), /碧堤半島/);
  assert.equal(
    section.find("tbody tr").first().find("time").attr("datetime"),
    snapshot.rowsByEstate.bellagio[0].registrationDate,
  );
});
await writeFile(
  output,
  JSON.stringify({
    verifiedAt: new Date().toISOString(),
    estates: receipt,
    listing,
    filterYear: year,
    page: 2,
  }),
);
console.log(`Verified ${receipt.length} estate pages, filters, pagination and ${listing}`);
