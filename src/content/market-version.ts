// Both the server reader and the single publishing workflow use this public store.
export const marketBlobBase =
  "https://sehe3hq90qgbyxqa.public.blob.vercel-storage.com/estate-market/v1";

export function versionUrl(digest: string) {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid estate market version");
  return `${marketBlobBase}/snapshots/${digest}.json`;
}

export async function readMarketVersion(digest: string, fresh = false) {
  const url = new URL(versionUrl(digest));
  if (fresh) url.searchParams.set("verify", crypto.randomUUID());
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Estate market version returned HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const actual = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("");
  if (actual !== digest) throw new Error("Estate market version failed its integrity check");
  return JSON.parse(new TextDecoder().decode(bytes));
}

export type MarketPointer = { current: string; previous: string | null };
export async function readMarketPointer(fresh = false): Promise<MarketPointer | null> {
  const query = fresh
    ? `verify=${crypto.randomUUID()}`
    : `minute=${Math.floor(Date.now() / 60000)}`;
  const response = await fetch(`${marketBlobBase}/current.json?${query}`, {
    signal: AbortSignal.timeout(3000),
    redirect: "error",
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Estate market pointer returned HTTP ${response.status}`);
  const pointer = (await response.json()) as MarketPointer;
  versionUrl(pointer.current);
  if (pointer.previous !== null) versionUrl(pointer.previous);
  return pointer;
}
