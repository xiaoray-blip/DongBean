/**
 * 主页面内嵌浏览：只允许已知可嵌入的 https 链接，避免白屏。
 */

import { isPlaymateDesktop } from "./hostBridge";
import { safeHttpsUrl } from "./safeUrl";

/** iframe 明确禁止（X-Frame-Options / CSP frame-ancestors；桌面 webview 不受此限） */
const IFRAME_EMBED_DENY_SUFFIXES = [
  "bilibili.com",
  "b23.tv",
  "zhihu.com",
  "github.com",
  "gitlab.com",
  "gitee.com",
  "juejin.cn",
  "douban.com",
  "youtube.com",
  "youtu.be",
  "google.com",
  "baidu.com",
  "duckduckgo.com",
  "sogou.com",
  "stackoverflow.com",
  "reddit.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "weibo.com",
  "taobao.com",
  "tmall.com",
  "jd.com",
  "amazon.com",
  "notion.so",
  "figma.com",
  /** X-Frame-Options: DENY 或常见 CSP frame-ancestors 限制 */
  "developer.mozilla.org",
  "npmjs.com",
  "crates.io",
  "pypi.org"
];

/** 桌面 webview 仍不可靠的域（已升级现代桌面 Chrome UA，桌面端放行全部标准站点） */
const DESKTOP_WEBVIEW_DENY_SUFFIXES: string[] = [];

/** 浏览器 iframe 白名单（未知域名默认不可嵌） */
const EMBED_ALLOW_SUFFIXES = [
  "wikipedia.org",
  "wikimedia.org",
  "wiktionary.org",
  "devdocs.io",
  "excalidraw.com",
  "diagrams.net",
  "draw.io",
  "regex101.com",
  "photopea.com",
  "tinypng.com",
  "ilovepdf.com",
  "smallpdf.com",
  "vscode.dev",
  "w3schools.com",
  "w3school.com.cn",
  "developer.chrome.com",
  "runoob.com",
  "caniuse.com",
  "zdic.net",
  "solidot.org",
  "arxiv.org",
  "rust-lang.org",
  "go.dev",
  "python.org",
  "nlc.cn",
  "news.cn",
  "icourse163.org",
  "xuetangx.com",
  "chinesemooc.org",
  "luogu.com.cn",
  "shanbay.com",
  "gushiwen.cn",
  "mafengwo.cn",
  "tuchong.com",
  "huaban.com",
  "zcool.com.cn",
  "anquanke.com",
  "freebuf.com",
  "secrss.com",
  "butian.net",
  "openstreetmap.org",
  "earth.nullschool.net",
  "w3.org",
  "ietf.org",
  "whatwg.org",
  "home.unicode.org",
  "iana.org",
  "letsencrypt.org",
  "ssllabs.com",
  "apache.org",
  "eclipse.org",
  "fsf.org",
  "kernel.org",
  "debian.org",
  "archlinux.org",
  "ubuntu.com",
  "fedoraproject.org",
  "docker.com",
  "kubernetes.io",
  "terraform.io",
  "ansible.com",
  "nginx.org",
  "postgresql.org",
  "sqlite.org",
  "redis.io",
  "elastic.co",
  "grafana.com",
  "prometheus.io",
  "home-assistant.io",
  "raspberrypi.com",
  "arduino.cc",
  "adafruit.com",
  "opengameart.org",
  "imslp.org",
  "nasa.gov",
  "esa.int",
  "noaa.gov",
  "usgs.gov",
  "cdc.gov",
  "who.int",
  "un.org",
  "worldbank.org",
  "oecd.org",
  "data.gov",
  "europa.eu",
  "ourworldindata.org",
  "gapminder.org",
  "census.gov",
  "loc.gov",
  "europeana.eu",
  "si.edu",
  "metmuseum.org",
  "nga.gov",
  "nature.com",
  "science.org",
  "plos.org",
  "doi.org",
  "ocw.mit.edu"
];

export function normalizeEmbedHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function hostEndsWith(host: string, suffix: string): boolean {
  const h = normalizeEmbedHost(host);
  const s = normalizeEmbedHost(suffix);
  return h === s || h.endsWith(`.${s}`);
}

function hostMatchesAllow(hostname: string): boolean {
  const h = normalizeEmbedHost(hostname);
  if (IFRAME_EMBED_DENY_SUFFIXES.some((s) => hostEndsWith(h, s))) return false;
  if (EMBED_ALLOW_SUFFIXES.some((s) => hostEndsWith(h, s))) return true;
  if (hostEndsWith(h, "bing.com") || hostEndsWith(h, "www.bing.com")) {
    return false;
  }
  return false;
}

function isDeniedForDesktopWebview(hostname: string): boolean {
  const h = normalizeEmbedHost(hostname);
  return DESKTOP_WEBVIEW_DENY_SUFFIXES.some((s) => hostEndsWith(h, s));
}

/** 桌面 Electron webview：允许标准 http/https 网址（不受 X-Frame-Options 限制） */
export function isDesktopWebviewBrowsable(href: string): boolean {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return !isDeniedForDesktopWebview(u.hostname);
  } catch {
    return false;
  }
}

/**
 * 是否可在主页面内浏览：桌面 webview 可开 B 站/知乎/GitHub 等；
 * 浏览器 PWA iframe 仍用白名单 + X-Frame 黑名单。
 */
export function canBrowseInHomeFrame(href: string, query = ""): boolean {
  const { href: resolved } = substituteHomeBrowseHref(href, query);
  if (isPlaymateDesktop()) return isDesktopWebviewBrowsable(resolved);
  return isEmbeddableHomeUrl(resolved);
}

/** 是否可在主页面 iframe 中加载（未知站点默认不允许） */
export function isEmbeddableHomeUrl(href: string): boolean {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return false;
    if (IFRAME_EMBED_DENY_SUFFIXES.some((s) => hostEndsWith(u.hostname, s))) return false;
    if (hostEndsWith(u.hostname, "bing.com")) {
      return u.pathname.includes("/translator");
    }
    return hostMatchesAllow(u.hostname);
  } catch {
    return false;
  }
}

export function wikipediaSearchUrl(query: string): string {
  const u = new URL("https://zh.wikipedia.org/w/index.php");
  u.searchParams.set("search", query.trim());
  u.searchParams.set("fulltext", "1");
  return u.toString();
}

/** MDN 官网不可内嵌；主页/搜索统一走 DevDocs（MDN 镜像，可 iframe/webview） */
export function mdnBrowseHomeUrl(): string {
  return "https://devdocs.io/#mdn";
}

export function mdnSearchUrl(query: string): string {
  const q = query.trim();
  if (q.length < 1) return mdnBrowseHomeUrl();
  return `https://devdocs.io/#q=${encodeURIComponent(q)}`;
}

/** 将不可内嵌的 MDN 链接替换为 DevDocs，保留原链供「在浏览器打开」 */
export function substituteHomeBrowseHref(
  href: string,
  query = ""
): { href: string; openHref?: string } {
  const safe = safeHttpsUrl(href);
  if (!safe) return { href };
  try {
    const host = normalizeEmbedHost(new URL(safe).hostname);
    if (!hostEndsWith(host, "developer.mozilla.org")) return { href: safe };
    const q = query.trim() || extractMdnQueryFromUrl(safe) || "";
    return { href: mdnSearchUrl(q), openHref: safe };
  } catch {
    return { href: safe };
  }
}

function extractMdnQueryFromUrl(href: string): string {
  try {
    const u = new URL(href);
    return u.searchParams.get("q")?.trim() ?? "";
  } catch {
    return "";
  }
}

const FALLBACK_CHAIN: ((q: string) => string)[] = [
  wikipediaSearchUrl,
  mdnSearchUrl,
  (q) => {
    const u = new URL("https://zh.wiktionary.org/wiki/Special:Search");
    u.searchParams.set("search", q.trim());
    u.searchParams.set("fulltext", "1");
    return u.toString();
  }
];

/** 为关键词挑选可内嵌的 https 链接（保证主页面永不推不可嵌地址） */
export function pickEmbeddableFallbackUrl(
  query: string,
  excludeHrefs: string[] = [],
  /** 轮换维基 / MDN / 词典，避免多条推荐同 URL */
  seed = 0
): string | undefined {
  const exclude = new Set(excludeHrefs);
  const q = query.trim().replace(/\s+/g, " ");
  if (q.length < 2) return undefined;
  const n = FALLBACK_CHAIN.length;
  for (let i = 0; i < n; i++) {
    const build = FALLBACK_CHAIN[(seed + i) % n]!;
    const href = safeHttpsUrl(build(q));
    if (href && !exclude.has(href) && isEmbeddableHomeUrl(href)) return href;
  }
  return undefined;
}

export type ResolvedHomeEmbed = {
  href: string;
  substituted: boolean;
  /** 原意图链接（不可内嵌时保留，供「在浏览器打开」） */
  openHref?: string;
};

/**
 * 解析主页面应加载的 URL：优先 preferred；否则按关键词回退到维基/MDN 等可浏览页。
 */
export function resolveHomeBrowseEmbedHref(
  query: string,
  preferredHref?: string | null,
  fallbackSeed = 0
): ResolvedHomeEmbed | null {
  const preferred = preferredHref ? safeHttpsUrl(preferredHref) : undefined;
  if (preferred) {
    const sub = substituteHomeBrowseHref(preferred, query);
    if (isEmbeddableHomeUrl(sub.href)) {
      return {
        href: sub.href,
        substituted: sub.href !== preferred,
        openHref: sub.openHref ?? (sub.href !== preferred ? preferred : undefined)
      };
    }
  }
  const fallback = pickEmbeddableFallbackUrl(query, preferred ? [preferred] : [], fallbackSeed);
  if (!fallback) return null;
  return {
    href: fallback,
    substituted: true,
    openHref: preferred && preferred !== fallback ? preferred : undefined
  };
}
