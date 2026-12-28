const fs = require("fs");
const path = require("path");

const INDEX_VERSION = 2;
const MAX_STORED_PAGES = 50000;
const MAX_SNIPPET = 420;
const MAX_TITLE = 200;
const BM25_K1 = 1.25;
const BM25_B = 0.72;
const TITLE_FIELD_BOOST = 2.8;

/** @typedef {{ url: string, title: string, text: string, host: string, fetchedAt: number, dl?: number, outLinks?: number }} CrawlPage */

/**
 * @param {string} userDataPath
 */
function indexPath(userDataPath) {
  return path.join(userDataPath, "playmate-crawl-index.json");
}

function emptyIndex() {
  return {
    version: INDEX_VERSION,
    updatedAt: 0,
    pages: {},
    inverted: { N: 0, avgdl: 0, terms: {} }
  };
}

/**
 * @param {string} text
 * @param {boolean} [cjkBigram]
 */
function tokenize(text, cjkBigram = true) {
  const raw = String(text || "")
    .toLowerCase()
    .trim();
  if (!raw) return [];
  const parts = raw.match(/[a-z0-9][a-z0-9._-]{1,}/gi) || [];
  const tokens = [...parts];
  const cjkRuns = raw.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    for (const ch of run) tokens.push(ch);
    if (cjkBigram && run.length >= 2) {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

/**
 * @param {CrawlPage} page
 */
function docLength(page) {
  if (typeof page.dl === "number" && page.dl > 0) return page.dl;
  return tokenize(`${page.title || ""} ${page.text || ""}`).length || 1;
}

/**
 * @param {ReturnType<typeof emptyIndex>} index
 */
function rebuildInverted(index) {
  const inverted = { N: 0, avgdl: 0, terms: {} };
  const pages = index.pages || {};
  const ids = Object.keys(pages);
  inverted.N = ids.length;
  if (!inverted.N) {
    index.inverted = inverted;
    return;
  }

  let dlSum = 0;
  /** @type {Map<string, Map<string, { tf: number, titleTf: number }>>} */
  const perDoc = new Map();

  for (const id of ids) {
    const page = pages[id];
    if (!page) continue;
    const dl = docLength(page);
    dlSum += dl;
    const bodyTokens = tokenize(page.text || "");
    const titleTokens = tokenize(page.title || "");
    const termMap = new Map();

    for (const t of bodyTokens) {
      const e = termMap.get(t) || { tf: 0, titleTf: 0 };
      e.tf += 1;
      termMap.set(t, e);
    }
    for (const t of titleTokens) {
      const e = termMap.get(t) || { tf: 0, titleTf: 0 };
      e.titleTf += 1;
      if (!e.tf) e.tf = 1;
      termMap.set(t, e);
    }

    perDoc.set(id, termMap);
  }

  inverted.avgdl = dlSum / inverted.N || 1;

  for (const [docId, termMap] of perDoc) {
    for (const [term, stats] of termMap) {
      if (!inverted.terms[term]) inverted.terms[term] = { df: 0, postings: [] };
      const entry = inverted.terms[term];
      const w = stats.tf + stats.titleTf * TITLE_FIELD_BOOST;
      entry.postings.push({
        id: docId,
        tf: stats.tf,
        titleTf: stats.titleTf,
        w
      });
      entry.df += 1;
    }
  }

  index.inverted = inverted;
}

/**
 * @param {ReturnType<typeof emptyIndex>} index
 * @param {string} docId
 * @param {CrawlPage} page
 */
function addPageToInverted(index, docId, page) {
  if (!index.inverted || index.inverted.N === undefined) {
    index.inverted = { N: 0, avgdl: 0, terms: {} };
  }
  const inv = index.inverted;
  const old = index.pages[docId];
  if (old) {
    rebuildInverted(index);
    return;
  }

  const dl = docLength(page);
  page.dl = dl;
  const prevN = inv.N;
  inv.N += 1;
  inv.avgdl = prevN ? (inv.avgdl * prevN + dl) / inv.N : dl;

  const bodyTokens = tokenize(page.text || "");
  const titleTokens = tokenize(page.title || "");
  const termMap = new Map();
  for (const t of bodyTokens) {
    const e = termMap.get(t) || { tf: 0, titleTf: 0 };
    e.tf += 1;
    termMap.set(t, e);
  }
  for (const t of titleTokens) {
    const e = termMap.get(t) || { tf: 0, titleTf: 0 };
    e.titleTf += 1;
    if (!e.tf) e.tf = 1;
    termMap.set(t, e);
  }

  for (const [term, stats] of termMap) {
    if (!inv.terms[term]) inv.terms[term] = { df: 0, postings: [] };
    const entry = inv.terms[term];
    entry.postings.push({
      id: docId,
      tf: stats.tf,
      titleTf: stats.titleTf,
      w: stats.tf + stats.titleTf * TITLE_FIELD_BOOST
    });
    entry.df += 1;
  }
}

/**
 * @param {string} userDataPath
 */
function loadIndex(userDataPath) {
  const file = indexPath(userDataPath);
  try {
    if (!fs.existsSync(file)) return emptyIndex();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || !raw.pages) return emptyIndex();

    if (raw.version !== INDEX_VERSION) {
      const migrated = emptyIndex();
      migrated.pages = raw.pages || {};
      rebuildInverted(migrated);
      migrated.updatedAt = raw.updatedAt || Date.now();
      return migrated;
    }

    if (!raw.inverted?.terms) {
      rebuildInverted(raw);
    }
    return raw;
  } catch {
    return emptyIndex();
  }
}

/**
 * @param {string} userDataPath
 * @param {ReturnType<typeof emptyIndex>} index
 */
function saveIndex(userDataPath, index) {
  const file = indexPath(userDataPath);
  const pages = index.pages;
  const keys = Object.keys(pages);
  if (keys.length > MAX_STORED_PAGES) {
    const sorted = keys
      .map((k) => ({ k, t: pages[k]?.fetchedAt ?? 0 }))
      .sort((a, b) => b.t - a.t)
      .slice(0, MAX_STORED_PAGES);
    const trimmed = {};
    for (const { k } of sorted) trimmed[k] = pages[k];
    index.pages = trimmed;
    rebuildInverted(index);
  }
  index.updatedAt = Date.now();
  index.version = INDEX_VERSION;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(index), "utf8");
}

/**
 * @param {string} url
 */
function normalizeUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    u.hash = "";
    if (u.pathname.endsWith("/") && u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, "");
    }
    return u.href;
  } catch {
    return null;
  }
}

/**
 * @param {number} N
 * @param {number} df
 */
function idf(N, df) {
  if (N <= 0) return 0;
  return Math.log((N - df + 0.5) / (df + 0.5) + 1);
}

/**
 * @param {string} text
 * @param {string[]} queryTokens
 */
function buildSnippet(text, queryTokens) {
  const body = String(text || "").trim();
  if (!body) return "";
  const lower = body.toLowerCase();
  for (const t of queryTokens) {
    const i = lower.indexOf(t);
    if (i >= 0) {
      const start = Math.max(0, i - 80);
      const end = Math.min(body.length, i + t.length + 120);
      let sn = body.slice(start, end).trim();
      if (start > 0) sn = `…${sn}`;
      if (end < body.length) sn = `${sn}…`;
      return sn.slice(0, MAX_SNIPPET);
    }
  }
  return body.slice(0, MAX_SNIPPET);
}

/**
 * @param {ReturnType<typeof emptyIndex>} index
 * @param {string} query
 * @param {number} limit
 */
function searchIndex(index, query, limit = 32) {
  const q = String(query || "").trim();
  if (q.length < 1) return [];
  const queryTokens = [...new Set(tokenize(q))];
  if (!queryTokens.length) return [];

  const inv = index.inverted;
  const pages = index.pages;
  if (!inv || inv.N < 1) return [];

  const N = inv.N;
  const avgdl = inv.avgdl || 1;
  /** @type {Map<string, number>} */
  const scores = new Map();

  for (const term of queryTokens) {
    const entry = inv.terms[term];
    if (!entry) continue;
    const termIdf = idf(N, entry.df);
    for (const post of entry.postings) {
      const dl = pages[post.id]?.dl || docLength(pages[post.id] || {});
      const tf = post.w ?? post.tf;
      const denom = tf + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgdl);
      const bm25 = termIdf * ((tf * (BM25_K1 + 1)) / (denom || 1));
      scores.set(post.id, (scores.get(post.id) || 0) + bm25);
    }
  }

  const ql = q.toLowerCase();
  const hits = [];
  for (const [docId, score] of scores) {
    const page = pages[docId];
    if (!page || score < 0.05) continue;
    const title = String(page.title || "");
    const text = String(page.text || "");
    let boost = 0;
    if (ql.length >= 2 && title.toLowerCase().includes(ql)) boost += 2.5;
    if (ql.length >= 2 && text.toLowerCase().includes(ql)) boost += 0.8;
    if (page.outLinks && page.outLinks > 20) boost += 0.15;
    hits.push({
      url: page.url,
      title: title.slice(0, MAX_TITLE) || page.host || page.url,
      snippet: buildSnippet(text, queryTokens),
      host: page.host,
      score: score + boost,
      fetchedAt: page.fetchedAt
    });
  }

  hits.sort((a, b) => b.score - a.score || b.fetchedAt - a.fetchedAt);
  const seen = new Set();
  const out = [];
  for (const h of hits) {
    if (seen.has(h.url)) continue;
    seen.add(h.url);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * @param {ReturnType<typeof emptyIndex>} index
 */
function indexStats(index) {
  const pages = Object.keys(index.pages || {}).length;
  const hosts = new Set();
  for (const p of Object.values(index.pages || {})) {
    if (p?.host) hosts.add(p.host);
  }
  const termCount = Object.keys(index.inverted?.terms || {}).length;
  return {
    pageCount: pages,
    hostCount: hosts.size,
    termCount,
    updatedAt: index.updatedAt || 0,
    engine: "bm25-inverted-v2",
    indexVersion: INDEX_VERSION
  };
}

module.exports = {
  INDEX_VERSION,
  MAX_STORED_PAGES,
  loadIndex,
  saveIndex,
  normalizeUrl,
  searchIndex,
  indexStats,
  emptyIndex,
  rebuildInverted,
  addPageToInverted,
  tokenize
};
