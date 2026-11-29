/**
 * Analytics vendor wiring, kept separate from the event contract in ./events.
 *
 * The site ships no third-party tag by default. A deployment activates one by
 * setting either `VITE_GA4_MEASUREMENT_ID` (GA4 measured directly) or
 * `VITE_GTM_CONTAINER_ID` (Google Tag Manager). Both are build-time `VITE_`
 * variables, so the tag is part of the SSR shell and available before the first
 * client event fires; a visitor of a deployment without them loads nothing.
 *
 * `trackListingEvent` (./events) needs no change either way: it pushes to
 * `window.dataLayer` and calls `window.gtag` when present, and the bootstrap below
 * defines both for GA4 (GTM defines its own `dataLayer` and can read the pushed
 * `{ event, ... }` objects).
 *
 * Precedence when both variables are set: GA4 direct measurement wins, because
 * loading GTM as well would double-count every page view. The GTM id is ignored
 * rather than silently mixed in.
 */

export type AnalyticsEnv = Record<string, string | undefined>;

export type AnalyticsVendorConfig = {
  /** Validated GA4 measurement id (`G-XXXXXXX`), or null. */
  ga4MeasurementId: string | null;
  /** Validated GTM container id (`GTM-XXXXXXX`), or null. */
  gtmContainerId: string | null;
};

export type AnalyticsBootstrap = {
  /** The vendor actually loaded. */
  vendor: "ga4" | "gtm";
  /** External loader URL for `<script src>`. */
  scriptSrc: string;
  /** Inline bootstrap that must run in `<head>` (defines dataLayer/gtag). */
  inlineScript: string;
  /** GTM's `<noscript>` fallback markup, or null for GA4. */
  noscriptHtml: string | null;
};

const GA4_PATTERN = /^G-[A-Z0-9]{4,}$/;
const GTM_PATTERN = /^GTM-[A-Z0-9]{4,}$/;

function readId(value: string | undefined, pattern: RegExp): string | null {
  const trimmed = (value ?? "").trim();
  return pattern.test(trimmed) ? trimmed : null;
}

/** Read and validate the analytics env. Unknown/malformed ids are ignored. */
export function readAnalyticsVendor(
  env: AnalyticsEnv = import.meta.env as unknown as AnalyticsEnv,
): AnalyticsVendorConfig {
  return {
    ga4MeasurementId: readId(env.VITE_GA4_MEASUREMENT_ID, GA4_PATTERN),
    gtmContainerId: readId(env.VITE_GTM_CONTAINER_ID, GTM_PATTERN),
  };
}

/**
 * Build the tag bootstrap for the configured vendor, or null when analytics is
 * not configured (the default deployment). Ids are pattern-validated above and
 * only ever interpolated into a script URL/string, so no extra escaping is needed.
 */
export function buildAnalyticsBootstrap(config: AnalyticsVendorConfig): AnalyticsBootstrap | null {
  if (config.ga4MeasurementId) {
    const id = config.ga4MeasurementId;
    return {
      vendor: "ga4",
      scriptSrc: `https://www.googletagmanager.com/gtag/js?id=${id}`,
      inlineScript:
        "window.dataLayer=window.dataLayer||[];" +
        "function gtag(){dataLayer.push(arguments);}" +
        "gtag('js',new Date());" +
        `gtag('config',${JSON.stringify(id)});`,
      noscriptHtml: null,
    };
  }

  if (config.gtmContainerId) {
    const id = config.gtmContainerId;
    return {
      vendor: "gtm",
      scriptSrc: `https://www.googletagmanager.com/gtm.js?id=${id}`,
      inlineScript:
        "window.dataLayer=window.dataLayer||[];" +
        `window.dataLayer.push({'gtm.start':new Date().getTime(),event:'gtm.js'});`,
      noscriptHtml:
        `<iframe src="https://www.googletagmanager.com/ns.html?id=${id}" ` +
        'height="0" width="0" style="display:none;visibility:hidden" title="Google Tag Manager"></iframe>',
    };
  }

  return null;
}
