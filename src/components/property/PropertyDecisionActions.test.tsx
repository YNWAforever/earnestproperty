import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SITE_BRANCHES } from "@/config/site";

import { PropertyDecisionActions, PropertyMobileContactSummary } from "./PropertyDecisionActions";

function renderActions(price: number | null) {
  return load(
    renderToStaticMarkup(
      createElement(PropertyDecisionActions, {
        agent: null,
        branchContact: SITE_BRANCHES[0],
        fallbackWhatsapp: "85291234567",
        listingNo: "B059390",
        title: "測試售盤",
        dealType: "sale",
        price,
        onInquiry: () => undefined,
      }),
    ),
  );
}

describe("PropertyDecisionActions", () => {
  test("renders exactly three mobile sale actions and a generic mortgage CTA without price", () => {
    const $ = renderActions(null);
    const mobileActions = $("[data-property-mobile-actions]");
    const mortgageCard = $("[data-property-mortgage-card]");

    expect(mobileActions.find("a")).toHaveLength(3);
    expect(mobileActions.text()).toContain("計月供");
    expect(mobileActions.find('a[href="/mortgage"]')).toHaveLength(1);
    expect(mortgageCard).toHaveLength(1);
    expect(mortgageCard.find('a[href="/mortgage"]')).toHaveLength(1);
    expect(mortgageCard.text()).not.toContain("每月供款");
  });

  test("keeps the price deep-link and calculated preview when sale price is valid", () => {
    const $ = renderActions(8_880_000);
    const mortgageCard = $("[data-property-mortgage-card]");

    expect(mortgageCard.find('a[href="/mortgage?price=8880000"]')).toHaveLength(1);
    expect(mortgageCard.text()).toContain("每月供款");
    expect($("[data-property-mobile-actions] a")).toHaveLength(3);
  });

  test("WhatsApp CTA is a real wa.me link with the 852 country code and price context", () => {
    const $ = renderActions(8_880_000);
    // fallbackWhatsapp "85291234567" already carries the 852 country code;
    // the link must not double it up, and must not drop it either (the old
    // component built this by stripping non-digits with no country-code
    // normalization at all, so an 8-digit agent number produced a broken
    // wa.me/91234567 link).
    const desktopLink = $('[data-listing-no="B059390"] a[href^="https://wa.me/85291234567"]');
    const mobileLink = $('[data-property-mobile-actions] a[href^="https://wa.me/85291234567"]');
    expect(desktopLink).toHaveLength(1);
    expect(mobileLink).toHaveLength(1);

    const decoded = decodeURIComponent(mobileLink.attr("href") ?? "");
    // title_zh-style strings already bake in the deal label and listing
    // number (e.g. "測試售盤"), so the prefill must not repeat "編號 B059390".
    expect(decoded).toContain("測試售盤");
    expect(decoded).toContain("$8,880,000");
    expect(decoded).not.toContain("編號");
    expect(mobileLink.attr("target")).toBe("_blank");
  });

  test("falls back to /contact without opening a new tab when no WhatsApp number resolves", () => {
    const $ = load(
      renderToStaticMarkup(
        createElement(PropertyDecisionActions, {
          agent: null,
          branchContact: SITE_BRANCHES[0],
          fallbackWhatsapp: "",
          listingNo: "B059390",
          title: "測試售盤",
          dealType: "sale",
          price: null,
          onInquiry: () => undefined,
        }),
      ),
    );
    const mobileLink = $('[data-property-mobile-actions] a[href="/contact"]');
    expect(mobileLink).toHaveLength(1);
    expect(mobileLink.attr("target")).toBeUndefined();
  });
});

// A branded link (/property/<no>?agent=<slug>) must show the sharing salesman's
// own profile and numbers on every surface: the desktop card, the mobile contact
// summary and the fixed mobile action bar. `agent` is the resolved agent and
// `sharedAgent` marks it as link-attributed (for analytics + branch suppression).
const SHARED_AGENT = {
  id: "da388a39-c87e-47b2-bd64-97a3e5f41420",
  public_slug: "andy-hah",
  name_zh: "夏振明",
  name_en: null,
  phone: "92786562",
  whatsapp: "92786562",
  licence_no: "E-459123",
  avatar_url: null,
  branch: "麗都分行",
};

function renderSharedActions(
  overrides: Partial<Parameters<typeof PropertyDecisionActions>[0]> = {},
) {
  return load(
    renderToStaticMarkup(
      createElement(PropertyDecisionActions, {
        agent: SHARED_AGENT,
        sharedAgent: SHARED_AGENT,
        branchContact: SITE_BRANCHES[0],
        fallbackWhatsapp: "85290001111",
        listingNo: "B059390",
        title: "測試售盤",
        dealType: "sale",
        price: 8_880_000,
        onInquiry: () => undefined,
        ...overrides,
      }),
    ),
  );
}

describe("salesman-branded property link contact card", () => {
  test("desktop card and mobile action bar dial and message the sharing salesman", () => {
    const $ = renderSharedActions();

    const desktop = $('[data-listing-no="B059390"]');
    expect(desktop.text()).toContain("夏振明");
    expect(desktop.text()).toContain("E-459123");
    expect(desktop.text()).toContain("麗都分行");
    expect(desktop.find('a[href="tel:+85292786562"]')).toHaveLength(1);
    expect(desktop.find('a[href^="https://wa.me/85292786562"]')).toHaveLength(1);
    expect(desktop.attr("data-shared-agent-slug")).toBe("andy-hah");

    const mobileBar = $("[data-property-mobile-actions]");
    expect(mobileBar.find('a[href="tel:+85292786562"]')).toHaveLength(1);
    expect(mobileBar.find('a[href^="https://wa.me/85292786562"]')).toHaveLength(1);
    expect(mobileBar.attr("data-shared-agent-slug")).toBe("andy-hah");
  });

  test("the mobile contact summary shows the salesman's name, licence and numbers", () => {
    const $ = load(
      renderToStaticMarkup(
        createElement(PropertyMobileContactSummary, {
          agent: SHARED_AGENT,
          sharedAgent: SHARED_AGENT,
          branchContact: SITE_BRANCHES[0],
          fallbackWhatsapp: "85290001111",
          listingNo: "B059390",
          title: "測試售盤",
          dealType: "sale",
          price: 8_880_000,
          onInquiry: () => undefined,
        }),
      ),
    );

    const card = $('[data-listing-no="B059390"]');
    expect(card.text()).toContain("夏振明");
    expect(card.text()).toContain("牌照 E-459123");
    expect(card.find('a[href="tel:+85292786562"]')).toHaveLength(1);
    expect(card.find('a[href^="https://wa.me/85292786562"]')).toHaveLength(1);
    expect(card.attr("data-shared-agent-slug")).toBe("andy-hah");
  });

  test("a salesman without WhatsApp falls back to the company number, never a branch landline", () => {
    const branchWithWhatsapp = { ...SITE_BRANCHES[0], whatsapp: "85298887777" };
    const $ = renderSharedActions({
      agent: { ...SHARED_AGENT, whatsapp: null },
      sharedAgent: { ...SHARED_AGENT, whatsapp: null },
      branchContact: branchWithWhatsapp,
    });

    const desktopWhatsapp = $('[data-listing-no="B059390"] a[href^="https://wa.me/"]');
    expect(desktopWhatsapp.attr("href")).toContain("85290001111");
    expect(desktopWhatsapp.attr("href")).not.toContain("98887777");
    expect($('[data-property-mobile-actions] a[href^="https://wa.me/85290001111"]')).toHaveLength(
      1,
    );
  });

  test("a listing with no agent and no share link keeps the branch card un-attributed", () => {
    const $ = renderSharedActions({ agent: null, sharedAgent: null });

    const desktop = $('[data-listing-no="B059390"]');
    expect(desktop.text()).toContain("負責分行");
    expect(desktop.attr("data-shared-agent-slug")).toBeUndefined();
    expect($("[data-property-mobile-actions]").attr("data-shared-agent-slug")).toBeUndefined();
  });
});
