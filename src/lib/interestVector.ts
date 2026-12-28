/**
 * 将「细粒度本地标签 prefs」投影到少量粗「兴趣方向」，
 * 供侧栏摘要与「不想要的大类」压制排序使用。
 */

export const DIRECTION_LABELS: Record<string, string> = {
  shortForm: "短内容/刷一刷",
  tool: "效率工具",
  social: "社交连结",
  wellness: "身心节律",
  create: "创造表达"
};

/** 本地细标签 -> 兴趣方向 的固定投影（可审计、可替换为学得矩阵） */
const TAG_TO_DIR: Record<string, Partial<Record<keyof typeof DIRECTION_LABELS, number>>> = {
  calm: { wellness: 0.55, create: 0.1 },
  energy: { wellness: 0.45, shortForm: 0.35 },
  social: { social: 0.85, shortForm: 0.15 },
  create: { create: 0.7, shortForm: 0.25 },
  body: { wellness: 0.75, tool: 0.15 },
  mind: { tool: 0.45, shortForm: 0.35, create: 0.15 },
  play: { shortForm: 0.55, create: 0.25 },
  nature: { wellness: 0.5, create: 0.2 },
  routine: { tool: 0.55, wellness: 0.25 }
};

export type InterestDirections = Record<string, number>;

function normalize(m: Record<string, number>): InterestDirections {
  const t = Object.values(m).reduce((a, b) => a + b, 0);
  if (t <= 1e-6) return { tool: 1 };
  const o: InterestDirections = {};
  for (const [k, v] of Object.entries(m)) o[k] = v / t;
  return o;
}

/** 从本地 prefs（与 moment.tags 同维度的键）投影为方向分布 */
export function prefsToDirections(prefs: Record<string, number>): InterestDirections {
  const acc: Record<string, number> = {};
  for (const [tag, w] of Object.entries(prefs)) {
    const row = TAG_TO_DIR[tag];
    if (!row) continue;
    for (const [dir, c] of Object.entries(row)) {
      const coef = c ?? 0;
      acc[dir] = (acc[dir] ?? 0) + w * coef;
    }
  }
  return normalize(acc);
}

export function inferDirectionsFromTags(tags: Record<string, number>): InterestDirections {
  const acc: Record<string, number> = {};
  for (const [tag, w] of Object.entries(tags)) {
    const row = TAG_TO_DIR[tag];
    if (!row) continue;
    for (const [dir, c] of Object.entries(row)) {
      const coef = c ?? 0;
      acc[dir] = (acc[dir] ?? 0) + w * coef;
    }
  }
  return normalize(acc);
}

export function formatDirectionSummary(d: InterestDirections): string {
  return Object.entries(d)
    .filter(([, v]) => v >= 0.08)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => `${DIRECTION_LABELS[k] ?? k} ${(v * 100).toFixed(0)}%`)
    .join(" · ");
}

export function digestDirections(d: InterestDirections): string {
  return Object.keys(DIRECTION_LABELS)
    .map((k) => `${k}:${(d[k] ?? 0).toFixed(2)}`)
    .join("|");
}

/** 确定性粗量化，用于本机界面展示（不含随机噪声） */
export function quantizeDirections(
  dirs: InterestDirections,
  step = 0.05
): InterestDirections {
  const keys = Object.keys(DIRECTION_LABELS);
  const rounded: Record<string, number> = {};
  let sum = 0;
  for (const k of keys) {
    const q = Math.round((dirs[k] ?? 0) / step) * step;
    rounded[k] = q;
    sum += q;
  }
  if (sum <= 1e-6) return normalize({ tool: 1 });
  for (const k of keys) rounded[k] = (rounded[k] ?? 0) / sum;
  return rounded;
}
