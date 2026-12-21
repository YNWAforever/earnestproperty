import { test, expect, type Page } from "@playwright/test";
import { createAdminLayoutFixture } from "./admin-layout-fixture";
import { routeCases } from "../scripts/browser-fixtures/admin-layout/route-cases";
import {
  followUpPresetOptions,
  formatHkDateTimeLocalValue,
  parseHkDateTimeLocalValue,
  tomorrowFollowUpAt,
} from "../src/lib/admin/follow-up-time";
const fixture = createAdminLayoutFixture("layout");
type ScopeFixture = {
  dailyWorkFixture: {
    changeContext: (actor: string, role: string, binding?: string) => Promise<void>;
    calls: { name: string; actor: string; role: string; binding: string; input: unknown }[];
    acceptedNotes: { actor: string; input: Record<string, unknown> }[];
    leadUpdates: { actor: string; input: Record<string, unknown> }[];
    viewingMode: string;
    privateMode: string;
    followUpMode: string;
    completedFollowUpLeadIds: string[];
    mutationPending: { release: () => void }[];
  };
  adminLayoutReads: {
    mode: string;
    hold: string[];
    reads: string[];
    pendingReads: { name: string; release: () => void }[];
    lastShareAdoptionRange?: { start: string; end: string };
  };
};
const changeScope = (page: Page, role: string, binding = "staff-a") =>
  page.evaluate(
    ({ role, binding }) =>
      (window as unknown as ScopeFixture).dailyWorkFixture.changeContext("actor-a", role, binding),
    { role, binding },
  );

test("SEC review command center drops private board on same-account downgrade", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads/command-center" });
  await page.getByRole("button", { name: "合成跟進客戶", exact: true }).click();
  await changeScope(page, "agent");
  await expect(page.getByText("合成跟進客戶", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "重新 AI 分析", exact: true })).toHaveCount(0);
});

test("overview points to the team filter when attention falls beyond its first page", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin", state: "team-attention-next-page" });
  const card = page.locator('[aria-labelledby="overview-attention"]');
  await expect(card.getByRole("link", { name: "查看所有需要跟進的成員" })).toHaveAttribute(
    "href",
    /\/admin\/team\?state=attention/,
  );
  await expect(card.getByText("目前沒有需要立即處理的團隊項目。")).toHaveCount(0);
});

test("estate FAQ read failure offers a scoped retry without claiming there are no FAQs", async ({
  page,
}) => {
  await fixture.open(page, {
    path: "/admin/estates/70000000-0000-4000-8000-000000000001",
    state: "error:estate-faqs",
  });
  await expect(page.getByText("此屋苑暫無 FAQ。")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新增 FAQ" })).toBeDisabled();
  await page.evaluate(() => ((window as unknown as ScopeFixture).adminLayoutReads.mode = "normal"));
  await page.getByRole("button", { name: "重新載入 FAQ" }).click();
  await expect(page.getByText("此屋苑暫無 FAQ。")).toBeVisible();
  await expect(page.getByRole("button", { name: "新增 FAQ" })).toBeEnabled();
});

test("lead filters retire the prior rows and bulk selection before a slow read completes", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads" });
  const first = page.getByRole("checkbox", { name: "選擇 每日工作合成查詢0", exact: true });
  await first.check();
  await expect(page.getByText("已選 1 筆客戶查詢")).toBeVisible();
  await page.evaluate(() => (window as unknown as ScopeFixture).adminLayoutReads.hold.push("page"));
  await page.getByRole("button", { name: "新查詢", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as ScopeFixture).adminLayoutReads.pendingReads.length),
    )
    .toBe(1);
  await expect(first).toHaveCount(0);
  await expect(page.getByText("已選 1 筆客戶查詢")).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as ScopeFixture).adminLayoutReads.pendingReads[0].release(),
  );
  await expect(page.getByRole("region", { name: "客戶查詢列表" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "全選本頁客戶查詢" })).not.toBeChecked();
  await expect(page.getByText("已選 1 筆客戶查詢")).toHaveCount(0);
});

test("a failed lead filter read leaves no old rows or bulk action and can be retried", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads" });
  const table = page.getByRole("region", { name: "客戶查詢列表" });
  await table.getByRole("checkbox", { name: "選擇 每日工作合成查詢0", exact: true }).check();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:page";
  });
  await page.getByRole("button", { name: "新查詢", exact: true }).click();
  const retry = page.getByRole("button", { name: "重新載入客戶查詢" });
  await expect(retry).toBeVisible();
  await expect(table).toHaveCount(0);
  await expect(page.getByText("已選 1 筆客戶查詢")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await retry.click();
  await expect(table).toBeVisible();
  await expect(table.getByRole("checkbox", { name: "全選本頁客戶查詢" })).not.toBeChecked();
  expect(
    await page.evaluate(() =>
      (window as unknown as ScopeFixture).adminLayoutReads.reads.filter((n) => n === "agents"),
    ),
  ).toHaveLength(1);
});

test("lead directory errors survive list refresh and retry only the directory", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", state: "error:agents" });
  const retry = page.getByRole("button", { name: "重新載入代理名單" });
  await page.getByRole("button", { name: "新查詢", exact: true }).click();
  await expect(page.getByRole("region", { name: "客戶查詢列表" })).toBeVisible();
  await expect(retry).toBeVisible();
  const reads = () =>
    page.evaluate(() =>
      (window as unknown as ScopeFixture).adminLayoutReads.reads.filter((n) => n === "page"),
    );
  await expect.poll(reads).toHaveLength(2);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(await reads()).toHaveLength(2);
});

for (const width of [320, 390, 1440]) {
  test(`private enquiry from overview validates, saves and offers next steps at ${width}`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin", role: "agent", width });
    await page.getByRole("link", { name: "記錄私人查詢" }).click();
    const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("客戶稱呼").fill("合成客戶");
    await dialog.getByLabel("聯絡電話").fill("123");
    const save = dialog.getByRole("button", { name: "儲存查詢" });
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("電話");
    await dialog.getByLabel("聯絡電話").fill("6123 4567");
    await dialog.getByLabel("電話", { exact: true }).check();
    await dialog.getByRole("combobox", { name: "樓盤（選填）" }).fill("EP123");
    await dialog.getByLabel(/備註/).fill("星期六睇樓");
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await save.click();
    const recorded = page.getByRole("dialog", { name: "私人查詢已記錄" });
    await expect(recorded).toBeVisible();
    await expect(recorded.getByRole("button", { name: "加跟進日期", exact: true })).toBeEnabled();
    await expect(recorded.getByRole("button", { name: "已約睇樓", exact: true })).toBeEnabled();
    await expect(recorded.getByRole("button", { name: "查看客戶查詢", exact: true })).toBeEnabled();
    await expect(recorded.getByRole("button", { name: "完成", exact: true })).toBeEnabled();
    expect(await recorded.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    expect(new URL(page.url()).searchParams.has("lead")).toBe(false);
    const writes = await page.evaluate(() =>
      (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
        (entry) => entry.name === "private-enquiry",
      ),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].input).toEqual({
      requestId: expect.any(String),
      name: "合成客戶",
      phone: "6123 4567",
      channel: "phone",
      listingNo: "EP123",
      note: "星期六睇樓",
    });
  });
}

test("private enquiry handles uncertain retries and offers the existing lead without overwriting", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 390 });
  await page.getByRole("button", { name: "記錄私人查詢" }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  const save = dialog.getByRole("button", { name: "儲存查詢" });
  await expect(dialog.getByLabel("私人 WhatsApp")).toBeChecked();
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  const setMode = (mode: string) =>
    page.evaluate((value) => {
      (window as unknown as ScopeFixture).dailyWorkFixture.privateMode = value;
    }, mode);
  await setMode("failure");
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("重試");
  await expect(dialog.getByLabel("聯絡電話")).toHaveValue("61234567");
  await setMode("restricted");
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("主管");
  await expect(dialog.getByRole("button", { name: "開啟現有查詢" })).toHaveCount(0);
  await setMode("existing");
  await save.click();
  await dialog.getByRole("button", { name: "開啟現有查詢" }).click();
  await expect(page).toHaveURL(/\/admin\/leads\?lead=40000000-/);
  const ids = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls
      .filter((entry) => entry.name === "private-enquiry")
      .map((entry) => (entry.input as { requestId: string }).requestId),
  );
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(1);
});

test("private enquiry can ask a manager to handle another colleague's open lead", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 390 });
  await page.getByRole("button", { name: "記錄私人查詢" }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).dailyWorkFixture.privateMode = "other_owner";
  });
  await dialog.getByRole("button", { name: "儲存查詢" }).click();
  await expect(dialog.getByRole("alert")).toContainText("其他同事");
  await expect(dialog.getByRole("button", { name: "開啟現有查詢" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "請主管處理" }).click();
  await expect(dialog.getByRole("status")).toContainText("已交主管處理");
  const handoff = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (entry) => entry.name === "private-handoff",
    ),
  );
  expect(handoff).toHaveLength(1);
  expect(handoff[0].input).toEqual({
    requestId: expect.any(String),
    phone: "61234567",
  });
});

test("manager can approve a private handoff and void a private enquiry", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads/share-results", role: "manager", width: 390 });
  const review = page.getByRole("region", { name: "私人查詢申請" });
  await expect(review.getByText("接手 · 合成同事乙")).toBeVisible();
  await review.getByRole("button", { name: "批准", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
            (entry) => entry.name === "private-decision",
          ).length,
      ),
    )
    .toBe(1);
  await review.getByRole("button", { name: "作廢", exact: true }).first().click();
  await page.getByRole("button", { name: "確認作廢" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
            (entry) => entry.name === "private-void",
          ).length,
      ),
    )
    .toBe(1);
});

test("manager overview surfaces pending private requests and links to share results", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin", role: "manager", width: 1280 });
  const card = page.getByRole("link", { name: "私人查詢申請：1", exact: true });
  await expect(card).toHaveAttribute("href", "/admin/leads/share-results");
  await expect(page.getByRole("link", { name: /私人查詢待跟進/ })).toHaveCount(0);
  const today = page.locator('[aria-labelledby="overview-today"]');
  await expect(today.getByRole("link", { name: /私人查詢申請/ })).toHaveAttribute(
    "href",
    "/admin/leads/share-results",
  );
  await changeScope(page, "agent");
  await expect(page.getByRole("link", { name: /私人查詢申請：/ })).toHaveCount(0);
  await expect(
    page.locator('[aria-labelledby="overview-today"]').getByRole("link", { name: /私人查詢申請/ }),
  ).toHaveCount(0);
});

test("manager can search private records, correct a channel directly and see revisions", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads/share-results", role: "manager", width: 390 });
  const review = page.getByRole("region", { name: "私人查詢申請" });
  await expect(review.getByRole("button", { name: "作廢", exact: true })).toHaveCount(9);
  await review.getByLabel("搜尋私人查詢").fill("合成私人查詢 9");
  await review.getByRole("button", { name: "搜尋", exact: true }).click();
  await expect(review.getByText("合成私人查詢 9")).toBeVisible();
  await expect(review.getByText("合成私人查詢 2")).toHaveCount(0);
  await review.getByRole("button", { name: "清除", exact: true }).click();
  await expect(review.getByText("合成私人查詢 2")).toBeVisible();
  await review.getByRole("button", { name: "更正", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "更正私人查詢" });
  await dialog.getByLabel("電話", { exact: true }).check();
  await dialog.getByLabel("原因", { exact: true }).fill("渠道記錯");
  await dialog.getByRole("button", { name: "儲存更正", exact: true }).click();
  await expect(review.getByRole("status")).toContainText("已更正私人查詢");
  const corrections = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (entry) => entry.name === "private-manage-correct",
    ),
  );
  expect(corrections).toHaveLength(1);
  expect(corrections[0].input).toMatchObject({
    leadId: "40000000-0000-4000-8000-000000000001",
    expectedVersion: "2026-10-03T00:00:00.000000Z",
    channel: "phone",
    reason: "渠道記錯",
  });
  const revisions = review.getByRole("region", { name: "最近修訂" });
  await expect(revisions.getByText(/渠道：私人 WhatsApp → 電話/)).toBeVisible();
  await expect(revisions.getByText(/合成主管/)).toBeVisible();
});

test("private enquiry asks for rent or sale only for a shared public number", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 320 });
  await page.getByRole("button", { name: "記錄私人查詢" }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  const listing = dialog.getByRole("combobox", { name: "樓盤（選填）" });
  await listing.fill("EP001");
  await expect(dialog.getByLabel("租盤")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).dailyWorkFixture.privateMode = "choose_deal";
  });
  await dialog.getByRole("button", { name: "儲存查詢" }).click();
  await dialog.getByLabel("租盤").check();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).dailyWorkFixture.privateMode = "ok";
  });
  await dialog.getByRole("button", { name: "儲存查詢" }).click();
  await expect(page.getByRole("dialog", { name: "私人查詢已記錄" })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls
          .filter((call) => call.name === "private-enquiry")
          .at(-1)?.input,
    ),
  ).toMatchObject({
    dealType: "rent",
    listingNo: "EP001",
    channel: "whatsapp",
  });
  await page.getByRole("button", { name: "查看客戶查詢", exact: true }).click();
  await expect(page).toHaveURL(/lead=40000000-/);
});

test("private listing search finds active rent and sale options and lets Sales choose without typing a number", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 390 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  const listing = dialog.getByRole("combobox", { name: "樓盤（選填）" });
  await listing.fill("深灣");
  const sale = dialog.getByRole("option", { name: /EP123.*合成深灣花園 高層.*售盤/ });
  await expect(sale).toBeVisible();
  await expect(
    dialog.getByRole("option", { name: /EP123.*合成深灣花園 高層.*租盤/ }),
  ).toBeVisible();
  await sale.click();
  await expect(listing).toHaveValue("EP123");
  await expect(dialog.getByText("合成深灣花園 高層 · 售盤", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "儲存查詢", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "私人查詢已記錄" })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls
          .filter((call) => call.name === "private-enquiry")
          .at(-1)?.input,
    ),
  ).toMatchObject({ listingNo: "EP123", dealType: "sale" });
});

test("private listing search supports keyboard selection, clearing a selection and no-result feedback", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 320 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  const listing = dialog.getByRole("combobox", { name: "樓盤（選填）" });
  await listing.fill("EP123");
  await expect(dialog.getByRole("option")).toHaveCount(2);
  await listing.press("ArrowDown");
  await listing.press("Enter");
  await expect(listing).toHaveValue("EP123");
  await expect(dialog.getByText("合成深灣花園 高層 · 售盤", { exact: true })).toBeVisible();
  await listing.fill("不存在");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await expect(
    dialog.getByRole("status").filter({ hasText: "找不到相符的公開樓盤" }),
  ).toBeVisible();
  await listing.fill("");
  await expect(dialog.getByText("合成深灣花園 高層 · 售盤", { exact: true })).toHaveCount(0);
});

test("Sales adds a follow-up date immediately after recording without searching the lead again", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 390 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await dialog.getByRole("button", { name: "儲存查詢", exact: true }).click();
  const recorded = page.getByRole("dialog", { name: "私人查詢已記錄" });
  await expect(recorded).toBeVisible();
  await recorded.getByRole("button", { name: "加跟進日期", exact: true }).click();
  const followUp = recorded.getByLabel("跟進日期及時間");
  await recorded.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(recorded.getByRole("alert")).toContainText("日期");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
          (call) => call.name === "lead-note",
        ).length,
    ),
  ).toBe(0);
  const dueDay = formatHkDateTimeLocalValue(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000))!.slice(
    0,
    10,
  );
  const dueInputValue = `${dueDay}T10:30`;
  const due = parseHkDateTimeLocalValue(dueInputValue)!;
  await followUp.fill(dueInputValue);
  await recorded.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(recorded.getByRole("status").filter({ hasText: "已設定跟進日期" })).toBeVisible();
  const saved = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.acceptedNotes.filter(
      (entry) => entry.input.activity_type === "follow_up",
    ),
  );
  expect(saved).toHaveLength(1);
  expect(saved[0].actor).toBe("actor-a");
  expect(saved[0].input).toMatchObject({
    lead_id: "40000000-0000-4000-8000-000000000001",
    activity_type: "follow_up",
    due_at: due.toISOString(),
    completed_at: null,
  });
  await recorded.getByRole("button", { name: "查看客戶查詢", exact: true }).click();
  await expect(recorded).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/leads\?lead=40000000-/);
});

test("Sales records a viewing immediately after creating the private enquiry", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 320 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await dialog.getByRole("button", { name: "儲存查詢", exact: true }).click();
  const recorded = page.getByRole("dialog", { name: "私人查詢已記錄" });
  await recorded.getByRole("button", { name: "已約睇樓", exact: true }).click();
  await expect(recorded.getByRole("status").filter({ hasText: "已記錄已約睇樓" })).toBeVisible();
  const viewings = await page.evaluate(() => ({
    calls: (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "lead-viewing",
    ),
    notes: (window as unknown as ScopeFixture).dailyWorkFixture.acceptedNotes.filter(
      (entry) => entry.input.activity_type === "viewing",
    ),
  }));
  expect(viewings.calls).toHaveLength(1);
  expect(viewings.notes).toHaveLength(1);
  expect(viewings.notes[0].input).toMatchObject({
    lead_id: "40000000-0000-4000-8000-000000000001",
    activity_type: "viewing",
  });
  await recorded.getByRole("button", { name: "完成", exact: true }).click();
  await expect(recorded).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("lead")).toBe(false);
});

for (const width of [320, 1440]) {
  test(`Sales sees only personal private and verified results at ${width}`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/my-results", role: "agent", width });
    const heading = page.getByRole("heading", { level: 1, name: "我的成效", exact: true });
    await expect(heading).toBeVisible();
    const metrics = (name: string) =>
      page
        .getByRole("region", { name, exact: true })
        .locator("dl > div")
        .evaluateAll((items) =>
          Object.fromEntries(
            items.map((item) => [
              item.querySelector("dt")?.textContent?.trim(),
              item.querySelector("dd")?.textContent?.trim(),
            ]),
          ),
        );
    const privateHeading = "私人查詢（Sales 手動記錄）";
    const websiteHeading = "我的個人網站";
    const verifiedHeading = "系統驗證分享";
    await expect(page.getByRole("heading", { name: privateHeading, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: websiteHeading, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: verifiedHeading, exact: true })).toBeVisible();
    expect(await metrics(privateHeading)).toEqual({
      私人查詢: "2",
      已約睇樓: "1",
      已成交: "0",
      待跟進: "3",
    });
    expect(await metrics(verifiedHeading)).toEqual({
      分享查詢: "3",
      已約睇樓: "1",
      已成交: "0",
    });
    expect(await metrics(websiteHeading)).toEqual({
      分享動作: "4",
      工作階段開啟: "7",
      "WhatsApp 點擊": "2",
      電話點擊: "1",
    });
    await expect(
      page
        .getByRole("region", { name: websiteHeading, exact: true })
        .getByRole("link", { name: "分享樓盤", exact: true }),
    ).toHaveAttribute("href", "/admin/share-listings");
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByText(/合成同事甲|合成同事乙/)).toHaveCount(0);
    const periods = page.getByRole("group", { name: "成效期間", exact: true });
    if (width < 1024) {
      for (const button of await periods.getByRole("button").all())
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await periods.getByRole("button", { name: "累計", exact: true }).click();
    await expect(page).toHaveURL(/period=all/);
    expect(await metrics(privateHeading)).toEqual({
      私人查詢: "9",
      已約睇樓: "6",
      已成交: "3",
      待跟進: "3",
    });
    expect(await metrics(verifiedHeading)).toEqual({
      分享查詢: "6",
      已約睇樓: "4",
      已成交: "2",
    });
    expect(await metrics(websiteHeading)).toEqual({
      分享動作: "31",
      工作階段開啟: "52",
      "WhatsApp 點擊": "14",
      電話點擊: "5",
    });
    await page.reload();
    await expect(periods.getByRole("button", { name: "累計", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await metrics(privateHeading)).toMatchObject({ 私人查詢: "9" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

for (const width of [320, 390, 1440]) {
  test(`Sales overview links own private follow-up summary and capture action at ${width}`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin", role: "agent", width });
    const tile = page.getByRole("link", { name: "私人查詢待跟進：3", exact: true });
    await expect(tile).toBeVisible();
    await expect(tile).toHaveAttribute("href", "/admin/my-results#my-private-followups");
    await expect(tile).toContainText("未排下一步 1 · 逾期 1");
    await tile.click();
    await expect(page).toHaveURL(/\/admin\/my-results#my-private-followups$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "我的成效", exact: true }),
    ).toBeVisible();
    const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
    await expect(worklist.getByText("合成逾期客戶", { exact: true })).toBeInViewport();
    await expect(page.getByRole("button", { name: /待跟進私人查詢/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.reload();
    await expect(worklist.getByText("合成逾期客戶", { exact: true })).toBeInViewport();
    await page.getByRole("button", { name: /收起待跟進私人查詢/ }).click();
    await expect(page).toHaveURL(/\/admin\/my-results$/);
    await expect(worklist).toHaveCount(0);
    await expect(page.getByRole("link", { name: "記錄私人查詢", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test(`Sales sees actionable work before business totals at ${width}`, async ({ page }) => {
    await fixture.open(page, {
      path: "/admin",
      role: "agent",
      width,
      height: width === 320 ? 568 : 844,
      state: "due-today",
    });
    await page.getByRole("button", { name: "我已核對" }).click();
    await expect(page.getByRole("button", { name: "我已核對" })).toBeHidden();
    const task = page.locator('[aria-labelledby="overview-today"]').getByRole("link").first();
    await expect.soft(task).toBeInViewport({ ratio: 1 });
    await expect(task).toContainText("已逾期");
    await expect(task).not.toContainText("即將逾期");
    const metrics = page.getByRole("heading", { name: "營運概況" });
    expect((await task.boundingBox())!.y).toBeLessThan((await metrics.boundingBox())!.y);
    await expect(page.getByRole("link", { name: /私人查詢待跟進/ })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test(`Sales daily follow-up shortcut isolates due work and opens the lead at ${width}`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin", role: "agent", width, state: "due-today" });
    const tile = page.getByRole("link", { name: "今日跟進：2", exact: true });
    await tile.press("Enter");
    const today = page.locator('[aria-labelledby="overview-today"]');
    const task = today.getByRole("link", { name: /合成到期查詢/ });
    await expect(task).toBeInViewport();
    await expect(task).toContainText("已逾期");
    await expect(today.getByRole("link", { name: /合成即將到期查詢/ })).toContainText("即將逾期");
    await expect(today.getByRole("link", { name: /合成客戶甲/ })).toHaveCount(0);
    await expect(today.locator("summary")).toHaveCount(0);
    await page.reload();
    await expect(task).toBeInViewport();
    await expect(today.getByRole("link", { name: /合成客戶甲/ })).toHaveCount(0);
    await task.click();
    await expect(page.getByRole("dialog", { name: "每日工作合成查詢0" })).toBeVisible();
    await page.goBack();
    await expect(task).toBeInViewport();
    await today.getByRole("link", { name: "全部待辦", exact: true }).click();
    await expect(today.getByRole("link", { name: /合成客戶甲/ })).toBeVisible();
    await expect(today.locator("summary")).toBeVisible();
  });
}

test("Sales private shortcut works even when the results read fails", async ({ page }) => {
  await fixture.open(page, {
    path: "/admin/my-results?period=month#my-private-followups",
    role: "agent",
    width: 320,
    state: "error:my-results",
  });
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByText("合成逾期客戶", { exact: true })).toBeInViewport();
  await expect(page.getByRole("button", { name: "本月", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Sales daily follow-up shortcut has an empty state and returns to all work", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin", role: "agent", width: 320 });
  await page.getByRole("link", { name: "今日跟進：0", exact: true }).click();
  const today = page.locator('[aria-labelledby="overview-today"]');
  await expect(today.getByRole("status")).toContainText("沒有到期");
  await today.getByRole("link", { name: "全部待辦" }).click();
  await expect(today.getByRole("link", { name: /合成客戶甲/ })).toBeVisible();
});

test("Sales lead filters ignore hidden assignee links and keep bulk stage changes", async ({
  page,
}) => {
  await fixture.open(page, {
    path: "/admin/leads?agent_id=unassigned&stage=open",
    role: "agent",
    width: 390,
  });
  await expect(page.getByRole("combobox", { name: "負責代理", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "未指派代理" })).toHaveCount(0);
  const read = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.find(
      (call) => call.name === "leads",
    ),
  );
  expect(read?.input).toMatchObject({ stage: "open", agentId: "all" });
  await page.getByRole("checkbox", { name: "選擇 每日工作合成查詢0" }).check();
  await expect(page.getByRole("combobox", { name: "批量設定階段" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "批量指派負責代理" })).toHaveCount(0);
  await page.getByRole("button", { name: "新查詢", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/leads\?stage=new$/);
});

for (const role of ["admin", "manager"]) {
  test(`${role} keeps overview order and lead assignment tools`, async ({ page }) => {
    await fixture.open(page, { path: "/admin", role, width: 390 });
    const today = page.locator('[aria-labelledby="overview-today"]');
    const metrics = page.getByRole("heading", { name: "營運概況" });
    expect((await metrics.boundingBox())!.y).toBeLessThan((await today.boundingBox())!.y);
    await page.getByRole("link", { name: /開放查詢：/ }).click();
    await expect(page.getByRole("combobox", { name: "負責代理", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "未指派代理" })).toBeVisible();
    await page.getByRole("checkbox", { name: "選擇 每日工作合成查詢0" }).check();
    await expect(page.getByRole("combobox", { name: "批量指派負責代理" })).toBeVisible();
    await changeScope(page, "agent");
    await expect(page.getByRole("combobox", { name: "負責代理", exact: true })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "選擇 每日工作合成查詢0" })).not.toBeChecked();
  });
}

for (const width of [320, 390]) {
  test(`Sales mobile rows distinguish private phone and WhatsApp at ${width}`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/leads", role: "agent", width, state: "lead-sources" });
    const rows = page.getByRole("region", { name: "客戶查詢列表" }).locator("tbody tr");
    await expect(
      rows.first().getByText("私人 WhatsApp", { exact: true }).filter({ visible: true }),
    ).toHaveCount(1);
    const phone = rows.nth(1);
    await expect(
      phone.getByText("私人電話", { exact: true }).filter({ visible: true }),
    ).toHaveCount(1);
    await expect(
      phone.getByText("WhatsApp", { exact: true }).filter({ visible: true }),
    ).toHaveCount(0);
    await expect(phone.getByText("未有推廣同意").filter({ visible: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

for (const width of [320, 390, 1440]) {
  test(`Sales my-results shows private enquiry zero-state guidance at ${width}`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin/my-results", role: "agent", width, state: "empty" });
    const start = page.getByRole("region", {
      name: "這段期間未有私人查詢記錄",
      exact: true,
    });
    await expect(start).toBeVisible();
    await expect(start.getByRole("link", { name: "記錄私人查詢", exact: true })).toHaveAttribute(
      "href",
      "/admin/leads?capture=private",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("Sales results clear stale totals after a failed refresh and recover on retry", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/my-results", role: "agent" });
  const privateHeading = "私人查詢（Sales 手動記錄）";
  const privateSection = page.getByRole("region", { name: privateHeading, exact: true });
  await expect(privateSection).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:my-results";
  });
  const refresh = page.getByRole("button", { name: "重新整理", exact: true });
  await refresh.click();
  await expect(page.locator("[data-admin-body]")).toContainText(/失敗|未能/);
  await expect(privateSection).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await refresh.click();
  await expect(privateSection).toBeVisible();
});

test("Sales opens own pending private enquiries in priority order and records next actions in place", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/my-results", role: "agent", width: 320 });
  const toggle = page.getByRole("button", { name: /待跟進私人查詢/ });
  await expect(toggle).toHaveAccessibleName("查看待跟進私人查詢（3 宗）");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAccessibleName("收起待跟進私人查詢（3 宗）");
  const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
  await expect(worklist).toBeVisible();
  const rows = worklist.locator("ul > li");
  await expect(rows.locator("h3")).toHaveText(["合成逾期客戶", "合成未排客戶", "合成已排客戶"]);
  await expect(rows.nth(0).getByText("跟進已逾期", { exact: true })).toBeVisible();
  await expect(rows.nth(0)).toContainText("原定跟進：");
  await expect(rows.nth(0)).toContainText("合成深灣花園 高層 · #EP123");
  await expect(rows.nth(1).getByText("未設定下一步", { exact: true })).toBeVisible();
  await expect(rows.nth(1)).toContainText("原記錄人：合成同事乙 · 現時由你跟進");
  await expect(rows.nth(1)).toContainText("61110002");
  await expect(rows.nth(2).getByText("已排跟進", { exact: true })).toBeVisible();
  await expect(rows.nth(2)).toContainText("下次跟進：");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const overdueRow = rows.filter({ hasText: "合成逾期客戶" });
  await overdueRow.getByRole("button", { name: "已約睇樓", exact: true }).click();
  await expect(overdueRow.getByRole("status")).toContainText("已記錄已約睇樓");
  await expect(overdueRow.getByText("未設定下一步", { exact: true })).toBeVisible();
  const viewingCalls = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "lead-viewing",
    ),
  );
  expect(viewingCalls).toHaveLength(1);
  expect(viewingCalls[0].input).toEqual({
    lead_id: "40000000-0000-4000-8000-000000000001",
  });

  const unscheduledRow = rows.filter({ hasText: "合成未排客戶" });
  await unscheduledRow.getByRole("button", { name: "加跟進日期", exact: true }).click();
  const dueInput = unscheduledRow.getByLabel("跟進日期及時間", { exact: true });
  await expect(dueInput).toBeVisible();
  await unscheduledRow.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(unscheduledRow.getByRole("alert")).toContainText("日期");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
          (call) => call.name === "lead-note",
        ).length,
    ),
  ).toBe(0);
  const dueDay = formatHkDateTimeLocalValue(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000))!.slice(
    0,
    10,
  );
  const dueInputValue = `${dueDay}T11:15`;
  const due = parseHkDateTimeLocalValue(dueInputValue)!;
  await dueInput.fill(dueInputValue);
  await unscheduledRow.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(unscheduledRow.getByRole("status")).toContainText("已設定跟進日期");
  await expect(unscheduledRow.getByText("已排跟進", { exact: true })).toBeVisible();
  const saved = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.acceptedNotes.filter(
      (entry) => entry.input.activity_type === "follow_up",
    ),
  );
  expect(saved).toHaveLength(1);
  expect(saved[0].actor).toBe("actor-a");
  expect(saved[0].input).toMatchObject({
    lead_id: "40000000-0000-4000-8000-000000000002",
    activity_type: "follow_up",
    body: "私人查詢跟進",
    due_at: due.toISOString(),
    completed_at: null,
  });
  await rows
    .filter({ hasText: "合成逾期客戶" })
    .getByRole("link", { name: "查看查詢", exact: true })
    .click();
  await expect(page).toHaveURL(/\/admin\/leads\?lead=40000000-0000-4000-8000-000000000001/);
  await expect(page.getByRole("dialog")).toBeVisible();
});

async function installClipboardProbe(page: Page, mode: "ok" | "denied" = "ok") {
  await page.addInitScript((mode) => {
    const target = window as unknown as { __copiedPhones: string[] };
    target.__copiedPhones = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (mode === "denied") throw new DOMException("denied", "NotAllowedError");
          target.__copiedPhones.push(text);
        },
      },
    });
    if (mode === "denied")
      Object.defineProperty(Document.prototype, "execCommand", {
        configurable: true,
        value: () => false,
      });
  }, mode);
}

for (const width of [320, 390]) {
  test(`Sales private follow-up card offers safe contact actions at ${width}`, async ({ page }) => {
    await installClipboardProbe(page);
    await fixture.open(page, {
      path: "/admin/my-results#my-private-followups",
      role: "agent",
      width,
    });
    const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
    const rows = worklist.locator("ul > li");
    const overdue = rows.filter({ hasText: "合成逾期客戶" });
    const whatsApp = overdue.getByRole("link", { name: "WhatsApp 跟進", exact: true });
    await expect(whatsApp).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
    const href = (await whatsApp.getAttribute("href"))!;
    const message = decodeURIComponent(href.slice(href.indexOf("?text=") + 6));
    expect(message).toContain("合成同事甲");
    expect(message).toContain("合成深灣花園 高層");
    expect(message).toContain("EP123");
    expect(message).not.toContain("合成逾期客戶");
    expect(message).not.toContain("61110001");
    expect(href).not.toContain("61110001");
    await expect(whatsApp).toHaveAttribute("target", "_blank");
    const tel = overdue.getByRole("link", { name: "致電", exact: true });
    await expect(tel).toHaveAttribute("href", "tel:+85261110001");
    expect(await tel.getAttribute("onclick")).toBeNull();
    await expect(
      rows.nth(1).getByRole("button", { name: "加跟進日期", exact: true }),
    ).toBeVisible();
    await expect(overdue.getByRole("button", { name: "改期", exact: true })).toBeVisible();
    await expect(overdue.getByRole("button", { name: "已跟進", exact: true })).toBeVisible();
    await expect(overdue.getByRole("button", { name: "已約睇樓", exact: true })).toBeVisible();
    await expect(overdue.getByRole("button", { name: "申請更正", exact: true })).toBeVisible();

    await overdue.getByRole("button", { name: "複製電話", exact: true }).click();
    await expect(overdue.getByRole("status")).toContainText("已複製電話");
    expect(
      await page.evaluate(() => (window as unknown as { __copiedPhones: string[] }).__copiedPhones),
    ).toEqual(["85261110001"]);
    const state = await page.evaluate(() => {
      const fixtureState = (window as unknown as ScopeFixture).dailyWorkFixture;
      return {
        calls: fixtureState.calls.filter((call) =>
          ["private-followup-complete", "private-followup-reschedule", "lead-viewing"].includes(
            call.name,
          ),
        ).length,
        notes: fixtureState.acceptedNotes.length,
      };
    });
    expect(state).toEqual({ calls: 0, notes: 0 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("Sales phone copy failure is reported without a false success", async ({ page }) => {
  await installClipboardProbe(page, "denied");
  await fixture.open(page, {
    path: "/admin/my-results#my-private-followups",
    role: "agent",
    width: 320,
  });
  const overdue = page
    .getByRole("region", { name: "待跟進私人查詢", exact: true })
    .locator("ul > li")
    .filter({ hasText: "合成逾期客戶" });
  await overdue.getByRole("button", { name: "複製電話", exact: true }).click();
  await expect(overdue.getByRole("alert")).toContainText("未能複製電話");
  await expect(overdue.getByRole("status")).toHaveCount(0);
});

test("Sales marks a private follow-up done once and reschedules in Hong Kong time", async ({
  page,
}) => {
  await fixture.open(page, {
    path: "/admin/my-results#my-private-followups",
    role: "agent",
    width: 390,
  });
  const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
  const overdue = worklist.locator("ul > li").filter({ hasText: "合成逾期客戶" });
  const setMode = (value: string) =>
    page.evaluate((mode) => {
      (window as unknown as ScopeFixture).dailyWorkFixture.followUpMode = mode;
    }, value);

  await setMode("failure");
  await overdue.getByRole("button", { name: "已跟進", exact: true }).click();
  await expect(overdue.getByRole("alert")).toContainText("未能確認已跟進狀態");
  await expect(overdue.getByText("跟進已逾期", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
          (call) => call.name === "private-followup-complete",
        ).length,
    ),
  ).toBe(1);
  expect(
    await page.evaluate(
      () => (window as unknown as ScopeFixture).dailyWorkFixture.completedFollowUpLeadIds,
    ),
  ).toEqual([]);

  await setMode("delayed");
  await overdue.getByRole("button", { name: "已跟進", exact: true }).click();
  await expect(overdue.getByRole("button", { name: "儲存中…", exact: true })).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as ScopeFixture).dailyWorkFixture.mutationPending.length,
      ),
    )
    .toBe(1);
  await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.mutationPending[0].release(),
  );
  await expect(overdue.getByRole("status")).toContainText("已記錄已跟進");
  await expect(overdue.getByText("未設定下一步", { exact: true })).toBeVisible();
  const completions = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "private-followup-complete",
    ),
  );
  expect(completions).toHaveLength(2);
  expect(completions[1].input).toEqual({
    lead_id: "40000000-0000-4000-8000-000000000001",
  });
  expect(
    await page.evaluate(
      () => (window as unknown as ScopeFixture).dailyWorkFixture.completedFollowUpLeadIds,
    ),
  ).toEqual(["40000000-0000-4000-8000-000000000001"]);

  await setMode("ok");
  await overdue.getByRole("button", { name: "加跟進日期", exact: true }).click();
  if (followUpPresetOptions(new Date()).some((preset) => preset.key === "today-later"))
    await expect(overdue.getByRole("button", { name: /^今天稍後 / })).toBeVisible();
  await overdue.getByRole("button", { name: "明天 10:00", exact: true }).click();
  await expect(overdue.getByRole("status")).toContainText("已設定跟進日期");
  await expect(overdue.getByText("已排跟進", { exact: true })).toBeVisible();
  const firstSchedules = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "private-followup-reschedule",
    ),
  );
  expect(firstSchedules).toHaveLength(1);
  expect(firstSchedules[0].input).toMatchObject({
    lead_id: "40000000-0000-4000-8000-000000000001",
  });
  const tomorrowDue = (firstSchedules[0].input as { due_at: string }).due_at;
  expect(tomorrowDue).toMatch(/T02:00:00\.000Z$/);
  expect(tomorrowDue).toBe(tomorrowFollowUpAt(new Date())!.toISOString());
  expect(
    await page.evaluate(
      () => (window as unknown as ScopeFixture).dailyWorkFixture.completedFollowUpLeadIds,
    ),
  ).toEqual([]);

  await overdue.getByRole("button", { name: "改期", exact: true }).click();
  const dueInput = overdue.getByLabel("跟進日期及時間", { exact: true });
  await dueInput.fill("2020-01-01T10:00");
  await overdue.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(overdue.getByRole("alert")).toContainText("請選擇將來");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
          (call) => call.name === "private-followup-reschedule",
        ).length,
    ),
  ).toBe(1);
  const futureDay = formatHkDateTimeLocalValue(
    new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
  )!.slice(0, 10);
  const customValue = `${futureDay}T11:15`;
  const expectedIso = `${futureDay}T03:15:00.000Z`;
  await dueInput.fill(customValue);
  await overdue.getByRole("button", { name: "儲存跟進", exact: true }).click();
  await expect(overdue.getByRole("status")).toContainText("已設定跟進日期");
  const schedules = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "private-followup-reschedule",
    ),
  );
  expect(schedules).toHaveLength(2);
  expect(schedules[1].input).toEqual({
    lead_id: "40000000-0000-4000-8000-000000000001",
    due_at: expectedIso,
  });
  const savedFollowUps = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.acceptedNotes.filter(
      (entry) => entry.input.activity_type === "follow_up",
    ),
  );
  expect(savedFollowUps.at(-1)?.input).toMatchObject({
    lead_id: "40000000-0000-4000-8000-000000000001",
    body: "私人查詢跟進",
    due_at: expectedIso,
    completed_at: null,
  });
});

test("Sales sets a preset next step immediately after recording a private enquiry", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent", width: 320 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await dialog.getByRole("button", { name: "儲存查詢", exact: true }).click();
  const recorded = page.getByRole("dialog", { name: "私人查詢已記錄" });
  await recorded.getByRole("button", { name: "加跟進日期", exact: true }).click();
  await expect(recorded.getByRole("button", { name: "明天 10:00", exact: true })).toBeVisible();
  await recorded.getByRole("button", { name: "明天 10:00", exact: true }).click();
  await expect(recorded.getByRole("status").filter({ hasText: "已設定跟進日期" })).toBeVisible();
  const calls = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "private-followup-reschedule",
    ),
  );
  expect(calls).toHaveLength(1);
  expect((calls[0].input as { lead_id: string }).lead_id).toBe(
    "40000000-0000-4000-8000-000000000001",
  );
  expect((calls[0].input as { due_at: string }).due_at).toMatch(/T02:00:00\.000Z$/);
  await recorded.getByRole("button", { name: "完成", exact: true }).click();
});

test("Manager sets a preset next step immediately after recording a private enquiry", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "manager", width: 390 });
  await page.getByRole("button", { name: "記錄私人查詢", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await dialog.getByRole("button", { name: "儲存查詢", exact: true }).click();
  const recorded = page.getByRole("dialog", { name: "私人查詢已記錄" });
  await recorded.getByRole("button", { name: "加跟進日期", exact: true }).click();
  await recorded.getByRole("button", { name: "明天 10:00", exact: true }).click();
  await expect(recorded.getByRole("status").filter({ hasText: "已設定跟進日期" })).toBeVisible();
  const calls = await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.calls.filter(
      (call) => call.name === "private-followup-reschedule",
    ),
  );
  expect(calls).toHaveLength(1);
  expect(calls[0].role).toBe("manager");
  expect((calls[0].input as { due_at: string }).due_at).toMatch(/T02:00:00\.000Z$/);
});

test("Sales private follow-up worklist reports a failed read and retries in place", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/my-results", role: "agent", width: 320 });
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:my-followups";
  });
  await page.getByRole("button", { name: /查看待跟進私人查詢/ }).click();
  const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
  await expect(worklist.getByRole("alert")).toContainText(/失敗|未能/);
  await expect(worklist.locator("ul > li")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await worklist.getByRole("button", { name: "重試", exact: true }).click();
  await expect(worklist.locator("ul > li")).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Sales pending private follow-ups show an explicit empty state when none are assigned", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/my-results", role: "agent", state: "empty" });
  await page.getByRole("button", { name: "查看待跟進私人查詢（0 宗）", exact: true }).click();
  const worklist = page.getByRole("region", { name: "待跟進私人查詢", exact: true });
  await expect(worklist.getByText("0 宗", { exact: true })).toBeVisible();
  await expect(worklist.getByRole("status")).toHaveText("暫時冇由你跟進嘅未結束私人查詢。");
});

test("private enquiry guards unsaved data and ignores a late result after a role change", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent" });
  await page.getByRole("button", { name: "記錄私人查詢" }).click();
  const dialog = page.getByRole("dialog", { name: "記錄私人查詢" });
  await dialog.getByLabel("客戶稱呼").fill("合成客戶");
  await page.keyboard.press("Escape");
  await expect(page.getByText("尚未儲存", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("尚未儲存", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("聯絡電話").fill("61234567");
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).dailyWorkFixture.privateMode = "delayed";
  });
  await dialog.getByRole("button", { name: "儲存查詢" }).click();
  await expect(dialog.getByRole("button", { name: /儲存中/ })).toBeDisabled();
  await changeScope(page, "viewer");
  await page.evaluate(() =>
    (window as unknown as ScopeFixture).dailyWorkFixture.mutationPending[0].release(),
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "記錄私人查詢" })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("lead")).toBe(false);
});

test("Sales records a viewing once from their own lead without losing a draft", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent" });
  const table = page.getByRole("region", { name: "客戶查詢列表" });
  await table.getByRole("button", { name: "每日工作合成查詢0", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "已約睇樓", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "已成交", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "標記已成交", exact: true })).toHaveCount(0);
  const draft = dialog.getByLabel("內部備註（不會傳送給客戶）", { exact: true });
  await draft.fill("保留中的草稿");
  await dialog.getByRole("button", { name: "已約睇樓", exact: true }).click();
  const recorded = dialog.getByRole("button", { name: "已記錄睇樓", exact: true });
  await expect(recorded).toBeVisible();
  await expect(recorded).toBeDisabled();
  await expect(draft).toHaveValue("保留中的草稿");
  await expect(dialog.locator("article").filter({ hasText: "已約睇樓" })).toHaveCount(1);
  const state = await page.evaluate(() => {
    const fixtureState = (window as unknown as ScopeFixture).dailyWorkFixture;
    return {
      viewings: fixtureState.acceptedNotes.filter(
        (entry) => entry.input.activity_type === "viewing",
      ).length,
      updates: fixtureState.leadUpdates.length,
      calls: fixtureState.calls.filter((call) => call.name === "lead-viewing").length,
    };
  });
  expect(state).toEqual({ viewings: 1, updates: 0, calls: 1 });
});

test("Sales records a win through the existing stage save", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent" });
  const table = page.getByRole("region", { name: "客戶查詢列表" });
  await table.getByRole("button", { name: "每日工作合成查詢0", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const won = dialog.getByRole("button", { name: "已成交", exact: true });
  await expect(won).toBeEnabled();
  await won.click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as ScopeFixture).dailyWorkFixture.leadUpdates.length),
    )
    .toBe(1);
  expect(
    await page.evaluate(() => (window as unknown as ScopeFixture).dailyWorkFixture.leadUpdates[0]),
  ).toMatchObject({
    actor: "actor-a",
    input: {
      stage: "closed_won",
      assigned_agent_id: "20000000-0000-4000-8000-000000000001",
    },
  });
  await expect(dialog.getByRole("button", { name: "已成交", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("combobox", { name: "查詢階段", exact: true })).toContainText(
    "已成交",
  );
});

for (const width of [320, 390]) {
  test(`Sales outcome controls fit the lead panel at ${width}px`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/leads", role: "agent", width });
    const row = page.getByRole("region", { name: "客戶查詢列表" }).locator("tbody tr").first();
    await row.getByRole("button", { name: "每日工作合成查詢0", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const boxes: { x: number; width: number; height: number }[] = [];
    await expect
      .poll(async () => {
        boxes.length = 0;
        for (const name of ["已約睇樓", "已成交"]) {
          const box = await dialog.getByRole("button", { name, exact: true }).boundingBox();
          if (box) boxes.push(box);
        }
        return (
          boxes.length === 2 &&
          boxes.every((box) => box.height >= 44 && box.x >= 0 && box.x + box.width <= width + 1)
        );
      })
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      .toBe(true);
  });
}

test("lead session renewal keeps list and agent reads at one each", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads" });
  await changeScope(page, "admin");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const reads = await page.evaluate(
    () => (window as unknown as ScopeFixture).adminLayoutReads.reads,
  );
  expect(reads.filter((n) => n === "page")).toHaveLength(1);
  expect(reads.filter((n) => n === "agents")).toHaveLength(1);
});

test("estate editor retains unsaved edits through the same account's session renewal", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/estates/70000000-0000-4000-8000-000000000001" });
  const name = page.getByLabel("中文名", { exact: true });
  await name.fill("保留中的屋苑名稱");
  await changeScope(page, "admin");
  const reads = await page.evaluate(async () => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return (window as unknown as ScopeFixture).adminLayoutReads.reads;
  });
  expect(reads.filter((n) => n === "fetchAdminCmsEditor")).toHaveLength(1);
  await expect(name).toHaveValue("保留中的屋苑名稱");
});

test("estate directory pages and searches beyond the first forty without reading the CMS", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/estates" });
  const table = page.getByRole("region", { name: "屋苑清單" });
  const olderEstate = table.getByText("合成屋苑 41", { exact: true });
  await expect(table.getByRole("link", { name: "編輯" })).toHaveCount(40);
  await expect(olderEstate).toHaveCount(0);
  await page.getByRole("button", { name: "下一頁" }).click();
  await expect(olderEstate).toBeVisible();
  await page.getByRole("button", { name: "第一頁" }).click();
  await expect(olderEstate).toHaveCount(0);
  await page.getByRole("searchbox", { name: "搜尋屋苑" }).pressSequentially("estate-41");
  await expect(olderEstate).toBeVisible();
  await expect(table.getByRole("link", { name: "編輯" })).toHaveCount(1);
  const reads = await page.evaluate(
    () => (window as unknown as ScopeFixture).adminLayoutReads.reads,
  );
  expect(reads.filter((n) => n === "page")).toHaveLength(4);
  expect(reads).not.toContain("cms");
});

test("transaction search sends one read for a burst of typing", async ({ page }) => {
  await fixture.open(page, { path: "/admin/transactions" });
  const reads = () =>
    page.evaluate(
      () =>
        (window as unknown as ScopeFixture).adminLayoutReads.reads.filter(
          (name) => name === "transactions",
        ).length,
    );
  await expect.poll(reads).toBe(1);
  await page.getByRole("textbox", { name: "搜尋成交" }).pressSequentially("castle");
  await expect.poll(reads).toBe(2);
});

test("transaction rows remain usable when estate filters fail", async ({ page }) => {
  await fixture.open(page, { path: "/admin/transactions", state: "error:estate-options" });
  await expect(page.getByRole("region", { name: "成交列表" })).toBeVisible();
  await expect(page.getByText(/屋苑篩選未能載入/)).toBeVisible();
});

test("listing filter retry restores options without reloading rows", async ({ page }) => {
  await fixture.open(page, { path: "/admin/listings", state: "error:estate-options" });
  await expect(page.getByRole("link", { name: "#A000001", exact: true })).toBeVisible();
  const agents = page.getByRole("combobox", { name: "代理", exact: true });
  await expect.poll(() => agents.locator("option").count()).toBeGreaterThan(1);
  const retry = page.getByRole("button", { name: "重新載入篩選選項" });
  await expect(retry).toBeVisible();
  const groupReads = () =>
    page.evaluate(
      () =>
        (window as unknown as ScopeFixture).adminLayoutReads.reads.filter(
          (name) => name === "fetchAdminPropertyGroups",
        ).length,
    );
  const before = await groupReads();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await retry.click();
  await expect
    .poll(() => page.getByRole("combobox", { name: "屋苑", exact: true }).locator("option").count())
    .toBeGreaterThan(1);
  await expect(retry).toHaveCount(0);
  expect(await groupReads()).toBe(before);
});

test("SEC review transaction draft belongs to its staff binding", async ({ page }) => {
  await fixture.open(page, { path: "/admin/transactions/new" });
  const price = page.locator('input[name="price"]');
  await price.fill("8823456");
  await changeScope(page, "admin");
  await expect(price).toHaveValue("8823456");
  await changeScope(page, "admin", "staff-b");
  await expect(price).toHaveValue("");
});

for (const [path, state, retry, missing] of [
  [
    "/admin/transactions/70000000-0000-4000-8000-0000000000aa",
    "error:transaction",
    "重新載入成交",
    "找不到此成交記錄",
  ],
  [
    "/admin/agents/20000000-0000-4000-8000-000000000001",
    "error:agent-profile",
    "重新載入代理",
    "找不到代理資料",
  ],
])
  test(`READ review ${state} retries a failed record read separately`, async ({ page }) => {
    await fixture.open(page, { path, state });
    await expect(page.getByRole("alert").filter({ hasText: "未能載入" })).toBeVisible();
    await expect(page.locator("[data-admin-body]")).not.toContainText(missing);
    await page.evaluate(
      () => ((window as unknown as ScopeFixture).adminLayoutReads.mode = "normal"),
    );
    await page.getByRole("button", { name: retry, exact: true }).click();
    await expect(page.locator("[data-admin-body] form")).toBeVisible();
    await expect(page.getByRole("button", { name: retry, exact: true })).toHaveCount(0);
  });
const viewports = [
  { width: 390, height: 844 },
  { width: 768, height: 900 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];
export async function expectGeometry(page: Page, width: number, variant = "standard") {
  const content = page.locator("[data-admin-content]");
  await expect(content).toBeVisible();
  const bounds = await content.boundingBox();
  expect(bounds).not.toBeNull();
  const gutter = width < 768 ? 16 : width < 1280 ? 24 : 32;
  const rail = width >= 1024 ? 256 : 0;
  expect(Math.abs(bounds!.x - rail - gutter)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      bounds!.width -
        Math.min(
          width - rail - gutter * 2,
          variant === "form" ? 896 : variant === "wide" ? Infinity : 1440,
        ),
    ),
  ).toBeLessThanOrEqual(1);
  for (const selector of ["[data-admin-header]", "[data-admin-body]", "[data-admin-toolbar]"]) {
    for (const el of await page.locator(selector).all()) {
      const box = await el.boundingBox();
      if (!box) continue;
      expect(Math.abs(box.x - bounds!.x), selector + " left").toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - bounds!.width), selector + " width").toBeLessThanOrEqual(1);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
}
for (const viewport of viewports)
  for (const item of routeCases) {
    const path = item.path;
    test(`normal ${path} ${viewport.width}`, async ({ page }) => {
      await fixture.open(page, {
        path,
        role: (item.roles as readonly string[]).includes("admin") ? "admin" : item.roles[0],
        ...viewport,
      });
      await expectGeometry(page, viewport.width, item.variant);
      if (item.route.endsWith("/new") || item.route.includes(":id")) {
        await expect(page.getByRole("navigation", { name: "麵包屑" })).toContainText("後台");
        await expect(page.locator("[data-admin-body] form").first()).toBeVisible();
      }
    });
  }
for (const width of [390, 768])
  test(`long title and wrapped actions ${width}`, async ({ page }) => {
    await fixture.open(page, { path: "/__layout-probe", width });
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    const title = page.getByRole("heading", { level: 1 });
    expect(
      await title.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis",
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "第3個主要工作操作" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-clicked", "3");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
test("skip link reaches the focusable page content", async ({ page }) => {
  await fixture.open(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "跳至後台內容" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#admin-content")).toBeFocused();
});

for (const [path, label] of [
  ["/admin/agents/new", "中文名稱"],
  ["/admin/estates/new", "中文名"],
  ["/admin/transactions/new", "成交金額"],
])
  test(`editor draft survives collapse and cancelled breadcrumb ${path}`, async ({ page }) => {
    await fixture.open(page, { path });
    const input = path.includes("transactions")
      ? page.locator('input[name="price"]')
      : page.getByLabel(label, { exact: true });
    await input.fill(path.includes("transactions") ? "8800000" : "未儲存測試內容");
    const draft = await input.inputValue();
    await page.getByRole("button", { name: "收合後台選單" }).click();
    await expect(input).toHaveValue(draft);
    await page
      .getByRole("navigation", { name: "麵包屑" })
      .getByRole("link", { name: "後台", exact: true })
      .click();
    const prompt = page.getByRole("alertdialog", { name: "尚未儲存" });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "取消", exact: true }).click();
    await expect(input).toHaveValue(draft);
  });

test("inbox uses the wide workspace on a large display", async ({ page }) => {
  await fixture.open(page, { path: "/admin/whatsapp", width: 2000, height: 1000 });
  await expect(page.getByRole("button").filter({ hasText: "合成客戶甲" })).toBeVisible();
  await expectGeometry(page, 2000, "wide");
});

test("inbox reply draft survives sidebar collapse and conversation A B A", async ({ page }) => {
  await fixture.open(page, { path: "/admin/whatsapp" });
  const select = (name: string) => page.getByRole("button").filter({ hasText: name }).click();
  await select("合成客戶甲");
  const reply = page.getByLabel("WhatsApp 回覆", { exact: true }).filter({ visible: true });
  await reply.fill("保留甲客戶草稿，尚未發送");
  await page.getByRole("button", { name: "收合後台選單" }).click();
  await expect(reply).toHaveValue("保留甲客戶草稿，尚未發送");
  await select("合成客戶乙");
  await expect(reply).toHaveValue("");
  await select("合成客戶甲");
  await expect(reply).toHaveValue("保留甲客戶草稿，尚未發送");
});

for (const role of ["agent", "viewer"] as const)
  for (const viewport of [viewports[0], viewports[2]])
    for (const item of routeCases.filter((item) =>
      (item.roles as readonly string[]).includes(role),
    ))
      test(`role geometry ${role} ${item.path} ${viewport.width}`, async ({ page }) => {
        await fixture.open(page, { role, path: item.path, ...viewport });
        await expectGeometry(page, viewport.width, item.variant);
      });

test("a failed team member read can be retried inside the open panel without reading the directory", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/team", state: "error:team-member" });
  await page.getByRole("button", { name: "受限合成團隊成員", exact: true }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("alert")).toBeVisible();
  const before = await page.evaluate(() => {
    const reads = (window as unknown as ScopeFixture).adminLayoutReads;
    reads.mode = "normal";
    return reads.reads.filter((read) => read === "team").length;
  });
  await panel.getByRole("button", { name: "重新載入成員詳情" }).click();
  await expect(
    panel.getByRole("heading", { name: "受限合成團隊成員", exact: true }).first(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as ScopeFixture).adminLayoutReads.reads.filter((read) => read === "team")
          .length,
    ),
  ).toBe(before);
});

test("a failed initial team directory read does not report an empty team", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team", state: "error:team" });
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("找不到團隊成員")).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as ScopeFixture).adminLayoutReads.mode = "normal"));
  await page.getByRole("button", { name: "重試", exact: true }).click();
  await expect(page.getByRole("button", { name: "受限合成團隊成員", exact: true })).toBeVisible();
});

test("team search waits for Chinese composition before reading the directory", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team" });
  await page.clock.install();
  const query = page.getByRole("textbox", { name: "搜尋成員" });
  await query.dispatchEvent("compositionstart");
  await query.fill("chan");
  await page.clock.runFor(450);
  expect(new URL(page.url()).searchParams.get("q")).toBeNull();
  const reads = () =>
    page.evaluate(
      () =>
        (window as unknown as ScopeFixture).adminLayoutReads.reads.filter((n) => n === "team")
          .length,
    );
  expect(await reads()).toBe(1);
  await query.fill("陳");
  await query.dispatchEvent("compositionend", { data: "陳" });
  await page.clock.runFor(450);
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("陳");
  await expect.poll(reads).toBe(2);
});

test("clearing team filters cancels an unsubmitted search", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team?role=agent" });
  const query = page.getByRole("textbox", { name: "搜尋成員" });
  await page.clock.install();
  await query.fill("pending");
  await page.getByRole("button", { name: "清除篩選" }).click();
  await page.clock.runFor(500);
  await expect(query).toHaveValue("");
  expect(new URL(page.url()).search).toBe("");
});

test("a failed new team search removes the previous results and can recover", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team" });
  const table = page.getByRole("region", { name: "團隊成員目錄" });
  await expect(table).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:team";
  });
  await page.getByRole("textbox", { name: "搜尋成員" }).fill("different");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(table).toHaveCount(0);
  await expect(page.getByText("顯示上次成功資料：", { exact: false })).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "empty";
  });
  await page.getByRole("button", { name: "重試", exact: true }).click();
  await expect(page.getByText("找不到團隊成員")).toBeVisible();
});

test("a late team search cannot overwrite a newer result", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team" });
  const table = page.getByRole("region", { name: "團隊成員目錄" });
  const query = page.getByRole("textbox", { name: "搜尋成員" });
  await page.evaluate(() => {
    const reads = (window as unknown as ScopeFixture).adminLayoutReads;
    reads.mode = "empty";
    reads.hold.push("team");
  });
  await query.fill("first");
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as ScopeFixture).adminLayoutReads.pendingReads.length),
    )
    .toBe(1);
  await expect(table).toHaveCount(0);
  await page.evaluate(() => {
    const reads = (window as unknown as ScopeFixture).adminLayoutReads;
    reads.hold = [];
    reads.mode = "normal";
  });
  await query.fill("second");
  await expect(table).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as ScopeFixture).adminLayoutReads.pendingReads[0].release(),
  );
  await expect(table).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe("second");
});

test("a failed next team page keeps the current filter's loaded members", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team?role=agent", state: "team-attention-next-page" });
  const table = page.getByRole("region", { name: "團隊成員目錄" });
  await expect(table).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:team";
  });
  await page.getByRole("button", { name: "載入更多成員" }).click();
  await expect(page.getByRole("alert")).toContainText("顯示上次成功資料");
  await expect(table.getByRole("button", { name: "受限合成團隊成員", exact: true })).toBeVisible();
});

test("the team role filter offers the viewer role", async ({ page }) => {
  await fixture.open(page, { path: "/admin/team" });
  await page.getByRole("combobox", { name: "角色", exact: true }).click();
  await page.getByRole("option", { name: "檢視者", exact: true }).click();
  await expect(page).toHaveURL(/role=viewer/);
});

test("manager team read never exposes staff management actions", async ({ page }) => {
  await fixture.open(page, { role: "manager", path: "/admin/team" });
  await expect(page.getByText("受限合成團隊成員", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "邀請成員", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "受限合成團隊成員", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("button", { name: /變更角色|停用帳戶|重設密碼/ })).toHaveCount(0);
});

for (const [path, target] of [
  ["/admin/leads/command-center?queue=unassigned", "/admin/leads"],
  ["/admin/leads/share-results?period=month", "/admin/leads"],
  [
    "/admin/whatsapp-settings?staffId=60000000-0000-4000-8000-000000000001&step=2",
    "/admin/whatsapp-settings",
  ],
  ["/admin/listings/A000001", "/admin/listings"],
  ["/admin/transactions/70000000-0000-4000-8000-0000000000aa", "/admin/transactions"],
])
  test(`deep link has exactly one active destination ${path}`, async ({ page }) => {
    await fixture.open(page, { path });
    const active = page.locator('aside [aria-current="page"]');
    await expect(active).toHaveCount(1);
    await expect(active).toHaveAttribute("href", target);
    const original = page.url();
    await page.locator("aside").getByRole("link", { name: "總覽", exact: true }).click();
    await page.goBack();
    await expect(page).toHaveURL(original);
    await expect(active).toHaveAttribute("href", target);
  });

for (const width of [320, 390, 1440]) {
  test(`listing share lookup failures appear once and keep management available (${width})`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin/listings", width, state: "error:share-context" });
    await expect(page.getByText("未能載入分享設定，請重新整理。")).toHaveCount(1);
    await expect(page.locator("[data-share-activation], [data-agent-share-link]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "管理", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "公開預覽", exact: true }).first()).toBeVisible();
  });

  for (const role of ["agent", "manager"]) {
    test(`listing personal share actions use the chosen profile for ${role} (${width})`, async ({
      page,
    }) => {
      await fixture.open(page, { path: "/admin/listings", role, width, state: "share-ready" });
      if (width < 1024) {
        const toggle = page.locator("[data-property-share-toggle]").first();
        await expect(page.locator("[data-agent-share-link]")).toHaveCount(0);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator("[data-agent-share-link]")).toHaveCount(1);
        await expect(
          page
            .locator("[data-property-share-panel]")
            .first()
            .getByRole("link", { name: "公開預覽", exact: true }),
        ).toBeVisible();
      }
      const share = page.locator("[data-agent-share-link]").first();
      await expect(share.getByRole("button", { name: "複製連結" })).toBeEnabled();
      await expect(share).toHaveAttribute("data-share-url-copy", /agent=alice&via=copy/);
      await expect(page.locator("[data-share-activation]")).toHaveCount(0);
      const picker = share.getByRole("combobox", { name: "選擇代理" });
      if (role === "manager") {
        await picker.click();
        await page.getByRole("option", { name: "Betty" }).click();
        await expect(share).toHaveAttribute("data-share-url-copy", /agent=betty&via=copy/);
      } else {
        await expect(picker).toHaveCount(0);
      }
      const whatsapp = share.getByRole("link", { name: "WhatsApp 分享" });
      await expect(whatsapp).toBeVisible();
      const message = new URL((await whatsapp.getAttribute("href"))!).searchParams.get("text");
      expect(message).toContain(`agent=${role === "manager" ? "betty" : "alice"}&via=whatsapp`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      if (width < 1024) {
        await page.locator("[data-property-share-toggle]").first().click();
        await expect(page.locator("[data-agent-share-link]")).toHaveCount(0);
      }
    });
  }
}

for (const width of [390, 1440]) {
  test(`Sales share inventory exposes every public listing under the signed-in profile (${width})`, async ({
    page,
  }) => {
    await fixture.open(page, {
      path: "/admin/share-listings",
      role: "agent",
      width,
      state: "share-ready",
    });
    await expect(page.getByRole("heading", { name: "分享樓盤", exact: true })).toBeVisible();
    const website = page.locator("[data-agent-website-share]");
    await expect(website).toContainText("Alice");
    await expect(website.getByRole("link", { name: "WhatsApp 分享" })).toHaveAttribute(
      "href",
      /text=.*agents%2Falice/,
    );
    await website.getByRole("button", { name: "海報 / QR", exact: true }).click();
    const posterDialog = page.locator("[data-website-poster-dialog]");
    await expect(posterDialog).toBeVisible();
    await expect(posterDialog.locator("[data-website-poster-image]")).toHaveAttribute(
      "width",
      "1080",
    );
    await expect(posterDialog.getByRole("button", { name: "下載海報 PNG" })).toBeVisible();
    await expect(posterDialog.getByRole("button", { name: "下載 QR Code" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(posterDialog).toHaveCount(0);
    await expect(page.locator("[data-share-inventory-row]")).toHaveCount(30);
    const first = page.locator("[data-share-inventory-row]").first();
    await expect(first.locator("[data-agent-share-link]")).toHaveAttribute(
      "data-share-url-copy",
      /agent=alice&via=copy/,
    );
    await expect(first.locator("[data-agent-share-link]")).toHaveAttribute(
      "data-share-url-whatsapp",
      /agent=alice&via=whatsapp/,
    );
    await expect(first.getByText("由 Alice 為你推薦", { exact: false })).toHaveCount(0);
    await page.getByLabel("負責範圍", { exact: true }).selectOption("own");
    await expect(page.locator("[data-share-inventory-row]")).toHaveCount(5);
    await page.getByLabel("影片篩選", { exact: true }).selectOption("video");
    await expect(page.locator("[data-share-inventory-row]")).toHaveCount(0);
    await expect(page.getByText("沒有吻合的公開樓盤，請調整搜尋。", { exact: true })).toBeVisible();
    await page.getByLabel("分享樓盤排序", { exact: true }).selectOption("salePriceAsc");
    await page.getByRole("button", { name: "重設篩選", exact: true }).click();
    await expect(page.getByLabel("分享樓盤排序", { exact: true })).toHaveValue("updated");
    await expect(page.locator("[data-share-inventory-row]")).toHaveCount(30);
    await page.getByRole("checkbox", { name: "選擇分享 A000001", exact: true }).check();
    await expect(page.locator("[data-admin-shortlist]")).toContainText("已選嘅 1 個公開樓盤");
    await page.getByRole("button", { name: "分享已選清單（1）", exact: true }).click();
    await expect(page.locator("[data-admin-shortlist]")).toContainText("agent=alice");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );

    await fixture.open(page, { path: "/admin/listings", role: "agent", width });
    await expect(page.getByRole("link", { name: "分享全公司公開樓盤" })).toHaveAttribute(
      "href",
      "/admin/share-listings",
    );
  });
}

type ShareTrackingFixtureState = {
  mode: "recorded" | "duplicate" | "failed" | "skipped";
  reason: string;
  calls: Array<{ kind: "staff" | "public"; input: Record<string, unknown> }>;
};

async function installShareBrowserStubs(page: Page) {
  await page.addInitScript(() => {
    const target = window as unknown as {
      __adminShareProbe: { copied: string[]; shared: number };
    };
    target.__adminShareProbe = { copied: [], shared: 0 };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          target.__adminShareProbe.copied.push(text);
        },
      },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        target.__adminShareProbe.shared += 1;
      },
    });
  });
}

function adminShareTrackingState(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __shareTrackingFixture: ShareTrackingFixtureState })
        .__shareTrackingFixture,
  );
}

test("admin share actions record staff telemetry and duplicate acknowledgement stays quiet", async ({
  page,
}) => {
  await installShareBrowserStubs(page);
  await fixture.open(page, {
    path: "/admin/share-listings",
    role: "agent",
    width: 390,
    state: "share-ready",
  });
  const website = page.locator("[data-agent-website-share]");
  await website.getByRole("button", { name: "複製個人網站連結", exact: true }).click();
  await expect.poll(async () => (await adminShareTrackingState(page)).calls.length).toBe(1);
  expect((await adminShareTrackingState(page)).calls[0]).toMatchObject({
    kind: "staff",
    input: {
      agentStaffId: "20000000-0000-4000-8000-000000000001",
      entityType: "agent_hub",
      channel: "copy",
      listingNo: null,
      itemCount: 0,
    },
  });

  await page.evaluate(() => {
    const state = (window as unknown as { __shareTrackingFixture: ShareTrackingFixtureState })
      .__shareTrackingFixture;
    state.mode = "duplicate";
    state.calls.length = 0;
  });
  await website.getByRole("button", { name: "分享", exact: true }).click();
  await expect.poll(async () => (await adminShareTrackingState(page)).calls.length).toBe(1);
  expect((await adminShareTrackingState(page)).calls[0].input).toMatchObject({
    entityType: "agent_hub",
    channel: "native",
  });
  expect(await page.getByText(/分享統計未能記錄|分享統計未啟用/).count()).toBe(0);
  const probe = await page.evaluate(
    () =>
      (window as unknown as { __adminShareProbe: { copied: string[]; shared: number } })
        .__adminShareProbe,
  );
  expect(probe.copied).toEqual(["https://earnestproperty.vercel.app/agents/alice"]);
  expect(probe.shared).toBe(1);
});

test("admin share tracking failure shows its reason without undoing the copy", async ({ page }) => {
  await installShareBrowserStubs(page);
  await fixture.open(page, {
    path: "/admin/share-listings",
    role: "agent",
    width: 390,
    state: "share-ready",
  });
  await page.evaluate(() => {
    const state = (window as unknown as { __shareTrackingFixture: ShareTrackingFixtureState })
      .__shareTrackingFixture;
    state.mode = "failed";
    state.reason = "authentication";
    state.calls.length = 0;
  });
  await page
    .locator("[data-agent-website-share]")
    .getByRole("button", { name: "複製個人網站連結", exact: true })
    .click();
  await expect(
    page.getByText("分享已完成，但分享統計未能記錄：登入狀態已失效。", { exact: true }),
  ).toBeVisible();
  expect((await adminShareTrackingState(page)).calls).toHaveLength(1);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __adminShareProbe: { copied: string[] } }).__adminShareProbe.copied,
    ),
  ).toEqual(["https://earnestproperty.vercel.app/agents/alice"]);
});

for (const role of ["admin", "manager"]) {
  test(`customer work navigation links the list, supervisor priority and WhatsApp (${role})`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin/leads", role });
    const work = page.getByRole("navigation", { name: "客戶工作入口" });
    await expect(work.getByRole("link")).toHaveText([
      "查詢名單",
      "主管優先跟進",
      "分享成效",
      "WhatsApp 對話",
    ]);
    await expect(work.locator('[aria-current="page"]')).toHaveText(["查詢名單"]);
    await expect(page.locator("[data-admin-header]")).toContainText(
      "查詢名單：搜尋、更新階段、指派代理及查看客戶跟進紀錄。",
    );
    await work.getByRole("link", { name: "主管優先跟進", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/leads\/command-center$/);
    await expect(work.locator('[aria-current="page"]')).toHaveText(["主管優先跟進"]);
    await expect(page.getByRole("heading", { level: 1, name: "跟進工作台" })).toBeVisible();
    await expect(page.locator("[data-admin-header]")).toContainText("主管優先跟進：");
    await work.getByRole("link", { name: "分享成效", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/leads\/share-results$/);
    await expect(work.locator('[aria-current="page"]')).toHaveText(["分享成效"]);
    await expect(page.getByRole("heading", { level: 1, name: "分享成效" })).toBeVisible();
    await work.getByRole("link", { name: "WhatsApp 對話", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/whatsapp$/);
    await expect(work.locator('[aria-current="page"]')).toHaveText(["WhatsApp 對話"]);
    await expect(page.getByRole("heading", { level: 1, name: "WhatsApp 收件匣" })).toBeVisible();
    await expect(page.locator("[data-admin-header]")).toContainText(
      "專注處理 WhatsApp 訊息、回覆及發送狀態",
    );
  });
}

test("agent customer work navigation omits the supervisor board", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads", role: "agent" });
  const work = page.getByRole("navigation", { name: "客戶工作入口" });
  await expect(work.getByRole("link")).toHaveText(["查詢名單", "WhatsApp 對話"]);
  await expect(work.getByRole("link", { name: "主管優先跟進", exact: true })).toHaveCount(0);
  await work.getByRole("link", { name: "WhatsApp 對話", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/whatsapp$/);
  await expect(work.getByRole("link")).toHaveText(["查詢名單", "WhatsApp 對話"]);
  await expect(work.locator('[aria-current="page"]')).toHaveText(["WhatsApp 對話"]);
});

test("mobile customer workflow links fit and keep 44px touch targets", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads", role: "manager", width: 390 });
  const work = page.getByRole("navigation", { name: "客戶工作入口" });
  const links = work.getByRole("link");
  await expect(links).toHaveCount(4);
  const positions = await links.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  );
  expect(positions[0]).toEqual(positions[1]);
  expect(positions[2]).toEqual(positions[3]);
  expect(positions[2]).toBeGreaterThan(positions[0]);
  for (const link of await links.all()) {
    await expect(link).toBeVisible();
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});

test("share results periods and cell links reproduce the matching list after reload", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads/share-results", role: "manager", width: 320 });
  const periods = page.getByRole("group", { name: "成效期間" });
  await expect(periods.getByRole("button")).toHaveText(["本週", "本月", "累計"]);
  await expect(periods.getByRole("button", { pressed: true })).toHaveText("本週");
  for (const button of await periods.getByRole("button").all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const system = page.getByRole("table", { name: "本週分享成效" });
  await expect(system.getByRole("columnheader")).toHaveText([
    "同事",
    "分享查詢",
    "已約睇樓",
    "已成交",
  ]);
  await expect(system.getByRole("rowheader")).toHaveText(["合成同事甲", "直接查詢"]);
  await expect(page.getByRole("link", { name: "合成同事甲 已成交 0" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await periods.getByRole("button", { name: "累計" }).click();
  await expect(page).toHaveURL(/period=all/);
  await expect(page.getByRole("link", { name: "合成同事甲 分享查詢 3" })).toBeVisible();
  await periods.getByRole("button", { name: "本月" }).click();
  await expect(page).toHaveURL(/period=month/);
  await page.reload();
  await expect(periods.getByRole("button", { pressed: true })).toHaveText("本月");
  await page.getByRole("link", { name: "合成同事甲 已約睇樓 1" }).click();
  await expect(page).toHaveURL(/\/admin\/leads\?/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    share: "20000000-0000-4000-8000-000000000001",
    outcome: "viewing",
    period: "month",
  });
  await page.reload();
  await expect(page.getByText(/合成同事甲 · 已約睇樓 · 本月/)).toBeVisible();
  await expect(page.getByText(/共 1 筆/)).toBeVisible();
  await page.getByRole("button", { name: "清除分享成效篩選" }).click();
  await expect(page).toHaveURL(/\/admin\/leads$/);
  await expect(page.getByText(/共 7 筆/)).toBeVisible();
});

test("private enquiry board separates self-reported outcomes and retains the recorder on reload", async ({
  page,
}) => {
  await fixture.open(page, {
    path: "/admin/leads/share-results?period=month",
    role: "manager",
    width: 320,
  });
  await expect(page.getByRole("heading", { name: /系統驗證分享/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /私人查詢.*手動記錄/ })).toBeVisible();
  const usage = page.getByRole("region", { name: "私人查詢使用情況（試行指標）", exact: true });
  await expect(usage).toBeVisible();
  await expect(usage).toContainText("不能推算未記錄查詢或個人表現");
  expect(
    await usage
      .locator("dl > div")
      .evaluateAll((items) =>
        Object.fromEntries(
          items.map((item) => [
            item.querySelector("dt")?.textContent?.trim(),
            item.querySelector("dd")?.textContent?.trim(),
          ]),
        ),
      ),
  ).toEqual({
    "期內活躍記錄 Sales": "1",
    私人查詢已安排下一步: "50%",
    目前逾期私人跟進: "0",
  });
  await expect(usage.getByText("1 / 2 宗", { exact: true })).toBeVisible();
  const reported = page.getByRole("table", { name: "本月私人查詢" });
  await expect(reported.getByRole("columnheader")).toHaveText([
    "記錄人",
    "私人查詢",
    "已約睇樓",
    "已成交",
  ]);
  await expect(reported.getByRole("rowheader")).toHaveText(["合成同事甲"]);
  await expect(reported.getByRole("link")).toHaveText(["2", "1", "1"]);
  await reported.getByRole("link", { name: /已成交/ }).click();
  await expect(page).toHaveURL(/privateRecorder=/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    privateRecorder: "20000000-0000-4000-8000-000000000001",
    outcome: "won",
    period: "month",
  });
  await page.reload();
  await expect(page.getByText(/合成同事甲 · 私人查詢 · 已成交 · 本月/)).toBeVisible();
  await expect(page.getByText(/共 1 筆/)).toBeVisible();
  await page.getByRole("button", { name: "清除分享成效篩選" }).click();
  await expect(page).toHaveURL(/\/admin\/leads$/);
});

test("share results clears stale totals after a failed refresh and allows retry", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/leads/share-results" });
  const refresh = page.getByRole("button", { name: "重新整理", exact: true });
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:share-results";
  });
  await refresh.click();
  await expect(page.locator("[data-admin-body]")).toContainText(/失敗|未能/);
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await refresh.click();
  await expect(page.getByRole("rowheader")).toHaveText(["合成同事甲", "直接查詢", "合成同事甲"]);
});

test("share results empty period still links to zero direct wins", async ({ page }) => {
  await fixture.open(page, { path: "/admin/leads/share-results", state: "empty" });
  await expect(page.getByText("暫無私人查詢紀錄。")).toBeVisible();
  await expect(page.getByRole("rowheader")).toHaveText(["直接查詢"]);
  await page.getByRole("link", { name: "直接查詢 已成交 0" }).click();
  await expect(page).toHaveURL(/\/admin\/leads\?/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    share: "direct",
    outcome: "won",
    period: "week",
  });
  await expect(page.getByText(/直接查詢 · 已成交 · 本週/)).toBeVisible();
});

test("share results agent direct access cannot load the board", async ({ page }) => {
  await fixture.open(page, {
    path: "/admin/leads/share-results",
    role: "agent",
    state: "hold:share-results",
  });
  await expect(page.locator("[data-admin-body]")).toContainText("目前沒有此頁的存取權限");
  expect(
    await page.evaluate(() => (window as unknown as ScopeFixture).adminLayoutReads.reads),
  ).not.toContain("share-results");
});

test("supervisor adoption board separates metrics and filters Sales as coaching prompts", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/share-adoption", role: "manager", width: 390 });
  await expect(page.getByRole("heading", { name: "主管採用板", exact: true })).toBeVisible();
  const board = page.locator("[data-share-adoption]");
  await expect(board).toContainText("唔係個人排名");
  await expect(board).toContainText("已開通公開頁 2 · 未設定 1");
  await expect(board).toContainText("有同事代分享 1 位");
  await expect(board).toContainText("80%");
  await expect(board).toContainText("4 / 5 宗");
  const table = page.getByRole("table");
  const rowHeaders = table.locator("tbody th");
  await expect(rowHeaders).toHaveCount(3);
  await expect(rowHeaders.nth(0)).toContainText("合成同事甲");
  await expect(rowHeaders.nth(0)).toContainText("已開通");
  await expect(rowHeaders.nth(1)).toContainText("合成同事乙");
  await expect(rowHeaders.nth(1)).toContainText("未設定公開頁");
  await expect(rowHeaders.nth(1)).toContainText("新加入");
  await expect(rowHeaders.nth(2)).toContainText("合成同事丙");
  await expect(rowHeaders.nth(0).getByRole("link", { name: "合成同事甲" })).toHaveAttribute(
    "href",
    "/admin/agents/20000000-0000-4000-8000-000000000001",
  );
  const rowA = table.locator("tbody tr").filter({ hasText: "合成同事甲" });
  const cells = await rowA
    .locator("td")
    .evaluateAll((items) =>
      items.map((item) => (item.textContent ?? "").replace(/\s+/g, " ").trim()),
    );
  expect(cells.slice(0, 9)).toEqual(["4", "1", "7", "2", "1", "3", "1", "0", "3"]);
  expect(cells[9]).toContain("100%");
  expect(cells[9]).toContain("3 / 3");
  expect(cells[10]).toBe("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );

  const filters = page.getByRole("group", { name: "跟進篩選", exact: true });
  await expect(filters.getByRole("button", { name: "全部", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await filters.getByRole("button", { name: "未設定公開頁", exact: true }).click();
  await expect(rowHeaders).toHaveCount(1);
  await expect(rowHeaders.first()).toContainText("合成同事乙");
  await filters.getByRole("button", { name: "私人查詢未排下一步", exact: true }).click();
  await expect(rowHeaders).toHaveCount(1);
  await expect(rowHeaders.first()).toContainText("合成同事丙");
  await filters.getByRole("button", { name: "逾期私人跟進", exact: true }).click();
  await expect(rowHeaders).toHaveCount(1);
  await expect(rowHeaders.first()).toContainText("合成同事丙");
  await filters.getByRole("button", { name: "期內未見系統紀錄", exact: true }).click();
  await expect(rowHeaders).toHaveCount(1);
  await expect(rowHeaders.first()).toContainText("合成同事乙");
  await filters.getByRole("button", { name: "全部", exact: true }).click();
  const search = page.getByLabel("搜尋 Sales", { exact: true });
  await search.fill("冇呢位同事");
  await expect(table).toContainText("冇符合篩選嘅 Sales。");
  await search.fill("synthetic-gamma");
  await expect(rowHeaders).toHaveCount(1);
  await expect(rowHeaders.first()).toContainText("合成同事丙");
  await search.fill("");
  await expect(rowHeaders).toHaveCount(3);
});

test("adoption board updates its date range and clears stale rows after a failed refresh", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/share-adoption", role: "manager" });
  await page.getByLabel("開始日期", { exact: true }).fill("2026-10-01");
  await page.getByLabel("結束日期", { exact: true }).fill("2026-10-15");
  await page.getByRole("button", { name: "更新日期", exact: true }).click();
  await expect(page).toHaveURL(/start=2026-10-01/);
  await expect(page).toHaveURL(/end=2026-10-15/);
  await expect(page.locator("[data-share-adoption]")).toContainText("2026-10-01 至 2026-10-15");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as ScopeFixture).adminLayoutReads.lastShareAdoptionRange,
      ),
    )
    .toEqual({ start: "2026-10-01", end: "2026-10-15" });

  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "error:share-adoption";
  });
  await page.getByRole("button", { name: "重新整理", exact: true }).click();
  await expect(page.locator("[data-admin-body]")).toContainText(/失敗|未能/);
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as ScopeFixture).adminLayoutReads.mode = "normal";
  });
  await page.getByRole("button", { name: "重新整理", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
});

test("adoption board agent direct access cannot load", async ({ page }) => {
  await fixture.open(page, {
    path: "/admin/share-adoption",
    role: "agent",
    state: "hold:share-adoption",
  });
  await expect(page.locator("[data-admin-body]")).toContainText("目前沒有此頁的存取權限");
  expect(
    await page.evaluate(() => (window as unknown as ScopeFixture).adminLayoutReads.reads),
  ).not.toContain("share-adoption");
});

test("manager entry points link to the adoption board while agents do not see it", async ({
  page,
}) => {
  for (const path of ["/admin", "/admin/analytics", "/admin/leads/share-results"]) {
    await fixture.open(page, { path, role: "manager" });
    await expect(page.getByRole("link", { name: "主管採用板", exact: true })).toHaveAttribute(
      "href",
      "/admin/share-adoption",
    );
  }
  await fixture.open(page, { path: "/admin", role: "agent" });
  await expect(page.getByRole("link", { name: "主管採用板", exact: true })).toHaveCount(0);
});

test("mobile navigation has a 44px touch target", async ({ page }) => {
  await fixture.open(page, { width: 390 });
  const trigger = page.getByRole("button", { name: "開啟後台選單" });
  const box = await trigger.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

for (const width of [320, 390, 768]) {
  test(`mobile lead search and customer details fit without horizontal scrolling (${width})`, async ({
    page,
  }) => {
    await fixture.open(page, { path: "/admin/leads", width });
    const search = page.getByRole("textbox", { name: "搜尋客戶查詢" });
    const stage = page.getByRole("combobox", { name: "階段", exact: true });
    const table = page.getByRole("region", { name: "客戶查詢列表" });
    await expect(table).toBeVisible();
    const field = (await search.boundingBox())!;
    const filter = (await stage.boundingBox())!;
    expect(field.width).toBeGreaterThanOrEqual(224);
    expect(field.y + field.height <= filter.y || field.x + field.width <= filter.x).toBe(true);
    if (width < 640) {
      const fields = (await page.locator(".admin-toolbar-fields").boundingBox())!;
      expect(field.width).toBeCloseTo(fields.width, 0);
    }
    const row = table.locator("tbody tr").first();
    await expect(row.getByText("負責代理：合成同事甲")).toBeVisible();
    await expect(row.getByText("網站", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(row.getByText("已聯絡", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(row.getByText("未有推廣同意").filter({ visible: true })).toHaveCount(1);
    expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await row.getByRole("checkbox").check();
    await expect(page.getByText("已選 1 筆客戶查詢")).toBeVisible();
    await row.getByRole("button", { name: "每日工作合成查詢0" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

for (const [path, label] of [
  ["/admin/transactions", "成交列表"],
  ["/admin/estates", "屋苑清單"],
  ["/admin/blasts", "推廣活動清單"],
  ["/admin/share-adoption", "主管採用板 Sales 列表"],
])
  test(`named table scroll region reaches the last column ${path}`, async ({ page }) => {
    await fixture.open(page, { path, width: 390 });
    const region = page.getByRole("region", { name: label, exact: true });
    await expect(region).toBeVisible();
    await region.focus();
    await expect(region).toBeFocused();
    expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await region.press("ArrowRight");
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await region.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    const last = region.locator("tbody tr").first().locator("td").last();
    const cell = await last.boundingBox(),
      box = await region.boundingBox();
    expect(cell!.x + cell!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });

for (const [tab, action] of [
  ["屋苑 SEO", "新增屋苑"],
  ["文章編輯", "新增文章"],
  ["YouTube影片", "新增影片"],
  ["FAQ 編輯", "新增 FAQ"],
])
  test(`CMS ${tab} keeps one reachable primary editor action`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/cms", width: 390 });
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const button = page.getByRole("button", { name: action, exact: true });
    await expect(button).toHaveCount(1);
    await button.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const cancel = dialog.getByRole("button", { name: /取消|關閉/, exact: true }).first();
    await cancel.scrollIntoViewIfNeeded();
    await expect(cancel).toBeInViewport();
    await cancel.click();
    await expect(dialog).not.toBeVisible();
  });

for (const item of routeCases)
  test(`error state ${item.path}`, async ({ page }) => {
    await fixture.open(page, {
      path: item.path,
      role: (item.roles as readonly string[]).includes("admin") ? "admin" : item.roles[0],
      width: 390,
      state: "error",
    });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { adminLayoutReads: { failures: string[] } }).adminLayoutReads
              .failures.length,
        ),
      )
      .toBeGreaterThan(0);
    await expect(page.locator("[data-admin-body]")).toContainText(/失敗|未能|重試|錯誤|讀取/);
    await expectGeometry(page, 390, item.variant);
  });
for (const path of [
  "/admin",
  "/admin/leads",
  "/admin/leads/command-center",
  "/admin/leads/share-results",
  "/admin/share-adoption",
  "/admin/whatsapp",
  "/admin/listings",
  "/admin/transactions",
  "/admin/blasts",
  "/admin/cms",
  "/admin/estates",
  "/admin/segments",
  "/admin/team",
  "/admin/agents",
])
  test(`empty state ${path}`, async ({ page }) => {
    await fixture.open(page, { path, width: 390, state: "empty" });
    await expectGeometry(page, 390, path === "/admin/whatsapp" ? "wide" : "standard");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { adminLayoutReads: { failures: string[] } }).adminLayoutReads
            .failures,
      ),
    ).toEqual([]);
    await expect(page.locator("[data-admin-body]")).toContainText(/未有|沒有|找不到|0|建立|新增/);
  });
for (const [path, label, value] of [
  ["/admin/listings/new", "標題 *", "保留中的樓盤標題"],
  ["/admin/transactions/new", "成交金額", "8800000"],
  ["/admin/estates/new", "中文名", "保留中的屋苑名稱"],
])
  test(`read retry preserves editor draft ${path}`, async ({ page }) => {
    await fixture.open(page, { path, width: 390, state: "error" });
    const field = path.includes("transactions")
      ? page.locator('input[name="price"]')
      : page.getByLabel(label, { exact: true });
    await field.fill(value);
    await expect(page.getByRole("alert").filter({ hasText: "未能載入" }).first()).toBeVisible();
    await page.evaluate(
      () =>
        ((window as unknown as { adminLayoutReads: { mode: string } }).adminLayoutReads.mode =
          "normal"),
    );
    await page.getByRole("button", { name: "重新載入選項", exact: true }).click();
    await expect(page.getByRole("button", { name: "重新載入選項", exact: true })).toHaveCount(0);
    await expect(field).toHaveValue(value);
  });

for (const [path, retry] of [
  ["/admin/estates/70000000-0000-4000-8000-000000000001", "重新載入屋苑"],
  ["/admin/agents/new", "重新載入編輯權限"],
  ["/admin/agents/20000000-0000-4000-8000-000000000001", "重新載入編輯權限"],
])
  test(`editor read failure recovers without a false missing-record state ${path}`, async ({
    page,
  }) => {
    await fixture.open(page, { path, width: 390, state: "error" });
    await expect(page.locator("[data-admin-body]")).not.toContainText(
      /找不到代理資料|找不到此屋苑資料/,
    );
    await page.getByRole("button", { name: retry, exact: true }).click();
    await expect(page.getByRole("button", { name: retry, exact: true })).toBeEnabled();
    await page.evaluate(
      () =>
        ((window as unknown as { adminLayoutReads: { mode: string } }).adminLayoutReads.mode =
          "normal"),
    );
    await page.getByRole("button", { name: retry, exact: true }).click();
    await expect(page.locator("[data-admin-body] form").first()).toBeVisible();
    await expect(page.getByRole("button", { name: retry, exact: true })).toHaveCount(0);
  });
for (const role of ["agent", "viewer"])
  test(`operations omits unauthorized service health ${role}`, async ({ page }) => {
    await fixture.open(page, { path: "/admin/operations", role, state: "empty" });
    await expect(page.getByRole("region", { name: "WhatsApp 服務健康" })).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { adminLayoutReads: { reads: string[] } }).adminLayoutReads.reads,
      ),
    ).not.toContain("fetchWhatsappServiceHealth");
  });

test("WhatsApp service health shows actionable status while technical details stay folded", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/operations", role: "manager", width: 390 });
  const card = page.getByRole("region", { name: "WhatsApp 服務健康" });
  await expect(card).toBeVisible();
  await expect(card.getByText("自動回覆政策尚未獲批准；請管理員批核後再啟用。")).toBeVisible();
  await expect(card.locator("p", { hasText: "全站自動回覆：" })).toContainText(
    "未生效（全站自動回覆開關未開啟）",
  );
  await expect(card.getByText("客戶來訊：待核實（未確認接收）")).toBeVisible();
  await expect(
    card.getByText("未知發送／分派先核對供應商證據，不直接重試；供應商接受不等於手機送達。"),
  ).toBeVisible();
  expect(await card.innerText()).not.toContain("SERVICE_POLICY_UNAPPROVED");
  expect(await card.innerText()).not.toContain("untracked");
  const technical = card.locator("details[data-wa-service-details]");
  await expect(technical).not.toHaveAttribute("open", "");
  await expect(technical.getByText(/簽名 webhook/)).toBeHidden();
  await technical.locator("summary").click();
  await expect(technical.getByText(/簽名 webhook/)).toBeVisible();
  await expect(technical.getByText(/untracked/)).toBeVisible();
  await expect(
    card.getByText("未知發送／分派先核對供應商證據，不直接重試；供應商接受不等於手機送達。"),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});

test("channel settings shows the same effective automation status as operations", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/whatsapp-settings", role: "admin" });
  const section = page.getByRole("region", { name: "WhatsApp 頻道" });
  await expect(section.locator("p", { hasText: "全站自動回覆：" })).toContainText(
    "未生效（全站自動回覆開關未開啟）",
  );
  const channel = section.getByRole("listitem").first();
  await expect(channel).toContainText("Synthetic 1");
  await expect(channel).toContainText(/此頻道自動回覆設定：\s*開/);
  await expect(channel.locator("p", { hasText: "實際生效狀態：" })).toContainText(
    "未生效（全站自動回覆開關未開啟）",
  );
  await expect(
    channel.getByRole("button", { name: "關閉此頻道自動回覆", exact: true }),
  ).toBeVisible();
});

test("WhatsApp settings tabs are URL-backed and preserve legacy staff deep links", async ({
  page,
}) => {
  await fixture.open(page, { path: "/admin/whatsapp-settings", role: "admin" });
  const tabs = page.getByRole("tablist", { name: "WhatsApp 接收設定分頁", exact: true });
  await expect(tabs.getByRole("tab")).toHaveCount(5);
  const channelsTab = page.getByRole("tab", { name: "頻道與電話卡", exact: true });
  await expect(channelsTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "WhatsApp 頻道", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "查詢 WhatsApp 通知", exact: true })).toHaveCount(
    0,
  );

  const notificationsTab = page.getByRole("tab", { name: "新查詢通知", exact: true });
  await notificationsTab.focus();
  await page.keyboard.press("Enter");
  await expect(notificationsTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/admin\/whatsapp-settings\?tab=notifications$/);
  await expect(page.getByRole("region", { name: "查詢 WhatsApp 通知", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "WhatsApp 頻道", exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("tab", { name: "新查詢通知", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("region", { name: "查詢 WhatsApp 通知", exact: true })).toBeVisible();

  await fixture.open(page, {
    path: "/admin/whatsapp-settings?staffId=60000000-0000-4000-8000-000000000001&step=2",
    role: "admin",
  });
  await expect(page.getByRole("tab", { name: "同事接收", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("heading", { name: "同事接收設定", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "服務政策", exact: true }).click();
  await expect(page).toHaveURL(/tab=policy/);
  await expect(page).toHaveURL(/staffId=60000000-0000-4000-8000-000000000001/);
  await expect(page.getByRole("region", { name: "服務政策及模擬器", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "同事接收設定", exact: true })).toBeVisible();
});

const reviewedPaths = routeCases.filter(
  ({ route }) =>
    /^\/admin\/(agents|estates|transactions|cms|segments)(\/|$)/.test(route) ||
    route.endsWith("command-center") ||
    route.endsWith("share-results") ||
    route.endsWith("share-adoption"),
);
for (const item of reviewedPaths)
  test(`SEC review viewer downgrade unmounts the private workspace ${item.path}`, async ({
    page,
  }) => {
    await fixture.open(page, { path: item.path });
    await changeScope(page, "viewer");
    await expect(page.locator("[data-admin-body]").getByRole("status")).toHaveText(
      "目前沒有此頁的存取權限，請從後台選單選擇可用工作。",
    );
    await expect(
      page.locator("[data-admin-body] table, [data-admin-body] input, [data-admin-body] textarea"),
    ).toHaveCount(0);
    await expect(page.locator("[data-admin-body] form")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

for (const [path, selector, value] of [
  ["/admin/agents/new", "#name_zh", "另一員工不可見的草稿"],
  ["/admin/agents/20000000-0000-4000-8000-000000000001", "#name_zh", "另一員工不可見的草稿"],
  ["/admin/estates/new", "#name_zh", "另一員工不可見的草稿"],
  ["/admin/estates/70000000-0000-4000-8000-000000000001", "#name_zh", "另一員工不可見的草稿"],
  ["/admin/transactions/70000000-0000-4000-8000-0000000000aa", 'input[name="price"]', "8823456"],
])
  test(`SEC review unchanged identity keeps draft and rebind resets ${path}`, async ({ page }) => {
    await fixture.open(page, { path });
    const field = page.locator(selector);
    await expect(field).toBeVisible();
    const initial = await field.inputValue();
    await field.fill(value);
    await changeScope(page, "admin");
    await expect(field).toHaveValue(value);
    await changeScope(page, "admin", "staff-b");
    await expect(field).toHaveValue(initial);
  });

for (const path of ["/admin/agents/new", "/admin/agents/20000000-0000-4000-8000-000000000001"])
  test(`SEC review agent editor refreshes the server capability ${path}`, async ({ page }) => {
    await fixture.open(page, { path });
    await expect(page.getByLabel("Neon Auth 使用者 ID", { exact: true })).toBeVisible();
    await changeScope(page, "manager");
    await expect(page.getByLabel("中文名稱", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Neon Auth 使用者 ID", { exact: true })).toHaveCount(0);
    await changeScope(page, "admin");
    await expect(page.getByLabel("Neon Auth 使用者 ID", { exact: true })).toBeVisible();
  });

for (const [path, readName, privateText] of [
  ["/admin/leads/command-center", "command-center", "合成跟進客戶"],
  ["/admin/leads/share-results", "share-results", "合成同事甲"],
  ["/admin/share-adoption", "share-adoption", "合成同事甲"],
  ["/admin/cms", "page", "合成屋苑"],
  ["/admin/agents", "agent-profiles", "合成代理甲"],
  ["/admin/estates", "page", "合成屋苑"],
  ["/admin/segments", "segments", "合成客戶分群"],
  ["/admin/transactions", "transactions", "合成屋苑"],
  ["/admin/agents/20000000-0000-4000-8000-000000000001", "agent-profile", "合成代理甲"],
  ["/admin/estates/70000000-0000-4000-8000-000000000001", "fetchAdminCmsEditor", "合成屋苑"],
  ["/admin/transactions/70000000-0000-4000-8000-0000000000aa", "transaction", "合成屋苑"],
])
  test(`SEC review delayed ${readName} cannot repopulate a rebound workspace ${path}`, async ({
    page,
  }) => {
    await fixture.open(page, { path, state: `hold:${readName}` });
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as ScopeFixture).adminLayoutReads.pendingReads.length,
        ),
      )
      .toBeGreaterThan(0);
    await page.evaluate((readName) => {
      const reads = (window as unknown as ScopeFixture).adminLayoutReads;
      reads.hold = [];
      reads.mode = `error:${readName}`;
    }, readName);
    await changeScope(page, "admin", "staff-b");
    await expect(page.locator("[data-admin-body]")).toContainText(/失敗|未能/);
    await page.evaluate(() =>
      (window as unknown as ScopeFixture).adminLayoutReads.pendingReads
        .slice()
        .forEach((read) => read.release()),
    );
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as ScopeFixture).adminLayoutReads.pendingReads.length,
        ),
      )
      .toBe(0);
    await expect(page.locator("[data-admin-body]")).not.toContainText(privateText);
    if (/\/[^/]+\/[\da-f-]{36}$/.test(path))
      await expect(page.locator("[data-admin-body] form")).toHaveCount(0);
  });
