import type { BrowseThemeId } from "./browseThemeRules";
import type { HomeBrowsePrefs } from "./homeBrowsePrefs";
import type { HomeBrowseRules } from "./homeBrowseRules";
import type { RestraintPrefs } from "./restraintPrefs";
import type { TimeOfDayId } from "./timeOfDay";

// The stored field is kept for older profiles. New values describe a chosen activity.
export const ACTIVITIES = ["reading", "organize", "create", "leisure"] as const;
export type RoleId = (typeof ACTIVITIES)[number] | "custom";
export type FreeTimeBucket = TimeOfDayId | "anytime";
export type PrimaryIntent = "relax" | "learn" | "news" | "discover";

export const ROLE_LABELS: Record<RoleId, string> = {
  reading: "阅读资料", organize: "整理任务", create: "自由创作", leisure: "休闲放松", custom: "不指定"
};
export const ROLE_HINTS: Record<RoleId, string> = {
  reading: "阅读与百科", organize: "实用工具", create: "设计与摄影", leisure: "影音与游戏", custom: "不预填主题"
};
export const FREE_TIME_LABELS: Record<FreeTimeBucket, string> = {
  morning: "早晨", noon: "中午", afternoon: "下午", evening: "晚间", late: "深夜", anytime: "不指定"
};
export const INTENT_LABELS: Record<PrimaryIntent, string> = {
  relax: "轻松有趣", learn: "学习提升", news: "新闻资讯", discover: "探索发现"
};

export type OnboardingAnswers = {
  role?: RoleId;
  freeTime?: FreeTimeBucket;
  intent?: PrimaryIntent;
};

/** 保存引导完成时间和明确选定的活动。 */
export type OnboardingState = {
  /** 0 表示未完成；时间戳表示完成时机 */
  onboardedAt: number;
  role: RoleId;
  version: 1;
};

export function defaultOnboardingState(): OnboardingState {
  return { onboardedAt: 0, role: "custom", version: 1 };
}

export function normalizeOnboardingState(raw: unknown): OnboardingState {
  const def = defaultOnboardingState();
  if (!raw || typeof raw !== "object") return def;
  const o = raw as Record<string, unknown>;
  const role = ACTIVITIES.find(activity => activity === o.role) ?? def.role;
  return {
    onboardedAt: typeof o.onboardedAt === "number" && Number.isFinite(o.onboardedAt) ? o.onboardedAt : 0,
    role,
    version: 1
  };
}

const ACTIVITY_THEMES: Record<RoleId, BrowseThemeId[]> = {
  reading: ["read", "encyclopedia"],
  organize: ["tool"],
  create: ["design", "photography"],
  leisure: ["video", "music", "game"],
  custom: []
};
const INTENT_THEMES: Record<PrimaryIntent, BrowseThemeId[]> = {
  relax: ["funny", "music"],
  learn: ["learn"],
  news: ["news"],
  discover: ["science", "travel"]
};

export function applyOnboardingPrefill(input: {
  answers: OnboardingAnswers;
  homeBrowsePrefs: HomeBrowsePrefs;
  homeBrowseRules: HomeBrowseRules;
  restraintPrefs: RestraintPrefs;
}): {
  homeBrowsePrefs: HomeBrowsePrefs;
  homeBrowseRules: HomeBrowseRules;
  restraintPrefs: RestraintPrefs;
} {
  const { role = "custom", intent, freeTime } = input.answers;
  const { homeBrowsePrefs, homeBrowseRules, restraintPrefs } = input;
  const themes = new Set([...ACTIVITY_THEMES[role], ...(intent ? INTENT_THEMES[intent] : [])]);
  if (!themes.size) return { homeBrowsePrefs, homeBrowseRules, restraintPrefs };

  // Only add missing preferences. Never overwrite a manual choice or change limits.
  if (freeTime && freeTime !== "anytime") {
    const periods = { ...homeBrowseRules.timeOfDay.themeBoostByTimeOfDay };
    const weights = { ...periods[freeTime] };
    for (const theme of themes) weights[theme] ??= 1.4;
    periods[freeTime] = weights;
    const timeOfDay = { ...homeBrowseRules.timeOfDay, themeBoostByTimeOfDay: periods };
    return { homeBrowsePrefs, homeBrowseRules: { ...homeBrowseRules, timeOfDay }, restraintPrefs };
  }
  const themeAffinity = { ...homeBrowsePrefs.themeAffinity };
  for (const theme of themes) themeAffinity[theme] ??= 0.65;
  return { homeBrowsePrefs: { ...homeBrowsePrefs, themeAffinity }, homeBrowseRules, restraintPrefs };
}
