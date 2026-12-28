/**
 * 主页面站点池 · 动态服务客户端（云 API + 自动采集回传）
 */

import { realtimeCrawlSignal } from "./crawlClientPolicy";
import type { BrowseSiteSeed } from "./homeBrowseSitePool";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import {
  ensureLocalServerReady,
  getBrowseApiKey,
  getLocalServerApiKey,
  getLocalServerBaseUrl,
  getResolvedBaseUrl,
  getServerConfigSync,
  isCurrentEmbeddedServer,
  verifyEmbeddedEndpoint
} from "./serverConfig";

export type BrowsePoolManifest = {
  version: number;
  totalSites: number;
  updatedAt: number;
};

export type BrowsePoolPage = {
  version: number;
  sites: BrowseSiteSeed[];
  nextCursor: number;
  hasMore: boolean;
};

function normalizeApiBase(raw: string | undefined): string {
  const t = raw?.trim();
  if (!t) return "";
  return t.replace(/\/$/, "");
}

/** 运行时配置优先，回退到构建期 VITE_BROWSE_POOL_API（老构建仍可用）。 */
export function browsePoolApiConfigured(): boolean {
  return Boolean(browsePoolApiBase());
}

export function browsePoolApiBase(): string {
  return normalizeApiBase(getResolvedBaseUrl());
}

/** 访问密钥：运行时 adminKey 优先，回退到构建期 VITE_BROWSE_POOL_API_KEY。 */
function browsePoolApiKey(): string {
  return getBrowseApiKey();
}

/** Public GETs are anonymous. Only the verified child receives its own key. */
export async function readBrowsePool(
  route: "manifest" | "sites" | "status",
  query?: URLSearchParams,
  signal?: AbortSignal,
  fallback = false
): Promise<Response | null> {
  const config = getServerConfigSync();
  const base = fallback ? getLocalServerBaseUrl() : browsePoolApiBase();
  if (!base || signal?.aborted) return null;
  const embedded = fallback || config.serverMode === "local" ||
    (!config.remoteBaseUrl && base === getLocalServerBaseUrl());
  let headers: Record<string, string> | undefined;
  if (embedded) {
    const key = getLocalServerApiKey();
    if (!await verifyEmbeddedEndpoint(base, key) || signal?.aborted ||
        config !== getServerConfigSync()) return null;
    headers = { Authorization: `Bearer ${key}` };
  }
  const path = "/api/v1/browse/" + route + (query ? "?" + query.toString() : "");
  return fetch(base + path, {
    signal, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    ...(headers ? { headers } : {})
  });
}

async function fetchJson<T>(route: "manifest" | "sites" | "status", query?: URLSearchParams): Promise<T | null> {
  try {
    const res = await readBrowsePool(route, query);
    if (!res?.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchBrowsePoolManifest(): Promise<BrowsePoolManifest | null> {
  return fetchJson<BrowsePoolManifest>("manifest");
}

/** 刷到底时主动请求服务端实时爬取（没内容才爬）。须用户已开启实时爬虫。失败静默。 */
export async function requestRealtimeCrawl(task?: AbortSignal): Promise<{ ok: boolean; pending?: boolean } | null> {
  const session = realtimeCrawlSignal();
  if (!session || task?.aborted) return null;
  const signal = task ? AbortSignal.any([session, task]) : session;
  const base = browsePoolApiBase();
  if (!base) return null;
  const key = browsePoolApiKey();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers.Authorization = `Bearer ${key}`;
  try {
    if (base === getLocalServerBaseUrl() && key === getLocalServerApiKey() &&
        (!await verifyEmbeddedEndpoint(base, key) || signal.aborted || base !== browsePoolApiBase())) return null;
    const res = await fetch(`${base}/api/v1/browse/realtime-crawl`, {
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      method: "POST",
      headers,
      signal,
      body: "{}"
    });
    if (!res.ok) return null;
    return (await res.json()) as { ok: boolean; pending?: boolean };
  } catch {
    return null;
  }
}

export async function fetchBrowsePoolSites(
  cursor: number,
  limit = 48
): Promise<BrowsePoolPage | null> {
  const q = new URLSearchParams({
    cursor: String(Math.max(0, cursor)),
    limit: String(limit)
  });
  const page = await fetchJson<
    Omit<BrowsePoolPage, "sites"> & {
      sites: Array<BrowseSiteSeed & { themeId?: string }>;
    }
  >("sites", q);
  if (!page) return null;
  // 服务端字段名为 themeId，前端 seed 用 theme；在此归一化。
  const sites: BrowseSiteSeed[] = (page.sites ?? []).map(({ themeId, ...rest }) => ({
    ...rest,
    theme: (rest.theme ?? (themeId as BrowseSiteSeed["theme"])) || undefined
  }));
  return { ...page, sites };
}

export type InterestTarget = {
  anchors: readonly string[];
  excludeHosts: Set<string>;
  source: "engage" | "like" | "favorite" | "ambient" | "manual";
};

/** Accept a bare DNS host only, never extract fields from page URLs or queries. */
export function interestHost(input: string): string {
  if (typeof input !== "string") return "";
  const host = input.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (host.length > 253 || !host.includes(".") ||
      /\.(?:local|localhost|internal|lan|home|arpa|localdomain|onion|invalid|intranet|corp|private)$/.test(host) ||
      !/[a-z]/.test(host.split(".").at(-1)!) || /\.0x[0-9a-f]+$/.test(host)) return "";
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : "";
}

function localDiscoveryBody(theme: BrowseThemeId, target: InterestTarget) {
  const { source, excludeHosts } = target;
  if (!["engage", "like", "favorite", "ambient", "manual"].includes(source) || excludeHosts.size > 64) return null;
  const terms = Array.isArray(target.anchors) ? target.anchors : [];
  const anchors = [...new Set(terms.filter(term => typeof term === "string" &&
    /^[\p{L}\p{N}\p{M}+#_.-]{2,32}$/u.test(term) && /\p{L}/u.test(term)))].slice(0, 6);
  const hosts = [...excludeHosts];
  if (hosts.some(host => !host || interestHost(host) !== host)) return null;
  const body = JSON.stringify({ theme, target: { anchors, excludeHosts: hosts, source } });
  return new TextEncoder().encode(body).length <= 8192 ? { body, anchors } : null;
}

/** Public services receive only the topic. The authenticated child can also rank by local interests. */
export async function requestInterestSites(
  theme: BrowseThemeId,
  signal: AbortSignal,
  receive: (rows: unknown[], fresh: boolean, local: boolean, freshAnchors?: readonly string[]) => void,
  target?: InterestTarget
): Promise<void> {
  const session = realtimeCrawlSignal();
  if (!session || signal.aborted || !BROWSE_THEME_ORDER.includes(theme)) return;
  if (!browsePoolApiBase()) await ensureLocalServerReady();
  const base = browsePoolApiBase();
  const mode = getServerConfigSync().serverMode;
  const key = browsePoolApiKey();
  const current = () => !session.aborted && !signal.aborted && base === browsePoolApiBase() &&
    key === browsePoolApiKey() && mode === getServerConfigSync().serverMode;
  if (!base || !current()) return;
  async function read(fallback: boolean, body?: string, sentAnchors?: readonly string[]) {
    const post = !!body;
    if (!current()) return false;
    const cancel = new AbortController();
    const stop = () => cancel.abort();
    session!.addEventListener("abort", stop, { once: true });
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, post ? 45000 : 4500);
    try {
      const response = post
        ? await fetch(base + "/api/v1/browse/assist-discover", {
            signal: cancel.signal, cache: "no-store", redirect: "error", credentials: "omit",
            referrerPolicy: "no-referrer", method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
            body
          })
        : await readBrowsePool("sites", new URLSearchParams({ theme, limit: "24" }), cancel.signal, fallback);
      if (!response?.ok) return false;
      const data = await response.json() as { ok?: boolean; sites?: unknown[]; cached?: boolean };
      if (cancel.signal.aborted || !current() || (post && !data.ok) || !Array.isArray(data.sites)) return false;
      const localPost = post && mode === "local" && !!target;
      // Only the exact anchor set sent to this child can match. A cache hit
      // may still supply candidates, but is never a new local discovery.
      const freshAnchors = localPost && data.ok === true && (data.cached === undefined || data.cached === false)
        ? sentAnchors : undefined;
      receive(data.sites.slice(0, 32), post, localPost, freshAnchors);
      return data.sites.length > 0;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      session!.removeEventListener("abort", stop);
      signal.removeEventListener("abort", stop);
    }
  }
  const found = await read(false);
  const local = normalizeApiBase(getLocalServerBaseUrl());
  if (!found && local && base !== local) await read(true);
  if (!key || !current()) return;
  if (mode === "local") {
    if (!await isCurrentEmbeddedServer(base, key) || !current()) return;
    if (target) {
      const request = localDiscoveryBody(theme, target);
      if (request) await read(false, request.body, request.anchors);
      return;
    }
  }
  await read(false, JSON.stringify({ theme }));
}

/** 用户浏览发现和性能指标仅允许进入本机内置服务。 */
export async function reportDiscoveredBrowseSites(sites: BrowseSiteSeed[]): Promise<void> {
  const base = browsePoolApiBase();
  const signal = realtimeCrawlSignal();
  if (!signal || !base || base !== normalizeApiBase(getLocalServerBaseUrl()) || !sites.length) return;
  const key = getLocalServerApiKey();
  if (!await isCurrentEmbeddedServer(base, key) || signal.aborted) return;
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  try {
    await fetch(`${base}/api/v1/browse/report`, {
      signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      method: "POST",
      headers,
      body: JSON.stringify({
        sites: sites.map(({ id, title, href, blurb, linkLabel, performance }) => ({
          id,
          title,
          href,
          blurb,
          linkLabel,
          performance
        }))
      })
    });
  } catch {
    /* 离线或网络失败不影响本机池 */
  }
}

export async function reportBrowseLoadMetric(input: {
  href: string;
  title?: string;
  loadMs: number;
  ok: boolean;
}): Promise<void> {
  const base = browsePoolApiBase();
  const signal = realtimeCrawlSignal();
  if (!signal || !base || base !== normalizeApiBase(getLocalServerBaseUrl()) || !input.href) return;
  const key = getLocalServerApiKey();
  if (!await isCurrentEmbeddedServer(base, key) || signal.aborted) return;
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  try {
    await fetch(`${base}/api/v1/browse/perf`, {
      signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      method: "POST",
      headers,
      body: JSON.stringify({
        metrics: [
          {
            href: input.href,
            title: input.title,
            loadMs: Math.max(0, Math.round(input.loadMs)),
            ok: input.ok
          }
        ]
      })
    });
  } catch {
    /* 网络失败不影响本机体验 */
  }
}
