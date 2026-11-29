import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(path, "utf8");

test("canonicalLink is a bare-path helper, not a root-level canonical", () => {
  const seo = read("src/content/seo.ts");
  assert.match(seo, /export function canonicalLink\(path: string\)/);
  assert.match(seo, /rel: "canonical", href: `\$\{SITE_URL\}\$\{path\}`/);

  const root = read("src/routes/__root.tsx");
  assert.doesNotMatch(
    root,
    /canonicalLink/,
    "a root-level canonical would stamp the homepage URL onto every page",
  );
});

// Before this, only 4 routes (castle-peak-road.index, castle-peak-road.$segment,
// district.sham-tseng, district.tsuen-wan) emitted a canonical link at all.
test("every public route emits a canonical link", () => {
  const staticRoutes = [
    ["src/routes/index.tsx", "canonicalLink(pageSeo.home.path)"],
    ["src/routes/about.tsx", "canonicalLink(pageSeo.about.path)"],
    ["src/routes/contact.tsx", "canonicalLink(pageSeo.contact.path)"],
    ["src/routes/agents.tsx", 'canonicalLink("/agents")'],
    ["src/routes/blog.tsx", "canonicalLink(pageSeo.blog.path)"],
    ["src/routes/videos.tsx", 'canonicalLink("/videos")'],
    ["src/routes/transactions.tsx", 'canonicalLink("/transactions")'],
    ["src/routes/estate-reviews.tsx", 'canonicalLink("/estate-reviews")'],
    ["src/routes/privacy.tsx", "canonicalLink(pageSeo.privacy.path)"],
    ["src/routes/disclaimer.tsx", "canonicalLink(pageSeo.disclaimer.path)"],
    ["src/routes/terms.tsx", "canonicalLink(pageSeo.terms.path)"],
  ];
  for (const [file, expected] of staticRoutes) {
    assert.ok(read(file).includes(expected), `${file} should emit ${expected}`);
  }

  // Query-bearing routes must canonicalise to the bare path, not fork per filter.
  assert.match(read("src/routes/listings.tsx"), /canonicalLink\(pageSeo\.listings\.path\)/);
  assert.match(read("src/routes/mortgage.tsx"), /canonicalLink\("\/mortgage"\)/);

  // Dynamic-slug routes build their own canonical from loaderData, not a
  // hardcoded pageSeo path.
  assert.match(
    read("src/routes/estate.$slug.tsx"),
    /canonicalLink\(`\/estate\/\$\{loaderData\.estate\.slug\}`\)/,
  );
  assert.match(
    read("src/routes/agents_.$slug.tsx"),
    /canonicalLink\(`\/agents\/\$\{profile\.public_slug\}`\)/,
  );
  assert.match(
    read("src/routes/blog_.$slug.tsx"),
    /canonicalLink\(`\/blog\/\$\{loaderData\.slug\}`\)/,
  );
  // The property page canonicalises on the public listing identity and never on the
  // personalised `?agent=` share param (see src/lib/property-share.js: a share link
  // must not create a duplicate-content page). `publicListingNo` resolves to
  // `listing_no` until a separate public listing number exists.
  assert.match(
    read("src/routes/property.$listingNo.tsx"),
    /canonicalLink\(`\/property\/\$\{publicListingNo\(p\)\}`\)/,
  );
});
