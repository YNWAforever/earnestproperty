import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import { AGENT_SHARE_MESSAGES } from "@/lib/property-share.js";
import type { ShareAgentProfile } from "@/lib/property-share.js";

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
    expect(input.attr("value")).toBe(`${SITE}/property/B059390?agent=andy-hah`);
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
    expect(waLink.attr("target")).toBe("_blank");
    expect(waLink.attr("rel")).toContain("noopener");
  });
});
