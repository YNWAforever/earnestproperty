export declare const PUBLIC_CDN_CACHE: "max-age=60, stale-while-revalidate=300";
export declare const PERSONALIZED_PAGE_HEADERS: Readonly<{
  "Cache-Control": string;
  "CDN-Cache-Control": string;
  "Vercel-CDN-Cache-Control": string;
}>;

export type PublicCacheContext = {
  match: { status: string; pathname?: string };
  loaderData?: unknown;
};

export type PublicCacheOptions = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  require?: (loaderData: any) => boolean;
  personalized?: boolean;
};

export declare function publicPageCacheHeaders(
  ctx: PublicCacheContext,
  options?: PublicCacheOptions,
): { "Vercel-CDN-Cache-Control": string } | typeof PERSONALIZED_PAGE_HEADERS | undefined;
