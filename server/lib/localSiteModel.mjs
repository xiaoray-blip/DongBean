/**
 * 服务端预载轻量本地小模型（零延迟网页预筛、主题语义分类与爬虫前沿优先级打分）
 *
 * 与前端 `src/lib/localSmallModel.ts` 采用同一套 128 维双语特征哈希语义空间：
 * - 在模块加载时即完成 39 类主题原型向量预热（< 5ms）
 * - 为爬虫提供 URL 前沿优先级打分（避免盲目 BFS 乱爬无关外链）
 * - 为探测到的网页做本地质量/登录墙/空壳/主题置信度预检，提前筛掉明显劣质页，省大模型配额、提入池命中率
 */

export const STATIC_QUALITY_CAP = 0.86;
const EMBED_DIM = 256;
const STOP_TOKENS = new Set([
  "com", "cn", "net", "org", "io", "co", "gov", "edu", "www", "http", "https", "html", "htm", "php", "index", "home", "page", "site", "web"
]);

const THEME_PROTOTYPES = {
  video: "视频 影视 电视剧 电影 纪录片 综艺 弹幕 短视频 长视频 追剧 bilibili youtube iqiyi movie video cinema",
  anime: "动漫 番剧 漫画 动画 二次元 追番 轻小说 画师 插画 anime manga comic bangumi pixiv acg",
  music: "音乐 听歌 歌单 专辑 电台 播客 有声书 旋律 乐评 music audio radio podcast spotify fm",
  ai: "人工智能 大模型 对话 助手 生成 提示词 智能体 ai llm gpt claude gemini deepseek agent prompt",
  game: "游戏 手游 网游 主机 电竞 攻略 蒸汽 开黑 副本 game gaming steam esports walkthrough",
  dance: "舞蹈 街舞 宅舞 爵士舞 翻跳 编舞 舞团 dance choreography kpop hiphop",
  funny: "搞笑 段子 沙雕 鬼畜 表情包 吐槽 幽默 笑话 梗图 funny meme humor comedy joke",
  livestream: "直播 秀场 主播 弹幕 连麦 实时 赛事直播 livestream streaming twitch live",
  wallpaper: "壁纸 高清 桌面 锁屏 插画 美图 4K 视觉 wallpaper background illustration art",
  shop: "购物 商城 电商 优惠 折扣 测评 好物 种草 榜单 shop store ecommerce deal review",
  social: "社交 社区 讨论 热点 话题 问答 动态 分享 帖子 social community forum discussion thread",
  news: "新闻 资讯 时政 要闻 头条 深度报道 快讯 国际 财经新闻 news headlines journalism report",
  literature: "小说 网文 连载 文学 散文 诗歌 书评 原创阅读 novel fiction literature story book",
  encyclopedia: "百科 词典 词条 释义 历史 地理 知识库 参考 wiki encyclopedia dictionary reference",
  read: "阅读 图书馆 博物馆 档案 古籍 期刊 深度长文 专栏 library museum archive journal essay",
  travel: "旅游 旅行 攻略 景点 酒店 机票 游记 自驾 目的地 travel trip guide hotel flight destination",
  food: "美食 菜谱 食谱 烹饪 烘焙 餐厅 探店 咖啡 茶饮 food recipe cooking restaurant cuisine",
  life: "生活 本地服务 外卖 快递 出行 实用 便民 日常 life local utility delivery service",
  weather: "天气 预报 气温 降雨 空气质量 台风 气象 雷达 weather forecast climate temperature",
  map: "地图 导航 路线 公交 地铁 街景 地理 坐标 map navigation route transit geography",
  sports: "体育 赛事 足球 篮球 比分 联赛 球队 奥运 竞技 sports football basketball nba match score",
  fitness: "健身 运动 跑步 瑜伽 力量训练 减脂 增肌 拉伸 fitness workout running yoga training",
  health: "健康 医疗 医生 科普 营养 睡眠 心理 养生 体检 health medical wellness nutrition clinic",
  parent: "育儿 亲子 宝宝 早教 教育 家庭 成长 辅食 parenting family baby kids education",
  fashion: "时尚 穿搭 潮流 搭配 秀场 品牌 风格 服饰 fashion style outfit trend apparel",
  beauty: "美妆 护肤 彩妆 成分 护发 香水 评测 妆容 beauty skincare makeup cosmetics",
  learn: "学习 课程 教程 教育 公开课 刷题 外语 技能 知识 learn course mooc tutorial study academy",
  dev: "编程 开发 代码 开源 框架 算法 前端 后端 架构 文档 github developer coding software engineering api",
  tool: "在线工具 效率 转换 压缩 绘图 格式化 正则 计算器 tool utility converter editor online",
  design: "设计 视觉 排版 配色 图标 交互 灵感 作品集 素材 design ui ux figma typography portfolio",
  photography: "摄影 相机 镜头 后期 修图 风光 人像 构图 胶片 photography camera lens photo raw",
  science: "科学 科普 科研 论文 物理 天文 生物 航天 技术前沿 science research physics space biology paper",
  auto: "汽车 新能源 车型 试驾 评测 驾驶 改装 智驾 auto car ev vehicle review driving",
  finance: "财经 理财 股票 基金 投资 市场 宏观 研报 财报 finance stock market investing economy",
  home: "家居 装修 房产 户型 收纳 软装 租房 建筑 home interior decor architecture housing",
  job: "招聘 求职 职场 简历 面试 薪资 行业 职业发展 job career hiring resume interview",
  gossip: "娱乐 明星 影视八卦 综艺 热度 艺人 现场 entertainment celebrity showbiz pop",
  pet: "宠物 猫咪 狗狗 萌宠 养宠 行为 用品 动物 pet cat dog animal care"
};

const LOGIN_WALL_RE =
  /(请先登录|扫码登录|账号密码登录|验证你是人类|人机验证|access denied|just a moment|cloudflare|enable javascript and cookies|captcha|403 forbidden|404 not found|页面不存在|网页无法访问)/i;

const SPAM_OR_PARKED_RE =
  /(域名出售|domain for sale|buy this domain|parked free|网站建设中|coming soon|备案号.*为空|博彩|真人娱乐|澳门威尼斯)/i;

function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function extractFeatures(text) {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/https?:\/\//g, " ")
    .replace(/www\./g, " ")
    .trim();
  if (!cleaned) return [];
  const feats = [];
  const words = cleaned.match(/[a-z0-9]{2,24}/g) || [];
  for (const w of words) {
    if (STOP_TOKENS.has(w)) continue;
    feats.push(`w:${w}`);
    if (w.length >= 5) feats.push(`p:${w.slice(0, 4)}`);
  }
  const cjk = cleaned.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of cjk) {
    const capped = run.slice(0, 48);
    for (let i = 0; i < capped.length - 1; i++) {
      feats.push(`c2:${capped.slice(i, i + 2)}`);
      if (i + 3 <= capped.length) feats.push(`c3:${capped.slice(i, i + 3)}`);
    }
  }
  return feats;
}

export function embedText(text) {
  const vec = new Float32Array(EMBED_DIM);
  const feats = extractFeatures(text);
  if (!feats.length) return vec;
  for (const f of feats) {
    const h1 = fnv1a32(f, 2166136261);
    const h2 = fnv1a32(f, 0x9e3779b9);
    const i1 = h1 & (EMBED_DIM - 1);
    const s1 = ((h1 >>> 16) & 1) === 0 ? 1 : -1;
    const i2 = h2 & (EMBED_DIM - 1);
    const s2 = ((h2 >>> 16) & 1) === 0 ? 1 : -1;
    const w = f.startsWith("w:") ? 1.25 : f.startsWith("c2:") ? 1.15 : 0.9;
    vec[i1] += s1 * w;
    vec[i2] += s2 * w * 0.45;
  }
  let normSq = 0;
  for (let i = 0; i < EMBED_DIM; i++) normSq += vec[i] * vec[i];
  if (normSq > 1e-12) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < EMBED_DIM; i++) vec[i] *= inv;
  }
  return vec;
}

export function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(-1, Math.min(1, dot));
}

// 模块加载时立即预热主题原型（< 5ms）
const PROTOS = new Map(
  Object.entries(THEME_PROTOTYPES).map(([theme, words]) => [theme, embedText(`${theme} ${words}`)])
);

/** 预测站点最匹配的主题列表 */
export function predictThemeLocal(input, topK = 3) {
  const blob = [
    input.host,
    input.title,
    input.meta?.ogTitle,
    input.meta?.description,
    input.meta?.ogDescription,
    input.meta?.keywords,
    input.meta?.h1,
    (input.bodyText || "").slice(0, 600)
  ]
    .filter(Boolean)
    .join(" ");
  const vec = embedText(blob);
  const rows = [];
  for (const [theme, proto] of PROTOS.entries()) {
    rows.push({ theme, score: cosineSim(vec, proto) });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows.slice(0, Math.max(1, topK));
}

// A 256-dimensional projection sometimes places English code playgrounds
// in unrelated topics. Require corroboration outside the headline as well.
function hasProgrammingEvidence(headline, text) {
  const intent = /\b(?:programming language|code editor|code playground|online compiler)\b/i.test(headline) ||
    (/\b(?:typescript|javascript|python|rust|kotlin|java|ruby|swift|scala|webassembly|sql)\b/i.test(headline) &&
      /\b(?:syntax|playground|compiler|debugger|coding|editor)\b/i.test(headline));
  if (!intent) return false;
  const terms = text.toLowerCase().match(/\b(?:code|function|syntax|compiler|compile|debug|debugger|package|software|developers|documentation)\b/g);
  return new Set(terms).size >= 2;
}

/** Use the requested theme only as a filter, never as evidence for classification. */
export function screenDiscoveryPage(page, theme, qualityMin) {
  const screen = preScreenSiteLocally({ ...page, hintTheme: undefined });
  const title = page.title.trim();
  const text = page.bodyText.replace(title, "").trim();
  if (!screen.passPreScreen || screen.isLoginWall || screen.isSpamOrParked ||
      !title || title === page.host || text.length < 45 ||
      screen.qualityScore < Math.max(0.5, qualityMin) ||
      /(?:请完成验证|安全验证|access denied|verify you are human|sign in to continue|登录后才能|^404\b|^403\b)/i.test(title + " " + text.slice(0, 110))) {
    return null;
  }
  let relevance = screen.themeConfidence;
  if (theme) {
    const terms = THEME_PROTOTYPES[theme]?.split(" ") ?? [];
    const headline = [title, page.meta?.description, page.meta?.ogTitle, page.meta?.h1].join(" ").toLowerCase();
    const tokens = new Set(headline.match(/[a-z0-9]+/g));
    const hits = terms.filter(term => /[a-z0-9]/i.test(term) ? tokens.has(term.toLowerCase()) : headline.includes(term));
    const similarity = screen.topThemes.find(item => item.theme === theme)?.score ?? 0;
    const programming = hasProgrammingEvidence(headline, text);
    const evidence = theme === "dev" && programming ? Math.max(2, hits.length) : hits.length;
    if (!evidence && (programming || screen.themeId !== theme || similarity < 0.2)) return null;
    if (evidence === 1 && similarity < 0.08 && screen.themeId !== theme) return null;
    relevance = Math.max(0, Math.min(1, similarity + evidence * 0.16));
  }
  const speed = Math.max(0, 1 - page.loadMs / 6500);
  const score = screen.qualityScore * 0.55 + relevance * 0.3 + speed * 0.15;
  return { themeId: theme || screen.themeId, qualityScore: screen.qualityScore, score: +score.toFixed(4) };
}

/**
 * 为爬虫前沿发现队列（Frontier）给候选 URL 打优先级分（0..1）：
 * - 根域/浅路径优先（更像可刷的主站，而非深层参数页）
 * - 标题/锚文本/URL 与目标主题（或任意有效主题原型）语义接近者优先
 * - 带大量 query 参数或跟踪参数的 URL 降权
 */
export function scoreDiscoveryCandidate(candidate, preferredThemes = []) {
  const href = typeof candidate === "string" ? candidate : candidate?.href || "";
  const title = typeof candidate === "string" ? "" : candidate?.title || "";
  const snippet = typeof candidate === "string" ? "" : candidate?.snippet || "";
  let pathScore = 0.5;
  let host = "";
  try {
    const u = new URL(href);
    host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const depth = u.pathname.split("/").filter(Boolean).length;
    const queryCount = [...u.searchParams.keys()].length;
    pathScore = Math.max(0.1, 0.9 - depth * 0.14 - queryCount * 0.12);
    if (u.pathname === "/" || u.pathname === "") pathScore = 0.95;
  } catch {
    return 0.05;
  }

  const blob = `${host} ${title} ${snippet}`;
  const vec = embedText(blob);
  let themeSim = 0;
  if (preferredThemes.length > 0) {
    for (const t of preferredThemes) {
      const proto = PROTOS.get(t);
      if (proto) themeSim = Math.max(themeSim, cosineSim(vec, proto));
    }
  } else {
    for (const proto of PROTOS.values()) {
      const s = cosineSim(vec, proto);
      if (s > themeSim) themeSim = s;
    }
  }

  const countBonus = typeof candidate === "object" && candidate?.count ? Math.min(0.25, (candidate.count - 1) * 0.08) : 0;
  return Math.max(0.05, Math.min(1, pathScore * 0.45 + Math.max(0, themeSim) * 0.45 + countBonus));
}

/**
 * 本地小模型网页预检：在花远程 LLM 额度前快速识别登录墙、空壳、垃圾站，并给出本地主题/质量估计。
 */
export function preScreenSiteLocally(input) {
  const title = String(input.title || "").trim();
  const bodyText = String(input.bodyText || "").trim();
  const meta = input.meta && typeof input.meta === "object" ? input.meta : {};
  const metaText = [meta.description, meta.ogTitle, meta.ogDescription, meta.keywords, meta.h1]
    .filter(Boolean)
    .join(" ");
  const combined = `${title} ${metaText} ${bodyText.slice(0, 600)}`;

  const isLoginWall = LOGIN_WALL_RE.test(title) || (bodyText.length < 280 && LOGIN_WALL_RE.test(combined));
  const isSpamOrParked = SPAM_OR_PARKED_RE.test(combined);
  const contentRichness = Math.min(1, (bodyText.length + metaText.length * 1.5) / 600);
  const isThinShell = !title && bodyText.length < 40 && metaText.length < 20;

  const preds = predictThemeLocal(input, 3);
  const top = preds[0] || { theme: "other", score: 0 };
  const hintScore = input.hintTheme && PROTOS.has(input.hintTheme)
    ? cosineSim(embedText(`${input.host || ""} ${combined}`), PROTOS.get(input.hintTheme))
    : 0;

  const loadMs = Number(input.loadMs) || 1500;
  const speedScore = Math.max(0, Math.min(1, 1 - (loadMs - 800) / 5200));

  let qualityScore = 0.35 + contentRichness * 0.25 + speedScore * 0.18 + Math.max(0, top.score) * 0.22;
  if (isLoginWall) qualityScore -= 0.45;
  if (isSpamOrParked) qualityScore -= 0.55;
  if (isThinShell) qualityScore -= 0.3;
  if (input.frameRestricted) qualityScore -= 0.25;
  // Static HTML cannot establish the top grade without render evidence.
  qualityScore = Math.max(0, Math.min(STATIC_QUALITY_CAP, Math.round(qualityScore * 100) / 100));

  const themeId =
    input.hintTheme && hintScore >= 0.08 && !isLoginWall && !isSpamOrParked
      ? input.hintTheme
      : top.score >= 0.1
        ? top.theme
        : "other";

  return {
    themeId,
    themeConfidence: Math.round(Math.max(0, Math.max(top.score, hintScore)) * 100) / 100,
    topThemes: preds,
    qualityScore,
    isLoginWall,
    isSpamOrParked,
    isThinShell,
    passPreScreen: !isSpamOrParked && !isThinShell && !(isLoginWall && bodyText.length < 180) && !input.frameRestricted
  };
}
