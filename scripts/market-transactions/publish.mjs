import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildMarketSnapshot } from "../../src/content/market-transactions.ts";
import {
  marketBlobBase,
  readMarketPointer,
  readMarketVersion,
  versionUrl,
} from "../../src/content/market-version.ts";

const [command, dir] = process.argv.slice(2);
const fallback = new URL(
  "../../src/content/fixtures/market-transactions-62-estates-20261123.json",
  import.meta.url,
);
const read = async (name) => JSON.parse(await readFile(join(dir, name), "utf8"));
const save = (name, value) => writeFile(join(dir, name), JSON.stringify(value));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function put(url, body, overwrite) {
  const host = new URL(marketBlobBase).hostname.split(".")[0];
  const token = [process.env.BLOB_READ_WRITE_TOKEN, process.env.IMPORT_BLOB_READ_WRITE_TOKEN].find(
    (candidate) => candidate?.split("_")[3]?.toLowerCase() === host,
  );
  assert(token, "Market publishing store does not match the website");
  const store = token.split("_")[3];
  const path = new URL(url).pathname.slice(1);
  assert(
    overwrite
      ? path === "estate-market/v1/current.json"
      : /^estate-market\/v1\/snapshots\/[0-9a-f]{64}\.json$/.test(path),
  );
  const response = await fetch(
    `https://vercel.com/api/blob/?${new URLSearchParams({ pathname: path })}`,
    {
      method: "PUT",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
      body,
      headers: {
        authorization: `Bearer ${token}`,
        "x-vercel-blob-store-id": store,
        "x-api-version": "12",
        "x-vercel-blob-access": "public",
        "x-content-type": "application/json",
        "x-cache-control-max-age": overwrite ? "60" : "31536000",
        ...(overwrite ? { "x-allow-overwrite": "1" } : {}),
      },
    },
  );
  if (!response.ok) throw new Error(`Market Blob PUT returned ${response.status}`);
  const metadata = await response.json();
  assert.equal(metadata.url, url);
}

async function validated(digest) {
  const doc = await readMarketVersion(digest, true);
  buildMarketSnapshot(doc);
  return doc;
}

async function storeVersion(doc) {
  const bytes = Buffer.from(JSON.stringify(doc));
  const digest = hash(bytes);
  const url = versionUrl(digest);
  const check = await fetch(`${url}?exists=${crypto.randomUUID()}`, {
    method: "HEAD",
    signal: AbortSignal.timeout(8000),
  });
  if (check.status === 404) await put(url, bytes, false);
  else assert(check.ok, `Market version HEAD returned ${check.status}`);
  for (let attempt = 0; ; attempt++) {
    try {
      await validated(digest);
      break;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("HTTP 404")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
    }
  }
  return digest;
}

if (command === "prepare") {
  const pointer = await readMarketPointer(true);
  const baseline = pointer
    ? await validated(pointer.current)
    : JSON.parse(await readFile(fallback, "utf8"));
  await save("baseline.json", baseline);
  await save("before.json", pointer);
  if (process.env.GITHUB_OUTPUT)
    await writeFile(process.env.GITHUB_OUTPUT, `version=${pointer?.current ?? "bundled"}\n`, {
      flag: "a",
    });
} else if (command === "publish") {
  const doc = await read("snapshot.json");
  const snapshot = buildMarketSnapshot(doc);
  const roster = JSON.parse(
    await readFile(new URL("./estate-searches.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(snapshot.estates.map((e) => e.slug).sort(), roster.map((e) => e.slug).sort());
  const before = await read("before.json");
  const changes = Object.values(await read("report.json"));
  assert.equal(changes.length, 62);
  const baseline = await read("baseline.json");
  assert.equal(
    snapshot.counts.sourceRows,
    baseline.counts.sourceRows + changes.reduce((total, r) => total + r.added, 0),
    "Incremental publication must preserve every historical registration",
  );
  assert.deepEqual(await readMarketPointer(true), before, "Baseline changed since collection");
  const changed = !before || changes.some((r) => r.added || r.changed);
  const previous = before?.current ?? (await storeVersion(await read("baseline.json")));
  const active = changed ? await storeVersion(doc) : previous;
  if (!before || active !== before.current) {
    await put(
      `${marketBlobBase}/current.json`,
      JSON.stringify({ current: active, previous }),
      true,
    );
  }
  await save("published.json", { active, previous, changed });
  console.log(
    JSON.stringify({
      active,
      changed,
      ...snapshot.counts,
      registrationThrough: snapshot.registrationThrough,
    }),
  );
} else if (command === "rollback") {
  const { active, previous, changed } = await read("published.json");
  if (changed && active !== previous && previous) {
    const pointer = await readMarketPointer(true);
    assert.equal(pointer?.current, active, "Publication changed; stop rollback");
    await validated(previous);
    await put(
      `${marketBlobBase}/current.json`,
      JSON.stringify({ current: previous, previous: active }),
      true,
    );
    console.log("Restored", previous);
  }
} else throw new Error("Expected prepare, publish or rollback");
