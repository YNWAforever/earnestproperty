import { describe, expect, mock, test } from "bun:test";
import { load } from "cheerio";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  summarizeShareAdoptionRows,
  type ShareAdoptionBoardData,
  type ShareAdoptionRow,
} from "@/lib/analytics/share-adoption";

mock.module("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    className,
  }: {
    to: string;
    params?: Record<string, string>;
    children?: ReactNode;
    className?: string;
  }) => {
    const href = params
      ? Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to)
      : to;
    return createElement("a", { href, className }, children);
  },
}));

const { ShareAdoptionBoard } = await import("./ShareAdoptionBoard");

const SALES_A = "11111111-1111-4111-8111-111111111111";
const SALES_B = "22222222-2222-4222-8222-222222222222";

function rows(): ShareAdoptionRow[] {
  return [
    {
      staffId: SALES_A,
      name: "合成甲",
      publicSlug: "alpha",
      publicPageReady: true,
      newJoiner: false,
      selfShareActions: 4,
      assistedShareActions: 1,
      sessionOpens: 7,
      whatsappClicks: 2,
      phoneClicks: 1,
      verifiedShareEnquiries: 3,
      verifiedViewings: 1,
      verifiedClosedWon: 0,
      privateEnquiries: 2,
      privateWithNextStep: 1,
      overduePrivateFollowUps: 0,
    },
    {
      staffId: SALES_B,
      name: "合成乙",
      publicSlug: null,
      publicPageReady: false,
      newJoiner: true,
      selfShareActions: 0,
      assistedShareActions: 0,
      sessionOpens: 0,
      whatsappClicks: 0,
      phoneClicks: 0,
      verifiedShareEnquiries: 0,
      verifiedViewings: 0,
      verifiedClosedWon: 0,
      privateEnquiries: 0,
      privateWithNextStep: 0,
      overduePrivateFollowUps: 0,
    },
  ];
}

function board(overrides: Partial<ShareAdoptionBoardData> = {}): ShareAdoptionBoardData {
  const shareEventsAvailable = overrides.shareEventsAvailable ?? true;
  const referralEventsAvailable = overrides.referralEventsAvailable ?? true;
  const boardRows = overrides.rows ?? rows();
  return {
    range: { start: "2026-12-01", end: "2026-12-15" },
    generatedAt: "2026-12-15T01:00:00.000Z",
    shareEventsAvailable,
    referralEventsAvailable,
    rows: boardRows,
    summary: summarizeShareAdoptionRows(boardRows, {
      shareEventsAvailable,
      referralEventsAvailable,
    }),
    ...overrides,
  };
}

function render(value: ShareAdoptionBoardData) {
  return load(renderToStaticMarkup(createElement(ShareAdoptionBoard, { data: value })));
}

describe("ShareAdoptionBoard", () => {
  test("renders separate coverage, observed signals, verified results and private self-reports", () => {
    const $ = render(board());
    expect($("[data-share-adoption]")).toHaveLength(1);
    expect($("body").text()).toContain("2026-12-01 至 2026-12-15");
    expect($("body").text()).toContain("唔係個人排名");
    expect($("h2").text()).toContain("團隊覆蓋及系統觀察");
    expect($("h2").text()).toContain("系統驗證分享");
    expect($("h2").text()).toContain("私人查詢（Sales 自報）");
    expect($("body").text()).toContain("未設定 1");
    expect($("body").text()).toContain("有同事代分享 1 位");
    expect($("body").text()).toContain("50%");
    expect($("body").text()).toContain("1 / 2 宗");
    expect($("body").text()).toContain("不能推算未記錄查詢或個人表現");

    const table = $("table");
    expect(table).toHaveLength(1);
    expect($("[role='region'][aria-label='主管採用板 Sales 列表']")).toHaveLength(1);
    expect(table.find("thead").text()).toContain("系統觀察");
    expect(table.find("thead").text()).toContain("系統驗證分享");
    expect(table.find("thead").text()).toContain("私人查詢（自報）");
    const headers = table.find("tbody th");
    expect(headers).toHaveLength(2);
    expect(headers.eq(0).text()).toContain("合成甲");
    expect(headers.eq(0).text()).toContain("已開通");
    expect(headers.eq(1).text()).toContain("合成乙");
    expect(headers.eq(1).text()).toContain("未設定公開頁");
    expect(headers.eq(1).text()).toContain("新加入");
    expect(headers.eq(0).find("a").attr("href")).toBe(`/admin/agents/${SALES_A}`);

    const firstRowCells = table
      .find("tbody tr")
      .eq(0)
      .find("td")
      .map((_, cell) => $(cell).text())
      .get();
    expect(firstRowCells).toEqual(["4", "1", "7", "2", "1", "3", "1", "0", "2", "50%1 / 2", "0"]);
  });

  test("marks unavailable telemetry with dashes instead of false zero adoption", () => {
    const $ = render(
      board({
        shareEventsAvailable: false,
        referralEventsAvailable: false,
        rows: rows().map((row) => ({
          ...row,
          selfShareActions: null,
          assistedShareActions: null,
          sessionOpens: null,
          whatsappClicks: null,
          phoneClicks: null,
        })),
      }),
    );
    expect($("[role='status']").text()).toContain("部分互動統計未可用");
    expect($("[role='status']").text()).toContain("不代表零");
    expect($("body").text()).toContain("分享動作統計未可用");
    const noActivity = $("button").filter((_, button) => $(button).text() === "期內未見系統紀錄");
    expect(noActivity).toHaveLength(1);
    expect(noActivity.is("[disabled]")).toBe(true);
    const cells = $("table tbody tr")
      .eq(0)
      .find("td")
      .map((_, cell) => $(cell).text())
      .get();
    expect(cells.slice(0, 5)).toEqual(["—", "—", "—", "—", "—"]);
    expect(cells.slice(5, 8)).toEqual(["3", "1", "0"]);
  });

  test("shows an explicit empty roster state and no table", () => {
    const $ = render(board({ rows: [] }));
    expect($("body").text()).toContain("目前沒有在職 Sales 帳戶。");
    expect($("table")).toHaveLength(0);
  });
});
