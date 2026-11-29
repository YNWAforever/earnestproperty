import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { buildAnalyticsBootstrap, readAnalyticsVendor } from "./vendor";

/**
 * Analytics vendor wiring is env-gated: a deployment without ids must ship a page
 * identical to today's, and a malformed id must be ignored rather than injected
 * into a script URL. These tests pin both, plus the precedence rule that prevents
 * double-counting when GA4 and GTM are both configured.
 */

const root = process.cwd();

describe("analytics vendor config", () => {
  test("no ids means no analytics (the default deployment)", () => {
    expect(readAnalyticsVendor({})).toEqual({ ga4MeasurementId: null, gtmContainerId: null });
    expect(buildAnalyticsBootstrap(readAnalyticsVendor({}))).toBeNull();
    expect(
      buildAnalyticsBootstrap(readAnalyticsVendor({ VITE_GA4_MEASUREMENT_ID: "  " })),
    ).toBeNull();
  });

  test("valid ids are trimmed and accepted", () => {
    expect(readAnalyticsVendor({ VITE_GA4_MEASUREMENT_ID: " G-ABC1234 " }).ga4MeasurementId).toBe(
      "G-ABC1234",
    );
    expect(readAnalyticsVendor({ VITE_GTM_CONTAINER_ID: "GTM-XYZ9876" }).gtmContainerId).toBe(
      "GTM-XYZ9876",
    );
  });

  test("malformed ids are ignored instead of reaching a script URL", () => {
    const malformedGa4 = [
      "G-",
      "G-abc123",
      "GTM-XYZ9876", // wrong vendor in the GA4 slot
      "G-ABC1234;alert(1)",
      "G-ABC 1234",
      "https://evil.example/G-ABC1234",
    ];
    for (const value of malformedGa4) {
      expect(readAnalyticsVendor({ VITE_GA4_MEASUREMENT_ID: value })).toEqual({
        ga4MeasurementId: null,
        gtmContainerId: null,
      });
    }

    const malformedGtm = ["GTM-", "gtm-xyz9876", "G-ABC1234", "GTM-XYZ;alert(1)"];
    for (const value of malformedGtm) {
      expect(readAnalyticsVendor({ VITE_GTM_CONTAINER_ID: value })).toEqual({
        ga4MeasurementId: null,
        gtmContainerId: null,
      });
    }
  });

  test("GA4 wins when both are configured, so views are not double-counted", () => {
    const config = readAnalyticsVendor({
      VITE_GA4_MEASUREMENT_ID: "G-ABC1234",
      VITE_GTM_CONTAINER_ID: "GTM-XYZ9876",
    });
    const bootstrap = buildAnalyticsBootstrap(config);

    expect(bootstrap?.vendor).toBe("ga4");
    expect(bootstrap?.scriptSrc).toBe("https://www.googletagmanager.com/gtag/js?id=G-ABC1234");
    expect(bootstrap?.noscriptHtml).toBeNull();
    expect(bootstrap?.inlineScript).toContain("window.dataLayer=window.dataLayer||[]");
    expect(bootstrap?.inlineScript).toContain("function gtag()");
    expect(bootstrap?.inlineScript).toContain("gtag('config',\"G-ABC1234\")");
  });

  test("GTM bootstraps gtm.js plus its noscript fallback", () => {
    const bootstrap = buildAnalyticsBootstrap(
      readAnalyticsVendor({ VITE_GTM_CONTAINER_ID: "GTM-XYZ9876" }),
    );

    expect(bootstrap?.vendor).toBe("gtm");
    expect(bootstrap?.scriptSrc).toBe("https://www.googletagmanager.com/gtm.js?id=GTM-XYZ9876");
    expect(bootstrap?.inlineScript).toContain("'gtm.start'");
    expect(bootstrap?.noscriptHtml).toContain(
      "https://www.googletagmanager.com/ns.html?id=GTM-XYZ9876",
    );
    expect(bootstrap?.noscriptHtml).toContain("<iframe");
  });
});

describe("root shell wiring", () => {
  test("the tags are rendered in the SSR shell and gated by the vendor helper", () => {
    const rootRoute = readFileSync(`${root}/src/routes/__root.tsx`, "utf8");

    expect(rootRoute).toContain(
      'import { AnalyticsBodyTags, AnalyticsHeadTags } from "@/components/site/AnalyticsTags"',
    );
    expect(rootRoute).toContain("<AnalyticsHeadTags />");
    expect(rootRoute).toContain("<AnalyticsBodyTags />");

    // Head tags must sit inside <head> before hydration, body tags inside <body>.
    const headIndex = rootRoute.indexOf("<head>");
    const headTagsIndex = rootRoute.indexOf("<AnalyticsHeadTags />");
    const bodyIndex = rootRoute.indexOf("<body>");
    const bodyTagsIndex = rootRoute.indexOf("<AnalyticsBodyTags />");
    expect(headIndex).toBeGreaterThan(-1);
    expect(headTagsIndex).toBeGreaterThan(headIndex);
    expect(bodyIndex).toBeGreaterThan(headTagsIndex);
    expect(bodyTagsIndex).toBeGreaterThan(bodyIndex);

    const tags = readFileSync(`${root}/src/components/site/AnalyticsTags.tsx`, "utf8");
    expect(tags).toContain("buildAnalyticsBootstrap(readAnalyticsVendor())");
    expect(tags).toContain("if (!bootstrap) return null");
  });
});
