import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostKey, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";

const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const FAST_LOAD_MS = 1000;
const SLOW_LOAD_MS = 3800;
const BAD_SITE_COOLDOWN_MS = 20 * 60 * 1000;

/**
 * @typedef {{ avgLoadMs?: number, lastLoadMs?: number, okCount?: number, failCount?: number, sampleCount?: number, lastCheckedAt?: number, score?: number }} BrowsePerformance
 * @typedef {{ id: string, title: string, href: string, blurb?: string, linkLabel?: string, host: string, source: string, addedAt: number, themeId?: string, qualityScore?: number, embeddable?: boolean, lang?: string, performance?: BrowsePerformance }} BrowseSiteRecord
 */

/** @type {{ version: number, updatedAt: number, sites: BrowseSiteRecord[] } | null} */
let cache = null;
let dataFilePath = path.join(DEFAULT_DATA_DIR, "browse-pool.json");

export function configureStore(opts = {}) {
  const dir = opts.dataDir ? path.resolve(opts.dataDir) : DEFAULT_DATA_DIR;
  fs.mkdirSync(dir, { recursive: true });
  dataFilePath = path.join(dir, "browse-pool.json");
  cache = null;
}

function emptyDb() {
  return { version: 1, updatedAt: Date.now(), sites: [] };
}

function loadDb() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(dataFilePath, "utf8");
    const data = JSON.parse(raw);
    if (!Array.isArray(data.sites)) return (cache = emptyDb());
    cache = {
      version: Number(data.version) || 1,
      updatedAt: Number(data.updatedAt) || Date.now(),
      sites: data.sites.filter((s) => s && typeof s.href === "string")
    };
    return cache;
  } catch {
    return (cache = emptyDb());
  }
}

function persistDb(db) {
  db.updatedAt = Date.now();
  const tmp = `${dataFilePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, dataFilePath);
  cache = db;
}

function normalizeHref(href) {
  try {
    const u = new URL(String(href).trim());
    if (u.protocol !== "https:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

function hostToId(host) {
  const slug = host.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
  return `pool-${slug || "site"}`;
}

function clamp01(n) {
  return Math.max(0, Math.min(1, Number(n) || 0));
}

function performanceScore(perf = {}) {
  const avg = Number(perf.avgLoadMs || perf.lastLoadMs || 4200);
  const speed = clamp01(1 - (avg - FAST_LOAD_MS) / (SLOW_LOAD_MS - FAST_LOAD_MS));
  const ok = Number(perf.okCount || 0);
  const fail = Number(perf.failCount || 0);
  const total = ok + fail;
  const okRate = total > 0 ? ok / total : 0.82;
  const recentBad =
    Date.now() - Number(perf.lastCheckedAt || 0) < BAD_SITE_COOLDOWN_MS &&
    (fail > ok || avg >= SLOW_LOAD_MS);
  const failPenalty = Math.min(0.58, fail * 0.14);
  return clamp01(speed * 0.8 + okRate * 0.2 - failPenalty - (recentBad ? 0.28 : 0));
}

/** 综合排序分：有大模型质量分时融合（perf 0.6 + quality 0.4），无则退化为纯 perf，向后兼容。 */
function rankScore(site = {}) {
  const perf = performanceScore(site.performance);
  const q = site.qualityScore;
  if (typeof q === "number" && Number.isFinite(q)) {
    return clamp01(perf * 0.6 + clamp01(q) * 0.4);
  }
  return perf;
}

function isRecentlyBad(perf = {}) {
  const last = Number(perf.lastCheckedAt || 0);
  if (!last || Date.now() - last > BAD_SITE_COOLDOWN_MS) return false;
  const ok = Number(perf.okCount || 0);
  const fail = Number(perf.failCount || 0);
  const avg = Number(perf.avgLoadMs || perf.lastLoadMs || 0);
  return fail > ok || avg >= SLOW_LOAD_MS;
}

function mergePerformance(existing, inputPerf) {
  if (!inputPerf) return existing;
  const now = Date.now();
  const prev = existing || {};
  const next = { ...prev };
  const ok = inputPerf.ok !== false;
  const loadMs = Math.max(0, Number(inputPerf.loadMs ?? inputPerf.lastLoadMs ?? 0));
  if (loadMs > 0) {
    next.lastLoadMs = loadMs;
    next.avgLoadMs = Number(prev.avgLoadMs || 0) > 0 ? Number(prev.avgLoadMs) * 0.7 + loadMs * 0.3 : loadMs;
  }
  if (ok) {
    next.okCount = Number(prev.okCount || 0) + 1;
    next.sampleCount = Number(prev.sampleCount || 0) + 1;
  } else {
    next.failCount = Number(prev.failCount || 0) + 1;
  }
  next.lastCheckedAt = now;
  next.score = performanceScore(next);
  return next;
}

/**
 * @param {{ id?: string, title?: string, href: string, blurb?: string, linkLabel?: string, source?: string, themeId?: string, qualityScore?: number, embeddable?: boolean, lang?: string, performance?: BrowsePerformance & { loadMs?: number, ok?: boolean } }} input
 */
export function upsertSite(input) {
  const href = normalizeHref(input.href);
  if (!href || isPrivateOrLocalHost(href) || isBlockedHost(href)) {
    return { added: false, reason: "filtered" };
  }

  const host = hostKey(href);
  const db = loadDb();
  const existing = db.sites.find((s) => s.host === host);
  const title = String(input.title || host).trim().slice(0, 120) || host;
  const now = Date.now();

  if (existing) {
    let changed = false;
    if (title.length >= 2 && title !== host && existing.title === existing.host) {
      existing.title = title;
      changed = true;
    }
    if (input.blurb && !existing.blurb) {
      existing.blurb = input.blurb;
      changed = true;
    }
    // 大模型质检字段：之前没有时补写
    if (input.themeId && !existing.themeId) {
      existing.themeId = input.themeId;
      changed = true;
    }
    if (typeof input.qualityScore === "number" && typeof existing.qualityScore !== "number") {
      existing.qualityScore = clamp01(input.qualityScore);
      changed = true;
    }
    if (typeof input.embeddable === "boolean" && typeof existing.embeddable !== "boolean") {
      existing.embeddable = input.embeddable;
      changed = true;
    }
    if (input.lang && !existing.lang) {
      existing.lang = input.lang;
      changed = true;
    }
    if (input.performance) {
      existing.performance = mergePerformance(existing.performance, input.performance);
      changed = true;
    }
    if (changed) {
      db.version += 1;
      persistDb(db);
    }
    return { added: false, updated: changed, site: existing };
  }

  const site = {
    id: input.id?.trim() || hostToId(host),
    title,
    href,
    blurb: input.blurb,
    linkLabel: input.linkLabel || "浏览",
    host,
    source: input.source || "import",
    addedAt: now,
    themeId: input.themeId || undefined,
    qualityScore: typeof input.qualityScore === "number" ? clamp01(input.qualityScore) : undefined,
    embeddable: typeof input.embeddable === "boolean" ? input.embeddable : undefined,
    lang: input.lang || undefined,
    performance: input.performance ? mergePerformance(undefined, input.performance) : undefined
  };
  db.sites.push(site);
  db.version += 1;
  persistDb(db);
  return { added: true, site };
}

/**
 * @param {Array<{ id?: string, title?: string, href: string, blurb?: string, linkLabel?: string, source?: string, performance?: BrowsePerformance & { loadMs?: number, ok?: boolean } }>} rows
 */
export function upsertSites(rows) {
  let added = 0;
  let updated = 0;
  for (const row of rows) {
    const r = upsertSite(row);
    if (r.added) added += 1;
    else if (r.updated) updated += 1;
  }
  return { added, updated, total: loadDb().sites.length };
}

export function getManifest() {
  const db = loadDb();
  return {
    version: db.version,
    totalSites: db.sites.length,
    updatedAt: db.updatedAt
  };
}

export function listSites(cursor = 0, limit = 48, theme = "") {
  const db = loadDb();
  const start = Math.max(0, Number(cursor) || 0);
  const take = Math.min(200, Math.max(1, Number(limit) || 48));
  const candidates = theme
    ? db.sites.filter(s => s.themeId === theme && s.embeddable !== false &&
        !isPrivateOrLocalHost(s.href) && !isBlockedHost(s.href))
    : db.sites.slice();
  const sorted = candidates.sort((a, b) => {
    const pa = rankScore(a);
    const pb = rankScore(b);
    if (pb !== pa) return pb - pa;
    return (b.addedAt || 0) - (a.addedAt || 0);
  });
  const healthy = sorted.filter((s) => !isRecentlyBad(s.performance));
  const ordered = healthy.filter((s) => s.source !== "crawl-fail" || s.performance?.okCount > 0);
  const slice = ordered.slice(start, start + take);
  const nextCursor = start + slice.length;
  return {
    version: db.version,
    totalSites: ordered.length,
    sites: slice.map(({ id, title, href, blurb, linkLabel, themeId, qualityScore, performance }) => ({
      id,
      title,
      href,
      blurb,
      linkLabel,
      themeId,
      qualityScore,
      performance
    })),
    nextCursor,
    hasMore: nextCursor < ordered.length
  };
}

export function allHosts() {
  return new Set(loadDb().sites.map((s) => s.host));
}

export function allSeedHrefs(limit = 500) {
  return loadDb()
    .sites
    .slice()
    .sort((a, b) => rankScore(b) - rankScore(a))
    .slice(0, limit)
    .map((s) => s.href);
}

export function shouldRealtimeFill(cursor = 0, limit = 48, minRemaining = 96) {
  const total = loadDb().sites.length;
  const nextCursor = Math.max(0, Number(cursor) || 0) + Math.max(1, Number(limit) || 48);
  return Math.max(0, total - nextCursor) < minRemaining;
}

export function isEmpty() {
  return loadDb().sites.length === 0;
}

export function siteCount() {
  return loadDb().sites.length;
}
