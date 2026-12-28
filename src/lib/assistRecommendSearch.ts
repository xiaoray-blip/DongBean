/**
 * 新鲜池联网搜索：由推荐排序 + 咚豆专用引擎驱动，不再枚举分层候选词 × 多引擎。
 */

import type { AssistFeatureItem, AssistFeaturePrefs } from "./assistFeaturePrefs";
import { isAssistBlacklisted } from "./assistFeaturePrefs";
import {
  assistDerivedToPortals,
  deriveAssistDedicatedEngines
} from "./assistDerivedSearch";
import { rankAssistFeatures } from "./assistFeatureRank";
import { slugQueryForId } from "./assistGraduatedSearch";
import type { PageBrowseContext } from "./browserPageHints";
import { discoveryQueriesForDesktop, identityFromAppLabel } from "./desktopAppDiscovery";
import { buildDiscoveryQueries, hostDisplayLabel } from "./webHostDiscovery";
export { cleanTitleForQuery } from "./searchDirectLink";
import { cleanTitleForQuery, directSearchTitle, portalItemLinkLabel } from "./searchDirectLink";
import {
  WEB_COMPACT_SEARCH_IDS,
  webSearchEnginesToPortals
} from "./searchEngines";
import {
  applySearchEnginePrefsToPortals,
  type SearchEnginePrefs,
  type SearchPortalLike
} from "./searchEnginePrefs";
import type { AssistSkipGenRequest } from "./assistSkipGenerate";

export type RecommendSearchContext = {
  /** 窗口标题 / 播放短语 / 桌面 subject */
  primaryPhrase: string;
  subjectHint?: string;
  /** 标题解析出的未知前台域名，用于 site: 与同类站发现 */
  activeHost?: string;
  pageContext?: PageBrowseContext;
  /** 小众桌面软件展示名（进程/产品名推断） */
  desktopAppName?: string;
};

const MAX_FRESH_QUERIES = 2;
const MAX_FRESH_ITEMS_DEFAULT = 18;

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

/** 由推荐上下文与已排序静态条目提炼 1–2 条搜索词（非分层候选词表） */
export function buildRecommendSearchQueries(
  ctx: RecommendSearchContext,
  rankedStatic: AssistFeatureItem[]
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const push = (q: string) => {
    const t = q.trim().replace(/\s+/g, " ");
    if (t.length < 2 || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };

  if (ctx.primaryPhrase.trim()) push(ctx.primaryPhrase);
  if (ctx.subjectHint?.trim()) {
    const s = ctx.subjectHint.trim();
    if (s !== ctx.primaryPhrase.trim()) push(s);
  }

  for (const item of rankedStatic.slice(0, 4)) {
    if (out.length >= MAX_FRESH_QUERIES) break;
    const q = cleanTitleForQuery(item.title);
    if (q) push(q);
  }

  if (ctx.desktopAppName && out.length < MAX_FRESH_QUERIES) {
    const id = identityFromAppLabel(ctx.desktopAppName, ctx.subjectHint);
    for (const q of discoveryQueriesForDesktop(id, ctx.subjectHint ?? "")) {
      if (out.length >= MAX_FRESH_QUERIES) break;
      push(q);
    }
  }

  if (ctx.activeHost && out.length < MAX_FRESH_QUERIES) {
    const label = hostDisplayLabel(ctx.activeHost);
    const core = ctx.primaryPhrase.trim() || label;
    push(`site:${ctx.activeHost} ${core}`);
    for (const q of buildDiscoveryQueries(core, ctx.activeHost, ctx.pageContext ?? "general")) {
      if (out.length >= MAX_FRESH_QUERIES) break;
      push(q);
    }
  }

  return out.slice(0, MAX_FRESH_QUERIES);
}

/** 按推荐结果推导专用引擎（站点来自静态条目的匹配，而非候选词表） */
export function deriveRecommendDrivenEngines(
  rankedStatic: AssistFeatureItem[],
  _scope: string,
  enginePrefs: SearchEnginePrefs
) {
  const dedicated = deriveAssistDedicatedEngines(rankedStatic);
  if (dedicated.length) {
    return applySearchEnginePrefsToPortals(assistDerivedToPortals(dedicated), enginePrefs, []);
  }

  const scopePortals = webSearchEnginesToPortals(WEB_COMPACT_SEARCH_IDS);
  const scored = scopePortals
    .map((portal) => {
      let best = 0;
      for (const item of rankedStatic.slice(0, 12)) {
        const hay = `${item.title} ${item.blurb}`.toLowerCase();
        if (hay.includes(portal.label.toLowerCase()) || hay.includes(portal.tag)) {
          best = Math.max(best, 0.72);
        }
      }
      return { portal, score: best + (portal.tag.startsWith("dongni:") ? 0.2 : 0.35) };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored.slice(0, 4).map((s) => ({
    ...s.portal,
    tag: s.portal.tag.startsWith("dongni:") ? s.portal.tag : `dongni:${s.portal.tag}`,
    blurb: "DongBean 按推荐机制为当前情境匹配的专用搜索。"
  }));

  return applySearchEnginePrefsToPortals(top, enginePrefs, []);
}

/** 新鲜池专用：推荐词 × 自研专用引擎 → 辅助条目 */
export function buildFreshRecommendSearchItems(
  staticItems: AssistFeatureItem[],
  scope: string,
  prefs: AssistFeaturePrefs,
  tagPrefs: Record<string, number>,
  enginePrefs: SearchEnginePrefs,
  ctx: RecommendSearchContext,
  cap = MAX_FRESH_ITEMS_DEFAULT
): AssistFeatureItem[] {
  if (!enginePrefs.useAssistDerivedEngines) return [];

  const rankedStatic = rankAssistFeatures(
    staticItems.filter((i) => !i.id.startsWith("dongni-fresh:")),
    scope,
    prefs,
    tagPrefs
  );

  const queries = buildRecommendSearchQueries(ctx, rankedStatic);
  if (!queries.length) return [];

  const engines = deriveRecommendDrivenEngines(rankedStatic, scope, enginePrefs).filter((p) =>
    p.tag.startsWith("dongni:")
  );
  if (!engines.length) return [];

  const out: AssistFeatureItem[] = [];
  const seen = new Set<string>();
  let seed = 0;

  for (const portal of engines) {
    for (const query of queries) {
      if (out.length >= cap) return out;
      const id = `dongni-fresh:${portal.tag.slice(7)}:${slugQueryForId(query)}:${seed}`;
      if (seen.has(id) || isAssistBlacklisted(prefs, scope, id)) continue;
      seen.add(id);
      out.push({
        id,
        title: directSearchTitle(query, 32),
        blurb: portal.blurb,
        href: portal.href(query),
        linkLabel: portalItemLinkLabel(portal)
      });
      seed++;
    }
  }

  return out;
}

/** 已是「打开某站搜索」类条目，无需再派生一条搜索 */
export function isAlreadySearchOriented(item: AssistFeatureItem): boolean {
  if (/^(dongni-fresh:|static-search:|dyn:|disc-|dapp-)/.test(item.id)) return true;
  if (/^aug-[^-]+-(bing|baidu|google|sogou|duckduckgo|brave|ddg)\b/i.test(item.id)) return true;
  const label = `${item.linkLabel} ${item.title}`.toLowerCase();
  return /\b搜索\b|search\b/i.test(label);
}

/**
 * 为每条静态辅助（工具/链接/气质向）补至少一条可搜索入口；
 * 能匹配站点则用咚豆专用，否则用情境下已启用的通用引擎。
 */
export function buildPerStaticAssistSearchItems(
  staticItems: AssistFeatureItem[],
  scope: string,
  prefs: AssistFeaturePrefs,
  enginePrefs: SearchEnginePrefs,
  resolveScopePortals: (scope: string) => SearchPortalLike[],
  cap = 64
): AssistFeatureItem[] {
  const derived = deriveAssistDedicatedEngines(staticItems);
  const dedicatedByItemId = new Map<string, (typeof derived)[0]>();
  for (const eng of derived) {
    for (const aid of eng.matchedAssistIds) {
      if (!dedicatedByItemId.has(aid)) dedicatedByItemId.set(aid, eng);
    }
  }

  const scopePortals = applySearchEnginePrefsToPortals(
    resolveScopePortals(scope),
    enginePrefs,
    []
  );
  const fallbackPortal = scopePortals.find((p) => !p.tag.startsWith("dongni:"));

  const out: AssistFeatureItem[] = [];
  const seen = new Set<string>();

  for (const item of staticItems) {
    if (out.length >= cap) break;
    if (isAlreadySearchOriented(item)) continue;

    const query = cleanTitleForQuery(item.title) || item.title.trim();
    if (query.length < 2) continue;

    const dedicated = dedicatedByItemId.get(item.id);
    const portal = dedicated
      ? {
          tag: dedicated.tag,
          label: dedicated.label,
          blurb: dedicated.blurb,
          linkLabel: dedicated.linkLabel,
          href: dedicated.href
        }
      : fallbackPortal;

    if (!portal) continue;

    const portalKey = portal.tag.replace(/^dongni:/, "");
    const id = `static-search:${item.id}:${portalKey}`;
    if (seen.has(id) || isAssistBlacklisted(prefs, scope, id)) continue;
    seen.add(id);

    out.push({
      id,
      title: directSearchTitle(query, 32),
      blurb: `围绕「${truncate(item.title, 40)}」的直达链接。${portal.blurb}`,
      href: portal.href(query),
      linkLabel: portalItemLinkLabel(portal)
    });
  }

  return out;
}

/** 「换一个」：从推荐新鲜搜索池按 seed 轮换 */
export function pickRecommendFreshSkip(
  req: AssistSkipGenRequest,
  staticItems: AssistFeatureItem[],
  tagPrefs: Record<string, number>,
  enginePrefs: SearchEnginePrefs,
  ctx: RecommendSearchContext
): AssistFeatureItem | null {
  const fresh = buildFreshRecommendSearchItems(
    staticItems,
    req.scope,
    req.prefs,
    tagPrefs,
    enginePrefs,
    ctx,
    64
  );
  const candidates = fresh.filter((i) => !req.excludeIds.has(i.id));
  if (!candidates.length) return null;
  return candidates[req.seed % candidates.length]!;
}
