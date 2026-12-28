#!/usr/bin/env node
/**
 * 审计 src/lib/homeBrowseSitePoolData.ts 里所有 seed 的主题分配是否准确。
 *
 * 流程：
 *  1. 解析池数据，提取每条 { id, title, href, theme }
 *  2. fetch 每个 href，抽取 title / meta(description/keywords) / og:* / h1
 *  3. 对所有主题用关键词字典打分，找出"最像哪个主题"
 *  4. 标记可疑项：
 *      - 分配主题分数为 0
 *      - 其他主题分数显著高于分配主题（差 ≥ 3）
 *
 * 用法：
 *   node scripts/audit-pool-themes.mjs > audit-report.txt
 *   node scripts/audit-pool-themes.mjs --only suspect    # 只打印可疑项
 *   node scripts/audit-pool-themes.mjs --theme video     # 只审某主题
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POOL_FILE = path.join(ROOT, "src/lib/homeBrowseSitePoolData.ts");
const CONC = 8;
const TIMEOUT_MS = 8000;
const MAX_BODY = 400_000;

const args = process.argv.slice(2);
const onlyTheme = args.includes("--theme") ? args[args.indexOf("--theme") + 1] : null;
const onlySuspect = args.includes("--only") && args[args.indexOf("--only") + 1] === "suspect";

// —— 解析 seed
const src = fs.readFileSync(POOL_FILE, "utf8");
const RE_SEED = /\{\s*id:\s*"([^"]+)",\s*title:\s*"([^"]+)",\s*href:\s*"([^"]+)"[^}]*?theme:\s*"([^"]+)"/g;
const entries = [];
let m;
while ((m = RE_SEED.exec(src)) !== null) {
  const e = { id: m[1], title: m[2], href: m[3], theme: m[4] };
  if (onlyTheme && e.theme !== onlyTheme) continue;
  entries.push(e);
}

// —— 主题关键词字典（每个主题的强信号词）
const THEME_KW = {
  video: ["视频","影视","电视剧","电影","综艺","纪录片","院线","短视频","片库","节目","剧集","看片"],
  anime: ["动漫","番剧","漫画","动画","二次元","追番","cosplay","声优","手办","萌娘","绘师","插画","pixiv","p站","本子","乙女","漫画站"],
  music: ["音乐","电台","播客","曲库","fm","歌单","专辑","有声","音频","听歌","听书","广播","唱片"],
  ai: ["大模型","ai助手","智能对话","chatgpt","claude","豆包","kimi","通义","文心","gpt","llm","人工智能","ai搜索","ai写作"],
  game: ["游戏","手游","网游","主机","攻略","开黑","英雄联盟","王者","原神","崩坏","电竞","steam","游民","单机","氪金"],
  dance: ["跳舞","宅舞","街舞","爵士舞","kpop","舞蹈","舞团","翻跳","舞见"],
  funny: ["搞笑","沙雕","鬼畜","段子","表情包","斗图","笑话","爆笑","奇葩","整活","玩梗","梗图","糗事"],
  livestream: ["直播间","主播","秀场","pk","连麦","开播","斗鱼","虎牙","yy直播","陪玩","榜一","刷礼物","直播平台"],
  wallpaper: ["壁纸","桌面","锁屏","高清图","插画","绘画","原创插画","手绘","图集","写真","妹子图","美女图","图片站","高清美图","摄影图","图库"],
  shop: ["购物","商城","商品","网购","优惠","促销","秒杀","拼团","二手","海淘","种草","店铺","下单","购买"],
  social: ["微博","朋友圈","热搜","社交","论坛","贴吧","社区","圈子"],
  news: ["新闻","资讯","日报","央视","新华","观察","时政","国际新闻","要闻","头条","报道","环球"],
  literature: ["小说","网文","连载","玄幻","言情","穿越","架空","起点","晋江","纵横","章节","作者","言情小说"],
  encyclopedia: ["百科","词典","条目","释义","查词","wiki","字典","翻译","在线词典","查字"],
  read: ["图书","藏书","古籍","博物馆","展览","文化馆","图书馆","期刊","乐谱","档案馆","文物","古典","典藏","非遗"],
  travel: ["旅行","旅游","攻略","景点","酒店","订票","自驾","出境游","机票","酒店预订","旅行社"],
  food: ["美食","菜谱","食谱","烹饪","餐厅","外卖","做饭","烘焙","下厨","食材","吃货","饭店"],
  life: ["外卖","打车","网约车","搬家","生活服务","缴费","快递","本地生活","物流","社保","医保","快递查询","电话","通讯"],
  weather: ["天气","预报","气温","降雨","空气质量","台风","霾","pm2.5","气象","风场"],
  map: ["地图","导航","路线","公交","地铁","出行规划","路况"],
  sports: ["体育","赛事","比赛","球队","联赛","比分","奥运","世界杯","足球","篮球","排球","网球"],
  fitness: ["健身","跑步","瑜伽","马拉松","训练","减脂","增肌","塑形","私教","hiit","体能","健美"],
  health: ["医院","医生","挂号","疾病","症状","用药","体检","疫苗","医保","医疗","健康","药品","在线问诊","诊所"],
  parent: ["育儿","宝宝","孕期","早教","辅食","奶粉","婴幼儿","亲子","学龄前","胎教","妈妈","幼儿"],
  fashion: ["时尚","穿搭","潮流","秀场","奢侈品","品牌","搭配","高定","时装","流行"],
  beauty: ["美妆","护肤","化妆","彩妆","口红","面膜","香水","护发","美容","美妆品牌"],
  learn: ["课程","学习","教育","mooc","学堂","刷题","考研","考公","考试","培训","在线学习","网课","公开课","课表","导师"],
  dev: ["开发","编程","代码","文档","api","框架","前端","后端","devops","数据库","容器","内核","开源","网络安全","漏洞","技术社区","技术博客","github","gitee","程序员"],
  tool: ["工具","调试","压缩","pdf","兼容","编辑","转换","去水印","在线工具","格式化","计算器"],
  design: ["设计","素材","图库","花瓣","站酷","配色","图标","ui","交互","设计师","创意","设计灵感"],
  photography: ["摄影","相机","镜头","后期","风光","人像","纪实","约拍","摄影师","摄影作品","摄影社区"],
  science: ["科学","科普","航天","地质","海洋","论文","arxiv","nature","学术","研究","科研","太空"],
  auto: ["汽车","新车","二手车","车型","车评","试驾","养车","买车","改装","车主","越野","汽车之家","汽车网","车展"],
  finance: ["股票","基金","理财","证券","大盘","港股","美股","期货","投资","私募","公募","债券","财经","金融","金价","外汇","宏观","央行","加息","降息","涨停","跌停","etf","沪深","创业板","炒股","行情"],
  home: ["房子","租房","二手房","新房","装修","户型","楼盘","家居","建材","房价","首付","房贷","找房","买房"],
  job: ["招聘","求职","简历","面试","岗位","猎头","薪资","职场","内推","hr","社招","校招","求职者"],
  gossip: ["明星","八卦","绯闻","娱乐圈","偶像","爱豆","综艺","追星","艺人","娱乐","花边"],
  pet: ["宠物","狗","猫","铲屎官","喵","汪","宠物医院","养宠","猫粮","狗粮","宠物用品"]
};

// —— 抓页面（限大小 + 限时长）
async function fetchSignals(href) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(href, {
      signal: ctl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9"
      }
    });
    clearTimeout(timer);
    if (!r.ok) return { error: `http_${r.status}` };
    const reader = r.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total > MAX_BODY) break;
    }
    try { await reader.cancel(); } catch {}
    // 简单按 UTF-8 解码；非 UTF-8（如 GBK）会有部分乱码，但 meta 部分通常仍可识别
    const html = Buffer.concat(chunks).toString("utf8");
    // 检测 charset，如果不是 utf-8 就重新解
    const cm = html.slice(0, 4096).match(/charset=["']?([\w-]+)/i);
    const charset = cm ? cm[1].toLowerCase() : "utf-8";
    let final = html;
    if (charset !== "utf-8" && charset !== "utf8") {
      try {
        final = new TextDecoder(charset === "gb2312" ? "gbk" : charset, { fatal: false }).decode(Buffer.concat(chunks));
      } catch { /* keep utf8 */ }
    }
    return extractSignals(final);
  } catch (e) {
    clearTimeout(timer);
    return { error: e.name === "AbortError" ? "timeout" : (e.message || "err").slice(0, 60) };
  }
}

function grab(html, re) {
  const m = String(html || "").match(re);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function extractSignals(html) {
  const stripTags = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return {
    title: stripTags(grab(html, /<title[^>]*>([\s\S]*?)<\/title>/i)),
    description:
      grab(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      grab(html, /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i),
    keywords:
      grab(html, /<meta[^>]+name=["']keywords["'][^>]+content=["']([^"']+)["']/i) ||
      grab(html, /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']keywords["']/i),
    ogTitle: grab(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i),
    ogDesc: grab(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i),
    ogSiteName: grab(html, /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i),
    h1: grab(html, /<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i).replace(/<[^>]+>/g, " ").trim()
  };
}

function scoreText(text, kws) {
  const t = String(text || "").toLowerCase();
  let s = 0;
  for (const kw of kws) if (t.includes(kw)) s += 1;
  return s;
}

function bestTheme(signals) {
  const blob = [
    signals.title,
    signals.description,
    signals.keywords,
    signals.ogTitle,
    signals.ogDesc,
    signals.ogSiteName,
    signals.h1
  ]
    .filter(Boolean)
    .join(" ");
  const scores = {};
  for (const [theme, kws] of Object.entries(THEME_KW)) {
    scores[theme] = scoreText(blob, kws);
  }
  const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  return { top: sorted.slice(0, 3), scores };
}

// —— Concurrency-limited worker pool
const queue = [...entries];
const results = [];
let processed = 0;

async function worker() {
  while (queue.length) {
    const e = queue.shift();
    const sig = await fetchSignals(e.href);
    if (sig.error) {
      results.push({ ...e, error: sig.error });
    } else {
      const b = bestTheme(sig);
      const assignedScore = b.scores[e.theme] ?? 0;
      const top1 = b.top[0];
      // 可疑判定：
      //   - 信号完全没拿到（title 空），无法判定 → suspect="no_signals"
      //   - 分配主题得 0 分 → suspect="zero"
      //   - 另一主题得分显著高于分配主题（差 ≥ 3 且至少有 1 分） → suspect="dominated_by"
      let suspect = null;
      if (!sig.title && !sig.description && !sig.keywords && !sig.ogTitle) suspect = "no_signals";
      else if (assignedScore === 0 && top1 && top1[1] >= 1) suspect = `dominated_by:${top1[0]}(${top1[1]})`;
      else if (assignedScore === 0) suspect = "zero";
      else if (top1 && top1[0] !== e.theme && top1[1] - assignedScore >= 3) suspect = `dominated_by:${top1[0]}(${top1[1]}vs${assignedScore})`;
      results.push({ ...e, signals: sig, assignedScore, topThemes: b.top, suspect });
    }
    processed++;
    if (processed % 25 === 0) console.error(`[audit] ${processed}/${entries.length}`);
  }
}

console.error(`[audit] starting, ${entries.length} seeds, concurrency=${CONC}, timeout=${TIMEOUT_MS}ms`);
const t0 = Date.now();
await Promise.all(Array.from({ length: CONC }, () => worker()));
console.error(`[audit] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// —— 报告
const suspects = results.filter((r) => r.suspect && !r.error);
const errors = results.filter((r) => r.error);
const ok = results.filter((r) => !r.suspect && !r.error);

if (!onlySuspect) {
  console.log("\n=== ALL SEEDS BY THEME ===\n");
  const byTheme = {};
  for (const r of results) (byTheme[r.theme] ||= []).push(r);
  for (const [theme, list] of Object.entries(byTheme).sort()) {
    const susInTheme = list.filter((r) => r.suspect).length;
    const errInTheme = list.filter((r) => r.error).length;
    console.log(`  ${theme}: ${list.length} total, ${susInTheme} suspect, ${errInTheme} error`);
  }
}

console.log(`\n=== SUSPECT MISMATCHES (${suspects.length}) ===\n`);
// 按"严重程度"排序：dominated_by 优先于 zero 优先于 no_signals
suspects.sort((a, b) => {
  const w = (r) => (r.suspect.startsWith("dominated_by") ? 3 : r.suspect === "zero" ? 2 : 1);
  return w(b) - w(a);
});
for (const r of suspects) {
  console.log(`[${r.theme}] ${r.title}`);
  console.log(`  ${r.href}`);
  console.log(`  → ${r.suspect}`);
  console.log(`     top: ${r.topThemes.map(([t, s]) => `${t}=${s}`).join(", ")}`);
  if (r.signals.title) console.log(`     page-title: ${r.signals.title.slice(0, 100)}`);
  if (r.signals.description) console.log(`     description: ${r.signals.description.slice(0, 120)}`);
  if (r.signals.keywords) console.log(`     keywords: ${r.signals.keywords.slice(0, 100)}`);
  if (r.signals.ogSiteName) console.log(`     og:site_name: ${r.signals.ogSiteName.slice(0, 60)}`);
  console.log();
}

console.log(`\n=== ERRORS (${errors.length}) ===\n`);
for (const r of errors) {
  console.log(`[${r.theme}] ${r.title}  (${r.href})  -- ${r.error}`);
}

console.log(`\n=== SUMMARY ===`);
console.log(`Total seeds: ${entries.length}`);
console.log(`OK: ${ok.length}`);
console.log(`Suspect: ${suspects.length}`);
console.log(`Errors: ${errors.length}`);
console.log(`Elapsed: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
