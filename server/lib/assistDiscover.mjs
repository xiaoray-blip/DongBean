import { URL } from "node:url";
import { discoveryScope } from "./discoveryTarget.mjs";
import { analyzeDiscoveryHtml, anchorRelevance, mineHub } from "./hubMining.mjs";
import { findDeepEntry, hasEntryCandidate, isDeepEntryUrl } from "./deepEntry.mjs";
import { crawlNetworkPaused, withCrawlNetwork } from "./crawlLookup.mjs";
import { hostKey } from "./cn-filter.mjs";
import { politeFetchText } from "./browseCrawler.mjs";
import { discoveryFetchOptions, probeDiscoveryPage, isDiscoveryUrl } from "./discoveryProbe.mjs";
import { upsertSite, allHosts, listSites } from "./store.mjs";
import { publicThemeQueries } from "./llmThemeRecommend.mjs";
import { scoreDiscoveryCandidate, screenDiscoveryPage } from "./localSiteModel.mjs";
import { resolveModel } from "./modelRoutes.mjs";

const DEFAULT_MAX_PROBE = 6;
const DEFAULT_MAX_RESULTS = 8;
const DEFAULT_CONCURRENCY = 2;
const DISCOVER_TIMEOUT_MS = 28_000;
const COOLDOWN_MS = 6_000;
const FAILED_HOST_MS = 15 * 60_000;
const themeCache = new Map();
const blockedUntil = new Map();
let currentJob = null;

function rememberFailure(host) {
  if (blockedUntil.size >= 1024) blockedUntil.delete(blockedUntil.keys().next().value);
  blockedUntil.set(host, Date.now() + FAILED_HOST_MS);
}

/** @type {{ running: boolean, startedAt: number, finishedAt: number | null, lastError?: string }} */
export const assistDiscoverState = {
  running: false,
  startedAt: 0,
  finishedAt: null,
  lastError: undefined
};

function bingSearchUrl(query) {
  const u = new URL("https://cn.bing.com/search");
  u.searchParams.set("q", query);
  u.searchParams.set("setlang", "zh-Hans");
  return u.href;
}

function baiduSearchUrl(query) {
  const u = new URL("https://www.baidu.com/s");
  u.searchParams.set("wd", query);
  u.searchParams.set("rn", "20");
  return u.href;
}

function extractBingResultLinks(html) {
  const out = new Set();
  const re = /<h2[^>]*>\s*<a[^>]+href="(https:\/\/[^"]+)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1].replace(/&amp;/g, "&");
    if (isDiscoveryUrl(href)) out.add(href);
  }
  return [...out];
}

function extractBaiduResultLinks(html) {
  const out = new Set();
  const muRe = /\bmu="(https:\/\/[^"]+)"/gi;
  let m;
  while ((m = muRe.exec(html)) !== null) {
    const href = m[1].replace(/&amp;/g, "&");
    if (isDiscoveryUrl(href)) out.add(href);
  }
  const hrefRe = /<a[^>]+href="(https:\/\/(?!www\.baidu\.com)[^"]+)"[^>]*>/gi;
  while ((m = hrefRe.exec(html)) !== null) {
    const href = m[1].replace(/&amp;/g, "&");
    if (isDiscoveryUrl(href)) out.add(href);
  }
  return [...out];
}

function searchTasks(queries, signal, scope, candidates) {
  const engines = [
    { url: bingSearchUrl, extract: extractBingResultLinks },
    { url: baiduSearchUrl, extract: extractBaiduResultLinks }
  ];
  const sources = [];
  for (const engine of engines) {
    let index = 0;
    const search = async () => {
      const query = queries[index++];
      const links = new Map();
      try {
        const url = engine.url(query);
        if (scope.excludes(url)) return;
        const html = await politeFetchText(url, 0, {
          ...discoveryFetchOptions(signal),
          allowRedirect: next => !scope.excludes(next) && new URL(next).origin === new URL(url).origin
        });
        // Preserve the search engine's result filter. Labels influence local
        // probe order only, and never become the next public search query.
        const labels = new Map();
        if (scope.anchors.length) {
          for (const { href, text } of analyzeDiscoveryHtml(html, url).links) {
            if (text && !labels.has(href)) labels.set(href, text);
          }
        }
        for (const href of engine.extract(html)) {
          if (links.size >= 512) break;
          const text = labels.get(new URL(href).href);
          if (text || !links.has(href)) links.set(href, { href, text: text ?? "" });
        }
      } catch {
        // Never retry a denied or unavailable engine through another URL.
        return;
      }
      if (signal.aborted) return;
      candidates.add(links.values());
      if (index < queries.length) sources.push(search);
    };
    sources.push(search);
  }
  return sources;
}

// Public seeds only. Never turn a private host hint into a fetch destination.
function seedTasks(theme, signal, scope, allowed, accept) {
  const seeds = listSites(0, 24, theme).sites.filter(s =>
    allowed(s.href) && (blockedUntil.get(hostKey(s.href)) ?? 0) <= Date.now());
  if (!seeds.length) return [];
  const start = Math.floor(Date.now() / 300_000) % seeds.length;
  const selected = seeds.slice(start).concat(seeds.slice(0, start));
  if (scope.anchors.length) {
    const match = s => anchorRelevance(s.title + " " + (s.blurb || ""), scope.anchors);
    selected.sort((a, b) => match(b) - match(a));
  }
  return selected.slice(0, 2).map(seed => async () => {
    const host = hostKey(seed.href);
    let page;
    try {
      page = await probeDiscoveryPage(seed.href, {
        signal, desktop: scope.local,
        allowRedirect: next => allowed(next) && hostKey(next) === host
      });
    } catch (error) {
      if (!signal.aborted && error.message !== "redirect refused") rememberFailure(host);
      return;
    }
    if (!signal.aborted && !page.frameRestricted && allowed(page.href) && hostKey(page.href) === host) accept(page);
  });
}

function tokenizeQuery(q) {
  return String(q || "")
    .toLowerCase()
    .split(/[\s,，、|/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreSite(title, host, queries) {
  const hay = `${title} ${host}`.toLowerCase();
  let score = 0;
  for (const q of queries) {
    for (const token of tokenizeQuery(q)) {
      if (hay.includes(token)) score += 1.2;
    }
    if (hay.includes(q.toLowerCase().slice(0, 12))) score += 0.8;
  }
  return score;
}

function normalizeQueries(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const q of raw) {
    const t = String(q || "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 120);
    if (t.length < 2 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 2) break;
  }
  return out;
}

function canonical(href) {
  const url = new URL(href);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

// Keep the best link per host and re-rank any hub children within the original
// probe budget. Public theme requests still omit hosts already in the pool.
function frontier(theme, scope, allowed) {
  const known = theme ? allHosts() : new Set();
  const pending = new Map();
  const preferred = theme ? [theme] : [];
  function eligibleHost(href) {
    if (!allowed(href)) return;
    const host = hostKey(href);
    if (!known.has(host) && (blockedUntil.get(host) ?? 0) <= Date.now()) return host;
  }
  return {
    mine(page) {
      // Exclusions affect the top ten, not the directory's layout evidence.
      return mineHub(page, scope.anchors, href => !!eligibleHost(href));
    },
    add(links) {
      for (const link of links) {
        const raw = typeof link === "string" ? link : link.href;
        const host = eligibleHost(raw);
        if (!host) continue;
        const href = canonical(raw);
        const title = typeof link === "string" ? "" : link.text;
        const relevance = anchorRelevance(title + " " + href, scope.anchors);
        const priority = scoreDiscoveryCandidate({href, title}, preferred) + relevance;
        const existing = pending.get(host);
        if (!existing || existing.priority < priority) pending.set(host, { href, priority });
      }
    },
    take() {
      let best;
      for (const item of pending.values()) {
        if (!best || item.priority > best.priority) best = item;
      }
      if (best) {
        const host = hostKey(best.href);
        pending.delete(host);
        known.add(host);
      }
      return best;
    }
  };
}

// Mirror hasLiveQuality and normalizeCandidate for measured discovery results.
// These are necessary conditions, not a substitute for the client's ranking.
function meetsLiveThresholds(screen, page) {
  return screen != null && Math.round(screen.qualityScore * 100) >= 70 &&
    Number.isFinite(page.loadMs) && page.loadMs >= 0 && page.loadMs <= 8500;
}

async function discover({ theme, queries, maxProbe, lifetime, deadline, scope }) {
  const stop = new AbortController();
  const signal = AbortSignal.any([lifetime, deadline, stop.signal]);
  const allowed = href => isDiscoveryUrl(href) && !scope.excludes(href);
  const candidates = frontier(theme, scope, allowed);
  const sites = [];
  const landingPages = [];
  const qualityMin = resolveModel("crawler").qualityMin;
  let added = 0, failed = 0, probed = 0, skippedLowQuality = 0;
  let deepProbes = 0, directEntries = 0, hubs = 0;
  const sources = searchTasks(queries, signal, scope, candidates);
  // Snapshot public seeds before any candidates are written to the pool.
  const seeds = theme ? seedTasks(theme, signal, scope, allowed, page => {
    const mined = scope.local && candidates.mine(page);
    if (mined) hubs++;
    candidates.add(mined || page.discovery?.links.filter(link => !link.auxiliary) || page.links);
    // The public GET already includes this host. Reuse its response to look
    // for an upgrade, without letting arbitrary known-host links bypass dedup.
    if (scope.local && !mined && hasEntryCandidate(page, allowed)) {
      landingPages.push({ href: page.href, page });
    }
  }) : [];
  if (scope.local && seeds.length) sources.splice(1, 0, seeds.shift());
  sources.push(...seeds);

  async function verify(item) {
    const host = hostKey(item.href);
    const onSite = href => allowed(href) && hostKey(href) === host;
    let page;
    try {
      page = item.page ?? await probeDiscoveryPage(item.href, {
        signal, desktop: scope.local, allowRedirect: onSite
      });
    } catch (error) {
      if (signal.aborted) return;
      failed++;
      // A redirect may be excluded only for the current target.
      if (error.message !== "redirect refused") rememberFailure(host);
      return;
    }
    if (signal.aborted) return;
    if (!onSite(page.href) || page.frameRestricted) {
      // A browser-only frame restriction is not an outage of the host.
      skippedLowQuality++;
      return;
    }
    const screen = candidate => screenDiscoveryPage({ ...candidate, host }, theme, qualityMin);
    let result = screen(page);
    let directEntry = false;
    if (scope.local) {
      const children = !item.page && candidates.mine(page);
      if (children) {
        hubs++;
        candidates.add(children);
        return;
      }
      const protectHomepage = meetsLiveThresholds(result, page);
      const child = await findDeepEntry(page, {
        signal, allowed: onSite, anchors: scope.anchors,
        probe: async href => {
          if (deepProbes >= 4) throw Error("deep probe budget");
          deepProbes++;
          const next = await probeDiscoveryPage(href, {
            signal, desktop: true,
            allowRedirect: dest => onSite(dest) && isDeepEntryUrl(dest, page.href)
          });
          // A weaker child may still serve the assistant when no live homepage
          // exists. Otherwise let the second choice compete within the same cap.
          const nextResult = screen(next);
          if (!nextResult || (protectHomepage && !meetsLiveThresholds(nextResult, next))) return null;
          return next;
        }
      }).catch(error => {
        // Optional deep navigation must not discard an already qualified
        // homepage when the job runs out of time.
        if (!deadline.aborted) throw error;
        return null;
      });
      if (lifetime.aborted || stop.signal.aborted) return;
      if (item.page && !child) return;
      if (child) {
        page = child;
        result = screen(child);
        directEntry = true;
        directEntries++;
      }
    }
    if (!result || !onSite(page.href)) {
      skippedLowQuality++;
      return;
    }
    const href = canonical(page.href);
    const title = page.title.slice(0, 120);
    const blurb = (page.meta.description || page.meta.ogDescription || title).slice(0, 120);
    let id;
    if (scope.local) {
      // A personalized selection does not belong in the unauthenticated
      // shared /sites feed or in its persistent store.
      id = "local-" + host;
    } else {
      const stored = upsertSite({
        href, title, blurb, linkLabel: "打开", source: "assist-discover",
        themeId: result.themeId === "other" ? undefined : result.themeId,
        qualityScore: result.qualityScore, embeddable: true,
        performance: { loadMs: page.loadMs, ok: true }
      });
      if (!stored.site || stored.site.embeddable === false || (theme && !stored.added)) return;
      if (stored.added) added++;
      id = stored.site.id;
    }
    const relevance = anchorRelevance(title + " " + blurb + " " + page.bodyText, scope.anchors);
    const score = result.score + (theme ? 0.4 * relevance : scoreSite(title, host, queries));
    sites.push({ id, title, href, blurb, linkLabel: "打开", ...result, loadMs: page.loadMs, score,
      ...(directEntry ? { directEntry: true } : {}) });
  }

  // Alternate early sources with verification. Reserve one slot per
  // outstanding first-pass source so a fast engine cannot spend all six.
  // Later queries are only a fallback once the ranked inputs run out.
  const firstPass = scope.local ? sources.splice(0) : [];
  let pendingSources = 0;
  let preferSource = false;
  function nextTask() {
    if (maxProbe - probed <= pendingSources) return;
    if (!preferSource || !firstPass.length) {
      const item = landingPages.shift() ?? candidates.take();
      if (item) {
        probed++;
        preferSource = true;
        return () => verify(item);
      }
    }
    const first = firstPass.shift();
    if (!first) return sources.shift();
    preferSource = false;
    pendingSources++;
    return () => first().finally(() => pendingSources--);
  }

  // A failed worker must stop its sibling before releasing the job lock.
  const running = new Set();
  let failure;
  while (!signal.aborted && probed < maxProbe) {
    const task = nextTask();
    if (task) {
      const job = task().catch(error => {
        if (!signal.aborted) {
          failure = error;
          stop.abort();
        }
      }).finally(() => running.delete(job));
      running.add(job);
      if (running.size < DEFAULT_CONCURRENCY) continue;
    }
    if (!running.size) break;
    await Promise.race(running);
  }
  await Promise.all(running);
  if (failure) throw failure;
  sites.sort((a, b) => b.score - a.score || a.href.localeCompare(b.href));
  return { ok: true, sites, probed, added, failed, skippedLowQuality, queries,
    ...(scope.local ? { hubs, deepProbes, directEntries } : {}) };
}

// Joining or closing one browser must not cancel another's shared request.
function subscribe(job, signal) {
  job.subscribers++;
  return new Promise(resolve => {
    let finished = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", cancel);
      job.subscribers--;
      if (!job.subscribers && currentJob === job) job.controller.abort();
      resolve(result);
    };
    const cancel = () => finish({ ok: false, error: "cancelled" });
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    job.promise.then(finish);
  });
}

export async function runAssistDiscover(opts = {}) {
  if (crawlNetworkPaused()) return { ok: false, error: "crawl_proxy_unverified" };
  const theme = opts.theme === undefined ? "" : typeof opts.theme === "string" ? opts.theme.trim() : "";
  if (opts.theme !== undefined && (!theme || !publicThemeQueries(theme).length)) {
    return { ok: false, error: "invalid_theme" };
  }
  const scope = discoveryScope(theme, opts.target);
  if (!scope) return { ok: false, error: "invalid_target" };
  // Only allowlisted public labels feed the automatic path. Never derive a
  // search query from history, page content or arbitrary text on this path.
  const queries = theme ? publicThemeQueries(theme) : normalizeQueries(opts.queries);
  if (!queries.length) return { ok: false, error: "no_queries" };
  if (opts.signal?.aborted) return { ok: false, error: "cancelled" };
  const maxProbe = theme ? DEFAULT_MAX_PROBE : Math.max(2, Math.min(10, Math.floor(opts.maxProbe) || DEFAULT_MAX_PROBE));
  const maxResults = Math.max(1, Math.min(12, Math.floor(opts.maxResults) || DEFAULT_MAX_RESULTS));
  const now = Date.now();
  const cached = theme && themeCache.get(scope.key);
  if (cached && cached.until > now) {
    return { ...cached.result, cached: true, added: 0, probed: 0, sites: cached.result.sites.slice(0, maxResults) };
  }
  if (currentJob && (!theme || currentJob.key !== scope.key || currentJob.controller.signal.aborted)) {
    return { ok: false, error: "assist_discover_running", pending: true };
  }
  if (!currentJob) {
    const remaining = assistDiscoverState.startedAt + COOLDOWN_MS - now;
    if (remaining > 0) return { ok: false, error: "cooldown", retryAfterMs: remaining };
    const controller = new AbortController();
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), DISCOVER_TIMEOUT_MS);
    Object.assign(assistDiscoverState, { running: true, startedAt: now, finishedAt: null, lastError: undefined });
    const promise = withCrawlNetwork(controller.signal, async lifetime => {
      try {
        const result = await discover({ theme, queries, maxProbe, lifetime, deadline: deadline.signal, scope });
        if (!deadline.signal.aborted) return result;
        return result.sites.length ? { ...result, partial: true } : { ok: false, error: "timeout" };
      } finally {
        // A proxy change or final subscriber leaving supersedes any partial result.
        if (lifetime.aborted) controller.abort();
      }
    })
      .then(result => {
        if (controller.signal.aborted) return { ok: false, error: "cancelled" };
        if (theme && result.ok && !result.partial) {
          if (themeCache.size >= 48) themeCache.delete(themeCache.keys().next().value);
          themeCache.set(scope.key, { result, until: Date.now() + (result.sites.length ? 300_000 : 60_000) });
        }
        return result;
      })
      .catch(() => {
        if (controller.signal.aborted || crawlNetworkPaused()) return { ok: false, error: "cancelled" };
        assistDiscoverState.lastError = "assist_discover_failed";
        return { ok: false, error: assistDiscoverState.lastError };
      })
      .finally(() => {
        clearTimeout(timer);
        currentJob = null;
        assistDiscoverState.running = false;
        assistDiscoverState.finishedAt = Date.now();
      });
    currentJob = { key: scope.key, promise, controller, subscribers: 0 };
  }
  const result = await subscribe(currentJob, opts.signal);
  return result.ok ? { ...result, sites: result.sites.slice(0, maxResults) } : result;
}

export function getAssistDiscoverStatus() {
  return { ...assistDiscoverState };
}
