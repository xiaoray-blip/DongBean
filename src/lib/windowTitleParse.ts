/** 修复 Windows 控制台 GBK → UTF-8 误读导致的窗口标题乱码 */
export function repairWindowTitleText(raw: string): string {
  const s = raw.trim();
  if (!s || !looksLikeMojibake(s)) return s;

  const bytes = latin1Bytes(s);
  for (const encoding of ["utf-8", "gbk", "gb18030"] as const) {
    try {
      const decoded = new TextDecoder(encoding, { fatal: false }).decode(bytes);
      if (decoded && hasReadableCjk(decoded) && !looksLikeMojibake(decoded)) {
        return decoded.trim();
      }
    } catch {
      /* try next */
    }
  }
  return s;
}

function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function hasReadableCjk(s: string): boolean {
  return /[\u4e00-\u9fff]/.test(s);
}

export function looksLikeMojibake(s: string): boolean {
  if (!s) return false;
  if (/\uFFFD/.test(s)) return true;
  const q = (s.match(/\?/g) || []).length;
  if (q >= 2 && !hasReadableCjk(s)) return true;
  if (/[ÃÂæå¼]/.test(s) && hasReadableCjk(s) === false) return true;
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjk === 0 && /[^\x00-\x7f]/.test(s) && s.length > 4) return true;
  return false;
}

export type ParsedPlaybackContext = {
  rawTitle: string;
  displayTitle: string;
  keywords: string[];
  tags: string[];
  confidence: "high" | "medium" | "low";
  bvId?: string;
};

const BROWSER_SUFFIX =
  /\s*[-—–|]\s*(Google Chrome|Microsoft Edge|Firefox|Brave|Opera|Vivaldi).*$/i;
const IDE_EMBEDDED_BROWSER_SUFFIX =
  /\s*[-—–|]\s*(Cursor(\s*\[[^\]]+\])?|Visual Studio Code|VS Code|VSCodium|Windsurf|Trae|Zed|Fleet)\s*$/i;
const EDGE_TABS = /\s*和另外\s*\d+\s*个页面\s*[-—–|]?\s*/i;
const EDGE_PROFILE = /\s*[-—–|]\s*[^-—–|]+\s*[-—–|]\s*Microsoft Edge\s*$/i;

const BILI_SUFFIXES = [
  /_哔哩哔哩_bilibili$/i,
  /\s*[-—–]\s*bilibili$/i,
  /\s*·\s*哔哩哔哩.*$/i,
  /\s*_\s*哔哩哔哩.*$/i
];

/** 从浏览器窗口标题解析播放页信息 */
export function parsePlaybackFromWindowTitle(windowTitle: string): ParsedPlaybackContext {
  const rawTitle = windowTitle.trim();
  let t = repairWindowTitleText(rawTitle);
  t = t
    .replace(EDGE_TABS, " ")
    .replace(EDGE_PROFILE, "")
    .replace(BROWSER_SUFFIX, "")
    .replace(IDE_EMBEDDED_BROWSER_SUFFIX, "")
    .trim();
  t = t.replace(/^browser tab\s*[-—–|]\s*/i, "").trim();

  for (const re of BILI_SUFFIXES) {
    t = t.replace(re, "").trim();
  }
  t = t.replace(/\s*-\s*YouTube$/i, "").trim();

  const bv = t.match(/\b(BV[0-9A-Za-z]{10})\b/)?.[1];
  const tags = [...t.matchAll(/【([^】]+)】/g)].map((m) => m[1]!.trim()).filter(Boolean);

  let core = t
    .replace(/【[^】]+】/g, " ")
    .replace(/第\s*\d+\s*[集话期部]/g, " ")
    .replace(/\b[Pp]\s*\d+\b/g, " ")
    .replace(/\b[Ee][Pp]?\s*\d+\b/g, " ")
    .replace(/[(（][^)）]{0,40}[)）]/g, " ")
    .replace(/[_|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/^新标签页$|^New Tab$|^首页|^主页$/i.test(core)) core = "";

  const keywords = extractKeywords(core, tags);
  const displayTitle = core || tags.join(" · ") || "";
  const confidence = scoreConfidence(displayTitle, keywords, rawTitle);

  return {
    rawTitle,
    displayTitle,
    keywords,
    tags,
    confidence,
    bvId: bv
  };
}

const STOP_WORDS = new Set([
  "哔哩哔哩",
  "bilibili",
  "b站",
  "高清",
  "完整版",
  "官方",
  "中字",
  "国语",
  "粤语",
  "在线观看",
  "免费",
  "全集",
  "合集"
]);

function extractKeywords(core: string, tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const push = (w: string) => {
    const x = w.trim();
    if (x.length < 2 || STOP_WORDS.has(x) || seen.has(x)) return;
    seen.add(x);
    out.push(x);
  };

  for (const tag of tags) push(tag);

  for (const part of core.split(/[\s,，、/]+/)) {
    if (part.length >= 2) push(part);
  }

  return out.slice(0, 5);
}

function scoreConfidence(
  displayTitle: string,
  keywords: string[],
  raw: string
): ParsedPlaybackContext["confidence"] {
  if (looksLikeMojibake(displayTitle) || looksLikeMojibake(raw)) return "low";
  if (!displayTitle && keywords.length === 0) return "low";
  if (displayTitle.length >= 4 && keywords.length >= 1) {
    if (/[\u4e00-\u9fff]/.test(displayTitle) || keywords.some((k) => /[\u4e00-\u9fff]/.test(k))) {
      return "high";
    }
    return "medium";
  }
  if (keywords.length >= 1) return "medium";
  return "low";
}

export function playbackSearchPhrase(ctx: ParsedPlaybackContext): string {
  if (ctx.keywords.length >= 2) return ctx.keywords.slice(0, 3).join(" ");
  if (ctx.displayTitle.length >= 2 && !looksLikeMojibake(ctx.displayTitle)) {
    return ctx.displayTitle.length > 48 ? ctx.displayTitle.slice(0, 48) : ctx.displayTitle;
  }
  if (ctx.keywords.length === 1) return ctx.keywords[0]!;
  return "";
}
