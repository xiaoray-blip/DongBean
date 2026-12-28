/**
 * 爬虫质检：入库前用大模型给新站产出 blurb / 主题 / 质量分 / 是否可嵌入 / 语言 / 是否适合刷。
 * 按 host 缓存（内存 + 文件），已评估过的 host 直接命中，不重复花钱。
 * 质检引擎没有可用模型时返回 null。切换模型后重新评分。
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import { resolveModel } from "./modelRoutes.mjs";
import { usesWebMemory } from "./webMemory.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { callLlmJson, llmConfigured } from "./llmClient.mjs";
import { hostKey } from "./cn-filter.mjs";
import { STATIC_QUALITY_CAP } from "./localSiteModel.mjs";

// 必须与前端 src/lib/homeBrowseThemes.ts 的 BrowseThemeId 对齐
const THEME_IDS = [
  "video", "anime", "music", "ai", "game", "dance", "funny", "livestream", "wallpaper", "shop", "social", "news",
  "literature", "encyclopedia", "read", "travel", "food", "life",
  "weather", "map", "sports", "fitness", "health", "parent",
  "fashion", "beauty", "learn", "dev", "tool", "design",
  "photography", "science", "auto", "finance", "home", "job",
  "gossip", "pet", "other"
];

const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
let cacheFilePath = path.join(DEFAULT_DATA_DIR, "crawl-eval-cache.json");

/** @type {Map<string, object> | null} host -> evaluation */
let memCache = null;

function loadCache() {
  if (memCache) return memCache;
  memCache = new Map();
  try {
    const raw = fs.readFileSync(cacheFilePath, "utf8");
    const data = JSON.parse(raw);
    if (data && typeof data === "object") {
      for (const [host, value] of Object.entries(data)) {
        if (value && typeof value === "object") {
          if (Number.isFinite(value.qualityScore)) value.qualityScore = Math.min(STATIC_QUALITY_CAP, value.qualityScore);
          memCache.set(host, value);
        }
      }
    }
  } catch {
    /* 无缓存文件即空 */
  }
  return memCache;
}

function persistCache() {
  if (!memCache) return;
  try {
    fs.mkdirSync(path.dirname(cacheFilePath), { recursive: true });
    const obj = Object.fromEntries(memCache.entries());
    const tmp = `${cacheFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
    fs.renameSync(tmp, cacheFilePath);
  } catch {
    /* 缓存写失败不影响主流程 */
  }
}

export function configureCrawlEval(opts = {}) {
  const dir = opts.dataDir ? path.resolve(opts.dataDir) : DEFAULT_DATA_DIR;
  cacheFilePath = path.join(dir, "crawl-eval-cache.json");
  memCache = null;
}

export function hasCrawlEval() {
  return llmConfigured("crawler");
}

// Keep one verdict per host. Never persist a provider URL, profile label or API key.
function evaluatorKey() {
  const { profileId, baseUrl, model } = resolveModel("crawler");
  return createHash("sha256").update(JSON.stringify([profileId, baseUrl, model])).digest("hex");
}

export function getCachedEval(href) {
  const host = hostKey(href);
  if (!host) return null;
  const value = loadCache().get(host);
  if (value?.evaluator && value.evaluator !== evaluatorKey()) return null;
  return value || null;
}

/**
 * 缓存 schema 版本：每次我们改了输入结构（如新增 meta 字段）或评估规范，
 * 把这个数 +1，老缓存会自动失效，避免历史"评不出主题"的污染长期存在。
 */
const EVAL_SCHEMA_VERSION = 3;

function clamp01(n) {
  return Math.max(0, Math.min(1, Number(n) || 0));
}

function normalizeEval(raw) {
  if (!raw || typeof raw !== "object") return null;
  const themeId = THEME_IDS.includes(raw.themeId) ? raw.themeId : null;
  // 主题判定失败就丢掉 —— 让调用方走"没结果"路径，而不是无脑兜底成 "other" 污染池子
  if (!themeId || !Number.isFinite(raw.qualityScore) || typeof raw.embeddable !== "boolean" || typeof raw.suitableForSwipe !== "boolean") return null;
  const blurb = typeof raw.blurb === "string" ? raw.blurb.trim().slice(0, 60) : "";
  const lang = typeof raw.lang === "string" ? raw.lang.trim().slice(0, 16) : "";
  return {
    blurb: blurb || undefined,
    themeId,
    qualityScore: Math.min(STATIC_QUALITY_CAP, clamp01(raw.qualityScore)),
    embeddable: raw.embeddable !== false,
    lang: lang || undefined,
    suitableForSwipe: raw.suitableForSwipe !== false,
    reason: typeof raw.reason === "string" ? raw.reason.trim().slice(0, 160) : undefined,
    evaluatedAt: Date.now(),
    schema: EVAL_SCHEMA_VERSION
  };
}

/** 已缓存的评估是否完整可信。任一关键字段缺失 / schema 旧 → 当未命中重评 */
function isValidCachedEval(v) {
  if (!v || typeof v !== "object") return false;
  if (v.schema !== EVAL_SCHEMA_VERSION) return false;
  if (typeof v.themeId !== "string" || !THEME_IDS.includes(v.themeId)) return false;
  if (typeof v.qualityScore !== "number" || !Number.isFinite(v.qualityScore)) return false;
  if (typeof v.embeddable !== "boolean") return false;
  if (typeof v.suitableForSwipe !== "boolean") return false;
  return true;
}

const SYSTEM_PROMPT = [
  "你是「懂你」站点池的内容质检员。给定一个网页的标题、meta 信息、正文摘录和站内链接样本，",
  "判断它是否适合放进「上下刷网页」的推荐流，并给出主题分类与质量分。只输出严格 JSON，不要 Markdown。",
  "",
  "**输入可能包含 hintTheme 字段**：如果用户输入里有 hintTheme，说明调用方已经在该主题下找候选站，",
  "你应该**优先按 hintTheme 判定**——只要该站不明显违背 hintTheme（不是垃圾/广告/无关），就把 themeId 设为 hintTheme。",
  "",
  "**绝对禁止**：返回缺字段的 JSON。每个字段都必须给值，即便你不确定也要按你最有把握的猜测给出。",
  "如果你拿不准主题，就用 hintTheme（如果提供了）或 other 兜底——不要返回缺 themeId 的对象。",
  "",
  "重要：很多大型 SPA 站点（爱奇艺、B 站、淘宝等）的 bodyText 几乎是空的（正文靠 JS 加载），",
  "这时你应该重度依赖 title、meta.description、meta.ogTitle、meta.ogDescription、meta.keywords、",
  "meta.ogSiteName、host 域名本身 来判断。",
  "例：host=iqiyi.com / title 含「爱奇艺」 / meta.keywords 含「电视剧 综艺 动漫 电影」 → themeId=video",
  "例：host=bilibili.com / title 含「哔哩哔哩」 / meta.keywords 含「弹幕 番剧 鬼畜」 → themeId=video (顶级主流)",
  "例：host=jisilu.cn / title 含「集思录」 / meta 含「可转债 基金」 → themeId=finance",
  "例：host=hanyuguoxue.com（汉字字典页）→ themeId=encyclopedia",
  "例：hintTheme=video + host=不熟悉的小视频站 + title 含「在线观看」 → themeId=video",
  "",
  "**绝对不要**因为「正文太少」就拒绝判定主题——只要 host/title/meta 任一明显指向某主题，就给出 themeId。",
  "",
  "字段（**全部必填，不能省略**）：",
  "- blurb：一句话中文简介（≤30字，描述这个站点/页面能干什么）。",
  `- themeId：必填，从这些枚举里选一个最贴切的：${THEME_IDS.join(", ")}。`,
  "- qualityScore：0~1，内容质量与可推荐度。",
  "  打分参考：",
  "    - 内容农场 / 导航空壳 / 纯广告 / 登录墙 / SEO 站群 → 0~0.3",
  "    - 字典/工具/小垂直站（虽小众但内容合理）→ 0.4~0.55",
  "    - 主流知名网站（爱奇艺、知乎、虎扑、雪球、丁香医生 这一档）→ 0.6~0.85",
  "    - 顶级品牌一线官网（B 站、淘宝、百度、微博、QQ 音乐 等）→ 0.85~1.0",
  "  **不要因为是地方电视台或小众就给低分**——内容真实合规就给 0.4+。",
  "- embeddable：布尔，页面是否大概率能在 iframe/webview 内正常打开（强反爬、强制登录、X-Frame 限制 → false）。",
  "- lang：主要语言（如 zh、en）。",
  "- suitableForSwipe：布尔，是否适合无目的地「刷着看」（资讯/视频/阅读/工具类通常 true；纯后台/支付/纯下载页 false）。",
  "- reason：简短中文理由（≤40字），说明给出该分数的依据。"
].join("\n");

/**
 * 评估单个站点。命中缓存（且 schema 一致 + 字段完整）直接返回；未配置 LLM 返回 null。
 *
 * @param {{ href: string, title?: string, bodyText?: string, sampleLinks?: string[], meta?: object }} input
 * @param {{ timeoutMs?: number, force?: boolean, forceTheme?: string }} [opts]
 *   forceTheme：调用方对主题已有强先验（如 theme-site 端点指定了 theme）时，
 *   把 LLM 返回的 themeId 兜底为 forceTheme，避免模型不肯判主题就整站丢弃。
 */
export async function evaluateSite(input, opts = {}) {
  if (opts.signal?.aborted || !hasCrawlEval()) return null;
  const evaluator = evaluatorKey();
  const host = hostKey(input.href);
  if (!host) return null;

  const cache = usesWebMemory("crawler") ? null : loadCache();
  if (cache && !opts.force) {
    const cached = cache.get(host);
    if (cached?.evaluator === evaluator && isValidCachedEval(cached)) return cached;
    if (cached) cache.delete(host);
  }

  const result = await callLlmJson({
    engine: "crawler",
    signal: opts.signal,
    system: SYSTEM_PROMPT,
    user: {
      url: input.href,
      host,
      title: (input.title || "").slice(0, 200),
      bodyText: (input.bodyText || "").slice(0, 1500),
      meta: input.meta && typeof input.meta === "object" ? input.meta : {},
      sampleLinks: Array.isArray(input.sampleLinks) ? input.sampleLinks.slice(0, 12) : [],
      ...(opts.forceTheme ? { hintTheme: opts.forceTheme } : {})
    },
    timeoutMs: opts.timeoutMs || 12_000,
    temperature: 0.1
  });

  if (!result.ok) {
    console.warn("[crawl-eval] model evaluation failed");
    return null;
  }
  // 调用方有主题先验时：把 LLM 返回里缺失的 themeId 兜底为 forceTheme
  // 这样即便模型偷懒只返回了 qualityScore/embeddable 也不会丢弃整条结果
  const rawWithFallback =
    opts.forceTheme && result.data && typeof result.data === "object" && !result.data.themeId
      ? { ...result.data, themeId: opts.forceTheme }
      : result.data;
  const evaluation = normalizeEval(rawWithFallback);
  if (!evaluation) {
    console.warn(`[crawl-eval] ${host}: llm returned but no valid themeId`);
    return null;
  }

  if (opts.signal?.aborted || evaluatorKey() !== evaluator) return null;
  if (!cache) return evaluation;
  cache.set(host, { ...evaluation, evaluator });
  persistCache();
  return evaluation;
}
