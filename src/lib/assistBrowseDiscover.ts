/** 小助手与刷站共用本机候选缓存。窗口内容只用于本地归类。 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { queueInterestCrawl, readInterestCandidates, subscribeInterestCandidates } from "./interestDiscovery";
import { inferBrowseTheme } from "./regionBundle";
import type { BrowseThemeId } from "./homeBrowseThemes";
import type { BrowseSiteSeed } from "./homeBrowseSitePool";
import type { AssistFeatureItem } from "./assistFeaturePrefs";
import { withAssistFeatureHref } from "./assistFeatureLink";
import {
  buildRecommendSearchQueries,
  type RecommendSearchContext
} from "./assistRecommendSearch";

export type AssistDiscoverSite = {
  id: string;
  title: string;
  href: string;
  blurb?: string;
  linkLabel?: string;
};

function staticItemsForQuery(items: AssistFeatureItem[]): AssistFeatureItem[] {
  return items.filter(
    (i) =>
      !i.id.startsWith("dongni-fresh:") &&
      !i.id.startsWith("dyn:") &&
      !i.id.startsWith("static-search:") &&
      !i.id.startsWith("pool-discover:")
  );
}

export function assistItemsFromDiscoverSites(sites: AssistDiscoverSite[]): AssistFeatureItem[] {
  return sites.map((s) =>
    withAssistFeatureHref({
      id: `pool-discover:${s.id}`,
      title: s.title,
      blurb: s.blurb ?? `情境采集 · ${s.title}`,
      href: s.href,
      linkLabel: s.linkLabel ?? "打开",
      browseTier: 4 as const,
      browseTierLabel: "池内采集"
    })
  );
}

export function mergeAssistDiscoverPool(
  base: AssistFeatureItem[],
  discoverItems: AssistFeatureItem[]
): AssistFeatureItem[] {
  if (!discoverItems.length) return base;
  const seen = new Set(base.map((i) => i.id));
  const hrefSeen = new Set(
    base.map((i) => i.href).filter((h): h is string => Boolean(h))
  );
  const out = [...base];
  for (const item of discoverItems) {
    if (seen.has(item.id)) continue;
    if (item.href && hrefSeen.has(item.href)) continue;
    seen.add(item.id);
    if (item.href) hrefSeen.add(item.href);
    out.push(item);
  }
  return out;
}

function inferPublicTheme(ctx: RecommendSearchContext, pool: AssistFeatureItem[]) {
  const words = buildRecommendSearchQueries(ctx, staticItemsForQuery(pool));
  return inferBrowseTheme({ title: words.join(" "), href: ctx.activeHost ? "https://" + ctx.activeHost : "" });
}

function matches(sites: BrowseSiteSeed[], theme?: BrowseThemeId): AssistFeatureItem[] {
  if (!theme || theme === "other") return [];
  return assistItemsFromDiscoverSites(sites.filter(item => item.theme === theme).slice(0, 8));
}

export async function fetchAssistBrowseDiscover(
  _scope: string,
  ctx: RecommendSearchContext,
  poolItems: AssistFeatureItem[] = []
): Promise<AssistFeatureItem[]> {
  const theme = inferPublicTheme(ctx, poolItems);
  if (theme !== "other") queueInterestCrawl(theme, 45000, 0);
  return matches(readInterestCandidates(), theme);
}

export function useAssistBrowseDiscover(
  _scope: string,
  recommendContext: RecommendSearchContext | undefined,
  poolItems: AssistFeatureItem[]
): AssistFeatureItem[] {
  const theme = recommendContext && inferPublicTheme(recommendContext, poolItems);
  const sites = useSyncExternalStore(subscribeInterestCandidates, readInterestCandidates, readInterestCandidates);
  useEffect(() => {
    if (theme && theme !== "other") queueInterestCrawl(theme, 45000, 0);
  }, [theme]);
  return useMemo(() => matches(sites, theme), [sites, theme]);
}
