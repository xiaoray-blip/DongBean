import type { BrowseThemeId } from "./homeBrowseThemes";

export type TimeOfDayId = "morning" | "noon" | "afternoon" | "evening" | "late";

export const TIME_OF_DAY_ORDER: TimeOfDayId[] = ["morning", "noon", "afternoon", "evening", "late"];

export const TIME_OF_DAY_LABELS: Record<TimeOfDayId, string> = {
  morning: "早晨",
  noon: "中午",
  afternoon: "下午",
  evening: "晚间",
  late: "深夜"
};

export const TIME_OF_DAY_HOURS: Record<TimeOfDayId, string> = {
  morning: "6:00–11:30",
  noon: "11:30–14:00",
  afternoon: "14:00–18:00",
  evening: "18:00–22:00",
  late: "22:00–次日 6:00"
};

/** 根据本地小时数（0-23）判定时段 */
export function detectTimeOfDay(hour: number): TimeOfDayId {
  if (hour >= 6 && hour < 11.5) return "morning";
  if (hour >= 11.5 && hour < 14) return "noon";
  if (hour >= 14 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 22) return "evening";
  return "late";
}

/** 当前时段（从系统时间推断） */
export function currentTimeOfDay(now = new Date()): TimeOfDayId {
  return detectTimeOfDay(now.getHours() + now.getMinutes() / 60);
}

/** Time periods are neutral until a user chooses topics. */
export const DEFAULT_THEME_BOOST_BY_TIME: Record<TimeOfDayId, Partial<Record<BrowseThemeId, number>>> = {
  morning: {}, noon: {}, afternoon: {}, evening: {}, late: {}
};
export const DEFAULT_BLOCKED_THEMES_BY_TIME: Record<TimeOfDayId, BrowseThemeId[]> = {
  morning: [], noon: [], afternoon: [], evening: [], late: []
};

/** 用户可覆盖的节律配置（持久化在 homeBrowseRules 里） */
export type TimeOfDayRules = {
  /** 每个时段的主题权重倍率（覆盖默认）；缺省时用 DEFAULT_THEME_BOOST_BY_TIME */
  themeBoostByTimeOfDay?: Partial<Record<TimeOfDayId, Partial<Record<BrowseThemeId, number>>>>;
  /** 每个时段禁推的主题（覆盖默认） */
  blockedThemesByTimeOfDay?: Partial<Record<TimeOfDayId, BrowseThemeId[]>>;
  /** 用户关闭节律：返回所有时段都用同一份口味 */
  disabled?: boolean;
};

export function defaultTimeOfDayRules(): TimeOfDayRules {
  return {};
}

/** 取某时段的有效 boost 表（合并用户覆盖与默认） */
export function effectiveThemeBoost(
  rules: TimeOfDayRules | undefined,
  time: TimeOfDayId
): Partial<Record<BrowseThemeId, number>> {
  if (rules?.disabled) return {};
  const userOverride = rules?.themeBoostByTimeOfDay?.[time];
  // 用户配置如果存在就**整段替换**（更直观，避免合并出意外结果）
  if (userOverride && Object.keys(userOverride).length > 0) return userOverride;
  return DEFAULT_THEME_BOOST_BY_TIME[time];
}

/** 取某时段的有效禁推主题 */
export function effectiveBlockedThemes(
  rules: TimeOfDayRules | undefined,
  time: TimeOfDayId
): BrowseThemeId[] {
  if (rules?.disabled) return [];
  const userOverride = rules?.blockedThemesByTimeOfDay?.[time];
  if (userOverride) return userOverride;
  return DEFAULT_BLOCKED_THEMES_BY_TIME[time];
}

export function normalizeTimeOfDayRules(raw: unknown): TimeOfDayRules {
  if (!raw || typeof raw !== "object") return defaultTimeOfDayRules();
  const o = raw as Record<string, unknown>;
  const out: TimeOfDayRules = {};
  if (typeof o.disabled === "boolean") out.disabled = o.disabled;

  if (o.themeBoostByTimeOfDay && typeof o.themeBoostByTimeOfDay === "object") {
    const boost: NonNullable<TimeOfDayRules["themeBoostByTimeOfDay"]> = {};
    for (const [k, v] of Object.entries(o.themeBoostByTimeOfDay as Record<string, unknown>)) {
      if (!TIME_OF_DAY_ORDER.includes(k as TimeOfDayId)) continue;
      if (!v || typeof v !== "object") continue;
      const inner: Partial<Record<BrowseThemeId, number>> = {};
      for (const [theme, mult] of Object.entries(v as Record<string, unknown>)) {
        if (typeof mult !== "number" || !Number.isFinite(mult)) continue;
        // 倍率范围 [0.1, 3] —— 太低会变成隐性禁推（应该走 blockedThemes），太高会失衡
        inner[theme as BrowseThemeId] = Math.max(0.1, Math.min(3, mult));
      }
      boost[k as TimeOfDayId] = inner;
    }
    out.themeBoostByTimeOfDay = boost;
  }

  if (o.blockedThemesByTimeOfDay && typeof o.blockedThemesByTimeOfDay === "object") {
    const blocked: NonNullable<TimeOfDayRules["blockedThemesByTimeOfDay"]> = {};
    for (const [k, v] of Object.entries(o.blockedThemesByTimeOfDay as Record<string, unknown>)) {
      if (!TIME_OF_DAY_ORDER.includes(k as TimeOfDayId)) continue;
      if (!Array.isArray(v)) continue;
      blocked[k as TimeOfDayId] = v.filter((x): x is BrowseThemeId => typeof x === "string");
    }
    out.blockedThemesByTimeOfDay = blocked;
  }

  return out;
}
