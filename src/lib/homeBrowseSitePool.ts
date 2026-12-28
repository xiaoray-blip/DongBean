/**
 * 主页面浏览站点大池：内嵌 batch-0 + 动态服务 API（优先）/ 静态 JSON 分批，按域名去重抽取。
 */

import { renderBlocked } from "./renderQuality";
import { realtimeCrawlSignal } from "./crawlClientPolicy";
import { appPublicAssetUrl } from "./appAssetUrl";
import { hostKeyFromHref, siteBrandKey } from "./browseSiteIdentity";
import { browseManifestPath, onLocaleDataReset } from "./appLocale";
import {
  discoveredSiteBlurb,
  getCatalog,
  getEmbeddedBrowseSites,
  linkLabelBrowse,
  linkLabelOpen
} from "./regionBundle";
import {
  browsePoolApiConfigured,
  fetchBrowsePoolManifest,
  fetchBrowsePoolSites,
  reportBrowseLoadMetric,
  reportDiscoveredBrowseSites,
  requestRealtimeCrawl
} from "./browsePoolService";
import { inferBrowseTheme, seedMatchesTheme, type BrowseThemeId } from "./regionBundle";
import type { BrowseSiteSeed } from "./homeBrowseSitePoolData";
import { canBrowseInHomeFrame } from "./homeEmbedPolicy";
import {
  isHostBlocked,
  isHostOnCooldown,
  type HomeBrowsePrefs
} from "./homeBrowsePrefs";
import { browseRanker, qualityPoints } from "./browseScoring";
import { cosineSimilarity, embedSiteItem, embedTextLocal } from "./localSmallModel";
import { safeHttpsUrl } from "./safeUrl";

export type { BrowseSiteSeed };

export { hostKeyFromHref, siteBrandKey };

type BatchManifest = {
  version: number;
  batches: { id: number; path: string }[];
};

type BatchFile = {
  version?: number;
  sites: BrowseSiteSeed[];
};

const POOL_LOW_WATERMARK = 96;
const MAX_LOAD_ATTEMPTS_PER_ENSURE = 8;
const DISCOVERED_STORAGE_KEY = "playmate-discovered-browse-v1";
const PERF_STORAGE_KEY = "playmate-browse-site-perf-v1";
const RECENT_SHOWN_STORAGE_KEY = "playmate-recent-shown-v1";
const MAX_DISCOVERED_SITES = 500;
const MAX_RECENT_SHOWN = 2000;
const RECENT_SHOWN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const FAST_LOAD_MS = 1000;
const SLOW_LOAD_MS = 3800;
const BAD_HOST_COOLDOWN_MS = 20 * 60 * 1000;

let pool: BrowseSiteSeed[] = [];
let poolHosts = new Set<string>();
let loadedBatchIds = new Set<number>();
let manifest: BatchManifest | null = null;
let poolGeneration = 0;
let manifestPromise: Promise<BatchManifest | null> | null = null;
const loadingBatchIds = new Set<number>();
let poolInitialized = false;
let discoveredSites: BrowseSiteSeed[] = [];
let discoveredLoaded = false;
let perfLoaded = false;
let recentShownLoaded = false;
const recentShownHosts = new Map<string, number>();
const runtimePerf = new Map<
  string,
  { avgLoadMs: number; sampleCount: number; failCount: number; okCount: number; lastAt: number }
>();
/** 动态服务分页游标（替代静态 batch id） */
let remoteCursor = 0;
let remoteHasMore = true;
let remoteVersion = 0;
let remoteLoadPromise: Promise<number> | null = null;
let useStaticFallback = false;

function browseSeedEligible(s: BrowseSiteSeed): boolean {
  return canBrowseInHomeFrame(s.href, s.title);
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function seedPerformanceScore(seed: Pick<BrowseSiteSeed, "performance">): number {
  const perf = seed.performance;
  if (!perf) return 0.55;
  if (typeof perf.score === "number") return clamp01(perf.score);
  const ms = perf.avgLoadMs ?? perf.lastLoadMs;
  const speed =
    typeof ms === "number"
      ? clamp01(1 - (ms - FAST_LOAD_MS) / (SLOW_LOAD_MS - FAST_LOAD_MS))
      : 0.55;
  const okRate = typeof perf.okRate === "number" ? clamp01(perf.okRate) : 0.85;
  const failPenalty = Math.min(0.35, (perf.failCount ?? 0) * 0.07);
  return clamp01(speed * 0.72 + okRate * 0.28 - failPenalty);
}

function loadRuntimePerf(): void {
  if (perfLoaded) return;
  perfLoaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(PERF_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as {
      hosts?: Record<string, { avgLoadMs?: number; sampleCount?: number; failCount?: number; okCount?: number; lastAt?: number }>;
    };
    for (const [host, v] of Object.entries(data.hosts ?? {})) {
      const sampleCount = Math.max(0, Number(v.sampleCount) || 0);
      runtimePerf.set(host, {
        avgLoadMs: Math.max(0, Number(v.avgLoadMs) || SLOW_LOAD_MS),
        sampleCount,
        failCount: Math.max(0, Number(v.failCount) || 0),
        okCount: Math.max(0, Number(v.okCount) || sampleCount),
        lastAt: Number(v.lastAt) || 0
      });
    }
  } catch {
    runtimePerf.clear();
  }
}

function persistRuntimePerf(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const hosts: Record<string, { avgLoadMs: number; sampleCount: number; failCount: number; okCount: number; lastAt: number }> = {};
    for (const [host, v] of runtimePerf.entries()) hosts[host] = v;
    localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify({ version: 1, hosts }));
  } catch {
    /* ignore */
  }
}

/** 连续打不开（从未成功且失败≥3 次）= 死站，彻底排除出候选 */
function isHostConsistentlyDead(host: string): boolean {
  loadRuntimePerf();
  const perf = runtimePerf.get(host);
  return !!perf && perf.okCount === 0 && perf.failCount >= 2;
}

function isHostTemporarilyBad(host: string): boolean {
  if (renderBlocked(host)) return true;
  loadRuntimePerf();
  const perf = runtimePerf.get(host);
  if (!perf) return false;
  if (Date.now() - perf.lastAt > BAD_HOST_COOLDOWN_MS) return false;
  if (perf.failCount > perf.okCount) return true;
  return perf.avgLoadMs >= SLOW_LOAD_MS && perf.sampleCount >= 1;
}

/** Lower values win only when choosing between already buffered recovery candidates. */
export function browseRecoveryPriority(href: string): number {
  loadRuntimePerf();
  const perf = runtimePerf.get(hostKeyFromHref(href));
  if (!perf) return 1;
  if (perf.failCount > perf.okCount || perf.avgLoadMs > 6000) return 2;
  return perf.okCount > 0 && perf.avgLoadMs < 2000 ? 0 : 1;
}

function runtimePerformanceScore(host: string): number | null {
  loadRuntimePerf();
  const perf = runtimePerf.get(host);
  if (!perf || perf.sampleCount + perf.failCount < 1) return null;
  const speed = clamp01(1 - (perf.avgLoadMs - FAST_LOAD_MS) / (SLOW_LOAD_MS - FAST_LOAD_MS));
  const total = perf.okCount + perf.failCount;
  const okRate = total > 0 ? perf.okCount / total : 1;
  const recentBad = Date.now() - perf.lastAt < BAD_HOST_COOLDOWN_MS && (perf.failCount > perf.okCount || perf.avgLoadMs >= SLOW_LOAD_MS);
  return clamp01(speed * 0.8 + okRate * 0.2 - Math.min(0.55, perf.failCount * 0.14) - (recentBad ? 0.28 : 0));
}

/** Use the local user's load measurements ahead of a public pool estimate. */
export function browseSiteEvidence(host: string, item: Pick<BrowseSiteSeed, "performance">) {
  loadRecentShown();
  const measured = runtimePerformanceScore(host);
  const estimate = seedPerformanceScore(item);
  return {
    loading: Math.round(100 * (measured ?? (Number.isFinite(estimate) ? estimate : 0.55))),
    loadingEstimated: measured === null,
    unavailable: isHostConsistentlyDead(host) || isHostTemporarilyBad(host),
    lastAt: recentShownHosts.get(host) ?? 0
  };
}

export function recordBrowseSiteLoadMetric(rawHref: string, loadMs: number, ok = true): void {
  const href = safeHttpsUrl(rawHref);
  if (!href) return;
  const host = hostKeyFromHref(href);
  loadRuntimePerf();
  const prev =
    runtimePerf.get(host) ?? {
      avgLoadMs: Math.max(0, loadMs),
      sampleCount: 0,
      failCount: 0,
      okCount: 0,
      lastAt: 0
    };
  if (ok) {
    const n = prev.sampleCount + 1;
    prev.avgLoadMs = prev.sampleCount > 0 ? prev.avgLoadMs * 0.72 + loadMs * 0.28 : loadMs;
    prev.sampleCount = n;
    prev.okCount += 1;
  } else {
    prev.failCount += 1;
    prev.avgLoadMs = Math.max(prev.avgLoadMs, SLOW_LOAD_MS);
  }
  prev.lastAt = Date.now();
  runtimePerf.set(host, prev);
  persistRuntimePerf();
  void reportBrowseLoadMetric({ href, loadMs, ok });
}

/** 站点返回 403 Forbidden / 404 / 502 / 拒绝访问等错误页：立即跨会话永久过滤，不再推给用户 */
export function markBrowseHostErrorPage(rawHref: string): void {
  const href = safeHttpsUrl(rawHref);
  if (!href) return;
  const host = hostKeyFromHref(href);
  if (!host) return;
  loadRuntimePerf();
  runtimePerf.set(host, {
    avgLoadMs: SLOW_LOAD_MS,
    sampleCount: 0,
    failCount: 4,
    okCount: 0,
    lastAt: Date.now()
  });
  persistRuntimePerf();
  void reportBrowseLoadMetric({ href, loadMs: SLOW_LOAD_MS, ok: false });
}

function dedupeSites(sites: BrowseSiteSeed[]): BrowseSiteSeed[] {
  const out: BrowseSiteSeed[] = [];
  const hosts = new Set<string>();
  const ids = new Set<string>();
  for (const s of sites) {
    const href = safeHttpsUrl(s.href);
    if (!href) continue;
    const host = hostKeyFromHref(href);
    if (hosts.has(host) || ids.has(s.id)) continue;
    hosts.add(host);
    ids.add(s.id);
    out.push({ ...s, href });
  }
  return out;
}

function catalogSites(): BrowseSiteSeed[] {
  return getCatalog().flatMap((m) => {
    const href = safeHttpsUrl(m.externalUrl);
    if (!href) return [];
    return [
      {
        id: `catalog-${m.id}`,
        title: m.title,
        href,
        blurb: m.hint,
        linkLabel: linkLabelOpen()
      }
    ];
  });
}

function mergeIntoPool(sites: BrowseSiteSeed[]): number {
  let added = 0;
  for (const s of sites) {
    const href = safeHttpsUrl(s.href);
    if (!href || !browseSeedEligible({ ...s, href })) continue;
    const host = hostKeyFromHref(href);
    if (poolHosts.has(host)) continue;
    poolHosts.add(host);
    pool.push({ ...s, href });
    added += 1;
  }
  return added;
}

/** 插入池首（保持 sites 数组顺序；用于浏览发现，最新项应排在 sites[0]） */
function mergeIntoPoolFront(sites: BrowseSiteSeed[]): number {
  const toAdd: BrowseSiteSeed[] = [];
  for (const s of sites) {
    const href = safeHttpsUrl(s.href);
    if (!href || !browseSeedEligible({ ...s, href })) continue;
    const host = hostKeyFromHref(href);
    if (poolHosts.has(host)) continue;
    poolHosts.add(host);
    toAdd.push({ ...s, href });
  }
  if (toAdd.length) pool.unshift(...toAdd);
  return toAdd.length;
}

function isDiscoverableBrowseUrl(href: string): boolean {
  try {
    const u = new URL(href);
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local")) return false;
    if (/^127\.|^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h === "0.0.0.0") return false;
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

function loadDiscoveredFromStorage(): void {
  if (discoveredLoaded) return;
  discoveredLoaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(DISCOVERED_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as { version?: number; sites?: BrowseSiteSeed[] };
    if (!Array.isArray(data.sites)) return;
    discoveredSites = dedupeSites(data.sites).slice(0, MAX_DISCOVERED_SITES);
    if (data.version !== 2) discoveredSites.reverse();
  } catch {
    discoveredSites = [];
  }
}

function persistDiscoveredSites(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      DISCOVERED_STORAGE_KEY,
      JSON.stringify({ version: 2, sites: discoveredSites })
    );
  } catch {
    /* quota / private mode */
  }
}

function hostToDiscId(host: string): string {
  const slug = host.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
  return `disc-${slug || "site"}`;
}

function loadRecentShown(): void {
  if (recentShownLoaded) return;
  recentShownLoaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(RECENT_SHOWN_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, number>;
    const cutoff = Date.now() - RECENT_SHOWN_WINDOW_MS;
    for (const [host, ts] of Object.entries(data ?? {})) {
      if (typeof ts === "number" && ts > cutoff) {
        recentShownHosts.set(host, ts);
      }
    }
  } catch {
    recentShownHosts.clear();
  }
}

function persistRecentShown(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = [...recentShownHosts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_RECENT_SHOWN);
    localStorage.setItem(RECENT_SHOWN_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore */
  }
}

/** 跨会话记录已曝光域名：下次打开应用时优先把全新、没刷过的站点排在最前面，彻底告别「开头永远是那几个」 */
export function markBrowseHostShown(hrefOrHost: string, now = Date.now()): void {
  if (!hrefOrHost) return;
  loadRecentShown();
  const host = hrefOrHost.includes("://") ? hostKeyFromHref(hrefOrHost) : hrefOrHost.replace(/^www\./, "").toLowerCase();
  if (!host) return;
  recentShownHosts.set(host, now);
  if (recentShownHosts.size > MAX_RECENT_SHOWN * 1.4) {
    const sorted = [...recentShownHosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_RECENT_SHOWN);
    recentShownHosts.clear();
    for (const [k, v] of sorted) recentShownHosts.set(k, v);
  }
  persistRecentShown();
}

export function clearRecentShownHosts(): void {
  recentShownHosts.clear();
  recentShownLoaded = true;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(RECENT_SHOWN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}

/** 启动即并行拉取全量静态站点批次（850+ 站点），几十毫秒内把池子铺满，开屏即可刷到全新站点 */
export async function eagerHydrateBrowsePool(): Promise<number> {
  initPool();
  const m = await fetchManifest();
  if (!m?.batches?.length) return 0;
  const counts = await Promise.all(
    m.batches.map((b) => loadRemoteBatch(b.id, b.path))
  );
  return counts.reduce((a, b) => a + b, 0);
}

function initPool(): void {
  if (poolInitialized) return;
  poolInitialized = true;
  loadDiscoveredFromStorage();
  loadRuntimePerf();
  loadRecentShown();
  mergeIntoPool(dedupeSites([...getEmbeddedBrowseSites(), ...catalogSites()]));
  mergeIntoPoolFront(discoveredSites);
}

/**
 * 浏览中发现的新 https 站点写入大池（按域名去重），并持久化到本机。
 * @returns 是否新增了此前池中不存在的域名
 */
export function addDiscoveredBrowseSite(
  rawHref: string,
  pageTitle?: string
): boolean {
  const href = safeHttpsUrl(rawHref);
  if (!href || !isDiscoverableBrowseUrl(href)) return false;

  initPool();
  const host = hostKeyFromHref(href);
  if (poolHosts.has(host)) return false;

  const label = pageTitle?.trim().replace(/\s+/g, " ");
  const title =
    label && label.length >= 2 && label.length <= 120 ? label : host;

  const seed: BrowseSiteSeed = {
    id: hostToDiscId(host),
    title,
    href,
    blurb: discoveredSiteBlurb(host),
    linkLabel: linkLabelBrowse()
  };
  if (!browseSeedEligible(seed)) return false;

  discoveredSites.unshift(seed);
  if (discoveredSites.length > MAX_DISCOVERED_SITES) {
    discoveredSites = discoveredSites.slice(0, MAX_DISCOVERED_SITES);
  }
  persistDiscoveredSites();
  const added = mergeIntoPoolFront([seed]) > 0;
  if (added && browsePoolApiConfigured()) {
    void reportDiscoveredBrowseSites([seed]);
  }
  return added;
}

export function getDiscoveredBrowseSiteCount(): number {
  initPool();
  return discoveredSites.length;
}

export function getBrowsePoolSize(): number {
  initPool();
  return pool.length;
}

function hasEnoughUnseen(seenHosts: Set<string>, minimum: number): boolean {
  initPool();
  if (minimum <= 0) return true;
  let n = 0;
  for (const s of pool) {
    const host = hostKeyFromHref(s.href);
    if (seenHosts.has(host)) continue;
    if (isHostConsistentlyDead(host)) continue;
    if (isHostTemporarilyBad(host)) continue;
    if (!canBrowseInHomeFrame(s.href, s.title)) continue;
    if (++n >= minimum) return true;
  }
  return false;
}

function shuffleWithSeed<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = seed + 1;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

async function fetchManifest(): Promise<BatchManifest | null> {
  if (manifest) return manifest;
  if (manifestPromise) return manifestPromise;
  const generation = poolGeneration;
  manifestPromise = (async () => {
    try {
      const res = await fetch(appPublicAssetUrl(browseManifestPath()), {
        cache: "no-cache"
      });
      if (!res.ok) return null;
      const data = (await res.json()) as BatchManifest;
      if (generation !== poolGeneration || !Array.isArray(data.batches)) return null;
      manifest = data;
      return manifest;
    } catch {
      return null;
    } finally {
      if (generation === poolGeneration) manifestPromise = null;
    }
  })();
  return manifestPromise;
}

async function loadRemoteBatch(batchId: number, path: string): Promise<number> {
  if (loadedBatchIds.has(batchId) || loadingBatchIds.has(batchId)) return 0;
  const generation = poolGeneration;
  loadingBatchIds.add(batchId);
  try {
    const res = await fetch(appPublicAssetUrl(path), { cache: "force-cache" });
    if (!res.ok) return 0;
    const data = (await res.json()) as BatchFile;
    if (generation !== poolGeneration || !Array.isArray(data.sites)) return 0;
    loadedBatchIds.add(batchId);
    return mergeIntoPool(dedupeSites(data.sites));
  } catch {
    return 0;
  } finally {
    if (generation === poolGeneration) loadingBatchIds.delete(batchId);
  }
}

async function loadDynamicBrowsePage(limit = 96): Promise<number> {
  if (!browsePoolApiConfigured() || !remoteHasMore) return 0;
  if (remoteLoadPromise) return remoteLoadPromise;

  const generation = poolGeneration;
  remoteLoadPromise = (async () => {
    try {
      const page = await fetchBrowsePoolSites(remoteCursor, Math.max(96, limit));
      if (generation !== poolGeneration) return 0;
      if (!page?.sites?.length) {
        remoteHasMore = false;
        return 0;
      }
      if (page.version > remoteVersion) remoteVersion = page.version;
      remoteCursor = page.nextCursor;
      remoteHasMore = page.hasMore;
      return mergeIntoPool(
        dedupeSites(
          page.sites.map((s) => ({
            ...s,
            blurb: s.blurb ?? `动态服务 · ${hostKeyFromHref(s.href)}`
          }))
        )
      );
    } catch {
      return 0;
    } finally {
      if (generation === poolGeneration) remoteLoadPromise = null;
    }
  })();

  return remoteLoadPromise;
}

let lastCrawlKickAt = 0;
/**
 * 远程池子已抽干时：请求服务端"没内容才爬"，然后轮询拉取新入库的站点。
 * 受限于本机并发，爬取需要时间——这里给有限的等待轮询，期间前端显示卡通加载页。
 */
async function triggerCrawlAndRefill(minUnseen: number, seenHosts: Set<string>): Promise<number> {
  const signal = realtimeCrawlSignal();
  if (!signal || !browsePoolApiConfigured()) return 0;
  const now = Date.now();
  // 至少间隔 8s 再次踢爬虫，避免狂点
  let finished = false;
  if (now - lastCrawlKickAt > 8000) {
    lastCrawlKickAt = now;
    void requestRealtimeCrawl().then((result) => { finished = !result?.pending; });
  }
  let added = 0;
  // 轮询最多 ~10 次（每次 ~1.2s），边爬边拉；够了就停
  for (let i = 0; i < 10; i += 1) {
    if (signal.aborted) break;
    await new Promise((r) => setTimeout(r, 1200));
    if (signal.aborted) break;
    // 允许重新从已下发游标之后继续拉（爬虫在持续入库）
    remoteHasMore = true;
    const got = await loadDynamicBrowsePage(Math.max(minUnseen, 96));
    added += got;
    if (finished || hasEnoughUnseen(seenHosts, minUnseen)) break;
  }
  return added;
}

async function ensureStaticBrowseBatches(
  seenHosts: Set<string>,
  minUnseen: number
): Promise<void> {
  const m = await fetchManifest();
  if (!m?.batches.length) return;

  let attempts = 0;
  while (
    !hasEnoughUnseen(seenHosts, minUnseen) &&
    attempts < MAX_LOAD_ATTEMPTS_PER_ENSURE
  ) {
    const next = m.batches.find((b) => !loadedBatchIds.has(b.id));
    if (!next) break;
    await loadRemoteBatch(next.id, next.path);
    attempts += 1;
  }
}

/** 当池中未出现域名不足时，优先拉动态服务，失败则回退静态 batch */
export async function ensureBrowseSitePool(
  seenHosts: Set<string>,
  minUnseen = POOL_LOW_WATERMARK,
  allowRefill = true
): Promise<void> {
  initPool();
  if (hasEnoughUnseen(seenHosts, minUnseen)) return;

  if (browsePoolApiConfigured() && !useStaticFallback) {
    let attempts = 0;
    while (
      !hasEnoughUnseen(seenHosts, minUnseen) &&
      remoteHasMore &&
      attempts < MAX_LOAD_ATTEMPTS_PER_ENSURE
    ) {
      const added = await loadDynamicBrowsePage(Math.max(minUnseen, 96));
      if (added === 0 && !remoteHasMore) break;
      attempts += 1;
    }
    if (hasEnoughUnseen(seenHosts, minUnseen)) return;

    // 远程现有池子抽干 → 请求服务端实时爬取并轮询补充（没内容才爬）
    if (allowRefill && !remoteHasMore) {
      await triggerCrawlAndRefill(minUnseen, seenHosts);
      if (hasEnoughUnseen(seenHosts, minUnseen)) return;
    }

    const manifest = await fetchBrowsePoolManifest();
    if (!manifest && !hasEnoughUnseen(seenHosts, minUnseen)) {
      useStaticFallback = true;
    } else if (!hasEnoughUnseen(seenHosts, minUnseen) && remoteHasMore) {
      return;
    }
  }

  await ensureStaticBrowseBatches(seenHosts, minUnseen);
}

function filterUnseenCandidates(
  seenHosts: Set<string>,
  seenHrefs: Set<string>,
  theme?: BrowseThemeId,
  prefs?: HomeBrowsePrefs
): BrowseSiteSeed[] {
  initPool();
  return pool.filter((s) => {
    // A batch asks for a single theme per slot. Filter that cheap tag first
    // to avoid parsing every site's URL and running embed checks 18–20 times.
    if (theme && !seedMatchesTheme(s, theme)) return false;
    if (qualityPoints(s.qualityScore) < 60) return false;
    const host = hostKeyFromHref(s.href);
    if (seenHosts.has(host) || seenHrefs.has(s.href)) return false;
    if (isHostConsistentlyDead(host)) return false;
    if (isHostTemporarilyBad(host)) return false;
    if (!canBrowseInHomeFrame(s.href, s.title)) return false;
    if (prefs && isHostBlocked(prefs, host)) return false;
    if (prefs && isHostOnCooldown(prefs, host)) return false;
    return true;
  });
}

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rand01(seed: number): number {
  // xorshift32
  let x = seed | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return ((x >>> 0) % 1_000_000) / 1_000_000;
}

function pickFromCandidates(
  candidates: BrowseSiteSeed[],
  count: number,
  seed: number,
  prefs?: HomeBrowsePrefs,
  themeHint?: BrowseThemeId,
  opts?: {
    mode?: "normal" | "fresh";
    now?: number;
    /** 当前时段对各主题的权重倍率（缺省 1） */
    themeBoost?: Partial<Record<BrowseThemeId, number>>;
  }
): BrowseSiteSeed[] {
  if (!prefs) return shuffleWithSeed(candidates, seed).slice(0, count);

  const now = opts?.now ?? Date.now();
  const mode = opts?.mode ?? "normal";
  const ranker = browseRanker(prefs, {mode}, now);
  const scored = filterFreshUnseenHosts(candidates, prefs, now)
    .map((s) => {
      const host = hostKeyFromHref(s.href);
      const theme = themeHint ?? inferBrowseTheme(s);
      const rating = ranker.assess(s, theme, host, browseSiteEvidence(host, s));
      // Apply bounded time-of-day scheduling and a tie-breaker only after personal scoring.
      const boost = Math.max(-0.05, Math.min(0.05, ((opts?.themeBoost?.[theme] ?? 1) - 1) * 0.08));
      const jitter = (rand01(seed ^ hash32(host)) - 0.5) * (mode === "fresh" ? 0.09 : 0.045);
      const score = rating.score / 100 + boost + jitter;
      return { s, score, theme, host, eligible: rating.eligible };
    })
    .filter(item => item.eligible)
    .sort((a, b) => b.score - a.score);

  // MMR 轻量多样性重排（只对需要返回的多条结果生效，避免相邻结果语义高度雷同）
  const needed = count;
  if (needed <= 1 || scored.length <= 2) {
    return scored.slice(0, count).map((x) => x.s);
  }

  const mmrPool = scored.slice(0, Math.min(scored.length, Math.max(needed * 4, 24)));
  const poolVecs = mmrPool.map((item) =>
    embedSiteItem({ title: item.s.title, blurb: item.s.blurb, host: item.host, theme: item.theme })
  );
  const picked: BrowseSiteSeed[] = [];
  // Only the most recently selected vector can raise a candidate's previous maximum.
  // This array lives for one scoring pass, so a new reaction never reuses a stale rank.
  const redundancy = new Float64Array(mmrPool.length);
  let lastVector: Float32Array | undefined;
  const usedIdx = new Set<number>();

  while (picked.length < needed && usedIdx.size < mmrPool.length) {
    let bestIdx = -1;
    let bestMmr = -Infinity;
    for (let i = 0; i < mmrPool.length; i++) {
      if (usedIdx.has(i)) continue;
      if (lastVector) redundancy[i] = Math.max(redundancy[i], cosineSimilarity(poolVecs[i], lastVector));
      const mmr = mmrPool[i]!.score - redundancy[i] * 0.14;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    usedIdx.add(bestIdx);
    picked.push(mmrPool[bestIdx]!.s);
    lastVector = poolVecs[bestIdx];
  }

  return picked;
}

/**
 * 新鲜模式专用过滤：把最近看过的 host 排掉，让池里没见过的同主题站排到前面。
 *  - 第 1 档：7 天内见过都排掉（真新鲜）
 *  - 第 2 档：候选不足时退到 24 小时
 *  - 第 3 档：还是不够就放开（避免完全换不动）
 *
 * `hostLastAt` 由 `recordHomeBrowseReaction` 在 glance/linger 等隐式反馈时写入，
 * 已经持久化到 prefs 里，所以"每次重开都不同"靠的是这个长期记忆而非内存。
 * 注意：本过滤器只看 host 是否近期出现过，不动主题——主题仍按用户偏好排。
 */
/**
 * 返回跨会话已推荐过的域名集合（30 天内，最多 2000 个），供首屏/追加流严格去重，
 * 确保“刷过/推荐过的网站不再重复推”，而是推同标签的全新网站。
 */
export function getRecommendedHistoryHosts(prefs?: HomeBrowsePrefs, now = Date.now()): Set<string> {
  loadRecentShown();
  const out = new Set<string>();
  for (const [host, ts] of recentShownHosts) {
    if (now - ts < RECENT_SHOWN_WINDOW_MS) out.add(host);
  }
  if (prefs?.hostLastAt) {
    for (const [host, ts] of Object.entries(prefs.hostLastAt)) {
      if (typeof ts === "number" && ts > 0 && now - ts < RECENT_SHOWN_WINDOW_MS) {
        out.add(host);
      }
    }
  }
  return out;
}

/**
 * 严格优先全新未推荐过的站点：只要候选中还有哪怕 1 个 30 天内从未推荐过的站点，
 * 就绝不放行已经推荐过的旧站回来重复出现。
 */
function filterFreshUnseenHosts(
  candidates: BrowseSiteSeed[],
  prefs: HomeBrowsePrefs,
  now: number
): BrowseSiteSeed[] {
  loadRecentShown();
  const seenAt = (s: BrowseSiteSeed) => {
    const h = hostKeyFromHref(s.href);
    return Math.max(prefs?.hostLastAt?.[h] ?? 0, recentShownHosts.get(h) ?? 0);
  };

  const strictlyNew = candidates.filter((s) => {
    const lastAt = seenAt(s);
    return lastAt === 0 || now - lastAt >= RECENT_SHOWN_WINDOW_MS;
  });
  if (strictlyNew.length >= 1) return strictlyNew;

  return candidates;
}

export function pickUnseenBrowseSites(
  seenHosts: Set<string>,
  seenHrefs: Set<string>,
  count: number,
  seed: number,
  _slotOffset = 0,
  prefs?: HomeBrowsePrefs,
  opts?: {
    mode?: "normal" | "fresh";
    now?: number;
    themeBoost?: Partial<Record<BrowseThemeId, number>>;
    blockedThemes?: Set<BrowseThemeId>;
    allowedThemes?: Set<BrowseThemeId> | null;
  }
): BrowseSiteSeed[] {
  let candidates = filterUnseenCandidates(seenHosts, seenHrefs, undefined, prefs);
  if (opts?.blockedThemes?.size || opts?.allowedThemes) {
    candidates = candidates.filter((s) => {
      const theme = inferBrowseTheme(s);
      return !opts.blockedThemes?.has(theme) && (!opts.allowedThemes || opts.allowedThemes.has(theme));
    });
  }
  return pickFromCandidates(candidates, count, seed, prefs, undefined, opts);
}

/** 指定主题：严格从未见域名中抽取（不再偷偷跨主题回退，由上层配额精准决定该切哪个同好或新主题） */
export function pickUnseenBrowseSitesForTheme(
  theme: BrowseThemeId,
  seenHosts: Set<string>,
  seenHrefs: Set<string>,
  count: number,
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: {
    mode?: "normal" | "fresh";
    now?: number;
    themeBoost?: Partial<Record<BrowseThemeId, number>>;
    allowFallbackAny?: boolean;
  }
): BrowseSiteSeed[] {
  const themed = filterUnseenCandidates(seenHosts, seenHrefs, theme, prefs);
  const picks = pickFromCandidates(themed, count, seed, prefs, theme, opts);
  if (picks.length >= count || count <= 0 || opts?.allowFallbackAny === false) return picks;
  const fallback = filterUnseenCandidates(seenHosts, seenHrefs, undefined, prefs).filter(
    (s) => !picks.some((p) => p.id === s.id)
  );
  return [
    ...picks,
    ...pickFromCandidates(fallback, count - picks.length, seed + 1, prefs, undefined, opts)
  ];
}

/** 同主题换站：排除当前域名，优先该主题下其他站点 */
export function pickAlternateBrowseSiteForTheme(
  theme: BrowseThemeId,
  excludeHosts: Set<string>,
  excludeHrefs: Set<string>,
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: { mode?: "normal" | "fresh"; now?: number }
): BrowseSiteSeed | null {
  const filtered = filterUnseenCandidates(excludeHosts, excludeHrefs, theme, prefs);
  const picked = pickFromCandidates(filtered, 1, seed, prefs, theme, opts);
  if (picked[0]) return picked[0]!;
  const anyFiltered = filterUnseenCandidates(excludeHosts, excludeHrefs, undefined, prefs);
  return pickFromCandidates(anyFiltered, 1, seed + 3, prefs, undefined, opts)[0] ?? null;
}

/**
 * 严格同主题：只在该主题的候选里挑，找不到返回 null（不退化到 any）。
 * 调用方可据此决定是否走 LLM 兜底，避免「换一换」换出跨主题站。
 */
export function pickStrictThemeBrowseSite(
  theme: BrowseThemeId,
  excludeHosts: Set<string>,
  excludeHrefs: Set<string>,
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: { mode?: "normal" | "fresh"; now?: number }
): BrowseSiteSeed | null {
  const filtered = filterUnseenCandidates(excludeHosts, excludeHrefs, theme, prefs);
  return pickFromCandidates(filtered, 1, seed, prefs, theme, opts)[0] ?? null;
}

export function getBrowsePoolThemes(): BrowseThemeId[] {
  initPool();
  const set = new Set<BrowseThemeId>();
  for (const s of pool) set.add(inferBrowseTheme(s));
  return [...set];
}

/** 供小助手在本地站点池按语义与关键词秒速检索真实可打开站点 */
export function searchBrowsePoolSemantic(
  query: string,
  theme?: BrowseThemeId,
  limit = 5
): BrowseSiteSeed[] {
  initPool();
  const q = query.trim().toLowerCase();
  if (!q && !theme) return [];
  const qVec = q ? embedTextLocal(q) : null;
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  const scored: Array<{ seed: BrowseSiteSeed; score: number }> = [];

  for (const s of pool) {
    const host = hostKeyFromHref(s.href);
    if (isHostConsistentlyDead(host)) continue;
    if (!canBrowseInHomeFrame(s.href, s.title)) continue;
    const sTheme = inferBrowseTheme(s);
    if (theme && sTheme !== theme && !q) continue;

    const blob = `${s.title} ${s.blurb ?? ""} ${host}`.toLowerCase();
    let score = 0;
    if (theme && sTheme === theme) score += 0.45;
    if (q && blob.includes(q)) score += 0.65;
    for (const tok of tokens) {
      if (blob.includes(tok)) score += 0.25;
    }
    if (qVec) {
      const vec = embedSiteItem({ title: s.title, blurb: s.blurb, host, theme: sTheme });
      score += Math.max(0, cosineSimilarity(qVec, vec)) * 0.6;
    }
    if (score >= 0.22) {
      scored.push({ seed: s, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((x) => x.seed);
}

/** 深度探索保底子频道：当主池 500+ 站点在超长单次会话中被刷完时，提供高密度不重复的真实专题入口，保证永不刷完 */
const ENDLESS_DEEP_CHANNELS: BrowseSiteSeed[] = [
  { id: "deep-github-trending", title: "GitHub 今日热榜", href: "https://github.com/trending", blurb: "今日开源世界最火热的代码仓库。", linkLabel: "浏览", theme: "dev", qualityScore: 0.94 },
  { id: "deep-github-topics", title: "GitHub 创意专题", href: "https://github.com/topics", blurb: "按技术与兴趣探索成千上万开源合集。", linkLabel: "浏览", theme: "dev", qualityScore: 0.91 },
  { id: "deep-hf-spaces", title: "HuggingFace 互动应用", href: "https://huggingface.co/spaces", blurb: "直接在线试玩最新开源 AI Demo。", linkLabel: "体验", theme: "ai", qualityScore: 0.92 },
  { id: "deep-arxiv-cs", title: "arXiv 前沿论文 · CS.LG", href: "https://arxiv.org/list/cs.LG/recent", blurb: "每日最新机器学习顶会预印本。", linkLabel: "论文", theme: "science", qualityScore: 0.89 },
  { id: "deep-arxiv-astro", title: "arXiv 天体物理最新发现", href: "https://arxiv.org/list/astro-ph/recent", blurb: "宇宙探索与最新天文观测论文。", linkLabel: "论文", theme: "science", qualityScore: 0.88 },
  { id: "deep-douban-explore", title: "豆瓣精选热门", href: "https://www.douban.com/explore/", blurb: "豆瓣网友实时热议的好文与话题。", linkLabel: "阅读", theme: "read", qualityScore: 0.89 },
  { id: "deep-douban-top250", title: "豆瓣电影 Top 250", href: "https://movie.douban.com/top250", blurb: "影史公认最值得看的 250 部佳片。", linkLabel: "探索", theme: "video", qualityScore: 0.93 },
  { id: "deep-bili-doc", title: "B 站高分纪录片", href: "https://www.bilibili.com/documentary/", blurb: "人文历史自然高分纪录片库。", linkLabel: "观看", theme: "video", qualityScore: 0.91 },
  { id: "deep-bili-tech", title: "B 站科技区热门", href: "https://www.bilibili.com/v/tech/", blurb: "硬核数码、极客 DIY 与前沿科普。", linkLabel: "观看", theme: "science", qualityScore: 0.9 },
  { id: "deep-zhihu-daily", title: "知乎热榜 · 每日观察", href: "https://www.zhihu.com/billboard", blurb: "当前全网高讨论度高质量问题。", linkLabel: "浏览", theme: "social", qualityScore: 0.88 },
  { id: "deep-gushiwen-rank", title: "古诗文 · 名句精选", href: "https://so.gushiwen.cn/mingjus/", blurb: "传世名句、诗词赏析与典故溯源。", linkLabel: "阅读", theme: "read", qualityScore: 0.91 },
  { id: "deep-codepen-picks", title: "CodePen 前端特效精选", href: "https://codepen.io/picks/pens/", blurb: "脑洞大开的纯前端动画与互动特效。", linkLabel: "欣赏", theme: "design", qualityScore: 0.92 },
  { id: "deep-xcf-week", title: "下厨房 · 本周最受欢迎", href: "https://www.xiachufang.com/explore/head/", blurb: "零失败家庭美味高赞菜谱榜单。", linkLabel: "菜谱", theme: "food", qualityScore: 0.9 },
  { id: "deep-36kr-news", title: "36氪 · 24小时快讯", href: "https://www.36kr.com/newsflashes", blurb: "创投商业与前沿科技实时动态。", linkLabel: "资讯", theme: "news", qualityScore: 0.89 },
  { id: "deep-smzdm-rank", title: "什么值得买 · 精选好物", href: "https://www.smzdm.com/jingxuan/", blurb: "值友实测口碑好物与真实避坑评测。", linkLabel: "发现", theme: "shop", qualityScore: 0.88 },
  { id: "deep-taptap-indie", title: "TapTap 高分独立游戏", href: "https://www.taptap.cn/top/played", blurb: "玩家高口碑评分好游戏排行。", linkLabel: "发现", theme: "game", qualityScore: 0.89 },
  { id: "deep-nasa-apod", title: "NASA 每日天文一图", href: "https://apod.nasa.gov/apod/astropix.html", blurb: "NASA 每日精选一张震撼深空摄影与解说。", linkLabel: "探索", theme: "science", qualityScore: 0.94 },
  { id: "deep-dpm-panoramic", title: "数字故宫 · 全景故宫", href: "https://pano.dpm.org.cn/", blurb: "360 度高清漫游故宫各大宫殿。", linkLabel: "漫游", theme: "read", qualityScore: 0.95 },
  { id: "deep-music-163-rank", title: "网易云音乐 · 热歌排行榜", href: "https://music.163.com/#/discover/toplist", blurb: "实时华语欧美日韩热门音乐榜单。", linkLabel: "听歌", theme: "music", qualityScore: 0.9 },
  { id: "deep-zcool-rank", title: "站酷 · 每日设计榜单", href: "https://www.zcool.com.cn/top/index.do", blurb: "国内顶尖视觉、插画与界面设计佳作。", linkLabel: "欣赏", theme: "design", qualityScore: 0.9 }
];

/**
 * 永不枯竭兜底抽取：
 *   1) 先挑尚未访问过 URL (`seenHrefs`) 的深度内容专题频道（排除被规则/评分拉黑的站点）；
 *   2) 再挑曾验证成功 (`okCount > 0`) 且距今最久未刷过的健康站点，严格避开最近 `recentAvoidHosts`（至少隔 60 站），绝不让刷站列表枯竭！
 */
export function pickEndlessBrowseSeeds(
  seenHrefs: Set<string>,
  recentAvoidHosts: Set<string>,
  count: number,
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: {
    allowedThemes?: Set<BrowseThemeId> | null;
    blockedThemes?: Set<BrowseThemeId>;
  }
): BrowseSiteSeed[] {
  initPool();
  const isThemeOk = (s: BrowseSiteSeed) => {
    const t = inferBrowseTheme(s);
    if (opts?.blockedThemes?.has(t)) return false;
    if (opts?.allowedThemes && !opts.allowedThemes.has(t)) return false;
    return true;
  };
  const isHealthy = (s: BrowseSiteSeed) => {
    if (qualityPoints(s.qualityScore) < 60) return false;
    const host = hostKeyFromHref(s.href);
    if (isHostConsistentlyDead(host)) return false;
    if (isHostTemporarilyBad(host)) return false;
    if (prefs && (isHostBlocked(prefs, host) || isHostOnCooldown(prefs, host))) return false;
    return canBrowseInHomeFrame(s.href, s.title);
  };

  const out: BrowseSiteSeed[] = [];
  const usedHosts = new Set<string>();

  // 1) 未访问过的深度高质专题页面
  const deepCandidates = shuffleWithSeed(
    ENDLESS_DEEP_CHANNELS.filter((s) => !seenHrefs.has(s.href) && isThemeOk(s) && isHealthy(s)),
    seed
  );
  for (const s of deepCandidates) {
    if (out.length >= count) break;
    const h = hostKeyFromHref(s.href);
    if (usedHosts.has(h) || recentAvoidHosts.has(h)) continue;
    usedHosts.add(h);
    out.push(s);
  }
  if (out.length >= count) return out;

  // 2) 若还不够：优先从未失败过且最近未刷到的池内健康站（按上次访问时间从最久到最近排序）
  loadRuntimePerf();
  loadRecentShown();
  const healthyPool = pool
    .filter((s) => {
      const h = hostKeyFromHref(s.href);
      if (usedHosts.has(h) || recentAvoidHosts.has(h)) return false;
      if (!isThemeOk(s) || !isHealthy(s)) return false;
      const perf = runtimePerf.get(h);
      if (perf && perf.failCount > perf.okCount) return false;
      return true;
    })
    .map((s) => {
      const h = hostKeyFromHref(s.href);
      const lastAt = Math.max(prefs?.hostLastAt?.[h] ?? 0, recentShownHosts.get(h) ?? 0);
      return { s, lastAt, jitter: rand01(seed ^ hash32(h)) };
    })
    .sort((a, b) => a.lastAt - b.lastAt || a.jitter - b.jitter);

  for (const item of healthyPool) {
    if (out.length >= count) break;
    const h = hostKeyFromHref(item.s.href);
    if (usedHosts.has(h)) continue;
    usedHosts.add(h);
    out.push(item.s);
  }
  return out;
}

/** 是否还有可能加载远程分批或池中仍有未见域名 */
export async function browsePoolCanSupplyMore(seenHosts: Set<string>): Promise<boolean> {
  initPool();
  if (hasEnoughUnseen(seenHosts, 1)) return true;
  if (browsePoolApiConfigured() && !useStaticFallback && remoteHasMore) return true;
  const m = await fetchManifest();
  if (m?.batches.some((b) => !loadedBatchIds.has(b.id))) return true;
  return pool.length > 0 || ENDLESS_DEEP_CHANNELS.length > 0;
}

export function isBrowsePoolDynamic(): boolean {
  return browsePoolApiConfigured() && !useStaticFallback;
}

export function resetBrowseSitePool(clearDiscovered = true): void {
  poolGeneration++;
  loadingBatchIds.clear();
  lastCrawlKickAt = 0;
  pool = [];
  poolHosts = new Set();
  loadedBatchIds = new Set();
  manifest = null;
  manifestPromise = null;
  remoteCursor = 0;
  remoteHasMore = true;
  remoteVersion = 0;
  remoteLoadPromise = null;
  useStaticFallback = false;
  poolInitialized = false;
  discoveredSites = [];
  discoveredLoaded = false;
  if (clearDiscovered && typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(DISCOVERED_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  initPool();
}

onLocaleDataReset(() => resetBrowseSitePool(false));
