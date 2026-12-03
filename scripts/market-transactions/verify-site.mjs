import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { load } from "cheerio";
import {
  buildMarketSnapshot,
  getEstateMarketTransactions,
} from "../../src/content/market-transactions.ts";

const [input, output] = process.argv.slice(2);
const snapshot = buildMarketSnapshot(JSON.parse(await readFile(input, "utf8")));
const base = "https://www.earnestproperty.com";
const receipt = [];
async function inspect(path, validate) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const url = new URL(path, base);
      if (attempt) url.searchParams.set("marketCheck", String(Date.now()));
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      assert.equal(response.status, 200);
      return validate(load(await response.text()));
    } catch (error) {
      last = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 15000));
    }
  }
  throw new Error(`Public verification failed for ${path}: ${last?.message}`);
}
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
