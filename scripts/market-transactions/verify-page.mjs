import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { load } from "cheerio";

const base = "https://www.earnestproperty.com";

export async function inspect(path, validate, { request = fetch, wait = setTimeout } = {}) {
  let last;
  for (const delay of [0, 15_000, 30_000, 45_000, 60_000]) {
    if (delay) await wait(delay);
    try {
      const url = new URL(path, base);
      if (delay) url.searchParams.set("marketCheck", String(Date.now()));
      const response = await request(url, { signal: AbortSignal.timeout(20000) });
      assert.equal(response.status, 200);
      return validate(load(await response.text()));
    } catch (error) {
      last = error;
    }
  }
  throw new Error(`Public verification failed for ${path}: ${last?.message}`);
}
