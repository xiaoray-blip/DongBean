import type { Moment } from "./catalog";
import { momentByCatalogId } from "./regionBundle";
import type { AssistFeatureItem, AssistFeaturePrefs } from "./assistFeaturePrefs";
import { getAssistAffinity, isAssistBlacklisted } from "./assistFeaturePrefs";
import { dotTags } from "./tagSimilarity";

/** DongBean 气质主卡：至少 20% 概率走新鲜感排序 */
export const TEMPERAMENT_FRESHNESS_RATE = 0.2;

const ASSIST_LIST_FRESHNESS_RATE = 0.2;

function stableFreshnessRoll(scope: string, salt: string): number {
  let h = 2166136261;
  const s = `${scope}\0${salt}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const DEFAULT_TAG_WEIGHT = 0.5;

/** 由 catalog / 条目 id 推断与主卡一致的气质标签 */
export function inferAssistTemperamentTags(item: AssistFeatureItem): Record<string, number> {
  if (item.catalogId) {
    const m = momentByCatalogId(item.catalogId);
    if (m) return { ...m.tags };
  }
  const id = item.id.toLowerCase();
  const title = `${item.title} ${item.blurb}`.toLowerCase();

  if (/bili|youtube|video|feed|播放|热门/.test(id + title)) {
    return { play: 0.7, create: 0.55, energy: 0.5 };
  }
  if (/code|github|stack|mdn|npm|regex|cursor|composer|rules|debug|git/.test(id + title)) {
    return { mind: 0.85, create: 0.45, tool: 0.35 };
  }
  if (/shop|taobao|jd|购物/.test(id + title)) {
    return { routine: 0.5, play: 0.35, energy: 0.4 };
  }
  if (/zhihu|social|weibo|话题/.test(id + title)) {
    return { social: 0.8, mind: 0.35 };
  }
  if (/wiki|read|docs|文档|教程|news|资讯/.test(id + title)) {
    return { mind: 0.75, calm: 0.45 };
  }
  if (/pdf|ilovepdf|office|word|excel|ppt/.test(id + title)) {
    return { routine: 0.55, mind: 0.4, tool: 0.35 };
  }
  if (/diagram|excalidraw|figma|design|白板|流程/.test(id + title)) {
    return { create: 0.7, mind: 0.45 };
  }
  if (/translate|翻译|bing/.test(id + title)) {
    return { mind: 0.5, routine: 0.4 };
  }
  if (/tinypng|image|photo|photopea/.test(id + title)) {
    return { create: 0.55, play: 0.35 };
  }
  if (/music|spotify|播客/.test(id + title)) {
    return { calm: 0.65, routine: 0.4 };
  }
  if (/health|运动|睡眠/.test(id + title)) {
    return { body: 0.85, calm: 0.4 };
  }
  if (/maps|导航|本地生活/.test(id + title)) {
    return { routine: 0.55, nature: 0.35 };
  }
  return { mind: 0.4, tool: 0.35, routine: 0.3 };
}

export function catalogSurpriseForAssistItem(item: AssistFeatureItem): number {
  if (!item.catalogId) return 0.42;
  return momentByCatalogId(item.catalogId)?.surprise ?? 0.42;
}

export type AssistFeatureScoreParts = {
  temperament: number;
  affinity: number;
  lovedBoost: number;
  surprise: number;
  total: number;
};

export function scoreAssistFeature(
  item: AssistFeatureItem,
  tagPrefs: Record<string, number>,
  prefs: AssistFeaturePrefs,
  scope: string
): AssistFeatureScoreParts {
  const tags = inferAssistTemperamentTags(item);
  const temperament = dotTags(tagPrefs, tags, DEFAULT_TAG_WEIGHT);
  const affinity = getAssistAffinity(prefs, scope, item.id);
  const loved = prefs.lovedByScope[scope] ?? [];
  const lovedIdx = loved.indexOf(item.id);
  const lovedBoost = lovedIdx >= 0 ? 0.38 - lovedIdx * 0.04 : 0;
  const surprise = catalogSurpriseForAssistItem(item);
  const total = temperament * 0.52 + affinity * 0.34 + lovedBoost + surprise * 0.08;
  return { temperament, affinity, lovedBoost, surprise, total };
}

function applyAssistFreshnessMix<T extends AssistFeatureItem>(
  ordered: T[],
  tagPrefs: Record<string, number>,
  prefs: AssistFeaturePrefs,
  scope: string
): T[] {
  if (ordered.length < 3 || stableFreshnessRoll(scope, ordered.map((i) => i.id).join("|")) >= ASSIST_LIST_FRESHNESS_RATE) {
    return ordered;
  }

  const loved = new Set(prefs.lovedByScope[scope] ?? []);
  let bestIdx = -1;
  let bestFresh = -1;

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]!;
    if (loved.has(item.id)) continue;
    const aff = getAssistAffinity(prefs, scope, item.id);
    if (aff > 0.62) continue;
    const parts = scoreAssistFeature(item, tagPrefs, prefs, scope);
    const fresh = parts.surprise * 0.55 + parts.temperament * 0.25 + (1 - aff) * 0.2;
    if (fresh > bestFresh) {
      bestFresh = fresh;
      bestIdx = i;
    }
  }

  if (bestIdx < 2) return ordered;
  const next = [...ordered];
  const [picked] = next.splice(bestIdx, 1);
  const slotRoll = stableFreshnessRoll(scope, `${picked!.id}:slot`);
  const insertAt = 1 + Math.floor(slotRoll * Math.min(2, next.length));
  next.splice(insertAt, 0, picked!);
  return next;
}

/** 按 DongBean 气质 + 本条辅助的历史反馈排序，并少量穿插新鲜感 */
export function rankAssistFeatures<T extends AssistFeatureItem>(
  items: T[],
  scope: string,
  prefs: AssistFeaturePrefs,
  tagPrefs: Record<string, number>
): T[] {
  const filtered = items.filter((i) => !isAssistBlacklisted(prefs, scope, i.id));
  const loved = prefs.lovedByScope[scope] ?? [];
  const lovedSet = new Set(loved);
  const byId = new Map(filtered.map((x) => [x.id, x]));
  const pinned: T[] = [];
  for (const id of loved) {
    const item = byId.get(id);
    if (item) pinned.push(item);
  }
  const rest = filtered
    .filter((i) => !lovedSet.has(i.id))
    .map((item) => ({
      item,
      score: scoreAssistFeature(item, tagPrefs, prefs, scope).total
    }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  const merged = [...pinned, ...rest];
  if (prefs.modeByScope[scope]?.bootstrap) return merged;
  return applyAssistFreshnessMix(merged, tagPrefs, prefs, scope);
}

/** 按 catalog 气质排序 + 新鲜感（历史兼容；桌面端已并入 rankAssistFeatures） */
export function rankTemperamentCatalogMoments(
  catalogIds: string[],
  tagPrefs: Record<string, number>,
  prefs: AssistFeaturePrefs,
  scope: string
): string[] {
  const moments = catalogIds
    .map((id) => momentByCatalogId(id))
    .filter((m): m is Moment => Boolean(m));
  const momentById = new Map(moments.map((m) => [m.id, m]));

  const loved = new Set(prefs.lovedByScope[scope] ?? []);
  const scored = moments
    .map((m) => {
      const simId = `sim-${m.id}`;
      const affinity = getAssistAffinity(prefs, scope, simId);
      const temperament = dotTags(tagPrefs, m.tags, DEFAULT_TAG_WEIGHT);
      const lovedBoost = loved.has(simId) ? 0.35 : 0;
      return {
        id: m.id,
        score: temperament * 0.58 + affinity * 0.28 + m.surprise * 0.14 + lovedBoost
      };
    })
    .sort((a, b) => b.score - a.score);

  if (scored.length < 2 || stableFreshnessRoll(scope, scored.map((s) => s.id).join("|")) >= ASSIST_LIST_FRESHNESS_RATE) {
    return scored.map((s) => s.id);
  }

  let freshIdx = -1;
  let best = -1;
  for (let i = 0; i < scored.length; i++) {
    const m = momentById.get(scored[i]!.id)!;
    const aff = getAssistAffinity(prefs, scope, `sim-${m.id}`);
    if (aff > 0.55) continue;
    const fresh = m.surprise + dotTags(tagPrefs, m.tags, DEFAULT_TAG_WEIGHT) * 0.2;
    if (fresh > best) {
      best = fresh;
      freshIdx = i;
    }
  }
  if (freshIdx < 2) return scored.map((s) => s.id);

  const order = scored.map((s) => s.id);
  const [id] = order.splice(freshIdx, 1);
  order.splice(1, 0, id!);
  return order;
}

/** 主卡反馈时，辅助条目对气质标签的微调（与 applyFeedback 同量级） */
export function temperamentNudgeFromAssist(
  item: AssistFeatureItem,
  reaction: "love" | "like" | "dislike"
): Record<string, number> {
  const tags = inferAssistTemperamentTags(item);
  const scale = 1 / Math.max(Object.keys(tags).length, 1);
  const delta =
    reaction === "love" ? 0.1 : reaction === "like" ? 0.055 : reaction === "dislike" ? -0.07 : 0;
  if (delta === 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(tags)) {
    out[k] = delta * scale * v;
  }
  return out;
}

export function applyTemperamentNudge(
  prefs: Record<string, number>,
  nudge: Record<string, number>
): Record<string, number> {
  const next = { ...prefs };
  for (const [k, d] of Object.entries(nudge)) {
    next[k] = Math.min(1.35, Math.max(0.08, (next[k] ?? DEFAULT_TAG_WEIGHT) + d));
  }
  return next;
}

