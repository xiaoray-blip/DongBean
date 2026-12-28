import { domainToUnicode } from "node:url";
import { hostKey, isBlockedHost, isCrawlHostname, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { withCrawlNetwork, crawlGet } from "./crawlLookup.mjs";
import { checkRobotsForUrl } from "./robots.mjs";

const MAX_BYTES = 650_000;
const BUDGET = 20_000;
const INTERVAL = 2_000;
const reserved = new Map();
const refusal = () => Error("Anonymous retrieval refused");

// Whole labels cover providers without an obvious category in their name.
// The caller may only extend this list, never override it.
const providers = new Set((
  "outlook hotmail gmail protonmail proton icloud webmail " +
  "icbc ccb boc boccn abchina bankcomm bcm cmbchina psbc spdb cib cmbc pingan hxb hsbc " +
  "chase citibank wellsfargo unionpay 95516 alipay tenpay paypal stripe wechatpay wxpay jdpay " +
  "haodf guahao dingxiang dxy chunyuyisheng 39health 120ask weiyi medlineplus mayoclinic " +
  "alipan aliyundrive onedrive sharepoint dropbox box 123pan 115 weiyun yunpan quark 189 " +
  "whatsapp wechat weixin telegram messenger skype outlooklive"
).split(" "));
const sensitive = new Set((
  "mail email inbox mailbox smtp imap webmail banking ebank pay payments payment wallet cashier billing " +
  "medical medicine med healthcare health hospital clinic doctor patient pharmacy insurance ehr " +
  "gov government govt gouv mil tax drive disk storage files pan im dm dms pm sms chat chats " +
  "message messages messaging direct conversation conversations private personal confidential " +
  "login logon signin signup logout register registration auth oauth oauth2 authorize authentication " +
  "sso passport password passcode reset passwd profile profiles account accounts me my user users member members " +
  "admin dashboard settings security orders checkout cart payment balance invoice card " +
  "session sessions sessionid token tokens api apikey key secret signature signed access invite verification " +
  "uploads upload download downloads share shared search redirect callback"
).split(" "));
const privateWords = /登录|登陆|注册|密码|私信|消息|私聊|隐私|本人|账户|账号|个人中心|病历|门诊|医院|医疗|健康|邮箱|邮件|银行|转账|付款|支付|政务|税务|网盘|云盘/;
function sensitivePart(value) {
  if (privateWords.test(value)) return true;
  const words = value.split(/[._-]/);
  return words.some(word => sensitive.has(word) || providers.has(word) ||
    /^(?:[a-z]*bank(?:ing)?|bankof[a-z]+|(?:email|mail|hospital|clinic|patient|payment|login|auth|token)\d+)$/.test(word)) ||
    /(?:^|[._-])(?:sign|log)[._-](?:in|up|out)(?:[._-]|$)/.test(value);
}

export function publicArticleUrl(href, denyHosts = []) {
  if (typeof href !== "string" || href.length > 2048 || /[\s\x00-\x1f\x7f?#@\\]/u.test(href) ||
      !Array.isArray(denyHosts) || denyHosts.length > 1024) return false;
  try {
    // Screen the original representation before URL() can drop credentials,
    // default ports, empty delimiters or dot segments.
    const match = /^https:\/\/([a-z0-9.-]+)(\/.*)?$/i.exec(href);
    if (!match || match[1].endsWith(".") || isPrivateOrLocalHost(href) || isBlockedHost(href)) return false;
    const url = new URL(href);
    const host = url.hostname;
    if (url.href.length > 2048 || host !== match[1].toLowerCase() || sensitivePart(domainToUnicode(host))) return false;
    for (const raw of denyHosts) {
      if (typeof raw !== "string") return false;
      const blocked = raw.trim().toLowerCase().replace(/\.$/, "");
      if (!isCrawlHostname(blocked) || blocked.endsWith(".") || host === blocked || host.endsWith("." + blocked)) return false;
    }
    const path = match[2] ?? "/";
    if (path.includes("//")) return false;
    for (const raw of path.split("/")) {
      if (!raw) continue;
      const part = decodeURIComponent(raw).normalize("NFKC").toLowerCase();
      if (!/^[\p{L}\p{N}_.~-]+$/u.test(part) || part === "." || part.includes("..") || sensitivePart(part) ||
          /[a-z0-9_-]{24,}|\d{10,}/.test(part) || (part.includes(".") && !/\.html?$/.test(part))) return false;
    }
    return true;
  } catch { return false; }
}

function waitForHost(host, crawlDelayMs, deadline, signal) {
  signal.throwIfAborted();
  const interval = Math.max(INTERVAL, Math.ceil(crawlDelayMs ?? 0));
  const now = performance.now();
  for (const [key, end] of reserved) if (end <= now) reserved.delete(key);
  // The first anonymous document must also be spaced from robots.txt.
  const wait = Math.max(interval, Math.ceil((reserved.get(host) ?? 0) - now));
  const start = now + wait;
  if (!Number.isFinite(start) || start >= deadline || reserved.size >= 2048) throw refusal();
  reserved.set(host, start + interval);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, wait);
    function stop() { clearTimeout(timer); reject(refusal()); }
    signal.addEventListener("abort", stop, { once:true });
  });
}

const privateHeaders = [
  "location", "refresh", "set-cookie", "set-cookie2", "cookie", "www-authenticate", "proxy-authenticate",
  "authentication-info", "authorization", "x-authenticated-user", "x-auth-required", "content-disposition", "content-range",
  "trailer", "x-ai-training", "x-noai", "x-no-llm"
];

function publicResponse(res) {
  const h = res.headers;
  if (res.statusCode !== 200 || typeof h?.["content-type"] !== "string" ||
      privateHeaders.some(key => h[key] !== undefined)) return false;
  if (!/^text\/html(?:\s*;\s*charset\s*=\s*(?:utf-?8|"utf-?8"|'utf-?8'))?$/i.test(h["content-type"]?.trim()) ||
      !/^identity$/i.test(h["content-encoding"] ?? "identity") ||
      /\b(?:private|no-cache|no-store)\b/i.test([h["cache-control"], h.pragma].join(",")) ||
      /cookie|authorization|\*/i.test(h.vary) ||
      (h["x-robots-tag"] != null && !/^(?:all|index|follow)(?:\s*,\s*(?:all|index|follow))*$/i.test(h["x-robots-tag"])) ||
      (h["tdm-reservation"] != null && h["tdm-reservation"] !== "0") ||
      /\bno\b/i.test(h["content-signal"])) return false;
  const length = h["content-length"];
  if (h["transfer-encoding"] != null && (!/^chunked$/i.test(h["transfer-encoding"]) || length != null)) return false;
  return length == null || (/^\d+$/.test(length) && Number(length) > 0 && Number(length) <= MAX_BYTES);
}

// Do not count a JS template, comment, style block or document title as
// evidence of public article text. Bound scans even on unfinished markup.
function visibleMarkup(source) {
  const skip = /<!--|<(script|style|template|iframe|title|textarea)\b[^<>]*>/g;
  const parts = [];
  let match, offset = 0;
  while ((match = skip.exec(source))) {
    const end = match[1] ? "</" + match[1] + ">" : "-->";
    const closing = source.indexOf(end, skip.lastIndex);
    if (closing < 0) return "";
    parts.push(source.slice(offset, match.index));
    offset = skip.lastIndex = closing + end.length;
  }
  parts.push(source.slice(offset));
  return parts.join(" ");
}

function staticArticle(html) {
  if (html.includes("\0")) return false;
  // Decode common obfuscations of login and publisher directives for screening
  // only. Nothing in the response is executed, rendered or fetched recursively.
  const source = html.normalize("NFKC").toLowerCase().replace(/&#(x[0-9a-f]{1,6}|\d{1,7});?/g, (_, code) => {
    const n = code[0] === "x" ? parseInt(code.slice(1), 16) : Number(code);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n).toLowerCase() : " ";
  }).replace(/&(?:nbsp|tab|newline);/g, " ");
  if (/<meta\b[^<>]*(?:noindex|noarchive|nosnippet|no-?ai|no-?llm|noimageai|nofollow|notrain|nocache|none|refresh|set-cookie|cache-control|tdm-reservation)/.test(source) ||
      /<(?:input|form)\b[^<>]*(?:password|passcode|one-time-code|signin|sign-in|login|oauth|passport|sso)/.test(source) ||
      /<(?:title|h1)\b[^<>]*>\s*(?:log\s*in|sign\s*in|请登录|登录|账号登录|账户登录|身份验证|access denied)/.test(source) ||
      /["']isaccessibleforfree["']\s*:\s*["']?false/.test(source)) return false;
  const visible = visibleMarkup(source);
  const text = visible.replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim();
  return /<(?:article|main|p|h[1-3])(?:\s|>)/.test(visible) && text.length > 0 &&
    !/请先登录|扫码登录|登录后|登录以继续|仅本人可见|仅会员可见|付费阅读|订阅后|人机验证|安全验证|(?:log\s*in|sign\s*in|subscribe|register) (?:to|for) (?:continue|read|view|access|unlock)|verify you are human|authentication required|access denied|members only|captcha challenge/.test(text);
}

function getDocument(href, timeout, signal) {
  return new Promise((resolve, reject) => {
    let request, response, done = false;
    function stop() {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", stop);
      reject(refusal());
      response?.destroy();
      request?.destroy();
    }
    function receive(res) {
      res.on("error", stop);
      if (done) return res.destroy();
      response = res;
      res.once("aborted", stop);
      res.once("close", stop);
      if (!publicResponse(res)) return stop();
      const chunks = [];
      let size = 0;
      res.on("data", chunk => {
        if (done) return;
        if (!Buffer.isBuffer(chunk) || (size += chunk.length) > MAX_BYTES) return stop();
        chunks.push(chunk);
      });
      res.once("end", () => {
        if (done) return;
        const length = res.headers["content-length"];
        if (signal.aborted || res.aborted || res.complete === false || Object.keys(res.trailers ?? {}).length ||
            (length != null && Number(length) !== size)) return stop();
        try {
          const html = new TextDecoder("utf-8", { fatal:true }).decode(Buffer.concat(chunks, size));
          if (!staticArticle(html)) return stop();
          done = true;
          signal.removeEventListener("abort", stop);
          resolve(html);
        } catch { stop(); }
      });
    }
    signal.addEventListener("abort", stop, { once:true });
    try {
      request = crawlGet(href, { signal, timeout, headers:{
        Accept:"text/html", "User-Agent":"DongniBrowsePool/1.0 (anonymous article check)"
      } }, receive);
      request.on("error", stop);
      request.once("timeout", stop);
      request.once("close", () => { if (!response) stop(); });
    } catch { stop(); }
  });
}

export async function fetchAnonymous(href, { signal, denyHosts = [] } = {}) {
  if (!publicArticleUrl(href, denyHosts) || signal?.aborted) throw refusal();
  const owner = new AbortController();
  const stop = () => owner.abort();
  const timer = setTimeout(stop, BUDGET);
  try {
    signal?.addEventListener("abort", stop, {once:true});
    return await withCrawlNetwork(owner.signal, async active => {
      const deadline = performance.now() + BUDGET;
      const policy = await checkRobotsForUrl(href, { required:true, signal:active });
      if (!policy.allowed) throw refusal();
      await waitForHost(hostKey(href), policy.crawlDelayMs, deadline, active);
      active.throwIfAborted();
      const timeout = Math.min(9000, Math.ceil(deadline - performance.now()));
      if (timeout <= 0 || !publicArticleUrl(href, denyHosts)) throw refusal();
      const html = await getDocument(href, timeout, active);
      active.throwIfAborted();
      return html;
    });
  } catch { throw refusal(); }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
