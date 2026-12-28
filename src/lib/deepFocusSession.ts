/**
 * 晚间深耕（Deep Focus）—— 把"稍后看 / 收藏"从被动列表变成主动行动。
 *
 * 核心闭环：
 *   主刷时点⏱稍后 → 晚间深耕队列 → ✓ 看完了 / ⏰ 再放一周 / 📦 归档 → 统计入画像
 *
 * 这是 DongBean 的第二个深度场景（第一个是摸鱼）。和摸鱼的"主动消费时间"相对，
 * 深耕是"主动清空你为自己攒下的兴趣 backlog"。
 *
 * 设计原则：
 *  - 严格顺序进行：一次一条，按"添加时间最久"优先
 *  - 三个明确动作：看完了 / 再放一周 / 归档
 *  - 完成数据持久化，给画像和月度回顾用
 *  - 隐私模式下不记完成日志
 */

import type { HomeBrowseLibrary, HomeSavedSite } from "./homeBrowseLibrary";

export type DeepFocusPrefs = {
  /** 推荐进入时段（小时数，24h 制）的开始 */
  suggestStartHour: number;
  /** 推荐进入时段的结束 */
  suggestEndHour: number;
  /** 队列里是否包含"长期未访问"的收藏 */
  includeFavorites: boolean;
  /** 收藏多久未访问才算"该再看看"（毫秒） */
  favoriteStaleAfterMs: number;
  /** 一次会话目标条数 —— 看完即结束（用户也可继续）*/
  perSessionTarget: number;
  version: 1;
};

export function defaultDeepFocusPrefs(): DeepFocusPrefs {
  return {
    suggestStartHour: 19,
    suggestEndHour: 22,
    includeFavorites: true,
    favoriteStaleAfterMs: 14 * 24 * 60 * 60 * 1000,
    perSessionTarget: 5,
    version: 1
  };
}

export function normalizeDeepFocusPrefs(raw: unknown): DeepFocusPrefs {
  const def = defaultDeepFocusPrefs();
  if (!raw || typeof raw !== "object") return def;
  const o = raw as Record<string, unknown>;
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  return {
    suggestStartHour: num(o.suggestStartHour, def.suggestStartHour, 0, 23),
    suggestEndHour: num(o.suggestEndHour, def.suggestEndHour, 1, 24),
    includeFavorites:
      typeof o.includeFavorites === "boolean" ? o.includeFavorites : def.includeFavorites,
    favoriteStaleAfterMs: num(
      o.favoriteStaleAfterMs,
      def.favoriteStaleAfterMs,
      24 * 60 * 60 * 1000,
      365 * 24 * 60 * 60 * 1000
    ),
    perSessionTarget: num(o.perSessionTarget, def.perSessionTarget, 1, 30),
    version: 1
  };
}

/** ============ 队列构建 ============ */

export type FocusQueueItem = HomeSavedSite & {
  /** 来源：是用户明确"稍后看"的（高优先），还是"久未访问的收藏"（次优先） */
  source: "later" | "stale_favorite";
};

/**
 * 构建本次深耕的队列：
 *  - 第 1 优先级：所有 "later"（稍后看）项，按 addedAt 升序（最早攒下的先看）
 *  - 第 2 优先级（可关）：所有 "favorite" 中超过 staleAfterMs 没看的，按 addedAt 升序
 *  - 已被"跳过/snooze"过的 host 在 snooze 期内不再出现（snooze 列表存在 prefs 外部）
 */
export function buildFocusQueue(
  library: HomeBrowseLibrary,
  prefs: DeepFocusPrefs,
  snoozedHosts: Map<string, number> = new Map(),
  now = Date.now()
): FocusQueueItem[] {
  const out: FocusQueueItem[] = [];

  const later = library.items
    .filter((it) => it.kind === "later")
    .filter((it) => {
      const until = snoozedHosts.get(it.host);
      return !until || until <= now;
    })
    .sort((a, b) => a.addedAt - b.addedAt);

  for (const it of later) out.push({ ...it, source: "later" });

  if (prefs.includeFavorites) {
    const staleCutoff = now - prefs.favoriteStaleAfterMs;
    const favs = library.items
      .filter((it) => it.kind === "favorite")
      .filter((it) => it.addedAt <= staleCutoff)
      .filter((it) => {
        const until = snoozedHosts.get(it.host);
        return !until || until <= now;
      })
      .sort((a, b) => a.addedAt - b.addedAt);
    for (const it of favs) out.push({ ...it, source: "stale_favorite" });
  }

  return out;
}

/** 在合适时段建议进入：仅在用户开机+空闲时段+队列非空时给一行温柔提示 */
export function shouldSuggestDeepFocus(
  prefs: DeepFocusPrefs,
  queueLen: number,
  now = new Date()
): boolean {
  if (queueLen === 0) return false;
  const h = now.getHours();
  return h >= prefs.suggestStartHour && h < prefs.suggestEndHour;
}

/** ============ snooze 与完成日志（localStorage） ============ */

const SNOOZE_KEY = "playmate_deep_focus_snooze_v1";
const COMPLETION_KEY = "playmate_deep_focus_completion_v1";
const RETENTION_DAYS = 30;

/** snoozeUntil 按 host 记录 */
export type SnoozeMap = Record<string, number>;

export function readSnoozeMap(): SnoozeMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(SNOOZE_KEY);
    if (!raw) return {};
    const o = JSON.parse(raw) as unknown;
    if (!o || typeof o !== "object") return {};
    const out: SnoozeMap = {};
    const now = Date.now();
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > now) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSnoozeMap(m: SnoozeMap) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
}

export function snoozeHost(host: string, untilMs: number) {
  const m = readSnoozeMap();
  m[host.toLowerCase()] = untilMs;
  writeSnoozeMap(m);
}

/** ============ 完成日志：每天一条聚合 ============ */

export type FocusDay = {
  day: string; // YYYY-MM-DD
  completed: number;
  snoozed: number;
  archived: number;
};

export type FocusLog = {
  days: FocusDay[];
  version: 1;
};

function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readLog(): FocusLog {
  if (typeof localStorage === "undefined") return { days: [], version: 1 };
  try {
    const raw = localStorage.getItem(COMPLETION_KEY);
    if (!raw) return { days: [], version: 1 };
    const o = JSON.parse(raw) as unknown;
    if (!o || typeof o !== "object") return { days: [], version: 1 };
    const days = Array.isArray((o as FocusLog).days) ? (o as FocusLog).days : [];
    return {
      days: days
        .filter((d): d is FocusDay => !!d && typeof d.day === "string")
        .map((d) => ({
          day: d.day,
          completed: typeof d.completed === "number" ? d.completed : 0,
          snoozed: typeof d.snoozed === "number" ? d.snoozed : 0,
          archived: typeof d.archived === "number" ? d.archived : 0
        })),
      version: 1
    };
  } catch {
    return { days: [], version: 1 };
  }
}

function writeLog(log: FocusLog) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(COMPLETION_KEY, JSON.stringify(log));
  } catch {
    /* ignore */
  }
}

function pruneAndUpdate(
  days: FocusDay[],
  today: string,
  action: "completed" | "snoozed" | "archived"
): FocusDay[] {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - RETENTION_DAYS + 1);
  const cutoffKey = todayKey(cutoff);
  const filtered = days.filter((d) => d.day >= cutoffKey);
  let entry = filtered.find((d) => d.day === today);
  if (!entry) {
    entry = { day: today, completed: 0, snoozed: 0, archived: 0 };
    filtered.push(entry);
  }
  entry[action] += 1;
  filtered.sort((a, b) => a.day.localeCompare(b.day));
  return filtered;
}

export function recordFocusAction(action: "completed" | "snoozed" | "archived") {
  const log = readLog();
  const days = pruneAndUpdate(log.days, todayKey(), action);
  writeLog({ days, version: 1 });
}

export function getFocusLog(): FocusLog {
  return readLog();
}

/** 派生统计：供画像和月度回顾用 */
export type FocusSummary = {
  /** 过去 30 天的总完成数（看完了）*/
  totalCompleted: number;
  /** 过去 30 天的总归档数 */
  totalArchived: number;
  /** 过去 30 天的总暂缓数 */
  totalSnoozed: number;
  /** 本周完成（最近 7 天）*/
  weeklyCompleted: number;
  /** 当前有多少天处于"连续完成 ≥1 条"的连胜 */
  currentStreak: number;
};

export function summarizeFocus(log: FocusLog = getFocusLog(), now = new Date()): FocusSummary {
  let totalCompleted = 0;
  let totalArchived = 0;
  let totalSnoozed = 0;
  let weeklyCompleted = 0;
  const week = new Date(now);
  week.setDate(week.getDate() - 6);
  const weekKey = todayKey(week);

  for (const d of log.days) {
    totalCompleted += d.completed;
    totalArchived += d.archived;
    totalSnoozed += d.snoozed;
    if (d.day >= weekKey) weeklyCompleted += d.completed;
  }

  // 连胜：从今天往前数，连续 N 天 completed > 0
  let streak = 0;
  const reverseSorted = [...log.days].sort((a, b) => b.day.localeCompare(a.day));
  const cursor = new Date(now);
  for (const d of reverseSorted) {
    const dayKey = todayKey(cursor);
    if (d.day !== dayKey) break;
    if (d.completed <= 0) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    totalCompleted,
    totalArchived,
    totalSnoozed,
    weeklyCompleted,
    currentStreak: streak
  };
}
