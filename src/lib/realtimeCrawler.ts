/** 主题偏好仅在本机调度。联网时只发送预定义的公共主题名。 */
import { realtimeCrawlSignal } from "./crawlClientPolicy";
import { getMemoryThemeBoosts } from "./agentMemory";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import { isPlaymateDesktop } from "./hostBridge";
import { browsePredictor } from "./browsePrediction";
import { clearInterestQueue, queueFeedbackCrawl, queueInterestCrawl, suppressInterestCrawl } from "./interestDiscovery";
export {
  readInterestCandidates, readInterestCrawlStatus, setInterestCrawlPressure, setInterestBlockedHosts, subscribeInterestCandidates
} from "./interestDiscovery";

import { hasConsent, type RealtimeCrawlerPrefs } from "./networkConsent";
export { defaultRealtimeCrawlerPrefs, normalizeRealtimeCrawlerPrefs, type RealtimeCrawlerPrefs } from "./networkConsent";

/** 用户对当前主题站的"行为"——决定加分还是减分 */
export type CrawlerSignal =
  | "like"
  | "favorite"
  | "later"
  | "engage"
  | "swap"
  | "dislike"
  | "block";

const SIGNAL_DELTA: Record<CrawlerSignal, number> = {
  like: 0.6, // 强正向 —— "多给我这种主题的"
  favorite: 0.4, // 收藏 —— 主动愿意回来看
  engage: 0.2, // 深读只在本轮主题发现成功后计一次
  later: 0.3, // 稍后 —— 还有兴趣
  swap: 0.25, // 换一换 —— "这条不喜欢，但主题本身没问题"
  dislike: -0.5, // 不推 —— 这个主题的内容质量需要重新评估
  block: -0.8 // 屏蔽 —— 强烈负反馈
};

/** ============ 主题预算（localStorage 持久化） ============ */

const BUDGET_KEY = "playmate_crawler_budgets_v1";
const BUDGET_MIN = 0.05;
const BUDGET_MAX = 3.5;
const BUDGET_DEFAULT = 1.0;
/** 每天向 1.0 自然衰减的速率（每天靠拢 8%）—— 避免长期偏科 */
const DAILY_DECAY_TOWARD_DEFAULT = 0.08;

type BudgetMap = Partial<Record<BrowseThemeId, number>>;
type BudgetState = {
  budgets: BudgetMap;
  /** 上次衰减的时间戳，每次读时按差额衰减 */
  lastDecayAt: number;
};

function readBudgetState(): BudgetState {
  if (typeof localStorage === "undefined") {
    return { budgets: {}, lastDecayAt: Date.now() };
  }
  try {
    const raw = localStorage.getItem(BUDGET_KEY);
    if (!raw) return { budgets: {}, lastDecayAt: Date.now() };
    const o = JSON.parse(raw) as Partial<BudgetState>;
    const budgets: BudgetMap = {};
    if (o.budgets && typeof o.budgets === "object") {
      for (const [k, v] of Object.entries(o.budgets as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          budgets[k as BrowseThemeId] = Math.max(BUDGET_MIN, Math.min(BUDGET_MAX, v));
        }
      }
    }
    const lastDecayAt =
      typeof o.lastDecayAt === "number" && Number.isFinite(o.lastDecayAt) ? o.lastDecayAt : Date.now();
    return { budgets, lastDecayAt };
  } catch {
    return { budgets: {}, lastDecayAt: Date.now() };
  }
}

function writeBudgetState(state: BudgetState) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(BUDGET_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

/**
 * 应用自然衰减：把所有预算向 1.0 拉一点。
 * 衰减幅度按"距离上次衰减的天数"计算（连续没打开几天也会自然往回靠）。
 */
function decayBudgets(state: BudgetState, now = Date.now()): BudgetState {
  const days = Math.max(0, (now - state.lastDecayAt) / (24 * 60 * 60 * 1000));
  if (days < 0.01) return state; // 没过 15 分钟就别衰
  const factor = Math.min(1, days * DAILY_DECAY_TOWARD_DEFAULT);
  const next: BudgetMap = {};
  for (const [k, v] of Object.entries(state.budgets)) {
    if (typeof v !== "number") continue;
    const pulled = v + (BUDGET_DEFAULT - v) * factor;
    next[k as BrowseThemeId] = clampBudget(pulled);
  }
  return { budgets: next, lastDecayAt: now };
}

function clampBudget(v: number): number {
  return Math.max(BUDGET_MIN, Math.min(BUDGET_MAX, v));
}

/**
 * 用户操作触发：根据 signal 调整对应主题的爬取预算。
 *  - 正信号 → 加分 → 后续 ambient 轮询时该主题概率上升
 *  - 负信号 → 减分 → 不会完全停爬（避免误判），但显著降低权重
 */
export function applyCrawlerSignal(theme: BrowseThemeId, signal: CrawlerSignal): void {
  if (!realtimeCrawlSignal()) return;
  const state = decayBudgets(readBudgetState());
  const cur = state.budgets[theme] ?? BUDGET_DEFAULT;
  state.budgets[theme] = clampBudget(cur + SIGNAL_DELTA[signal]);
  writeBudgetState(state);
}

/** 调试/展示用：读当前预算快照 */
export function peekCrawlerBudgets(): BudgetMap {
  return decayBudgets(readBudgetState()).budgets;
}

export function resetInterestDiscovery() {
  clearInterestQueue();
  try { localStorage.removeItem(BUDGET_KEY); } catch { /* unavailable storage */ }
}

export function kickThemeCrawl(
  theme: BrowseThemeId, prefs: RealtimeCrawlerPrefs, reason: string,
  excludeHosts: string[] = [], anchors: readonly string[] = []
): void {
  // A free-form reason is never proof of a positive reaction.
  const source = reason === "ambient" ? "ambient" : "manual";
  if (hasConsent(prefs)) queueInterestCrawl(theme, prefs.perThemeCooldownMs, source === "ambient" ? 1 : 3,
    { excludeHosts, anchors, source });
}

export function kickGenericCrawl(prefs: RealtimeCrawlerPrefs, _reason: string): void {
  if (hasConsent(prefs)) queueInterestCrawl(null, prefs.perThemeCooldownMs, 0);
}

/**
 * 用户做出反馈：把 signal 写入预算 + 立即对该主题踢一次爬虫。
 *  - 正信号：踢爬虫 +1（让池子立刻有新候选）
 *  - 负信号：不立即踢（用户都说不喜欢了，没必要急着爬新的）；只调整预算
 *    —— 后续 ambient 轮询会按降低后的预算自然减少该主题占比
 */
export function reactToSignal(
  theme: BrowseThemeId,
  signal: CrawlerSignal,
  prefs: RealtimeCrawlerPrefs,
  excludeHosts: string[] = [],
  anchors: readonly string[] = []
): void {
  if (!hasConsent(prefs) || !realtimeCrawlSignal() || !BROWSE_THEME_ORDER.includes(theme)) return;
  if (signal === "engage") {
    queueFeedbackCrawl(theme, prefs.perThemeCooldownMs, {
      excludeHosts, anchors, source: "engage", onEngaged: () => applyCrawlerSignal(theme, "engage")
    });
    return;
  }
  applyCrawlerSignal(theme, signal);
  const isPositive = SIGNAL_DELTA[signal] > 0;
  if (!isPositive) suppressInterestCrawl(theme);
  if (signal === "like" || signal === "favorite") {
    queueFeedbackCrawl(theme, prefs.perThemeCooldownMs, { excludeHosts, anchors, source: signal });
  } else if (signal === "later") {
    kickThemeCrawl(theme, prefs, "signal:later", excludeHosts, anchors);
  }
}

/**
 * 选下一个 ambient 要踢的主题：
 *  - 综合用户「主题亲和度」+ 「实时预算」
 *  - 亲和度 > 0.5 的为候选；按 (affinity × budget) 排序
 *  - 取分数前一半（向上取整）
 *  - 在前一半里轮转挑一个（按分钟数取模），避免一直只踢第一个
 */
export function pickAmbientTheme(prefs: HomeBrowsePrefs): BrowseThemeId | null {
  const budgets = peekCrawlerBudgets();
  const memoryBoosts = getMemoryThemeBoosts();
  const prediction = browsePredictor(prefs);
  const candidates = BROWSE_THEME_ORDER
    .map(theme => ({ theme, affinity: prediction.affinity(theme) }))
    .filter(({ theme, affinity }) => theme !== "other" && affinity > 0.5 &&
      (prefs.themeAffinity[theme] ?? 0.5) >= 0.28)
    .map(({ theme, affinity }) => {
      const budget = budgets[theme] ?? BUDGET_DEFAULT;
      const memBoost = memoryBoosts[theme] ?? 1;
      return { theme, score: affinity * budget * memBoost };
    })
    .sort((a, b) => b.score - a.score);
  if (candidates.length === 0) return null;
  const half = Math.max(1, Math.ceil(candidates.length / 2));
  const top = candidates.slice(0, half);
  // 分钟级轮转，避免持续命中同一个主题
  const minute = Math.floor(Date.now() / 60_000);
  const idx = minute % top.length;
  return top[idx]?.theme ?? null;
}

/** 一次"轮询"：挑一个主题踢；若用户还没攒下偏好则退化到通用拉新 */
export function ambientKick(
  prefs: RealtimeCrawlerPrefs,
  homeBrowsePrefs: HomeBrowsePrefs
): void {
  if (!hasConsent(prefs) || !realtimeCrawlSignal() || !isPlaymateDesktop()) return;
  const theme = pickAmbientTheme(homeBrowsePrefs);
  if (theme) {
    kickThemeCrawl(theme, prefs, "ambient");
  } else {
    kickGenericCrawl(prefs, "ambient_no_favorite");
  }
}
