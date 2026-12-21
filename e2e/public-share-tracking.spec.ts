import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, resolve, sep } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const HUB_URL = "https://www.earnestproperty.com/agents/alice";
const SHORTLIST_URL = "https://www.earnestproperty.com/shortlist?listings=A,B,C&agent=alice";
const LISTING_URL = "https://www.earnestproperty.com/property/B059390?agent=alice";

type FixtureMode = "recorded" | "duplicate" | "failed" | "skipped";
type FixtureCall = {
  kind: "staff" | "public";
  input: {
    agentStaffId: string;
    entityType: string;
    channel: string;
    listingNo: string | null;
    itemCount: number;
  };
};
type FixtureState = { mode: FixtureMode; reason: string; calls: FixtureCall[] };
type BrowserProbe = { copied: string[]; shares: unknown[]; cancelShare: boolean };

let server: Server;
let origin = "";
let pageErrors: string[] = [];

test.beforeAll(async () => {
  test.setTimeout(120000);
  assert.ok(!process.env.PLAYWRIGHT_BASE_URL);
  assert.equal(
    spawnSync(process.execPath, ["scripts/browser-fixtures/build-live-agent.mjs"], {
      stdio: "inherit",
    }).status,
    0,
  );
  const root = resolve(".audit/live-agent-browser");
  server = createServer(async (request, response) => {
    try {
      assert.ok(["GET", "HEAD"].includes(request.method ?? ""));
      const path = new URL(request.url!, "http://127.0.0.1").pathname;
      const target = path.startsWith("/assets/")
        ? resolve(root, `.${decodeURIComponent(path)}`)
        : resolve(root, "index.html");
      assert.ok(target.startsWith(root + sep));
      response.setHeader(
        "Content-Type",
        (
          { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" } as Record<
            string,
            string
          >
        )[extname(target)] ?? "application/octet-stream",
      );
      response.end(await readFile(target));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

test.afterAll(async () => {
  if (server) await new Promise<void>((done) => server.close(() => done()));
});

test.afterEach(async ({ page }, info) => {
  if (info.status === "passed") expect(pageErrors).toEqual([]);
});

function calls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __shareTrackingFixture: FixtureState }).__shareTrackingFixture.calls,
  );
}

function probe(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __shareBrowserProbe: BrowserProbe }).__shareBrowserProbe,
  );
}

async function setTracking(page: Page, mode: FixtureMode, reason = "authentication") {
  await page.evaluate(
    ({ mode, reason }) => {
      const state = (window as unknown as { __shareTrackingFixture: FixtureState })
        .__shareTrackingFixture;
      state.mode = mode;
      state.reason = reason;
      state.calls.length = 0;
      (window as unknown as { __shareBrowserProbe: BrowserProbe }).__shareBrowserProbe.cancelShare =
        false;
    },
    { mode, reason },
  );
}

async function openScene(page: Page, options: { mode?: FixtureMode; reason?: string } = {}) {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin &&
    ["GET", "HEAD"].includes(route.request().method())
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(() => {
    const target = window as unknown as {
      __shareBrowserProbe: BrowserProbe;
      __shareTrackingFixture: FixtureState;
    };
    target.__shareBrowserProbe = { copied: [], shares: [], cancelShare: false };
    target.__shareTrackingFixture = {
      mode: "recorded",
      reason: "authentication",
      calls: [],
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          target.__shareBrowserProbe.copied.push(text);
        },
      },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (payload: unknown) => {
        target.__shareBrowserProbe.shares.push(payload);
        if (target.__shareBrowserProbe.cancelShare) {
          throw new DOMException("share cancelled", "AbortError");
        }
      },
    });
  });
  await page.goto(`${origin}/?scene=public-share`);
  await expect(page.getByRole("heading", { name: "Public share fixture" })).toBeVisible();
  if (options.mode) await setTracking(page, options.mode, options.reason);
}

test("public hub, shortlist and listing shares emit the expected public staff events", async ({
  page,
}) => {
  await openScene(page);
  const hub = page.locator("[data-hub-share-fixture]");
  const shortlist = page.locator("[data-shortlist-share-fixture]");
  const listing = page.locator("[data-listing-share-fixture]");

  await hub.getByRole("button", { name: "複製主頁連結", exact: true }).click();
  await expect.poll(async () => (await calls(page)).length).toBe(1);
  expect((await calls(page))[0]).toEqual({
    kind: "public",
    input: {
      agentStaffId: AGENT_ID,
      entityType: "agent_hub",
      channel: "copy",
      listingNo: null,
      itemCount: 0,
    },
  });

  await shortlist.getByRole("button", { name: "複製連結", exact: true }).click();
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  expect((await calls(page))[1]).toEqual({
    kind: "public",
    input: {
      agentStaffId: AGENT_ID,
      entityType: "shortlist",
      channel: "copy",
      listingNo: null,
      itemCount: 3,
    },
  });

  await hub.getByRole("button", { name: "分享", exact: true }).click();
  await expect.poll(async () => (await calls(page)).length).toBe(3);
  expect((await calls(page))[2].input).toMatchObject({
    agentStaffId: AGENT_ID,
    entityType: "agent_hub",
    channel: "native",
    listingNo: null,
    itemCount: 0,
  });

  await listing.click();
  await expect.poll(async () => (await calls(page)).length).toBe(4);
  expect((await calls(page))[3].input).toMatchObject({
    agentStaffId: AGENT_ID,
    entityType: "listing",
    channel: "native",
    listingNo: "B059390",
    itemCount: 1,
  });

  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
  });
  await listing.click();
  await expect.poll(async () => (await calls(page)).length).toBe(5);
  expect((await calls(page))[4].input).toMatchObject({
    channel: "copy",
    entityType: "listing",
  });

  expect((await probe(page)).copied).toEqual([HUB_URL, SHORTLIST_URL, LISTING_URL]);
  expect(await page.getByText(/分享統計未能記錄|分享統計未啟用/).count()).toBe(0);
});

test("cancelled native shares and skipped visitor tracking do not record or warn", async ({
  page,
}) => {
  await openScene(page);
  const hub = page.locator("[data-hub-share-fixture]");
  await page.evaluate(() => {
    (window as unknown as { __shareBrowserProbe: BrowserProbe }).__shareBrowserProbe.cancelShare =
      true;
  });
  await hub.getByRole("button", { name: "分享", exact: true }).click();
  await page.waitForTimeout(120);
  expect(await calls(page)).toEqual([]);
  expect((await probe(page)).shares).toHaveLength(1);

  await page.locator("[data-listing-share-fixture]").click();
  await page.waitForTimeout(120);
  expect(await calls(page)).toEqual([]);
  expect((await probe(page)).shares).toHaveLength(2);

  await setTracking(page, "skipped", "authentication");
  await hub.getByRole("button", { name: "複製主頁連結", exact: true }).click();
  await expect.poll(async () => (await calls(page)).length).toBe(1);
  await page.waitForTimeout(80);
  expect(await page.getByText(/分享統計未能記錄|分享統計未啟用/).count()).toBe(0);
});

test("a failed staff event shows a clear warning after the share action still succeeds", async ({
  page,
}) => {
  await openScene(page, { mode: "failed", reason: "authentication" });
  const hub = page.locator("[data-hub-share-fixture]");
  await hub.getByRole("button", { name: "複製主頁連結", exact: true }).click();
  await expect(
    page.getByText("分享已完成，但分享統計未能記錄：登入狀態已失效。", { exact: true }),
  ).toBeVisible();
  expect((await probe(page)).copied).toEqual([HUB_URL]);
  expect((await calls(page))[0].kind).toBe("public");
});
