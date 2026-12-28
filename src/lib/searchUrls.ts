/** 用 URLSearchParams 构建搜索链接，避免手写百分号乱码 */
export function bilibiliSearchUrl(keyword: string): string {
  const u = new URL("https://search.bilibili.com/all");
  u.searchParams.set("keyword", keyword.trim());
  return u.toString();
}

export function bilibiliVideoUrl(bvId: string): string {
  const id = bvId.trim().toUpperCase();
  if (!/^BV[0-9A-Z]{10}$/.test(id)) return "https://www.bilibili.com/";
  return `https://www.bilibili.com/video/${id}`;
}

export function youtubeSearchUrl(query: string): string {
  const u = new URL("https://www.youtube.com/results");
  u.searchParams.set("search_query", query.trim());
  return u.toString();
}

/** Chrome 应用商店搜索（路径携带关键词，由浏览器地址栏显示为中文） */
export function chromeWebStoreSearchUrl(query: string): string {
  return `https://chromewebstore.google.com/search/${encodeURIComponent(query.trim())}`;
}

export function edgeAddonsSearchUrl(query: string): string {
  return `https://microsoftedge.microsoft.com/addons/search/${encodeURIComponent(query.trim())}`;
}

export function firefoxAddonsSearchUrl(query: string): string {
  const u = new URL("https://addons.mozilla.org/zh-CN/firefox/search/");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function bingSearchUrl(query: string): string {
  const u = new URL("https://www.bing.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function googleSearchUrl(query: string): string {
  const u = new URL("https://www.google.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function baiduSearchUrl(query: string): string {
  const u = new URL("https://www.baidu.com/s");
  u.searchParams.set("wd", query.trim());
  return u.toString();
}

export function duckDuckGoSearchUrl(query: string): string {
  const u = new URL("https://duckduckgo.com/");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function sogouSearchUrl(query: string): string {
  const u = new URL("https://www.sogou.com/web");
  u.searchParams.set("query", query.trim());
  return u.toString();
}

export function braveSearchUrl(query: string): string {
  const u = new URL("https://search.brave.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function githubSearchUrl(query: string): string {
  const u = new URL("https://github.com/search");
  u.searchParams.set("q", query.trim());
  u.searchParams.set("type", "repositories");
  return u.toString();
}

export function stackOverflowSearchUrl(query: string): string {
  const u = new URL("https://stackoverflow.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function zhihuSearchUrl(query: string): string {
  const u = new URL("https://www.zhihu.com/search");
  u.searchParams.set("type", "content");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function juejinSearchUrl(query: string): string {
  const u = new URL("https://juejin.cn/search");
  u.searchParams.set("query", query.trim());
  u.searchParams.set("type", "all");
  return u.toString();
}

export function doubanSearchUrl(query: string): string {
  const u = new URL("https://www.douban.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function wikipediaSearchUrl(query: string, lang = "zh"): string {
  const u = new URL(`https://${lang}.wikipedia.org/w/index.php`);
  u.searchParams.set("search", query.trim());
  return u.toString();
}

export function taobaoSearchUrl(query: string): string {
  const u = new URL("https://s.taobao.com/search");
  u.searchParams.set("q", query.trim());
  return u.toString();
}

export function jdSearchUrl(query: string): string {
  const u = new URL("https://search.jd.com/Search");
  u.searchParams.set("keyword", query.trim());
  return u.toString();
}

/** Cursor 可安装多数 VS Code 扩展，在插件市场搜 AI 类 */
export function vscodeMarketplaceSearchUrl(query: string): string {
  const u = new URL("https://marketplace.visualstudio.com/search");
  u.searchParams.set("term", query.trim());
  u.searchParams.set("target", "VSCode");
  return u.toString();
}
