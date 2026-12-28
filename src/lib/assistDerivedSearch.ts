import { isEnglishLocale } from "./appLocale";
import type { AssistFeatureItem } from "./assistFeaturePrefs";
import {
  DONGNI_ENGINE_BLURB_EN,
  DERIVED_ENGINE_COPY_EN
} from "../en/assistDerivedSearch.en";
import type { SearchPortalLike } from "./searchEnginePrefs";
import {
  bilibiliSearchUrl,
  baiduSearchUrl,
  bingSearchUrl,
  braveSearchUrl,
  chromeWebStoreSearchUrl,
  duckDuckGoSearchUrl,
  edgeAddonsSearchUrl,
  firefoxAddonsSearchUrl,
  githubSearchUrl,
  googleSearchUrl,
  jdSearchUrl,
  sogouSearchUrl,
  stackOverflowSearchUrl,
  taobaoSearchUrl,
  vscodeMarketplaceSearchUrl,
  wikipediaSearchUrl,
  youtubeSearchUrl,
  zhihuSearchUrl
} from "./searchUrls";
import { safeHttpsUrl } from "./safeUrl";
import {
  ephemeralSiteDefForHost,
  extractHostFromHttpsHref,
  isCatalogKnownHost,
  isWebAutoDiscoveryRecId
} from "./webHostDiscovery";

export type AssistDerivedEngine = SearchPortalLike & {
  /** 稳定 id，用于禁用列表 */
  derivedId: string;
  /** 匹配的辅助条目 id（便于说明来源） */
  matchedAssistIds: string[];
};

type SiteDef = {
  derivedId: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
  hrefPatterns: RegExp[];
  textPatterns: RegExp[];
  /** itemFromSearch 等生成项的 portal.tag */
  portalTags?: string[];
};

const DONGNI_ENGINE_BLURB = "DongBean 按推荐机制与当前辅助功能匹配的专用搜索。";

const SEARCHABLE_SITES: SiteDef[] = [
  {
    derivedId: "bili",
    label: "B 站",
    blurb: "在 B 站搜视频与 UP 主。",
    linkLabel: "打开 B 站搜索",
    href: bilibiliSearchUrl,
    hrefPatterns: [/bilibili\.com/i, /b23\.tv/i],
    textPatterns: [/b\s*站|哔哩|bilibili/i],
    portalTags: ["bili"]
  },
  {
    derivedId: "youtube",
    label: "YouTube",
    blurb: "在 YouTube 搜视频。",
    linkLabel: "打开 YouTube 搜索",
    href: youtubeSearchUrl,
    hrefPatterns: [/youtube\.com/i, /youtu\.be/i],
    textPatterns: [/youtube/i],
    portalTags: ["yt"]
  },
  {
    derivedId: "github",
    label: "GitHub",
    blurb: "搜仓库、Issue 与代码。",
    linkLabel: "打开 GitHub 搜索",
    href: githubSearchUrl,
    hrefPatterns: [/github\.com/i],
    textPatterns: [/github/i],
    portalTags: ["github", "gh"]
  },
  {
    derivedId: "stackoverflow",
    label: "Stack Overflow",
    blurb: "搜报错与解决方案。",
    linkLabel: "打开 SO 搜索",
    href: stackOverflowSearchUrl,
    hrefPatterns: [/stackoverflow\.com/i],
    textPatterns: [/stack\s*overflow|stackoverflow/i],
    portalTags: ["so"]
  },
  {
    derivedId: "zhihu",
    label: "知乎",
    blurb: "搜讨论与回答。",
    linkLabel: "打开知乎搜索",
    href: zhihuSearchUrl,
    hrefPatterns: [/zhihu\.com/i],
    textPatterns: [/知乎|zhihu/i],
    portalTags: ["zhihu"]
  },
  {
    derivedId: "taobao",
    label: "淘宝",
    blurb: "搜商品与店铺。",
    linkLabel: "打开淘宝搜索",
    href: taobaoSearchUrl,
    hrefPatterns: [/taobao\.com/i],
    textPatterns: [/淘宝|taobao/i],
    portalTags: ["taobao"]
  },
  {
    derivedId: "jd",
    label: "京东",
    blurb: "搜商品。",
    linkLabel: "打开京东搜索",
    href: jdSearchUrl,
    hrefPatterns: [/jd\.com/i],
    textPatterns: [/京东|jd\.com/i],
    portalTags: ["jd"]
  },
  {
    derivedId: "wikipedia",
    label: "维基百科",
    blurb: "查概念与背景。",
    linkLabel: "打开维基搜索",
    href: wikipediaSearchUrl,
    hrefPatterns: [/wikipedia\.org/i],
    textPatterns: [/维基|wikipedia/i],
    portalTags: ["wiki"]
  },
  {
    derivedId: "bing",
    label: "必应",
    blurb: "微软旗下网页搜索。",
    linkLabel: "打开必应搜索",
    href: bingSearchUrl,
    hrefPatterns: [/bing\.com/i],
    textPatterns: [/必应|bing(?!\s*trans)/i],
    portalTags: ["bing"]
  },
  {
    derivedId: "baidu",
    label: "百度",
    blurb: "中文网页搜索。",
    linkLabel: "打开百度搜索",
    href: baiduSearchUrl,
    hrefPatterns: [/baidu\.com/i],
    textPatterns: [/百度|baidu/i],
    portalTags: ["baidu"]
  },
  {
    derivedId: "google",
    label: "Google",
    blurb: "国际网页搜索。",
    linkLabel: "打开 Google 搜索",
    href: googleSearchUrl,
    hrefPatterns: [/google\.com/i],
    textPatterns: [/google/i],
    portalTags: ["google"]
  },
  {
    derivedId: "duckduckgo",
    label: "DuckDuckGo",
    blurb: "隐私向网页搜索。",
    linkLabel: "打开 DuckDuckGo",
    href: duckDuckGoSearchUrl,
    hrefPatterns: [/duckduckgo\.com/i],
    textPatterns: [/duckduckgo/i],
    portalTags: ["duckduckgo"]
  },
  {
    derivedId: "sogou",
    label: "搜狗",
    blurb: "中文网页搜索。",
    linkLabel: "打开搜狗搜索",
    href: sogouSearchUrl,
    hrefPatterns: [/sogou\.com/i],
    textPatterns: [/搜狗|sogou/i],
    portalTags: ["sogou"]
  },
  {
    derivedId: "brave",
    label: "Brave Search",
    blurb: "独立索引搜索。",
    linkLabel: "打开 Brave 搜索",
    href: braveSearchUrl,
    hrefPatterns: [/search\.brave\.com/i],
    textPatterns: [/brave\s*search/i],
    portalTags: ["brave"]
  },
  {
    derivedId: "vscode-marketplace",
    label: "VS Code 插件",
    blurb: "搜扩展与 AI 插件。",
    linkLabel: "打开插件市场",
    href: vscodeMarketplaceSearchUrl,
    hrefPatterns: [/marketplace\.visualstudio\.com/i, /vscode\.dev/i],
    textPatterns: [/vs\s*code|插件市场|扩展/i],
    portalTags: ["vsc-ext"]
  },
  {
    derivedId: "chrome-store",
    label: "Chrome 扩展",
    blurb: "搜浏览器扩展。",
    linkLabel: "打开扩展商店",
    href: chromeWebStoreSearchUrl,
    hrefPatterns: [/chromewebstore\.google\.com/i],
    textPatterns: [/chrome\s*扩展|扩展商店/i],
    portalTags: []
  },
  {
    derivedId: "edge-addons",
    label: "Edge 扩展",
    blurb: "搜 Edge 插件。",
    linkLabel: "打开 Edge 扩展",
    href: edgeAddonsSearchUrl,
    hrefPatterns: [/microsoftedge\.microsoft\.com\/addons/i],
    textPatterns: [/edge\s*扩展/i],
    portalTags: []
  },
  {
    derivedId: "firefox-addons",
    label: "Firefox 扩展",
    blurb: "搜 Firefox 附加组件。",
    linkLabel: "打开附加组件",
    href: firefoxAddonsSearchUrl,
    hrefPatterns: [/addons\.mozilla\.org/i],
    textPatterns: [/firefox\s*扩展|附加组件/i],
    portalTags: []
  },
  {
    derivedId: "npm",
    label: "npm",
    blurb: "搜包与版本。",
    linkLabel: "打开 npm 搜索",
    href: (q) => {
      const u = new URL("https://www.npmjs.com/search");
      u.searchParams.set("q", q.trim());
      return u.toString();
    },
    hrefPatterns: [/npmjs\.com/i],
    textPatterns: [/\bnpm\b/i],
    portalTags: ["npm"]
  },
  {
    derivedId: "mdn",
    label: "MDN",
    blurb: "搜 Web API 文档。",
    linkLabel: "打开 MDN 搜索",
    href: (q) => {
      const u = new URL("https://developer.mozilla.org/zh-CN/search");
      u.searchParams.set("q", q.trim());
      return u.toString();
    },
    hrefPatterns: [/developer\.mozilla\.org/i],
    textPatterns: [/\bmdn\b/i],
    portalTags: ["mdn"]
  }
];

const SITE_BY_ID = new Map(SEARCHABLE_SITES.map((s) => [s.derivedId, s]));
const SITE_BY_PORTAL_TAG = new Map<string, SiteDef>();
for (const site of SEARCHABLE_SITES) {
  for (const tag of site.portalTags ?? []) {
    if (!SITE_BY_PORTAL_TAG.has(tag)) SITE_BY_PORTAL_TAG.set(tag, site);
  }
}

function extractPortalTagFromDynId(itemId: string): string | null {
  const m = itemId.match(/^dyn:[^:]+:([^:]+)-t\d+-/);
  return m?.[1] ?? null;
}

function siteDefFromEphemeral(host: string): SiteDef {
  const e = ephemeralSiteDefForHost(host);
  return {
    derivedId: e.derivedId,
    label: e.label,
    blurb: e.blurb,
    linkLabel: e.linkLabel,
    href: e.href,
    hrefPatterns: e.hrefPatterns,
    textPatterns: [],
    portalTags: [e.derivedId]
  };
}

const CN_TEXT_ONLY_DERIVED_IDS = new Set(["bili", "zhihu", "taobao", "jd", "sogou", "baidu"]);

function siteMatchedByHref(site: SiteDef, item: AssistFeatureItem): boolean {
  if (!item.href) return false;
  const safe = safeHttpsUrl(item.href);
  if (!safe) return false;
  return site.hrefPatterns.some((re) => re.test(safe));
}

function filterSiteForLocale(site: SiteDef, item: AssistFeatureItem): SiteDef | null {
  if (!isEnglishLocale()) return site;
  if (!CN_TEXT_ONLY_DERIVED_IDS.has(site.derivedId)) return site;
  return siteMatchedByHref(site, item) ? site : null;
}

function matchSiteByItem(item: AssistFeatureItem): SiteDef | null {
  const hay = `${item.title} ${item.blurb} ${item.linkLabel}`.toLowerCase();

  if (item.href) {
    const safe = safeHttpsUrl(item.href);
    if (safe) {
      for (const site of SEARCHABLE_SITES) {
        if (site.hrefPatterns.some((re) => re.test(safe))) {
          return filterSiteForLocale(site, item);
        }
      }
      const host = extractHostFromHttpsHref(safe);
      if (host && !isCatalogKnownHost(host)) {
        return siteDefFromEphemeral(host);
      }
    }
  }

  for (const site of SEARCHABLE_SITES) {
    if (site.textPatterns.some((re) => re.test(hay))) {
      const filtered = filterSiteForLocale(site, item);
      if (filtered) return filtered;
    }
  }

  const portalTag = extractPortalTagFromDynId(item.id);
  if (portalTag) {
    const byTag = SITE_BY_PORTAL_TAG.get(portalTag);
    if (byTag) return byTag;
    if (SITE_BY_ID.has(portalTag)) return SITE_BY_ID.get(portalTag)!;
    if (portalTag.startsWith("host-")) {
      const m = item.href && extractHostFromHttpsHref(item.href);
      if (m && !isCatalogKnownHost(m)) return siteDefFromEphemeral(m);
    }
  }

  if (isWebAutoDiscoveryRecId(item.id) && item.href) {
    const host = extractHostFromHttpsHref(item.href);
    if (host && !isCatalogKnownHost(host)) return siteDefFromEphemeral(host);
  }

  return null;
}

function localizeDerivedSite(site: SiteDef): SiteDef {
  if (!isEnglishLocale()) return site;
  const en = DERIVED_ENGINE_COPY_EN[site.derivedId];
  if (!en) return site;
  return {
    ...site,
    label: en.label ?? site.label,
    blurb: en.blurb,
    linkLabel: en.linkLabel
  };
}

/** 从当前辅助功能池推导「咚豆专用」搜索引擎（去重、保留来源条目） */
export function deriveAssistDedicatedEngines(
  assistItems: AssistFeatureItem[]
): AssistDerivedEngine[] {
  const buckets = new Map<string, { site: SiteDef; assistIds: string[] }>();

  for (const item of assistItems) {
    const site = matchSiteByItem(item);
    if (!site) continue;
    const cur = buckets.get(site.derivedId);
    if (cur) {
      if (!cur.assistIds.includes(item.id)) cur.assistIds.push(item.id);
    } else {
      buckets.set(site.derivedId, { site, assistIds: [item.id] });
    }
  }

  const dongniBlurb = isEnglishLocale() ? DONGNI_ENGINE_BLURB_EN : DONGNI_ENGINE_BLURB;

  return [...buckets.values()].map(({ site, assistIds }) => {
    const loc = localizeDerivedSite(site);
    return {
      tag: `dongni:${loc.derivedId}`,
      derivedId: loc.derivedId,
      label: loc.label,
      blurb: `${dongniBlurb} ${loc.blurb}`,
      linkLabel: loc.linkLabel,
      href: loc.href,
      matchedAssistIds: assistIds
    };
  });
}

export function assistDerivedToPortals(engines: AssistDerivedEngine[]): SearchPortalLike[] {
  return engines.map((e) => ({
    tag: e.tag,
    label: e.label,
    blurb: e.blurb,
    linkLabel: e.linkLabel,
    href: e.href
  }));
}

/** 专用引擎 tag 与内置/情境 portal.tag 的对应关系 */
export function portalTagFromDerived(derivedId: string): string | null {
  const site = SITE_BY_ID.get(derivedId);
  return site?.portalTags?.[0] ?? derivedId;
}
