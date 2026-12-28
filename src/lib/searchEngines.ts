import {
  buildGraduatedSearchSteps,
  graduatedSearchBlurb,
  slugQueryForId
} from "./assistGraduatedSearch";
import { directSearchLinkLabel, directSearchTitle } from "./searchDirectLink";
import { getWebSearchEngines, WEB_GENERAL_SEARCH_IDS, type WebSearchEngineId } from "./searchEngineRegistry";
export * from "./searchEngineRegistry";

export type SearchPortalLike = {
  tag: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
};

export function webSearchEnginesToPortals(
  ids: readonly WebSearchEngineId[] = WEB_GENERAL_SEARCH_IDS
): SearchPortalLike[] {
  return getWebSearchEngines(ids).map((e) => ({
    tag: e.id,
    label: e.label,
    blurb: e.blurb,
    linkLabel: e.linkLabel,
    href: e.href
  }));
}

export type WebSearchRec = {
  id: string;
  title: string;
  blurb: string;
  href: string;
  linkLabel: string;
};

/** 同一查询词在多个网页引擎各生成一条推荐 */
export function buildWebSearchRecsForQuery(
  idPrefix: string,
  query: string,
  titleStem: string,
  blurb: string,
  engineIds: readonly WebSearchEngineId[] = WEB_GENERAL_SEARCH_IDS
): WebSearchRec[] {
  const q = query.trim();
  if (q.length < 1) return [];
  return getWebSearchEngines(engineIds).map((eng) => ({
    id: `${idPrefix}-${eng.id}-${slugQueryForId(q)}`,
    title: directSearchTitle(titleStem || q),
    blurb: blurb.trim() || eng.blurb,
    href: eng.href(q),
    linkLabel: directSearchLinkLabel()
  }));
}

/** 分层关键词 × 多引擎（用于网页首屏推荐） */
export function pushGraduatedMultiEngineSearches<T extends { id: string }>(
  pushUnique: (item: T) => void,
  mkRec: (id: string, title: string, blurb: string, href: string, linkLabel: string) => T,
  parsed: import("./windowTitleParse").ParsedPlaybackContext,
  phrase: string,
  engineIds: readonly WebSearchEngineId[],
  maxTier = 3
): void {
  for (const eng of getWebSearchEngines(engineIds)) {
    for (const step of buildGraduatedSearchSteps(parsed, phrase)) {
      if (step.tier > maxTier) continue;
      pushUnique(
        mkRec(
          `${eng.id}-t${step.tier}-${slugQueryForId(step.query)}`,
          directSearchTitle(step.query, 32),
          `${graduatedSearchBlurb(step.tier)}`.trim(),
          eng.href(step.query),
          directSearchLinkLabel()
        )
      );
    }
  }
}
