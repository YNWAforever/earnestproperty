import { describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

import {
  mergeShareAnalyticsRows,
  mergeChannelOutcomes,
  parseShareEventInput,
  shareEventInputSchema,
  summarizeShareAnalytics,
} from "./share-events";
import { fetchShareAnalyticsReport, recordAdminShareEvent } from "./share-events.server";

const AGENT_A = "11111111-1111-4111-8111-111111111111";
const AGENT_B = "22222222-2222-4222-8222-222222222222";
const CLIENT_ACTION_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLIENT_ACTION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHARE_EVENTS_MIGRATION = readFileSync(
  new URL("../../../neon/migrations/20261216120000_share_events.sql", import.meta.url),
  "utf8",
);
const CLIENT_ACTION_MIGRATION = readFileSync(
  new URL(
    "../../../neon/migrations/20261221170000_share_event_client_action_id.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("shareEventInputSchema", () => {
  test("accepts one listing, shortlist and agent-hub events with exact counts", () => {
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "listing",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 1,
      }).success,
    ).toBe(true);
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "shortlist",
        channel: "whatsapp",
        listingNo: null,
        itemCount: 4,
      }).success,
    ).toBe(true);
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "agent_hub",
        channel: "copy",
        listingNo: null,
        itemCount: 0,
      }).success,
    ).toBe(true);
  });

  test("rejects malformed entity/count combinations and unexpected fields", () => {
    const invalid = [
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "listing",
        channel: "copy",
        listingNo: null,
        itemCount: 1,
      },
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "listing",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 2,
      },
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "shortlist",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 2,
      },
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "shortlist",
        channel: "copy",
        listingNo: null,
        itemCount: 0,
      },
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "agent_hub",
        channel: "copy",
        listingNo: null,
        itemCount: 1,
      },
      {
        agentStaffId: AGENT_A,
        clientActionId: CLIENT_ACTION_A,
        entityType: "listing",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 1,
        customerPhone: "91234567",
      },
    ];
    for (const input of invalid) {
      expect(shareEventInputSchema.safeParse(input).success).toBe(false);
    }
  });

  test("requires a UUID action id and returns a safe 400 for invalid input", () => {
    const valid = {
      agentStaffId: AGENT_A,
      clientActionId: CLIENT_ACTION_A,
      entityType: "listing",
      channel: "copy",
      listingNo: "B059390",
      itemCount: 1,
    };
    for (const clientActionId of [undefined, null, "", "not-a-uuid", 123]) {
      expect(shareEventInputSchema.safeParse({ ...valid, clientActionId }).success).toBe(false);
    }
    try {
      parseShareEventInput({ ...valid, clientActionId: "not-a-uuid" });
      throw new Error("expected invalid input to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(Response);
      expect((error as Response).status).toBe(400);
    }
  });
});

async function shareEventDb({ withClientAction = true } = {}) {
  const db = new PGlite();
  await db.exec("CREATE TABLE staff_users (id uuid PRIMARY KEY);");
  await db.query("INSERT INTO staff_users (id) VALUES ($1), ($2)", [AGENT_A, AGENT_B]);
  await db.exec(SHARE_EVENTS_MIGRATION);
  if (withClientAction) await db.exec(CLIENT_ACTION_MIGRATION);
  const query = async (statement: string, params: unknown[] = []) =>
    (await db.query<Record<string, unknown>>(statement, params)).rows;
  return { db, query };
}

function shareInput(overrides: Record<string, unknown> = {}) {
  return {
    agentStaffId: AGENT_A,
    clientActionId: CLIENT_ACTION_A,
    entityType: "listing",
    channel: "copy",
    listingNo: "B059390",
    itemCount: 1,
    ...overrides,
  };
}

describe("recordAdminShareEvent", () => {
  test("retains legacy rows and writes one event per actor action id across retries", async () => {
    const { db, query } = await shareEventDb({ withClientAction: false });
    try {
      await db.query(
        `INSERT INTO share_events(actor_staff_id, agent_staff_id, entity_type, channel, listing_no, item_count)
         VALUES ($1, $2, 'listing', 'copy', 'LEGACY01', 1)`,
        [AGENT_A, AGENT_A],
      );
      await db.exec(CLIENT_ACTION_MIGRATION);
      await db.exec(CLIENT_ACTION_MIGRATION);

      const legacy = await query(
        `SELECT listing_no, client_action_id::text AS client_action_id
         FROM share_events WHERE listing_no = 'LEGACY01'`,
      );
      expect(legacy).toEqual([{ listing_no: "LEGACY01", client_action_id: null }]);

      const actor = { staffId: AGENT_A, roles: ["agent"] };
      expect(await recordAdminShareEvent(actor, shareInput(), { query })).toEqual({
        status: "recorded",
        recorded: true,
        available: true,
      });
      expect(await recordAdminShareEvent(actor, shareInput(), { query })).toEqual({
        status: "duplicate",
        recorded: true,
        available: true,
      });
      expect(
        await recordAdminShareEvent(actor, shareInput({ channel: "whatsapp" }), { query }),
      ).toEqual({ status: "duplicate", recorded: true, available: true });
      expect(
        await recordAdminShareEvent(actor, shareInput({ clientActionId: CLIENT_ACTION_B }), {
          query,
        }),
      ).toEqual({ status: "recorded", recorded: true, available: true });

      const rows = await query(
        `SELECT listing_no, channel, client_action_id::text AS client_action_id
         FROM share_events ORDER BY id`,
      );
      expect(rows).toEqual([
        { listing_no: "LEGACY01", channel: "copy", client_action_id: null },
        { listing_no: "B059390", channel: "copy", client_action_id: CLIENT_ACTION_A },
        { listing_no: "B059390", channel: "copy", client_action_id: CLIENT_ACTION_B },
      ]);
    } finally {
      await db.close();
    }
  });

  test("deduplicates concurrent retries, scopes same action ids by actor, and enforces roles", async () => {
    const { db, query } = await shareEventDb();
    try {
      const agent = { staffId: AGENT_A, roles: ["agent"] };
      const admin = { staffId: AGENT_B, roles: ["admin"] };

      await expect(
        recordAdminShareEvent(agent, shareInput({ agentStaffId: AGENT_B }), { query }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        recordAdminShareEvent(agent, shareInput({ clientActionId: "not-a-uuid" }), { query }),
      ).rejects.toMatchObject({ status: 400 });

      const concurrent = await Promise.all([
        recordAdminShareEvent(
          agent,
          shareInput({ entityType: "agent_hub", listingNo: null, itemCount: 0 }),
          { query },
        ),
        recordAdminShareEvent(
          agent,
          shareInput({ entityType: "agent_hub", listingNo: null, itemCount: 0 }),
          { query },
        ),
      ]);
      expect(concurrent.map((result) => result.status).sort()).toEqual(["duplicate", "recorded"]);
      expect(
        await recordAdminShareEvent(
          admin,
          shareInput({
            agentStaffId: AGENT_A,
            entityType: "agent_hub",
            listingNo: null,
            itemCount: 0,
          }),
          { query },
        ),
      ).toEqual({ status: "recorded", recorded: true, available: true });
      const [{ count }] = await query(
        "SELECT count(*)::int AS count FROM share_events WHERE client_action_id = $1",
        [CLIENT_ACTION_A],
      );
      expect(count).toBe(2);
    } finally {
      await db.close();
    }
  });

  test("degrades safely when the share schema is not yet migrated or is missing", async () => {
    const oldSchema = await shareEventDb({ withClientAction: false });
    try {
      expect(
        await recordAdminShareEvent({ staffId: AGENT_A, roles: ["agent"] }, shareInput(), {
          query: oldSchema.query,
        }),
      ).toEqual({ status: "failed", recorded: false, available: false, reason: "schema" });
      await oldSchema.db.exec(CLIENT_ACTION_MIGRATION);
      await oldSchema.db.exec("DROP TABLE share_events");
      expect(
        await recordAdminShareEvent({ staffId: AGENT_A, roles: ["agent"] }, shareInput(), {
          query: oldSchema.query,
        }),
      ).toEqual({ status: "failed", recorded: false, available: false, reason: "schema" });
    } finally {
      await oldSchema.db.close();
    }
  });
});

test("share analytics merges share actions with share-attributed outcomes", () => {
  const agents = mergeShareAnalyticsRows(
    [
      {
        agent_id: AGENT_A,
        agent_name: "夏安迪",
        total: 7,
        listing_shares: 4,
        shortlist_shares: 2,
        hub_shares: 1,
        copy_shares: 2,
        whatsapp_shares: 3,
        native_shares: 1,
        poster_shares: 1,
        print_shares: 0,
        qr_shares: 0,
      },
    ],
    [
      { agent_id: AGENT_A, agent_name: "夏安迪", inquiries: 3, leads: 2 },
      { agent_id: AGENT_B, agent_name: "簡尼夫", inquiries: 1, leads: 0 },
    ],
  );
  expect(agents.map((agent) => [agent.agentName, agent.totalShares, agent.inquiries])).toEqual([
    ["夏安迪", 7, 3],
    ["簡尼夫", 0, 1],
  ]);
  const summary = summarizeShareAnalytics(agents);
  expect(summary).toMatchObject({
    totalShares: 7,
    shortlistShares: 2,
    hubShares: 1,
    whatsappShares: 3,
    inquiries: 4,
    leads: 2,
  });
});

test("channel outcomes merge valid and unattributed buckets", () => {
  const rows = ["hub", "hub", "shortlist", null, undefined, "print"].map((channel) => ({
    channel,
    inquiries: 2,
    leads: 1,
  }));
  expect(mergeChannelOutcomes(rows)).toEqual([
    { channel: "hub", inquiries: 4, leads: 2 },
    { channel: "shortlist", inquiries: 2, leads: 1 },
    { channel: "unknown", inquiries: 6, leads: 3 },
  ]);
  for (const field of ["inquiries", "leads"]) {
    expect(() => mergeChannelOutcomes([{ inquiries: 0, leads: 0, [field]: 1.5 }])).toThrow(
      "INVALID_SHARE_AGGREGATE",
    );
  }
});

test("visitor referral opens and contact clicks stay separate from staff share actions", () => {
  const agents = mergeShareAnalyticsRows(
    [],
    [{ agent_id: AGENT_A, agent_name: "夏安迪", inquiries: 1, leads: 0 }],
    [
      {
        agent_id: AGENT_A,
        agent_name: "夏安迪",
        link_opens: 9,
        whatsapp_clicks: 4,
        phone_clicks: 2,
      },
    ],
  );
  expect(agents[0]).toMatchObject({
    totalShares: 0,
    linkOpens: 9,
    whatsappClicks: 4,
    phoneClicks: 2,
    inquiries: 1,
  });
  expect(summarizeShareAnalytics(agents)).toMatchObject({
    totalShares: 0,
    linkOpens: 9,
    whatsappClicks: 4,
    phoneClicks: 2,
    inquiries: 1,
  });
  expect(() =>
    mergeShareAnalyticsRows(
      [],
      [],
      [
        {
          agent_id: AGENT_A,
          agent_name: "夏安迪",
          link_opens: 1.5,
          whatsapp_clicks: 0,
          phone_clicks: 0,
        },
      ],
    ),
  ).toThrow("INVALID_SHARE_AGGREGATE");
});

test("report headlines count all 101 agents when the agent table returns 100", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE staff_users AS
        SELECT gen_random_uuid() AS id, 'Agent ' || agent_no AS name_en,
               NULL::text AS name_zh, NULL::text AS public_slug
        FROM generate_series(1, 101) AS agents(agent_no);
      CREATE TABLE inquiries AS
        SELECT id AS share_agent_id, CASE WHEN name_en = 'Agent 1' THEN 'whatsapp' END AS share_channel,
               timestamptz '2026-12-15 12:00+08' AS created_at
        FROM staff_users;
      CREATE TABLE crm_leads AS
        SELECT * FROM inquiries UNION ALL SELECT * FROM inquiries WHERE share_channel = 'whatsapp';
      CREATE TABLE share_events AS
        SELECT share_agent_id AS agent_staff_id, created_at AS occurred_at,
               'listing' AS entity_type, share_channel AS channel
        FROM inquiries WHERE share_channel = 'whatsapp';
    `);

    const report = await fetchShareAnalyticsReport(
      { start: "2026-12-15", end: "2026-12-15" },
      new Request("https://example.test/admin/analytics"),
      {
        requireAccess: async () => ({ roles: ["admin"] }),
        query: async (sql, params) => (await db.query<Record<string, unknown>>(sql, params)).rows,
      },
    );

    expect(report.agents).toHaveLength(100);
    expect(report.referralEventsAvailable).toBe(false);
    expect(report.agents[0]).toMatchObject({ agentName: "Agent 1", inquiries: 1, leads: 2 });
    expect(report.channels).toHaveLength(2);
    expect(report.channels).toContainEqual({ channel: "unknown", inquiries: 100, leads: 100 });
    expect(report.channels).toContainEqual({ channel: "whatsapp", inquiries: 1, leads: 2 });
    expect(report.summary).toMatchObject({
      inquiries: 101,
      leads: 102,
      totalShares: 1,
      listingShares: 1,
      whatsappShares: 1,
    });
  } finally {
    await db.close();
  }
}, 30_000);

test("invalid aggregate counts fail closed", () => {
  expect(() =>
    mergeShareAnalyticsRows(
      [
        {
          agent_id: AGENT_A,
          agent_name: "夏安迪",
          total: -1,
          listing_shares: 0,
          shortlist_shares: 0,
          hub_shares: 0,
          copy_shares: 0,
          whatsapp_shares: 0,
          native_shares: 0,
          poster_shares: 0,
          print_shares: 0,
          qr_shares: 0,
        },
      ],
      [],
    ),
  ).toThrow("INVALID_SHARE_AGGREGATE");
});
