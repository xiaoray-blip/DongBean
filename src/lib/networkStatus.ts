/** 本机是否在线（Chromium/Electron 与 navigator.onLine 一致） */
export function isAppOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

/** webview / iframe 加载失败后的 Chromium 内置错误页 */
export function isChromiumErrorPageUrl(url: string): boolean {
  const u = url.trim().toLowerCase();
  return (
    u.startsWith("chrome-error://") ||
    u.startsWith("edge-error://") ||
    u.startsWith("about:neterror")
  );
}

/** 错误页标题（中/英网络错误与 403/404/502/503 等 HTTP 异常页） */
export function isNetworkErrorPageTitle(title: string): boolean {
  const t = title.trim();
  if (!t) return false;
  return /无网络|没有网络|未连接到互联网|无法访问此网站|无法访问该|internet\s+disconnected|err_internet|err_name_not_resolved|err_connection|dns_probe|network\s+error|^\s*403\b|\b403\s*forbidden\b|\b403\s*error\b|^\s*404\b|\b404\s*not\s*found\b|\b502\s*bad\s*gateway\b|\b503\s*service\s*unavailable\b|\b504\s*gateway\s*timeout\b|\b500\s*internal\s*server\s*error\b|access\s*denied|attention\s*required|just\s*a\s*moment|verify\s*you\s*are\s*human|拒绝访问|访问被拒绝|无权访问|页面不存在|网页无法打开|域名已过期|网站建设中/i.test(
    t
  );
}

/** 结合页面标题与短正文检测 403 Forbidden / 404 / 502 / 拒绝访问 / 校验墙等失效页面（绝不误杀正常长正文页面） */
export function isErrorPageContent(title: string, bodySnippet: string, textLen: number): boolean {
  if (isNetworkErrorPageTitle(title)) return true;
  if (textLen <= 0 || textLen > 360) return false;
  const s = bodySnippet.trim();
  if (!s) return false;
  return /\b(403\s*forbidden|403\s*error|404\s*not\s*found|404\s*error|page\s*not\s*found|502\s*bad\s*gateway|503\s*service\s*unavailable|504\s*gateway\s*timeout|500\s*internal\s*server\s*error|access\s*denied|request\s*blocked|the\s*request\s*could\s*not\s*be\s*satisfied|sorry,\s*you\s*have\s*been\s*blocked|verify\s*you\s*are\s*human|just\s*a\s*moment|checking\s*your\s*browser|enable\s*javascript\s*and\s*cookies|domain\s*for\s*sale|website\s*coming\s*soon|under\s*construction)\b|^\s*(403|404|410|500|502|503|504)\b|^\s*(forbidden|not\s*found)\s*$|^(?:404\s*)?not\s*found\s*(?:nginx|openresty|apache|tengine|caddy)?$|拒绝访问|访问被拒绝|无权访问|页面不存在|找不到页面|找不到该页面|您访问的页面不存在|该页面已被删除|无法访问此网站|请完成安全验证|滑动验证|人机验证|域名出售|网站建设中|该站点已被管理员停止/i.test(
    s
  );
}

/**
 * 判断网页是否“没有实际可浏览内容”：
 * - HTTP 错误/人机验证/域名停放页；
 * - 未登录强制跳转到纯登录/认证墙（无实际内容可看）；
 * - 加载完成且等待水合后依然几乎零文字且零视觉媒体/画布。
 */
export function isLowValueOrGatePage(
  url: string,
  title: string,
  bodySnippet: string,
  textLen: number,
  mediaSignals?: { hasMedia?: boolean }
): boolean {
  return classifyBrowseContent(url, title, bodySnippet, textLen, mediaSignals?.hasMedia) !== "ready";
}

/** 正文可能稍后才渲染，不能把暂时的空壳和明确的错误页混为一谈。 */
export function classifyBrowseContent(
  url: string,
  title: string,
  bodySnippet: string,
  textLen: number,
  hasMedia = false
): "blocked" | "empty" | "ready" {
  const state = classifyBrowseRender(url, title, bodySnippet, textLen, hasMedia);
  return state === "error" || state === "login" ? "blocked" : state;
}

// A login wall and a network error both prevent a swap. Only an
// independently confirmed login wall counts towards a render downgrade.
export function classifyBrowseRender(
  url: string, title: string, bodySnippet: string, textLen: number, hasMedia = false
): "error" | "login" | "empty" | "ready" {
  if (isErrorPageContent(title, bodySnippet, textLen)) return "error";
  // Authentication screens can have a long footer full of legal notices.
  const titleParts = title.trim().split(/\s+[-–—|·:：]\s+|[|｜·:：]/);
  if (titleParts.some(part => /^(?:sign[ -]?in|log[ -]?in|登录|账号登录|用户登录|扫码登录)$/i.test(part.trim()))) return "login";
  const u = (url || "").trim().toLowerCase();

  // 重定向到了纯登录墙，且正文极短没有可看内容
  const isAuthPath = /\/(login|signin|sign-in|passport|sso|oauth\/authorize|account\/login)(?:[/?#]|$)/i.test(u);
  if (isAuthPath && textLen < 420) return "login";

  // 短正文强制登录/扫码验证遮罩
  if (
    textLen <= 380 &&
    /(请先登录|扫码登录|账号密码登录|手机验证码登录|登录后即可浏览|sign\s*in\s*to\s*continue|log\s*in\s*to\s*continue|please\s*log\s*in|create\s*an\s*account\s*to\s*continue)/i.test(
      `${title} ${bodySnippet}`
    )
  ) {
    return "login";
  }

  return textLen < 35 && !hasMedia ? "empty" : "ready";
}
