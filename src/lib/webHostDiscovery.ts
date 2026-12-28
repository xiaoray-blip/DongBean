/**
 * 全自动发现：从窗口标题解析出的未知域名 → 当前站延续 + 全网发现同类工具站。
 * 不读完整 URL、不上云；仅用 https 出站。
 */

import type { BrowserPageHints, PageBrowseContext } from "./browserPageHints";
import type { ParsedPlaybackContext } from "./windowTitleParse";
import { bingSearchUrl, braveSearchUrl, duckDuckGoSearchUrl, googleSearchUrl } from "./searchUrls";
import { safeHttpsUrl } from "./safeUrl";

export type WebDiscoveryRec = {
  id: string;
  title: string;
  blurb: string;
  href: string;
  linkLabel: string;
};

/** 已有专用规则的大站 / 搜索引擎 / 本地 — 不再走「未知站」发现 */
const CATALOG_HOST_RE =
  /^(www\.)?(bing|google|baidu|duckduckgo|sogou|brave|search\.brave|github|gitlab|gitee|stackoverflow|zhihu|weibo|twitter|x|facebook|instagram|reddit|youtube|youtu|bilibili|b23|taobao|tmall|jd|amazon|wikipedia|npmjs|developer\.mozilla|marketplace\.visualstudio|chromewebstore|microsoftedge|addons\.mozilla|notion|figma|excalidraw|draw\.io|diagrams\.net|ilovepdf|smallpdf|photopea|tinypng|remove\.bg|deepl|fanyi\.youdao|localhost|127\.0\.0\.1)(\.|$)/i;

const DISCOVERY_SUFFIXES: Partial<Record<PageBrowseContext, string[]>> = {
  general: ["在线工具", "同类网站", "替代品", "alternative tools", "best online"],
  code: ["开源替代品", "在线开发工具", "developer tool alternative", "SaaS for developers"],
  docs: ["教程", "文档站", "learning resource", "documentation tool"],
  diagram: ["在线白板", "流程图工具", "diagram tool online"],
  pdf: ["PDF 在线工具", "PDF editor online"],
  image: ["在线修图", "图片处理工具", "image editor online"],
  translate: ["在线翻译", "translation tool"],
  shop: ["比价", "购物助手", "deals finder"],
  social: ["社区", "论坛", "discussion platform"],
  news: ["资讯聚合", "news reader"],
  video: ["视频站", "streaming alternative"]
};

function slugHost(host: string): string {
  return host.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 48) || "site";
}

export function normalizePageHost(raw: string): string | null {
  const h = raw
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]!
    .split(":")[0]!
    .replace(/^www\./, "");
  if (!h || h.length < 4 || !h.includes(".")) return null;
  if (!/^[a-z0-9][-a-z0-9.]*[a-z0-9]$/i.test(h)) return null;
  return h;
}

export function primaryHostFromHints(hints: BrowserPageHints): string | null {
  for (const raw of hints.hosts) {
    const h = normalizePageHost(raw);
    if (h && !isCatalogKnownHost(h)) return h;
  }
  return null;
}

export function isCatalogKnownHost(host: string): boolean {
  const h = normalizePageHost(host);
  if (!h) return true;
  if (CATALOG_HOST_RE.test(h)) return true;
  if (/\.(gov|edu)(\.cn)?$/i.test(h)) return true;
  return false;
}

export function hostDisplayLabel(host: string): string {
  const parts = host.split(".");
  if (parts.length >= 2) {
    const base = parts[parts.length - 2]!;
    if (base.length >= 2) return base.charAt(0).toUpperCase() + base.slice(1);
  }
  return host;
}

export function hostSiteHomeUrl(host: string): string | undefined {
  return safeHttpsUrl(`https://${normalizePageHost(host) ?? host}/`);
}

export function siteColonSearchUrl(host: string, query: string, engine: "bing" | "google" | "brave" | "duckduckgo"): string {
  const h = normalizePageHost(host) ?? host;
  const q = `site:${h} ${query.trim()}`.trim();
  switch (engine) {
    case "google":
      return googleSearchUrl(q);
    case "brave":
      return braveSearchUrl(q);
    case "duckduckgo":
      return duckDuckGoSearchUrl(q);
    default:
      return bingSearchUrl(q);
  }
}

/** 常见站内搜索 URL 猜测（失败则仅用 site: 搜索） */
export function guessOnSiteSearchUrl(host: string, query: string): string | undefined {
  const h = normalizePageHost(host);
  if (!h || !query.trim()) return undefined;
  const q = query.trim();
  const candidates = [
    () => {
      const u = new URL(`https://${h}/search`);
      u.searchParams.set("q", q);
      return u.href;
    },
    () => {
      const u = new URL(`https://${h}/`);
      u.searchParams.set("q", q);
      return u.href;
    },
    () => {
      const u = new URL(`https://${h}/`);
      u.searchParams.set("s", q);
      return u.href;
    },
    () => {
      const u = new URL(`https://${h}/wiki/Special:Search`);
      u.searchParams.set("search", q);
      return u.href;
    }
  ];
  for (const build of candidates) {
    try {
      const href = safeHttpsUrl(build());
      if (href) return href;
    } catch {
      /* try next */
    }
  }
  return undefined;
}

export function buildDiscoveryQueries(
  phrase: string,
  host: string,
  primary: PageBrowseContext
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const label = hostDisplayLabel(host);

  const push = (q: string) => {
    const t = q.trim().replace(/\s+/g, " ");
    if (t.length < 2 || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };

  if (phrase) {
    push(phrase);
    push(`${phrase} ${label}`);
    push(`${label} ${phrase}`);
  } else {
    push(label);
    push(`${label} 官网`);
  }

  const suffixes = DISCOVERY_SUFFIXES[primary] ?? DISCOVERY_SUFFIXES.general!;
  for (const suf of suffixes) {
    if (phrase) push(`${phrase} ${suf}`);
    push(`${label} ${suf}`);
  }
  push(`${label} similar sites`);
  push(`${label} alternative`);

  return out.slice(0, 10);
}

export function isWebAutoDiscoveryRecId(id: string): boolean {
  return id.startsWith("disc-");
}

/** 首屏 / 静态池：未知域名的自动发现条目（非分层关键词枚举） */
export function buildWebAutoDiscoveryRecs(
  hints: BrowserPageHints,
  parsed: ParsedPlaybackContext,
  searchPhrase: string,
  primary: PageBrowseContext
): WebDiscoveryRec[] {
  const host = primaryHostFromHints(hints);
  if (!host) return [];

  const label = hostDisplayLabel(host);
  const slug = slugHost(host);
  const phrase =
    searchPhrase && parsed.confidence !== "low"
      ? searchPhrase
      : parsed.displayTitle || parsed.keywords[0] || label;
  const recs: WebDiscoveryRec[] = [];

  const home = hostSiteHomeUrl(host);
  if (home) {
    recs.push({
      id: `disc-home-${slug}`,
      title: `打开 ${label} 站点`,
      blurb: `从标题识别到 ${host}，一键回到该站首页继续探索。`,
      href: home,
      linkLabel: `打开 ${label}`
    });
  }

  if (phrase.length >= 2) {
    const onSite = guessOnSiteSearchUrl(host, phrase);
    if (onSite) {
      recs.push({
        id: `disc-onsite-${slug}-${slugQuery(phrase)}`,
        title: `在 ${label} 内搜：${truncate(phrase, 28)}`,
        blurb: "按常见站内搜索路径猜测入口（各站实现不同，若无结果请用下方全网发现）。",
        href: onSite,
        linkLabel: `在 ${label} 搜索`
      });
    }

    recs.push({
      id: `disc-site-bing-${slug}-${slugQuery(phrase)}`,
      title: `在 ${host} 范围搜：${truncate(phrase, 28)}`,
      blurb: "用 site: 限定在该域名内找页面与功能。",
      href: siteColonSearchUrl(host, phrase, "bing"),
      linkLabel: "直达"
    });
  }

  const discoverQ = buildDiscoveryQueries(phrase, host, primary)[0] ?? `${label} 在线工具`;
  recs.push({
    id: `disc-find-brave-${slug}-${slugQuery(discoverQ)}`,
    title: `发现同类工具：${truncate(discoverQ, 30)}`,
    blurb: "全网搜索与当前站类似的新型、小众实用网站（结果需自行甄别）。",
    href: braveSearchUrl(discoverQ),
    linkLabel: "直达"
  });
  recs.push({
    id: `disc-find-bing-${slug}-${slugQuery(discoverQ)}`,
    title: `中文发现：${truncate(discoverQ, 28)}`,
    blurb: "用中文关键词在全网找替代品与相关工具站。",
    href: bingSearchUrl(discoverQ),
    linkLabel: "直达"
  });

  return recs;
}

export type HostDiscoveryPortal = {
  tag: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
};

export type HostDiscoveryPortalPack = {
  host: string;
  search: HostDiscoveryPortal[];
  fixed: { tag: string; title: string; blurb: string; href: string; linkLabel: string }[];
};

/** 「换一个」/ 搜索弹窗：为未知域名注入专用 portal */
export function buildHostDiscoveryPortals(hay: string): HostDiscoveryPortalPack | null {
  const hosts = hay.match(/\b([a-z0-9][-a-z0-9]*\.)+[a-z]{2,24}\b/gi) ?? [];
  let host: string | null = null;
  for (const raw of hosts) {
    const h = normalizePageHost(raw);
    if (h && !isCatalogKnownHost(h)) {
      host = h;
      break;
    }
  }
  if (!host) return null;

  const slug = slugHost(host);
  const label = hostDisplayLabel(host);
  const home = hostSiteHomeUrl(host);

  const search: HostDiscoveryPortal[] = [
    {
      tag: `host-site-${slug}`,
      label: `${label} 站内`,
      blurb: `site:${host} 限定搜索。`,
      linkLabel: "直达",
      href: (q) => siteColonSearchUrl(host, q, "bing")
    },
    {
      tag: `host-g-${slug}`,
      label: `${label} · 英文站内`,
      blurb: "英文资料与海外工具站。",
      linkLabel: "直达",
      href: (q) => siteColonSearchUrl(host, q, "google")
    },
    {
      tag: `host-alt-brave-${slug}`,
      label: "发现同类站",
      blurb: "全网找替代品与新型工具。",
      linkLabel: "直达",
      href: (q) => braveSearchUrl(q.includes(label) ? q : `${q} alternative online tool`)
    },
    {
      tag: `host-alt-bing-${slug}`,
      label: "中文发现同类",
      blurb: "中文全网找小众实用站。",
      linkLabel: "直达",
      href: (q) => bingSearchUrl(q.includes("同类") || q.includes("替代") ? q : `${q} 同类网站 在线工具`)
    }
  ];

  search.unshift({
    tag: `host-onsite-${slug}`,
    label: `${label} 猜站内搜`,
    blurb: "尝试该站常见 /search 路径，失败则退回 site: 搜索。",
    linkLabel: "直达",
    href: (q) => guessOnSiteSearchUrl(host, q) ?? siteColonSearchUrl(host, q, "bing")
  });

  const fixed = home
    ? [
        {
          tag: `host-home-${slug}`,
          title: `${label} 首页`,
          blurb: `当前浏览 ${host}，返回站点首页。`,
          href: home,
          linkLabel: `打开 ${label}`
        }
      ]
    : [];

  return { host, search, fixed };
}

/** 为未知域名构建专用引擎定义（供 deriveAssistDedicatedEngines） */
export function ephemeralSiteDefForHost(host: string): {
  derivedId: string;
  label: string;
  blurb: string;
  linkLabel: string;
  href: (q: string) => string;
  hrefPatterns: RegExp[];
} {
  const h = normalizePageHost(host) ?? host;
  const slug = slugHost(h);
  const label = hostDisplayLabel(h);
  const escaped = h.replace(/\./g, "\\.");
  return {
    derivedId: `host-${slug}`,
    label,
    blurb: `DongBean 按当前页域名 ${h} 自动匹配的专用搜索。`,
    linkLabel: `在 ${label} 范围搜`,
    href: (q) => siteColonSearchUrl(h, q, "bing"),
    hrefPatterns: [new RegExp(escaped, "i")]
  };
}

export function extractHostFromHttpsHref(href: string | undefined): string | null {
  const safe = safeHttpsUrl(href ?? "");
  if (!safe) return null;
  try {
    return normalizePageHost(new URL(safe).hostname);
  } catch {
    return null;
  }
}

function slugQuery(q: string): string {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}
