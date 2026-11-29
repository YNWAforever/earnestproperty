import { buildAnalyticsBootstrap, readAnalyticsVendor } from "@/lib/analytics/vendor";

/**
 * Env-gated analytics tag for the SSR shell.
 *
 * Rendered inside `<head>` before hydration so the vendor's `dataLayer`/`gtag`
 * exist by the time the first `listing_view` effect runs. With no analytics env
 * configured (the default) both components render nothing, so the page markup is
 * unchanged and the live verifier's no-tag assumption still holds.
 */
export function AnalyticsHeadTags() {
  const bootstrap = buildAnalyticsBootstrap(readAnalyticsVendor());
  if (!bootstrap) return null;
  return (
    <>
      <script async src={bootstrap.scriptSrc} />
      <script dangerouslySetInnerHTML={{ __html: bootstrap.inlineScript }} />
    </>
  );
}

/** GTM's required `<noscript>` fallback; renders nothing for GA4 or no vendor. */
export function AnalyticsBodyTags() {
  const bootstrap = buildAnalyticsBootstrap(readAnalyticsVendor());
  if (!bootstrap?.noscriptHtml) return null;
  return <noscript dangerouslySetInnerHTML={{ __html: bootstrap.noscriptHtml }} />;
}
