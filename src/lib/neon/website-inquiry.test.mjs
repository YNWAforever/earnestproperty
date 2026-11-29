import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const moduleUrl = new URL("./website-inquiry.js", import.meta.url);

function assertInsertUsesRoutingIntent(sql, table) {
  const match = sql.match(
    new RegExp(
      `INSERT INTO ${table}\\s*\\(([^)]*)\\)\\s*SELECT\\s*([\\s\\S]*?)\\s+FROM\\s+contact\\b`,
      "i",
    ),
  );
  assert.ok(match, `${table} insert must select from the atomic contact CTE`);

  const columns = match[1].split(",").map((value) => value.trim());
  const values = match[2].split(",").map((value) => value.trim());
  const intentIndex = columns.indexOf("intent");

  assert.notEqual(intentIndex, -1, `${table}.intent must be part of the atomic insert`);
  assert.equal(
    values[intentIndex],
    "routing.intent",
    `${table}.intent must use the server-derived routing intent`,
  );
}

test("active rental listings assign only active staff and derive renter intent", async () => {
  assert.equal(existsSync(moduleUrl), true, "website inquiry routing helper must exist");
  const { deriveWebsiteInquiryRouting } = await import(moduleUrl);

  assert.deepEqual(
    deriveWebsiteInquiryRouting({
      id: "property-rent",
      dealType: "rent",
      agentId: "agent-active",
      agentActive: true,
    }),
    {
      propertyId: "property-rent",
      assignedAgentId: "agent-active",
      intent: "renter",
    },
  );
});

test("inactive or missing staff never receive an automatic assignment", async () => {
  assert.equal(existsSync(moduleUrl), true, "website inquiry routing helper must exist");
  const { deriveWebsiteInquiryRouting } = await import(moduleUrl);

  assert.deepEqual(
    deriveWebsiteInquiryRouting({
      id: "property-sale",
      dealType: "sale",
      agentId: "agent-inactive",
      agentActive: false,
    }),
    {
      propertyId: "property-sale",
      assignedAgentId: null,
      intent: "buyer",
    },
  );
  assert.deepEqual(
    deriveWebsiteInquiryRouting({
      id: "property-sale",
      dealType: "sale",
      agentId: null,
      agentActive: false,
    }),
    {
      propertyId: "property-sale",
      assignedAgentId: null,
      intent: "buyer",
    },
  );
});

test("unresolved listings remain unassigned and do not retain a caller property id", async () => {
  assert.equal(existsSync(moduleUrl), true, "website inquiry routing helper must exist");
  const { deriveWebsiteInquiryRouting } = await import(moduleUrl);

  assert.deepEqual(deriveWebsiteInquiryRouting(null), {
    propertyId: null,
    assignedAgentId: null,
    intent: "buyer",
  });
});

test("website inquiry persistence resolves assignment and writes through one atomic query", async () => {
  assert.equal(existsSync(moduleUrl), true, "website inquiry helper must exist");
  const { persistWebsiteInquiry } = await import(moduleUrl);
  assert.equal(
    typeof persistWebsiteInquiry,
    "function",
    "atomic website inquiry persistence helper must exist",
  );

  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return [{ id: "inquiry-1" }];
  };

  const result = await persistWebsiteInquiry(query, {
    name: "陳先生",
    phone: "9123 4567",
    normalizedPhone: "85291234567",
    email: "buyer@example.com",
    message: "想睇樓",
    listingNo: "B059390",
    propertyId: "11111111-1111-4111-8111-111111111111",
    consentWhatsapp: true,
    agent_id: "caller-agent",
    assigned_agent_id: "caller-assigned-agent",
  });

  assert.deepEqual(result, { id: "inquiry-1" });
  assert.equal(calls.length, 1, "resolution and all writes must share one query call");
  assert.match(calls[0].sql, /WITH[\s\S]*resolved_listing/i);
  assert.match(calls[0].sql, /p\.status = 'active'/);
  assert.match(calls[0].sql, /s\.active = true/);
  assert.match(calls[0].sql, /INSERT INTO crm_contacts/);
  assertInsertUsesRoutingIntent(calls[0].sql, "crm_leads");
  assertInsertUsesRoutingIntent(calls[0].sql, "inquiries");
  assert.equal(calls[0].params.includes("caller-agent"), false);
  assert.equal(calls[0].params.includes("caller-assigned-agent"), false);
});

test("website inquiry persistence awaits and propagates an injected query failure", async () => {
  const { persistWebsiteInquiry } = await import(moduleUrl);
  const databaseFailure = Object.assign(new Error("database unavailable"), { code: "08006" });
  let calls = 0;

  await assert.rejects(
    persistWebsiteInquiry(
      async (sql, params) => {
        calls += 1;
        assert.match(sql, /^\s*WITH resolved_listing/i);
        // $9 is the share-link salesman attribution (null when the visitor did not
        // arrive through a branded `?agent=` link). Appended rather than interleaved
        // so the existing $1..$8 contract above stays stable.
        assert.deepEqual(params, [
          "陳先生",
          "9123 4567",
          "85291234567",
          null,
          null,
          false,
          null,
          "B059390",
          null,
        ]);
        throw databaseFailure;
      },
      {
        name: "陳先生",
        phone: "9123 4567",
        normalizedPhone: "85291234567",
        email: null,
        message: null,
        listingNo: "B059390",
        propertyId: null,
        consentWhatsapp: false,
      },
    ),
    (error) => error === databaseFailure,
  );
  assert.equal(calls, 1);
});

test("listing number validation accepts bounded property references but property ids stay UUIDs", async () => {
  assert.equal(existsSync(moduleUrl), true, "website inquiry helper must exist");
  const { isValidWebsiteListingNo } = await import(moduleUrl);
  assert.equal(typeof isValidWebsiteListingNo, "function", "listing number validator must exist");

  for (const listingNo of ["B059390", "6709182", "AB-12345"]) {
    assert.equal(isValidWebsiteListingNo(listingNo), true, `${listingNo} should be valid`);
  }
  for (const listingNo of ["", " B059390", "B059390 ", "AB/123", "AB 123", "A".repeat(41)]) {
    assert.equal(isValidWebsiteListingNo(listingNo), false, `${listingNo} should be invalid`);
  }
});

// This endpoint is unauthenticated. Before this was locked down, the upsert ran
// `opt_in_whatsapp = crm_contacts.opt_in_whatsapp OR EXCLUDED.opt_in_whatsapp`,
// so anyone who knew a phone number already in the CRM could forge WhatsApp
// marketing consent for it -- and a forged opt-in flows straight into real blast
// delivery. Name/email had the same shape via COALESCE(EXCLUDED, existing),
// letting a stranger rewrite a customer's record.
test("public inquiry upsert can never raise consent or overwrite an existing contact", async () => {
  const { persistWebsiteInquiry } = await import(moduleUrl);

  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return [{ id: "inquiry-1" }];
  };

  await persistWebsiteInquiry(query, {
    name: "攻擊者",
    phone: "9123 4567",
    normalizedPhone: "85291234567",
    email: "attacker@example.com",
    message: "hi",
    listingNo: "B059390",
    propertyId: null,
    consentWhatsapp: true,
  });

  const { sql } = calls[0];
  const conflictClause = sql.slice(sql.indexOf("ON CONFLICT (normalized_phone)"));

  // Consent is carried over untouched -- never OR'd, never taken from EXCLUDED.
  assert.match(conflictClause, /opt_in_whatsapp\s*=\s*crm_contacts\.opt_in_whatsapp\s*,/);
  assert.doesNotMatch(conflictClause, /opt_in_whatsapp\s*=[^,]*EXCLUDED/);
  assert.doesNotMatch(conflictClause, /opt_in_whatsapp\s*=[^,]*\bOR\b/);

  // Existing identity fields win; EXCLUDED may only fill a NULL.
  assert.match(conflictClause, /name\s*=\s*COALESCE\(crm_contacts\.name,\s*EXCLUDED\.name\)/);
  assert.match(conflictClause, /email\s*=\s*COALESCE\(crm_contacts\.email,\s*EXCLUDED\.email\)/);
  assert.doesNotMatch(conflictClause, /COALESCE\(EXCLUDED\./);

  // The submitted consent flag still reaches the INSERT, so a brand-new contact
  // who ticks the box is opted in on first write.
  assert.equal(calls[0].params[5], true);
});

test("live-agent contact upsert also refuses to overwrite an existing contact", () => {
  const source = readFileSync(new URL("../ai/live-agent.server.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function upsertLiveAgentContact");
  const clause = source.slice(start, source.indexOf("RETURNING id", start));

  assert.notEqual(start, -1);
  assert.match(clause, /name\s*=\s*COALESCE\(crm_contacts\.name,\s*EXCLUDED\.name\)/);
  assert.match(clause, /phone\s*=\s*COALESCE\(crm_contacts\.phone,\s*EXCLUDED\.phone\)/);
  assert.match(clause, /email\s*=\s*COALESCE\(crm_contacts\.email,\s*EXCLUDED\.email\)/);
  assert.doesNotMatch(clause, /opt_in_whatsapp\s*=[^,]*EXCLUDED/);
});

// updateLiveAgentContact is the path an attacker actually reaches. The first
// unauthenticated handoff carrying a victim's phone hits the upsert's ON
// CONFLICT -- which preserves the victim's fields -- but returns the victim's
// contact id, and that id is bound to the session. A SECOND handoff on the same
// session lands here with contact_id set, so caller-wins COALESCE would rewrite
// the victim's name/phone/email in place while normalized_phone still points
// the row at them. Asserting only on upsertLiveAgentContact missed this
// entirely: the two functions must agree.
test("live-agent contact UPDATE path is existing-wins too, not just the upsert", () => {
  const source = readFileSync(new URL("../ai/live-agent.server.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function updateLiveAgentContact");
  const clause = source.slice(start, source.indexOf("RETURNING id", start));

  assert.notEqual(start, -1, "updateLiveAgentContact must exist");
  assert.match(clause, /name\s*=\s*COALESCE\(name,\s*\$1\)/);
  assert.match(clause, /phone\s*=\s*COALESCE\(phone,\s*\$2\)/);
  assert.match(clause, /email\s*=\s*COALESCE\(email,\s*\$3\)/);

  // The caller-wins form that made the hijack possible.
  assert.doesNotMatch(clause, /name\s*=\s*COALESCE\(\$1,\s*name\)/);
  assert.doesNotMatch(clause, /phone\s*=\s*COALESCE\(\$2,\s*phone\)/);
  assert.doesNotMatch(clause, /email\s*=\s*COALESCE\(\$3,\s*email\)/);
});

test("the share-attribution migration adds the columns idempotently", () => {
  const migration = readFileSync(
    new URL(
      "../../../neon/migrations/20261129190000_inquiry_share_attribution.sql",
      import.meta.url,
    ),
    "utf8",
  );

  for (const table of ["inquiries", "crm_leads"]) {
    const addColumn = migration.match(
      new RegExp(`ALTER TABLE ${table}\\s+ADD COLUMN IF NOT EXISTS share_agent_id`, "i"),
    );
    assert.ok(addColumn, `${table} must gain a nullable share_agent_id`);
  }

  // apply-migrations.mjs runs statements one at a time with no transaction, so a
  // re-run (or a partial apply) must be safe.
  assert.doesNotMatch(migration, /ADD COLUMN (?!IF NOT EXISTS)/i);
  assert.doesNotMatch(migration, /DROP\s+(COLUMN|TABLE)/i);
});

test("the enquiry survives a deploy that lands before the migration", async () => {
  const { persistWebsiteInquiry, isMissingShareAttributionColumnError } = await import(moduleUrl);

  const missingColumn = Object.assign(
    new Error('column "share_agent_id" of relation "inquiries" does not exist'),
    { code: "42703" },
  );
  assert.equal(isMissingShareAttributionColumnError(missingColumn), true);
  assert.equal(
    isMissingShareAttributionColumnError(
      Object.assign(new Error('column "unrelated" does not exist'), { code: "42703" }),
    ),
    false,
  );
  assert.equal(
    isMissingShareAttributionColumnError(Object.assign(new Error("boom"), { code: "42501" })),
    false,
  );
  assert.equal(isMissingShareAttributionColumnError(null), false);

  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return [{ id: "inquiry-1" }];
  };

  // The fallback variant keeps the enquiry atomic and the shared-agent validation
  // intact; only the attribution projection is dropped.
  const result = await persistWebsiteInquiry(
    query,
    {
      name: "陳先生",
      phone: "9123 4567",
      normalizedPhone: "85291234567",
      email: null,
      message: null,
      listingNo: "B059390",
      propertyId: null,
      consentWhatsapp: false,
      sharedAgentId: "da388a39-c87e-47b2-bd64-97a3e5f41420",
    },
    { includeShareAgentColumn: false },
  );

  assert.deepEqual(result, { id: "inquiry-1" });
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].sql, /\bshare_agent_id\b/, "column must be omitted entirely");
  assert.match(calls[0].sql, /shared_agent AS \(/);
  assert.equal(calls[0].params[8], "da388a39-c87e-47b2-bd64-97a3e5f41420");

  // And the server function wires the retry to that predicate.
  const server = readFileSync(new URL("./admin-data.server.ts", import.meta.url), "utf8");
  const inquirySource = server.slice(
    server.indexOf("export async function createWebsiteInquiry"),
    server.indexOf("const INQUIRY_STATUSES"),
  );
  assert.match(inquirySource, /isMissingShareAttributionColumnError\(error\)/);
  assert.match(inquirySource, /includeShareAgentColumn: false/);
  assert.match(inquirySource, /npm run neon:migrate/);
  // The validated shared id must not be dropped silently: only the column is skipped.
  assert.match(inquirySource, /sharedAgentId,/);
});

test("website inquiry SQL resolves active listings and active staff before inserting", () => {
  const source = readFileSync(new URL("./admin-data.server.ts", import.meta.url), "utf8");
  const inquiryStart = source.indexOf("export async function createWebsiteInquiry");
  const inquiryEnd = source.indexOf("export async function updateInquiryStatus", inquiryStart);
  const inquirySource = source.slice(inquiryStart, inquiryEnd);

  assert.notEqual(inquiryStart, -1);
  assert.notEqual(inquiryEnd, -1);
  assert.match(inquirySource, /persistWebsiteInquiry/);
  // The write still happens through the single atomic persistWebsiteInquiry CTE. The
  // second reference is the deploy-order fallback, and it may only run after the
  // missing-column predicate -- never as an unconditional second write.
  assert.equal((inquirySource.match(/queryRows/g) ?? []).length, 2);
  assert.match(
    inquirySource,
    /catch \(error\) \{[\s\S]*?if \(!isMissingShareAttributionColumnError\(error\)\) throw error;[\s\S]*?persistWebsiteInquiry\(queryRows/,
  );
});

test("a share-link salesman receives the lead only when they are an active public agent", async () => {
  const { persistWebsiteInquiry } = await import(moduleUrl);

  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return [{ id: "inquiry-1" }];
  };
  const sharedAgentId = "da388a39-c87e-47b2-bd64-97a3e5f41420";

  await persistWebsiteInquiry(query, {
    name: "陳先生",
    phone: "9123 4567",
    normalizedPhone: "85291234567",
    email: null,
    message: "想睇樓",
    listingNo: "B059390",
    propertyId: null,
    consentWhatsapp: false,
    sharedAgentId,
  });

  const { sql, params } = calls[0];
  assert.equal(params[8], sharedAgentId, "the resolved share-link agent is the $9 param");

  // The attribution is caller-influenced, so the SQL -- not the client -- decides
  // whether it may receive the lead.
  assert.match(sql, /shared_agent AS \(/);
  assert.match(sql, /WHERE \$9::uuid IS NOT NULL/);
  assert.match(sql, /s\.id = \$9::uuid/);
  assert.match(sql, /s\.active = true/);
  assert.match(sql, /to_jsonb\(s\)->>'show_on_website'/);
  assert.match(
    sql,
    /COALESCE\(\(SELECT id FROM shared_agent\), resolved_listing\.assigned_agent_id\)/,
  );

  // Both rows record WHICH share link produced the lead, from the validated CTE
  // rather than a second caller parameter, so branded-vs-organic reporting does not
  // have to parse the free-text note.
  for (const table of ["crm_leads", "inquiries"]) {
    const insert = sql.match(new RegExp(`INSERT INTO ${table}\\s*\\(([^)]*)\\)`, "i"));
    assert.ok(insert, `${table} insert must exist`);
    assert.match(insert[1], /\bshare_agent_id\b/, `${table} must record share_agent_id`);
  }
  // Both row inserts take the id from the validated CTE (the routing CTEs also
  // reference it, so slice the two INSERT statements rather than counting globally).
  const crmLeadInsert = sql.slice(sql.indexOf("INSERT INTO crm_leads"));
  const inquiryInsert = sql.slice(sql.indexOf("INSERT INTO inquiries"));
  assert.match(crmLeadInsert, /\(SELECT id FROM shared_agent\)/);
  assert.match(inquiryInsert, /\(SELECT id FROM shared_agent\)/);

  // An inactive/departed/unpublished agent id still travels as a parameter but can
  // never match the shared_agent CTE, so the listing's own routing stands.
  const filtered = sql.slice(sql.indexOf("shared_agent AS ("));
  assert.match(filtered, /AND s\.active = true/);
  assert.match(
    filtered,
    /AND COALESCE\(\(to_jsonb\(s\)->>'show_on_website'\)::boolean, false\) = true/,
  );
});
