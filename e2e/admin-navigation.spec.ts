import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { TAGS } from "./a11y-checks";
import { createAdminLayoutFixture } from "./admin-layout-fixture";

const fixture = createAdminLayoutFixture("navigation");
const sidebarNav = (page: Page) =>
  page.locator("aside:visible").getByRole("navigation", { name: "後台選單", exact: true });

test("NAV-01 desktop collapse persists only the preference and keeps named links and attention", async ({
  page,
}) => {
  await fixture.open(page);
  const sidebar = page.locator("aside:visible");
  expect((await sidebar.boundingBox())!.width).toBe(256);
  await page.getByRole("button", { name: "收合後台選單", exact: true }).click();
  expect((await sidebar.boundingBox())!.width).toBe(72);
  await expect(page.getByRole("button", { name: "展開後台選單", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  const nav = sidebarNav(page);
  await expect(nav.getByRole("link")).toHaveCount(17);
  const analytics = nav.getByRole("link", { name: "營運與轉換", exact: true });
  await expect(analytics).toBeVisible();
  await analytics.focus();
  await expect(page.getByRole("tooltip")).toContainText("營運與轉換");
  const leads = sidebar.getByRole("link", { name: "客戶查詢", exact: true });
  await leads.focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "客戶查詢" })).toContainText("客戶查詢");
  await expect(leads.locator("[data-attention-badge]")).toBeVisible();
  await leads.press("Enter");
  await expect(page).toHaveURL(/\/admin\/leads$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("客戶查詢");
  await page.reload();
  await expect(page.getByRole("button", { name: "展開後台選單", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("earnest:admin-nav-collapsed"))).toBe(
    "true",
  );
  await page.getByRole("button", { name: "展開後台選單", exact: true }).click();
  expect((await sidebar.boundingBox())!.width).toBe(256);
});

test("NAV-02/03 role-filtered groups retain six daily, seven agent and one viewer visible destinations", async ({
  page,
}) => {
  await fixture.open(page);
  const nav = sidebarNav(page);
  await expect(nav.getByRole("link")).toHaveCount(6);
  await expect(nav.locator("[data-admin-nav-group-label]")).toHaveText([
    "日常工作",
    "管理與推廣",
    "設定與處理問題",
  ]);
  expect(
    await nav
      .getByRole("link")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
  ).toEqual([
    "/admin",
    "/admin/share-listings",
    "/admin/leads",
    "/admin/whatsapp",
    "/admin/listings",
    "/admin/transactions",
  ]);
  const management = nav.getByRole("button", { name: "管理與推廣", exact: true });
  const settings = nav.getByRole("button", { name: "設定與處理問題", exact: true });
  await expect(management).toHaveAttribute("aria-expanded", "false");
  await expect(settings).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toHaveCount(0);
  await management.focus();
  await page.keyboard.press("Enter");
  await expect(management).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toBeVisible();
  await expect(nav.getByRole("link")).toHaveCount(12);
  await settings.focus();
  await page.keyboard.press("Space");
  await expect(settings).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: "系統營運", exact: true })).toBeVisible();
  await expect(nav.getByRole("link")).toHaveCount(17);

  await page.evaluate(() => window.dailyWorkFixture.changeContext("actor-a", "agent"));
  await expect(nav.getByRole("link")).toHaveCount(7);
  await expect(nav.locator("[data-admin-nav-group-label]")).toHaveText(["日常工作"]);
  await expect(nav.locator("[data-admin-nav-group-toggle]")).toHaveCount(0);
  expect(
    await nav
      .getByRole("link")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
  ).toEqual([
    "/admin",
    "/admin/my-results",
    "/admin/share-listings",
    "/admin/leads",
    "/admin/whatsapp",
    "/admin/listings",
    "/admin/transactions",
  ]);
  await page.evaluate(() => window.dailyWorkFixture.changeContext("actor-a", "viewer"));
  await expect(nav.getByRole("link")).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "系統營運" })).toBeVisible();
  await expect(nav.locator("[data-admin-nav-group-label]")).toHaveText(["設定與處理問題"]);
  await expect(nav.locator("[data-admin-nav-group-toggle]")).toHaveCount(0);
});

test("NAV-04 query does not clear the active destination and browser history retains it", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads?stage=open" });
  const nav = page.locator("aside").getByRole("navigation");
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", "/admin/leads");
  await nav.getByRole("link", { name: "總覽", exact: true }).click();
  await page.goBack();
  await expect(page).toHaveURL(/stage=open/);
  await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", "/admin/leads");
});

for (const width of [390, 768]) {
  test(`NAV-06 mobile drawer traps focus, closes on Escape and navigation (${width})`, async ({
    page,
  }) => {
    await fixture.open(page, { width });
    const trigger = page.getByRole("button", { name: "開啟後台選單", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "後台選單", exact: true });
    await expect(dialog).toBeVisible();
    for (let index = 0; index < 24; index++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog.getByRole("link", { name: "客戶查詢", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("客戶查詢");
    await expect(page.getByRole("button", { name: "收合後台選單", exact: true })).not.toBeVisible();
  });
}

test("NAV-07 denied storage still allows collapse and expansion", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixture.open(page, { storageFailure: true });
  await page.getByRole("button", { name: "收合後台選單", exact: true }).click();
  await page.getByRole("button", { name: "展開後台選單", exact: true }).click();
  const nav = sidebarNav(page);
  const management = nav.getByRole("button", { name: "管理與推廣", exact: true });
  await management.click();
  await expect(management).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("NAV-08 a short screen keeps account and sign-out reachable while the menu scrolls", async ({
  page,
}) => {
  await fixture.open(page, { height: 600 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const sidebar = page.locator("aside");
  await sidebar.getByRole("button", { name: "設定與處理問題", exact: true }).click();
  await sidebar.getByRole("link", { name: "系統營運", exact: true }).scrollIntoViewIfNeeded();
  const signOut = sidebar.getByRole("button", { name: "登出", exact: true });
  const box = await signOut.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(600);
  await signOut.click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("總覽");
});

test("agent daily page offers no manager-only command-center shortcut", async ({ page }) => {
  await fixture.open(page, { role: "agent", path: "/admin/leads" });
  await expect(page.locator('a[href="/admin/leads/command-center"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "記錄人工轉交" })).toBeVisible();
});

test("the current link stays fully visible after scrolling and changing sidebar width", async ({
  page,
}) => {
  await fixture.open(page, { height: 600 });
  const nav = sidebarNav(page);
  await nav.getByRole("button", { name: "管理與推廣" }).click();
  await nav.getByRole("button", { name: "設定與處理問題" }).click();
  await nav.getByRole("link", { name: "系統營運" }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "收合後台選單" }).click();
  await expect(nav.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "展開後台選單" }).click();
  await fixture.open(page, { path: "/admin/operations", height: 600 });
  const current = nav.getByRole("link", { name: "系統營運" });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "收合後台選單" }).click();
  await expect(current).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("expanded groups persist per browser and the active group auto-opens", async ({ page }) => {
  await fixture.open(page, { path: "/admin" });
  const nav = sidebarNav(page);
  const management = nav.getByRole("button", { name: "管理與推廣", exact: true });
  await management.focus();
  await page.keyboard.press("Enter");
  await expect(management).toHaveAttribute("aria-expanded", "true");
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("earnest:admin-nav-open-groups")!)),
    )
    .toEqual({ management: true, settings: false });

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "總覽" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "管理與推廣", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toBeVisible();

  const reopened = nav.getByRole("button", { name: "管理與推廣", exact: true });
  await reopened.focus();
  await page.keyboard.press("Space");
  await expect(reopened).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("earnest:admin-nav-open-groups")!)),
    )
    .toEqual({ management: false, settings: false });

  await fixture.open(page, { path: "/admin/analytics" });
  await expect(page.getByRole("heading", { level: 1, name: "營運及轉換統計" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "管理與推廣", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(nav.getByRole("link", { name: "營運與轉換", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByRole("button", { name: "設定與處理問題", exact: true }).click();
  await nav.getByRole("link", { name: "總覽", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "總覽" })).toBeVisible();
  await expect(management).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("button", { name: "設定與處理問題", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("earnest:admin-nav-open-groups")!)),
  ).toEqual({ management: false, settings: true });
});

test("customer workflow shortcut stays in the workflow tabs, with one active sidebar parent", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads/command-center", role: "manager" });
  const nav = sidebarNav(page);
  await expect(nav.getByRole("link")).toHaveCount(6);
  await expect(nav.locator('a[href="/admin/leads/command-center"]')).toHaveCount(0);
  const leads = nav.getByRole("link", { name: "客戶查詢", exact: true });
  await expect(leads).toHaveAttribute("aria-current", "page");
  await expect(leads).toHaveAttribute("href", "/admin/leads");
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  const workflow = page.getByRole("navigation", { name: "客戶工作入口" });
  await expect(workflow.locator('[aria-current="page"]')).toHaveText(["主管優先跟進"]);
});

for (const width of [320, 390]) {
  test(`mobile drawer expands manager groups and closes after navigation (${width})`, async ({
    page,
  }) => {
    await fixture.open(page, { width, path: "/admin" });
    const trigger = page.getByRole("button", { name: "開啟後台選單", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "後台選單", exact: true });
    const management = dialog.getByRole("button", { name: "管理與推廣", exact: true });
    await expect(management).toHaveAttribute("aria-expanded", "false");
    expect((await management.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await management.click();
    await expect(management).toHaveAttribute("aria-expanded", "true");
    await dialog.getByRole("link", { name: "推廣活動", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page).toHaveURL(/\/admin\/blasts$/);
    await expect(page.getByRole("heading", { level: 1, name: "推廣活動" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
}

async function expectAccessibleNavigation(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
    .map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target.join(" ")),
    }));
  expect(blocking).toEqual([]);
}

for (const width of [390, 1440]) {
  for (const path of [
    "/admin",
    "/admin/leads",
    "/admin/leads/command-center",
    "/admin/leads/share-results",
    "/admin/share-adoption",
    "/admin/whatsapp",
    "/admin/listings",
    "/admin/share-listings",
    "/admin/analytics",
    "/admin/operations",
  ]) {
    test(`NAV axe ${path} at ${width}px`, async ({ page }) => {
      await fixture.open(page, { path, width });
      if (path === "/admin" && width >= 1024) {
        const nav = sidebarNav(page);
        await nav.getByRole("button", { name: "管理與推廣", exact: true }).click();
        await nav.getByRole("button", { name: "設定與處理問題", exact: true }).click();
      }
      await expectAccessibleNavigation(page);
    });
  }
}

for (const width of [390, 1440]) {
  test(`NAV axe /admin/my-results agent at ${width}px`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/my-results", role: "agent", width });
    await expectAccessibleNavigation(page);
  });

  test(`NAV axe Sales daily work and private deep link at ${width}px`, async ({ page }) => {
    await fixture.open(page, { path: "/admin", role: "agent", width, state: "due-today" });
    await page.getByRole("link", { name: /今日跟進：/ }).click();
    await expect(page.getByRole("link", { name: "全部待辦" })).toBeVisible();
    await expectAccessibleNavigation(page);
    await page.getByRole("link", { name: /私人查詢待跟進/ }).click();
    await expect(page.getByText("合成逾期客戶", { exact: true })).toBeInViewport();
    await expectAccessibleNavigation(page);
  });
}

test("NAV axe expanded mobile drawer", async ({ page }) => {
  await fixture.open(page, { width: 390 });
  await page.getByRole("button", { name: "開啟後台選單", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "後台選單", exact: true });
  await drawer.getByRole("button", { name: "管理與推廣", exact: true }).click();
  await drawer.getByRole("button", { name: "設定與處理問題", exact: true }).click();
  await expectAccessibleNavigation(page);
});

test("NAV axe collapsed desktop rail", async ({ page }) => {
  await fixture.open(page, { width: 1440 });
  await page.getByRole("button", { name: "收合後台選單", exact: true }).click();
  await expectAccessibleNavigation(page);
});
