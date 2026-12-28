/** 标签偏好与条目标签的加权点积（w=0 时返回 emptyWeight） */
export function dotTags(
  prefs: Record<string, number>,
  tags: Record<string, number>,
  emptyWeight = 0
): number {
  let s = 0;
  let w = 0;
  for (const [k, v] of Object.entries(tags)) {
    const p = prefs[k] ?? 0.5;
    s += p * v;
    w += v;
  }
  return w > 0 ? s / w : emptyWeight;
}
