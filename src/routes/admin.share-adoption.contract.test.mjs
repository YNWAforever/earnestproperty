import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");

test("supervisor adoption board is a read-only admin/manager staff workspace", () => {
  const route = read("src/routes/admin.share-adoption.tsx");
  assert.match(route, /createFileRoute\("\/admin\/share-adoption"\)/);
  assert.match(route, /AdminStaffWorkspace/);
  assert.match(route, /roles=\{\["admin", "manager"\]\}/);
  assert.match(route, /validateSearch: parseShareAdoptionRangeSearch/);
  assert.match(route, /resolveShareAdoptionRange/);
  assert.match(route, /fetchShareAdoptionBoard/);
  assert.match(route, /AdminError/);
  assert.match(route, /useStaffWorkspaceCurrent/);
  assert.doesNotMatch(route, /method:\s*"POST"/);
});

test("adoption client read is GET-only and guarded for admin/manager", () => {
  const client = read("src/lib/neon/admin-data.ts");
  const start = client.indexOf("const fetchShareAdoptionBoardServer");
  assert.notEqual(start, -1);
  const handler = client.slice(start, start + 500);
  assert.match(handler, /createServerFn\(\{ method: "GET" \}\)/);
  assert.match(handler, /parseAnalyticsDateRange/);
  assert.match(handler, /requireStaff\(\["admin", "manager"\]\)/);
  assert.match(client, /export async function fetchShareAdoptionBoard/);
});

test("adoption board keeps verified, self-reported and unavailable telemetry distinct", () => {
  const component = read("src/components/admin/analytics/ShareAdoptionBoard.tsx");
  const definitions = read("src/lib/analytics/share-adoption.ts");
  for (const text of [
    "唔係個人排名",
    "系統觀察",
    "系統驗證分享",
    "私人查詢（Sales 自報）",
    "不能推算未記錄查詢或個人表現",
    "部分互動統計未可用；以下以「—」顯示，不代表零。",
    'aria-label="主管採用板 Sales 列表"',
    "未設定公開頁",
  ])
    assert.ok(component.includes(text), text);
  for (const text of ["期內未見系統紀錄", "私人查詢未排下一步", "逾期私人跟進"])
    assert.ok(definitions.includes(text), text);
});

test("manager entry points link to the adoption board without adding a sidebar destination", () => {
  for (const [path, anchor] of [
    ["src/routes/admin.index.tsx", 'to="/admin/share-adoption"'],
    ["src/routes/admin.analytics.tsx", 'to="/admin/share-adoption"'],
    ["src/routes/admin.leads_.share-results.tsx", 'to="/admin/share-adoption"'],
  ])
    assert.ok(read(path).includes(anchor), `${path} should link to ${anchor}`);
  const nav = read("src/components/admin/admin-navigation.ts");
  assert.equal(nav.includes("/admin/share-adoption"), false);
});

test("the generated route tree contains the adoption board route", () => {
  assert.match(read("src/routeTree.gen.ts"), /['"]\/admin\/share-adoption['"]/);
});
