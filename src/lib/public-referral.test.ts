import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

import {
  PUBLIC_REFERRAL_COOKIE,
  PUBLIC_REFERRAL_MAX_AGE_SECONDS,
} from "./public-referral-cookie.js";
import {
  recordPublicReferralClickServer,
  recordPublicReferralOpenServer,
  resolvePublicReferralProfileServer,
} from "./public-referral.server";

const AGENT_A = {
  id: "11111111-1111-4111-8111-111111111111",
  public_slug: "andy",
  name_zh: "陳大文",
  name_en: null,
  phone: "91234567",
  whatsapp: "91234567",
  licence_no: "E-123456",
  avatar_url: null,
  branch: "麗都分行",
  job_title: null,
  branch_id: null,
  bio: null,
  specialties: [],
  served_estate_slugs: [],
  languages: [],
};
const AGENT_B = {
  ...AGENT_A,
  id: "22222222-2222-4222-8222-222222222222",
  public_slug: "kenneth",
  name_zh: "李小明",
};

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE staff_users (
      id uuid PRIMARY KEY,
      name_zh text,
      name_en text,
      public_slug text,
      active boolean NOT NULL DEFAULT true,
      show_on_website boolean NOT NULL DEFAULT true
    );
  `);
  await db.exec(readFileSync("neon/migrations/20261220120000_share_referral_events.sql", "utf8"));
  await db.exec(
    readFileSync("neon/migrations/20261221120000_share_referral_tracking_version.sql", "utf8"),
  );
  await db.query(`INSERT INTO staff_users(id, name_zh, public_slug) VALUES ($1,$2,$3),($4,$5,$6)`, [
    AGENT_A.id,
    AGENT_A.name_zh,
    AGENT_A.public_slug,
    AGENT_B.id,
    AGENT_B.name_zh,
    AGENT_B.public_slug,
  ]);
  return db;
}

const profiles = new Map([
  [AGENT_A.id, AGENT_A],
  [AGENT_A.public_slug, AGENT_A],
  [AGENT_B.id, AGENT_B],
  [AGENT_B.public_slug, AGENT_B],
]);

describe("public Sales referral identity", () => {
  test("first valid link saves a 30-day cookie and does not record an open on GET", async () => {
    const db = await fixture();
    try {
      const query = async (statement: string, params: unknown[] = []) =>
        (await db.query<Record<string, unknown>>(statement, params)).rows;
      const writes: Array<{ name: string; value: string; options: unknown }> = [];
      const result = await resolvePublicReferralProfileServer({
        requested: "andy",
        pathname: "/property/S10001",
        cookieHeader: "",
        requestUrl: "https://www.earnestproperty.com/property/S10001?agent=andy",
        lookup: async (key) => profiles.get(key) ?? null,
        query,
        writeCookie: (name, value, options) => writes.push({ name, value, options }),
      });
      expect(result?.profile?.id).toBe(AGENT_A.id);
      expect(result?.preview).toBe(false);
      expect(result?.entry).toEqual({
        agentStaffId: AGENT_A.id,
        entityType: "listing",
        listingNo: "S10001",
      });
      expect(writes).toEqual([
        {
          name: PUBLIC_REFERRAL_COOKIE,
          value: "andy",
          options: {
            httpOnly: true,
            sameSite: "lax",
            secure: true,
            path: "/",
            maxAge: PUBLIC_REFERRAL_MAX_AGE_SECONDS,
          },
        },
      ]);
      const [counts] = await query("SELECT count(*)::int AS opens FROM share_referral_events");
      expect(counts.opens).toBe(0);
      const columns = await query(
        "SELECT column_name FROM information_schema.columns WHERE table_name='share_referral_events' ORDER BY ordinal_position",
      );
      expect(columns.map((row) => row.column_name)).toEqual([
        "id",
        "occurred_at",
        "agent_staff_id",
        "event_type",
        "entity_type",
        "listing_no",
        "tracking_version",
      ]);
    } finally {
      await db.close();
    }
  });

  test("another valid link switches identity; cookie-only browsing is not an explicit open", async () => {
    const db = await fixture();
    try {
      const query = async (statement: string, params: unknown[] = []) =>
        (await db.query<Record<string, unknown>>(statement, params)).rows;
      const writes: Array<{ value: string }> = [];
      const switched = await resolvePublicReferralProfileServer({
        requested: "kenneth",
        pathname: "/",
        cookieHeader: "ep_ref=andy",
        requestUrl: "https://www.earnestproperty.com/",
        lookup: async (key) => profiles.get(key) ?? null,
        query,
        writeCookie: (_name, value) => writes.push({ value }),
      });
      expect(switched?.profile?.id).toBe(AGENT_B.id);
      expect(switched?.entry?.agentStaffId).toBe(AGENT_B.id);
      expect(writes.map((write) => write.value)).toEqual(["kenneth"]);
      const browsed = await resolvePublicReferralProfileServer({
        requested: null,
        pathname: "/listings",
        cookieHeader: "ep_ref=kenneth",
        requestUrl: "https://www.earnestproperty.com/listings",
        lookup: async (key) => profiles.get(key) ?? null,
        query,
        writeCookie: (_name, value) => writes.push({ value }),
      });
      expect(browsed?.profile?.id).toBe(AGENT_B.id);
      expect(browsed?.entry).toBeNull();
      expect(writes.map((write) => write.value)).toEqual(["kenneth"]);
      const [counts] = await query(
        "SELECT count(*)::int AS opens FROM share_referral_events WHERE event_type='link_open'",
      );
      expect(counts.opens).toBe(0);
    } finally {
      await db.close();
    }
  });

  test("staff preview shows the selected Sales without cookie, open entry, or identity switch", async () => {
    const db = await fixture();
    try {
      const query = async (statement: string, params: unknown[] = []) =>
        (await db.query<Record<string, unknown>>(statement, params)).rows;
      const writes: string[] = [];
      const preview = await resolvePublicReferralProfileServer({
        requested: "andy",
        preview: "1",
        pathname: "/agents/andy",
        cookieHeader: "ep_ref=kenneth",
        requestUrl: "https://www.earnestproperty.com/agents/andy?preview=1",
        lookup: async (key) => profiles.get(key) ?? null,
        query,
        writeCookie: (_name, value) => writes.push(value),
      });
      expect(preview?.profile?.id).toBe(AGENT_A.id);
      expect(preview?.preview).toBe(true);
      expect(preview?.entry).toBeNull();
      expect(writes).toEqual([]);
      const preloaded = await resolvePublicReferralProfileServer({
        requested: "andy",
        preload: true,
        pathname: "/property/S10001",
        cookieHeader: "",
        requestUrl: "https://www.earnestproperty.com/property/S10001?agent=andy",
        lookup: async (key) => profiles.get(key) ?? null,
        query,
        writeCookie: (_name, value) => writes.push(value),
      });
      expect(preloaded?.profile?.id).toBe(AGENT_A.id);
      expect(preloaded?.entry).toBeNull();
      expect(writes).toEqual([]);
      const [counts] = await query("SELECT count(*)::int AS total FROM share_referral_events");
      expect(counts.total).toBe(0);
    } finally {
      await db.close();
    }
  });

  test("browser open records version 2 only for an active published Sales", async () => {
    const db = await fixture();
    try {
      const query = async (statement: string, params: unknown[] = []) =>
        (await db.query<Record<string, unknown>>(statement, params)).rows;
      await query(
        `INSERT INTO share_referral_events(agent_staff_id, event_type, entity_type, listing_no)
         VALUES ($1, 'link_open', 'agent_hub', NULL)`,
        [AGENT_A.id],
      );
      expect(
        await recordPublicReferralOpenServer(
          {
            agentStaffId: AGENT_A.id,
            entityType: "listing",
            listingNo: "S10001",
          },
          query,
        ),
      ).toEqual({ recorded: true, available: true });
      await db.query("UPDATE staff_users SET show_on_website=false WHERE id=$1", [AGENT_B.id]);
      expect(
        await recordPublicReferralOpenServer(
          {
            agentStaffId: AGENT_B.id,
            entityType: "agent_hub",
            listingNo: null,
          },
          query,
        ),
      ).toEqual({ recorded: false, available: true });
      const rows = await query(
        "SELECT event_type, tracking_version FROM share_referral_events ORDER BY id",
      );
      expect(rows).toEqual([
        { event_type: "link_open", tracking_version: 1 },
        { event_type: "link_open", tracking_version: 2 },
      ]);
    } finally {
      await db.close();
    }
  });

  test("contact click accepts only an active published Sales and stores no visitor fields", async () => {
    const db = await fixture();
    try {
      const query = async (statement: string, params: unknown[] = []) =>
        (await db.query<Record<string, unknown>>(statement, params)).rows;
      expect(
        await recordPublicReferralClickServer(
          {
            agentStaffId: AGENT_A.id,
            eventType: "whatsapp_click",
            entityType: "listing",
            listingNo: "S10001",
          },
          query,
        ),
      ).toEqual({ recorded: true, available: true });
      await db.query("UPDATE staff_users SET active=false WHERE id=$1", [AGENT_B.id]);
      expect(
        await recordPublicReferralClickServer(
          {
            agentStaffId: AGENT_B.id,
            eventType: "phone_click",
            entityType: "agent_hub",
            listingNo: null,
          },
          query,
        ),
      ).toEqual({ recorded: false, available: true });
      const [counts] = await query(
        "SELECT count(*)::int AS total, count(*) FILTER (WHERE event_type='whatsapp_click')::int AS whatsapp, min(tracking_version)::int AS version FROM share_referral_events",
      );
      expect(counts).toEqual({ total: 1, whatsapp: 1, version: 2 });
    } finally {
      await db.close();
    }
  });
});
