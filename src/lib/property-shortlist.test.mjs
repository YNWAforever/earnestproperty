import assert from "node:assert/strict";
import test from "node:test";

import {
  buildShortlistEnquiryMessage,
  buildShortlistPath,
  buildShortlistShareMessage,
  buildShortlistUrl,
  MAX_SHORTLIST_LISTINGS,
  parseShortlistListingNos,
} from "./property-shortlist.js";

test("shortlist parsing de-duplicates, normalizes and caps listing numbers", () => {
  assert.deepEqual(parseShortlistListingNos("b059390, A071415-R\nb059390 bad/no"), [
    "B059390",
    "A071415-R",
  ]);
  const many = Array.from({ length: 12 }, (_, index) => `A0000${index}`);
  assert.equal(parseShortlistListingNos(many).length, MAX_SHORTLIST_LISTINGS);
});

test("shortlist paths keep the personal agent attribution", () => {
  assert.equal(
    buildShortlistPath({ listingNos: ["B059390", "A071415"], agentSlug: "andy-hah" }),
    "/shortlist?listings=B059390,A071415&agent=andy-hah",
  );
  assert.equal(
    buildShortlistUrl({
      siteUrl: "https://www.earnestproperty.com/",
      listingNos: ["b059390"],
      agentSlug: "andy-hah",
    }),
    "https://www.earnestproperty.com/shortlist?listings=B059390&agent=andy-hah",
  );
  assert.equal(
    buildShortlistPath({ listingNos: ["B059390"], agentSlug: "bad slug" }),
    "/shortlist?listings=B059390",
  );
});

test("shortlist caption respects self vs referral voice and WhatsApp availability", () => {
  const url = "https://www.earnestproperty.com/shortlist?listings=B059390,A071415&agent=andy-hah";
  const self = buildShortlistShareMessage({
    agentName: "夏安迪",
    listingCount: 2,
    hasDirectWhatsapp: true,
    url,
  });
  assert.match(self, /我精選咗 2 個晉誠樓盤/);
  assert.match(self, /直接 WhatsApp 我/);
  assert.ok(self.endsWith(url));

  const referral = buildShortlistShareMessage({
    agentName: "夏安迪",
    listingCount: 2,
    shareAs: "referral",
    hasDirectWhatsapp: true,
    url,
  });
  assert.match(referral, /晉誠地產 夏安迪 精選咗 2 個樓盤/);
  assert.match(referral, /直接 WhatsApp 夏安迪/);

  const fallback = buildShortlistShareMessage({
    agentName: "夏安迪",
    listingCount: 2,
    hasDirectWhatsapp: false,
    url,
  });
  assert.doesNotMatch(fallback, /直接 WhatsApp/);
});

test("enquiry prefill identifies the live listings in Cantonese", () => {
  const message = buildShortlistEnquiryMessage({
    listingNos: ["B059390", "A071415-R"],
  });
  assert.match(message, /2 個樓盤/);
  assert.match(message, /B059390、A071415-R/);
});

test("enquiry count matches the normalized unique listings", () => {
  const message = buildShortlistEnquiryMessage({
    listingNos: [" b059390 ", "B059390", "bad/no", "a071415-r"],
  });
  assert.match(message, /2 個樓盤：B059390、A071415-R。$/);
});
