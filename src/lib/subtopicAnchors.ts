import type { BrowseThemeId } from "./homeBrowseThemes";

type Metadata = { title: string; tags?: readonly string[]; blurb?: string };
type Site = { theme: BrowseThemeId; terms: Map<string, number> };
const stopWords = new Set(
  "a an and are as at be by can for from how in is it of on or the this to use with your you home homepage site website official online free open source new more".split(" ")
);
const separators = /官方网站|官方|首页|官网|网站|热门|在线|平台|社区|精选|推荐|内容|资源|免费|开源|提供|关于|一个|以及|[的了和与及在是]/g;
// Drop whole chunks before tokenization. A private address must not turn into
// a handful of otherwise legitimate English words.
const sensitive = /@|:\/\/|www\.|[a-z0-9-]\.[a-z]{2,}\b|\d+\.\d+\.\d+\.\d+|[a-z0-9_+/=-]{24,}/i;

function bounded(text: string, limit: number) {
  // Never keep the beginning of a URL, address or token cut by the size cap.
  return text.length <= limit ? text : text.slice(0, limit).replace(/[^\s，。；、\p{Script=Han}]+$/u, "");
}

let segmenter: Intl.Segmenter | undefined;
function collect(text: string, terms: Set<string>) {
  for (const chunk of text.normalize("NFKC").toLowerCase().split(/[\s。|、]+/)) {
    if (sensitive.test(chunk)) continue;
    for (const [token] of chunk.replace(separators, " ").matchAll(/\p{Script=Han}+|[a-z0-9_]+/gu)) {
      if (terms.size >= 128) return;
      if (/^[a-z0-9_]/.test(token)) {
        if (/^[a-z][a-z0-9]{1,22}$/.test(token) && !stopWords.has(token)) terms.add(token);
        continue;
      }
      if (token.length <= 4) {
        if (Array.from(token).length >= 2) terms.add(token);
        continue;
      }
      // Keep Chinese n-grams aligned with word boundaries when available.
      if (typeof Intl.Segmenter === "function") segmenter ??= new Intl.Segmenter("zh", { granularity: "word" });
      const parts = segmenter ? Array.from(segmenter.segment(token), s => s.segment) : Array.from(token);
      for (let i = 0; i < parts.length && terms.size < 128; i++) {
        for (let n = Math.min(4, parts.length - i); n >= 1; n--) {
          const phrase = parts.slice(i, i + n).join("");
          const size = Array.from(phrase).length;
          if (size >= 2 && size <= 4) terms.add(phrase);
        }
      }
    }
  }
}

function siteTerms(item: Metadata) {
  const result = new Map<string, number>();
  // Binary TF per field bounds the effect of keyword stuffing on one site.
  function add(fields: readonly string[], weight: number) {
    const terms = new Set<string>();
    for (const field of fields) collect(field, terms);
    for (const term of terms) result.set(term, (result.get(term) ?? 0) + weight);
  }
  add([bounded(item.title, 160)], 3);
  add((item.tags ?? []).slice(0, 10).map(tag => bounded(tag, 40)), 3);
  add([bounded(item.blurb ?? "", 240)], 1);
  return result;
}

function overlaps(term: string, other: string) {
  if (!/^\p{Script=Han}/u.test(term)) return false;
  return term.includes(other) || other.includes(term) ||
    [2, 3].some(n => other.endsWith(term.slice(0, n)) || other.startsWith(term.slice(-n)));
}

/** Session only. Call with positive catalog entries, never page content or search queries. */
export class SubtopicAnchors {
  private sites = new Map<string, Site>();

  remember(theme: BrowseThemeId, host: string, item: Metadata): void {
    const key = host.trim().toLowerCase();
    if (!key) return;
    this.sites.delete(key);
    this.sites.set(key, { theme, terms: siteTerms(item) });
    if (this.sites.size > 10) this.sites.delete(this.sites.keys().next().value!);
  }

  // A live deep read can rank candidates without committing the visit before exit.
  preview(theme: BrowseThemeId, host: string, item: Metadata): readonly string[] {
    const preview = new SubtopicAnchors();
    preview.sites = new Map(this.sites);
    preview.remember(theme, host, item);
    return preview.read(theme);
  }

  read(theme: BrowseThemeId): readonly string[] {
    const docs = [...this.sites.values()].filter(site => site.theme === theme).reverse();
    const stats = new Map<string, { tf: number; df: number }>();
    for (const { terms } of docs) {
      for (const [term, weight] of terms) {
        const stat = stats.get(term) ?? { tf: 0, df: 0 };
        stat.tf += weight;
        stat.df++;
        stats.set(term, stat);
      }
    }
    // Stable ties prefer more recent sites and the longest matching n-gram.
    const ranked = [...stats].map(([term, { tf, df }]) => ({
      term, score: tf * (1 + Math.log((docs.length + 1) / (df + 1)))
    })).sort((a, b) => b.score - a.score);
    const anchors: string[] = [];
    for (const { term } of ranked) {
      if (!anchors.some(other => overlaps(term, other))) anchors.push(term);
      if (anchors.length === 6) break;
    }
    return anchors;
  }

  forget(host: string): void {
    this.sites.delete(host.trim().toLowerCase());
  }

  clear(): void {
    this.sites.clear();
  }
}
