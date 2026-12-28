/**
 * 按主题从站点池轮换抽取候选，按域名去重。
 */

import { isEnglishLocale } from "./appLocale";
import { canBrowseInHomeFrame, substituteHomeBrowseHref } from "./homeEmbedPolicy";
import {
  browsePoolCanSupplyMore,
  browseRecoveryPriority,
  browseSiteEvidence,
  ensureBrowseSitePool,
  getRecommendedHistoryHosts,
  hostKeyFromHref,
  pickEndlessBrowseSeeds,
  pickStrictThemeBrowseSite,
  pickUnseenBrowseSites,
  pickUnseenBrowseSitesForTheme,
  recordBrowseSiteLoadMetric,
  resetBrowseSitePool,
  siteBrandKey,
  type BrowseSiteSeed
} from "./homeBrowseSitePool";
import { defaultHomeBrowsePrefs, isHostBlocked, isHostOnCooldown, type HomeBrowsePrefs } from "./homeBrowsePrefs";
import { browsePredictor } from "./browsePrediction";
import type { MomentumPlan } from "./momentumState";
import { renderGrade } from "./renderQuality";
import { nextAlpha, fuseTop, type RankFeatures } from "../../server/lib/rankFusion.mjs";
import { allowedBrowseSite, browseRanker, hasLiveQuality, inheritLiveBoost, qualityPoints, targetBand, type BrowseMetadata, type BrowseRankOptions } from "./browseScoring";
import {
  browseThemeLabel,
  inferBrowseTheme,
  linkLabelBrowse
} from "./regionBundle";
import {
  orderBrowseThemesByAffinity,
  type BrowseThemeId
} from "./homeBrowseThemes";
import { safeHttpsUrl } from "./safeUrl";
import type { LlmRecommendationItem } from "./llmRecommend";
import { recommendThemeSite } from "./themeSiteRecommend";

export type HomeBrowseSlide = BrowseMetadata & {
  id: string;
  title: string;
  blurb: string;
  href: string;
  openHref?: string;
  linkLabel: string;
  query: string;
  queryLabel: string;
  source: string;
  preferRealSite?: boolean;
  theme: BrowseThemeId;
  themeLabel: string;
};

export const HOME_BROWSE_INITIAL_COUNT = 18;
export const HOME_BROWSE_APPEND_BATCH = 20;

export { recordBrowseSiteLoadMetric, resetBrowseSitePool };

export function slideHostKey(slide: HomeBrowseSlide): string {
  return hostKeyFromHref(slide.href);
}

export function slideTheme(slide: HomeBrowseSlide): BrowseThemeId {
  return slide.theme ?? inferBrowseTheme(slide);
}

export function homeBrowseSlideFromSeed(
  seed: BrowseSiteSeed,
  slotIndex: number
): HomeBrowseSlide | null {
  const raw = safeHttpsUrl(seed.href);
  if (!raw) return null;
  const { href, openHref } = substituteHomeBrowseHref(raw, seed.title);
  if (!canBrowseInHomeFrame(href, seed.title)) return null;

  const metadata = seed as BrowseSiteSeed & BrowseMetadata & { loadMs?: number };
  const theme = inferBrowseTheme(seed);
  const themeLabel = browseThemeLabel(theme);
  const browseLabel = linkLabelBrowse();

  return {
    id: `home-pool-${seed.id}-s${slotIndex}`,
    title: seed.title,
    blurb:
      seed.blurb ??
      (isEnglishLocale()
        ? `Browse ${seed.title}. Tap Interact to use this page in-window.`
        : `浏览 ${seed.title}，点「操作」可在本窗口内交互。`),
    href,
    openHref: openHref ?? raw,
    linkLabel: seed.linkLabel ?? browseLabel,
    query: seed.title,
    queryLabel: themeLabel,
    source: `pool-${seed.id}`,
    origin: metadata.origin ?? (seed.id?.startsWith("disc-") ? "discovered" : "pool"),
    qualityScore: seed.qualityScore,
    performance: seed.performance ?? (typeof metadata.loadMs === "number" ? { lastLoadMs: metadata.loadMs } : undefined),
    tags: Array.isArray(metadata.tags) ? metadata.tags.filter(tag => typeof tag === "string").slice(0, 12) : undefined,
    preferRealSite: true,
    theme,
    themeLabel
  };
}

export function homeBrowseSlideFromLlmRecommendation(
  item: LlmRecommendationItem,
  slotIndex: number
): HomeBrowseSlide | null {
  if (item.kind !== "browse" || item.candidateId || !item.href) return null;
  const raw = safeHttpsUrl(item.href);
  if (!raw) return null;
  const title = item.title?.trim() || (isEnglishLocale() ? "Suggested page" : "推荐网页");
  const { href, openHref } = substituteHomeBrowseHref(raw, title);
  if (!canBrowseInHomeFrame(href, title)) return null;
  const theme = inferBrowseTheme({
    title,
    href,
    blurb: item.blurb,
    linkLabel: item.linkLabel
  });
  const themeLabel = item.themeLabel?.trim() || browseThemeLabel(theme);
  const browseLabel = linkLabelBrowse();

  return {
    id: `home-llm-${item.id}-s${slotIndex}`,
    title,
    blurb:
      item.blurb?.trim() ||
      item.reason ||
      (isEnglishLocale() ? `Suggested for your preferences: ${title}` : `根据当前偏好推荐：${title}`),
    href,
    openHref: openHref ?? raw,
    linkLabel: item.linkLabel?.trim() || browseLabel,
    query: title,
    queryLabel: themeLabel,
    source: `llm-${item.id}`,
    preferRealSite: true,
    theme,
    themeLabel
  };
}

function seedsToSlides(
  picks: BrowseSiteSeed[],
  slotOffset: number,
  seenHosts: Set<string>,
  seenHrefs: Set<string>
): HomeBrowseSlide[] {
  const slides: HomeBrowseSlide[] = [];
  for (let i = 0; i < picks.length; i++) {
    const slide = homeBrowseSlideFromSeed(picks[i]!, slotOffset + i);
    if (!slide) continue;
    const host = slideHostKey(slide);
    if (seenHosts.has(host) || seenHrefs.has(slide.href)) continue;
    seenHosts.add(host);
    seenHrefs.add(slide.href);
    slides.push(slide);
  }
  return slides;
}

function lastSlideTheme(slides: HomeBrowseSlide[]): BrowseThemeId | null {
  const last = slides[slides.length - 1];
  return last ? slideTheme(last) : null;
}

/** 轻微错峰排列：避免相邻 3 条内出现同品牌/同根域站点，让刷站节奏一直保有新鲜感 */
function spaceOutSameBrand(slides: HomeBrowseSlide[], prevTailBrand?: string): HomeBrowseSlide[] {
  if (slides.length <= 2) return slides;
  const out = [...slides];
  for (let i = 0; i < out.length; i++) {
    const curBrand = siteBrandKey(out[i]!.href);
    const prevBrand1 = i > 0 ? siteBrandKey(out[i - 1]!.href) : prevTailBrand;
    const prevBrand2 = i > 1 ? siteBrandKey(out[i - 2]!.href) : undefined;
    if (curBrand === prevBrand1 || curBrand === prevBrand2) {
      const swapIdx = out.findIndex((cand, j) => {
        if (j <= i) return false;
        const b = siteBrandKey(cand.href);
        return b !== prevBrand1 && b !== prevBrand2;
      });
      if (swapIdx > i) {
        [out[i], out[swapIdx]] = [out[swapIdx]!, out[i]!];
      }
    }
  }
  return out;
}

const DISLIKED_THEME_THRESHOLD = 0.28;
const PREFERRED_THEME_THRESHOLD = 0.56;

export type { BrowseRankOptions } from "./browseScoring";
export type { BrowseSiteSeed } from "./homeBrowseSitePool";

export function isBrowseSlideEligible(
  slide: HomeBrowseSlide, prefs: HomeBrowsePrefs, options: BrowseRankOptions = {}
): boolean {
  const theme = slideTheme(slide);
  if (!allowedBrowseSite(theme, slideHostKey(slide), slide, prefs, options)) return false;
  if (!prefs.prediction) return true;
  const model = browsePredictor(prefs);
  return !(model.recent(theme) < -0.48 && (prefs.themeAffinity[theme] ?? 0.5) < 0.5) &&
    model.detail(slide.title, [slide.tags?.join(" "), slide.blurb].filter(Boolean).join(" ")) > -0.6;
}

type Ranker = ReturnType<typeof browseRanker>;
function assessSlide(slide: HomeBrowseSlide, ranker: Ranker, ready = false) {
  const host = slideHostKey(slide);
  return ranker.assess(slide, slideTheme(slide), host, browseSiteEvidence(host, slide), ready);
}

/** Scores are local ranking points. The website grade is independent of personal relevance. */
export function scoreBrowseSlide(slide: HomeBrowseSlide, prefs: HomeBrowsePrefs, options: BrowseRankOptions = {}) {
  const rating = assessSlide(slide, browseRanker(prefs, options), options.current);
  const label = browseThemeLabel(slideTheme(slide));
  const en = isEnglishLocale();
  const reason = !rating.eligible ? (en ? "Outside current recommendations" : "暂不参与当前推荐")
    : rating.detail > 0.2 ? (en ? "Matches topics you recently enjoyed" : "与近期感兴趣的内容匹配")
    : rating.band === "core" ? (en ? "You often enjoy " + label : "符合你对「" + label + "」的偏好")
    : rating.band === "adjacent" ? (en ? "Related to your interests" : "与你喜欢的主题相关")
    : (en ? "Discover " + label : "探索「" + label + "」");
  return { ...rating, reason };
}

type FeedPlanOptions = BrowseRankOptions & {
  plan?: MomentumPlan;
  schedule?: (offset: number) => MomentumPlan;
};

// Use only the original local pool, in an order independent of LLM replies,
// live insertions, and the position in the displayed queue.
export function independentCandidates(
  original: readonly HomeBrowseSlide[], prefs: HomeBrowsePrefs, options: BrowseRankOptions = {}
): HomeBrowseSlide[] {
  const history = getRecommendedHistoryHosts(prefs);
  const ranker = browseRanker(prefs, options);
  const result: {site: HomeBrowseSlide; quality: number; host: string}[] = [];
  for (const site of original) {
    if (site.origin !== "pool" || !site.source?.startsWith("pool-") ||
        ranker.band(slideTheme(site)) !== "explore") continue;
    const host = slideHostKey(site);
    if (history.has(host) || !isBrowseSlideEligible(site, prefs, options)) continue;
    const quality = renderGrade(host) === "S" ? 90 : qualityPoints(site.qualityScore);
    const time = site.performance?.avgLoadMs ?? site.performance?.lastLoadMs;
    // Unknown latency may be preloaded but never bypasses readiness at selection.
    if (quality < 80 || (time != null && (!Number.isFinite(time) || time > 2000)) ||
        browseSiteEvidence(host, site).unavailable) continue;
    result.push({site,quality,host});
  }
  return result.sort((a,b) => b.quality - a.quality || a.host.localeCompare(b.host)).map(x => x.site);
}

export function reserveExploration(
  upcoming: HomeBrowseSlide[], independent: readonly HomeBrowseSlide[], available: readonly HomeBrowseSlide[],
  offset: number
): HomeBrowseSlide[] {
  if (offset < 0 || !independent.length) return upcoming;
  const allowed = new Set(available);
  // Preserve earlier lanes. Replacing a guest that's just become ready
  // can abort the very navigation the user is about to consume.
  const preceding = new Set(upcoming.slice(0,offset));
  const selected = independent.find(s => allowed.has(s) && !preceding.has(s));
  if (!selected) return upcoming;
  const result = upcoming.filter(s => s !== selected);
  result.splice(offset, 0, selected);
  return result;
}

/** Choose a readable guest, never granting an unready page a higher priority. */
export function chooseReadyBrowseIndex(
  slides: HomeBrowseSlide[], readyIndices: readonly number[], prefs: HomeBrowsePrefs, options: FeedPlanOptions = {}
): number | null {
  if (!readyIndices.length) return null;
  const ranker = browseRanker(prefs, options);
  const requested = options.plan?.band ?? (options.activeIndex === undefined ? null : targetBand(options.activeIndex + 1, options.mode));
  let best = -Infinity;
  let index: number | null = null;
  const policy = options.candidate;
  const alpha = policy && options.plan && !options.plan.independent
    ? nextAlpha(policy.previousAlpha,policy.eligible,policy.g4Passed) : 0;
  const pool = alpha ? [] as {pos:number; rank:number; features:RankFeatures}[] : null;
  for (const [order, pos] of readyIndices.entries()) {
    const slide = slides[pos];
    if (!slide || (options.activeIndex !== undefined && pos <= options.activeIndex)) continue;
    const rating = assessSlide(slide, ranker, true);
    if (!rating.eligible) continue;
    // No profile means FIFO, keeping search, startup and the user's previous order stable.
    if (!ranker.personalized && !prefs.prediction && !options.pressure && rating.qualityEstimated) return pos;
    const bandBonus = requested && rating.band === requested ? (options.plan ? 150 : 24) : rating.band === "core" ? 5 : 0;
    const score = rating.score + bandBonus - order * 2;
    if (score > best) { best = score; index = pos; }
    if (pool && policy && options.plan) {
      const features = {...rating,state:options.plan.state,hour:policy.hour,
        anchorMatch:policy.anchorMatch(slideHostKey(slide))};
      pool.push({pos,rank:score,features});
    }
  }
  // Never cross a quota boundary, admit an ineligible site or rerank
  // independent exploration. A disabled gate takes the original path.
  if (pool && policy && pool.length > 1) {
    const ranked = pool.sort((a,b)=>b.rank-a.rank);
    const band = ranked[0]!.features.band;
    const sameBand = ranked.slice(0,8).filter(row=>row.features.band===band);
    return fuseTop(sameBand,policy.model,alpha)[0]?.pos ?? index;
  }
  return index;
}

/** Reorder one bounded window only. The caller protects the visible page, history and every live preload. */
function rankWindow(
  slides: HomeBrowseSlide[], ranker: Ranker, startIndex: number, options: FeedPlanOptions
): HomeBrowseSlide[] {
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= slides.length - 1) return slides;
  const end = Math.min(startIndex + HOME_BROWSE_APPEND_BATCH, slides.length);
  const pending = slides.slice(startIndex, end).map((slide, rank) => {
    const rating = assessSlide(slide, ranker);
    const score = rating.eligible ? rating.score - rank * 0.55 : -100;
    return { slide, band: rating.band, brand: siteBrandKey(slide.href), score };
  });
  const result = slides.slice();
  for (let i = startIndex; i < end; i++) {
    const previous = result[i - 1];
    const before = result[i - 2];
    const previousBrand = previous && siteBrandKey(previous.href);
    const beforeBrand = before && siteBrandKey(before.href);
    const planned = options.schedule?.(i - startIndex)?.band ?? targetBand(i, options.mode);
    const requested = planned === "adjacent" && !pending.some(x => x.band === planned && x.score >= 0)
      ? "explore" : planned;
    let best = 0;
    let highest = -Infinity;
    for (let j = 0; j < pending.length; j++) {
      const item = pending[j]!;
      let total = item.score;
      if (ranker.personalized && item.band === requested && item.score >= 0) total += options.schedule ? 170 : 80;
      if (item.brand === previousBrand || item.brand === beforeBrand) total -= 32;
      if (previous?.theme === item.slide.theme && before?.theme === item.slide.theme) total -= 17;
      if (total > highest) { best = j; highest = total; }
    }
    result[i] = pending.splice(best, 1)[0]!.slide;
  }
  // An explicit like should affect the next free preload, even if its
  // position was scheduled for discovery. Swap within the same ranked
  // window to preserve the band counts and the entire reserved prefix.
  if (options.likedTheme) {
    for (let i = startIndex; i < end; i++) {
      const slide = result[i]!;
      if (slideTheme(slide) !== options.likedTheme || !assessSlide(slide, ranker).eligible) continue;
      [result[startIndex], result[i]] = [slide, result[startIndex]!];
      break;
    }
  }
  return result;
}

export function rerankBrowseTail(
  slides: HomeBrowseSlide[], prefs: HomeBrowsePrefs, startIndex: number, mode: "normal" | "fresh" = "normal"
): HomeBrowseSlide[] {
  const ranker = browseRanker(prefs, {mode});
  if (!ranker.personalized && !prefs.prediction) return slides;
  return rankWindow(slides, ranker, startIndex, {mode});
}

// Keep this set in sync with server/lib/deepEntry.mjs. A two-letter route
// may contain actual content, so only known language prefixes are eligible.
function isDiscoveryHomepage(path: string): boolean {
  return path === "/" ||
    /^\/(?:index\.html?|home|(?:en|zh|es|fr|de|it|ja|ko|pt|ru|ar|hi|nl|pl|tr|sv|th|vi|id|uk)(?:-[a-z]{2})?(?:\/(?:index\.html?|home))?)\/?$/i.test(path);
}

function isStaticDiscoveryUrl(url: URL): boolean {
  // Comparing the complete serialization also excludes credentials and empty ? or #.
  return url.protocol === "https:" && !url.port && url.href === url.origin + url.pathname &&
    !url.pathname.includes("//");
}

function canUpgradeHomepage(previous: HomeBrowseSlide, next: HomeBrowseSlide) {
  try {
    const from = new URL(previous.href);
    const to = new URL(next.href);
    return from.origin === to.origin && isStaticDiscoveryUrl(from) && isStaticDiscoveryUrl(to) &&
      isDiscoveryHomepage(from.pathname) && !isDiscoveryHomepage(decodeURIComponent(to.pathname)) &&
      (!previous.openHref || previous.openHref === previous.href) && next.openHref === next.href;
  } catch { return false; }
}

/** Merge checked new hosts and verified same-origin upgrades, leaving the reserved prefix intact. */
export function injectBrowseCandidates(
  slides: HomeBrowseSlide[], seeds: readonly BrowseSiteSeed[], prefs: HomeBrowsePrefs,
  startIndex: number, options: FeedPlanOptions = {}
): HomeBrowseSlide[] {
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex > slides.length) return slides;
  const ranker = browseRanker(prefs, options);
  if (!seeds.length) return ranker.personalized || prefs.prediction
    ? rankWindow(slides, ranker, startIndex, options) : slides;
  const history = getRecommendedHistoryHosts(prefs);
  const knownIds = new Set(slides.map(s => s.id));
  const positions = new Map<string, number>();
  slides.forEach((slide, index) => {
    const host = slideHostKey(slide);
    if (!positions.has(host)) positions.set(host, index);
  });
  const selected = new Map<string, {slide: HomeBrowseSlide; priority: number}>();
  for (const seed of seeds) {
    if (!seed || typeof seed.href !== "string" || typeof seed.title !== "string" || !seed.title.trim() ||
        !hasLiveQuality(seed.qualityScore)) continue;
    if (typeof seed.id !== "string" || (seed.blurb != null && typeof seed.blurb !== "string")) continue;
    const candidate = homeBrowseSlideFromSeed(seed, 0);
    if (!candidate) continue;
    const host = slideHostKey(candidate);
    const key = "home-live-" + host;
    if (history.has(host) || options.seenHrefs?.has(candidate.href) || options.seenHrefs?.has(seed.href)) continue;
    const position = positions.get(host);
    if (position !== undefined) {
      if (position < startIndex || !seed.directEntry || !canUpgradeHomepage(slides[position]!, candidate)) continue;
    } else if (knownIds.has(key) || options.seenHosts?.has(host)) continue;
    const slide: HomeBrowseSlide = { ...candidate, origin: "live", id: key, source: "live-" + host };
    if (position === undefined) inheritLiveBoost(seed, slide);
    const rating = assessSlide(slide, ranker);
    if (!rating.eligible || (ranker.personalized && rating.band === "explore" && rating.detail < 0.2)) continue;
    const priority = rating.score + (rating.band === "core" ? 8 : 0);
    if (priority > (selected.get(host)?.priority ?? -Infinity)) selected.set(host, { slide, priority });
  }
  const limit = Math.max(0, Math.min(HOME_BROWSE_APPEND_BATCH, options.limit ?? 6));
  const additions = [...selected.values()].sort((a,b) => b.priority - a.priority).slice(0, limit).map(x => x.slide);
  if (!additions.length && !ranker.personalized && !prefs.prediction) return slides;
  const replaced = new Set(additions.map(slideHostKey).filter(host => positions.has(host)));
  const combined = additions.length
    ? [...slides.slice(0, startIndex), ...additions, ...slides.slice(startIndex).filter(s => !replaced.has(slideHostKey(s)))]
    : slides;
  return rankWindow(combined, ranker, startIndex, options);
}

/** 判断用户是否已形成明确主题偏好（老用户 vs 新用户冷启动） */
export function isReturningBrowseUser(prefs?: HomeBrowsePrefs): boolean {
  if (!prefs?.themeAffinity) return false;
  return Object.values(prefs.themeAffinity).some(
    (v) => typeof v === "number" && v >= PREFERRED_THEME_THRESHOLD
  );
}

/** 提取老用户最常看/最喜欢的 Top 主题标签名称，供启动预热界面展示 */
export function getTopPreferredThemeLabels(prefs?: HomeBrowsePrefs, limit = 4): string[] {
  if (!prefs?.themeAffinity) return [];
  return (Object.entries(prefs.themeAffinity) as Array<[BrowseThemeId, number]>)
    .filter(([, v]) => typeof v === "number" && v >= PREFERRED_THEME_THRESHOLD)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([theme]) => browseThemeLabel(theme));
}

/**
 * 启动预热窗口优化（仅在前 8 条内部调整顺序，不改变前 12 条集合配额）：
 * - 新用户：最大化前 8 条标签多样性（不同标签优先入列），并将响应快站排在最前；
 * - 老用户：保持喜欢标签高占比，将响应快站排在最前，加速首屏预热就绪。
 */
function optimizeStartupWarmupWindow(
  slides: HomeBrowseSlide[],
  isReturning: boolean
): HomeBrowseSlide[] {
  if (slides.length <= 2) return slides;
  const out = [...slides];
  const windowSize = Math.min(8, out.length);

  if (!isReturning) {
    const seenThemes = new Set<BrowseThemeId>();
    for (let i = 0; i < windowSize; i++) {
      const th = slideTheme(out[i]!);
      if (!seenThemes.has(th)) {
        seenThemes.add(th);
        continue;
      }
      // 在前 12 条内寻找尚未出现过的标签换入启动预热窗口
      const limit = Math.min(12, out.length);
      let swapIdx = -1;
      for (let j = i + 1; j < limit; j++) {
        const candTheme = slideTheme(out[j]!);
        if (!seenThemes.has(candTheme)) {
          swapIdx = j;
          break;
        }
      }
      if (swapIdx > i) {
        [out[i], out[swapIdx]] = [out[swapIdx]!, out[i]!];
        seenThemes.add(slideTheme(out[i]!));
      }
    }
  }

  // 在前 windowSize 条预热窗口内按历史加载速度稳定前置快站（0=快站 < 1=未知/普通 < 2=慢站）
  const head = out
    .slice(0, windowSize)
    .map((s, idx) => ({ s, idx, prio: browseRecoveryPriority(s.href) }))
    .sort((a, b) => a.prio - b.prio || a.idx - b.idx)
    .map((x) => x.s);

  return [...head, ...out.slice(windowSize)];
}

/** 计算需要彻底屏蔽的主题集合：显式屏蔽 + 用户明确表达不喜欢的低亲和主题（aff < 0.28） */
function buildEffectiveBlockedThemes(
  themes: BrowseThemeId[],
  prefs: HomeBrowsePrefs | undefined,
  blockedThemes?: Set<BrowseThemeId>
): Set<BrowseThemeId> {
  const effective = new Set<BrowseThemeId>(blockedThemes ?? []);
  if (!prefs?.themeAffinity) return effective;
  for (const theme of themes) {
    if ((prefs.themeAffinity[theme] ?? 0.5) < DISLIKED_THEME_THRESHOLD) effective.add(theme);
  }
  return effective;
}

/** Serve a rolling 13/4/3 schedule. Within each band give high-affinity themes
 * a larger share. An exhausted theme is retired for this batch only, never cached. */
function selectBrowseBatch(
  count: number,
  themes: BrowseThemeId[],
  prefs: HomeBrowsePrefs | undefined,
  seed: number,
  seenHosts: Set<string>,
  seenHrefs: Set<string>,
  slotOffset: number,
  opts?: { mode?: "normal" | "fresh"; themeBoost?: Partial<Record<BrowseThemeId, number>> }
): HomeBrowseSlide[] {
  const slides: HomeBrowseSlide[] = [];
  const ranker = browseRanker(prefs ?? defaultHomeBrowsePrefs(), opts);
  const available = themes.map(theme => {
    const affinity = ranker.affinity(theme);
    return {
      theme, band: ranker.band(theme), picked: 0,
      weight: Math.max(0.01, affinity * affinity * (opts?.themeBoost?.[theme] ?? 1))
    };
  });
  while (slides.length < count && available.length) {
    const requested = targetBand(slotOffset + slides.length, opts?.mode);
    const last = slides.at(-1)?.theme;
    const before = slides.at(-2)?.theme;
    let best = -Infinity;
    let chosen = 0;
    for (const [i, candidate] of available.entries()) {
      const tier = candidate.band === requested ? 3 : candidate.band === "core" ? 2 : candidate.band === "adjacent" ? 1 : 0;
      const repeat = candidate.theme === last && last === before;
      const value = (ranker.personalized ? tier * 10 : 0) +
        candidate.weight / (1 + candidate.picked) * (repeat ? 0.08 : 1);
      if (value > best) { best = value; chosen = i; }
    }
    const next = available[chosen]!;
    const picks = pickUnseenBrowseSitesForTheme(
      next.theme, seenHosts, seenHrefs, 1, seed + slides.length, prefs,
      { mode: opts?.mode ?? "normal", themeBoost: opts?.themeBoost, allowFallbackAny: false }
    );
    const batch = seedsToSlides(picks, slotOffset + slides.length, seenHosts, seenHrefs);
    if (!batch.length) {
      available.splice(chosen, 1);
      continue;
    }
    slides.push(...batch);
    next.picked++;
  }
  return slides;
}

/** 首屏：按亲和度配额构建（高亲和主题占比大；保留多样性；软去重避免长串同主题） */
export function buildHomeBrowseSlides(
  seed = 0,
  prefs?: HomeBrowsePrefs,
  opts?: {
    mode?: "normal" | "fresh";
    allowedThemes?: Set<BrowseThemeId> | null;
    blockedThemes?: Set<BrowseThemeId>;
    themeBoost?: Partial<Record<BrowseThemeId, number>>;
  }
): HomeBrowseSlide[] {
  // 严格继承跨会话已推荐域名账本：重开软件也绝不把之前推荐过的网站反复推给用户
  const seenHosts = getRecommendedHistoryHosts(prefs);
  const seenHrefs = new Set<string>();
  const themeOrderRaw = orderBrowseThemesByAffinity(
    seed,
    prefs?.themeAffinity,
    opts?.mode ?? "normal"
  );
  const effectiveBlocked = buildEffectiveBlockedThemes(themeOrderRaw, prefs, opts?.blockedThemes);
  const themeOrder = themeOrderRaw.filter((t) => {
    if (effectiveBlocked.has(t)) return false;
    if (opts?.allowedThemes && !opts.allowedThemes.has(t)) return false;
    return true;
  });

  const slides = selectBrowseBatch(
    HOME_BROWSE_INITIAL_COUNT, themeOrder, prefs, seed, seenHosts, seenHrefs, 0, opts
  );

  // 配额没填满（某些主题在池里已无全新站）：从未屏蔽的其他主题抽全新未看站，绝不重复旧站、绝不放行被讨厌主题
  if (slides.length < HOME_BROWSE_INITIAL_COUNT) {
    const fallback = pickUnseenBrowseSites(
      seenHosts,
      seenHrefs,
      HOME_BROWSE_INITIAL_COUNT - slides.length + 2,
      seed + 9999,
      slides.length,
      prefs,
      { mode: opts?.mode ?? "normal", themeBoost: opts?.themeBoost, blockedThemes: effectiveBlocked, allowedThemes: opts?.allowedThemes }
    );
    const batch = seedsToSlides(fallback, slides.length, seenHosts, seenHrefs);
    slides.push(...batch);
  }

  const spaced = spaceOutSameBrand(slides.slice(0, HOME_BROWSE_INITIAL_COUNT));
  return optimizeStartupWarmupWindow(spaced, isReturningBrowseUser(prefs));
}

function collectSeenHosts(slides: HomeBrowseSlide[]): Set<string> {
  return new Set(slides.map(slideHostKey));
}

export type AppendBrowseResult = {
  slides: HomeBrowseSlide[];
  exhausted: boolean;
};

/** 追加：同样按亲和度配额；首条配额优先选与末尾不同的主题，软去重避免长串 */
export async function appendMoreHomeBrowseSlidesAsync(
  existing: HomeBrowseSlide[],
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: {
    mode?: "normal" | "fresh";
    allowedThemes?: Set<BrowseThemeId> | null;
    blockedThemes?: Set<BrowseThemeId>;
    themeBoost?: Partial<Record<BrowseThemeId, number>>;
    seenHosts?: Set<string>;
    seenHrefs?: Set<string>;
  }
): Promise<AppendBrowseResult> {
  const seenHosts = collectSeenHosts(existing);
  for (const h of getRecommendedHistoryHosts(prefs)) seenHosts.add(h);
  if (opts?.seenHosts) {
    for (const h of opts.seenHosts) seenHosts.add(h);
  }
  const seenHrefs = new Set(existing.map((s) => s.href));
  if (opts?.seenHrefs) {
    for (const u of opts.seenHrefs) seenHrefs.add(u);
  }

  await ensureBrowseSitePool(seenHosts, HOME_BROWSE_APPEND_BATCH * 5);

  const lastTheme = lastSlideTheme(existing);
  const themeOrderRaw = orderBrowseThemesByAffinity(
    seed,
    prefs?.themeAffinity,
    opts?.mode ?? "normal"
  );
  const effectiveBlocked = buildEffectiveBlockedThemes(themeOrderRaw, prefs, opts?.blockedThemes);
  const themeOrder = themeOrderRaw.filter((t) => {
    if (effectiveBlocked.has(t)) return false;
    if (opts?.allowedThemes && !opts.allowedThemes.has(t)) return false;
    return true;
  });

  const added = selectBrowseBatch(
    HOME_BROWSE_APPEND_BATCH, themeOrder, prefs, seed, seenHosts, seenHrefs, existing.length, opts
  );

  // 若配额没填满（某些主题在池里已无全新站），从其他未屏蔽主题补充全新未看站
  if (added.length < HOME_BROWSE_APPEND_BATCH) {
    const more = pickUnseenBrowseSites(
      seenHosts,
      seenHrefs,
      HOME_BROWSE_APPEND_BATCH - added.length + 4,
      seed + 99,
      existing.length + added.length,
      prefs,
      { mode: opts?.mode ?? "normal", themeBoost: opts?.themeBoost, blockedThemes: effectiveBlocked, allowedThemes: opts?.allowedThemes }
    );
    const batch = seedsToSlides(more, existing.length + added.length, seenHosts, seenHrefs);
    added.push(...batch);
  }

  // 永不刷完兜底：仅当所有 780+ 全新站点都被彻底刷空时才启用深度探索频道，且同样严守屏蔽/讨厌主题
  if (added.length < HOME_BROWSE_APPEND_BATCH) {
    const recentAvoidHosts = new Set(existing.slice(-60).map(slideHostKey));
    const endless = pickEndlessBrowseSeeds(
      seenHrefs,
      recentAvoidHosts,
      HOME_BROWSE_APPEND_BATCH - added.length,
      seed + 2026,
      prefs,
      { ...opts, blockedThemes: effectiveBlocked }
    );
    const usedBatchHosts = new Set(added.map(slideHostKey));
    for (let i = 0; i < endless.length; i++) {
      const slide = homeBrowseSlideFromSeed(endless[i]!, existing.length + added.length + i + 10000);
      if (!slide) continue;
      const h = slideHostKey(slide);
      if (usedBatchHosts.has(h)) continue;
      usedBatchHosts.add(h);
      seenHrefs.add(slide.href);
      added.push(slide);
    }
  }

  if (added.length > 0) {
    if (added.length > HOME_BROWSE_APPEND_BATCH) added.length = HOME_BROWSE_APPEND_BATCH;
    const tailBrand = existing.length ? siteBrandKey(existing[existing.length - 1]!.href) : undefined;
    const spaced = spaceOutSameBrand(added, tailBrand);
    // 软去重：保证追加批首条与既有末尾不同主题（如果可能）
    if (lastTheme && slideTheme(spaced[0]!) === lastTheme) {
      const swapIdx = spaced.findIndex((s, i) => i > 0 && slideTheme(s) !== lastTheme);
      if (swapIdx > 0) [spaced[0], spaced[swapIdx]] = [spaced[swapIdx]!, spaced[0]!];
    }
    return { slides: spaced, exhausted: false };
  }

  const nextSeen = new Set([...seenHosts, ...added.map(slideHostKey)]);
  const canMore = await browsePoolCanSupplyMore(nextSeen);
  return { slides: [], exhausted: !canMore };
}

/** 同主题换站（生成新 slide，由调用方设为 override 或插入 feed）。
 *
 * 优先级（严格同主题，绝不跨主题）：
 *   1) 本地池严格同主题 hit
 *   2) 服务端 LLM 推荐（Bing 搜索 + LLM 裁判，基于主题，排除当前/已见 host）
 *
 * 都没结果时返回 null —— 上层显示提示，绝不跨主题兜底（避免视频换到 12306 这种异常）。
 */
export async function swapHomeBrowseSlideSameThemeAsync(
  current: HomeBrowseSlide,
  seenHosts: Set<string>,
  seed: number,
  prefs?: HomeBrowsePrefs,
  opts?: { mode?: "normal" | "fresh"; localOnly?: boolean; onFailure?: (reason: string) => void }
): Promise<HomeBrowseSlide | null> {
  const theme = slideTheme(current);
  await ensureBrowseSitePool(seenHosts, 24, false);
  const excludeHosts = new Set(seenHosts);
  excludeHosts.add(slideHostKey(current));
  const excludeHrefs = new Set([current.href, current.openHref].filter(Boolean) as string[]);

  // 1) 严格同主题：本地池里有真同主题站就用
  const strict = pickStrictThemeBrowseSite(theme, excludeHosts, excludeHrefs, seed, prefs, {
    mode: opts?.mode ?? "normal"
  });
  if (strict) return homeBrowseSlideFromSeed(strict, seed);

  if (opts?.localOnly) return null;
  // 2) LLM 兜底：Bing 搜索 + LLM 裁判，给一个真同主题官方站
  try {
    const rec = await recommendThemeSite(theme, [...excludeHosts], current.title, opts?.onFailure);
    if (rec) {
      const llmSeed: BrowseSiteSeed = {
        id: `llm-theme-${theme}-${rec.host}`,
        title: rec.title || rec.host,
        href: rec.href || `https://${rec.host}/`,
        blurb: rec.blurb,
        linkLabel: linkLabelBrowse(),
        theme
      };
      const slide = homeBrowseSlideFromSeed(llmSeed, seed);
      if (slide && !excludeHosts.has(slideHostKey(slide)) &&
          (!prefs || (!isHostBlocked(prefs, slideHostKey(slide)) && !isHostOnCooldown(prefs, slideHostKey(slide))))) return slide;
    }
  } catch {
    /* LLM 不可达：放弃，不退化到跨主题 */
  }

  // 显式失败：宁可不换，也不跨主题兜底——上层显示「暂无同主题可换」之类提示
  return null;
}

function slideDiffersForVerticalNav(cur: HomeBrowseSlide, next: HomeBrowseSlide): boolean {
  if (next.href === cur.href) return false;
  if (cur.openHref && next.href === cur.openHref) return false;
  if (next.openHref && (next.openHref === cur.href || next.openHref === cur.openHref)) {
    return false;
  }
  return true;
}

export function findNextSlideWithDifferentContent(
  list: HomeBrowseSlide[],
  fromIndex: number,
  direction: 1 | -1
): number | null {
  const cur = list[fromIndex];
  if (!cur) return null;
  let i = fromIndex + direction;
  const limit = direction > 0 ? list.length : -1;
  while (i >= 0 && i < limit) {
    const s = list[i];
    if (s && slideDiffersForVerticalNav(cur, s)) return i;
    i += direction;
  }
  return null;
}

export function findNextSlideWithDifferentHost(
  list: HomeBrowseSlide[],
  fromIndex: number,
  direction: 1 | -1 = 1
): number | null {
  const cur = list[fromIndex];
  if (!cur) return null;
  const curHost = slideHostKey(cur);
  if (direction > 0) {
    for (let i = fromIndex + 1; i < list.length; i++) {
      const s = list[i];
      if (s && slideHostKey(s) !== curHost) return i;
    }
    return null;
  }
  for (let i = fromIndex - 1; i >= 0; i--) {
    const s = list[i];
    if (s && slideHostKey(s) !== curHost) return i;
  }
  return null;
}

/** 上下刷：切换到不同浏览主题 */
export function findNextSlideWithDifferentTheme(
  list: HomeBrowseSlide[],
  fromIndex: number,
  direction: 1 | -1 = 1
): number | null {
  const cur = list[fromIndex];
  if (!cur) return null;
  const curTheme = slideTheme(cur);
  if (direction > 0) {
    for (let i = fromIndex + 1; i < list.length; i++) {
      const s = list[i];
      if (s && slideTheme(s) !== curTheme && slideDiffersForVerticalNav(cur, s)) return i;
    }
    return null;
  }
  for (let i = fromIndex - 1; i >= 0; i--) {
    const s = list[i];
    if (s && slideTheme(s) !== curTheme && slideDiffersForVerticalNav(cur, s)) return i;
  }
  return null;
}
