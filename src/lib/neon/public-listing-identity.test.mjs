import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

/**
 * Unit tests for the shared public-listing-identity module.
 *
 * The module holds the rule that decides whether a public listing number may be
 * treated as a canonical URL (exactly one active offering) and the predicate that
 * recognises an environment where the alias tables have not been created yet. Both
 * are data-safety decisions: a wrong "true" from the predicate would let a missing
 * table crash the public property page, and a wrong ambiguity rule would redirect
 * visitors to a silently chosen sibling offering.
 */

const root = process.cwd();
const modulePath = "src/lib/neon/public-listing-identity.ts";

const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;

async function importIdentityModule() {
  assert.equal(readFileSync(join(root, modulePath), "utf8").length > 0, true);
  return import(dataUrl(transpile(readFileSync(join(root, modulePath), "utf8"))));
}

test("the alias column only publishes a number with exactly one active offering", async () => {
  const identity = await importIdentityModule();

  // The expression must join the alias table, filter siblings to active rows, and
  // require a single active member before exposing the number.
  assert.match(identity.publicListingIdentityJoin, /LEFT JOIN property_public_members pub/);
  assert.match(identity.publicListingIdentityJoin, /pub\.property_id = p\.id/);
  assert.match(identity.publicListingAliasColumns, /CASE/);
  assert.match(identity.publicListingAliasColumns, /sibling_property\.status = 'active'/);
  assert.match(identity.publicListingAliasColumns, /\) = 1/);
  assert.match(identity.publicListingAliasColumns, /END AS public_listing_no/);

  // The batch lookup shares the same active-group counting rule.
  assert.match(identity.activePublicGroupCountsCte, /active_public_group_counts AS \(/);
  assert.match(identity.activePublicGroupCountsCte, /count\(\*\)::int AS active_members/);
  assert.match(identity.activePublicGroupCountsCte, /grouped_property\.status = 'active'/);
});

test("a missing alias table is recognised so callers can degrade instead of 500", async () => {
  const { isMissingPublicListingIdentityError } = await importIdentityModule();

  for (const message of [
    'relation "property_public_members" does not exist',
    'relation "property_public_groups" does not exist',
    "Table property_public_members is missing",
  ]) {
    const error = Object.assign(new Error(message), { code: "42P01" });
    assert.equal(isMissingPublicListingIdentityError(error), true, message);
  }

  // Only undefined_table for THESE tables may be swallowed. A permission failure,
  // a syntax error, or a missing unrelated table must still surface.
  const denied = Object.assign(new Error("permission denied for table properties"), {
    code: "42501",
  });
  assert.equal(isMissingPublicListingIdentityError(denied), false);

  const syntax = Object.assign(new Error("syntax error at or near SELECT"), { code: "42601" });
  assert.equal(isMissingPublicListingIdentityError(syntax), false);

  const unrelated = Object.assign(new Error('relation "properties_v2" does not exist'), {
    code: "42P01",
  });
  assert.equal(isMissingPublicListingIdentityError(unrelated), false);

  // Code reported as a non-object property or with no code at all.
  assert.equal(isMissingPublicListingIdentityError({ code: 42 }), false);
  assert.equal(isMissingPublicListingIdentityError(new Error("boom")), false);
  assert.equal(isMissingPublicListingIdentityError(null), false);
  assert.equal(isMissingPublicListingIdentityError(undefined), false);
  assert.equal(isMissingPublicListingIdentityError("42P01"), false);
});

test("the message fallback still recognises the table name without a column hint", async () => {
  const { isMissingPublicListingIdentityError } = await importIdentityModule();

  const error = Object.assign(
    new Error(
      'relation "public.property_public_members" does not exist; query context unavailable',
    ),
    { code: "42P01" },
  );
  assert.equal(isMissingPublicListingIdentityError(error), true);
});
