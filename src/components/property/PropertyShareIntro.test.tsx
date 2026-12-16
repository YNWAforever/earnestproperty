import { expect, test } from "bun:test";
import { load } from "cheerio";
import { renderToStaticMarkup } from "react-dom/server";

import { PropertyShareIntro } from "./PropertyShareIntro";

const agent = {
  id: "agent-1",
  public_slug: "andy-hah",
  name_zh: "夏振明",
  name_en: "Andy Hah",
  avatar_url: null,
  licence_no: "E-459123",
  branch: "麗都分行",
};

const whatsappHref = "https://wa.me/85292786562";
const onInquiry = () => undefined;

test("shows the sharing agent's recommendation and contact actions", () => {
  const $ = load(
    renderToStaticMarkup(
      <PropertyShareIntro agent={agent} whatsappHref={whatsappHref} onInquiry={onInquiry} />,
    ),
  );

  expect($.text()).toContain("由 夏振明 為你推薦");
  expect($.text()).toContain("麗都分行");
  expect($.text()).toContain("牌照 E-459123");
  expect($("a").text()).toBe("WhatsApp");
  expect($("a").attr("href")).toBe(whatsappHref);
  expect($('button[type="button"]').text()).toBe("查詢此樓盤");
});

test("renders empty markup without a sharing agent", () => {
  expect(
    renderToStaticMarkup(
      <PropertyShareIntro agent={null} whatsappHref={whatsappHref} onInquiry={onInquiry} />,
    ),
  ).toBe("");
});
