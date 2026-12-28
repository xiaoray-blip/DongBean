/**
 * 「同主题换一换」LLM 兜底：本地站点池在某主题下耗尽时，给一个真同主题的官方站。
 *
 * 与 officialSiteResolveLlm.mjs 一样走「Bing 搜索 + LLM 裁判」：
 *   1) 按主题构造搜索词 → Bing 搜「<theme> 热门网站推荐」抽候选 host
 *   2) 规则过滤掉百科/媒体报道/导航站
 *   3) LLM 从剩下候选里挑一个真同主题的官方站，且不在 excludeHosts 里
 *
 * 这样模型即使知识陈旧也能答对——它只做选择题，不靠记忆生成域名。
 */

import { URL } from "node:url";
import { isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { isBrowsableUrl, politeFetchText } from "./browseCrawler.mjs";
import { callLlmJson, llmConfigured } from "./llmClient.mjs";

const THEME_HINT = {
  dance: "舞蹈与街舞网站", funny: "搞笑与幽默网站", livestream: "直播平台", wallpaper: "壁纸与插画网站",
  video: "视频影视类网站（长视频、短视频、影视、纪录片）",
  anime: "动漫二次元类网站（番剧、漫画、动画）",
  music: "音乐电台类网站（音乐流媒体、电台播客、有声书）",
  ai: "AI 助手类网站（豆包/Kimi/ChatGPT/Claude/通义/文心 等大模型对话与生成工具）",
  game: "游戏娱乐类网站（游戏社区、攻略站、电竞资讯）",
  shop: "购物种草类网站(电商平台、二手交易、海淘)",
  social: "社交热点类网站（微博、小红书、知乎、豆瓣、贴吧）",
  news: "新闻资讯类网站（综合门户、严肃新闻、财经资讯）",
  literature: "网络文学类网站（小说阅读、连载平台）",
  encyclopedia: "百科词典类网站（百度百科/维基/汉语词典等）",
  read: "图书馆/博物馆/档案/乐谱等深度阅读站",
  travel: "旅游攻略类网站（机票酒店预订、游记攻略）",
  food: "美食吃喝类网站（菜谱、餐厅点评）",
  life: "生活服务类网站（外卖、出行、支付）",
  weather: "天气预报类网站",
  map: "地图导航类网站",
  sports: "体育赛事类网站（综合体育、专项赛事、比分直播）",
  fitness: "健身运动类网站（健身教程、训练社区）",
  health: "医疗健康类网站（在线问诊、医院挂号、健康资讯）",
  parent: "亲子育儿类网站（孕期育儿、亲子社区）",
  fashion: "时尚穿搭类网站（潮流杂志、品牌资讯）",
  beauty: "美妆护肤类网站（化妆护肤、女性社区）",
  learn: "学习课程类网站（MOOC、教育平台、技能训练）",
  dev: "编程开发类网站（代码托管、技术问答、官方文档、网络安全）",
  tool: "在线工具类网站（图片/PDF/文档/代码调试等纯前端工具）",
  design: "设计灵感类网站（设计师社区、素材图库）",
  photography: "摄影类网站（摄影社区、器材测评、教学）",
  science: "科普科技类网站（科普、科研、航天、医疗、气候）",
  auto: "汽车驾驶类网站（车型车评、试驾买车）",
  finance: "理财股票类网站（行情、财经资讯、投资工具）",
  home: "房屋装修类网站（找房、装修攻略）",
  job: "招聘工作类网站（招聘平台、职场社区）",
  gossip: "明星八卦类网站（娱乐资讯、明星动态）",
  pet: "宠物萌物类网站（养宠社区、宠物服务）",
  other: "综合性可浏览网站"
};

const THEME_SEARCH_QUERIES = {
  video: ["视频 在线观看 官网", "影视剧 官网", "短视频 平台官网"],
  anime: ["番剧 在线观看 官网", "动漫 漫画 官网", "二次元 平台"],
  music: ["音乐流媒体 官网", "在线听歌 官网", "播客 电台 官网"],
  ai: ["AI 助手 官网", "ChatGPT 国产平替 官网", "大模型 对话 官网"],
  game: ["游戏 攻略 官网", "电竞 平台", "手游 社区 官网"],
  shop: ["购物 商城 官网", "电商平台 官网", "海淘 网站"],
  social: ["社交平台 官网", "话题社区 官网", "兴趣社区 官网"],
  news: ["新闻资讯 官网", "新闻 门户网站", "财经资讯 官网"],
  literature: ["小说 在线阅读 官网", "网络文学 平台", "原创小说 平台"],
  encyclopedia: ["百科 词典 官网", "在线百科", "汉语词典 在线"],
  read: ["在线图书馆", "博物馆 数字资源", "古籍 数字化"],
  travel: ["旅行 攻略 官网", "机票 酒店 预订 官网", "游记 攻略"],
  food: ["菜谱 官网", "美食 网站", "餐厅点评 官网"],
  life: ["本地生活 平台", "生活服务 官网", "外卖 平台"],
  weather: ["天气预报 官网", "气象 官网"],
  map: ["在线地图 官网", "导航 官网"],
  sports: ["体育资讯 官网", "比分直播 网站", "球迷社区 官网"],
  fitness: ["健身 平台 官网", "运动 训练 网站"],
  health: ["在线问诊 官网", "医院 挂号 平台", "健康资讯 官网"],
  parent: ["育儿 平台 官网", "亲子社区 官网", "宝妈 网站"],
  fashion: ["时尚 杂志 官网", "潮流穿搭 平台"],
  beauty: ["美妆 护肤 官网", "女性时尚 平台"],
  learn: ["MOOC 平台", "网课 平台 官网", "在线学习 平台"],
  dev: ["代码托管 官网", "技术问答社区", "编程文档 官网"],
  tool: ["PDF 在线转换 官网", "图片压缩 在线", "在线作图 官网"],
  design: ["设计素材 官网", "免费图库", "设计社区 官网"],
  photography: ["摄影社区 官网", "摄影器材 评测"],
  science: ["科普 平台 官网", "学术论文 网站", "科研机构 官网"],
  auto: ["汽车 资讯 官网", "车型 评测 平台", "汽车社区 官网"],
  finance: ["证券 行情 官网", "财经 平台 官网", "股票 软件 官网"],
  home: ["房产 找房 官网", "装修 攻略 平台", "二手房 官网"],
  job: ["招聘 平台 官网", "求职 网站", "职场社区 官网"],
  gossip: ["娱乐 明星 资讯 官网", "娱乐头条 网站"],
  pet: ["宠物 社区 官网", "养宠 平台 官网"],
  other: ["热门中文网站"]
};

/** 仅返回预定义公共查询。未知主题绝不插入搜索词。 */
export function publicThemeQueries(theme) {
  if (!Object.hasOwn(THEME_HINT, theme) || theme === "other") return [];
  return THEME_SEARCH_QUERIES[theme]?.slice(0, 2) ?? [THEME_HINT[theme]];
}

/** 每个主题的"不要选什么"硬约束，喂给 LLM 避免跨主题漂移。 */
const THEME_AVOID = {
  video: "不要选地方电视台、新闻视频站、看起来像盗版聚合的小站、知乎/CSDN/百科。",
  anime: "不要选普通视频站（iqiyi/v.qq.com 等的动漫频道也不行，要专门的动漫站）、知乎/CSDN/百科。",
  music: "不要选视频站、新闻站、知乎/CSDN/百科。",
  ai: "不要选 AI 资讯报道站、应用市场、知乎/CSDN/百科；要 AI 助手对话/创作平台本身。",
  game: "不要选视频站、综合门户、知乎/CSDN/百科。",
  shop: "不要选导购返利站（除非确实主流）、知乎/CSDN/百科、电商资讯站。",
  social: "不要选纯新闻站、电商站、知乎/CSDN/百科（除非是社区本身）。",
  news: "不要选视频站、电商站、社交平台、知乎/CSDN/百科。",
  literature: "不要选视频站、电商站、知乎/CSDN/百科。",
  encyclopedia: "不要选普通新闻/视频/电商站。",
  read: "不要选视频站、电商站、新闻门户、知乎/CSDN/百科（百科属于 encyclopedia）。",
  travel: "不要选视频站、新闻站、知乎/CSDN/百科。",
  food: "不要选视频站、综合电商、知乎/CSDN/百科。",
  life: "不要选视频站、新闻站、知乎/CSDN/百科。",
  weather: "只要专门的天气预报/气象站。",
  map: "只要专门的地图导航站。",
  sports: "不要选普通视频站、新闻门户、知乎/CSDN/百科。",
  fitness: "不要选医疗站、普通视频站、知乎/CSDN/百科。",
  health: "不要选保健品广告站、知乎/CSDN/百科。",
  parent: "不要选普通电商、知乎/CSDN/百科。",
  fashion: "不要选普通电商、知乎/CSDN/百科。",
  beauty: "不要选普通电商、知乎/CSDN/百科。",
  learn: "不要选视频站（iqiyi/v.qq.com/bilibili/youtube 等都不算 learn）、新闻站、知乎/CSDN/百科、游戏站。",
  dev: "不要选视频站、新闻站、教学课程平台（属于 learn）、知乎/百科。",
  tool: "不要选视频站、游戏站（4399/iqiyi/v.qq.com 等都不算 tool）、新闻站、知乎/CSDN/百科。",
  design: "不要选视频站、新闻站、知乎/CSDN/百科。",
  photography: "不要选普通视频站、综合电商、知乎/CSDN/百科。",
  science: "不要选视频站、新闻门户、CSDN/百科。",
  auto: "不要选普通电商、视频站、知乎/CSDN/百科。",
  finance: "不要选普通新闻门户（除非是财经垂直）、知乎/CSDN/百科。",
  home: "不要选普通电商、视频站、知乎/CSDN/百科。",
  job: "不要选 HR 软件、知乎/CSDN/百科。",
  gossip: "不要选普通综合新闻门户、视频站、知乎/CSDN/百科。",
  pet: "不要选普通电商、视频站、知乎/CSDN/百科。",
  other: ""
};

const SERP_HOSTS = new Set([
  "bing.com",
  "cn.bing.com",
  "baidu.com",
  "microsoft.com",
  "live.com",
  "office.com",
  "google.com",
  "duckduckgo.com",
  "sogou.com"
]);

const NON_OFFICIAL_HOSTS = [
  "baike.baidu.com",
  "zhihu.com",
  "csdn.net",
  "cnblogs.com",
  "jianshu.com",
  "163.com",
  "ifeng.com",
  "sina.com.cn",
  "sohu.com",
  "weibo.com",
  "douban.com",
  "zhuanlan.zhihu.com",
  "thepaper.cn",
  "36kr.com",
  "huxiu.com",
  "baidu.com"
];

function isLikelyNonOfficial(host) {
  for (const bad of NON_OFFICIAL_HOSTS) {
    if (host === bad || host.endsWith(`.${bad}`)) return true;
  }
  return false;
}

const BAD_PATH_RE = /\.(jpg|jpeg|png|gif|webp|svg|ico|pdf|zip|exe|mp4|mp3)$/i;
const MAX_CANDIDATES = 20;

function bingSearchUrl(query) {
  const u = new URL("https://cn.bing.com/search");
  u.searchParams.set("q", query);
  u.searchParams.set("setlang", "zh-Hans");
  return u.href;
}

function isSerpJunk(href) {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return true;
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (SERP_HOSTS.has(host)) return true;
    if (host.endsWith(".bing.com") || host.endsWith(".baidu.com")) return true;
    if (host.endsWith(".google.com")) return true;
    if (isPrivateOrLocalHost(href) || isBlockedHost(href)) return true;
    if (BAD_PATH_RE.test(u.pathname)) return true;
    return false;
  } catch {
    return true;
  }
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
}

function hostOf(href) {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function extractBingResults(html) {
  const out = [];
  const seen = new Set();
  const re =
    /<h2[^>]*>\s*<a[^>]+href="(https:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/h2>([\s\S]{0,8000}?)(?=<h2[^>]*>\s*<a[^>]+href="https:\/\/|<\/ol>|<\/main>)/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rawHref = m[1].replace(/&amp;/g, "&");
    if (isSerpJunk(rawHref)) continue;
    const title = stripTags(m[2]).trim();
    const tail = m[3] || "";
    const pMatch = tail.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = pMatch ? stripTags(pMatch[1]).trim() : "";
    if (seen.has(rawHref)) continue;
    seen.add(rawHref);
    out.push({ href: rawHref, title, snippet });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

/** 把候选按 host 去重，并剔除明显非官网站点。按"被搜到的次数"降序——主流站点更可能在多个查询里都出现。 */
function buildCandidates(rawCands) {
  const byHost = new Map();
  for (const c of rawCands) {
    if (!isBrowsableUrl(c.href)) continue;
    const host = hostOf(c.href);
    if (!host) continue;
    if (isLikelyNonOfficial(host)) continue;
    const prev = byHost.get(host);
    if (prev) {
      prev.count += 1;
    } else {
      byHost.set(host, { host, href: c.href, title: c.title, snippet: c.snippet, count: 1 });
    }
  }
  // 出现次数多的排前：iqiyi 在 3 个 query 里出现 → 排在只出现 1 次的 cztv 前面
  return [...byHost.values()].sort((a, b) => b.count - a.count);
}

async function llmPickThemeSite(theme, hint, contextTitle, candidates, excludeHosts, signal) {
  const avoid = THEME_AVOID[theme] || "";
  const sys = [
    "你是网站推荐裁判。",
    `用户当前在浏览${hint}，希望「换一换」到同类的另一个网站。`,
    "下面是 Bing 搜出来的几个候选 host（已按多次出现排序，靠前的更主流）。",
    "任务：从候选里挑出 1 个真正属于该主题、最主流、不在 excludeHosts 里的官方站。",
    '只输出严格 JSON：{"host":"www.example.com","title":"中文站名","blurb":"一句话说明"} 或 {"host":null}',
    "判定规则：",
    "- 必须严格属于该主题，跨主题宁可回 null",
    "- 优先选用户熟知的大站（这个主题的一线品牌）",
    avoid ? `- 主题边界硬约束：${avoid}` : "",
    "- 排除百科、知乎、CSDN、综合门户、新闻报道、应用市场、第三方下载站",
    "- 排除地方电视台、小众独立站、看起来像盗版/聚合的站",
    "- 跳过仿冒站/中间页",
    "- 排除 excludeHosts 列出的全部 host",
    "- title 用中文，限 20 字；blurb 限 50 字"
  ].filter(Boolean).join("\n");
  const user = {
    theme,
    themeHint: hint,
    contextTitle: contextTitle || "",
    excludeHosts: Array.isArray(excludeHosts) ? excludeHosts.slice(0, 50) : [],
    candidates: candidates.slice(0, 8)
  };
  const res = await callLlmJson({
    engine: "themes",
    signal,
    system: sys,
    user,
    timeoutMs: 8000,
    temperature: 0.5  // 多样性：每次「换一换」尽量给不同推荐
  });
  if (!res.ok) return null;
  const data = res.data || {};
  const host = typeof data.host === "string" ? data.host.trim().toLowerCase() : "";
  if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return null;
  if (!candidates.slice(0, 8).some((c) => c.host === host)) return null;
  const title = typeof data.title === "string" ? data.title.slice(0, 40) : "";
  const blurb = typeof data.blurb === "string" ? data.blurb.slice(0, 120) : "";
  return { host, title, blurb };
}

/**
 * @param {string} theme
 * @param {string[]} excludeHosts 已经见过、不希望再次出现的 host 列表
 * @param {string} [contextTitle] 当前 slide 标题，仅作 LLM 提示
 * @returns {Promise<{ ok: true, host: string, title: string, blurb: string, via: string } | { ok: false, reason: string }>}
 */
export async function recommendThemeSiteServer(theme, excludeHosts, contextTitle, signal, rankedCandidates) {
  if (!llmConfigured("themes")) return { ok: false, reason: "llm_not_configured" };
  const hint = THEME_HINT[theme] || "综合性网站";

  // 1) 并行多角度 Bing 搜：召回更多样的候选
  const ranked = rankedCandidates ?? await searchThemeCandidatesServer(theme, signal);
  if (ranked.length === 0) return { ok: false, reason: "no_results" };

  // 2) 规则过滤 + exclude
  const exSet = new Set((excludeHosts || []).map((h) => String(h).toLowerCase().replace(/^www\./, "")));
  const candidates = ranked.filter((c) => !exSet.has(c.host.replace(/^www\./, "")));
  if (candidates.length === 0) return { ok: false, reason: "no_candidates_after_filter" };

  // 3) LLM 裁判
  const pick = await llmPickThemeSite(theme, hint, contextTitle, candidates, [...exSet], signal);
  if (!pick) return { ok: false, reason: "no_recommendation" };
  if (exSet.has(pick.host.replace(/^www\./, ""))) return { ok: false, reason: "duplicate_host" };
  const title = pick.title || candidates.find((c) => c.host === pick.host)?.title || pick.host;
  const blurb = pick.blurb || candidates.find((c) => c.host === pick.host)?.snippet || `${title}（${hint}）`;
  return { ok: true, host: pick.host, title: title.slice(0, 40), blurb: blurb.slice(0, 120), via: "llm-search" };
}

/** 主题 → 多角度 Bing 搜（动态轮换新鲜度关键词，避免每次重复搜出陈旧榜单），供真爬兜底复用。 */
async function searchThemeSerpRaw(theme, signal) {
  const baseQueries = THEME_SEARCH_QUERIES[theme] || [`${THEME_HINT[theme] || theme} 推荐`];
  const year = new Date().getFullYear();
  const hint = THEME_HINT[theme] || theme;
  // 叠加一条带当下年份与“宝藏/实用/在线体验”的新鲜度查询，持续挖掘新锐站点
  const freshQuery = `${hint.split("（")[0]} 宝藏 实用 网站 ${year}`;
  const queries = [...baseQueries, freshQuery];
  const htmlSettled = await Promise.allSettled(
    queries.map((q) =>
      politeFetchText(bingSearchUrl(q), 0, {
        signal,
        timeoutMs: 8000,
        maxBodyBytes: 600_000,
        hostIntervalMs: 200,
        retries: 0
      })
    )
  );
  const out = [];
  for (const r of htmlSettled) {
    if (r.status === "fulfilled" && typeof r.value === "string") {
      out.push(...extractBingResults(r.value));
    }
  }
  return out;
}

/** 给真爬兜底用：返回该主题去重后的候选 {href,title,snippet}，按多查询出现次数排序。 */
export async function searchThemeCandidatesServer(theme, signal) {
  const raw = await searchThemeSerpRaw(theme, signal);
  return buildCandidates(raw);
}
