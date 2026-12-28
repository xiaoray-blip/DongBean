/**
 * 预载轻量本地小模型引擎（On-Device Lightweight Semantic & Contextual Bandit Model）
 *
 * 设计目标：
 * - 启动空闲期自动预热（requestIdleCallback），零阻塞、完全离线可用、单次推理 < 0.5ms
 * - 256 维 L2 归一化双语语义向量（CJK 字符 2/3-gram + 英文词/子词 + 域名特征，带符号特征哈希）
 * - 39 类主题语义原型库：支持零延迟主题分类、内容语义相似度、MMR 多样性去重
 * - 在线上下文重排模型（带 L2 正则的轻量 SGD + UCB 探索奖励）：根据用户隐式/显式反馈实时更新权重
 */

import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";

import { EMBED_DIM, extractSemanticFeatures, embedFeatures } from "../../server/lib/localFeatures.mjs";
export { EMBED_DIM, extractSemanticFeatures };

const MODEL_WEIGHTS_STORAGE_KEY = "playmate-local-small-model-v1";
const EMBED_CACHE_LIMIT = 600;
/** 39 类主题的中英文语义原型词包（供小模型预载构建类原型向量） */
const THEME_PROTOTYPES: Record<BrowseThemeId, string> = {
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
  pet: "宠物 猫咪 狗狗 萌宠 养宠 行为 用品 动物 pet cat dog animal care",
  other: "综合 发现 精选 网站 导航 推荐 浏览 discover portal web site"
};

export type SmallModelWeights = {
  /** 与当前会话短期意图向量的相似度权重 */
  sessionSim: number;
  /** 与长期情景记忆召回向量的相似度权重 */
  memorySim: number;
  /** 与负面记忆排斥向量的惩罚权重 */
  memoryRepel: number;
  /** 主题长期亲和度权重 */
  themeAff: number;
  /** 站点长期亲和度权重 */
  hostAff: number;
  /** 加载速度与稳定性权重 */
  perfScore: number;
  /** 站点质量分权重 */
  qualityScore: number;
  /** UCB 探索奖励权重 */
  ucbBonus: number;
  /** 已训练样本数 */
  updates: number;
  /** 各主题展示次数（用于 UCB 探索计算） */
  themeImpressions: Partial<Record<BrowseThemeId, number>>;
  totalImpressions: number;
  updatedAt: number;
};

export type SmallModelCandidateFeatures = {
  sessionSim: number;
  memorySim: number;
  memoryRepel: number;
  themeAff: number;
  hostAff: number;
  perfScore: number;
  qualityScore: number;
  ucbBonus: number;
};

export type SmallModelStatus = {
  ready: boolean;
  warmedUpAt: number | null;
  dim: number;
  updates: number;
  cachedEmbeddings: number;
};

const DEFAULT_WEIGHTS: SmallModelWeights = {
  sessionSim: 0.24,
  memorySim: 0.18,
  memoryRepel: 0.22,
  themeAff: 0.36,
  hostAff: 0.2,
  perfScore: 0.24,
  qualityScore: 0.14,
  ucbBonus: 0.09,
  updates: 0,
  themeImpressions: {},
  totalImpressions: 0,
  updatedAt: 0
};

let warmedUp = false;
let warmedUpAt: number | null = null;
let warmupScheduled = false;
const prototypeVectors = new Map<BrowseThemeId, Float32Array>();
const embeddingCache = new Map<string, Float32Array>();
let weightsCache: SmallModelWeights | null = null;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 将任意文本编码为 L2 归一化的 256 维稠密语义向量（带 LRU 缓存） */
export function embedTextLocal(text: string): Float32Array {
  const key = String(text || "").trim().slice(0, 260);
  if (!key) return new Float32Array(EMBED_DIM);

  const cached = embeddingCache.get(key);
  if (cached) return cached;

  const vec = embedFeatures(key);
  if (embeddingCache.size >= EMBED_CACHE_LIMIT) {
    const oldest = embeddingCache.keys().next().value;
    if (oldest !== undefined) embeddingCache.delete(oldest);
  }
  embeddingCache.set(key, vec);
  return vec;
}

export function normalizeInPlace(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i]! * vec[i]!;
  if (normSq > 1e-12) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < vec.length; i++) vec[i] = vec[i]! * inv;
  }
  return vec;
}

export function cosineSimilarity(a: Float32Array | number[] | null | undefined, b: Float32Array | number[] | null | undefined): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return clamp(dot, -1, 1);
}

/** 融合多个带权向量为一个归一化中心向量（如会话意图向量、长期记忆中心） */
export function blendVectors(
  items: Array<{ vector: Float32Array | number[]; weight: number }>
): Float32Array {
  const out = new Float32Array(EMBED_DIM);
  for (const item of items) {
    if (!item.vector || item.vector.length !== EMBED_DIM || !Number.isFinite(item.weight)) continue;
    const w = item.weight;
    for (let i = 0; i < EMBED_DIM; i++) {
      out[i] += (item.vector[i] ?? 0) * w;
    }
  }
  return normalizeInPlace(out);
}

function ensureWarmedUpSync(): void {
  if (warmedUp) return;
  for (const theme of BROWSE_THEME_ORDER) {
    const proto = THEME_PROTOTYPES[theme] ?? theme;
    prototypeVectors.set(theme, embedTextLocal(`${theme} ${proto}`));
  }
  loadWeights();
  warmedUp = true;
  warmedUpAt = Date.now();
}

/** 在空闲时段预载小模型原型向量与权重，避免首屏卡顿 */
export function preloadLocalSmallModel(): void {
  if (warmedUp || warmupScheduled) return;
  warmupScheduled = true;
  const run = () => {
    warmupScheduled = false;
    ensureWarmedUpSync();
  };
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else if (typeof setTimeout === "function") {
    setTimeout(run, 60);
  } else {
    run();
  }
}

export function getThemePrototypeVector(theme: BrowseThemeId): Float32Array {
  ensureWarmedUpSync();
  return prototypeVectors.get(theme) ?? embedTextLocal(theme);
}

/** 结合标题、简介、域名与主题原型编码站点的语义向量 */
export function embedSiteItem(input: {
  title?: string;
  blurb?: string;
  href?: string;
  host?: string;
  theme?: BrowseThemeId;
}): Float32Array {
  ensureWarmedUpSync();
  const textBlob = [input.title, input.blurb, input.host, input.href].filter(Boolean).join(" ");
  const textVec = embedTextLocal(textBlob);
  if (!input.theme) return textVec;
  const proto = getThemePrototypeVector(input.theme);
  return blendVectors([
    { vector: textVec, weight: 0.72 },
    { vector: proto, weight: 0.28 }
  ]);
}

/** 零延迟小模型主题分类：返回 Top-K 主题预测与置信度 */
export function predictThemeWithSmallModel(
  input: { title?: string; blurb?: string; host?: string; href?: string },
  topK = 3
): Array<{ theme: BrowseThemeId; score: number }> {
  ensureWarmedUpSync();
  const blob = [input.title, input.blurb, input.host, input.href].filter(Boolean).join(" ");
  const vec = embedTextLocal(blob);
  const scores: Array<{ theme: BrowseThemeId; score: number }> = [];
  for (const theme of BROWSE_THEME_ORDER) {
    if (theme === "other") continue;
    const proto = prototypeVectors.get(theme);
    if (!proto) continue;
    scores.push({ theme, score: cosineSimilarity(vec, proto) });
  }
  scores.sort((a, b) => b.score - a.score);
  return scores.slice(0, Math.max(1, topK));
}

function loadWeights(): SmallModelWeights {
  if (weightsCache) return weightsCache;
  if (typeof localStorage === "undefined") {
    weightsCache = { ...DEFAULT_WEIGHTS, themeImpressions: {} };
    return weightsCache;
  }
  try {
    const raw = localStorage.getItem(MODEL_WEIGHTS_STORAGE_KEY);
    if (!raw) {
      weightsCache = { ...DEFAULT_WEIGHTS, themeImpressions: {} };
      return weightsCache;
    }
    const parsed = JSON.parse(raw) as Partial<SmallModelWeights>;
    const num = (v: unknown, fb: number, lo: number, hi: number) =>
      typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fb;
    const themeImpressions: Partial<Record<BrowseThemeId, number>> = {};
    if (parsed.themeImpressions && typeof parsed.themeImpressions === "object") {
      for (const [k, v] of Object.entries(parsed.themeImpressions)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          themeImpressions[k as BrowseThemeId] = Math.floor(v);
        }
      }
    }
    weightsCache = {
      sessionSim: num(parsed.sessionSim, DEFAULT_WEIGHTS.sessionSim, 0.05, 0.65),
      memorySim: num(parsed.memorySim, DEFAULT_WEIGHTS.memorySim, 0.04, 0.55),
      memoryRepel: num(parsed.memoryRepel, DEFAULT_WEIGHTS.memoryRepel, 0.05, 0.6),
      themeAff: num(parsed.themeAff, DEFAULT_WEIGHTS.themeAff, 0.15, 0.65),
      hostAff: num(parsed.hostAff, DEFAULT_WEIGHTS.hostAff, 0.08, 0.45),
      perfScore: num(parsed.perfScore, DEFAULT_WEIGHTS.perfScore, 0.1, 0.45),
      qualityScore: num(parsed.qualityScore, DEFAULT_WEIGHTS.qualityScore, 0.05, 0.35),
      ucbBonus: num(parsed.ucbBonus, DEFAULT_WEIGHTS.ucbBonus, 0.02, 0.25),
      updates: Math.max(0, Math.floor(Number(parsed.updates) || 0)),
      themeImpressions,
      totalImpressions: Math.max(0, Math.floor(Number(parsed.totalImpressions) || 0)),
      updatedAt: Number(parsed.updatedAt) || 0
    };
    return weightsCache;
  } catch {
    weightsCache = { ...DEFAULT_WEIGHTS, themeImpressions: {} };
    return weightsCache;
  }
}

function persistWeights(privacyMode = false): void {
  if (privacyMode || !weightsCache || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(MODEL_WEIGHTS_STORAGE_KEY, JSON.stringify(weightsCache));
  } catch {
    /* ignore */
  }
}

/** 计算主题的 UCB1 探索奖励（在未充分探索的主题上给予温和探索加分，避免信息茧房） */
export function computeThemeUcbBonus(theme: BrowseThemeId): number {
  ensureWarmedUpSync();
  const w = loadWeights();
  const total = Math.max(1, w.totalImpressions);
  const seen = w.themeImpressions[theme] ?? 0;
  // 归一化到 [0, 1]
  const raw = Math.sqrt(Math.log(total + 2) / (seen + 1));
  return clamp(raw / 2.2, 0, 1);
}

/** 记录一次展示（用于 UCB 探索统计），隐私模式下不落盘 */
export function recordSmallModelImpression(theme: BrowseThemeId, privacyMode = false): void {
  ensureWarmedUpSync();
  const w = loadWeights();
  w.totalImpressions += 1;
  w.themeImpressions[theme] = (w.themeImpressions[theme] ?? 0) + 1;
  w.updatedAt = Date.now();
  persistWeights(privacyMode);
}

/** 使用预载小模型的在线权重对候选特征打分 */
export function scoreCandidateWithSmallModel(features: SmallModelCandidateFeatures): number {
  ensureWarmedUpSync();
  const w = loadWeights();
  return (
    features.sessionSim * w.sessionSim +
    features.memorySim * w.memorySim -
    features.memoryRepel * w.memoryRepel +
    features.themeAff * w.themeAff +
    features.hostAff * w.hostAff +
    features.perfScore * w.perfScore +
    features.qualityScore * w.qualityScore +
    features.ucbBonus * w.ucbBonus
  );
}

/**
 * 在线增量训练（轻量 SGD + L2 正则）：
 * reward ∈ [-1, 1]（like=+1, favorite=+0.9, linger=+0.55, glance=-0.35, dislike=-0.85, block=-1）
 */
export function trainSmallModelFromFeedback(
  features: Partial<SmallModelCandidateFeatures>,
  reward: number,
  privacyMode = false
): void {
  ensureWarmedUpSync();
  const w = loadWeights();
  const target = clamp((reward + 1) / 2, 0, 1);
  const full: SmallModelCandidateFeatures = {
    sessionSim: clamp(features.sessionSim ?? 0, 0, 1),
    memorySim: clamp(features.memorySim ?? 0, 0, 1),
    memoryRepel: clamp(features.memoryRepel ?? 0, 0, 1),
    themeAff: clamp(features.themeAff ?? 0.5, 0, 1.35),
    hostAff: clamp(features.hostAff ?? 0.5, 0, 1.35),
    perfScore: clamp(features.perfScore ?? 0.55, 0, 1),
    qualityScore: clamp(features.qualityScore ?? 0.55, 0, 1),
    ucbBonus: clamp(features.ucbBonus ?? 0.3, 0, 1)
  };
  const pred = clamp(scoreCandidateWithSmallModel(full), 0, 1.5);
  const err = target - pred / 1.5;
  // 自适应递减学习率 + 向先验轻微 L2 回归，防止过拟合或漂移
  const lr = 0.035 / Math.sqrt(1 + w.updates * 0.04);
  const reg = 0.008;

  w.sessionSim = clamp(w.sessionSim + lr * (err * full.sessionSim - reg * (w.sessionSim - DEFAULT_WEIGHTS.sessionSim)), 0.05, 0.65);
  w.memorySim = clamp(w.memorySim + lr * (err * full.memorySim - reg * (w.memorySim - DEFAULT_WEIGHTS.memorySim)), 0.04, 0.55);
  w.memoryRepel = clamp(w.memoryRepel + lr * (-err * full.memoryRepel - reg * (w.memoryRepel - DEFAULT_WEIGHTS.memoryRepel)), 0.05, 0.6);
  w.themeAff = clamp(w.themeAff + lr * (err * full.themeAff - reg * (w.themeAff - DEFAULT_WEIGHTS.themeAff)), 0.15, 0.65);
  w.hostAff = clamp(w.hostAff + lr * (err * full.hostAff - reg * (w.hostAff - DEFAULT_WEIGHTS.hostAff)), 0.08, 0.45);
  w.perfScore = clamp(w.perfScore + lr * (err * full.perfScore - reg * (w.perfScore - DEFAULT_WEIGHTS.perfScore)), 0.1, 0.45);
  w.qualityScore = clamp(w.qualityScore + lr * (err * full.qualityScore - reg * (w.qualityScore - DEFAULT_WEIGHTS.qualityScore)), 0.05, 0.35);
  w.ucbBonus = clamp(w.ucbBonus + lr * (err * full.ucbBonus - reg * (w.ucbBonus - DEFAULT_WEIGHTS.ucbBonus)), 0.02, 0.25);

  w.updates += 1;
  w.updatedAt = Date.now();
  persistWeights(privacyMode);
}

export function getSmallModelStatus(): SmallModelStatus {
  return {
    ready: warmedUp,
    warmedUpAt,
    dim: EMBED_DIM,
    updates: weightsCache?.updates ?? 0,
    cachedEmbeddings: embeddingCache.size
  };
}

export function resetLocalSmallModel(): void {
  weightsCache = { ...DEFAULT_WEIGHTS, themeImpressions: {} };
  embeddingCache.clear();
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(MODEL_WEIGHTS_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}
