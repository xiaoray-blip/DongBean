/**
 * 「同主题换一换」最终兜底 + 实时主题池扩充：
 *   真去爬几个候选页面 → LLM 质检 + 主题归类 → 入池。
 *
 * 设计原则（按"宽进，质检把关"）：
 *  - **不要求主流**：小众但确实属于该主题、能打开、不是垃圾/危险站，就入池
 *  - **多个一起入池**：一次爬到多个合格站，全部 upsert，让池子快速变厚
 *  - **主题兜底**：LLM 没判主题时，对调用方明确指定 theme 的请求，强制按指定主题入池
 *  - **启发式补救**：LLM 完全调用失败时，用 host/title/meta 启发式判主题
 *  - **安全黑名单**：排除已知风险站（盗版、纯广告、登录墙）
 */

import { probeSite } from "./browseCrawler.mjs";
import { upsertSite } from "./store.mjs";
import { evaluateSite, hasCrawlEval } from "./llmCrawlEval.mjs";
import { hostKey } from "./cn-filter.mjs";
import { resolveModel } from "./modelRoutes.mjs";
import { usesWebMemory } from "./webMemory.mjs";
import { llmConfigured } from "./llmClient.mjs";
import { preScreenSiteLocally, scoreDiscoveryCandidate } from "./localSiteModel.mjs";
import { recommendThemeSiteServer, searchThemeCandidatesServer } from "./llmThemeRecommend.mjs";

const PROBE_CONCURRENCY = 4;
const PROBE_TIMEOUT_MS = 7000;
const PROBE_MAX_BODY = 400_000;
const MAX_PROBE = 16; // 之前 12；放宽一点

/** 已知风险 / 垃圾 host 黑名单（关键词匹配，遇到直接跳过）。
 *  这是"安全 net"——LLM 出问题时也兜得住。 */
const HOST_BLACKLIST_KW = [
  "porn", "sex", "xxx", "adult",
  "casino", "bet365", "gambling",
  "phishing", "malware",
  "tracking", "adserver"
];

function isBlacklistedHost(host) {
  const h = String(host || "").toLowerCase();
  return HOST_BLACKLIST_KW.some((kw) => h.includes(kw));
}

async function probeOne(href, signal) {
  try {
    const data = await probeSite(href, {
      signal,
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBodyBytes: PROBE_MAX_BODY,
      retries: 0
    });
    return { ok: true, href, ...data };
  } catch (e) {
    return { ok: false, href, error: e instanceof Error ? e.message : String(e) };
  }
}

async function probeAll(hrefs, signal) {
  const out = [];
  let i = 0;
  async function worker() {
    while (!signal?.aborted && i < hrefs.length) {
      const idx = i++;
      const r = await probeOne(hrefs[idx], signal);
      out[idx] = r;
    }
  }
  const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, hrefs.length) }, () => worker());
  await Promise.all(workers);
  return out;
}

/** 启发式：当 LLM 不可用时，靠 host + title + meta 字符串判主题 */
const HEURISTIC_KW = {
  video: ["视频", "影视", "电视剧", "电影", "综艺", "纪录片", "片库", "video", "movie", "tv"],
  anime: ["动漫", "番剧", "漫画", "动画", "二次元", "anime", "manga", "comic"],
  music: ["音乐", "电台", "播客", "歌单", "music", "fm", "radio", "podcast"],
  game: ["游戏", "手游", "网游", "电竞", "game", "gaming"],
  livestream: ["直播", "主播", "live", "streaming"],
  funny: ["搞笑", "段子", "表情", "鬼畜", "笑话", "funny", "meme"],
  dance: ["舞蹈", "宅舞", "街舞", "dance"],
  wallpaper: ["壁纸", "图库", "插画", "wallpaper", "image"],
  shop: ["商城", "购物", "shop", "store", "buy"],
  social: ["社交", "微博", "weibo", "social"],
  news: ["新闻", "资讯", "news", "report"],
  literature: ["小说", "网文", "novel", "literature", "fiction"],
  encyclopedia: ["百科", "词典", "wiki", "encyclopedia"],
  read: ["图书", "图书馆", "library", "archive", "museum"],
  travel: ["旅游", "旅行", "travel", "tourism"],
  food: ["美食", "菜谱", "食谱", "food", "recipe"],
  life: ["生活", "外卖", "快递", "life"],
  weather: ["天气", "气象", "weather"],
  map: ["地图", "导航", "map"],
  sports: ["体育", "赛事", "球队", "sports"],
  fitness: ["健身", "瑜伽", "fitness", "yoga"],
  health: ["健康", "医院", "医生", "health", "medical"],
  parent: ["育儿", "宝宝", "亲子", "parenting"],
  fashion: ["时尚", "穿搭", "潮流", "fashion"],
  beauty: ["美妆", "护肤", "美容", "beauty", "cosmetic"],
  learn: ["课程", "学习", "教育", "course", "learning"],
  dev: ["开发", "编程", "代码", "github", "developer", "dev"],
  tool: ["工具", "tool", "utility"],
  design: ["设计", "素材", "design"],
  photography: ["摄影", "相机", "photo", "camera"],
  science: ["科学", "科普", "science", "research"],
  auto: ["汽车", "新车", "auto", "car"],
  finance: ["股票", "基金", "理财", "财经", "finance", "stock"],
  home: ["房子", "租房", "装修", "house", "rent"],
  job: ["招聘", "求职", "job", "career"],
  gossip: ["明星", "八卦", "娱乐圈", "entertainment", "celebrity"],
  pet: ["宠物", "pet", "dog", "cat"]
};

function heuristicTheme(host, title, meta) {
  const blob = [
    host,
    title,
    meta?.description,
    meta?.keywords,
    meta?.ogTitle,
    meta?.ogDescription,
    meta?.ogSiteName,
    meta?.applicationName,
    meta?.h1
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const [theme, kws] of Object.entries(HEURISTIC_KW)) {
    let score = 0;
    for (const kw of kws) if (blob.includes(kw)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = theme;
    }
  }
  return bestScore >= 1 ? best : null;
}

/**
 * 真爬 + LLM 质检 + 宽进入池。
 *
 * @param {string} theme
 * @param {string[]} excludeHosts
 * @param {string} [contextTitle]
 * @returns {Promise<{ ok: true, host: string, title: string, blurb: string, via: string, added: number } | { ok: false, reason: string }>}
 */
export async function crawlAndEvaluateThemeSite(theme, excludeHosts, contextTitle, signal) {
  const exSet = new Set((excludeHosts || []).map((h) => String(h).toLowerCase().replace(/^www\./, "")));

  const config = resolveModel("crawler");
  if (config.usable && !config.crawlEvalEnabled) return { ok: false, reason: "crawl_eval_disabled" };
  const cands = await searchThemeCandidatesServer(theme, signal);
  console.log(`[crawl-eval] ${theme}: serp returned ${cands.length} candidates`);
  if (!cands.length) return { ok: false, reason: "no_search_results" };

  const seenHost = new Set();
  const filtered = [];
  for (const c of cands) {
    const host = hostKey(c.href);
    if (!host) continue;
    const k = host.replace(/^www\./, "");
    if (exSet.has(k) || seenHost.has(k)) continue;
    if (isBlacklistedHost(k)) {
      console.log(`[crawl-eval] ${theme}: blacklist skip ${k}`);
      continue;
    }
    seenHost.add(k);
    filtered.push({
      href: c.href,
      priority: scoreDiscoveryCandidate(c, [theme])
    });
  }
  filtered.sort((a, b) => b.priority - a.priority);
  const filteredHrefs = filtered.map((item) => item.href);
  const localTheme = usesWebMemory("themes");
  const localCrawler = usesWebMemory("crawler");
  const personal = localTheme || localCrawler;
  if (!localTheme && llmConfigured("themes") && filteredHrefs.length > 1 && !signal?.aborted) {
    const eligible = new Set(filteredHrefs);
    const pick = await recommendThemeSiteServer(theme, excludeHosts, contextTitle, signal, cands.filter((c) => eligible.has(c.href)));
    const index = pick.ok ? filteredHrefs.findIndex((href) => new URL(href).hostname === pick.host) : -1;
    if (index > 0) filteredHrefs.unshift(...filteredHrefs.splice(index, 1));
  }
  const targets = filteredHrefs.slice(0, MAX_PROBE);
  console.log(`[crawl-eval] ${theme}: ${targets.length} targets after exclude (exSet size=${exSet.size}, raw candidates=${filteredHrefs.length})`);
  if (!targets.length) return { ok: false, reason: "no_candidates_after_exclude" };

  const probes = await probeAll(targets, signal);
  signal?.throwIfAborted();
  const probed = probes.filter((p) => {
    if (!p.ok || p.frameRestricted || exSet.has(hostKey(p.href))) return false;
    const screen = preScreenSiteLocally({
      host: hostKey(p.href),
      href: p.href,
      title: p.title,
      bodyText: p.bodyText,
      meta: p.meta,
      loadMs: p.loadMs,
      frameRestricted: p.frameRestricted,
      hintTheme: theme
    });
    return screen.passPreScreen;
  });
  console.log(`[crawl-eval] ${theme}: ${probed.length}/${targets.length} probes ok`);
  if (!probed.length) return { ok: false, reason: probes.some((p) => p.frameRestricted) ? "embedding_restricted" : "all_probes_failed" };

  // LLM 质检（带 forceTheme 兜底）—— LLM 不可用就跳过这一步，全走启发式
  const llmAvailable = hasCrawlEval();
  async function check(probe) {
    const evaluation = llmAvailable ? await evaluateSite({
      href: probe.href, title: probe.title, bodyText: probe.bodyText,
      sampleLinks: probe.links, meta: probe.meta
    }, { signal }) : null;
    return { probe, evaluation };
  }
  // Native inference is single-flight. Bound the local shortlist to four
  // 12s evaluations so the 90s UI deadline also leaves time for discovery.
  const evals = localCrawler ? [] : await Promise.all(probed.map(check));
  if (localCrawler) {
    for (const probe of probed.slice(0, 4)) {
      signal?.throwIfAborted();
      evals.push(await check(probe));
    }
  }
  if (!personal) console.log(`[crawl-eval] ${theme}: evals`, evals.map((e) => ({
    host: hostKey(e.probe.href),
    title: e.probe.title?.slice(0, 30),
    themeId: e.evaluation?.themeId,
    qs: e.evaluation?.qualityScore,
    emb: e.evaluation?.embeddable,
    swp: e.evaluation?.suitableForSwipe
  })));

  // 宽进入池：
  //  - LLM 评估通过（themeId 匹配 + 质量分够 + 适合刷） → 直接入
  //  - LLM 评估失败但启发式判到该主题 → 用启发式兜底信息入池（qs=0.5 中性，emb=true）
  //  - 黑名单 host 永远不入
  const inserted = [];
  for (const { probe, evaluation } of evals) {
    signal?.throwIfAborted();
    const host = hostKey(probe.href);
    if (!host || isBlacklistedHost(host)) continue;
    if (exSet.has(host.replace(/^www\./, ""))) continue;

    let pickedTheme = null;
    let pickedQs = null;
    let pickedEmb = null;
    let pickedBlurb = null;
    let pickedLang = null;
    let source = null;

    if (evaluation) {
      const themeOk = evaluation.themeId === theme;
      const qsOk = !(typeof evaluation.qualityScore === "number" && evaluation.qualityScore < config.qualityMin);
      const swpOk = evaluation.suitableForSwipe !== false;
      if (themeOk && qsOk && swpOk && evaluation.embeddable !== false) {
        pickedTheme = evaluation.themeId;
        pickedQs = evaluation.qualityScore ?? 0.55;
        pickedEmb = evaluation.embeddable !== false;
        pickedBlurb = evaluation.blurb;
        pickedLang = evaluation.lang;
        source = "crawl-eval-llm";
      }
    }

    // LLM 没给出可用评估 → 本地小模型 + 启发式兜底
    if (!evaluation && !llmAvailable) {
      const localEval = preScreenSiteLocally({
        host,
        href: probe.href,
        title: probe.title,
        bodyText: probe.bodyText,
        meta: probe.meta,
        loadMs: probe.loadMs,
        frameRestricted: probe.frameRestricted,
        hintTheme: theme
      });
      const guessed = heuristicTheme(host, probe.title, probe.meta) || (localEval.themeConfidence >= 0.14 ? localEval.themeId : null);
      if (guessed === theme && localEval.passPreScreen) {
        pickedTheme = theme;
        pickedQs = Math.max(0.45, localEval.qualityScore);
        pickedEmb = undefined;
        pickedBlurb = (probe.meta?.description || probe.title || "").slice(0, 60) || undefined;
        source = "crawl-eval-local-model";
        console.log(`[crawl-eval] ${theme}: local model accept ${host} (title="${probe.title?.slice(0, 30)}")`);
      }
    }

    if (!pickedTheme) continue;

    // Never publish a local selection or its generated blurb to /browse/sites.
    if (personal) {
      const blurb = (probe.meta?.description || probe.title || "").slice(0, 60);
      inserted.push({ host, title: probe.title, href: probe.href, blurb, source, added: false });
      exSet.add(host);
      continue;
    }

    try {
      const stored = upsertSite({
        href: probe.href,
        title: probe.title || host,
        blurb: pickedBlurb,
        themeId: pickedTheme,
        qualityScore: pickedQs,
        embeddable: pickedEmb,
        lang: pickedLang,
        source,
        performance: { loadMs: probe.loadMs, ok: true }
      });
      if (stored.site && stored.site.themeId === theme && stored.site.embeddable !== false) {
        inserted.push({ host, title: probe.title, href: probe.href, blurb: pickedBlurb, source, added: stored.added });
        exSet.add(host);
      }
    } catch (e) {
      console.warn(`[crawl-eval] ${theme}: upsert failed ${host}: ${e?.message || e}`);
    }
  }

  if (!personal) console.log(`[crawl-eval] ${theme}: inserted ${inserted.length} sites into pool`);
  if (inserted.length === 0) {
    return { ok: false, reason: "no_eligible_after_eval" };
  }

  // Rank only after all network activity. A local preference cannot determine
  // what gets searched, contacted or sent to an external evaluator.
  let first = inserted[0];
  if (localTheme && inserted.length > 1 && resolveModel("themes").builtin) {
    signal?.throwIfAborted();
    const allowed = new Set(inserted.map(row => row.host));
    const pick = await recommendThemeSiteServer(theme, excludeHosts, contextTitle, signal,
      cands.filter(row => allowed.has(hostKey(row.href))));
    if (pick.ok) first = inserted.find(row => row.host === hostKey("https://" + pick.host)) ?? first;
  }
  return {
    ok: true,
    host: first.host,
    href: first.href,
    title: first.title || first.host,
    blurb: first.blurb || `${first.title || first.host}（${theme}）`,
    via: first.source,
    added: inserted.filter((site) => site.added).length
  };
}
