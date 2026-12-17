import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { TAGS } from "./a11y-checks";

for (const width of [320, 390, 1440]) {
  test(`staff sign-in has one accessible bilingual heading and a compact shell at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/auth/sign-in");
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator("footer")).toHaveCount(0);
    for (const locale of ["zh-HK", "en"]) {
      if (locale === "en") await page.getByRole("button", { name: "English", exact: true }).click();
      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading).toHaveCount(1);
      await expect(heading).toHaveText(
        locale === "zh-HK"
          ? "職員登入 · 只供已授權團隊使用"
          : "Staff sign-in · Authorized team only",
      );
      await expect(heading).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(
        results.violations.map(({ id, impact }) => ({ id, impact })),
        locale,
      ).toEqual([]);
    }
  });
}

const fixturePath = process.env.STAFF_ONBOARDING_BROWSER_FIXTURE;
const fixture = fixturePath ? JSON.parse(readFileSync(fixturePath, "utf8")) : null;
test.describe("synthetic staff onboarding on authenticated staging", () => {
  test.skip(
    !fixture || !process.env.PLAYWRIGHT_BASE_URL,
    "BLOCKED: isolated staging URL and onboarding fixture unavailable",
  );

  test("unverified account cannot be linked, viewer cannot change roles", async ({ browser }) => {
    const admin = await browser.newContext({ storageState: fixture.adminState });
    const viewer = await browser.newContext({ storageState: fixture.viewerState });
    try {
      const adminPage = await admin.newPage();
      await adminPage.goto(`/admin/team?member=${fixture.unverifiedStaffId}`);
      await expect(adminPage.getByText("電郵尚未驗證")).toBeVisible();
      await expect(adminPage.getByRole("button", { name: "連結帳戶" })).toHaveCount(0);
      await expect(adminPage.getByRole("button", { name: "複製職員註冊連結" })).toBeVisible();
      const viewerPage = await viewer.newPage();
      await viewerPage.goto("/admin/team");
      await expect(viewerPage.getByRole("button", { name: "變更角色" })).toHaveCount(0);
    } finally {
      await admin.close();
      await viewer.close();
    }
  });
});
