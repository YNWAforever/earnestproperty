import "@tanstack/react-start/server-only";
import raw from "./fixtures/market-transactions-62-estates-20261123.json?raw";
import {
  buildMarketSnapshot,
  getEstateChartTranscription as readEstateChartTranscription,
  getEstateMarketTransactions as readEstateMarketTransactions,
  type MarketChartMonth,
  type MarketTransactionFilters,
} from "./market-transactions.ts";
import { readMarketPointer, readMarketVersion } from "./market-version.ts";

const bundled = buildMarketSnapshot(JSON.parse(raw));
let snapshot = bundled;
let version: string | null = null;
let nextCheck = 0;
let refresh: Promise<void> | undefined;

async function refreshVersion() {
  const pointer = await readMarketPointer();
  if (!pointer || version === pointer.current) return;
  for (const digest of [pointer.current, pointer.previous]) {
    if (!digest || digest === version) return;
    try {
      const candidate = buildMarketSnapshot(await readMarketVersion(digest));
      if (
        candidate.estates.length !== bundled.estates.length ||
        bundled.estates.some((e) => !candidate.estates.some((entry) => entry.slug === e.slug))
      ) {
        throw new Error("Incomplete published estate roster");
      }
      snapshot = candidate;
      version = digest;
      return;
    } catch (error) {
      console.error("[estate-market] Failed to read published version", digest, error);
      if (version !== null) return;
    }
  }
}

export async function getEstateMarketTransactions(
  slug: string,
  filters?: MarketTransactionFilters,
) {
  if (Date.now() >= nextCheck && !refresh) {
    nextCheck = Date.now() + 60_000;
    refresh = refreshVersion()
      .catch((error) => console.error("[estate-market] Using cached registrations", error))
      .finally(() => {
        refresh = undefined;
      });
  }
  if (refresh) await refresh;
  return readEstateMarketTransactions(snapshot, slug, filters);
}

export function getEstateChartTranscription(slug: string): MarketChartMonth[] {
  return readEstateChartTranscription(bundled, slug);
}
