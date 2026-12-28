/**
 * 推荐/搜索条目展示：以关键词为标题，按钮为「直达」，不在 UI 上强调搜索引擎名称。
 * 设置页、引擎注册表仍保留 label 供管理勾选。
 */
import { WEB_GENERAL_SEARCH_IDS, type WebSearchEngineId } from "./searchEngineRegistry";

import { isEnglishLocale } from "./appLocale";

export const DIRECT_LINK_LABEL = "直达";

const BUILTIN_WEB_SEARCH_IDS = new Set(WEB_GENERAL_SEARCH_IDS);

export function cleanTitleForQuery(title: string): string {
  const t = title
    .replace(/^【[^】]+】\s*/u, "")
    .replace(/^在.+?搜索[：:]\s*/u, "")
    .replace(/^[^:]+:\s*/u, "")
    .trim();
  return t.length >= 2 ? t : "";
}

export function truncateForDirectTitle(text: string, max = 36): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max)}…`;
}

/** 卡片/列表主标题：仅显示查询词或主题 */
export function directSearchTitle(query: string, max = 36): string {
  const t = query.trim();
  if (t.length < 1) return isEnglishLocale() ? "Related links" : "相关链接";
  return truncateForDirectTitle(t, max);
}

export function directSearchLinkLabel(): string {
  return isEnglishLocale() ? "Open" : DIRECT_LINK_LABEL;
}

function portalTagBase(tag: string): string {
  if (tag.startsWith("dongni:")) return tag.slice(7);
  if (tag.startsWith("browser-")) return tag.slice(8);
  return tag;
}

/** 通用网页搜索引擎（必应/百度等），非垂类站 */
export function isBuiltinWebSearchPortalTag(tag: string): boolean {
  const base = portalTagBase(tag);
  if (base.startsWith("custom-")) return true;
  return BUILTIN_WEB_SEARCH_IDS.has(base as WebSearchEngineId);
}

export function portalItemTitle(
  query: string,
  _portal: { tag: string; label: string },
  max = 36
): string {
  return directSearchTitle(query, max);
}

export function portalItemLinkLabel(_portal: { tag: string; linkLabel?: string }): string {
  return directSearchLinkLabel();
}

/** 主页面搜索 slide：标题与侧栏标签均不缀引擎名 */
export function directSlideTitle(query: string, max = 48): string {
  return directSearchTitle(query, max);
}

export function directSlideQueryLabel(query: string): string {
  return query.trim();
}
