import { isPlaymateDesktop } from "./hostBridge";

export type CrawlIndexHit = {
  url: string;
  title: string;
  snippet: string;
  host: string;
  score: number;
  fetchedAt: number;
};

export type CrawlStatus = {
  running: boolean;
  proxyPaused?: boolean;
  fetched: number;
  queued: number;
  failed: number;
  startedAt: number;
  sitemapUrls?: number;
  pageCount: number;
  hostCount: number;
  termCount?: number;
  updatedAt: number;
  engine?: string;
  tier?: string;
  googleParity?: boolean;
  limits: {
    maxPages: number;
    maxDepth: number;
    maxHosts: number;
    crossHost: boolean;
  };
  maxStored: number;
};

export async function crawlSearchDesktop(
  query: string,
  limit = 28
): Promise<CrawlIndexHit[]> {
  if (!isPlaymateDesktop() || !window.playmateDesktop?.crawlSearch) return [];
  const rows = await window.playmateDesktop.crawlSearch(query, limit);
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (r): r is CrawlIndexHit =>
      Boolean(r && typeof r.url === "string" && typeof r.title === "string")
  );
}

export async function fetchCrawlStatus(): Promise<CrawlStatus | null> {
  if (!isPlaymateDesktop() || !window.playmateDesktop?.crawlStatus) return null;
  const s = await window.playmateDesktop.crawlStatus();
  if (!s || typeof s !== "object") return null;
  return s as CrawlStatus;
}

export async function startDesktopCrawl(seeds: string[]): Promise<{ ok: boolean; error?: string }> {
  if (!isPlaymateDesktop() || !window.playmateDesktop?.crawlStart) {
    return { ok: false, error: "not_desktop" };
  }
  return (await window.playmateDesktop.crawlStart(seeds, {
    maxPages: 15000,
    maxDepth: 6,
    maxHosts: 320,
    crossHost: true
  })) as { ok: boolean; error?: string };
}
