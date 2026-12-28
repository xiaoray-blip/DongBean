/**
 * 通用网页搜索引擎注册表：辅助推荐、搜索弹窗、分层关键词均由此选取入口，避免绑死单一引擎。
 */
import { isEnglishLocale } from "./appLocale";
import {
  baiduSearchUrl,
  bingSearchUrl,
  braveSearchUrl,
  duckDuckGoSearchUrl,
  googleSearchUrl,
  sogouSearchUrl
} from "./searchUrls";

export type WebSearchEngineId =
  | "bing"
  | "baidu"
  | "google"
  | "duckduckgo"
  | "sogou"
  | "brave";

export type WebSearchEngineDef = {
  id: WebSearchEngineId;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (query: string) => string;
};

const engine = (
  id: WebSearchEngineId,
  label: string,
  blurb: string,
  linkLabel: string,
  href: (query: string) => string
): WebSearchEngineDef => ({ id, label, blurb, linkLabel, href });

const WEB_SEARCH_ENGINE_REGISTRY_ZH: Record<WebSearchEngineId, WebSearchEngineDef> = {
  bing: engine("bing", "必应", "微软旗下网页搜索，国内可访问。", "直达", bingSearchUrl),
  baidu: engine("baidu", "百度", "国内常用中文网页搜索。", "直达", baiduSearchUrl),
  google: engine("google", "Google", "国际网页搜索与英文资料。", "直达", googleSearchUrl),
  duckduckgo: engine(
    "duckduckgo",
    "DuckDuckGo",
    "注重隐私、少追踪的独立搜索。",
    "直达",
    duckDuckGoSearchUrl
  ),
  sogou: engine("sogou", "搜狗", "中文网页与资讯搜索。", "直达", sogouSearchUrl),
  brave: engine("brave", "Brave Search", "独立索引的网页搜索。", "直达", braveSearchUrl)
};

const WEB_SEARCH_ENGINE_REGISTRY_EN: Record<WebSearchEngineId, WebSearchEngineDef> = {
  bing: engine("bing", "Bing", "Microsoft web search.", "Open", bingSearchUrl),
  baidu: engine("baidu", "Baidu", "Chinese web search.", "Open", baiduSearchUrl),
  google: engine("google", "Google", "International web search.", "Open", googleSearchUrl),
  duckduckgo: engine(
    "duckduckgo",
    "DuckDuckGo",
    "Privacy-focused search with less tracking.",
    "Open",
    duckDuckGoSearchUrl
  ),
  sogou: engine("sogou", "Sogou", "Chinese web and news search.", "Open", sogouSearchUrl),
  brave: engine("brave", "Brave Search", "Independent web index.", "Open", braveSearchUrl)
};

/** 中文注册表（默认构建 / 中文界面） */
export const WEB_SEARCH_ENGINE_REGISTRY = WEB_SEARCH_ENGINE_REGISTRY_ZH;

export function getWebSearchEngineRegistry(): Record<WebSearchEngineId, WebSearchEngineDef> {
  return isEnglishLocale() ? WEB_SEARCH_ENGINE_REGISTRY_EN : WEB_SEARCH_ENGINE_REGISTRY_ZH;
}

/** 此注册表仅用于明确选择的外部搜索，工作空间直接调用本机索引。 */
export const WEB_GENERAL_SEARCH_IDS: readonly WebSearchEngineId[] = [
  "bing",
  "baidu",
  "google",
  "duckduckgo",
  "sogou",
  "brave"
];

/** 与站内/垂直搜索混排时使用的精简网页引擎集 */
export const WEB_COMPACT_SEARCH_IDS: readonly WebSearchEngineId[] = ["bing", "baidu"];

/** 桌面辅助：每条主题查资料时默认提供的引擎数 */
export const WEB_DESKTOP_SEARCH_IDS: readonly WebSearchEngineId[] = WEB_COMPACT_SEARCH_IDS;

export function getWebSearchEngines(
  ids: readonly WebSearchEngineId[] = WEB_GENERAL_SEARCH_IDS
): WebSearchEngineDef[] {
  const reg = getWebSearchEngineRegistry();
  return ids.map((id) => reg[id]);
}
