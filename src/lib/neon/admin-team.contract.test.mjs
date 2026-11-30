import assert from "node:assert/strict";
import test from "node:test";

import { createAdminTeamReadModel, decodeAdminTeamCursor } from "./admin-team.server.ts";
import {
  changeStaffDutyManagerSchema,
  changeStaffRolesSchema,
  createAdminTeamServerBoundary,
  inviteStaffMemberSchema,
  linkStaffIdentitySchema,
} from "./admin-team.ts";

const actor = {
  staffId: "11111111-1111-4111-8111-111111111111",
  authUserId: "auth-admin",
  email: "admin@example.test",
  name: "Admin",
  roles: ["admin"],
  bootstrap: false,
  matchedProfileOnly: false,
};

const staffId = "22222222-2222-4222-8222-222222222222";

// invitationState() (admin-team.server.ts) compares this against a live
// Date.now(), with no injectable clock -- a fixed calendar date here goes
// stale and silently flips "sent" to "expired" once real time passes it.
// Computed relative to test-run time so it never does.
const FUTURE_INVITATION_EXPIRY = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

test("paging the team keeps the same filtered totals and skips readiness for an empty page", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  let readinessReads = 0;
  const model = createAdminTeamReadModel({
    queryRows: async (sql, params) => (await db.query(sql, params)).rows,
    fetchStaffReadiness: async () => {
      readinessReads++;
      return [];
    },
  });
  try {
    await db.exec(`CREATE SCHEMA neon_auth;
      CREATE TABLE neon_auth."user" (id uuid, email text, "emailVerified" boolean);
      CREATE TABLE staff_users (id uuid PRIMARY KEY, name_zh text, name_en text, email text, auth_user_id text, branch_id uuid, active boolean, is_duty_manager boolean, created_at timestamptz, updated_at timestamptz);
      CREATE TABLE staff_roles (staff_user_id uuid, role text);
      CREATE TABLE staff_identity_actions (target_staff_id uuid, action text, state text, safe_error_code text, retry_after timestamptz, provider_expires_at timestamptz, created_at timestamptz, id uuid);
      INSERT INTO staff_users(id,name_en,active,created_at,updated_at) SELECT gen_random_uuid(),'Staff '||n,n<3,now(),now() FROM generate_series(1,3) n;`);
    const first = await model.listAdminTeam({ limit: 1, state: "active" }, actor);
    const next = await model.listAdminTeam(
      { limit: 1, state: "active", cursor: first.nextCursor },
      actor,
    );
    assert.equal(first.counts.active, 2);
    assert.deepEqual(next.counts, first.counts);
    assert.notEqual(first.members[0].id, next.members[0].id);
    assert.equal(next.nextCursor, null);
    const empty = await model.listAdminTeam({ q: "no match" }, actor);
    assert.deepEqual(empty.members, []);
    assert.equal(readinessReads, 2);
  } finally {
    await db.close();
  }
});

function fixture({ detailRow = {} } = {}) {
  const queries = [];
  const model = createAdminTeamReadModel({
    queryRows: async (statement, params = []) => {
      queries.push({ statement, params });
      if (statement.includes("team_page")) {
        return [
          {
            id: staffId,
            name: "  Ada Lovelace  ",
            email: "Ada@Example.Test",
            auth_user_id: "auth-ada",
            neon_auth_user_id: "auth-ada",
            neon_auth_email_verified: true,
            branch_id: null,
            roles: ["admin", "manager"],
            active: true,
            is_duty_manager: true,
            created_at: "2026-08-16T00:00:00.123Z",
            updated_at: "2026-08-16T01:00:00.456Z",
            created_at_cursor: "2026-08-16T00:00:00.123456Z",
            latest_action: "invite",
            latest_action_state: "succeeded",
            latest_retry_after: null,
            latest_provider_expires_at: FUTURE_INVITATION_EXPIRY,
            active_count: 7,
            invited_count: 2,
            suspended_count: 1,
            attention_count: 3,
          },
          {
            id: "44444444-4444-4444-8444-444444444444",
            name: "Grace Hopper",
            email: "grace@example.test",
            roles: ["manager"],
            active: true,
            created_at: "2026-08-15T00:00:00.123Z",
            updated_at: "2026-08-15T01:00:00.456Z",
            created_at_cursor: "2026-08-15T00:00:00.123456Z",
            latest_action: null,
            latest_action_state: null,
            latest_retry_after: null,
            latest_provider_expires_at: null,
            active_count: 7,
            invited_count: 2,
            suspended_count: 1,
            attention_count: 3,
          },
        ];
      }
      const defaultDetailRow = {
        id: staffId,
        name: "Ada Lovelace",
        email: "ada@example.test",
        auth_user_id: "auth-ada",
        neon_auth_user_id: "auth-ada",
        neon_auth_email_verified: true,
        roles: ["admin"],
        active: true,
        created_at: "2026-08-16T00:00:00.123Z",
        updated_at: "2026-08-16T01:00:00.456Z",
        latest_action: "invite",
        latest_action_state: "retryable_failure",
        latest_safe_error_code: "PROVIDER_UNAVAILABLE",
        latest_retry_after: "2026-08-16T02:00:00.000Z",
        latest_provider_expires_at: "2026-08-17T00:00:00.000Z",
        activity: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            action: "staff.invited",
            outcome: "success",
            createdAt: "2026-08-16T00:00:00.000Z",
          },
        ],
      };
      return [{ ...defaultDetailRow, ...detailRow }];
    },
    fetchStaffAccessSummary: async () => ({
      staffId,
      roles: ["admin"],
      active: true,
      isSelf: false,
      isLastAdmin: false,
      isProtected: false,
      owned: { inquiries: 2 },
      ownedTotal: 2,
    }),
  });
  return { model, queries };
}

test("listAdminTeam projects safe filtered members, counts, and a keyset cursor", async () => {
  const { model, queries } = fixture();
  const result = await model.listAdminTeam(
    {
      q: "  ADA@EXAMPLE.TEST  ",
      role: "admin",
      state: "active",
      limit: 1,
      cursor: Buffer.from(
        JSON.stringify({ createdAt: "2026-08-15T00:00:00.654321Z", id: staffId }),
      ).toString("base64url"),
    },
    actor,
  );

  assert.deepEqual(result.counts, { active: 7, invited: 2, suspended: 1, attention: 3 });
  assert.deepEqual(result.members[0], {
    id: staffId,
    name: "Ada Lovelace",
    email: "Ada@Example.Test",
    roles: ["admin", "manager"],
    accessState: "active",
    isDutyManager: true,
    invitationState: "sent",
    invitationRetryAfter: null,
    invitationExpiresAt: FUTURE_INVITATION_EXPIRY,
    createdAt: "2026-08-16T00:00:00.123Z",
    updatedAt: "2026-08-16T01:00:00.456Z",
    needsAttention: false,
    onboarding: {
      steps: {
        staffActive: "ready",
        invitation: "not_required",
        emailVerified: "ready",
        identityBound: "ready",
        roleBranch: "ready",
        inboxAssignment: "not_required",
        inboxPrivateNote: "not_required",
        staffPhone: "not_required",
      },
      attentionReasons: [],
    },
  });
  assert.deepEqual(decodeAdminTeamCursor(result.nextCursor), {
    createdAt: "2026-08-16T00:00:00.123456Z",
    id: staffId,
  });

  assert.equal(queries.length, 1);
  const { statement, params } = queries[0];
  assert.match(statement, /FROM staff_users s/);
  assert.match(statement, /staff_roles/);
  assert.match(statement, /LEFT JOIN LATERAL[\s\S]*staff_identity_actions/);
  assert.match(statement, /ILIKE/);
  assert.match(statement, /team_role\.role::text = \$2/);
  assert.doesNotMatch(statement, /team_role\.role = \$2/);
  assert.match(statement, /ORDER BY created_at DESC, id DESC/);
  assert.match(
    statement,
    /team_page AS \(\s*SELECT \* FROM team_base\s*WHERE [^\n]+\(created_at, id::uuid\) < \(/,
  );
  assert.match(statement, /COUNT\(\*\) FILTER \(WHERE active\) AS active_count/);
  assert.doesNotMatch(statement, /\bOFFSET\b/);
  assert.equal(params[0], "ada@example.test");
  assert.equal(params[1], "admin");
  assert.equal(params[2], "active");
  assert.equal(params[3], "2026-08-15T00:00:00.654321Z");
  assert.equal(params[4], staffId);
  assert.equal(params.at(-1), 2);
});

test("getAdminTeamMember returns a safe detail projection with ownership and activity", async () => {
  const { model } = fixture();
  const result = await model.getAdminTeamMember({ staffId }, actor);

  assert.equal(result.member.id, staffId);
  assert.equal(result.member.invitationState, "failed");
  assert.equal(result.member.needsAttention, true);
  assert.equal(result.identity.authUserLinked, true);
  assert.deepEqual(result.ownership, { counts: { inquiries: 2 }, total: 2 });
  assert.equal(result.latestOperation.safeErrorCode, "PROVIDER_UNAVAILABLE");
  assert.deepEqual(result.recentActivity, [
    {
      id: "33333333-3333-4333-8333-333333333333",
      action: "staff.invited",
      outcome: "success",
      createdAt: "2026-08-16T00:00:00.000Z",
    },
  ]);
  assert.match(result.version, /^\d{4}-\d{2}-\d{2}T/);
  assert.doesNotMatch(JSON.stringify(result), /token|provider_payload|email_body|cookie|password/i);
});

test("invalid list and member inputs fail closed with 400", async () => {
  const { model } = fixture();
  for (const input of [
    { q: "x".repeat(201) },
    { role: "owner" },
    { state: "deleted" },
    { cursor: "not-a-cursor" },
    { limit: 51 },
  ]) {
    await assert.rejects(
      () => model.listAdminTeam(input, actor),
      (error) => error instanceof Response && error.status === 400,
    );
  }
  await assert.rejects(
    () => model.getAdminTeamMember({ staffId: "not-a-uuid" }, actor),
    (error) => error instanceof Response && error.status === 400,
  );
});

test("admin Team cursors require canonical base64url and real UTC microsecond timestamps", () => {
  const valid = Buffer.from(
    JSON.stringify({ createdAt: "2028-02-29T23:59:59.123456Z", id: staffId }),
  ).toString("base64url");
  assert.deepEqual(decodeAdminTeamCursor(valid), {
    createdAt: "2028-02-29T23:59:59.123456Z",
    id: staffId,
  });

  const impossibleDate = Buffer.from(
    JSON.stringify({ createdAt: "2026-02-30T12:00:00.123456Z", id: staffId }),
  ).toString("base64url");
  for (const cursor of [valid + "=", valid + " ", impossibleDate]) {
    assert.throws(
      () => decodeAdminTeamCursor(cursor),
      (error) => error instanceof Response && error.status === 400,
    );
  }
});

test("server read boundary authorizes admin and manager before loading the data module", async () => {
  const request = new Request("https://earnest.test/admin/team");
  const calls = [];
  const boundary = createAdminTeamServerBoundary({
    requireStaffAccess: async (receivedRequest, roles) => {
      calls.push({ kind: "auth", receivedRequest, roles });
      return actor;
    },
    loadReadModel: async () => ({
      listAdminTeam: async (input, receivedActor) => {
        calls.push({ kind: "read", input, receivedActor });
        return {
          members: [],
          counts: { active: 0, invited: 0, suspended: 0, attention: 0 },
          nextCursor: null,
        };
      },
      getAdminTeamMember: async () => assert.fail("not called"),
    }),
  });
  await boundary.listAdminTeam({ q: "Ada" }, request);
  assert.deepEqual(
    calls.map((call) => call.kind),
    ["auth", "read"],
  );
  assert.equal(calls[0].receivedRequest, request);
  assert.deepEqual(calls[0].roles, ["admin", "manager"]);

  for (const deniedCase of [
    { name: "Agent", status: 403, body: "Forbidden" },
    { name: "unauthenticated", status: 401, body: "Unauthorized" },
  ]) {
    let loaded = false;
    let queryCalls = 0;
    const denied = createAdminTeamServerBoundary({
      requireStaffAccess: async () => {
        throw new Response(deniedCase.body, { status: deniedCase.status });
      },
      loadReadModel: async () => {
        loaded = true;
        return {
          listAdminTeam: async () => {
            queryCalls += 1;
            return assert.fail("read must not run after authorization failure");
          },
          getAdminTeamMember: async () => {
            queryCalls += 1;
            return assert.fail("read must not run after authorization failure");
          },
        };
      },
    });
    await assert.rejects(
      () => denied.getAdminTeamMember({ staffId }, request),
      (error) => error instanceof Response && error.status === deniedCase.status,
    );
    assert.equal(loaded, false, `${deniedCase.name} must not load the read module`);
    assert.equal(queryCalls, 0, `${deniedCase.name} must not query the read model`);
  }
});

test("manager and agent mutation attempts fail before the lifecycle service is loaded", async () => {
  const request = new Request("https://earnest.test/admin/team");
  for (const role of ["manager", "agent"]) {
    let lifecycleLoaded = false;
    const boundary = createAdminTeamServerBoundary({
      requireStaffAccess: async (_request, allowedRoles) => {
        assert.deepEqual(allowedRoles, ["admin"]);
        throw new Response("Forbidden", { status: 403 });
      },
      loadLifecycleService: async () => {
        lifecycleLoaded = true;
        return assert.fail("lifecycle service must not load for a non-Admin mutation");
      },
    });
    await assert.rejects(
      () => boundary.sendStaffPasswordReset({ staffId }, request),
      (error) => error instanceof Response && error.status === 403,
      role,
    );
    assert.equal(lifecycleLoaded, false, `${role} must not load lifecycle service`);
  }
});

test("invite and change-roles schemas accept the viewer role", () => {
  const invite = inviteStaffMemberSchema.safeParse({
    email: "viewer@example.test",
    name: "Reviewer",
    roles: ["viewer"],
  });
  assert.equal(invite.success, true);

  const changeRoles = changeStaffRolesSchema.safeParse({ staffId, roles: ["viewer"] });
  assert.equal(changeRoles.success, true);
});

test("invite and change-roles schemas accept all four roles at once (max bound tracks StaffRole's size)", () => {
  const roles = ["admin", "manager", "agent", "viewer"];
  assert.equal(inviteStaffMemberSchema.safeParse({ email: "a@example.test", roles }).success, true);
  assert.equal(changeStaffRolesSchema.safeParse({ staffId, roles }).success, true);
});

test("getAdminTeamMember reports whether an unlinked member has registered a Neon Auth account", async () => {
  // Neon Auth does not verify emails unless the project enables it, so an
  // invited member who signs up sits at emailVerified=false and auth.server.ts
  // never binds them. The admin previously saw only 尚未連結帳戶身份 and had no
  // way to tell "never signed up" from "signed up, blocked by verification".
  const cases = [
    {
      row: {
        auth_user_id: "auth-ada",
        neon_auth_user_id: "auth-ada",
        neon_auth_email_verified: true,
      },
      linked: true,
      account: "linked",
    },
    {
      row: { auth_user_id: null, neon_auth_user_id: null, neon_auth_email_verified: null },
      linked: false,
      account: "unregistered",
    },
    {
      row: { auth_user_id: null, neon_auth_user_id: "auth-ada", neon_auth_email_verified: false },
      linked: false,
      account: "unverified",
    },
    {
      row: { auth_user_id: null, neon_auth_user_id: "auth-ada", neon_auth_email_verified: true },
      linked: false,
      account: "verified",
    },
  ];
  for (const { row, linked, account } of cases) {
    const { model, queries } = fixture({ detailRow: row });
    const result = await model.getAdminTeamMember({ staffId }, actor);
    assert.equal(result.identity.authUserLinked, linked, account);
    assert.equal(result.identity.account, account);
    assert.match(queries[0].statement, /neon_auth\."user"/);
    assert.match(queries[0].statement, /lower\([^)]*email\)/);
  }

  const { model } = fixture({
    detailRow: { auth_user_id: null, neon_auth_user_id: "auth-secret" },
  });
  const projection = JSON.stringify(await model.getAdminTeamMember({ staffId }, actor));
  assert.doesNotMatch(projection, /auth-secret/, "the Neon Auth user id never reaches the client");
});

test("the viewer role survives the Team projection and is an accepted role filter", async () => {
  // admin-team.ts and the detail panel already offer viewer (P6a), but the
  // read model's role allowlist was never widened: a member given viewer showed
  // no roles at all, and ?role=viewer was rejected as an invalid Team query.
  const { model, queries } = fixture({ detailRow: { roles: ["viewer"] } });
  const detail = await model.getAdminTeamMember({ staffId }, actor);
  assert.deepEqual(detail.member.roles, ["viewer"]);

  await model.listAdminTeam({ role: "viewer" }, actor);
  assert.equal(queries.at(-1).params[1], "viewer");
});

test("linkStaffIdentity is admin-only and runs through the lifecycle boundary", async () => {
  const request = new Request("https://earnest.test/admin/team");
  const calls = [];
  const boundary = createAdminTeamServerBoundary({
    requireStaffAccess: async (_request, roles) => {
      calls.push({ kind: "auth", roles });
      return actor;
    },
    loadLifecycleService: async () => ({
      linkStaffIdentity: async (input, receivedActor) => {
        calls.push({ kind: "link", input, receivedActor });
        return { ok: true, emailVerified: false, requestId: "request-1" };
      },
    }),
  });

  const result = await boundary.linkStaffIdentity({ staffId }, request);

  assert.deepEqual(calls[0], { kind: "auth", roles: ["admin"] });
  assert.deepEqual(calls[1].input, { staffId });
  assert.equal(calls[1].receivedActor, actor);
  assert.equal(result.ok, true);
  assert.equal(linkStaffIdentitySchema.safeParse({ staffId: "not-a-uuid" }).success, false);
  assert.equal(linkStaffIdentitySchema.safeParse({ staffId, extra: true }).success, false);
});

test("changeStaffDutyManager requires admin and a strict payload", async () => {
  const request = new Request("https://earnest.test/admin/team");
  const version = "2026-08-16T01:00:00.456Z";
  let lifecycleLoaded = false;
  const denied = createAdminTeamServerBoundary({
    requireStaffAccess: async (_request, allowedRoles) => {
      assert.deepEqual(allowedRoles, ["admin"]);
      throw new Response("Forbidden", { status: 403 });
    },
    loadLifecycleService: async () => {
      lifecycleLoaded = true;
      return assert.fail("lifecycle service must not load for a non-admin");
    },
  });
  await assert.rejects(
    () =>
      denied.changeStaffDutyManager(
        { staffId, isDutyManager: true, expectedVersion: version },
        request,
      ),
    (error) => error instanceof Response && error.status === 403,
  );
  assert.equal(lifecycleLoaded, false);

  const calls = [];
  const allowed = createAdminTeamServerBoundary({
    requireStaffAccess: async () => actor,
    loadLifecycleService: async () => ({
      changeStaffDutyManager: async (input, who) => {
        calls.push({ input, who });
        return { isDutyManager: input.isDutyManager, requestId: "r-1" };
      },
    }),
  });
  const input = { staffId, isDutyManager: true, expectedVersion: version };
  assert.deepEqual(await allowed.changeStaffDutyManager(input, request), {
    isDutyManager: true,
    requestId: "r-1",
  });
  assert.equal(calls[0].who, actor);

  assert.equal(changeStaffDutyManagerSchema.safeParse(input).success, true);
  assert.equal(changeStaffDutyManagerSchema.safeParse({ ...input, extra: 1 }).success, false);
  assert.equal(
    changeStaffDutyManagerSchema.safeParse({ ...input, staffId: "nope" }).success,
    false,
  );
  assert.equal(
    changeStaffDutyManagerSchema.safeParse({ ...input, isDutyManager: "yes" }).success,
    false,
  );
  assert.equal(
    changeStaffDutyManagerSchema.safeParse({ ...input, expectedVersion: "yesterday" }).success,
    false,
  );
});

test("member detail keeps millisecond precision when the driver returns timestamptz as a Date", async () => {
  const updated = new Date("2026-08-16T01:00:00.456Z");
  const { model } = fixture({ detailRow: { updated_at: updated, created_at: updated } });
  const detail = await model.getAdminTeamMember({ staffId }, actor);
  assert.equal(detail.version, "2026-08-16T01:00:00.456Z");
  assert.equal(detail.member.updatedAt, "2026-08-16T01:00:00.456Z");
  // The SQL-emitted exact string is preferred over any JS Date handling.
  const exact = fixture({
    detailRow: { updated_at: updated, version: "2026-08-16T01:00:00.789Z" },
  });
  assert.equal(
    (await exact.model.getAdminTeamMember({ staffId }, actor)).version,
    "2026-08-16T01:00:00.789Z",
  );
});
