import qrcode from "qrcode-generator";

export const SHARE_POSTER_WIDTH = 1080;
export const SHARE_POSTER_HEIGHT = 1350;
export const SHARE_POSTER_MIME = "image/svg+xml";

const BRAND_GREEN = "#1F7A4D";
const BRAND_DEEP = "#0E3D26";
const BRAND_TINT = "#E8F4EE";
const SURFACE = "#F8FBF9";
const INK = "#2B2B2B";
const MUTED = "#5B6A60";
const BORDER = "#D9E6DD";
const FONT_STACK =
  "'Noto Sans TC','PingFang HK','PingFang TC','Microsoft JhengHei',Arial,sans-serif";

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&apos;";
      default:
        return character;
    }
  });
}

function charUnits(character) {
  if (/\s/u.test(character)) return 0.35;
  return /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u.test(character)
    ? 1
    : 0.58;
}

/** Wrap CJK/Latin text deterministically for an SVG poster. */
export function wrapSharePosterText(value, options = {}) {
  const text = trimmedString(value).replace(/\s+/g, " ");
  const maxUnits =
    typeof options.maxUnits === "number" && options.maxUnits > 0 ? options.maxUnits : 20;
  const maxLines =
    typeof options.maxLines === "number" && options.maxLines > 0 ? Math.floor(options.maxLines) : 2;
  if (!text) return [];
  const lines = [];
  let current = "";
  let width = 0;
  for (const character of text) {
    const next = charUnits(character);
    if (current && width + next > maxUnits) {
      lines.push(current.trimEnd());
      if (lines.length >= maxLines) break;
      current = character === " " ? "" : character;
      width = character === " " ? 0 : next;
    } else {
      if (!current && character === " ") continue;
      current += character;
      width += next;
    }
  }
  if (lines.length < maxLines && current.trim()) lines.push(current.trimEnd());
  if (lines.length === 0) return [];
  const consumed = lines.join("").replace(/\s+/g, "");
  const original = text.replace(/\s+/g, "");
  if (consumed.length < original.length) {
    const last = lines.length - 1;
    lines[last] = `${lines[last].replace(/[，。、；：\s]+$/u, "")}…`;
  }
  return lines;
}

/** Pure QR path in module coordinates, including a 4-module quiet zone. */
export function buildQrPath(value) {
  const text = trimmedString(value);
  if (!text) throw new Error("buildQrPath requires a value.");
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const moduleCount = qr.getModuleCount();
  const quietZone = 4;
  let path = "";
  for (let row = 0; row < moduleCount; row += 1) {
    for (let column = 0; column < moduleCount; column += 1) {
      if (qr.isDark(row, column)) {
        path += `M${column + quietZone} ${row + quietZone}h1v1h-1z`;
      }
    }
  }
  return { moduleCount, gridSize: moduleCount + quietZone * 2, path };
}

export function buildShareQrSvg(value, options = {}) {
  const size =
    typeof options.size === "number" && options.size > 0 ? Math.round(options.size) : 240;
  const dark = trimmedString(options.dark) || BRAND_DEEP;
  const light = trimmedString(options.light) || "#FFFFFF";
  const label = trimmedString(options.title) || "樓盤 QR Code";
  const qr = buildQrPath(value);
  const scale = size / qr.gridSize;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeXml(label)}">`,
    `<rect width="${size}" height="${size}" rx="${Math.round(size * 0.06)}" fill="${escapeXml(light)}"/>`,
    `<g transform="scale(${scale.toFixed(6)})" shape-rendering="crispEdges">`,
    `<path d="${qr.path}" fill="${escapeXml(dark)}"/>`,
    "</g>",
    "</svg>",
  ].join("");
}

function dataImage(value) {
  const raw = trimmedString(value);
  if (!raw) return "";
  if (!/^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(raw))
    return "";
  return raw.replace(/\s+/g, "");
}

function chip(label, x, y) {
  const text = trimmedString(label);
  if (!text) return { svg: "", width: 0 };
  let units = 0;
  for (const character of text) units += charUnits(character);
  const width = Math.max(92, Math.min(360, Math.round(units * 17 + 40)));
  const visible = text.length > 22 ? `${text.slice(0, 21)}…` : text;
  return {
    width,
    svg: [
      `<rect x="${x}" y="${y}" width="${width}" height="50" rx="25" fill="${BRAND_TINT}"/>`,
      `<text x="${x + width / 2}" y="${y + 33}" text-anchor="middle" font-family="${FONT_STACK}" font-size="22" font-weight="600" fill="#155C39">${escapeXml(visible)}</text>`,
    ].join(""),
  };
}

function qrCard(shareUrl, x, y, caption = "掃描即睇樓盤", subcaption = "直接 WhatsApp 查詢") {
  const qr = buildQrPath(shareUrl);
  const qrSize = 190;
  const scale = qrSize / qr.gridSize;
  return [
    `<rect x="${x}" y="${y}" width="246" height="322" rx="24" fill="#FFFFFF" stroke="${BORDER}" stroke-width="2"/>`,
    `<g transform="translate(${x + 28} ${y + 24}) scale(${scale.toFixed(6)})" shape-rendering="crispEdges">`,
    `<path d="${qr.path}" fill="${BRAND_DEEP}"/>`,
    "</g>",
    `<text x="${x + 123}" y="${y + 252}" text-anchor="middle" font-family="${FONT_STACK}" font-size="22" font-weight="700" fill="${BRAND_DEEP}">${escapeXml(caption)}</text>`,
    `<text x="${x + 123}" y="${y + 284}" text-anchor="middle" font-family="${FONT_STACK}" font-size="16" fill="${MUTED}">${escapeXml(subcaption)}</text>`,
  ].join("");
}

/**
 * Self-contained 1080x1350 SVG share poster. Text and embedded data-URL images
 * are escaped/validated so the same string can be previewed, downloaded, or
 * rasterized to PNG without a server-side image service.
 */
export function buildSharePosterSvg(input) {
  const shareUrl = trimmedString(input?.shareUrl);
  if (!shareUrl) throw new Error("buildSharePosterSvg requires a share URL.");
  const listingNo = trimmedString(input?.listingNo) || "樓盤";
  const listingTitle = trimmedString(input?.listingTitle);
  const estateName = trimmedString(input?.estateName);
  const heading =
    listingTitle && estateName && !listingTitle.includes(estateName)
      ? `${estateName} ${listingTitle}`
      : listingTitle || estateName || `樓盤 ${listingNo}`;
  const titleLines = wrapSharePosterText(heading, { maxUnits: 19, maxLines: 2 });
  const priceLabel = trimmedString(input?.priceLabel);
  const agentName = trimmedString(input?.agentName) || "晉誠地產代理";
  const agentBranch = trimmedString(input?.agentBranch);
  const agentLicence = trimmedString(input?.agentLicence);
  const agentPhone = trimmedString(input?.agentPhone);
  const agentWhatsapp = trimmedString(input?.agentWhatsapp);
  const agentContact = agentWhatsapp || agentPhone;
  const contactLabel = agentContact
    ? agentWhatsapp
      ? `WhatsApp ${agentWhatsapp}`
      : `電話 ${agentPhone}`
    : "";
  const coverImage = dataImage(input?.coverImageDataUrl);
  const avatarImage = dataImage(input?.agentAvatarDataUrl);
  const companyName = trimmedString(input?.companyName) || "晉誠地產";
  const companyLicence = trimmedString(input?.companyLicence) || "C-018613";

  const chips = [];
  let chipX = 64;
  for (const label of [
    trimmedString(input?.bedroomsLabel),
    trimmedString(input?.areaLabel),
    trimmedString(input?.floorLabel),
  ]) {
    if (!label) continue;
    const rendered = chip(label, chipX, 832);
    if (!rendered.width || chipX + rendered.width > 1016) break;
    chips.push(rendered.svg);
    chipX += rendered.width + 14;
  }

  const titleText = titleLines
    .map(
      (line, index) =>
        `<text x="64" y="${748 + index * 58}" font-family="${FONT_STACK}" font-size="48" font-weight="800" fill="${BRAND_DEEP}">${escapeXml(line)}</text>`,
    )
    .join("");

  const cover = coverImage
    ? `<image href="${escapeXml(coverImage)}" x="64" y="142" width="952" height="526" preserveAspectRatio="xMidYMid slice" clip-path="url(#poster-cover-clip)"/>`
    : [
        `<rect x="64" y="142" width="952" height="526" rx="28" fill="url(#poster-cover-fallback)"/>`,
        `<text x="540" y="430" text-anchor="middle" font-family="${FONT_STACK}" font-size="64" font-weight="800" fill="#FFFFFF" fill-opacity="0.2">${escapeXml(estateName || companyName)}</text>`,
      ].join("");

  const avatar = avatarImage
    ? `<image href="${escapeXml(avatarImage)}" x="80" y="1010" width="104" height="104" preserveAspectRatio="xMidYMid slice" clip-path="url(#poster-avatar-clip)"/>`
    : [
        `<circle cx="132" cy="1062" r="52" fill="${BRAND_TINT}"/>`,
        `<text x="132" y="1078" text-anchor="middle" font-family="${FONT_STACK}" font-size="38" font-weight="800" fill="${BRAND_GREEN}">${escapeXml(agentName.slice(0, 1) || "經")}</text>`,
      ].join("");

  const agentMeta = [agentBranch, agentLicence ? `牌照 ${agentLicence}` : null]
    .filter(Boolean)
    .join(" · ");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_POSTER_WIDTH}" height="${SHARE_POSTER_HEIGHT}" viewBox="0 0 ${SHARE_POSTER_WIDTH} ${SHARE_POSTER_HEIGHT}" role="img" aria-label="${escapeXml(`${heading} 樓盤分享海報`)}">`,
    "<defs>",
    `<clipPath id="poster-cover-clip"><rect x="64" y="142" width="952" height="526" rx="28"/></clipPath>`,
    `<clipPath id="poster-avatar-clip"><circle cx="132" cy="1062" r="52"/></clipPath>`,
    `<linearGradient id="poster-cover-fallback" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BRAND_GREEN}"/><stop offset="1" stop-color="${BRAND_DEEP}"/></linearGradient>`,
    "</defs>",
    `<rect width="${SHARE_POSTER_WIDTH}" height="${SHARE_POSTER_HEIGHT}" fill="${SURFACE}"/>`,
    `<rect width="${SHARE_POSTER_WIDTH}" height="116" fill="${BRAND_DEEP}"/>`,
    `<text x="64" y="58" font-family="${FONT_STACK}" font-size="34" font-weight="800" fill="#FFFFFF">${escapeXml(companyName)}</text>`,
    `<text x="64" y="88" font-family="${FONT_STACK}" font-size="17" letter-spacing="1.5" fill="#BFE3CF">EARNEST PROPERTY · 深井・汀九・青山公路</text>`,
    `<text x="1016" y="58" text-anchor="end" font-family="${FONT_STACK}" font-size="20" font-weight="600" fill="#FFFFFF">持牌地產代理</text>`,
    `<text x="1016" y="86" text-anchor="end" font-family="${FONT_STACK}" font-size="17" fill="#BFE3CF">C-${escapeXml(companyLicence.replace(/^C-/i, ""))}</text>`,
    cover,
    `<rect x="854" y="164" width="136" height="44" rx="22" fill="#FFFFFF" fill-opacity="0.94"/>`,
    `<text x="922" y="194" text-anchor="middle" font-family="${FONT_STACK}" font-size="20" font-weight="700" fill="${BRAND_DEEP}">#${escapeXml(listingNo)}</text>`,
    priceLabel
      ? [
          `<rect x="96" y="600" width="620" height="76" rx="20" fill="${BRAND_DEEP}"/>`,
          `<text x="124" y="650" font-family="${FONT_STACK}" font-size="34" font-weight="800" fill="#FFFFFF">${escapeXml(wrapSharePosterText(priceLabel, { maxUnits: 24, maxLines: 1 })[0] || priceLabel)}</text>`,
        ].join("")
      : "",
    titleText,
    chips.join(""),
    `<line x1="64" y1="932" x2="1016" y2="932" stroke="${BORDER}" stroke-width="2"/>`,
    avatar,
    `<text x="204" y="1042" font-family="${FONT_STACK}" font-size="38" font-weight="800" fill="${BRAND_DEEP}">${escapeXml(agentName)}</text>`,
    agentMeta
      ? `<text x="204" y="1080" font-family="${FONT_STACK}" font-size="21" fill="${MUTED}">${escapeXml(wrapSharePosterText(agentMeta, { maxUnits: 28, maxLines: 1 })[0] || agentMeta)}</text>`
      : "",
    contactLabel
      ? `<text x="204" y="1126" font-family="${FONT_STACK}" font-size="27" font-weight="700" fill="${BRAND_GREEN}">${escapeXml(contactLabel)}</text>`
      : "",
    `<text x="204" y="1168" font-family="${FONT_STACK}" font-size="19" fill="${MUTED}">樓盤資料由${escapeXml(companyName)}提供</text>`,
    qrCard(shareUrl, 770, 972),
    `<text x="64" y="1316" font-family="${FONT_STACK}" font-size="17" fill="${MUTED}">${escapeXml(companyName)} · 牌照 C-${escapeXml(companyLicence.replace(/^C-/i, ""))}</text>`,
    "</svg>",
  ]
    .filter(Boolean)
    .join("");
}

/**
 * Self-contained personal Sales website poster. The QR points at the public
 * agent hub, which sets the 30-day referral cookie and keeps this Sales on
 * every company listing the visitor browses next.
 */
export function buildAgentHubPosterSvg(input) {
  const shareUrl = trimmedString(input?.shareUrl);
  if (!shareUrl) throw new Error("buildAgentHubPosterSvg requires a share URL.");
  const agentName = trimmedString(input?.agentName) || "晉誠地產代理";
  const agentBranch = trimmedString(input?.agentBranch);
  const agentLicence = trimmedString(input?.agentLicence);
  const agentPhone = trimmedString(input?.agentPhone);
  const agentWhatsapp = trimmedString(input?.agentWhatsapp);
  const agentContact = agentWhatsapp || agentPhone;
  const contactLabel = agentContact
    ? agentWhatsapp
      ? `WhatsApp ${agentWhatsapp}`
      : `電話 ${agentPhone}`
    : "歡迎直接查詢";
  const agentMeta = [agentBranch, agentLicence ? `牌照 ${agentLicence}` : null]
    .filter(Boolean)
    .join(" · ");
  const avatarImage = dataImage(input?.agentAvatarDataUrl);
  const companyName = trimmedString(input?.companyName) || "晉誠地產";
  const companyLicence = trimmedString(input?.companyLicence) || "C-018613";
  const nameLines = wrapSharePosterText(agentName, { maxUnits: 16, maxLines: 1 });
  const nameText = nameLines[0] || agentName;
  const initial = Array.from(agentName)[0] || "經";
  const features = [
    { title: "全公司樓盤", detail: "出售・出租一目了然" },
    { title: "最新及筍盤", detail: "精選推介定時更新" },
    { title: "專人跟進", detail: "由代理直接聯絡" },
  ];
  const avatar = avatarImage
    ? `<image href="${escapeXml(avatarImage)}" x="436" y="196" width="208" height="208" preserveAspectRatio="xMidYMid slice" clip-path="url(#hub-avatar-clip)"/>`
    : [
        `<circle cx="540" cy="300" r="104" fill="${BRAND_TINT}"/>`,
        `<text x="540" y="330" text-anchor="middle" font-family="${FONT_STACK}" font-size="92" font-weight="800" fill="${BRAND_GREEN}">${escapeXml(initial)}</text>`,
      ].join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_POSTER_WIDTH}" height="${SHARE_POSTER_HEIGHT}" viewBox="0 0 ${SHARE_POSTER_WIDTH} ${SHARE_POSTER_HEIGHT}" role="img" aria-label="${escapeXml(`${agentName} 個人樓盤網站海報`)}">`,
    "<defs>",
    `<clipPath id="hub-avatar-clip"><circle cx="540" cy="300" r="104"/></clipPath>`,
    `<linearGradient id="hub-hero-gradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BRAND_GREEN}"/><stop offset="1" stop-color="${BRAND_DEEP}"/></linearGradient>`,
    "</defs>",
    `<rect width="${SHARE_POSTER_WIDTH}" height="${SHARE_POSTER_HEIGHT}" fill="${SURFACE}"/>`,
    `<rect width="${SHARE_POSTER_WIDTH}" height="116" fill="${BRAND_DEEP}"/>`,
    `<text x="64" y="58" font-family="${FONT_STACK}" font-size="34" font-weight="800" fill="#FFFFFF">${escapeXml(companyName)}</text>`,
    `<text x="64" y="88" font-family="${FONT_STACK}" font-size="17" letter-spacing="1.5" fill="#BFE3CF">EARNEST PROPERTY · 深井・汀九・青山公路</text>`,
    `<text x="1016" y="58" text-anchor="end" font-family="${FONT_STACK}" font-size="20" font-weight="600" fill="#FFFFFF">持牌地產代理</text>`,
    `<text x="1016" y="86" text-anchor="end" font-family="${FONT_STACK}" font-size="17" fill="#BFE3CF">C-${escapeXml(companyLicence.replace(/^C-/i, ""))}</text>`,
    `<rect x="64" y="150" width="952" height="454" rx="32" fill="url(#hub-hero-gradient)"/>`,
    `<rect x="830" y="178" width="154" height="48" rx="24" fill="#FFFFFF" fill-opacity="0.16"/>`,
    `<text x="907" y="210" text-anchor="middle" font-family="${FONT_STACK}" font-size="20" font-weight="700" fill="#FFFFFF">個人樓盤網站</text>`,
    avatar,
    `<text x="540" y="462" text-anchor="middle" font-family="${FONT_STACK}" font-size="64" font-weight="800" fill="#FFFFFF">${escapeXml(nameText)}</text>`,
    agentMeta
      ? `<text x="540" y="506" text-anchor="middle" font-family="${FONT_STACK}" font-size="25" fill="#DDF2E5">${escapeXml(wrapSharePosterText(agentMeta, { maxUnits: 34, maxLines: 1 })[0] || agentMeta)}</text>`
      : "",
    `<text x="540" y="558" text-anchor="middle" font-family="${FONT_STACK}" font-size="24" fill="#FFFFFF">為你推薦全公司最新樓盤、筍盤及租盤</text>`,
    ...features.map((feature, index) => {
      const x = 64 + index * 328;
      return [
        `<rect x="${x}" y="648" width="296" height="154" rx="24" fill="#FFFFFF" stroke="${BORDER}" stroke-width="2"/>`,
        `<rect x="${x + 24}" y="674" width="38" height="38" rx="19" fill="${BRAND_TINT}"/>`,
        `<text x="${x + 43}" y="701" text-anchor="middle" font-family="${FONT_STACK}" font-size="21" font-weight="800" fill="${BRAND_GREEN}">${index + 1}</text>`,
        `<text x="${x + 24}" y="748" font-family="${FONT_STACK}" font-size="29" font-weight="800" fill="${BRAND_DEEP}">${escapeXml(feature.title)}</text>`,
        `<text x="${x + 24}" y="782" font-family="${FONT_STACK}" font-size="19" fill="${MUTED}">${escapeXml(feature.detail)}</text>`,
      ].join("");
    }),
    `<text x="64" y="918" font-family="${FONT_STACK}" font-size="40" font-weight="800" fill="${BRAND_DEEP}">想搵樓？直接搵我。</text>`,
    `<text x="64" y="976" font-family="${FONT_STACK}" font-size="27" font-weight="700" fill="${BRAND_GREEN}">${escapeXml(wrapSharePosterText(contactLabel, { maxUnits: 30, maxLines: 1 })[0] || contactLabel)}</text>`,
    `<text x="64" y="1034" font-family="${FONT_STACK}" font-size="24" fill="${MUTED}">撳連結或掃描 QR Code</text>`,
    `<text x="64" y="1076" font-family="${FONT_STACK}" font-size="24" fill="${MUTED}">瀏覽全公司樓盤，全程由我為你推薦</text>`,
    qrCard(shareUrl, 770, 850, "掃描開啟個人網站", "由代理全程跟進"),
    `<text x="64" y="1244" font-family="${FONT_STACK}" font-size="22" font-weight="700" fill="${BRAND_DEEP}">${escapeXml(companyName)} · ${escapeXml(nameText)}</text>`,
    `<text x="64" y="1316" font-family="${FONT_STACK}" font-size="17" fill="${MUTED}">${escapeXml(companyName)} · 牌照 C-${escapeXml(companyLicence.replace(/^C-/i, ""))}</text>`,
    "</svg>",
  ]
    .filter(Boolean)
    .join("");
}
