import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

/**
 * Behaviour tests for the public-listing-number resolver, with `getSql` stubbed.
 *
 * These cover the decisions a source-contract test cannot: a public number that
 * maps to several active offerings must NOT resolve (the loader would otherwise
 * 404 a group URL after redirecting a visitor to it), a single match must resolve,
 * and an environment without the alias tables must fall back to the plain listing
 * query instead of failing the property page.
 */

const root = process.cwd();
const serverPath = "src/lib/neon/public-data.server.ts";

const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;

/**
 * Inline every relative import as a data: URL so the transpiled module can be
 * imported outside the bundler. Same harness as
 * src/lib/neon/agent-profiles.contract.test.mjs, which owns this technique.
 */
function inlineRelativeImports(source, dir) {
  return source.replace(/from "\.\/([\w.-]+?)(?:\.js)?"/g, (match, name) => {
    for (const candidate of [`${name}.ts`, `${name}.js`]) {
      const path = join(root, dir, candidate);
      if (!existsSync(path)) continue;
      const code = readFileSync(path, "utf8");
      return `from "${dataUrl(candidate.endsWith(".ts") ? transpile(code) : code)}"`;
    }
    return match;
  });
}

let importCounter = 0;

async function importServerWithQuery(query) {
  importCounter += 1;
  globalThis.__publicListingAliasQuery = query;

  // The counter makes each stub module (and therefore each imported copy of the
  // server module) unique, so a previous test's query cannot leak into the next.
  const dbUrl = dataUrl(
    `export const getSql = () => ({ query: (...args) => globalThis.__publicListingAliasQuery(...args) });\n// ${importCounter}`,
  );
  const executable = inlineRelativeImports(
    transpile(readFileSync(join(root, serverPath), "utf8"))
      .replace('import "@tanstack/react-start/server-only";', "")
      .replace('from "./db.server"', `from "${dbUrl}"`),
    "src/lib/neon",
  );

  return import(dataUrl(executable));
}

const LISTING_ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  listing_no: "A043099-6829828-S",
  public_listing_no: "A043099",
  title_zh: "測試盤",
  deal_type: "sale",
  status: "active",
  price: 8_000_000,
};

const dueMissingTable = (table) =>
  Object.assign(new Error(`relation "${table}" does not exist`), { code: "42P01" });

test("a public number resolves only when exactly one active offering carries it", async () => {
  const calls = [];
  const server = await importServerWithQuery(async (sql, params) => {
    calls.push({ sql, params });
    return [LISTING_ROW, { ...LISTING_ROW, id: "sibling", listing_no: "A043099-6830008-S" }];
  });

  const ambiguous = await server.fetchPropertyByPublicListingNo({ publicListingNo: "A043099" });
  assert.equal(ambiguous, null, "two active offerings must not resolve to one");
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM property_public_members pub/);
  assert.match(calls[0].sql, /LIMIT 2/);
  assert.deepEqual(calls[0].params, ["A043099"]);

  const single = await importServerWithQuery(async () => [LISTING_ROW]);
  const resolved = await single.fetchPropertyByPublicListingNo({ publicListingNo: "A043099" });
  assert.equal(resolved?.listing_no, "A043099-6829828-S");
  assert.equal(resolved?.public_listing_no, "A043099");

  const empty = await importServerWithQuery(async () => []);
  assert.equal(await empty.fetchPropertyByPublicListingNo({ publicListingNo: "UNKNOWN" }), null);
});

test("a missing alias table disables public numbers instead of failing the page", async () => {
  const publicCalls = [];
  const server = await importServerWithQuery(async (sql) => {
    publicCalls.push(sql);
    throw dueMissingTable("property_public_members");
  });
  assert.equal(await server.fetchPropertyByPublicListingNo({ publicListingNo: "A043099" }), null);
  assert.equal(publicCalls.length, 1);

  // The listing lookup retries without the alias join, so the page still renders.
  const listingCalls = [];
  const listingServer = await importServerWithQuery(async (sql, params) => {
    listingCalls.push({ sql, params });
    if (sql.includes("property_public_members")) throw dueMissingTable("property_public_members");
    return [LISTING_ROW];
  });
  const listed = await listingServer.fetchPropertyByListingNo({
    listingNo: LISTING_ROW.listing_no,
  });
  assert.equal(listed?.listing_no, LISTING_ROW.listing_no);
  assert.equal(listingCalls.length, 2, "must retry exactly once without the alias join");
  assert.match(listingCalls[0].sql, /property_public_members/);
  assert.doesNotMatch(listingCalls[1].sql, /property_public_members/);
  assert.deepEqual(listingCalls[1].params, [LISTING_ROW.listing_no]);
});

test("any other database error from the alias lookup still surfaces", async () => {
  const denied = Object.assign(new Error("permission denied for table property_public_members"), {
    code: "42501",
  });
  const server = await importServerWithQuery(async () => {
    throw denied;
  });
  await assert.rejects(
    server.fetchPropertyByPublicListingNo({ publicListingNo: "A043099" }),
    (error) => error === denied,
  );

  await assert.rejects(
    server.fetchPropertyByListingNo({ listingNo: LISTING_ROW.listing_no }),
    (error) => error === denied,
  );
});

test("a listing lookup carries the alias through to the row", async () => {
  const server = await importServerWithQuery(async () => [LISTING_ROW]);
  const row = await server.fetchPropertyByListingNo({ listingNo: LISTING_ROW.listing_no });
  assert.equal(row?.public_listing_no, "A043099");

  const withoutAlias = await importServerWithQuery(async () => [
    { ...LISTING_ROW, public_listing_no: null },
  ]);
  const plain = await withoutAlias.fetchPropertyByListingNo({ listingNo: LISTING_ROW.listing_no });
  assert.equal(plain?.public_listing_no, null);
});

test("a blank public number short-circuits before reaching the database", async () => {
  let calls = 0;
  const server = await importServerWithQuery(async () => {
    calls += 1;
    return [LISTING_ROW];
  });

  assert.equal(await server.fetchPropertyByPublicListingNo({ publicListingNo: "" }), null);
  assert.equal(await server.fetchPropertyByPublicListingNo({ publicListingNo: "   " }), null);
  assert.equal(calls, 0, "no query should be issued for an empty path value");
});
