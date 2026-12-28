const path = require("node:path");
const { URL, pathToFileURL } = require("node:url");
const {
  loadIndex,
  saveIndex,
  normalizeUrl,
  searchIndex,
  indexStats,
  addPageToInverted,
  MAX_STORED_PAGES
} = require("./crawlIndex.cjs");

const FETCH_TIMEOUT_MS = 20000;
const MAX_BODY_BYTES = 2_000_000;
const DEFAULT_MAX_PAGES = 15000;
const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_HOSTS = 320;
const CONCURRENCY = 10;
const HOST_MIN_INTERVAL_MS = 750;
const SITEMAP_PRIORITY = 120;
const SEED_PRIORITY = 95;
const DEPTH_PRIORITY_BASE = 85;

/** @type {ReturnType<typeof loadIndex> | null} */
let memIndex = null;
/** @type {string | null} */
let userDataPathRef = null;

/** @type {{ running: boolean, fetched: number, queued: number, failed: number, startedAt: number, sitemapUrls: number }} */
let crawlState = {
  running: false,
  fetched: 0,
  queued: 0,
  failed: 0,
  startedAt: 0,
  sitemapUrls: 0
};

/** @type {Array<{ url: string, depth: number, priority: number }>} */
const priorityQueue = [];
/** @type {Set<string>} */
const queuedUrls = new Set();
/** @type {Set<string>} */
const seenHosts = new Set();
/** @type {Set<string>} */
const sitemapFetchedHosts = new Set();

let stopRequested = false;
let activeWorkers = 0;

/** @type {{ maxPages: number, maxDepth: number, maxHosts: number, crossHost: boolean }} */
let crawlLimits = {
  maxPages: DEFAULT_MAX_PAGES,
  maxDepth: DEFAULT_MAX_DEPTH,
  maxHosts: DEFAULT_MAX_HOSTS,
  crossHost: true
};

function getIndex(userDataPath) {
  if (!memIndex || userDataPathRef !== userDataPath) {
    memIndex = loadIndex(userDataPath);
    userDataPathRef = userDataPath;
  }
  return memIndex;
}

function persist() {
  if (memIndex && userDataPathRef) saveIndex(userDataPathRef, memIndex);
}

/**
 * @param {string} html
 */
function stripHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @param {string} html
 */
function extractTitle(html) {
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripHtml(m[1]).slice(0, 200) : "";
}

/**
 * @param {string} html
 */
function extractMetaDescription(html) {
  const m = String(html || "").match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
  );
  return m ? stripHtml(m[1]).slice(0, 320) : "";
}

/**
 * @param {string} html
 */
function extractH1(html) {
  const m = String(html || "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? stripHtml(m[1]).slice(0, 160) : "";
}

/**
 * @param {string} html
 * @param {string} baseUrl
 */
function extractLinks(html, baseUrl) {
  const out = new Set();
  const re = /<a\b[^>]{0,2048}?\shref\s*=\s*["']([^"'#][^"']*)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const norm = normalizeUrl(new URL(m[1], baseUrl).href);
      if (norm) out.add(norm);
    } catch {
      /* ignore */
    }
  }
  return [...out];
}

/**
 * @param {string} xml
 */
function parseSitemapLocs(xml) {
  const out = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const norm = normalizeUrl(m[1].trim());
    if (norm) out.push(norm);
  }
  return out;
}

// The desktop app ships server/lib next to app.asar. Use exactly the same
// request policy as the background service, with no independent HTTP fallback.
let servicesPromise;
let networkPolicy;
let proxyRequired = false;
let crawlController;
let workController;

function service(name) {
  const root = process.versions.electron && process.type === "browser" && require("electron").app.isPackaged
    ? process.resourcesPath : path.resolve(__dirname, "..");
  return import(pathToFileURL(path.join(root,"server","lib",name+".mjs")).href);
}

function loadServices() {
  if (!servicesPromise) {
    servicesPromise = Promise.all([service("browseCrawler"),service("robots"),service("crawlLookup"),service("cn-filter")])
      .then(([crawler, robots, policy, filter]) => {
        networkPolicy = policy;
        networkPolicy.setCrawlProxyRequired(proxyRequired);
        return { crawler, robots, filter };
      });
  }
  return servicesPromise;
}

function setCrawlProxyRequired(required) {
  proxyRequired = Boolean(required);
  if (proxyRequired) stopCrawl();
  networkPolicy?.setCrawlProxyRequired(proxyRequired);
}

// Only the foreground IPC controller can grant this short lease after checking the
// user's proxy, active task and privacy choices. Never enable the background queue.
async function discoverWork({theme,anchors,excludeHosts,signal}) {
  if(!theme || !signal || signal.aborted || deferred) return {ok:false,error:"cancelled"};
  if(crawlState.running || workController) return {ok:false,error:"busy"};
  const ticket=new AbortController();
  workController=ticket;
  const lifetime=AbortSignal.any([ticket.signal,signal,AbortSignal.timeout(19400)]);
  async function run(){
    const [{crawler},{runAssistDiscover},{analyzeDiscoveryHtml},{isDiscoveryUrl},{discoveryScope}]=await Promise.all([
      loadServices(),service("assistDiscover"),service("hubMining"),service("discoveryProbe"),service("discoveryTarget")
    ]);
    if(lifetime.aborted||deferred)return {ok:false,error:"cancelled"};
    networkPolicy.setCrawlProxyRequired(false);
    const target={source:"manual",anchors,excludeHosts};
    if(networkPolicy.crawlNetworkPaused())return {ok:false,error:"crawl_proxy_unverified"};
    if(!discoveryScope(theme,target))return {ok:false,error:"invalid_target"};
    const {publicThemeQueries}=await service("llmThemeRecommend");
    if(lifetime.aborted||deferred)return {ok:false,error:"cancelled"};
    if(!publicThemeQueries(theme).length)return {ok:false,error:"invalid_theme"};
    const pages=await require("./workDirectory.cjs").directoryResults({anchors,excludeHosts,signal:lifetime},
      {politeFetchText:crawler.politeFetchText,analyzeDiscoveryHtml,isDiscoveryUrl});
    if(lifetime.aborted)return {ok:false,error:"cancelled"};
    if(pages.length)return {ok:true,probed:1,sites:pages};
    const r=await runAssistDiscover({theme,target,maxResults:5,signal:lifetime});
    if(lifetime.aborted)return {ok:false,error:"cancelled"};
    return r;
  }
  try{
    return await require("./providerBudget.cjs").waitForProvider(lifetime,run);
  } catch(error) {
    if(lifetime.aborted)return {ok:false,error:"cancelled"};
    throw error;
  } finally {
    if(workController===ticket) {
      workController=undefined;
      networkPolicy?.setCrawlProxyRequired(proxyRequired);
    }
  }
}

function allowedTarget(services, from, href) {
  if (services.filter.isPrivateOrLocalHost(href) || services.filter.isBlockedHost(href)) return false;
  const target = new URL(href).hostname;
  if (!crawlLimits.crossHost && target !== new URL(from).hostname) return false;
  return seenHosts.has(target) || seenHosts.size < crawlLimits.maxHosts;
}

async function fetchPublic(services, url, signal) {
  while(deferred&&!signal.aborted)await new Promise(resolve=>waiting.add(resolve));
  signal.throwIfAborted();
  // Reserve each host before its own robots and page requests, even on
  // intermediate redirects and sitemaps served from a different origin.
  const admit = href => {
    if (!allowedTarget(services, url, href)) return false;
    seenHosts.add(new URL(href).hostname);
    return true;
  };
  if (!admit(url)) throw new Error("invalid crawl target");
  let finalUrl;
  const text = await services.crawler.politeFetchText(url, 0, {
    signal,
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBodyBytes: MAX_BODY_BYTES,
    hostIntervalMs: HOST_MIN_INTERVAL_MS,
    retries: 0,
    requireRobots: true,
    allowRedirect: admit,
    onHeaders: (_headers, href) => { finalUrl = href; }
  });
  signal.throwIfAborted();
  if (!finalUrl || !allowedTarget(services, url, finalUrl)) throw new Error("invalid final crawl target");
  return { text, finalUrl };
}

async function enqueueSitemapsForHost(userDataPath, services, origin, signal) {
  if (sitemapFetchedHosts.has(origin) || crawlLimits.maxDepth < 1 || crawlState.fetched >= crawlLimits.maxPages) return;
  sitemapFetchedHosts.add(origin);
  while(deferred&&!signal.aborted)await new Promise(resolve=>waiting.add(resolve));
  signal.throwIfAborted();
  const hints = await services.robots.readSitemapHints(origin + "/");
  const candidates = new Set([...hints.slice(0, 16), origin + "/sitemap.xml", origin + "/sitemap_index.xml"]);
  for (const smUrl of candidates) {
    if (signal.aborted || crawlState.fetched >= crawlLimits.maxPages) return;
    if (!allowedTarget(services, origin, smUrl)) continue;
    try {
      const { text } = await fetchPublic(services, smUrl, signal);
      if (signal.aborted) return;
      for (const loc of parseSitemapLocs(text).slice(0, 800)) {
        if (!allowedTarget(services, origin, loc)) continue;
        crawlState.sitemapUrls++;
        enqueueUrl(loc, 1, SITEMAP_PRIORITY, userDataPath);
      }
    } catch {
      // Optional sitemap unavailable. No alternate transport or retry.
    }
  }
}

/**
 * @param {string} url
 * @param {number} depth
 * @param {number} priority
 * @param {string} userDataPath
 */
function enqueueUrl(url, depth, priority, userDataPath) {
  const norm = normalizeUrl(url);
  if (!norm) return;
  const index = getIndex(userDataPath);
  if (queuedUrls.has(norm) || index.pages[norm]) return;
  if (depth > crawlLimits.maxDepth) return;
  if (queuedUrls.size + crawlState.fetched >= crawlLimits.maxPages) return;

  try {
    const host = new URL(norm).hostname;
    if (!seenHosts.has(host) && seenHosts.size >= crawlLimits.maxHosts) return;
    const p = new URL(norm).pathname.toLowerCase();
    if (/\.(jpg|jpeg|png|gif|webp|svg|ico|pdf|zip|exe|dmg|mp4|mp3|avi|woff2?|css|js)$/i.test(p)) {
      return;
    }
  } catch {
    return;
  }

  queuedUrls.add(norm);
  priorityQueue.push({ url: norm, depth, priority });
  priorityQueue.sort((a, b) => b.priority - a.priority);
  crawlState.queued = priorityQueue.length;
}

function dequeue() {
  const item = priorityQueue.shift();
  if (item) queuedUrls.delete(item.url);
  crawlState.queued = priorityQueue.length;
  return item;
}

function linkPriority(fromDepth) {
  return Math.max(10, DEPTH_PRIORITY_BASE - fromDepth * 12);
}

/**
 * @param {string} userDataPath
 * @param {string} url
 * @param {number} depth
 */
async function processOne(userDataPath, url, depth) {
  const norm = normalizeUrl(url);
  if (!norm) return;
  const index = getIndex(userDataPath);
  if (index.pages[norm]) return;

  const signal = crawlController.signal;
  const services = await loadServices();
  signal.throwIfAborted();
  // politeFetchText enforces robots for this URL and every redirect.
  const { text: html, finalUrl } = await fetchPublic(services, norm, signal);
  signal.throwIfAborted();
  const u = new URL(finalUrl);
  // A canonical tag is untrusted metadata. Attribute the document to the URL actually fetched.
  const indexUrl = normalizeUrl(finalUrl);
  if (!indexUrl || index.pages[indexUrl] || crawlState.fetched >= crawlLimits.maxPages) return;

  const title = extractTitle(html) || extractH1(html) || u.hostname;
  const meta = extractMetaDescription(html);
  const h1 = extractH1(html);
  const body = stripHtml(html);
  const text = [meta, h1, body].filter(Boolean).join(" ").slice(0, 16000);
  const links = extractLinks(html, finalUrl);

  const page = {
    url: indexUrl,
    title,
    text,
    host: new URL(indexUrl).hostname.replace(/^www\./i, ""),
    fetchedAt: Date.now(),
    outLinks: links.length
  };
  index.pages[indexUrl] = page;
  addPageToInverted(index, indexUrl, page);
  crawlState.fetched += 1;

  if (crawlState.fetched % 40 === 0) persist();

  for (const link of links) {
    if (stopRequested || depth >= crawlLimits.maxDepth || priorityQueue.length + crawlState.fetched >= crawlLimits.maxPages) break;
    if (!allowedTarget(services, finalUrl, link)) continue;
    enqueueUrl(link, depth + 1, linkPriority(depth), userDataPath);
  }
  // Keep the worker alive until sitemap jobs have joined the queue.
  await enqueueSitemapsForHost(userDataPath, services, u.origin, signal);
}

// A temporary quiet interval only parks the existing crawl queue. A proxy
// change, privacy switch or explicit stop always discards that queue.
let deferred=false, parked=null;
const waiting=new Set();
function releaseWorkers(){
  for(const resume of waiting)resume();
  waiting.clear();
}
function setDeferred(value) {
  deferred=value===true;
  if(deferred)workController?.abort();
  if(!deferred){
    releaseWorkers();
    if(parked)parked();
  }
}
function pump(userDataPath) {
  parked=null;
  if (stopRequested || !crawlState.running) {
    if (activeWorkers === 0) {
      crawlState.running = false;
      crawlState.queued = priorityQueue.length;
      persist();
    }
    return;
  }

  if (deferred && priorityQueue.length) {
    parked=()=>pump(userDataPath);
    return;
  }
  const index = getIndex(userDataPath);
  while (activeWorkers < CONCURRENCY && priorityQueue.length > 0) {
    if (crawlState.fetched >= crawlLimits.maxPages) {
      stopCrawl();
      break;
    }
    const item = dequeue();
    if (!item) break;
    if (index.pages[item.url]) continue;

    activeWorkers += 1;
    void processOne(userDataPath, item.url, item.depth)
      .catch(() => {
        if (!stopRequested) crawlState.failed += 1;
      })
      .finally(() => {
        activeWorkers -= 1;
        pump(userDataPath);
      });
  }

  if (priorityQueue.length === 0 && activeWorkers === 0) {
    crawlState.running = false;
    crawlState.queued = 0;
    persist();
    return;
  }

  if (activeWorkers === 0 && priorityQueue.length > 0) {
    setTimeout(() => pump(userDataPath), 30);
  }
}

/**
 * @param {string} userDataPath
 * @param {string[]} seeds
 * @param {Partial<typeof crawlLimits>} limits
 */
function startCrawl(userDataPath, seeds, limits = {}) {
  if (proxyRequired) return { ok: false, error: "crawl_proxy_unverified" };
  if (workController) return {ok:false,error:"crawl_already_running"};
  if (crawlState.running) return { ok: false, error: "crawl_already_running" };
  crawlController = new AbortController();
  crawlLimits = { ...crawlLimits, ...limits };
  stopRequested = false;
  crawlState = {
    running: true,
    fetched: 0,
    queued: 0,
    failed: 0,
    startedAt: Date.now(),
    sitemapUrls: 0
  };
  priorityQueue.length = 0;
  queuedUrls.clear();
  seenHosts.clear();
  sitemapFetchedHosts.clear();

  const index = getIndex(userDataPath);
  for (const seed of seeds) {
    enqueueUrl(seed, 0, SEED_PRIORITY, userDataPath);
  }
  crawlState.queued = priorityQueue.length;
  if (!priorityQueue.length) {
    crawlState.running = false;
    return { ok: false, error: "no_valid_seeds" };
  }
  pump(userDataPath);
  return { ok: true };
}

function stopCrawl() {
  workController?.abort();
  stopRequested = true;
  crawlController?.abort();
  releaseWorkers();
  priorityQueue.length = 0;
  queuedUrls.clear();
  crawlState.queued = 0;
  if(parked)parked();
  return { ok: true };
}

/**
 * @param {string} userDataPath
 * @param {string} query
 * @param {number} limit
 */
function crawlSearch(userDataPath, query, limit = 32) {
  const index = getIndex(userDataPath);
  return searchIndex(index, query, limit);
}

/**
 * @param {string} userDataPath
 */
function getCrawlStatus(userDataPath) {
  const index = getIndex(userDataPath);
  return {
    ...crawlState,
    deferred,
    ...indexStats(index),
    proxyPaused: proxyRequired || Boolean(process.env.BROWSE_CRAWL_PROXY),
    limits: crawlLimits,
    maxStored: MAX_STORED_PAGES,
    tier: "local-bm25",
    googleParity: false
  };
}

const DEFAULT_SEEDS = [
  "https://zh.wikipedia.org/wiki/Wikipedia:首页",
  "https://developer.mozilla.org/zh-CN/",
  "https://www.excalidraw.com/",
  "https://app.diagrams.net/",
  "https://regex101.com/",
  "https://vscode.dev/",
  "https://www.w3schools.com/",
  "https://developer.chrome.com/",
  "https://search.bilibili.com/",
  "https://www.zhihu.com/",
  "https://github.com/explore",
  "https://juejin.cn/",
  "https://stackoverflow.com/questions",
  "https://news.ycombinator.com/",
  "https://arxiv.org/"
];

module.exports = {
  discoverWork,
  setDeferred,
  setCrawlProxyRequired,
  startCrawl,
  stopCrawl,
  crawlSearch,
  getCrawlStatus,
  getIndex,
  persist,
  DEFAULT_SEEDS,
  DEFAULT_MAX_PAGES
};
