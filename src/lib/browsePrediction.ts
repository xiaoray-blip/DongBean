/**
 * Local recommendation signals. The existing affinity is the long-term prior.
 * A short-lived, confidence-weighted update learns changes in topic and vocabulary.
 * The numeric feature keys are for matching only. No page text or URLs are stored here.
 */
import type { HomeBrowsePrefs, HomeBrowseReaction } from "./homeBrowsePrefs";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import { extractSemanticFeatures } from "./localSmallModel";

export type BrowseFeedback = {
  theme: BrowseThemeId;
  host: string;
  href: string;
  title?: string;
  blurb?: string;
  implicit?: boolean;
  bookmarked?: boolean;
};

type Votes = [positive: number, negative: number];
type Counts = Record<string, Votes>;
export type BrowsePrediction = { at: number; themes: Counts; terms: Counts };

const TERM_LIMIT = 160;
const HALF_LIFE = 25 * 60_000;
const generic = new Set([
  "c2:浏览", "c2:窗口", "c2:操作", "c2:交互", "c2:首页", "c2:网站", "c2:官方", "c2:在线",
  "c2:平台", "c2:推荐", "c2:社区", "c2:热门", "c2:精选", "c2:内容", "c2:资源",
  "w:browse", "w:interact", "w:tap", "w:this", "w:window", "w:use", "w:the", "w:and", "w:for"
]);

function terms(title?: string, blurb?: string): number[] {
  const keys = new Set<number>();
  const features = extractSemanticFeatures((title ?? "").slice(0, 90) + " " + (blurb ?? "").slice(0, 120));
  for (const feature of features) {
    if (!(feature.startsWith("w:") || feature.startsWith("c2:")) || generic.has(feature)) continue;
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i++) hash = Math.imul(hash ^ feature.charCodeAt(i), 16777619);
    keys.add(hash >>> 0);
    if (keys.size === 16) break;
  }
  return [...keys];
}

export function normalizeBrowsePrediction(raw: unknown): BrowsePrediction | undefined {
  if (!raw || typeof raw !== "object") return;
  const data = raw as Partial<BrowsePrediction>;
  if (typeof data.at !== "number" || !Number.isFinite(data.at) || data.at <= 0) return;
  function read(values: unknown, isTheme: boolean): Counts {
    const out: Counts = Object.create(null);
    if (!values || typeof values !== "object" || Array.isArray(values)) return out;
    for (const [key, pair] of Object.entries(values).slice(0, isTheme ? BROWSE_THEME_ORDER.length : TERM_LIMIT)) {
      if (isTheme ? !BROWSE_THEME_ORDER.includes(key as BrowseThemeId) : !/^\d{1,10}$/.test(key)) continue;
      if (Array.isArray(pair) && pair.length === 2 &&
          pair.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 32)) {
        out[key] = [pair[0], pair[1]];
      }
    }
    return out;
  }
  return { at: Math.min(data.at, Date.now()), themes: read(data.themes, true), terms: read(data.terms, false) };
}

function decay(at: number, now: number) {
  return Math.pow(0.5, Math.max(0, now - at) / HALF_LIFE);
}

export function learnBrowseFeedback(
  previous: BrowsePrediction | undefined, input: BrowseFeedback,
  reaction: HomeBrowseReaction, dwellMs: number, now: number
): BrowsePrediction {
  // A flurry of short views is weak evidence. A declared preference wins over a passive visit.
  const weights: Record<HomeBrowseReaction, number> = {
    like: input.implicit ? (input.bookmarked ? 1.5 : 0.9) : 1.8,
    linger: input.bookmarked ? 1.35 : 0.58,
    glance: dwellMs < 1000 ? -0.035 : -0.14,
    skip: -0.28, dislike: input.implicit ? -0.46 : -1.65, block: -1.85
  };
  const weight = weights[reaction];
  const fade = previous ? decay(previous.at, now) * (Math.abs(weight) < 0.15 ? 0.975 : 0.86) : 0;
  function update(old: Counts | undefined, keys: Array<string | number>): Counts {
    const counts: Counts = Object.create(null);
    for (const [key, [pos, neg]] of Object.entries(old ?? {})) {
      if ((pos + neg) * fade >= 0.02) counts[key] = [pos * fade, neg * fade];
    }
    for (const key of keys) {
      const pair = counts[key] ??= [0, 0];
      pair[weight > 0 ? 0 : 1] += Math.abs(weight);
    }
    return counts;
  }
  const themes = update(previous?.themes, [input.theme]);
  const words = update(previous?.terms, terms(input.title, input.blurb));
  const entries = Object.entries(words);
  if (entries.length > TERM_LIMIT) {
    entries.sort(([, a], [, b]) => (b[0] + b[1]) - (a[0] + a[1]));
    for (const [key] of entries.slice(TERM_LIMIT)) delete words[key];
  }
  return { at: now, themes, terms: words };
}

/** The symmetric prior shrinks sparse votes toward neutral. Values are ranking signals, not calibrated probabilities. */
export function browsePredictor(prefs: HomeBrowsePrefs, now = Date.now()) {
  const profile = prefs.prediction;
  const fade = profile ? decay(profile.at, now) : 0;
  const score = (votes?: Votes) => votes
    ? (votes[0] - votes[1]) * fade / (1.5 + (votes[0] + votes[1]) * fade)
    : 0;

  function affinity(theme: BrowseThemeId) {
    const prior = prefs.themeAffinity[theme] ?? 0.5;
    const recent = score(profile?.themes[theme]);
    if (Math.abs(recent) < 0.005) return prior;
    // Rapidly adapt on real evidence without letting one short swipe erase a lasting preference.
    return Math.min(1.35, Math.max(0.08,
      0.5 + (prior - 0.5) * (1 - Math.abs(recent) * 0.85) + recent * 0.74));
  }

  function detail(title?: string, blurb?: string) {
    if (!profile || fade < 0.01) return 0;
    const matched = terms(title, blurb).map(key => score(profile.terms[key])).filter(Boolean);
    if (!matched.length) return 0;
    // Use only the strongest three overlaps so that a long description cannot dominate.
    matched.sort((a, b) => Math.abs(b) - Math.abs(a));
    const take = Math.min(matched.length, 3);
    return matched.slice(0, take).reduce((sum, v) => sum + v, 0) / (take + 0.5);
  }

  return { affinity, detail, recent: (theme: BrowseThemeId) => score(profile?.themes[theme]) };
}
