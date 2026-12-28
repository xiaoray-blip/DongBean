/**
 * 「官网直达」服务端解析器：搜索 + 规则 + LLM 裁判。
 *
 * 流程：
 *   1) Bing 搜「<query> 官网」→ 抽出前 N 个结果 host
 *   2) 规则打分：host 含查询拼音/英文、首页路径(/、/index)、查询字在标题里、首条
 *      → 单一明显赢家直接返回
 *   3) 多个候选打平时 → 让 LLM 做选择题：从候选 host 列表里挑哪个是 <query> 的官方主站
 *   4) 都不行 → not_official
 *
 * 不依赖 LLM 记忆，绕开模型对新晋产品域名记不准的硬伤。
 */

import { URL } from "node:url";
import { hostKey, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { isBrowsableUrl, politeFetchText } from "./browseCrawler.mjs";
import { callLlmJson, llmConfigured } from "./llmClient.mjs";
import { usesWebMemory } from "./webMemory.mjs";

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

const BAD_PATH_RE = /\.(jpg|jpeg|png|gif|webp|svg|ico|pdf|zip|exe|mp4|mp3)$/i;
const MAX_CANDIDATES = 8;

function bingSearchUrl(query) {
  const u = new URL("https://cn.bing.com/search");
  u.searchParams.set("q", `${query} 官网`);
  u.searchParams.set("setlang", "zh-Hans");
  u.searchParams.set("ensearch", "0");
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

/**
 * 从 Bing 结果页 HTML 抽出每个结果块的 { href, title, snippet }。
 *
 * Bing PC HTML 结构骨架（多年稳定）：
 *   <li class="b_algo" ...>
 *     ...favicon、tpcn...
 *     <h2 class=""><a href="https://官网/path" ...>标题(可能含 <strong>)</a></h2>
 *     <div class="b_caption"><p>摘要文本</p></div>
 *   </li>
 *
 * 抽取策略（不依赖 split，避免跨块匹配）：
 *  全局正则一次性匹配 `<h2 ...><a ... href="https://..." ...>标题</a></h2>` 配 `<div class="b_caption"><p>摘要</p>`
 *  ——这种组合 99% 只出现在 b_algo 里。
 */
function extractBingResults(html) {
  const out = [];
  const seen = new Set();
  // h2 后允许任意内容（可能有多层 a/strong），但必须出现 b_caption 在它之后；
  // 不要求 b_caption 紧跟，因为中间常有 b_tpcn 等。允许 b_caption 在 8000 字符内出现。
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

function isHomepagePath(href) {
  try {
    const u = new URL(href);
    const p = u.pathname.replace(/\/+$/, "").toLowerCase();
    return p === "" || p === "/" || p === "/index.html" || p === "/index" || p === "/home" || p === "/zh" || p === "/cn";
  } catch {
    return false;
  }
}

/**
 * 一个候选 host 对 query 的"像官网"打分。越高越像。
 *
 * 强信号：
 *   +6 路径是首页
 *   +5 是结果列表第 1 条
 *   +4 host 不含 baike/zhihu/cnblogs 等知名"非官网"前缀
 *   +3 标题含 "官网"/"官方"
 *   +3 host 的二级域名片段是 query 的拼音/英文别名（粗略：query 字符级 hint）
 */
const NON_OFFICIAL_HOSTS = [
  "baike.baidu.com",
  "wiki",
  "zhihu.com",
  "csdn.net",
  "cnblogs.com",
  "jianshu.com",
  "juejin.cn",
  "163.com",
  "ifeng.com",
  "sina.com.cn",
  "sohu.com",
  "qq.com",         // 通用门户（v.qq.com 这样的子域不在此列）
  "weibo.com",
  "douban.com",
  "zhuanlan.zhihu.com",
  "thepaper.cn",
  "36kr.com",
  "huxiu.com",
  "baidu.com"        // 百度首页本身搜很多东西都会出现
];

function isLikelyNonOfficial(host) {
  for (const bad of NON_OFFICIAL_HOSTS) {
    if (host === bad || host.endsWith(`.${bad}`)) return true;
  }
  return false;
}

function scoreCandidate(cand, query, index) {
  let s = 0;
  const host = hostOf(cand.href);
  if (!host) return -1;
  // 首页路径（强信号——官方主页几乎总在 / 上）
  if (isHomepagePath(cand.href)) s += 5;
  // 排名靠前（弱信号——Bing 首条经常是百科/导航站，不再给那么高）
  if (index === 0) s += 2;
  else if (index === 1) s += 1;
  // 非"百度百科/知乎/csdn"等明显非官网类
  if (!isLikelyNonOfficial(host)) s += 2;
  else s -= 6;
  // 标题/snippet 含"官网"（强信号）
  const text = `${cand.title} ${cand.snippet}`.toLowerCase();
  if (text.includes("官网") || text.includes("官方网站") || text.includes("official")) s += 4;
  // host 的二级 label 与 query 高度匹配（强信号——是核心去伪判据）
  // 例：query="豆包" host="www.doubao.com"，label "doubao" 长 6，被 query 子串"包"含不上，
  //     但反过来 query 的英文别名/拼音常落在 label 上。所以双向都试：
  //   - query 是否包含 host 的某个 label（已有逻辑）
  //   - host 的 label 是否包含 query（短 query 适用）
  const qLower = query.trim().toLowerCase();
  const labels = host.replace(/^www\./, "").split(".");
  for (const label of labels.slice(0, -1)) {
    if (!label || label.length < 3) continue;
    if (qLower.includes(label)) { s += 4; break; }
    if (label.includes(qLower) && qLower.length >= 3) { s += 4; break; }
  }
  // query 是中文短词时，host label 必须很短（如 b 站、知乎），否则规则置信度低 —— 留给 LLM
  // 这里不给负分，但也不奖励：让 LLM 兜底
  return s;
}

/** 对同 host 多结果只留最高分那条 */
function dedupeByHost(cands) {
  const map = new Map();
  for (const c of cands) {
    const host = hostOf(c.href);
    if (!host) continue;
    const prev = map.get(host);
    if (!prev || c._score > prev._score) map.set(host, c);
  }
  return [...map.values()];
}

/**
 * @param {string} query
 * @returns {Promise<{ ok: true, host: string, title: string, blurb: string, via: string } | { ok: false, reason: string }>}
 */
export async function resolveOfficialSiteServer(query, { signal } = {}) {
  const q = query.trim();
  if (!q) return { ok: false, reason: "empty_query" };

  // 1) Bing 搜
  let html = "";
  try {
    html = await politeFetchText(bingSearchUrl(q), 0, {
      signal,
      timeoutMs: 8000,
      maxBodyBytes: 600_000,
      hostIntervalMs: 200,
      retries: 1
    });
  } catch {
    return { ok: false, reason: "search_failed" };
  }
  const rawCands = extractBingResults(html);
  if (rawCands.length === 0) return { ok: false, reason: "no_results" };

  // 2) 规则打分
  const scored = rawCands
    .filter((c) => isBrowsableUrl(c.href))
    .map((c, i) => ({ ...c, _score: scoreCandidate(c, q, i) }));
  const deduped = dedupeByHost(scored).sort((a, b) => b._score - a._score);
  if (deduped.length === 0) return { ok: false, reason: "no_candidates" };

  // 规则只做"明显非官网"过滤（百科/CSDN/新闻），剩下候选交给 LLM 裁判。
  // 不再用规则单独打高分定胜负——规则太容易被 "doubao-srf.com.cn"
  // 这类仿冒站、或含 "官网" 二字的导航站骗到。
  const filtered = deduped.filter((c) => !isLikelyNonOfficial(hostOf(c.href)));
  const finalCands = filtered.length > 0 ? filtered : deduped;

  // 3) LLM 裁判（必须有 LLM；否则只能在剩下候选里挑首条作为兜底）
  if (llmConfigured("official")) {
    const choice = await llmPickOfficial(q, finalCands.slice(0, 6), signal);
    if (choice) {
      const winner = finalCands.find((c) => hostOf(c.href) === choice);
      if (winner) return finalize(winner, q, "llm");
      // LLM 选了候选外的 host（极少见，多为模型对域名很有把握时的修正）
      if (!usesWebMemory("official") && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(choice)) {
        return {
          ok: true,
          host: choice,
          title: q.slice(0, 40),
          blurb: `${q} 官方网站。`,
          via: "llm-novel"
        };
      }
    }
    // LLM 明确说 host:null —— 这个查询不是站名，相信它
    return { ok: false, reason: "not_official" };
  }

  // 4) 无 LLM 配置：规则单独决断（保守，只接受高置信度）
  const top = finalCands[0];
  if (top && top._score >= 11) return finalize(top, q, "rule-only");
  return { ok: false, reason: "uncertain" };
}

function finalize(cand, query, via) {
  const host = hostOf(cand.href).replace(/^www\./, "").length > 0 ? hostOf(cand.href) : "";
  if (!host) return { ok: false, reason: "bad_host" };
  // title 优先用搜索结果标题，去掉"_xxx官网"之类尾巴；过长截断
  let title = (cand.title || query).replace(/\s*[-_|·][^-_|·]{0,30}$/g, "").trim();
  if (!title) title = query;
  title = title.slice(0, 40);
  const blurb = (cand.snippet || `${title} 官方网站。`).slice(0, 120);
  return { ok: true, host, title, blurb, via };
}

async function llmPickOfficial(query, cands, signal) {
  const sys = [
    "你是网站官方域名裁判。",
    "用户给你：一个用户搜索查询 + Bing 搜出来的几个候选 host。",
    "你的任务：判断这些候选里哪一个是该查询对应的【官方主站】。",
    '只输出严格 JSON：{"host":"www.example.com"} 或 {"host":null}',
    "判定规则：",
    "- 查询不是某个具体网站/产品的名字时（例如「今天天气」「python 装饰器」「怎么减肥」），返回 {\"host\":null}。",
    "- 查询确实是某个网站/产品/服务名时，从候选里挑出真正的官方主站。",
    "- 警惕仿冒站：含 -srf、-china、-app、-cn 等无关后缀的 host，或者品牌名后接城市名/输入法/下载站，几乎都不是官方主站。",
    "- 官方主站通常域名简洁（doubao.com 而非 doubao-xx.com）、品牌名是核心二级 label、主页路径为 /。",
    "- 排除百科、知乎、CSDN、新闻报道、应用市场、第三方下载站。",
    "- 如果候选都不像官方主站、但你凭常识知道官方域名，可以给出（例如查询是 ChatGPT 而候选里没 chatgpt.com，你可以回 {\"host\":\"chatgpt.com\"}）。",
    "示例：",
    '查询「豆包」候选 [doubao.com, doubao-srf.com.cn, zhidao.baidu.com] → {"host":"www.doubao.com"}',
    '查询「今天天气」候选 [weather.com.cn, rili.com.cn] → {"host":null}',
    '查询「魔搭社区」候选 [modelscope.cn, mota-china.com] → {"host":"www.modelscope.cn"}'
  ].join("\n");
  const user = {
    query,
    candidates: cands.map((c) => ({
      host: hostOf(c.href),
      title: c.title.slice(0, 80),
      snippet: c.snippet.slice(0, 120)
    }))
  };
  const res = await callLlmJson({
    engine: "official",
    signal,
    system: sys,
    user,
    timeoutMs: 8000,
    temperature: 0.1
  });
  if (!res.ok) return null;
  const host = res.data?.host;
  if (typeof host !== "string" || !host) return null;
  return host.trim().toLowerCase().replace(/^www\./, "") === "" ? null : host.trim().toLowerCase();
}
