import type { AssistContext } from "./assistContext";
import type { AssistFeatureItem, AssistFeaturePrefs } from "./assistFeaturePrefs";
import { isAssistBlacklisted } from "./assistFeaturePrefs";
import type { PageBrowseContext } from "./browserPageHints";
import type { DesktopAppId, DesktopFeatureContext, DesktopFeatureId } from "./desktopAppFeature";
import type { RecommendSearchContext } from "./assistRecommendSearch";
import {
  buildFreshRecommendSearchItems,
  buildPerStaticAssistSearchItems
} from "./assistRecommendSearch";
import { assistDerivedToPortals, deriveAssistDedicatedEngines } from "./assistDerivedSearch";
import {
  applySearchEnginePrefsToPortals,
  type SearchEnginePrefs,
  defaultSearchEnginePrefs
} from "./searchEnginePrefs";
import {
  directSearchTitle,
  portalItemLinkLabel,
  portalItemTitle
} from "./searchDirectLink";
import {
  WEB_COMPACT_SEARCH_IDS,
  WEB_GENERAL_SEARCH_IDS,
  webSearchEnginesToPortals
} from "./searchEngines";
import {
  bilibiliSearchUrl,
  githubSearchUrl,
  jdSearchUrl,
  stackOverflowSearchUrl,
  taobaoSearchUrl,
  vscodeMarketplaceSearchUrl,
  wikipediaSearchUrl,
  youtubeSearchUrl,
  zhihuSearchUrl
} from "./searchUrls";
import {
  buildDesktopGraduatedSteps,
  buildGraduatedSearchSteps,
  graduatedSearchBlurb,
  slugQueryForId,
  type GraduatedSearchStep
} from "./assistGraduatedSearch";
import {
  parsePlaybackFromWindowTitle,
  playbackSearchPhrase
} from "./windowTitleParse";
import {
  buildDesktopDiscoveryPortals,
  resolveDesktopAppIdentity,
  shouldRunDesktopAutoDiscovery
} from "./desktopAppDiscovery";
import { buildHostDiscoveryPortals } from "./webHostDiscovery";

export type AssistSkipGenRequest = {
  seed: number;
  scope: string;
  prefs: AssistFeaturePrefs;
  /** 当前列表中已展示的 id（尽量不重复） */
  excludeIds: Set<string>;
};

export type AssistSkipGenerator = (req: AssistSkipGenRequest) => AssistFeatureItem | null;

const MAX_SKIP_ATTEMPTS = 64;
const SEARCH_ENUMERATE_CAP = 480;

/** 新鲜池：推荐机制自研专用搜索条目上限 */
export const ASSIST_RANK_WEB_POOL_CAP = 40;

/** 搜索弹窗枚举候选上限 */
export const ASSIST_SEARCH_MODAL_POOL_CAP = 480;

/** 用户输入关键词联网搜索的最少字符数 */
export const ASSIST_QUERY_SEARCH_MIN_LEN = 2;

function dynId(scope: string, seed: number, tag: string): string {
  return `dyn:${scope}:${tag}:${seed}`;
}

function accept(
  item: AssistFeatureItem,
  req: AssistSkipGenRequest
): AssistFeatureItem | null {
  if (req.excludeIds.has(item.id)) return null;
  if (isAssistBlacklisted(req.prefs, req.scope, item.id)) return null;
  return item;
}

type SearchPortal = {
  tag: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
};

type FixedPortal = {
  tag: string;
  title: string;
  blurb: string;
  href: string;
  linkLabel: string;
};

function itemFromSearch(
  scope: string,
  seed: number,
  portal: SearchPortal,
  step: GraduatedSearchStep
): AssistFeatureItem {
  const q = step.query;
  return {
    id: dynId(scope, seed, `${portal.tag}-t${step.tier}-${slugQueryForId(q)}`),
    title: portalItemTitle(q, portal),
    blurb: `${portal.blurb} ${graduatedSearchBlurb(step.tier)}`.trim(),
    href: portal.href(q),
    linkLabel: portalItemLinkLabel(portal)
  };
}

type SearchPlanEntry =
  | { kind: "search"; step: GraduatedSearchStep; portal: SearchPortal }
  | { kind: "fixed"; portal: FixedPortal };

function buildSearchPlan(
  steps: GraduatedSearchStep[],
  search: SearchPortal[],
  fixed: FixedPortal[]
): SearchPlanEntry[] {
  const plan: SearchPlanEntry[] = [];
  for (const step of steps) {
    for (const portal of search) {
      plan.push({ kind: "search", step, portal });
    }
  }
  for (const portal of fixed) {
    plan.push({ kind: "fixed", portal });
  }
  return plan;
}

function itemFromPlanEntry(scope: string, seed: number, entry: SearchPlanEntry): AssistFeatureItem {
  if (entry.kind === "fixed") return itemFromFixed(scope, seed, entry.portal);
  return itemFromSearch(scope, seed, entry.portal, entry.step);
}

function itemFromFixed(scope: string, seed: number, portal: FixedPortal): AssistFeatureItem {
  return {
    id: dynId(scope, seed, portal.tag),
    title: portal.title,
    blurb: portal.blurb,
    href: portal.href,
    linkLabel: portal.linkLabel
  };
}

const GENERAL_SUFFIXES = [
  "",
  "教程",
  "入门",
  "进阶",
  "技巧",
  "原理",
  "示例",
  "最佳实践",
  "攻略",
  "笔记",
  "速查",
  "对比",
  "评测",
  "2025",
  "最新",
  "合集",
  "详解",
  "问答",
  "经验",
  "踩坑",
  "清单",
  "资源",
  "工具",
  "替代方案"
];

const CODE_SUFFIXES = [
  ...GENERAL_SUFFIXES,
  "报错",
  "debug",
  "单元测试",
  "API",
  "源码",
  "重构",
  "性能优化",
  "类型",
  "配置"
];

const VIDEO_SUFFIXES = [
  "",
  "教程",
  "解说",
  "合集",
  "全集",
  "精讲",
  "入门",
  "进阶",
  "评测",
  "实况",
  "剪辑",
  "MV",
  "纪录片",
  "公开课"
];

const SHOP_SUFFIXES = ["", "评测", "比价", "优惠", "测评", "开箱", "选购", "推荐", "榜单", "真假鉴别"];

function mergeDesktopAppDiscoveryPortals(
  pack: { search: SearchPortal[]; fixed: FixedPortal[] },
  desktop: DesktopFeatureContext,
  ctx: AssistContext
): { search: SearchPortal[]; fixed: FixedPortal[] } {
  if (!shouldRunDesktopAutoDiscovery(desktop.app, desktop.feature)) return pack;
  const id = resolveDesktopAppIdentity(ctx.process, ctx.exePath, ctx.product, desktop.subjectHint);
  const disc = buildDesktopDiscoveryPortals(id);
  return {
    search: [...disc.search, ...pack.search],
    fixed: pack.fixed
  };
}

function mergeHostDiscoveryPortals(
  pack: { search: SearchPortal[]; fixed: FixedPortal[]; suffixes: string[] },
  hay: string
): { search: SearchPortal[]; fixed: FixedPortal[]; suffixes: string[] } {
  const disc = buildHostDiscoveryPortals(hay);
  if (!disc) return pack;
  return {
    search: [...disc.search, ...pack.search],
    fixed: [...disc.fixed, ...pack.fixed],
    suffixes: [
      ...pack.suffixes,
      "替代品",
      "同类网站",
      "alternative",
      "online tool",
      "小众工具"
    ]
  };
}

function portalsForContext(primary: PageBrowseContext, hay: string): {
  search: SearchPortal[];
  fixed: FixedPortal[];
  suffixes: string[];
} {
  return mergeHostDiscoveryPortals(portalsForContextCore(primary, hay), hay);
}

function portalsForContextCore(primary: PageBrowseContext, hay: string): {
  search: SearchPortal[];
  fixed: FixedPortal[];
  suffixes: string[];
} {
  const webCompact = webSearchEnginesToPortals(WEB_COMPACT_SEARCH_IDS) as SearchPortal[];
  const webGeneral = webSearchEnginesToPortals(WEB_GENERAL_SEARCH_IDS) as SearchPortal[];

  switch (primary) {
    case "code":
      return {
        search: [
          {
            tag: "github",
            label: "GitHub",
            blurb: "找仓库、示例与开源实现。",
            linkLabel: "打开 GitHub",
            href: githubSearchUrl
          },
          {
            tag: "so",
            label: "Stack Overflow",
            blurb: "查报错与解决方案。",
            linkLabel: "打开 SO",
            href: stackOverflowSearchUrl
          },
          ...webCompact
        ],
        fixed: [
          {
            tag: "mdn",
            title: "MDN Web 文档",
            blurb: "查 Web API 与标准。",
            href: "https://developer.mozilla.org/zh-CN/",
            linkLabel: "打开 MDN"
          },
          {
            tag: "npm",
            title: "npm 包搜索",
            blurb: "查依赖版本与文档。",
            href: "https://www.npmjs.com",
            linkLabel: "打开 npm"
          },
          {
            tag: "regex",
            title: "Regex101",
            blurb: "在线调试正则。",
            href: "https://regex101.com",
            linkLabel: "打开 Regex101"
          },
          {
            tag: "caniuse",
            title: "Can I use",
            blurb: "查浏览器兼容性。",
            href: "https://caniuse.com",
            linkLabel: "打开 Can I use"
          }
        ],
        suffixes: CODE_SUFFIXES
      };
    case "shop":
      return {
        search: [
          {
            tag: "taobao",
            label: "淘宝",
            blurb: "站内搜商品。",
            linkLabel: "打开淘宝",
            href: taobaoSearchUrl
          },
          {
            tag: "jd",
            label: "京东",
            blurb: "站内搜商品。",
            linkLabel: "打开京东",
            href: jdSearchUrl
          },
          ...webCompact
        ],
        fixed: [
          {
            tag: "smzdm",
            title: "什么值得买",
            blurb: "看优惠与测评汇总。",
            href: "https://www.smzdm.com",
            linkLabel: "打开 SMZDM"
          }
        ],
        suffixes: SHOP_SUFFIXES
      };
    case "social":
      return {
        search: [
          {
            tag: "zhihu",
            label: "知乎",
            blurb: "找讨论与回答。",
            linkLabel: "打开知乎",
            href: zhihuSearchUrl
          },
          ...webCompact
        ],
        fixed: [
          {
            tag: "weibo-hot",
            title: "微博热搜",
            blurb: "浏览热点。",
            href: "https://s.weibo.com/top/summary",
            linkLabel: "打开热搜"
          },
          {
            tag: "reddit",
            title: "Reddit",
            blurb: "英文社区讨论。",
            href: "https://www.reddit.com",
            linkLabel: "打开 Reddit"
          }
        ],
        suffixes: GENERAL_SUFFIXES
      };
    case "news":
      return {
        search: [...webGeneral],
        fixed: [
          {
            tag: "bing-news",
            title: "新闻头条",
            blurb: "资讯聚合入口。",
            href: "https://www.bing.com/news",
            linkLabel: "直达"
          }
        ],
        suffixes: ["", "新闻", "解读", "深度", "评论", "专题", "最新", "今日", ...GENERAL_SUFFIXES.slice(0, 12)]
      };
    case "docs":
      return {
        search: [
          {
            tag: "wiki",
            label: "维基百科",
            blurb: "查概念与背景。",
            linkLabel: "打开维基",
            href: wikipediaSearchUrl
          },
          ...webCompact
        ],
        fixed: [
          {
            tag: "mdn",
            title: "MDN",
            blurb: "Web 技术文档。",
            href: "https://developer.mozilla.org/zh-CN/",
            linkLabel: "打开 MDN"
          }
        ],
        suffixes: GENERAL_SUFFIXES
      };
    case "video":
      return {
        search: [
          {
            tag: "bili",
            label: "B 站",
            blurb: "站内搜视频。",
            linkLabel: "打开 B 站",
            href: bilibiliSearchUrl
          },
          {
            tag: "yt",
            label: "YouTube",
            blurb: "站内搜视频。",
            linkLabel: "打开 YouTube",
            href: youtubeSearchUrl
          },
          ...webCompact
        ],
        fixed: [
          ...(/bilibili|哔哩|b站/.test(hay)
            ? []
            : [
                {
                  tag: "bili-pop",
                  title: "B 站热门",
                  blurb: "发现视频。",
                  href: "https://www.bilibili.com/v/popular/all/",
                  linkLabel: "打开热门"
                }
              ]),
          ...(/youtube|youtu\.be/.test(hay)
            ? []
            : [
                {
                  tag: "yt-trend",
                  title: "YouTube 趋势",
                  blurb: "浏览热门。",
                  href: "https://www.youtube.com/feed/trending",
                  linkLabel: "打开趋势"
                }
              ])
        ],
        suffixes: VIDEO_SUFFIXES
      };
    case "pdf":
      return {
        search: [...webGeneral],
        fixed: [
          {
            tag: "ilovepdf",
            title: "iLovePDF",
            blurb: "合并拆分压缩。",
            href: "https://www.ilovepdf.com/zh-cn",
            linkLabel: "打开 iLovePDF"
          },
          {
            tag: "smallpdf",
            title: "Smallpdf",
            blurb: "PDF 在线处理。",
            href: "https://smallpdf.com/cn",
            linkLabel: "打开 Smallpdf"
          }
        ],
        suffixes: ["", "PDF", "论文", "课件", "手册", "模板", ...GENERAL_SUFFIXES.slice(0, 10)]
      };
    case "diagram":
      return {
        search: [...webCompact],
        fixed: [
          {
            tag: "excalidraw",
            title: "Excalidraw",
            blurb: "手绘白板。",
            href: "https://excalidraw.com",
            linkLabel: "打开白板"
          },
          {
            tag: "drawio",
            title: "diagrams.net",
            blurb: "流程图。",
            href: "https://app.diagrams.net",
            linkLabel: "打开画图"
          },
          {
            tag: "miro",
            title: "Miro",
            blurb: "协作白板。",
            href: "https://miro.com",
            linkLabel: "打开 Miro"
          }
        ],
        suffixes: GENERAL_SUFFIXES.slice(0, 12)
      };
    case "image":
      return {
        search: [...webGeneral],
        fixed: [
          {
            tag: "photopea",
            title: "Photopea",
            blurb: "浏览器修图。",
            href: "https://www.photopea.com",
            linkLabel: "打开修图"
          },
          {
            tag: "tinypng",
            title: "TinyPNG",
            blurb: "压缩图片。",
            href: "https://tinypng.com",
            linkLabel: "打开压缩"
          },
          {
            tag: "removebg",
            title: "remove.bg",
            blurb: "一键抠图。",
            href: "https://www.remove.bg",
            linkLabel: "打开抠图"
          }
        ],
        suffixes: GENERAL_SUFFIXES.slice(0, 14)
      };
    case "translate":
      return {
        search: [...webCompact],
        fixed: [
          {
            tag: "deepl",
            title: "DeepL",
            blurb: "段落翻译。",
            href: "https://www.deepl.com/translator",
            linkLabel: "打开 DeepL"
          },
          {
            tag: "youdao",
            title: "有道翻译",
            blurb: "中英互译。",
            href: "https://fanyi.youdao.com",
            linkLabel: "打开有道"
          },
          {
            tag: "bing-tr",
            title: "网页翻译",
            blurb: "对照翻译。",
            href: "https://www.bing.com/translator",
            linkLabel: "直达"
          }
        ],
        suffixes: ["", "释义", "例句", "同义词", "语法", ...GENERAL_SUFFIXES.slice(0, 10)]
      };
    default:
      return {
        search: [
          ...webGeneral,
          {
            tag: "wiki",
            label: "维基百科",
            blurb: "查概念与背景。",
            linkLabel: "打开维基",
            href: wikipediaSearchUrl
          }
        ],
        fixed: [],
        suffixes: GENERAL_SUFFIXES
      };
  }
}

/** 由 seed 按「具体到广」顺序生成一条网页辅助搜索 */
export function generateWebAssistSkipItem(
  ctx: AssistContext,
  primary: PageBrowseContext,
  req: AssistSkipGenRequest
): AssistFeatureItem | null {
  const parsed = parsePlaybackFromWindowTitle(ctx.windowTitle);
  const phrase = playbackSearchPhrase(parsed);
  const hay = `${ctx.pageHints.titleLower} ${ctx.pageHints.hosts.join(" ")}`;
  const steps = buildGraduatedSearchSteps(parsed, phrase);
  const { search, fixed } = portalsForContext(primary, hay);
  const plan = buildSearchPlan(steps, search, fixed);
  if (!plan.length) return null;

  for (let i = 0; i < MAX_SKIP_ATTEMPTS; i++) {
    const entry = plan[(req.seed + i) % plan.length]!;
    const item = itemFromPlanEntry(req.scope, req.seed + i, entry);
    const ok = accept(item, req);
    if (ok) return ok;
  }
  return null;
}

function desktopPortals(
  desktop: DesktopFeatureContext
): { search: SearchPortal[]; fixed: FixedPortal[] } {
  const webCompact = webSearchEnginesToPortals(WEB_COMPACT_SEARCH_IDS) as SearchPortal[];
  const webGeneral = webSearchEnginesToPortals(WEB_GENERAL_SEARCH_IDS) as SearchPortal[];

  if (desktop.app === "ide_other") {
    const codePack = portalsForContextCore("code", "");
    return { search: codePack.search, fixed: codePack.fixed };
  }

  if (desktop.app === "cursor" || desktop.feature === "cursor_ai") {
    return {
      search: [
        ...webCompact,
        {
          tag: "gh",
          label: "GitHub",
          blurb: "找示例仓库。",
          linkLabel: "打开 GitHub",
          href: githubSearchUrl
        },
        {
          tag: "vsc-ext",
          label: "VS Code 插件",
          blurb: "Cursor 可装 VS Code 扩展。",
          linkLabel: "浏览插件",
          href: vscodeMarketplaceSearchUrl
        }
      ],
      fixed: [
        {
          tag: "cursor-doc",
          title: "Cursor 官方文档",
          blurb: "Composer、Chat、Rules 说明。",
          href: "https://docs.cursor.com",
          linkLabel: "打开文档"
        }
      ],
    };
  }

  if (desktop.feature.startsWith("office_")) {
    return {
      search: [...webCompact],
      fixed: [
        {
          tag: "office-support",
          title: "Microsoft 支持",
          blurb: "官方帮助与技巧。",
          href: "https://support.microsoft.com/zh-cn",
          linkLabel: "打开支持"
        }
      ]
    };
  }

  if (desktop.feature === "terminal") {
    return {
      search: [
        ...webCompact,
        { tag: "gh", label: "GitHub", blurb: "找脚本与工具。", linkLabel: "GitHub", href: githubSearchUrl }
      ],
      fixed: []
    };
  }

  if (desktop.feature === "design") {
    return {
      search: [...webCompact],
      fixed: [
        {
          tag: "figma",
          title: "Figma 社区",
          blurb: "找 UI 资源。",
          href: "https://www.figma.com/community",
          linkLabel: "打开社区"
        }
      ]
    };
  }

  return {
    search: [...webGeneral],
    fixed: []
  };
}

export function generateDesktopAssistSkipItem(
  ctx: AssistContext,
  desktop: DesktopFeatureContext,
  req: AssistSkipGenRequest
): AssistFeatureItem | null {
  const steps = buildDesktopGraduatedSteps(desktop, {
    process: ctx.process,
    exePath: ctx.exePath,
    product: ctx.product
  });
  const { search, fixed } = mergeDesktopAppDiscoveryPortals(desktopPortals(desktop), desktop, ctx);
  const plan = buildSearchPlan(steps, search, fixed);
  if (!plan.length) return null;

  for (let i = 0; i < MAX_SKIP_ATTEMPTS; i++) {
    const entry = plan[(req.seed + i) % plan.length]!;
    const item = itemFromPlanEntry(req.scope, req.seed + i, entry);
    const ok = accept(item, req);
    if (ok) return ok;
  }
  return null;
}

/** 多次尝试 seed，用于「换一个」与搜索列表扩充 */
export function pickGeneratedAssistSkip(
  generator: AssistSkipGenerator,
  req: AssistSkipGenRequest
): { item: AssistFeatureItem | null; nextSeed: number } {
  for (let i = 0; i < MAX_SKIP_ATTEMPTS; i++) {
    const item = generator({ ...req, seed: req.seed + i });
    if (item) return { item, nextSeed: req.seed + i + 1 };
  }
  return { item: null, nextSeed: req.seed + MAX_SKIP_ATTEMPTS };
}

/** 按「具体到广」顺序枚举搜索计划（去重） */
function enumerateFromPlan(
  plan: SearchPlanEntry[],
  scope: string,
  prefs: AssistFeaturePrefs,
  baseItems: AssistFeatureItem[],
  cap: number
): AssistFeatureItem[] {
  const out = [...baseItems];
  const seen = new Set(out.map((i) => i.id));
  let seed = 0;
  for (const entry of plan) {
    if (out.length >= cap) break;
    const item = itemFromPlanEntry(scope, seed++, entry);
    if (seen.has(item.id) || isAssistBlacklisted(prefs, scope, item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** 按情境 scope 解析适用的联网搜索入口（浏览器页型 / 桌面功能） */
export function resolveSearchPortalsForScope(scope: string): SearchPortal[] {
  if (scope.startsWith("browser:")) {
    const primary = (scope.split(":")[1] ?? "general") as PageBrowseContext;
    return portalsForContext(primary, "").search;
  }
  if (scope.startsWith("desktop:")) {
    const [, app, feature] = scope.split(":");
    const desktop: DesktopFeatureContext = {
      app: (app ?? "unknown") as DesktopAppId,
      appLabel: app ?? "应用",
      feature: (feature ?? "generic_app") as DesktopFeatureId,
      featureLabel: feature ?? "功能",
      subjectHint: "",
      confidence: "medium"
    };
    return desktopPortals(desktop).search;
  }
  return portalsForContext("general", "").search;
}

/** 根据用户在搜索框输入的关键词，生成各搜索引擎/站点的直达链接 */
export function buildUserQueryWebSearchItems(
  query: string,
  scope: string,
  prefs: AssistFeaturePrefs,
  enginePrefs: SearchEnginePrefs = defaultSearchEnginePrefs(),
  assistPool: AssistFeatureItem[] = []
): AssistFeatureItem[] {
  const q = query.trim();
  if (q.length < ASSIST_QUERY_SEARCH_MIN_LEN) return [];
  const step: GraduatedSearchStep = { tier: 0, query: q };
  const items: AssistFeatureItem[] = [];
  let seed = 0;

  const derivedPortals = assistDerivedToPortals(deriveAssistDedicatedEngines(assistPool));
  const portals = applySearchEnginePrefsToPortals(
    resolveSearchPortalsForScope(scope),
    enginePrefs,
    derivedPortals
  );

  for (const portal of portals) {
    let item = itemFromSearch(scope, seed++, portal, step);
    if (portal.tag.startsWith("dongni:")) {
      item = {
        ...item,
        title: directSearchTitle(q, 32),
        blurb: portal.blurb,
        linkLabel: portalItemLinkLabel(portal)
      };
    }
    if (isAssistBlacklisted(prefs, scope, item.id)) continue;
    items.push(item);
  }
  return items;
}

/** 并入每条静态辅助的搜索入口 + 推荐新鲜专用搜索 */
export function expandAssistPoolWithWebSearch(
  baseItems: AssistFeatureItem[],
  scope: string,
  prefs: AssistFeaturePrefs,
  options?: {
    tagPrefs?: Record<string, number>;
    enginePrefs?: SearchEnginePrefs;
    recommendContext?: RecommendSearchContext;
    cap?: number;
  }
): AssistFeatureItem[] {
  const cap = options?.cap ?? ASSIST_RANK_WEB_POOL_CAP;
  const enginePrefs = options?.enginePrefs ?? defaultSearchEnginePrefs();
  const staticOnly = baseItems.filter(
    (i) =>
      !i.id.startsWith("dongni-fresh:") &&
      !i.id.startsWith("dyn:") &&
      !i.id.startsWith("static-search:")
  );

  const seen = new Set(staticOnly.map((i) => i.id));
  const out = [...staticOnly];

  const merge = (items: AssistFeatureItem[]) => {
    for (const item of items) {
      if (out.length >= cap) return;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  };

  const perStaticCap = Math.min(staticOnly.length, Math.max(12, Math.floor(cap * 0.45)));
  merge(
    buildPerStaticAssistSearchItems(
      staticOnly,
      scope,
      prefs,
      enginePrefs,
      resolveSearchPortalsForScope,
      perStaticCap
    )
  );

  const ctx = options?.recommendContext;
  if (ctx && options.tagPrefs) {
    merge(
      buildFreshRecommendSearchItems(
        staticOnly,
        scope,
        prefs,
        options.tagPrefs,
        enginePrefs,
        ctx,
        Math.max(0, cap - out.length)
      )
    );
  }

  return out.slice(0, cap);
}

/** 为搜索弹窗枚举候选：先静态池，再按分层关键词 × 各搜索入口 */
export function enumerateGeneratedAssist(
  generator: AssistSkipGenerator,
  scope: string,
  prefs: AssistFeaturePrefs,
  baseItems: AssistFeatureItem[],
  cap = SEARCH_ENUMERATE_CAP,
  plan?: SearchPlanEntry[]
): AssistFeatureItem[] {
  if (plan?.length) {
    return enumerateFromPlan(plan, scope, prefs, baseItems, cap);
  }
  const out = [...baseItems];
  const seen = new Set(out.map((i) => i.id));
  for (let seed = 0; out.length < cap && seed < cap * 3; seed++) {
    const item = generator({
      seed,
      scope,
      prefs,
      excludeIds: seen
    });
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export function buildWebAssistSearchPlan(
  ctx: AssistContext,
  primary: PageBrowseContext
): SearchPlanEntry[] {
  const parsed = parsePlaybackFromWindowTitle(ctx.windowTitle);
  const phrase = playbackSearchPhrase(parsed);
  const hay = `${ctx.pageHints.titleLower} ${ctx.pageHints.hosts.join(" ")}`;
  const steps = buildGraduatedSearchSteps(parsed, phrase);
  const { search, fixed } = portalsForContext(primary, hay);
  return buildSearchPlan(steps, search, fixed);
}

export function buildDesktopAssistSearchPlan(desktop: DesktopFeatureContext): SearchPlanEntry[] {
  const steps = buildDesktopGraduatedSteps(desktop);
  const { search, fixed } = desktopPortals(desktop);
  return buildSearchPlan(steps, search, fixed);
}

export type { SearchPlanEntry };
