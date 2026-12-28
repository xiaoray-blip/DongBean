import type { BrowseThemeId } from "./homeBrowseThemes";
import type { SceneHint } from "./store";
import {
  defaultTimeOfDayRules,
  effectiveBlockedThemes,
  effectiveThemeBoost,
  normalizeTimeOfDayRules,
  type TimeOfDayId,
  type TimeOfDayRules
} from "./timeOfDay";

export type HomeBrowseRules = {
  /** 永远不出现的主题 */
  blockedThemes: BrowseThemeId[];
  /**
   * 按场景限定“只推这些主题”（空数组/缺省表示不限制）。
   * - win_work：办公学习
   * - win_relax：休息摸鱼
   */
  allowedThemesByScene: Partial<Record<Exclude<SceneHint, "none">, BrowseThemeId[]>>;
  /**
   * 按时段调整主题倾向 / 禁推。
   * 默认值由 timeOfDay.ts 提供；用户可在「个性化规则」里覆盖。
   */
  timeOfDay: TimeOfDayRules;
  version: 1;
};

export function defaultHomeBrowseRules(): HomeBrowseRules {
  return {
    blockedThemes: [],
    allowedThemesByScene: {},
    timeOfDay: defaultTimeOfDayRules(),
    version: 1
  };
}

export function normalizeHomeBrowseRules(raw: unknown): HomeBrowseRules {
  if (!raw || typeof raw !== "object") return defaultHomeBrowseRules();
  const o = raw as Record<string, unknown>;
  const blockedThemes = Array.isArray(o.blockedThemes)
    ? (o.blockedThemes.filter((x): x is BrowseThemeId => typeof x === "string") as BrowseThemeId[])
    : [];
  const allowedThemesByScene: HomeBrowseRules["allowedThemesByScene"] = {};
  const a = o.allowedThemesByScene;
  if (a && typeof a === "object" && !Array.isArray(a)) {
    for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
      if (k !== "win_work" && k !== "win_relax") continue;
      if (!Array.isArray(v)) continue;
      allowedThemesByScene[k] = v.filter(
        (x): x is BrowseThemeId => typeof x === "string"
      ) as BrowseThemeId[];
    }
  }
  return {
    blockedThemes: [...new Set(blockedThemes)].slice(0, 60),
    allowedThemesByScene,
    timeOfDay: normalizeTimeOfDayRules(o.timeOfDay),
    version: 1
  };
}

/**
 * 综合 scene + timeOfDay 算出当前 feed 的允许集 / 禁止集。
 *  - blocked = 规则禁推 ∪ 时段禁推
 *  - allowed = scene 限定（若设置）—— 时段不参与 allowed 计算，
 *    时段只通过 boost（权重倍率）调整主题倾向。
 */
export function computeAllowedThemes(
  rules: HomeBrowseRules | undefined,
  scene: SceneHint,
  time?: TimeOfDayId
): { allowed: Set<BrowseThemeId> | null; blocked: Set<BrowseThemeId> } {
  const blocked = new Set<BrowseThemeId>(rules?.blockedThemes ?? []);
  if (time) {
    for (const t of effectiveBlockedThemes(rules?.timeOfDay, time)) blocked.add(t);
  }
  if (!rules) return { allowed: null, blocked };
  if (scene !== "win_work" && scene !== "win_relax") return { allowed: null, blocked };
  const list = rules.allowedThemesByScene?.[scene] ?? [];
  if (!list.length) return { allowed: null, blocked };
  return { allowed: new Set(list), blocked };
}

/** 取当前时段的主题倍率表（供 pickFromCandidates / allocateThemeQuotas 使用） */
export function computeThemeBoost(
  rules: HomeBrowseRules | undefined,
  time?: TimeOfDayId
): Partial<Record<BrowseThemeId, number>> {
  if (!time) return {};
  return effectiveThemeBoost(rules?.timeOfDay, time);
}
