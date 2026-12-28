/** 从浏览器窗口标题推断的网页上下文（不读 URL，仅本机标题启发式） */
export type PageBrowseContext =
  | "code"
  | "docs"
  | "diagram"
  | "pdf"
  | "image"
  | "video"
  | "social"
  | "shop"
  | "news"
  | "translate"
  | "general";

export type BrowserPageHints = {
  isBrowser: boolean;
  titleLower: string;
  hosts: string[];
  contexts: PageBrowseContext[];
};

const BROWSER_PROC =
  /^(chrome|msedge|edge|firefox|brave|opera|vivaldi|waterfox|arc)$/i;

const HOST_RE =
  /\b([a-z0-9][-a-z0-9]*\.)+(com|cn|net|org|io|dev|app|edu|gov|tv|cc|me)(\/[^\s|—–-]*)?\b/gi;

const CONTEXT_RULES: [RegExp, PageBrowseContext][] = [
  [
    /github|gitlab|gitee|bitbucket|vscode\.dev|stack\s*overflow|regex101|npmjs|mdn\.|developer\.mozilla|leetcode|codewars|csdn|博客园|cnblogs|segmentfault/,
    "code"
  ],
  [
    /docs\.|documentation|wikipedia|维基|notion\.|yuque|语雀|feishu|飞书|jira\.|confluence|learn\.microsoft|菜鸟教程|runoob|w3school|google docs|在线文档/,
    "docs"
  ],
  [/figma|excalidraw|draw\.io|diagrams\.net|miro\.com|processon|boardmix|figjam/, "diagram"],
  [/\.pdf|ilovepdf|smallpdf|adobe\.com\/acrobat|pdf|arxiv\.org/, "pdf"],
  [/photoshop|photopea|tinypng|squoosh|remove\.bg|canva|稿定|创客贴/, "image"],
  [/youtube|youtu\.be|bilibili|哔哩|b23\.tv|youku|iqiyi|netflix|twitch|douyin|抖音|b站|番剧|直播间|腾讯视频|爱奇艺|芒果tv/, "video"],
  [
    /twitter|x\.com|weibo|微博|facebook|instagram|reddit|zhihu|知乎|v2ex|discord\.com\/channels|小红书|xiaohongshu|douban|豆瓣|tieba|贴吧/,
    "social"
  ],
  [/taobao|淘宝|tmall|天猫|jd\.com|京东|pinduoduo|拼多多|amazon|suning|苏宁|sm\.tmall/, "shop"],
  [/news|新闻|澎湃|sina|网易新闻|腾讯新闻|今日头条|toutiao|bbc|cnn|reuters|新华社/, "news"],
  [/translate|翻译|deepl|bing\.com\/translator|有道翻译|fanyi\.|google translate/, "translate"]
];

const CONTEXT_PRIORITY: PageBrowseContext[] = [
  "video",
  "code",
  "shop",
  "social",
  "news",
  "docs",
  "pdf",
  "diagram",
  "image",
  "translate",
  "general"
];

export function isBrowserProcessName(process: string): boolean {
  const p = process.toLowerCase().replace(/\.exe$/i, "");
  if (!p) return false;
  if (BROWSER_PROC.test(p)) return true;
  return /chrome|msedge|firefox|brave|opera|vivaldi/.test(p);
}

const IDE_BROWSER_PROC =
  /^(cursor|code|vscode|vscodium|codium|windsurf|trae|zed|fleet)$/i;

/** 进程是否为 Cursor / VS Code 等 IDE（含内嵌 Browser Tab 时仍为同一进程） */
export function isIdeHostProcess(process: string): boolean {
  const p = process.toLowerCase().replace(/\.exe$/i, "");
  return Boolean(p && IDE_BROWSER_PROC.test(p));
}

/** Cursor / VS Code 等 IDE 内置 Simple Browser（进程仍为 cursor/code） */
export function isEmbeddedIdeBrowserTab(process: string, windowTitle?: string): boolean {
  const p = process.toLowerCase().replace(/\.exe$/i, "");
  if (!IDE_BROWSER_PROC.test(p)) return false;
  const t = (windowTitle ?? "").trim();
  if (!t) return false;
  if (/^browser tab\b/i.test(t)) return true;
  if (/\b(simple browser|browser preview|browser tab)\b/i.test(t)) return true;
  if (/\bbrowser\b/i.test(t) && /\b(cursor|visual studio code|vscode)\b/i.test(t)) return true;
  return false;
}

export function parseBrowserPageHints(process: string, windowTitle?: string): BrowserPageHints {
  const isBrowser =
    isBrowserProcessName(process) || isEmbeddedIdeBrowserTab(process, windowTitle);
  const titleLower = (windowTitle ?? "").toLowerCase().trim();
  const hosts: string[] = [];
  if (titleLower) {
    const re = new RegExp(HOST_RE.source, HOST_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(titleLower)) !== null) {
      const h = m[0].split("/")[0]!;
      if (!hosts.includes(h)) hosts.push(h);
    }
  }
  const contexts = new Set<PageBrowseContext>();
  const hay = `${titleLower} ${hosts.join(" ")}`;
  for (const [re, ctx] of CONTEXT_RULES) {
    if (re.test(hay)) contexts.add(ctx);
  }
  if (isBrowser && titleLower && contexts.size === 0) contexts.add("general");
  return { isBrowser, titleLower, hosts, contexts: [...contexts] };
}

export function hasPageContext(hints: BrowserPageHints, ...ctx: PageBrowseContext[]): boolean {
  return ctx.some((c) => hints.contexts.includes(c));
}

const VIDEO_SITE_RE =
  /bilibili|哔哩|b23\.tv|b站|youtube|youtu\.be|douyin|抖音|youku|iqiyi|netflix|twitch|番剧|直播间/;

/** 正在用浏览器看流媒体（B 站、油管等）——不适合推「外链工具增强该站」 */
export function isVideoStreamingSite(hints: BrowserPageHints): boolean {
  if (!hints.isBrowser) return false;
  if (hints.contexts.includes("video")) return true;
  const hay = `${hints.titleLower} ${hints.hosts.join(" ")}`;
  return VIDEO_SITE_RE.test(hay);
}

export function isBilibiliContext(hints: BrowserPageHints): boolean {
  if (!hints.isBrowser) return false;
  const hay = `${hints.titleLower} ${hints.hosts.join(" ")}`;
  return /bilibili|哔哩|b23\.tv|b站/.test(hay);
}

/** 主浏览场景（用于分流推荐逻辑） */
export function primaryPageContext(hints: BrowserPageHints): PageBrowseContext {
  for (const ctx of CONTEXT_PRIORITY) {
    if (hints.contexts.includes(ctx)) return ctx;
  }
  return "general";
}

/** 浏览器新标签 / 空白主页（标题无具体站点信息） */
export function isBrowserBlankTabTitle(title: string): boolean {
  const t = title.trim();
  return (
    !t ||
    /^新标签页$|^New Tab$|^首页$|^主页$|^Start Page$|^Blank Page$|^about:blank$/i.test(t)
  );
}

/** 是否应对该浏览器页展示「扩展指导 + 网页内容推荐」 */
export function shouldOfferBrowserPageFeed(windowTitle: string, hints: BrowserPageHints): boolean {
  if (!hints.isBrowser) return false;
  if (hints.contexts.length > 0) return true;
  return isBrowserBlankTabTitle(windowTitle) || windowTitle.trim().length > 0;
}

/** BrowserContextFeed 是否会有可见内容（与组件内 early-return 条件一致） */
export function browserContextFeedHasContent(playbackItems: unknown[], playbackPool: unknown[]): boolean {
  return playbackItems.length > 0 || playbackPool.length > 0;
}

export function pageContextLabel(ctx: PageBrowseContext): string {
  const m: Record<PageBrowseContext, string> = {
    code: "写代码 / 开发",
    docs: "看文档 / 学习",
    diagram: "画图 / 白板",
    pdf: "PDF / 阅读",
    image: "修图 / 设计",
    video: "看视频",
    social: "社交 / 社区",
    shop: "网购 / 购物",
    news: "新闻 / 资讯",
    translate: "翻译 / 阅读",
    general: "浏览网页"
  };
  return m[ctx];
}

/** 浏览器前台但标题能识别出用途时，供右下角兜底的情境 */
export function cornerSceneFromPageHints(
  hints: BrowserPageHints
): "win_work" | "win_relax" | null {
  if (!hints.isBrowser || hints.contexts.length === 0) return null;
  if (hints.contexts.includes("video")) return "win_relax";
  if (hints.contexts.includes("shop") || hints.contexts.includes("news")) return "win_work";
  if (hints.contexts.includes("social")) return "win_relax";
  return "win_work";
}
