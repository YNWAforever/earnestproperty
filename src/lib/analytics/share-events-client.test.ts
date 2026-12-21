import { afterAll, beforeEach, expect, mock, test } from "bun:test";

type Options = { data?: unknown; headers?: Headers };
type Endpoint = (options: Options) => Promise<unknown>;

const endpoints: Endpoint[] = [];
const received: Array<{ payload: unknown; actor: unknown }> = [];
let authHeaders = new Headers();
let serviceFailures: Response[] = [];
let authFailure: Error | null = null;

mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (data: unknown) => unknown = (data) => data;
    const builder = {
      inputValidator(callback: (data: unknown) => unknown) {
        validate = callback;
        return builder;
      },
      handler(callback: (args: { data: unknown }) => Promise<unknown>) {
        const endpoint: Endpoint = async (options) => {
          try {
            return await callback({ data: validate(options.data) });
          } catch (error) {
            if (error instanceof Response) return error;
            throw error;
          }
        };
        endpoints.push(endpoint);
        return endpoint;
      },
    };
    return builder;
  },
}));

mock.module("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("http://localhost/fixture"),
}));

mock.module("@/auth", () => ({
  withStaffAuthHeaders: async (options: Record<string, unknown> = {}) => {
    if (authFailure) throw authFailure;
    return {
      ...options,
      headers: new Headers(authHeaders),
    };
  },
}));

mock.module("../neon/auth.server.ts", () => ({
  requireStaffAccess: async () => ({
    staffId: "11111111-1111-4111-8111-111111111111",
    roles: ["agent"],
  }),
}));

mock.module("./share-events.server.ts", () => ({
  recordAdminShareEvent: async (actor: unknown, payload: unknown) => {
    received.push({ actor, payload });
    const failure = serviceFailures.shift();
    if (failure) throw failure;
    return { status: "recorded", recorded: true, available: true };
  },
  fetchShareAnalyticsReport: async () => {
    throw new Error("not used");
  },
}));

const client = await import("./share-events-client");

const BASE = {
  agentStaffId: "11111111-1111-4111-8111-111111111111",
  entityType: "listing" as const,
  channel: "copy" as const,
  listingNo: "B059390",
  itemCount: 1,
};

beforeEach(() => {
  received.length = 0;
  authHeaders = new Headers({ authorization: "Bearer staff" });
  serviceFailures = [];
  authFailure = null;
});

afterAll(() => mock.restore());

test("trackShareAction records through the staff server fn and retries 5xx with one action id", async () => {
  const first = await client.trackShareAction(BASE, { sleep: async () => {} });
  expect(first).toMatchObject({ status: "recorded", recorded: true, attempts: 1 });
  if (!first.actionId) throw new Error("recorded result must include its action id");
  expect(received).toHaveLength(1);
  expect((received[0].payload as { clientActionId: string }).clientActionId).toBe(first.actionId);

  received.length = 0;
  serviceFailures = [new Response("temporary outage", { status: 503 })];
  const retried = await client.trackShareAction(BASE, { sleep: async () => {} });
  expect(retried).toMatchObject({ status: "recorded", attempts: 2 });
  expect(received).toHaveLength(2);
  expect((received[0].payload as { clientActionId: string }).clientActionId).toBe(
    (received[1].payload as { clientActionId: string }).clientActionId,
  );
});

test("trackShareAction returns a classified validation failure without writing", async () => {
  const result = await client.trackShareAction({ ...BASE, agentStaffId: "not-a-uuid" } as never, {
    sleep: async () => {},
  });
  expect(result).toMatchObject({
    status: "failed",
    recorded: false,
    reason: "validation",
    attempts: 1,
  });
  expect(received).toHaveLength(0);
});

test("trackPublicShareAction sends nothing for visitors and records authorized staff", async () => {
  authHeaders = new Headers();
  const visitor = await client.trackPublicShareAction(BASE, { sleep: async () => {} });
  expect(visitor).toMatchObject({
    status: "skipped",
    recorded: false,
    reason: "authentication",
    attempts: 1,
  });
  expect(received).toHaveLength(0);

  authFailure = new Error("auth unavailable");
  const authDown = await client.trackPublicShareAction(BASE, { sleep: async () => {} });
  authFailure = null;
  expect(authDown).toMatchObject({
    status: "skipped",
    recorded: false,
    reason: "auth-unavailable",
    attempts: 1,
  });
  expect(received).toHaveLength(0);

  authHeaders = new Headers({ authorization: "Bearer staff" });
  const staff = await client.trackPublicShareAction(BASE, { sleep: async () => {} });
  expect(staff).toMatchObject({ status: "recorded", recorded: true, attempts: 1 });
  if (!staff.actionId) throw new Error("recorded result must include its action id");
  expect(received).toHaveLength(1);
  expect((received[0].payload as { clientActionId: string }).clientActionId).toBe(staff.actionId);
});

test("trackPublicShareAction converts 403 to skipped without retrying and retries transient failures", async () => {
  serviceFailures = [new Response("Forbidden", { status: 403 })];
  const skipped = await client.trackPublicShareAction(BASE, { sleep: async () => {} });
  expect(skipped).toMatchObject({
    status: "skipped",
    recorded: false,
    reason: "forbidden",
    attempts: 1,
  });
  expect(received).toHaveLength(1);

  received.length = 0;
  serviceFailures = [new Response("temporary outage", { status: 503 })];
  const retried = await client.trackPublicShareAction(BASE, { sleep: async () => {} });
  expect(retried).toMatchObject({ status: "recorded", attempts: 2 });
  expect(received).toHaveLength(2);
});
