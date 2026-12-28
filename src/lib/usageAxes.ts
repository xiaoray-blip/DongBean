import type { Moment } from "./catalog";
import { isEnglishLocale } from "./appLocale";

/** 与 store.Reaction 对齐，避免 usageAxes ↔ store 循环依赖 */
export type UsageReaction = "love" | "like" | "skip" | "hide";

export const USAGE_AXIS_KEYS = [
  "feed",
  "music",
  "maps",
  "health",
  "read",
  "social",
  "photo",
  "tool",
  "shop"
] as const;

export type UsageAxisKey = (typeof USAGE_AXIS_KEYS)[number];

export const USAGE_AXIS_LABELS: Record<UsageAxisKey, string> = {
  feed: "短内容/信息流",
  music: "音乐播客",
  maps: "地图出行",
  health: "运动健康",
  read: "阅读资讯",
  social: "通讯社交",
  photo: "影像创作",
  tool: "工具效率",
  shop: "生活购物"
};

const USAGE_AXIS_LABELS_EN: Record<UsageAxisKey, string> = {
  feed: "Short-form / feeds",
  music: "Music & podcasts",
  maps: "Maps & travel",
  health: "Fitness & health",
  read: "Reading & news",
  social: "Chat & social",
  photo: "Photo & creation",
  tool: "Tools & productivity",
  shop: "Life & shopping"
};

export function usageAxisLabels(): Record<UsageAxisKey, string> {
  return isEnglishLocale() ? USAGE_AXIS_LABELS_EN : USAGE_AXIS_LABELS;
}

/** 情绪标签 → App 品类轴（无 appAxes 的旧卡片回退用） */
const TAG_TO_APP_AXES: Record<string, Partial<Record<UsageAxisKey, number>>> = {
  calm: { music: 0.35, read: 0.25, feed: 0.1 },
  energy: { feed: 0.45, health: 0.35 },
  social: { social: 0.85, feed: 0.2 },
  create: { photo: 0.45, tool: 0.25, feed: 0.15 },
  body: { health: 0.75, feed: 0.15 },
  mind: { read: 0.45, tool: 0.35, feed: 0.15 },
  play: { feed: 0.55, photo: 0.25 },
  nature: { read: 0.2, health: 0.25, feed: 0.1 },
  routine: { tool: 0.45, shop: 0.35, read: 0.15 }
};

function normalizeAxes(m: Record<string, number>): Record<string, number> {
  const t = Object.values(m).reduce((a, b) => a + b, 0);
  if (t <= 1e-6) return { tool: 1 };
  const o: Record<string, number> = {};
  for (const [k, v] of Object.entries(m)) o[k] = v / t;
  return o;
}

export function defaultUsageSignals(): Record<UsageAxisKey, number> {
  const o = {} as Record<UsageAxisKey, number>;
  for (const k of USAGE_AXIS_KEYS) o[k] = 0.5;
  return o;
}

export function normalizeUsageSignals(
  raw?: Partial<Record<UsageAxisKey, number>>
): Record<UsageAxisKey, number> {
  const d = defaultUsageSignals();
  if (!raw) return d;
  for (const k of USAGE_AXIS_KEYS) {
    const v = raw[k];
    if (typeof v === "number" && !Number.isNaN(v)) {
      d[k] = Math.min(1.38, Math.max(0.08, v));
    }
  }
  return d;
}

export function effectiveAppAxes(moment: Moment): Record<string, number> {
  const raw = moment.appAxes;
  if (raw && Object.keys(raw).length > 0) {
    const acc: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "number" && v > 0) acc[k] = v;
    }
    if (Object.keys(acc).length > 0) return normalizeAxes(acc);
  }
  const acc: Record<string, number> = {};
  for (const [tag, w] of Object.entries(moment.tags)) {
    const row = TAG_TO_APP_AXES[tag];
    if (!row) continue;
    for (const [axis, c] of Object.entries(row)) {
      const coef = c ?? 0;
      acc[axis] = (acc[axis] ?? 0) + w * coef;
    }
  }
  return normalizeAxes(acc);
}

function axisScale(axes: Record<string, number>): number {
  const n = Object.keys(axes).length;
  return n > 0 ? 1 / Math.sqrt(n) : 1;
}

/** 停留 + 反馈 → 本机「使用画像」轴（类比短视频停留/完播；本页在 Windows 浏览器内生效） */
export function mergeUsageSignals(
  signals: Record<UsageAxisKey, number>,
  momentAxes: Record<string, number>,
  dwellMs: number,
  reaction: UsageReaction
): Record<UsageAxisKey, number> {
  const next = { ...signals } as Record<UsageAxisKey, number>;
  const scale = axisScale(momentAxes);
  const dwellNorm = Math.min(1, dwellMs / 28000);
  const dwellBonus = dwellNorm * 0.05;

  const bump = (coef: number) => {
    for (const k of USAGE_AXIS_KEYS) {
      const w = momentAxes[k] ?? 0;
      if (w <= 0) continue;
      const base = next[k] ?? 0.5;
      next[k] = base + coef * w * scale;
    }
  };

  if (reaction === "love") {
    bump(0.2 + dwellBonus);
  } else if (reaction === "like") {
    bump(0.11 + dwellBonus * 0.6);
  } else if (reaction === "skip") {
    if (dwellMs < 1500) bump(-0.09);
    else if (dwellMs > 5200) bump(0.035);
    else bump(-0.045);
  } else {
    bump(-0.13);
  }

  for (const k of USAGE_AXIS_KEYS) {
    next[k] = Math.min(1.38, Math.max(0.08, next[k] ?? 0.5));
  }
  return next;
}

/** 用户手动「我常开的类别」——演示未来 Windows 侧使用统计/活动聚合注入 */
export function nudgeUsageAxis(
  signals: Record<UsageAxisKey, number>,
  axis: UsageAxisKey,
  delta: number
): Record<UsageAxisKey, number> {
  const next = { ...signals };
  next[axis] = Math.min(1.38, Math.max(0.08, (next[axis] ?? 0.5) + delta));
  return next;
}

export function dotUsageAxes(
  signals: Record<UsageAxisKey, number>,
  axes: Record<string, number>
): number {
  let s = 0;
  let w = 0;
  for (const [k, v] of Object.entries(axes)) {
    const p = signals[k as UsageAxisKey] ?? 0.5;
    s += p * v;
    w += v;
  }
  return w > 0 ? s / w : 0;
}

export function topUsageAxes(
  signals: Record<UsageAxisKey, number>,
  n = 3
): { key: UsageAxisKey; label: string; v: number }[] {
  const labels = usageAxisLabels();
  return USAGE_AXIS_KEYS.map((key) => ({
    key,
    label: labels[key],
    v: signals[key] ?? 0.5
  }))
    .sort((a, b) => b.v - a.v)
    .slice(0, n);
}
