import assert from "node:assert/strict";
import test from "node:test";

import {
  buildQrPath,
  buildSharePosterSvg,
  buildShareQrSvg,
  SHARE_POSTER_HEIGHT,
  SHARE_POSTER_WIDTH,
  wrapSharePosterText,
} from "./share-poster.js";

test("QR paths are deterministic and include a quiet zone", () => {
  const first = buildQrPath("https://www.earnestproperty.com/property/B059390?agent=andy-hah");
  const second = buildQrPath("https://www.earnestproperty.com/property/B059390?agent=andy-hah");
  assert.deepEqual(first, second);
  assert.ok(first.moduleCount >= 21);
  assert.equal(first.gridSize, first.moduleCount + 8);
  assert.match(first.path, /^M\d+ \d+h1v1h-1z/);
  assert.throws(() => buildQrPath(""));
});

test("standalone QR SVG is self-contained and escapes its label", () => {
  const svg = buildShareQrSvg("https://example.com/property/B1", {
    size: 512,
    title: 'A <B> & "C"',
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="512" height="512"/);
  assert.match(svg, /A &lt;B&gt; &amp; &quot;C&quot;/);
  assert.doesNotMatch(svg, /<B>/);
  assert.match(svg, /<path d="M/);
});

test("poster wraps CJK text and points the QR at the branded URL", () => {
  assert.deepEqual(wrapSharePosterText("碧堤半島 2房海景", { maxUnits: 6, maxLines: 2 }), [
    "碧堤半島 2房",
    "海景",
  ]);
  const svg = buildSharePosterSvg({
    shareUrl: "https://www.earnestproperty.com/property/B059390?agent=andy-hah",
    listingNo: "B059390",
    listingTitle: "2房海景",
    estateName: "碧堤半島",
    priceLabel: "售 HK$1,268萬",
    bedroomsLabel: "2 房",
    areaLabel: "實用 650 呎",
    agentName: "夏安迪",
    agentWhatsapp: "91234567",
  });
  assert.match(svg, new RegExp(`width="${SHARE_POSTER_WIDTH}" height="${SHARE_POSTER_HEIGHT}"`));
  assert.match(svg, /碧堤半島 2房海景/);
  assert.match(svg, /#B059390/);
  assert.match(svg, /夏安迪/);
  assert.match(svg, /WhatsApp 91234567/);
  assert.match(svg, /掃描即睇樓盤/);
  assert.match(svg, /<path d="M/);
});

test("poster escapes user-controlled text and refuses external image URLs", () => {
  const svg = buildSharePosterSvg({
    shareUrl: "https://example.com/property/B1",
    listingNo: "B1",
    listingTitle: "<script>alert(1)</script>",
    estateName: "A&B",
    agentName: 'Chef "X"',
    coverImageDataUrl: "https://evil.example/tracker.jpg",
    agentAvatarDataUrl: "data:image/png;base64,iVBORw0KGgo=",
  });
  assert.doesNotMatch(svg, /<script>alert\(1\)<\/script>/);
  assert.match(svg, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(svg, /evil\.example/);
  assert.match(svg, /data:image\/png;base64,iVBORw0KGgo=/);
});
