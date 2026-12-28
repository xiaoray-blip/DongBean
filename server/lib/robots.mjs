/**
 * robots.txt 解析与校验（合规：默认尊重站点 robots 规则）。
 * 设 BROWSE_RESPECT_ROBOTS=0 可关闭（仅建议本地调试，勿用于生产爬取）。
 */

import { URL } from "node:url";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { crawlGet, withCrawlNetwork } from "./crawlLookup.mjs";
import { isPrivateOrLocalHost, isBlockedHost } from "./cn-filter.mjs";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;
const MAX_RULE_BYTES = 256_000;
const gunzipRules = promisify(gunzip);
const BOT_TOKENS = ["dongnibrowsepool", "dongni", "*"];

/** @typedef {{ agents: string[], allow: string[], disallow: string[], crawlDelay?: number, explicitAgent?: boolean, hasExtensionBan?: boolean }} RuleGroup */
/** @type {Map<string, { fetchedAt: number, groups: RuleGroup[], crawlDelay?: number, extensionBans: Set<string> }>} */
const cache = new Map();
const inflight = new Map();

function respectRobotsEnabled() {
  return process.env.BROWSE_RESPECT_ROBOTS !== "0";
}

class RobotsFetchError extends Error {}

function failureKind(error) {
  if (error instanceof RobotsFetchError) return error.message;
  if (error?.message === "crawl lookup timeout" || error?.code === "ETIMEDOUT" ||
      error?.code === "ABORT_ERR" || error?.name === "AbortError") return "timeout";
  if (["non-public crawl address", "non-public DoH address", "unverified crawl network",
    "invalid crawl hostname", "invalid DoH response", "invalid DoH hostname",
    "no crawl address for requested family"].includes(error?.message)) return "dns_policy";
  return "transport";
}

// Only canonicalizations of a static robots file are eligible. An arbitrary
// same-origin login or error page cannot stand in for the origin's rules.
function redirectTarget(url, location) {
  if (typeof location === "string" && location.length <= 2048 && !/[\s\\@#%]/.test(location)) {
    let next;
    try { next = new URL(location, url); } catch { throw new RobotsFetchError("redirect"); }
    if (next.origin === new URL(url).origin && next.href.length <= 2048 &&
        !isPrivateOrLocalHost(next.href) && !isBlockedHost(next.href) &&
        /^(?:\/[\w.-]+)*\/robots\.txt\/?$/i.test(next.pathname) &&
        (!next.search || /^\?v=\d{1,16}$/.test(next.search))) return next.href;
  }
  throw new RobotsFetchError("redirect");
}

async function fetchRobots(origin, signal) {
  const deadline = performance.now() + FETCH_TIMEOUT_MS;
  const seen = new Set();
  let url = origin + "/robots.txt";
  for (;;) {
    signal.throwIfAborted();
    if (seen.size > 3 || seen.has(url)) throw new RobotsFetchError("redirect");
    const timeout = Math.ceil(deadline - performance.now());
    if (timeout <= 0) throw new RobotsFetchError("timeout");
    const redirected = seen.size > 0;
    seen.add(url);
    const result = await fetchOnce(url, signal, timeout, redirected);
    if (performance.now() >= deadline) throw new RobotsFetchError("timeout");
    if (result.text !== undefined) return parseRobots(result.text, redirected);
    url = redirectTarget(url, result.location);
  }
}

// Some servers send gzip even when no compression was requested. Accept
// only a complete, bounded body and apply the same UTF-8 policy afterwards.
async function decodeRules(data, encoding, signal) {
  signal.throwIfAborted();
  let bytes = data;
  try {
    if (encoding === "gzip") bytes = await gunzipRules(data, { maxOutputLength: MAX_RULE_BYTES });
  } catch (error) {
    throw new RobotsFetchError(error.code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "invalid_rules");
  }
  signal.throwIfAborted();
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    throw new RobotsFetchError("invalid_rules");
  }
}

function fetchOnce(url, signal, timeout, redirected) {
  return new Promise((resolve, reject) => {
    const req = crawlGet(
      url,
      {
        timeout,
        signal,
        headers: {
          Accept: "text/plain,*/*",
          "User-Agent": "DongniBrowsePool/1.0 (+https://github.com/; compliance robots-check)"
        }
      },
      (res) => {
        const status = res.statusCode;
        res.on("error", reject);
        if (status >= 300 && status < 400) {
          if ([301, 302, 303, 307, 308].includes(status)) resolve({ location: res.headers?.location });
          else reject(new RobotsFetchError("redirect"));
          res.destroy();
          return;
        }
        if (!redirected && (status === 404 || status === 410)) {
          resolve({ text: "" });
          res.destroy();
          return;
        }
        if (status !== 200) {
          const valid = Number.isInteger(status) && status >= 100 && status < 600;
          reject(new RobotsFetchError(valid ? "http_" + status : "transport"));
          res.destroy();
          return;
        }
        const mime = res.headers?.["content-type"]?.split(";")[0].trim().toLowerCase();
        if (mime && mime !== "text/plain") {
          reject(new RobotsFetchError("invalid_rules"));
          res.destroy();
          return;
        }
        const encoding = String(res.headers?.["content-encoding"] ?? "identity").trim().toLowerCase();
        if (encoding !== "identity" && encoding !== "gzip") {
          reject(new RobotsFetchError("invalid_rules"));
          res.destroy();
          return;
        }
        const chunks = [];
        let size = 0, finished = false;
        function stop(kind) {
          if (finished) return;
          finished = true;
          reject(new RobotsFetchError(kind));
          res.destroy();
        }
        res.once("aborted", () => stop("transport"));
        res.once("close", () => stop("transport"));
        res.on("data", (c) => {
          if (finished) return;
          size += c.length;
          if (size > MAX_RULE_BYTES) return stop("too_large");
          chunks.push(c);
        });
        res.once("end", () => {
          if (finished) return;
          if (res.complete === false || res.aborted) return stop("transport");
          finished = true;
          decodeRules(Buffer.concat(chunks, size), encoding, signal).then(resolve, reject);
        });
      }
    );
    req.on("timeout", () => {
      reject(new RobotsFetchError("timeout"));
      req.destroy();
    });
    req.on("error", reject);
  });
}

/**
 * @param {string} text
 */
function parseRobots(text, redirected) {
  /** @type {RuleGroup[]} */
  const groups = [];
  const sitemaps = new Set();
  const extensionBans = new Set();
  /** @type {RuleGroup | null} */
  let current = null;
  
  const lines = String(text || "")
    .split(/\r\n?|\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean);

  let recognized = false;
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx <= 0 || /[<>\0]/.test(line)) throw new RobotsFetchError("invalid_rules");
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (!/^[\w-]+$/.test(key)) throw new RobotsFetchError("invalid_rules");
    if (key === "sitemap") {
      if (/^https?:\/\/\S+$/i.test(val)) recognized = true;
      if (sitemaps.size < 16 && val.length <= 2048 && !isPrivateOrLocalHost(val) && !isBlockedHost(val)) {
        sitemaps.add(new URL(val).href);
      }
      continue;
    }
    if (key === "user-agent") {
      if (!val) throw new RobotsFetchError("invalid_rules");
      recognized = true;
      if (!current || current.allow.length || current.disallow.length || current.hasExtensionBan || current.crawlDelay !== undefined) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.explicitAgent = current.explicitAgent !== false && /^(?:\*|[a-z][\w-]{0,63})$/i.test(val);
      current.agents.push(val.toLowerCase());
      continue;
    }
    if (!current) {
      current = { agents: ["*"], allow: [], disallow: [] };
      groups.push(current);
    }
    if (key === "allow" || key === "disallow") {
      // A bare .ext$ has no standard path semantics. Only accept a literal
      // prohibition in an explicit group. Apply it to the whole origin, even
      // when a different group or more specific Allow would otherwise win.
      if (key === "disallow" && current.explicitAgent && /^\.[a-z][a-z0-9]{0,11}\$$/i.test(val)) {
        extensionBans.add(val.slice(0, -1).toLowerCase());
        current.hasExtensionBan = true;
        continue;
      }
      if (val && !/^[/*]/.test(val)) throw new RobotsFetchError("invalid_rules");
      recognized = true;
      current[key].push(comparisonPath(val));
    } else if (key === "crawl-delay") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n * 1000;
    }
  }

  // Empty direct files are valid. A redirected endpoint must actually serve rules.
  if (!recognized && (redirected || lines.length)) throw new RobotsFetchError("invalid_rules");
  const selected = BOT_TOKENS.map((token) => groups.filter((g) => g.agents.includes(token))).find((matches) => matches.length) || [];
  return { groups: selected, sitemaps: [...sitemaps], extensionBans,
    crawlDelay: Math.max(0, ...selected.map((g) => g.crawlDelay || 0)) };
}

function blockedExtension(pathAndQuery, bans) {
  if (!bans.size) return false;
  let text;
  try {
    // Decompose before removing marks so a combining character cannot
    // turn the final letter of a prohibited extension into a new glyph.
    text = decodeURIComponent(pathAndQuery).normalize("NFKD").toLowerCase();
  } catch {
    return true;
  }
  // Reject malformed or nested encodings and invisible controls. Check
  // prefixes anywhere, including extra suffixes, path info and query values.
  if (/[%\p{C}\uFFFD]/u.test(text)) return true;
  text = text.replace(/[\s+\p{M}]/gu, "").replace(/。/g, ".");
  for (const [part] of text.matchAll(/\.[a-z][a-z0-9]{0,11}/g)) {
    for (let end = 2; end <= part.length; end++) {
      if (bans.has(part.slice(0, end))) return true;
    }
  }
  return false;
}

// RFC 9309 §2.2.2. Compare the same octets in both the rule and URL.
// A single pass keeps %25 escaped and never promotes %2A, %24 or %2F
// to robots syntax or route separators. Buffer also safely encodes lone
// surrogates as U+FFFD, like the URL parser.
function comparisonPath(value) {
  return value.replace(/%([0-9a-fA-F]{2})|[^\x21-\x7e]+/g, (part, hex) => {
    if (hex) {
      const ascii = String.fromCharCode(parseInt(hex, 16));
      return /[a-zA-Z0-9._~-]/.test(ascii) ? ascii : part.toUpperCase();
    }
    return Buffer.from(part, "utf8").toString("hex").toUpperCase().replace(/../g, "%$&");
  });
}

function pathRuleMatch(path, rule) {
  if (!rule) return false;
  const end = rule.endsWith("$");
  const literal = end ? rule.slice(0, -1) : rule;
  if (!literal.includes("*")) return end ? path === literal : path.startsWith(literal);

  const parts = literal.split(/\*+/);
  if (!path.startsWith(parts[0])) return false;
  let cursor = parts[0].length;
  // Reserve the anchored suffix first. Taking each middle fragment at its
  // earliest possible position leaves the most room for all later fragments.
  const last = end ? parts.length - 1 : parts.length;
  const suffix = end ? parts[last] : "";
  if (!path.endsWith(suffix)) return false;
  const limit = path.length - suffix.length;
  for (let i = 1; i < last; i++) {
    const pos = path.indexOf(parts[i], cursor);
    if (pos < 0) return false;
    cursor = pos + parts[i].length;
  }
  return cursor <= limit;
}

function allowedForPath(path, groups) {
  let allowed = true;
  let longest = -1;
  for (const group of groups) {
    for (const kind of ["disallow", "allow"]) {
      for (const rule of group[kind]) {
        if (!pathRuleMatch(path, rule)) continue;
        const length = Buffer.byteLength(rule.replace(/\*|\$$/g, ""));
        if (length > longest || (length === longest && kind === "allow")) {
          longest = length;
          allowed = kind === "allow";
        }
      }
    }
  }
  return allowed;
}

function startRobots(origin) {
  const job = { controller: new AbortController(), readers: 0 };
  job.pending = withCrawlNetwork(job.controller.signal, async signal => {
    job.signal = signal;
    let entry;
    try {
      const rules = await fetchRobots(origin, signal);
      entry = { ...rules, fetchedAt: Date.now(), fetchFailed: false };
    } catch (error) {
      entry = { fetchedAt: Date.now(), fetchFailed: true, failureKind: failureKind(error) };
    }
    if (signal.aborted || inflight.get(origin) !== job) return { fetchFailed: true, failureKind: "cancelled" };
    if (cache.size >= 2048) cache.delete(cache.keys().next().value);
    cache.set(origin, entry);
    return entry;
  })
    .catch(() => ({ fetchFailed: true, failureKind: "cancelled" }))
    .finally(() => { if (inflight.get(origin) === job) inflight.delete(origin); });
  // A paused network rejects before invoking the callback.
  if (job.signal) inflight.set(origin, job);
  return job;
}

async function loadRobots(origin, signal) {
  const cached = cache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < (cached.fetchFailed ? 60_000 : CACHE_TTL_MS)) return cached;
  const previous = inflight.get(origin);
  const job = previous && !previous.signal.aborted ? previous : startRobots(origin);
  // Readers without a signal (including sitemap discovery) stay until settlement.
  job.readers++;
  if (!signal) return job.pending;
  return new Promise((resolve, reject) => {
    const cancel = () => {
      if (--job.readers === 0) job.controller.abort();
      reject(signal.reason);
    };
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    job.pending.then(entry => {
      signal.removeEventListener("abort", cancel);
      resolve(entry);
    });
  });
}

/** @returns {Promise<{ allowed: boolean, crawlDelayMs?: number, reason?: string, failureKind?: string }>} */
export async function checkRobotsForUrl(href, { required = false, signal } = {}) {
  signal?.throwIfAborted();
  if (isPrivateOrLocalHost(href) || isBlockedHost(href)) return { allowed: false, reason: "bad_destination" };
  if (!required && !respectRobotsEnabled()) return { allowed: true };
  let u;
  try {
    u = new URL(href);
  } catch {
    return { allowed: false, reason: "bad_url" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    return { allowed: false, reason: "bad_scheme" };
  }
  const origin = u.origin;
  const pathAndQuery = u.pathname + u.search;
  const robots = await loadRobots(origin, signal);
  signal?.throwIfAborted();
  if (robots.fetchFailed) {
    return { allowed: false, reason: "robots_fetch_failed", failureKind: robots.failureKind };
  }
  const allowed = !blockedExtension(pathAndQuery, robots.extensionBans) &&
    allowedForPath(comparisonPath(pathAndQuery), robots.groups);
  return {
    allowed,
    crawlDelayMs: robots.crawlDelay,
    reason: allowed ? undefined : "robots_disallow"
  };
}

export async function readSitemapHints(href) {
  if (isPrivateOrLocalHost(href) || isBlockedHost(href)) return [];
  const entry = await loadRobots(new URL(href).origin);
  return entry.sitemaps?.slice() ?? [];
}

export function clearRobotsCache() {
  cache.clear();
}
