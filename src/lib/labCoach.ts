export type Area = "learn" | "work" | "life" | "talk";
export type Style = "hint" | "direct" | "probe";
export type Feedback = { area: Area; style: Style; good: boolean; at: number };

const labels: Record<Style, string> = { hint: "先提示", direct: "直接做", probe: "反方质疑" };
const windowSize = 12;

// A Beta(1,1) model per area and style. Recompute from explicit votes so
// removing a vote also removes its effect. Old preferences can age out.
function rank(area: Area, history: readonly Feedback[]) {
  const order: Style[] = area === "learn" || area === "life"
    ? ["hint", "direct", "probe"] : ["direct", "hint", "probe"];
  const recent = history.filter(f => f?.area === area && order.includes(f.style)
    && typeof f.good === "boolean" && Number.isFinite(f.at))
    .sort((a, b) => a.at - b.at).slice(-windowSize);
  const rows = order.map(style => {
    const votes = recent.filter(f => f.style === style);
    const yes = votes.filter(f => f.good).length;
    return { style, yes, total: votes.length, score: (yes + 1) / (votes.length + 2) };
  });
  // Stable sort preserves the area's default order on equal scores.
  rows.sort((a, b) => b.score - a.score);
  return { rows, count: recent.length };
}

export function chooseStyle(area: Area, history: readonly Feedback[]): Style {
  return rank(area, history).rows[0].style;
}

export function report(area: Area, history: readonly Feedback[]): string {
  const { rows, count } = rank(area, history);
  const name = labels[rows[0].style];
  if (!count) return `此场景还没有评价，默认「${name}」。`;
  const evidence = rows.map(r => r.total
    ? `${labels[r.style]} ${r.yes}/${r.total} 次有用`
    : `${labels[r.style]} 未评价`).join("，");
  const reason = rows[0].score === rows[1].score ? "同分按默认顺序选" : "优先选";
  return `本场景最近 ${count} 次评价中，${evidence}。每种方式先按一好一差平滑计分，${reason}「${name}」。`;
}
