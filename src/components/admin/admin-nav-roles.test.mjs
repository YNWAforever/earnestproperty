import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { NAV_ENTRIES, roleCanOpen, visibleNavEntries } from "./admin-nav-roles.ts";
import { ADMIN_NAV_GROUPS } from "./admin-navigation.ts";
import { hasPermission } from "../../lib/control-plane/role-permissions.ts";

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");
const ROLES = ["admin", "manager", "agent", "viewer"];

// Each sidebar entry's FIRST server read, as the page makes it on arrival, and where its guard
// lives. `anchor` locates the server function; the first role array after it is the guard.
// `permission` is used where the guard is a control-plane permission rather than a role list.
const FIRST_READ = {
  "/admin": { file: "src/lib/neon/admin-data.ts", anchor: "const fetchAdminOverviewServer" },
  "/admin/my-results": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchMySalesResultsServer",
  },
  "/admin/share-listings": {
    file: "src/lib/neon/admin-properties.ts",
    anchor: "async function staff()",
  },
  "/admin/leads": { file: "src/lib/neon/admin-data.ts", anchor: "const fetchAdminLeadsServer" },
  "/admin/whatsapp": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchAdminConversationsServer",
  },
  "/admin/leads/command-center": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchCommandCenterServer",
  },
  "/admin/leads/share-results": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchShareResultsServer",
  },
  "/admin/listings": {
    file: "src/lib/neon/admin-properties.ts",
    anchor: "async function staff()",
  },
  "/admin/property-sync": {
    file: "src/lib/neon/admin-property-sync.ts",
    anchor: "const readServer",
  },
  "/admin/transactions": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchAdminTransactionsFilteredServer",
  },
  "/admin/cms": { file: "src/lib/neon/admin-data.ts", anchor: "const fetchAdminCmsServer" },
  "/admin/estates": { file: "src/lib/neon/admin-data.ts", anchor: "const fetchAdminCmsServer" },
  "/admin/segments": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchAdminCrmSegmentsServer",
  },
  "/admin/whatsapp-links": {
    file: "src/lib/neon/whatsapp-link-management.ts",
    anchor: "const page = createServerFn",
  },
  "/admin/whatsapp-settings": {
    file: "src/lib/neon/whatsapp-assignment.ts",
    anchor: "const settingsServer",
  },
  "/admin/blasts": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchAdminCampaignsServer",
  },
  "/admin/team": { file: "src/lib/neon/admin-team.ts", anchor: "async function withReadAccess" },
  "/admin/agents": {
    file: "src/lib/neon/admin-data.ts",
    anchor: "const fetchAdminAgentProfilesServer",
  },
  "/admin/analytics": {
    file: "src/lib/analytics/reporting.server.ts",
    anchor: "export async function fetchOperationalAnalytics",
  },
  "/admin/operations": {
    file: "src/routes/api.admin.control-plane.health.ts",
    permission: "system.health.read",
  },
};

const GUARD = /require\w*\((?:getRequest\(\)|request)?,?\s*\[([^\]]*)\]/;

function rolesAcceptedByServer(spec) {
  const source = read(spec.file);
  if (spec.permission) {
    assert.ok(source.includes(`requireStaffPermission(request, "${spec.permission}")`));
    return ROLES.filter((role) => hasPermission([role], spec.permission));
  }
  const start = spec.anchor ? source.indexOf(spec.anchor) : 0;
  assert.notEqual(start, -1, `${spec.anchor} not found in ${spec.file}`);
  const match = GUARD.exec(source.slice(start));
  assert.ok(match, `no role guard after ${spec.anchor || "file start"} in ${spec.file}`);
  return [...match[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
}

test("role guards cover every destination including the customer workflow tabs", () => {
  assert.deepEqual(Object.keys(FIRST_READ).sort(), NAV_ENTRIES.map((e) => e.to).sort());
  const shellTargets = ADMIN_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.to));
  const tabs = ["/admin/leads/command-center", "/admin/leads/share-results"];
  assert.equal(new Set(shellTargets).size, 18);
  assert.deepEqual(
    [...shellTargets].sort(),
    NAV_ENTRIES.map((entry) => entry.to)
      .filter((to) => !tabs.includes(to))
      .sort(),
  );
  const workflow = read("src/components/admin/CustomerWorkflowNav.tsx");
  for (const tab of tabs) assert.ok(workflow.includes(`to: "${tab}"`));
  assert.equal(ADMIN_NAV_GROUPS.find((group) => group.id === "daily")?.items.length, 7);
  assert.equal(ADMIN_NAV_GROUPS.find((group) => group.id === "management")?.collapsible, true);
  assert.equal(ADMIN_NAV_GROUPS.find((group) => group.id === "settings")?.collapsible, true);
});

test("an agent sees seven daily destinations and no locked entries", () => {
  assert.deepEqual(
    visibleNavEntries(["agent"]).map((entry) => entry.to),
    [
      "/admin",
      "/admin/my-results",
      "/admin/share-listings",
      "/admin/leads",
      "/admin/whatsapp",
      "/admin/listings",
      "/admin/transactions",
    ],
  );
  // Hidden, not greyed: the shell no longer has a locked rendering at all.
  const shell = read("src/components/admin/AdminNavigation.tsx");
  for (const gone of ["navDisabledClassName", "requiredRoleLabel", "aria-disabled", "Lock"]) {
    assert.ok(!shell.includes(gone), `AdminShell still mentions ${gone}`);
  }
  assert.match(shell, /visibleNavEntries\(roles\)/);
  assert.match(shell, /border-primary bg-primary\/10 font-semibold text-foreground/);
  assert.match(shell, /aria-expanded=\{expanded\}/);
  assert.match(shell, /aria-controls=\{itemsId\}/);
  assert.match(shell, /earnest:admin-nav-open-groups/);
});

test("navigation matches server reads except the agent operations shortcut", () => {
  for (const role of ROLES) {
    const visible = new Set(visibleNavEntries([role]).map((e) => e.to));
    for (const entry of NAV_ENTRIES) {
      const accepted = rolesAcceptedByServer(FIRST_READ[entry.to]);
      assert.equal(roleCanOpen([role], entry.roles), accepted.includes(role), entry.to);
      const dailyOnly = role === "agent" && entry.to === "/admin/operations";
      assert.equal(
        visible.has(entry.to),
        accepted.includes(role) && !dailyOnly,
        `${role} ${entry.to}`,
      );
    }
  }
});

test("operations remains accessible to agents and visible for mixed roles", () => {
  assert.ok(rolesAcceptedByServer(FIRST_READ["/admin/operations"]).includes("agent"));
  for (const role of ["admin", "manager", "viewer"]) {
    assert.ok(visibleNavEntries(["agent", role]).some((entry) => entry.to === "/admin/operations"));
  }
});

test("a failed session lookup (null roles) still renders every entry", () => {
  assert.equal(visibleNavEntries(null).length, NAV_ENTRIES.length);
  assert.equal(roleCanOpen(null, ["admin"]), true);
  assert.equal(roleCanOpen([], ["admin"]), false);
});

test("a viewer sees operations only and empty roles show no destinations", () => {
  assert.deepEqual(
    visibleNavEntries(["viewer"]).map((entry) => entry.to),
    ["/admin/operations"],
  );
  assert.deepEqual(visibleNavEntries([]), []);
  assert.equal(hasPermission(["manager"], "staff.manage"), false);
});
