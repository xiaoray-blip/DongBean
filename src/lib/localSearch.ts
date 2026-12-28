import {
  buildLocalSearchIndex,
  resolveVerticalSearchHref,
  type LocalSearchDoc
} from "./localSearchIndex";
import { crawlSearchDesktop } from "./crawlBridge";
import { canBrowseInHomeFrame } from "./homeEmbedPolicy";
import { isPlaymateDesktop } from "./hostBridge";
import { safeHttpsUrl } from "./safeUrl";

export type LocalSearchHit = {
  id: string;
  title: string;
  snippet: string;
  href: string;
  source: string;
  embeddable: boolean;
  score: number;
};

const MAX_HITS = 24;

function tokenize(query: string): string[] {
  const raw = query.trim().toLowerCase();
  if (!raw) return [];
  const parts = raw.split(/\s+/).filter((t) => t.length >= 1);
  const cjk: string[] = [];
  for (const ch of raw.replace(/\s+/g, "")) {
    if (/[\u4e00-\u9fff]/.test(ch)) cjk.push(ch);
  }
  return [...new Set([...parts, ...cjk])];
}

function scoreDoc(doc: LocalSearchDoc, tokens: string[], query: string): number {
  if (!tokens.length) return 0;
  const hay = `${doc.title} ${doc.body}`.toLowerCase();
  const q = query.trim().toLowerCase();
  let score = 0;
  if (q.length >= 2 && hay.includes(q)) score += 12;
  for (const t of tokens) {
    if (t.length < 1) continue;
    if (doc.title.toLowerCase().includes(t)) score += 4;
    if (doc.body.toLowerCase().includes(t)) score += 2;
  }
  if (doc.embeddable) score += 1;
  return score;
}

function docToHit(doc: LocalSearchDoc, query: string, score: number): LocalSearchHit | null {
  let href = doc.href;
  if (doc.source.startsWith("vertical-")) {
    const resolved = resolveVerticalSearchHref(doc.source, query);
    if (!resolved) return null;
    href = resolved;
  } else if (!href || href === "#") {
    return null;
  } else {
    const safe = safeHttpsUrl(href);
    if (!safe) return null;
    href = safe;
  }
  const embeddable = canBrowseInHomeFrame(href, query);
  const snippet =
    doc.body.length > 120 ? `${doc.body.slice(0, 118)}…` : doc.body || doc.title;
  return {
    id: doc.id,
    title: doc.title,
    snippet,
    href,
    source: doc.source,
    embeddable,
    score
  };
}

function runCatalogLocalSearch(query: string): LocalSearchHit[] {
  const q = query.trim();
  if (q.length < 1) return [];
  const tokens = tokenize(q);
  const index = buildLocalSearchIndex();
  const scored: LocalSearchHit[] = [];

  for (const doc of index) {
    const score = scoreDoc(doc, tokens, q);
    if (score < 2) continue;
    const hit = docToHit(doc, q, score);
    if (hit) scored.push(hit);
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "zh"));
  const seen = new Set<string>();
  const out: LocalSearchHit[] = [];
  for (const h of scored) {
    if (seen.has(h.href)) continue;
    seen.add(h.href);
    out.push(h);
    if (out.length >= MAX_HITS) break;
  }
  return out;
}

function crawlHitToLocal(hit: {
  url: string;
  title: string;
  snippet: string;
  score: number;
}): LocalSearchHit {
  const href = hit.url;
  return {
    id: `crawl-${href}`,
    title: hit.title,
    snippet: hit.snippet,
    href,
    source: "crawl-index",
    embeddable: canBrowseInHomeFrame(href),
    score: hit.score + 3
  };
}

/** 同步：仅精品库 + 垂类模板（浏览器也可用） */
export function runLocalSearch(query: string): LocalSearchHit[] {
  return runCatalogLocalSearch(query);
}

/** 桌面版：合并本机爬虫索引结果 */
export async function runLocalSearchWithCrawl(query: string): Promise<LocalSearchHit[]> {
  const base = runCatalogLocalSearch(query);
  if (!isPlaymateDesktop()) return base;

  const crawlRows = await crawlSearchDesktop(query, 28);
  const seen = new Set(base.map((h) => h.href));
  const merged = [...base];
  for (const row of crawlRows) {
    const safe = safeHttpsUrl(row.url);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    merged.push(crawlHitToLocal({ ...row, url: safe }));
  }
  merged.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "zh"));
  return merged.slice(0, MAX_HITS);
}
