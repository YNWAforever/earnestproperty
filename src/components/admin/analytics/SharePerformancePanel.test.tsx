import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ShareAnalyticsReport } from "@/lib/analytics/share-events";
import { SharePerformancePanel } from "./SharePerformancePanel";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";

function report(overrides: Partial<ShareAnalyticsReport> = {}): ShareAnalyticsReport {
  return {
    range: { start: "2026-12-01", end: "2026-12-16" },
    shareEventsAvailable: true,
    referralEventsAvailable: true,
    channels: [
      { channel: "hub", inquiries: 2, leads: 1 },
      { channel: "unknown", inquiries: 1, leads: 0 },
    ],
    agents: [
      {
        agentId: AGENT_ID,
        agentName: "夏安迪",
        linkOpens: 5,
        whatsappClicks: 2,
        phoneClicks: 1,
        totalShares: 6,
        listingShares: 3,
        shortlistShares: 2,
        hubShares: 1,
        copyShares: 2,
        whatsappShares: 2,
        nativeShares: 1,
        posterShares: 1,
        printShares: 0,
        qrShares: 0,
        inquiries: 2,
        leads: 1,
      },
    ],
    summary: {
      linkOpens: 5,
      whatsappClicks: 2,
      phoneClicks: 1,
      totalShares: 6,
      listingShares: 3,
      shortlistShares: 2,
      hubShares: 1,
      copyShares: 2,
      whatsappShares: 2,
      nativeShares: 1,
      posterShares: 1,
      printShares: 0,
      qrShares: 0,
      inquiries: 2,
      leads: 1,
    },
    ...overrides,
  };
}

describe("SharePerformancePanel", () => {
  test("renders share totals, channels and attributed outcomes", () => {
    const $ = load(
      renderToStaticMarkup(createElement(SharePerformancePanel, { report: report() })),
    );
    expect($("[data-share-analytics]")).toHaveLength(1);
    expect($("table").text()).toContain("夏安迪");
    expect($("table").text()).toContain("6");
    expect($("table").text()).toContain("2");
    expect($("body").text()).toContain("分享動作總數");
    expect($("body").text()).toContain("分享歸因查詢紀錄");
    expect($("body").text()).toContain("工作階段開啟");
    expect($("body").text()).toContain("瀏覽器工作階段估算");
    expect($("body").text()).toContain("推薦 WhatsApp 點擊");
    expect($("body").text()).toContain("推薦電話點擊");
  });

  test("pre-migration state marks share counts unavailable instead of zero", () => {
    const $ = load(
      renderToStaticMarkup(
        createElement(SharePerformancePanel, {
          report: report({
            shareEventsAvailable: false,
            channels: [
              { channel: "hub", inquiries: 2, leads: 1 },
              { channel: "unknown", inquiries: 1, leads: 0 },
            ],
            agents: [],
            summary: {
              ...report().summary,
              totalShares: 0,
              inquiries: 1,
              leads: 0,
            },
          }),
        }),
      ),
    );
    expect($("[role='status']").text()).toContain("資料庫遷移");
    expect($("body").text()).toContain("—");
    const rows = $("table")
      .filter((_, el) => $(el).find("caption").text() === "分享渠道帶來嘅查詢")
      .find("tbody tr");
    expect(rows.map((_, el) => $(el).text()).get()).toEqual(["代理主頁21", "未標明10"]);
  });

  test("shows an explicit empty channel state", () => {
    const $ = load(
      renderToStaticMarkup(
        createElement(SharePerformancePanel, {
          report: report({ channels: [] }),
        }),
      ),
    );
    expect($("body").text()).toContain("此期間未有分享渠道查詢。");
  });

  test("pre-referral-migration shows dashes rather than false zero opens", () => {
    const $ = load(
      renderToStaticMarkup(
        createElement(SharePerformancePanel, {
          report: report({ referralEventsAvailable: false }),
        }),
      ),
    );
    expect($("[role='status']").text()).toContain("個人推薦連結");
    expect($("body").text()).toContain("工作階段開啟");
  });
});
