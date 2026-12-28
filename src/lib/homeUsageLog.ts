/**
 * 主页刷站的使用日志（每天一条聚合记录，最近 30 天滚动保留）。
 *
 * 设计目的：
 *  - 为已授权的本机报告提供主题与时段统计。
 *  - 长期还能驱动月度回顾报告。
 *
 * 设计原则：
 *  - 只在本机 localStorage 里持久化，不上云、不上报；隐私模式下完全不记。
 *  - 每天一条聚合，30 天上限；不存任何 host/href/title，只存"该主题/该时段被刷过几次"。
 *  - 写入吞吐很低（每条 slide 一次），但放在硬磁盘读 30 天数据是 O(30)，所以全量读写都没事。
 */

import type { BrowseThemeId } from "./homeBrowseThemes";
import type { TimeOfDayId } from "./timeOfDay";

const KEY = "playmate_usage_log_v1";
const RETENTION_DAYS = 30;

export type UsageDay = {
  /** YYYY-MM-DD（本地时区） */
  day: string;
  /** 该日每个主题被刷了几条（只算"消费过/离开过"的 slide） */
  byTheme: Partial<Record<BrowseThemeId, number>>;
  /** 该日各时段刷了几条 */
  byTimeOfDay: Partial<Record<TimeOfDayId, number>>;
  /** 该日的总条数（= sum(byTheme)） */
  total: number;
};

export type UsageLog = {
  days: UsageDay[];
  version: 1;
};

function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emptyLog(): UsageLog {
  return { days: [], version: 1 };
}

function freshDay(day: string): UsageDay {
  return { day, byTheme: {}, byTimeOfDay: {}, total: 0 };
}

function readLog(): UsageLog {
  if (typeof localStorage === "undefined") return emptyLog();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyLog();
    const o = JSON.parse(raw) as unknown;
    if (!o || typeof o !== "object") return emptyLog();
    const days = Array.isArray((o as UsageLog).days) ? (o as UsageLog).days : [];
    return {
      days: days
        .filter((d): d is UsageDay => !!d && typeof d.day === "string")
        .map((d) => ({
          day: d.day,
          byTheme:
            d.byTheme && typeof d.byTheme === "object"
              ? (d.byTheme as Partial<Record<BrowseThemeId, number>>)
              : {},
          byTimeOfDay:
            d.byTimeOfDay && typeof d.byTimeOfDay === "object"
              ? (d.byTimeOfDay as Partial<Record<TimeOfDayId, number>>)
              : {},
          total: typeof d.total === "number" && Number.isFinite(d.total) ? d.total : 0
        })),
      version: 1
    };
  } catch {
    return emptyLog();
  }
}

function writeLog(log: UsageLog) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* 写不进就放弃 —— 统计绝不阻塞产品 */
  }
}

/** 把过期天数剪掉，按日期升序返回 */
function prune(days: UsageDay[], now = new Date()): UsageDay[] {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - RETENTION_DAYS + 1);
  const cutoffKey = todayKey(cutoff);
  const filtered = days.filter((d) => d.day >= cutoffKey);
  filtered.sort((a, b) => a.day.localeCompare(b.day));
  return filtered;
}

/**
 * 记录一条 slide 的"被消费"事件。
 *  - 仅处理已确认的停留和使用记录
 *  - 隐私模式 / 搜索模式 调用前过滤
 */
export function recordSlideView(theme: BrowseThemeId, timeOfDay: TimeOfDayId) {
  const log = readLog();
  const today = todayKey();
  const pruned = prune(log.days);
  let entry = pruned.find((d) => d.day === today);
  if (!entry) {
    entry = freshDay(today);
    pruned.push(entry);
  }
  entry.byTheme[theme] = (entry.byTheme[theme] ?? 0) + 1;
  entry.byTimeOfDay[timeOfDay] = (entry.byTimeOfDay[timeOfDay] ?? 0) + 1;
  entry.total += 1;
  writeLog({ days: pruned, version: 1 });
}

/** 读完整日志（已按日期升序）—— 画像页与月度回顾用 */
export function getUsageLog(): UsageLog {
  const log = readLog();
  return { days: prune(log.days), version: 1 };
}

/** ============ 派生统计：供「咚豆画像」页直接展示 ============ */

export type UsageSummary = {
  /** 累计天数（在日志保留窗内有过至少 1 条记录的天数）*/
  activeDays: number;
  /** 累计条数 */
  totalSlides: number;
  /** 过去 N 天每个主题的总条数（降序）*/
  topThemes: Array<{ theme: BrowseThemeId; count: number }>;
  /** 过去 N 天每个时段的总条数 */
  byTimeOfDay: Partial<Record<TimeOfDayId, number>>;
  /** 最活跃时段（条数最多）*/
  busiestTimeOfDay: TimeOfDayId | null;
};

export function summarizeUsage(log: UsageLog = getUsageLog()): UsageSummary {
  const byTheme = new Map<BrowseThemeId, number>();
  const byTimeOfDay: Partial<Record<TimeOfDayId, number>> = {};
  let total = 0;
  for (const day of log.days) {
    for (const [t, n] of Object.entries(day.byTheme)) {
      if (typeof n !== "number") continue;
      byTheme.set(t as BrowseThemeId, (byTheme.get(t as BrowseThemeId) ?? 0) + n);
    }
    for (const [t, n] of Object.entries(day.byTimeOfDay)) {
      if (typeof n !== "number") continue;
      byTimeOfDay[t as TimeOfDayId] = (byTimeOfDay[t as TimeOfDayId] ?? 0) + n;
    }
    total += day.total;
  }
  const topThemes = [...byTheme.entries()]
    .map(([theme, count]) => ({ theme, count }))
    .sort((a, b) => b.count - a.count);
  let busiestTimeOfDay: TimeOfDayId | null = null;
  let busiestCount = 0;
  for (const [t, n] of Object.entries(byTimeOfDay)) {
    if (typeof n === "number" && n > busiestCount) {
      busiestCount = n;
      busiestTimeOfDay = t as TimeOfDayId;
    }
  }
  return {
    activeDays: log.days.filter((d) => d.total > 0).length,
    totalSlides: total,
    topThemes,
    byTimeOfDay,
    busiestTimeOfDay
  };
}
