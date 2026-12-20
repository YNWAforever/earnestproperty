import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AgentShareLinkContext } from "@/lib/neon/admin-data.types";
import type { ShareAgentProfile } from "@/lib/property-share.js";
import { SITE_URL } from "@/content/seo";
import { AgentWebsiteShareButton } from "./AgentWebsiteShareButton";

const profile: ShareAgentProfile = {
  id: "11111111-1111-4111-8111-111111111111",
  public_slug: "andy-hah",
  name_zh: "夏安迪",
  name_en: "Andy Ha",
  phone: "85291234567",
  whatsapp: "85291234567",
  licence_no: "E-123456",
  avatar_url: null,
  branch: "麗都分行",
};

function render(context: AgentShareLinkContext | null, loading = false, error = false) {
  return load(
    renderToStaticMarkup(createElement(AgentWebsiteShareButton, { context, loading, error })),
  );
}

describe("AgentWebsiteShareButton", () => {
  test("shows the personal site link and poster/QR entry for the signed-in Sales", () => {
    const $ = render({ roles: ["agent"], me: profile, selectableAgents: [] });
    expect($("[data-agent-website-share]").text()).toContain("夏安迪");
    expect($('input[aria-label="個人網站連結"]').attr("value")).toBe(`${SITE_URL}/agents/andy-hah`);
    expect($("[data-agent-website-poster]").text()).toContain("海報 / QR");
    expect($('a[href^="https://wa.me/?text="]').attr("href")).toContain("agents%2Fandy-hah");
  });

  test("does not invent a profile or poster when setup is incomplete", () => {
    const $ = render({ roles: ["agent"], me: null, selectableAgents: [] });
    expect($("[data-agent-website-share]").text()).toContain("此帳戶尚未連結代理個人檔案");
    expect($("[data-agent-website-poster]")).toHaveLength(0);
    expect($('input[aria-label="個人網站連結"]')).toHaveLength(0);
  });
});
