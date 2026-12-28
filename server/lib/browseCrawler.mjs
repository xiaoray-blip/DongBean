import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import { gunzip } from "node:zlib";
import { hostKey, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { allHosts, allSeedHrefs, upsertSite } from "./store.mjs";
import { evaluateSite, hasCrawlEval } from "./llmCrawlEval.mjs";
import { resolveModel } from "./modelRoutes.mjs";
import { preScreenSiteLocally, scoreDiscoveryCandidate } from "./localSiteModel.mjs";
import { checkRobotsForUrl } from "./robots.mjs";
import { analyzeDiscoveryHtml } from "./hubMining.mjs";
import { crawlGet, crawlNetworkPaused, withCrawlNetwork } from "./crawlLookup.mjs";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 DongniBrowsePool/1.0";
const FETCH_TIMEOUT_MS = 18000;
const MAX_BODY_BYTES = 900_000;
const REALTIME_FETCH_TIMEOUT_MS = 6500;
const REALTIME_MAX_BODY_BYTES = 420_000;
const DEFAULT_CONCURRENCY = 5;
const DEFAULT_MAX_NEW_HOSTS = 80;
const DEFAULT_SEED_REFRESH_LIMIT = 40;
const DEFAULT_QUALITY_MIN = 0.35;
const HOST_MIN_INTERVAL_MS = 2000;
const RETRYABLE_STATUS = new Set([429, 503]);

/** @type {{ running: boolean, fetched: number, added: number, failed: number, skippedLowQuality: number, evaluated: number, startedAt: number, finishedAt: number | null, lastError?: string }} */
export const crawlState = {
  running: false,
  fetched: 0,
  added: 0,
  failed: 0,
  skippedLowQuality: 0,
  evaluated: 0,
  startedAt: 0,
  finishedAt: null,
  lastError: undefined
};

/** @type {Map<string, number>} */
const hostLastFetch = new Map();

function stripHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(html) {
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripHtml(m[1]).slice(0, 160) : "";
}

/** 抽 meta 标签里的所有信号给 LLM —— 对 SPA 站点尤其关键（爱奇艺/B 站这种正文几乎为空的） */
function extractMetaSignals(html) {
  const src = String(html || "");
  const grab = (re) => {
    const m = src.match(re);
    return m ? m[1].replace(/\s+/g, " ").trim().slice(0, 200) : "";
  };
  return {
    description:
      grab(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      grab(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i),
    keywords:
      grab(/<meta[^>]+name=["']keywords["'][^>]+content=["']([^"']+)["']/i) ||
      grab(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']keywords["']/i),
    ogTitle:
      grab(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
      grab(/<meta[^>]+name=["']og:title["'][^>]+content=["']([^"']+)["']/i),
    ogDescription:
      grab(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
      grab(/<meta[^>]+name=["']og:description["'][^>]+content=["']([^"']+)["']/i),
    ogSiteName: grab(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i),
    ogType: grab(/<meta[^>]+property=["']og:type["'][^>]+content=["']([^"']+)["']/i),
    applicationName: grab(/<meta[^>]+name=["']application-name["'][^>]+content=["']([^"']+)["']/i),
    twitterTitle: grab(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i),
    twitterDescription: grab(/<meta[^>]+name=["']twitter:description["'][^>]+content=["']([^"']+)["']/i),
    ldJsonName: grab(/"name"\s*:\s*"([^"]+)"/),
    /** 抓第一个 h1，对很多站是核心栏目名 */
    h1: grab(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i)
  };
}

function extractLinks(html, baseUrl) {
  const out = new Set();
  // Only links intended for navigation, never stylesheet or script references.
  const re = /<a\b[^>]{0,2048}?\shref\s*=\s*["']([^"'#][^"']{0,2047})["']/gi;
  let m;
  const markup = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  while (out.size < 600 && (m = re.exec(markup)) !== null) {
    try {
      const u = new URL(m[1], baseUrl);
      if (u.protocol !== "https:") continue;
      u.hash = "";
      out.add(u.href);
    } catch {
      /* ignore */
    }
  }
  return [...out];
}

// Only the bounded desktop analyzer accepts compressed HTML. Check both
// transfer size and decoded size, never parse a prefix of a failed stream.
async function decodeBody(data, encoding, signal) {
  signal.throwIfAborted();
  if (encoding !== "gzip") return data.toString("utf8");
  return new Promise((resolve, reject) => {
    gunzip(data, { maxOutputLength: 1_300_000 }, (error, html) => {
      if (signal.aborted) return reject(signal.reason);
      if (error) return reject(Error(error.code === "ERR_BUFFER_TOO_LARGE" ? "body too large" : "invalid gzip body"));
      resolve(html.toString("utf8"));
    });
  });
}

function fetchText(url, opts = {}) {
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || FETCH_TIMEOUT_MS);
  const maxBodyBytes = Math.max(80_000, Number(opts.maxBodyBytes) || MAX_BODY_BYTES);
  return new Promise((resolve, reject) => {
    let phase = "connecting";
    const finishHandshake = () => { phase = "finished"; };
    const req = crawlGet(
      url,
      {
        timeout: timeoutMs,
        signal: opts.signal,
        acceptGzip: opts.discovery === true,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
        }
      },
      (res) => {
        finishHandshake();
        const status = res.statusCode;
        if (!status || status < 200 || status >= 300 || (opts.discovery && status !== 200)) {
          // Discard the body immediately. Adopt the next hop's promise before
          // closing so a late socket error cannot replace its result.
          res.on("error", reject);
          try {
            if (!(status >= 300 && status < 400 && res.headers.location)) throw new Error(`HTTP ${status}`);
            const next = new URL(res.headers.location, url).href;
            const hops = opts.redirects || 0;
            if (hops >= 5 || isPrivateOrLocalHost(next) || isBlockedHost(next) || opts.allowRedirect?.(next) === false) throw new Error("redirect refused");
            resolve(Promise.resolve().then(() => fetchChecked(next, 0, { ...opts, redirects: hops + 1 })));
          } catch (error) {
            reject(error);
          }
          res.destroy();
          return;
        }
        let failed = false;
        function stop(error) {
          if (failed) return;
          failed = true;
          reject(error);
          res.destroy();
        }
        res.on("error", stop);
        res.once("aborted", () => stop(Error("incomplete response")));
        const encoding = String(res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
        if (encoding !== "identity" && !(opts.discovery === true && encoding === "gzip")) {
          return stop(Error("unsupported content encoding"));
        }
        opts.onHeaders?.(res.headers, url);
        const chunks = [];
        let size = 0;
        res.on("data", (c) => {
          if (failed) return;
          size += c.length;
          if (size > maxBodyBytes) return stop(Error("body too large"));
          chunks.push(c);
        });
        res.on("end", () => {
          if (failed) return;
          if (res.complete === false) return stop(Error("incomplete response"));
          decodeBody(Buffer.concat(chunks), encoding, opts.signal).then(resolve, reject);
        });
      }
    );
    // Only a fresh desktop connection on its first hop can report a
    // handshake reset. The caller owns the decision and budget to retry.
    if (opts.discovery === true && !opts.redirects) {
      req.once("socket", socket => {
        if (req.reusedSocket || socket.encrypted !== true) return;
        socket.once("connect", () => {
          if (phase === "connecting") phase = "tls_handshake";
        });
        socket.once("secureConnect", finishHandshake);
        socket.once("timeout", finishHandshake);
      });
    }
    req.on("timeout", () => {
      finishHandshake();
      reject(new Error("timeout"));
      req.destroy();
    });
    req.on("error", error => {
      if (phase === "tls_handshake" && error?.code === "ECONNRESET" && !opts.signal.aborted) {
        reject(Object.assign(new Error("TLS handshake reset", { cause: error }), {
          code: error.code, crawlPhase: phase
        }));
      } else reject(error);
    });
  });
}

async function politeFetchText(url, attempt = 0, opts = {}) {
  return withCrawlNetwork(opts.signal, signal => fetchChecked(url, attempt, { ...opts, signal }));
}

async function fetchChecked(url, attempt, opts) {
  let host;
  let parsed;
  try {
    parsed = new URL(url);
    host = hostKey(parsed.href);
  } catch {
    throw new Error("invalid crawl URL");
  }

  opts.signal?.throwIfAborted();
  if (isPrivateOrLocalHost(url) || isBlockedHost(url)) throw new Error("invalid crawl destination");
  const robots = await checkRobotsForUrl(url, { required: opts.requireRobots, signal: opts.signal });
  opts.signal?.throwIfAborted();
  if (!robots.allowed) {
    const error = new Error(robots.reason || "robots disallowed");
    error.failureKind = robots.failureKind;
    throw error;
  }

  const last = hostLastFetch.get(host) || 0;
  const hostInterval = Math.max(
    250,
    Number(opts.hostIntervalMs) || HOST_MIN_INTERVAL_MS,
    robots.crawlDelayMs || 0
  );
  const wait = Math.max(0, hostInterval - (Date.now() - last));
  // Never let a very large Crawl-delay overflow setTimeout into a short wait.
  if (wait > 60_000) throw new Error("crawl delay exceeds request budget");
  hostLastFetch.set(host, Date.now() + wait);
  if (wait) await delay(wait, undefined, { signal: opts.signal });
  try {
    return await fetchText(url, opts);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const status = Number(msg.replace(/^HTTP\s+/i, ""));
    const maxRetries = Math.max(0, Number(opts.retries ?? 2));
    if (attempt < maxRetries && RETRYABLE_STATUS.has(status)) {
      await delay(4000 * (attempt + 1), undefined, { signal: opts.signal });
      return fetchChecked(url, attempt + 1, opts);
    }
    throw e;
  }
}

/**
 * 子域黑名单：这些子域几乎从不是用户该刷的内容站，往往是登录/支付/帮助/CDN/法律条款/管理后台等。
 * 一旦遇到，整站跳过——既保护 LLM 配额，也保护池子干净。
 */
const SUBDOMAIN_BLOCKLIST = new Set([
  // 账号/登录/注册
  "passport", "login", "signin", "register", "reg", "account", "auth", "sso",
  // 支付
  "pay", "tenpay", "alipay", "jdpay", "wxpay", "ipayment", "wallet",
  // 帮助/客服/协议/法律
  "help", "support", "faq", "service", "kefu", "terms", "legal", "rule", "rules",
  "policy", "policies", "agreement", "license", "privacy", "protocol",
  // 公司宣传/关于
  "about", "aboutus", "corporate", "corp", "ir", "investor", "career", "careers",
  // 管理后台/API/开放平台
  "admin", "manage", "console", "api", "open", "openapi", "developer", "developers",
  "dev", "ops", "internal", "back", "backend", "dashboard",
  // 备案/统计/广告
  "beian", "stat", "stats", "analytics", "tracking", "track", "ad", "ads", "adserver",
  // CDN/资源
  "cdn", "static", "assets", "img", "image", "images", "storage", "media",
  "upload", "uploads", "files", "download", "downloads", "dl", "res", "resource",
  // 营销/广告联盟
  "union", "promo", "promotion", "marketing", "affiliate",
  // 通信/反垃圾
  "mail", "email", "smtp", "anti-spam", "antispam"
]);

/** 路径黑名单：URL 路径里包含这些段就跳过 */
const PATH_BLOCKLIST_KW = [
  "/login", "/signin", "/register", "/account", "/passport", "/auth/",
  "/help", "/support", "/faq", "/service/", "/kefu", "/customer-service",
  "/terms", "/legal", "/policy", "/privacy", "/agreement", "/license",
  "/about", "/corporate", "/career", "/jobs/",
  "/admin", "/manage", "/console", "/api/", "/internal",
  "/beian", "/stat", "/track",
  "/cart", "/order", "/checkout", "/payment", "/pay/",
  "/upload", "/download/", "/dl/"
];

/** 已知"水站集群"主机正则：京东/淘宝/百度 等大厂的 N 百个子域，几乎都是后台/服务页 */
const LARGE_VENDOR_INFRA_RE = [
  /\.jdpay\./i,
  /\.alicdn\./i,
  /\.360buyimg\./i,
  /\.taobaocdn\./i,
  /^lzkj-/i,
  /^aligames-/i
];

function isInfraSubdomain(host) {
  const h = String(host || "").toLowerCase();
  if (LARGE_VENDOR_INFRA_RE.some((re) => re.test(h))) return true;
  const parts = h.split(".");
  // 取最左侧子域（如 cart.jd.com → cart；m.api.jd.com → m）
  if (parts.length < 3) return false;
  const sub = parts[0];
  if (SUBDOMAIN_BLOCKLIST.has(sub)) return true;
  // 也检查倒数第三段（如 ai-alimebot.lydaas.com 里"ai-alimebot"不太典型，但 api.x.com 这种 api 就是首段）
  return false;
}

function isInfraPath(href) {
  try {
    const p = new URL(href).pathname.toLowerCase();
    return PATH_BLOCKLIST_KW.some((kw) => p.includes(kw));
  } catch {
    return false;
  }
}

function isBrowsableUrl(href) {
  if (isPrivateOrLocalHost(href) || isBlockedHost(href)) return false;
  try {
    const u = new URL(href);
    const p = u.pathname.toLowerCase();
    if (/\.(jpg|jpeg|png|gif|webp|svg|ico|pdf|zip|exe|dmg|mp4|mp3|avi|woff2?|css|js)$/i.test(p)) {
      return false;
    }
    // 子域和路径黑名单：登录/支付/帮助/法律/CDN 等基础设施页
    if (isInfraSubdomain(u.hostname)) return false;
    if (isInfraPath(href)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function probeSite(href, opts = {}) {
  const startedAt = Date.now();
  let finalHref = href;
  let frameRestricted = false;
  let contentType = "";
  const html = await politeFetchText(href, 0, {
    ...opts,
    onHeaders(headers, url) {
      finalHref = url;
      contentType = headers["content-type"] || "";
      const ancestors = /(?:^|;)\s*frame-ancestors\s+([^;]+)/i.exec(headers["content-security-policy"] || "");
      frameRestricted = ancestors ? !ancestors[1].trim().split(/\s+/).includes("*") : /deny|sameorigin/i.test(headers["x-frame-options"] || "");
    }
  });
  if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) throw new Error("not an HTML page");
  const loadMs = Date.now() - startedAt;
  const header = opts.discovery ? html.slice(0, 64_000) : html;
  const title = extractTitle(header) || hostKey(href);
  const meta = extractMetaSignals(header);
  const page = { title, loadMs, meta, href: finalHref, frameRestricted };
  if (opts.discovery) {
    // Use the same visibility and work limits for ranking text, login
    // checks and link discovery. Do not re-scan the expanded markup.
    let bodyText = "";
    const discovery = analyzeDiscoveryHtml(html, finalHref, {
      expanded: true,
      onVisibleText(fragment) {
        if (bodyText.length >= 1500) return;
        const part = fragment.replace(/\s+/g, " ").trim();
        if (part) bodyText += (bodyText ? " " : "") + part.slice(0, 1500 - bodyText.length);
      }
    });
    const links = discovery.links.filter(link => !link.auxiliary).map(link => link.href);
    return { ...page, title: discovery.title || title, meta: { ...meta, h1: discovery.h1 || "" },
      discovery, links, bodyText: bodyText.slice(0, 1500) };
  }
  return { ...page, links: extractLinks(html, finalHref), bodyText: stripHtml(html).slice(0, 1500) };
}

export { politeFetchText, isBrowsableUrl };

function takeNextHref(discoveryQueue, refreshQueue) {
  if (discoveryQueue.length > 0) {
    // 优先级前沿（Priority Frontier）：每次挑分数最高的新域名抓取
    let bestIdx = 0;
    for (let i = 1; i < discoveryQueue.length; i++) {
      if (discoveryQueue[i].priority > discoveryQueue[bestIdx].priority) bestIdx = i;
    }
    const [picked] = discoveryQueue.splice(bestIdx, 1);
    return picked?.href;
  }
  return refreshQueue.shift();
}

/**
 * @param {{ concurrency?: number, maxNewHosts?: number, seedLimit?: number, seedRefreshLimit?: number, realtime?: boolean, fetchTimeoutMs?: number, maxBodyBytes?: number }} opts
 */
export async function runBrowseCrawl(opts = {}) {
  if (crawlNetworkPaused()) return { ok: false, error: "crawl_proxy_unverified" };
  if (opts.signal?.aborted) return { ok: false, error: "cancelled" };
  return withCrawlNetwork(opts.signal, signal => runCrawl({ ...opts, signal }));
}

async function runCrawl(opts) {
  if (crawlState.running) return { ok: false, error: "crawl_already_running" };

  // 安全护栏：未配 LLM 或质检开关关闭时，**不跑自动爬虫**。
  // 之前的行为是关质检仍会爬，结果池子被无 themeId 的杂站污染。
  // 现在的契约：关质检 = 不再自动找新站，想增长池子请用「换一换」（那个总是带质检）。
  // 用户主动点「立即采集一轮」也会被这条护栏拦——避免误触发污染。
  const effCheck = resolveModel("crawler");
  if (!hasCrawlEval() || effCheck.crawlEvalEnabled !== true) {
    return {
      ok: true,
      skipped: true,
      reason: !hasCrawlEval() ? "llm_not_configured" : "crawl_eval_disabled",
      fetched: 0,
      added: 0,
      failed: 0,
      evaluated: 0,
      skippedLowQuality: 0
    };
  }

  const realtime = opts.realtime === true;
  const concurrency = Math.max(1, Math.min(realtime ? 4 : 8, opts.concurrency || (realtime ? 3 : DEFAULT_CONCURRENCY)));
  const maxNewHosts = Math.max(1, opts.maxNewHosts || DEFAULT_MAX_NEW_HOSTS);
  const probeOpts = {
    signal: opts.signal,
    timeoutMs: opts.fetchTimeoutMs || (realtime ? REALTIME_FETCH_TIMEOUT_MS : FETCH_TIMEOUT_MS),
    maxBodyBytes: opts.maxBodyBytes || (realtime ? REALTIME_MAX_BODY_BYTES : MAX_BODY_BYTES),
    hostIntervalMs: realtime ? 650 : HOST_MIN_INTERVAL_MS,
    retries: realtime ? 0 : 2
  };
  const seedRefreshLimit = Math.max(
    5,
    opts.seedRefreshLimit ||
      Number(process.env.BROWSE_CRAWL_SEED_REFRESH) ||
      DEFAULT_SEED_REFRESH_LIMIT
  );
  const seeds = allSeedHrefs(opts.seedLimit || 400);
  if (!seeds.length) return { ok: false, error: "no_seeds" };

  // 大模型质检：配了 LLM key + 开关打开就启用，无论 realtime 还是全量。
  // 为什么不再因 realtime 跳过：跳过会让池子混进无 themeId 的杂站，污染主刷流。
  // realtime 下用更短的 LLM 超时，避免拖慢补池。
  const eff = resolveModel("crawler");
  const llmEval = hasCrawlEval() && eff.crawlEvalEnabled === true;
  const llmEvalTimeoutMs = realtime ? 4500 : 12_000;
  const qualityMin = eff.qualityMin;

  crawlState.running = true;
  crawlState.fetched = 0;
  crawlState.added = 0;
  crawlState.failed = 0;
  crawlState.skippedLowQuality = 0;
  crawlState.evaluated = 0;
  crawlState.startedAt = Date.now();
  crawlState.finishedAt = null;
  crawlState.lastError = undefined;

  const knownHosts = allHosts();
  /** @type {Set<string>} */
  const queuedHosts = new Set();
  /** @type {Map<string, number>} 主机连续失败熔断计数 */
  const hostFailures = new Map();
  /** @type {Array<{ href: string, priority: number }>} 未知域名优先级前沿 */
  const discoveryQueue = [];
  /** @type {string[]} 已知种子 — 仅用于发现外链，限量刷新 */
  const refreshQueue = seeds.filter(isBrowsableUrl).slice(0, seedRefreshLimit);

  const enqueueFromLinks = (links) => {
    if (crawlState.added >= maxNewHosts) return;
    for (const link of links) {
      if (crawlState.added >= maxNewHosts) break;
      if (!isBrowsableUrl(link)) continue;
      const host = hostKey(link);
      if (knownHosts.has(host) || queuedHosts.has(host)) continue;
      if ((hostFailures.get(host) || 0) >= 2) continue;
      queuedHosts.add(host);
      discoveryQueue.push({
        href: link,
        priority: scoreDiscoveryCandidate(link)
      });
      if (discoveryQueue.length > 600) {
        discoveryQueue.sort((a, b) => b.priority - a.priority);
        discoveryQueue.length = 400;
      }
    }
  };

  let active = 0;
  let stop = false;

  const worker = async () => {
    while (!stop && !opts.signal?.aborted) {
      if (crawlState.added >= maxNewHosts) return;
      const href = takeNextHref(discoveryQueue, refreshQueue);
      if (!href) return;
      try {
        const page = await probeSite(href, probeOpts);
        const { title, links, loadMs, bodyText, meta } = page;
        if (opts.signal?.aborted) return;
        if (page.frameRestricted || hostKey(page.href) !== hostKey(href)) continue;
        crawlState.fetched += 1;
        const host = hostKey(href);
        if (!knownHosts.has(host)) {
          // 预载本地小模型先做零延迟预检：垃圾站/登录墙/空壳页直接拦掉，不浪费远端大模型配额
          const localScreen = preScreenSiteLocally({
            host,
            href,
            title,
            bodyText,
            meta,
            loadMs,
            frameRestricted: page.frameRestricted
          });
          if (!localScreen.passPreScreen) {
            crawlState.skippedLowQuality += 1;
            queuedHosts.add(host);
            continue;
          }
          // 入库前大模型质检：低质 / 不适合刷 / 不可嵌入 / 主题未知 → 跳过入库
          let evaluation = null;
          if (llmEval) {
            try {
              evaluation = await evaluateSite(
                { href, title, bodyText, sampleLinks: links, meta },
                {
                  timeoutMs: llmEvalTimeoutMs,
                  signal: opts.signal,
                  forceTheme: localScreen.themeConfidence >= 0.22 && localScreen.themeId !== "other" ? localScreen.themeId : undefined
                }
              );
            } catch {
              evaluation = null;
            }
            if (evaluation) crawlState.evaluated += 1;
          }
          // 严格的入库条件（开启 LLM 质检时）：
          //  - 必须拿到 evaluation（否则就跳过，不再用启发式硬塞）
          //  - 主题必须不是 "other"（避免一堆无明确分类的站冲淡主题流）
          //  - 满足质量 / 嵌入 / 可刷 三项
          if (opts.signal?.aborted || crawlState.added >= maxNewHosts) return;
          if (llmEval && !evaluation) {
            crawlState.skippedLowQuality += 1;
            queuedHosts.add(host);
            enqueueFromLinks(links);
            continue;
          }
          if (
            evaluation &&
            (evaluation.qualityScore < qualityMin ||
              evaluation.suitableForSwipe === false ||
              evaluation.embeddable === false ||
              evaluation.themeId === "other")
          ) {
            crawlState.skippedLowQuality += 1;
            queuedHosts.add(host);
            enqueueFromLinks(links);
            continue;
          }
          const r = upsertSite({
            href,
            title,
            blurb: evaluation?.blurb || `自动采集 · ${host}`,
            themeId: evaluation?.themeId,
            qualityScore: evaluation?.qualityScore,
            embeddable: evaluation?.embeddable,
            lang: evaluation?.lang,
            source: "crawl",
            performance: { loadMs, ok: true }
          });
          if (r.added) {
            crawlState.added += 1;
            knownHosts.add(host);
          }
        } else {
          upsertSite({ href, title, source: "crawl-refresh", performance: { loadMs, ok: true } });
        }
        enqueueFromLinks(links);
        if (crawlState.added >= maxNewHosts) stop = true;
      } catch (e) {
        if (opts.signal?.aborted) return;
        crawlState.failed += 1;
        crawlState.lastError = e instanceof Error ? e.message : String(e);
        try {
          const failedHost = hostKey(href);
          if (failedHost) hostFailures.set(failedHost, (hostFailures.get(failedHost) || 0) + 1);
          if (knownHosts.has(failedHost)) upsertSite({ href, source: "crawl-fail", performance: { loadMs: probeOpts.timeoutMs, ok: false } });
        } catch {
          /* filtered / invalid href */
        }
      }
    }
  };

  await new Promise((resolve) => {
    let settled = false;
    const settle = () => {
      if (!settled) {
        settled = true;
        resolve(undefined);
      }
    };
    const pump = () => {
      if (opts.signal?.aborted) stop = true;
      while (active < concurrency && !stop && crawlState.added < maxNewHosts) {
        if (discoveryQueue.length + refreshQueue.length === 0) break;
        active += 1;
        worker()
          .catch(() => {
            crawlState.failed += 1;
          })
          .finally(() => {
            active -= 1;
            pump();
          });
      }
      // 本轮结束：没有在跑的 worker，且「队列抽空 / 已达新站上限 / 被主动停止」任一成立。
      // 注意达到上限或 stop 时队列里通常仍有未抓链接（left>0），不能只靠 left===0 判定，否则永挂。
      const left = discoveryQueue.length + refreshQueue.length;
      if (active === 0 && (stop || crawlState.added >= maxNewHosts || left === 0)) {
        settle();
      }
    };
    pump();
  });

  crawlState.running = false;
  crawlState.finishedAt = Date.now();
  if (opts.signal.aborted) return { ok: false, error: "cancelled" };
  return {
    ok: true,
    fetched: crawlState.fetched,
    added: crawlState.added,
    failed: crawlState.failed,
    evaluated: crawlState.evaluated,
    skippedLowQuality: crawlState.skippedLowQuality
  };
}

export function getCrawlStatus() {
  return { ...crawlState };
}
