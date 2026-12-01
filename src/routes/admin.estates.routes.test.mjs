import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");

test("estate FAQ read finds later scopes, keeps sort order and distinguishes a draft-only estate", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { listAdminEstateFaqs } = await import("../lib/neon/admin-estate-faqs.server.ts");
  const db = new PGlite();
  const id = "70000000-0000-4000-8000-000000000001";
  const readFaqs = (id) =>
    listAdminEstateFaqs(id, async (sql, params) => (await db.query(sql, params)).rows);
  try {
    await db.exec(`CREATE TABLE estates (id uuid PRIMARY KEY, slug text);
      CREATE TABLE faqs (id int PRIMARY KEY, scope text, question text, answer text, sort_order int, published boolean, created_at timestamptz);
      INSERT INTO faqs SELECT n,'estate:a','other','answer',0,true,now() FROM generate_series(1,120) n;
      INSERT INTO faqs VALUES (121,'estate:z','later','answer',2,true,now()),(122,'estate:z','first','answer',1,false,now());`);
    assert.deepEqual(await readFaqs(id), { scope: null, faqs: [] });
    await db.query("INSERT INTO estates VALUES ($1,'empty')", [id]);
    assert.deepEqual(await readFaqs(id), { scope: "estate:empty", faqs: [] });
    await db.query("UPDATE estates SET slug='z' WHERE id=$1", [id]);
    const result = await readFaqs(id);
    assert.equal(result.scope, "estate:z");
    assert.deepEqual(
      result.faqs.map((row) => [row.question, row.published]),
      [
        ["first", false],
        ["later", true],
      ],
    );
    assert.match(result.faqs[1].version, /^[a-f0-9]{32}$/);
  } finally {
    await db.close();
  }
});

test("estate editor routes exist and export a Route", () => {
  for (const [path, routePath] of [
    ["src/routes/admin.estates.tsx", "/admin/estates"],
    ["src/routes/admin.estates_.$id.tsx", "/admin/estates_/$id"],
    ["src/routes/admin.estates_.new.tsx", "/admin/estates_/new"],
  ]) {
    const source = read(path);
    assert.match(source, /export const Route = createFileRoute/, `${path} must export Route`);
    assert.match(source, new RegExp(`createFileRoute\\("${routePath.replace(/\$/g, "\\$")}"\\)`));
    assert.match(source, /"robots", content: "noindex"/, `${path} must be noindexed`);
  }
});

test("the estate editor routes through the same revision engine as the CMS tab's dialog", () => {
  const source = read("src/components/admin/estates/AdminEstateEditorForm.tsx");
  assert.match(source, /from "@\/lib\/neon\/admin-cms"/);
  assert.match(source, /saveAdminCmsDraft/);
  assert.match(source, /publishAdminCmsRevision/);
  assert.match(source, /restoreAdminCmsRevision/);
  assert.match(source, /archiveAdminCmsResource/);
});

test("the form covers every P4 field the old CMS dialog has no UI for", () => {
  const source = read("src/components/admin/estates/AdminEstateEditorForm.tsx");
  for (const field of [
    "aliases",
    "address",
    "blocks",
    "school_net_code",
    "transport_note",
    "district_id",
    "avg_saleable_psf",
    "lat",
    "lng",
    "verified_at",
  ]) {
    assert.match(source, new RegExp(`\\b${field}\\b`), `form must expose ${field}`);
  }
});

test("verified_at is stamped by a button, never a manually-editable date field", () => {
  const source = read("src/components/admin/estates/AdminEstateEditorForm.tsx");
  assert.doesNotMatch(source, /type="date"[^>]*verified_at|verified_at[^>]*type="date"/);
  assert.match(source, /標記為已核實/);
});

test("the sidebar has a 屋苑管理 entry pointing at /admin/estates", () => {
  const source = read("src/components/admin/admin-navigation.ts");
  // Whitespace-tolerant: the entry gained a `roles` field and prettier now
  // wraps it across lines (CJK labels count double toward its 100-col width).
  assert.match(source, /to: "\/admin\/estates",\s*label: "屋苑管理"/);
});

test("every estate editor route is registered in the generated route tree", () => {
  const routeTree = read("src/routeTree.gen.ts");
  for (const path of ["'/admin/estates'", "'/admin/estates/$id'", "'/admin/estates/new'"]) {
    assert.ok(
      routeTree.includes(path),
      `${path} missing from routeTree.gen.ts -- did you run npm run build after adding the route file?`,
    );
  }
});
