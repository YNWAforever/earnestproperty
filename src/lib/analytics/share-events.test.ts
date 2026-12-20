import { describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import {
  mergeShareAnalyticsRows,
  mergeChannelOutcomes,
  shareEventInputSchema,
  summarizeShareAnalytics,
} from "./share-events";
import { fetchShareAnalyticsReport } from "./share-events.server";

const AGENT_A = "11111111-1111-4111-8111-111111111111";
const AGENT_B = "22222222-2222-4222-8222-222222222222";

describe("shareEventInputSchema", () => {
  test("accepts one listing, shortlist and agent-hub events with exact counts", () => {
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
        entityType: "listing",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 1,
      }).success,
    ).toBe(true);
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
        entityType: "shortlist",
        channel: "whatsapp",
        listingNo: null,
        itemCount: 4,
      }).success,
    ).toBe(true);
    expect(
      shareEventInputSchema.safeParse({
        agentStaffId: AGENT_A,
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
        entityType: "listing",
        channel: "copy",
        listingNo: null,
        itemCount: 1,
      },
      {
        agentStaffId: AGENT_A,
        entityType: "listing",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 2,
      },
      {
        agentStaffId: AGENT_A,
        entityType: "shortlist",
        channel: "copy",
        listingNo: "B059390",
        itemCount: 2,
      },
      {
        agentStaffId: AGENT_A,
        entityType: "shortlist",
        channel: "copy",
        listingNo: null,
        itemCount: 0,
      },
      {
        agentStaffId: AGENT_A,
        entityType: "agent_hub",
        channel: "copy",
        listingNo: null,
        itemCount: 1,
      },
      {
        agentStaffId: AGENT_A,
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
