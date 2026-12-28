/**
 * 月度回顾：把过去 30 天的使用数据拼成一张可分享的总结卡。
 *
 * 设计目的：
 *  - 让用户每月看一次"过去这一个月我和 DongBean 之间发生了什么"
 *  - 用具体数字带温度地呈现，而不是冷冰冰的统计
 *  - 让用户感受到产品在帮他**省时间 / 找到喜欢 / 沉淀兴趣**
 *
 * 触发逻辑（在 App 层）：
 *  - 每月 1 号自动弹一次（用 lastShownMonth 防重复）
 *  - 任何时候用户也可主动从「⋯ → 月度回顾」打开
 *
 * 数据来源（全部本机已有）：
 *  - homeUsageLog：过去 30 天主题/时段分布、活跃天数、总条数
 *  - homeBrowsePrefs.themeAffinity：本月新晋喜欢的主题（亲和度 > 0.6 且最近一周才达到）
 *    —— 由于亲和度没记 timestamp，这里用更可行的"亲和度增量"近似：
 *       我们和 prev 月份对比时，把当前 themeAffinity 与 30 天前的 themeAffinity 比，
 *       但 30 天前没存档；所以退化为"当前最爱主题"+"画像里新增的"
 *  - homeBrowseLibrary：本月新收藏的站、稍后看的数量
 *  - peekRestraint：今日条数（用于估算克制成绩，月度更准的算法 see comment 内）
 *
 * 持久化：
 *  - `monthlyReviewState.lastShownMonth`（YYYY-MM）→ UserState
 *  - 报告本身不持久化，每次打开都根据当下数据派生（数据本身已持久化）
 */

import type { BrowseThemeId } from "./homeBrowseThemes";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import type { HomeBrowseLibrary } from "./homeBrowseLibrary";
import { getUsageLog, type UsageDay } from "./homeUsageLog";
import { summarizeFocus } from "./deepFocusSession";
import { isEnglishLocale } from "./appLocale";
import { browseThemeLabel } from "./regionBundle";
import { timeOfDayLabel } from "../en/labels";
import type { TimeOfDayId } from "./timeOfDay";

export type MonthlyReviewState = {
  /** 最近一次自动弹出的月份键（YYYY-MM）；0/空串表示未弹过 */
  lastShownMonth: string;
  version: 1;
};

export function defaultMonthlyReviewState(): MonthlyReviewState {
  return { lastShownMonth: "", version: 1 };
}

export function normalizeMonthlyReviewState(raw: unknown): MonthlyReviewState {
  if (!raw || typeof raw !== "object") return defaultMonthlyReviewState();
  const o = raw as Record<string, unknown>;
  return {
    lastShownMonth: typeof o.lastShownMonth === "string" ? o.lastShownMonth : "",
    version: 1
  };
}

/** 本月份 key：YYYY-MM */
export function currentMonthKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/** 决定"现在该不该自动弹月度回顾" —— 每月只在月初 1-5 号弹一次 */
export function shouldShowMonthlyReview(state: MonthlyReviewState, now = new Date()): boolean {
  const month = currentMonthKey(now);
  if (state.lastShownMonth === month) return false;
  // 1-5 号是"月初"——给用户几天宽限，错过 1 号还能弹
  const dayOfMonth = now.getDate();
  if (dayOfMonth > 5) return false;
  // 但要确保至少有一些数据可呈现 —— 完全空数据弹出来很尴尬
  const log = getUsageLog();
  const hasAnyData = log.days.some((d) => d.total > 0);
  return hasAnyData;
}

/** ============ 报告派生 ============ */

export type ReviewLine = {
  eyebrow: string; // 顶部小字
  big: string; // 主显示
  hint?: string; // 副文案
};

export type MonthlyReview = {
  monthLabel: string; // "2025 年 11 月"
  totalSlides: number;
  activeDays: number;
  topTheme: BrowseThemeId | null;
  topThemeCount: number;
  /** 用一句话拼出来的标题，作为报告 hero */
  heroSentence: string;
  /** 主题 top 5（含次数） */
  topThemes: Array<{ theme: BrowseThemeId; count: number }>;
  /** 时段分布（条数） */
  byTimeOfDay: Array<{ time: TimeOfDayId; count: number; pct: number }>;
  /** "新晋喜欢"：当前亲和度高的主题（> 0.6），最多 4 个 */
  newLoves: BrowseThemeId[];
  /** 收藏 / 稍后 / 屏蔽 / 活跃天数 四格 */
  stats: { favorite: number; later: number; blocked: number; activeDays: number };
  /** 几个温柔的"它在帮你"句子 */
  reflections: string[];
};

export function buildMonthlyReview(input: {
  prefs: HomeBrowsePrefs;
  library: HomeBrowseLibrary;
  now?: Date;
}): MonthlyReview {
  const now = input.now ?? new Date();
  const log = getUsageLog();

  // —— 主题统计
  const byTheme = new Map<BrowseThemeId, number>();
  const byTime: Partial<Record<TimeOfDayId, number>> = {};
  let total = 0;
  let activeDays = 0;
  for (const day of log.days) {
    if (day.total > 0) activeDays += 1;
    total += day.total;
    for (const [t, n] of Object.entries(day.byTheme)) {
      if (typeof n !== "number") continue;
      byTheme.set(t as BrowseThemeId, (byTheme.get(t as BrowseThemeId) ?? 0) + n);
    }
    for (const [t, n] of Object.entries(day.byTimeOfDay)) {
      if (typeof n !== "number") continue;
      byTime[t as TimeOfDayId] = (byTime[t as TimeOfDayId] ?? 0) + n;
    }
  }
  const topThemes = [...byTheme.entries()]
    .map(([theme, count]) => ({ theme, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const topTheme = topThemes[0]?.theme ?? null;
  const topThemeCount = topThemes[0]?.count ?? 0;

  const byTimeOfDay = (["morning", "noon", "afternoon", "evening", "late"] as TimeOfDayId[]).map(
    (time) => ({
      time,
      count: byTime[time] ?? 0,
      pct: total > 0 ? ((byTime[time] ?? 0) / total) * 100 : 0
    })
  );

  // —— 新晋喜欢：亲和度 > 0.6 的主题，从高到低；用前 4
  const newLoves = Object.entries(input.prefs.themeAffinity ?? {})
    .filter(([, v]) => typeof v === "number" && (v as number) > 0.6)
    .sort((a, b) => (b[1] as number) - (a[1] as number))
    .slice(0, 4)
    .map(([t]) => t as BrowseThemeId);

  // —— 沉淀
  const favorite = input.library.items.filter((it) => it.kind === "favorite").length;
  const later = input.library.items.filter((it) => it.kind === "later").length;
  const blocked = Object.keys(input.prefs.hostBlockedAt ?? {}).length;

  // —— hero 句
  const monthLabel = isEnglishLocale()
    ? new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long" }).format(now)
    : `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`;
  const heroSentence = buildHero({
    monthLabel,
    total,
    activeDays,
    topTheme,
    topThemeCount,
    busiest: pickBusiest(byTimeOfDay)
  });

  // —— 几句反思
  const focusSummary = summarizeFocus();
  const reflections = buildReflections({
    favorite,
    later,
    blocked,
    activeDays,
    total,
    newLoves,
    log,
    focusCompleted: focusSummary.totalCompleted,
    focusArchived: focusSummary.totalArchived,
    focusStreak: focusSummary.currentStreak
  });

  return {
    monthLabel,
    totalSlides: total,
    activeDays,
    topTheme,
    topThemeCount,
    heroSentence,
    topThemes,
    byTimeOfDay,
    newLoves,
    stats: { favorite, later, blocked, activeDays },
    reflections
  };
}

function pickBusiest(rows: Array<{ time: TimeOfDayId; count: number }>): TimeOfDayId | null {
  let best: TimeOfDayId | null = null;
  let max = 0;
  for (const r of rows) {
    if (r.count > max) {
      max = r.count;
      best = r.time;
    }
  }
  return best;
}

function buildHero(args: {
  monthLabel: string;
  total: number;
  activeDays: number;
  topTheme: BrowseThemeId | null;
  topThemeCount: number;
  busiest: TimeOfDayId | null;
}): string {
  const en = isEnglishLocale();
  if (args.total === 0) {
    return en
      ? `${args.monthLabel}: still getting to know each other.`
      : `${args.monthLabel}：还在和你慢慢熟悉。`;
  }
  const parts: string[] = [];
  if (args.topTheme) {
    parts.push(
      en
        ? `You often browse ${browseThemeLabel(args.topTheme)}`
        : `你最常看 ${browseThemeLabel(args.topTheme)}`
    );
  }
  if (args.busiest) {
    parts.push(
      en
        ? `usually open me in the ${timeOfDayLabel(args.busiest)}`
        : `常在${timeOfDayLabel(args.busiest)}打开我`
    );
  }
  if (args.activeDays >= 3) {
    parts.push(
      en ? `together ${args.activeDays} days` : `一共一起 ${args.activeDays} 天`
    );
  }
  if (parts.length > 0) return parts.join(en ? ", " : "，") + (en ? "." : "。");
  return en
    ? `We browsed ${args.total} items together this month.`
    : `这一个月我们一起刷了 ${args.total} 条。`;
}

function buildReflections(args: {
  favorite: number;
  later: number;
  blocked: number;
  activeDays: number;
  total: number;
  newLoves: BrowseThemeId[];
  log: { days: UsageDay[] };
  focusCompleted: number;
  focusArchived: number;
  focusStreak: number;
}): string[] {
  const out: string[] = [];
  const en = isEnglishLocale();
  const themeNames = (themes: BrowseThemeId[]) =>
    themes.map((t) => browseThemeLabel(t)).join(en ? ", " : "、");

  if (args.favorite + args.later > 0) {
    out.push(
      en
        ? `You saved ${args.favorite} favorite${args.favorite === 1 ? "" : "s"}${
            args.later > 0 ? ` and ${args.later} watch-later` : ""
          } — worth coming back to.`
        : `你这段时间沉淀下来 ${args.favorite} 个收藏${
            args.later > 0 ? `、${args.later} 个稍后看` : ""
          }——这些是你愿意再回来看的。`
    );
  }
  if (args.focusCompleted + args.focusArchived >= 3) {
    out.push(
      en
        ? `In deep focus you finished ${args.focusCompleted} and archived ${args.focusArchived} — not just saved, actually cleared.`
        : `你在深耕里看完了 ${args.focusCompleted} 个、归档了 ${args.focusArchived} 个——不只是收藏，是真的处理掉了。`
    );
  }
  if (args.focusStreak >= 3) {
    out.push(
      en
        ? `${args.focusStreak} days in a row in deep focus — a quiet, steady habit.`
        : `连续 ${args.focusStreak} 天进过深耕——这是一个不张扬但稳健的小习惯。`
    );
  }
  if (args.blocked >= 3) {
    out.push(
      en
        ? `You blocked ${args.blocked} sites — trimming what you dislike leaves more of you.`
        : `你屏蔽了 ${args.blocked} 个站——剪掉不喜欢的，留下的就是你的样子。`
    );
  }
  if (args.newLoves.length >= 2) {
    out.push(
      en
        ? `Lately you're into ${themeNames(args.newLoves.slice(0, 2))}.`
        : `你最近偏爱 ${themeNames(args.newLoves.slice(0, 2))} 的内容。`
    );
  }
  if (args.activeDays >= 5) {
    const avg = args.total > 0 ? Math.round(args.total / args.activeDays) : 0;
    if (avg > 0) {
      out.push(
        en
          ? `About ${avg} items per active day — a steady little rhythm.`
          : `平均每个活跃日刷 ${avg} 条——是个稳定的小习惯了。`
      );
    }
  }
  if (args.activeDays >= 21) {
    out.push(
      en
        ? "21+ days together — habits often take shape around here."
        : "已经一起 21 天以上 —— 一个习惯通常在这里成型。"
    );
  }
  if (out.length === 0) {
    out.push(
      en
        ? "We're just getting started this month. Browse a bit more and the next review will feel more like you."
        : "这个月我们才刚开始。多刷一会儿，下次回顾就会更像你。"
    );
  }
  return out;
}
