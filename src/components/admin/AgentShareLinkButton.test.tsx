import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import { AGENT_SHARE_MESSAGES } from "@/lib/property-share.js";
import type { ShareAgentProfile } from "@/lib/property-share.js";

import { agentShareProfileReady } from "@/lib/admin/agent-share-profile";
import { AgentShareLinkButton, type AgentShareLinkButtonProps } from "./AgentShareLinkButton";

const SITE = "https://earnestproperty.vercel.app";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const COLLEAGUE_ID = "22222222-2222-4222-8222-222222222222";

function agentProfile(overrides: Partial<ShareAgentProfile> = {}): ShareAgentProfile {
  return {
    id: OWNER_ID,
    public_slug: "andy-hah",
    name_zh: "夏安迪",
    name_en: "Andy Ha",
    phone: "85291234567",
    whatsapp: "85291234567",
    licence_no: "E-123456",
    avatar_url: null,
    branch: "中環",
    ...overrides,
  };
}

function renderShareButton(
  context: AgentShareLinkContext | null,
  props: Partial<Omit<AgentShareLinkButtonProps, "context">> = {},
) {
  return load(
    renderToStaticMarkup(
      createElement(AgentShareLinkButton, {
        listingNo: "B059390",
        status: "active",
        context,
        ...props,
      }),
    ),
  );
}

describe("AgentShareLinkButton", () => {
  test("an agent's link carries their own public slug and nobody else's", () => {
    const $ = renderShareButton({ roles: ["agent"], me: agentProfile(), selectableAgents: [] });
    const wrapper = $("[data-agent-share-link]");

    expect(wrapper).toHaveLength(1);
    expect(wrapper.attr("data-share-url")).toBe(`${SITE}/property/B059390?agent=andy-hah`);
    expect(wrapper.attr("data-share-disabled")).toBeUndefined();
    expect(wrapper.text()).toContain("複製個人分享連結");
    // An agent may never pick somebody else -- the picker only exists for
    // admin/manager, and the server sends them no selectable list anyway.
    expect($('[aria-label="選擇代理"]')).toHaveLength(0);
  });

  test("all channels preserve the role-selected identity", () => {
    const colleague = agentProfile({ id: COLLEAGUE_ID, public_slug: "kenneth" });
    for (const role of ["agent", "manager"] as const) {
      const $ = renderShareButton({
        roles: [role],
        me: role === "agent" ? agentProfile() : null,
        selectableAgents: [colleague],
      });
      const slug = role === "agent" ? "andy-hah" : "kenneth";
      for (const via of ["copy", "whatsapp", "native", "poster"]) {
        expect($("[data-agent-share-link]").attr("data-share-url-" + via)).toBe(
          SITE + "/property/B059390?agent=" + slug + "&via=" + via,
        );
      }
    }
  });

  test("the copy link prefers the canonical public listing number", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { publicListingNo: "A043099" },
    );
    expect($("[data-agent-share-link]").attr("data-share-url")).toBe(
      `${SITE}/property/A043099?agent=andy-hah`,
    );

    // A blank/missing alias falls back to the listing's own number, which the
    // public page then redirects for the visitor.
    const fallback = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { publicListingNo: "  " },
    );
    expect(fallback("[data-agent-share-link]").attr("data-share-url")).toBe(
      `${SITE}/property/B059390?agent=andy-hah`,
    );
  });

  test("admin/manager gets the agent picker and defaults to their own profile", () => {
    const own = agentProfile({ id: OWNER_ID, public_slug: "kenneth", name_zh: "簡尼夫" });
    const colleague = agentProfile({
      id: COLLEAGUE_ID,
      public_slug: "andy-hah",
      name_zh: "夏安迪",
    });
    const $ = renderShareButton({
      roles: ["admin"],
      me: own,
      selectableAgents: [own, colleague],
    });

    const picker = $('[aria-label="選擇代理"]');
    expect(picker).toHaveLength(1);
    expect(picker.text()).toContain("簡尼夫");
    expect($("[data-agent-share-link]").attr("data-share-url")).toBe(
      `${SITE}/property/B059390?agent=kenneth`,
    );
  });

  test("admin without an own profile falls back to the first selectable agent", () => {
    const andy = agentProfile({
      id: OWNER_ID,
      public_slug: "andy-hah",
      name_zh: null,
      name_en: "Andy Ha",
    });
    const kenneth = agentProfile({
      id: COLLEAGUE_ID,
      public_slug: "kenneth",
      name_zh: null,
      name_en: "Kenneth Chan",
    });
    // Deliberately unsorted: the component sorts by name, then public slug, so
    // the fallback cannot depend on the order the server happened to return.
    const $ = renderShareButton({
      roles: ["manager"],
      me: null,
      selectableAgents: [kenneth, andy],
    });

    expect($('[aria-label="選擇代理"]')).toHaveLength(1);
    expect($("[data-agent-share-link]").attr("data-share-disabled")).toBeUndefined();
    expect($("[data-agent-share-link]").attr("data-share-url")).toBe(
      `${SITE}/property/B059390?agent=andy-hah`,
    );
  });

  test("an unlinked staff account disables the button with the missing-profile message", () => {
    const $ = renderShareButton({ roles: ["agent"], me: null, selectableAgents: [] });
    const wrapper = $("[data-agent-share-link]");

    expect(wrapper.attr("data-share-url")).toBeUndefined();
    expect(wrapper.attr("data-share-disabled")).toBe("true");
    expect(wrapper.text()).toContain(AGENT_SHARE_MESSAGES.missingProfile);
    expect($("button[title]").attr("title")).toBe(AGENT_SHARE_MESSAGES.missingProfile);
    expect($("button[disabled]")).toHaveLength(1);
    // No share URL means nothing to hand to WhatsApp.
    expect($('a[href^="https://wa.me/"]')).toHaveLength(0);
  });

  test("a draft listing disables the button with the inactive-listing message", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { status: "draft" },
    );
    const wrapper = $("[data-agent-share-link]");

    expect(wrapper.attr("data-share-disabled")).toBe("true");
    expect(wrapper.attr("data-share-url")).toBeUndefined();
    expect(wrapper.text()).toContain(AGENT_SHARE_MESSAGES.inactiveListing);
    expect($("button[title]").attr("title")).toBe(AGENT_SHARE_MESSAGES.inactiveListing);
  });

  test("a profile without a public slug disables the button with the missing-slug message", () => {
    const $ = renderShareButton({
      roles: ["agent"],
      me: agentProfile({ public_slug: null }),
      selectableAgents: [],
    });
    const wrapper = $("[data-agent-share-link]");

    expect(wrapper.attr("data-share-disabled")).toBe("true");
    expect(wrapper.attr("data-share-url")).toBeUndefined();
    expect(wrapper.text()).toContain(AGENT_SHARE_MESSAGES.missingSlug);
    expect($("button[title]").attr("title")).toBe(AGENT_SHARE_MESSAGES.missingSlug);
  });

  test("showUrl renders the readonly share URL for manual copy", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { showUrl: true },
    );
    const input = $('input[aria-label="分享連結"]');

    expect(input).toHaveLength(1);
    expect(input.is("[readonly]")).toBe(true);
    expect(input.attr("value")).toBe(`${SITE}/property/B059390?agent=andy-hah&via=copy`);
  });

  test("a dual offering appends the deal param only when a caller has one", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { deal: "rent" },
    );

    expect($("[data-agent-share-link]").attr("data-share-url")).toBe(
      `${SITE}/property/B059390?agent=andy-hah&deal=rent`,
    );
  });

  test("offers the branded URL to WhatsApp and never a bare listing link", () => {
    const $ = renderShareButton({ roles: ["agent"], me: agentProfile(), selectableAgents: [] });
    const waLink = $('a[href^="https://wa.me/?text="]');

    expect(waLink).toHaveLength(1);
    expect(decodeURIComponent(waLink.attr("href") ?? "")).toContain(
      `${SITE}/property/B059390?agent=andy-hah`,
    );
    expect(new URL(waLink.attr("href")!).searchParams.get("text")).toContain(
      "agent=andy-hah&via=whatsapp",
    );
    expect(waLink.attr("target")).toBe("_blank");
    expect(waLink.attr("rel")).toContain("noopener");
  });

  test("builds a Cantonese caption from active sale and rent facts only", () => {
    const context: AgentShareLinkContext = {
      roles: ["agent"],
      me: agentProfile(),
      selectableAgents: [],
    };
    const listingProps = {
      listingTitle: "2房海景",
      estateName: "碧堤半島",
      saleableArea: 650,
      bedrooms: 2,
      salePrice: 12_680_000,
      rentPrice: 38_000,
    };

    const both = renderShareButton(context, {
      ...listingProps,
      saleActive: true,
      rentActive: true,
    });
    const bothCaption = decodeURIComponent(
      both('a[href^="https://wa.me/?text="]').attr("href") ?? "",
    );
    expect(bothCaption).toContain("你好！我係晉誠地產 夏安迪，想介紹呢個樓盤俾你：");
    expect(bothCaption).toContain("碧堤半島 2房海景");
    expect(bothCaption).toContain("售 HK$1,268萬 · 租 HK$38,000／月");
    expect(bothCaption).toContain("2 房｜實用 650 呎");
    expect(bothCaption).toContain("直接 WhatsApp 我：");
    expect(bothCaption).toContain(`${SITE}/property/B059390?agent=andy-hah`);

    const saleOnly = renderShareButton(context, {
      ...listingProps,
      saleActive: true,
      rentActive: false,
    });
    const saleCaption = decodeURIComponent(
      saleOnly('a[href^="https://wa.me/?text="]').attr("href") ?? "",
    );
    expect(saleCaption).toContain("售 HK$1,268萬");
    expect(saleCaption).not.toContain("HK$38,000");
  });

  test("manager sharing a colleague uses referral copy instead of first person", () => {
    const colleague = agentProfile({
      id: COLLEAGUE_ID,
      public_slug: "andy-hah",
      name_zh: "夏安迪",
      whatsapp: null,
    });
    const $ = renderShareButton(
      { roles: ["manager"], me: null, selectableAgents: [colleague] },
      {
        listingTitle: "2房海景",
        estateName: "碧堤半島",
        bedrooms: 2,
        saleableArea: 650,
        salePrice: 12_680_000,
        saleActive: true,
        showPreview: true,
      },
    );

    const caption = $("[data-share-message]").attr("data-share-message") ?? "";
    expect(caption).toContain("你好！晉誠地產 夏安迪 想介紹呢個樓盤俾你：");
    expect(caption).not.toContain("我係晉誠地產 夏安迪");
    expect(caption).not.toContain("直接 WhatsApp");
    expect(caption).toContain("睇樓盤詳情同查詢：");
    expect($("[data-share-preview]").text()).toContain(
      "個人 WhatsApp 未設定或未能使用，公開頁會改用公司聯絡方法。",
    );
  });

  test("preview links to the real branded page and mirrors its WhatsApp behaviour", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { showPreview: true, listingTitle: "2房海景", estateName: "碧堤半島" },
    );

    const preview = $("[data-share-preview]");
    expect(preview).toHaveLength(1);
    expect(preview.find("a").attr("href")).toBe(
      `${SITE}/property/B059390?agent=andy-hah&preview=1`,
    );
    expect(preview.text()).toContain("樓盤頁負責經紀");
    expect(preview.text()).toContain("夏安迪");
    expect(preview.text()).toContain("牌照 E-123456");
    expect(preview.text()).toContain("客人撳 WhatsApp 會直接搵 夏安迪。");
    expect(preview.text()).toContain("WhatsApp 訊息");
  });

  test("manager activation links straight to the agent profile; agents get contact guidance", () => {
    const draftProfile = agentProfile({
      id: COLLEAGUE_ID,
      public_slug: null,
      name_zh: "夏安迪",
    });
    const manager = renderShareButton({
      roles: ["manager"],
      me: draftProfile,
      selectableAgents: [draftProfile],
    });

    expect(manager("[data-share-activation]").text()).toContain(AGENT_SHARE_MESSAGES.missingSlug);
    expect(manager("[data-share-activation]").text()).toContain("公開網址");
    expect(manager("[data-share-activation]").text()).not.toContain("slug");
    expect(manager("[data-share-activation] a").attr("href")).toBe(`/admin/agents/${COLLEAGUE_ID}`);

    const agent = renderShareButton({
      roles: ["agent"],
      me: draftProfile,
      selectableAgents: [],
    });
    expect(agent("[data-share-activation]").text()).toContain("請聯絡經理或管理員");
    expect(agent("[data-share-activation] a")).toHaveLength(0);
  });

  test("keeps the disabled reason visible and skips the sticky bar when sharing is unavailable", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { status: "draft", stickyMobile: true },
    );

    const reason = $("[data-share-disabled-reason]");
    expect(reason).toHaveLength(1);
    expect(reason.text()).toContain(AGENT_SHARE_MESSAGES.inactiveListing);
    expect(reason.attr("class")).not.toContain("sr-only");
    expect(reason.attr("role")).toBe("status");
    expect($("button[disabled]").first().attr("aria-describedby")).toBe(reason.attr("id"));
    expect($("[data-agent-share-sticky]")).toHaveLength(0);
  });

  test("stickyMobile adds a quick-share bar and supports compact copy", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { stickyMobile: true },
    );
    const sticky = $("[data-agent-share-sticky]");

    expect(sticky).toHaveLength(1);
    expect(sticky.attr("role")).toBe("region");
    expect(sticky.find('a[href^="https://wa.me/?text="]')).toHaveLength(1);
    expect(sticky.find('button[aria-label="複製分享連結"]')).toHaveLength(1);

    const compact = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { compact: true },
    );
    expect(compact("[data-share-attribution]")).toHaveLength(0);
    expect(compact("[data-agent-share-link]").text()).toContain("複製連結");
  });

  test("loading share context does not flash the missing-profile CTA", () => {
    const $ = renderShareButton(null, { contextLoading: true, stickyMobile: true });
    const wrapper = $("[data-agent-share-link]");

    expect(wrapper.attr("data-share-disabled")).toBe("true");
    expect(wrapper.text()).toContain("正在載入分享設定…");
    expect($("[data-share-activation]")).toHaveLength(0);
    expect($("[data-share-disabled-reason]")).toHaveLength(0);
    expect($("[data-agent-share-sticky]")).toHaveLength(0);
  });

  test("a failed share-context lookup is not reported as an unlinked profile", () => {
    const $ = renderShareButton(null, { contextError: true });
    const reason = $("[data-share-disabled-reason]");

    expect(reason).toHaveLength(1);
    expect(reason.text()).toBe("未能載入分享設定，請重新整理。");
    expect($("[data-share-activation]")).toHaveLength(0);
  });

  test("preview exposes the agent hub and poster controls when enabled", () => {
    const $ = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { showPreview: true, showPoster: true },
    );
    expect($("[data-share-agent-hub] a").first().attr("href")).toBe(
      `${SITE}/agents/andy-hah?preview=1`,
    );
    expect($("[data-agent-share-link]").attr("data-agent-hub-url")).toBe(`${SITE}/agents/andy-hah`);
    expect($("[data-agent-share-poster]")).toHaveLength(1);

    const sticky = renderShareButton(
      { roles: ["agent"], me: agentProfile(), selectableAgents: [] },
      { stickyMobile: true, showPoster: true },
    );
    expect(
      sticky('[data-agent-share-sticky] button[aria-label="分享海報與 QR Code"]'),
    ).toHaveLength(1);
  });
});

describe("agentShareProfileReady", () => {
  test("requires a published profile for the default sharing identity", () => {
    expect(agentShareProfileReady(null)).toBe(false);
    expect(
      agentShareProfileReady({
        roles: ["agent"],
        me: agentProfile(),
        selectableAgents: [],
      }),
    ).toBe(true);
    expect(
      agentShareProfileReady({
        roles: ["agent"],
        me: agentProfile({ public_slug: null }),
        selectableAgents: [],
      }),
    ).toBe(false);
    expect(
      agentShareProfileReady({
        roles: ["manager"],
        me: null,
        selectableAgents: [agentProfile()],
      }),
    ).toBe(true);
  });
});
