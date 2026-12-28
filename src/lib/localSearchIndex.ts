/**
 * 本机搜索索引：catalog 精品库 + 可直达的垂类站搜索入口（不调用百度/Google API）。
 */

import type { Moment } from "./catalog";
import { getAppLocale, isEnglishLocale } from "./appLocale";
import { getCatalog, getTagLabels } from "./regionBundle";
import { canBrowseInHomeFrame, mdnSearchUrl, wikipediaSearchUrl } from "./homeEmbedPolicy";
import { safeHttpsUrl } from "./safeUrl";
import {
  bilibiliSearchUrl,
  githubSearchUrl,
  stackOverflowSearchUrl,
  youtubeSearchUrl,
  zhihuSearchUrl
} from "./searchUrls";

export type LocalSearchDoc = {
  id: string;
  title: string;
  body: string;
  href: string;
  /** catalog | vertical | tool */
  source: string;
  /** 是否适合在主页内嵌继续浏览 */
  embeddable: boolean;
};

type VerticalEntry = {
  id: string;
  title: string;
  blurb: string;
  href: (q: string) => string;
  keywords: string[];
};

const VERTICAL_ENTRIES: VerticalEntry[] = [
  {
    id: "wikipedia",
    title: "维基百科",
    blurb: "百科条目与相关词条",
    href: wikipediaSearchUrl,
    keywords: ["百科", "wiki", "是什么", "历史", "介绍"]
  },
  {
    id: "mdn",
    title: "MDN 文档",
    blurb: "Web 开发文档与 API",
    href: mdnSearchUrl,
    keywords: ["代码", "api", "js", "css", "html", "前端", "web"]
  },
  {
    id: "bilibili",
    title: "哔哩哔哩",
    blurb: "视频与教程搜索",
    href: bilibiliSearchUrl,
    keywords: ["视频", "教程", "b站", "动画"]
  },
  {
    id: "youtube",
    title: "YouTube",
    blurb: "国际视频搜索",
    href: youtubeSearchUrl,
    keywords: ["video", "youtube", "教程"]
  },
  {
    id: "zhihu",
    title: "知乎",
    blurb: "问答与专栏",
    href: zhihuSearchUrl,
    keywords: ["怎么", "如何", "推荐", "评测"]
  },
  {
    id: "github",
    title: "GitHub",
    blurb: "开源仓库搜索",
    href: githubSearchUrl,
    keywords: ["github", "开源", "仓库", "代码"]
  },
  {
    id: "stackoverflow",
    title: "Stack Overflow",
    blurb: "编程问答",
    href: stackOverflowSearchUrl,
    keywords: ["报错", "error", "bug", "debug"]
  }
];

const VERTICAL_ENTRIES_EN: VerticalEntry[] = [
  {
    id: "wikipedia",
    title: "Wikipedia",
    blurb: "Encyclopedia entries and related topics",
    href: wikipediaSearchUrl,
    keywords: ["encyclopedia", "wiki", "what is", "history", "overview"]
  },
  {
    id: "mdn",
    title: "MDN Docs",
    blurb: "Web development docs and APIs",
    href: mdnSearchUrl,
    keywords: ["code", "api", "js", "css", "html", "frontend", "web"]
  },
  {
    id: "bilibili",
    title: "Bilibili",
    blurb: "Videos and tutorials",
    href: bilibiliSearchUrl,
    keywords: ["video", "tutorial", "bilibili", "anime"]
  },
  {
    id: "youtube",
    title: "YouTube",
    blurb: "International video search",
    href: youtubeSearchUrl,
    keywords: ["video", "youtube", "tutorial"]
  },
  {
    id: "zhihu",
    title: "Zhihu",
    blurb: "Q&A and columns",
    href: zhihuSearchUrl,
    keywords: ["how", "recommend", "review"]
  },
  {
    id: "github",
    title: "GitHub",
    blurb: "Open-source repo search",
    href: githubSearchUrl,
    keywords: ["github", "open source", "repo", "code"]
  },
  {
    id: "stackoverflow",
    title: "Stack Overflow",
    blurb: "Programming Q&A",
    href: stackOverflowSearchUrl,
    keywords: ["error", "bug", "debug", "stack overflow"]
  }
];

function verticalEntries(): VerticalEntry[] {
  return isEnglishLocale() ? VERTICAL_ENTRIES_EN : VERTICAL_ENTRIES;
}

function momentToDoc(m: Moment): LocalSearchDoc | null {
  const title = m.title.trim();
  const hint = m.hint.trim();
  const tagLabels = getTagLabels();
  const tagText = Object.keys(m.tags)
    .map((t) => tagLabels[t] ?? t)
    .join(" ");
  const href = safeHttpsUrl(m.externalUrl) ?? "";
  const embeddable = href ? canBrowseInHomeFrame(href) : false;
  return {
    id: `catalog-${m.id}`,
    title,
    body: `${hint} ${tagText}`.trim(),
    href: href || "#",
    source: "catalog",
    embeddable
  };
}

function verticalTemplateDocs(): LocalSearchDoc[] {
  const suffix = isEnglishLocale() ? " (vertical search)" : "（垂类搜索）";
  return verticalEntries().map((v) => ({
    id: `vertical-${v.id}`,
    title: `${v.title}${suffix}`,
    body: `${v.blurb} ${v.keywords.join(" ")}`,
    href: "__vertical__",
    source: `vertical-${v.id}`,
    embeddable: false
  }));
}

let cachedLocale: ReturnType<typeof getAppLocale> | null = null;
let cachedIndex: LocalSearchDoc[] | null = null;

export function buildLocalSearchIndex(): LocalSearchDoc[] {
  const locale = getAppLocale();
  if (cachedIndex && cachedLocale === locale) return cachedIndex;
  const docs: LocalSearchDoc[] = [];
  for (const m of getCatalog()) {
    const d = momentToDoc(m);
    if (d) docs.push(d);
  }
  docs.push(...verticalTemplateDocs());
  cachedLocale = locale;
  cachedIndex = docs;
  return docs;
}

export function resolveVerticalSearchHref(source: string, query: string): string | undefined {
  const id = source.replace(/^vertical-/, "");
  const entry = verticalEntries().find((v) => v.id === id);
  if (!entry) return undefined;
  return safeHttpsUrl(entry.href(query));
}
