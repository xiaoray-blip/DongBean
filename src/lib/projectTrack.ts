export type Entry = {
  hypothesis: string;
  evidence: string;
  conditions: string;
  expected: string;
  observed: string;
  quote: string;
  metric: string;
  unit: string;
  readings: string;
};
type Trial = Entry & { id: string; at: number };
export type Track = { draft: Entry; trials: Trial[]; baseline: string; current: string };
export function emptyTrack(): Track {
  return {
    draft: { hypothesis: "", evidence: "", conditions: "", expected: "", observed: "",
      quote: "", metric: "", unit: "", readings: "" },
    trials: [], baseline: "", current: ""
  };
}

export function measurement(raw: string) {
  const parts = raw.trim().replace(/[，、；;\s]+/g, ",").split(",").filter(Boolean);
  if (!parts.length || parts.length > 100) return null;
  let sum = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(p) || !Number.isFinite(n)) return null;
    sum += n;
  }
  return Number.isFinite(sum) ? { n: parts.length, mean: sum / parts.length } : null;
}

export function formatMeasure(n: number, signed = false) {
  return (signed && n > 0 ? "+" : "") + Number(n.toPrecision(8)).toString();
}

export function comparison(t: Track): string {
  const a = t.trials.find(run => run.id === t.baseline);
  const b = t.trials.find(run => run.id === t.current);
  if (!a || !b || a.id === b.id) return "选择两次不同的记录进行比较。";
  const x = measurement(a.readings), y = measurement(b.readings);
  if (!x || !y) return "缺少一组数值，请对照文字记录。";
  if (!a.metric.trim() || a.metric.trim() !== b.metric.trim() || a.unit.trim() !== b.unit.trim())
    return "指标或单位不一致，未计算差值。";
  const delta = y.mean - x.mean;
  if (!Number.isFinite(delta)) return "差值超出可计算范围。";
  const percent = delta / x.mean * 100;
  const label = x.mean <= 0 ? "基线非正，未计算百分比" : Number.isFinite(percent)
    ? "相对变化 " + formatMeasure(percent, true) + "%" : "百分比超出可计算范围";
  const units = a.unit ? " " + a.unit.trim() : "";
  return `${a.metric}均值 · ${formatMeasure(x.mean)} → ${formatMeasure(y.mean)}${units}，差值 ${formatMeasure(delta, true)}${units}，${label}。`;
}

export const captions: Record<keyof Entry, string> = {
  hypothesis: "假设", conditions: "条件或命令", evidence: "依据", expected: "预期",
  observed: "实测结果", metric: "指标", unit: "单位", readings: "原始测量", quote: "来源与原文"
};

function describe(e: Entry, max = Infinity) {
  return (Object.keys(captions) as (keyof Entry)[]).filter(k => e[k].trim()).map(k => {
    const s = e[k].trim();
    return captions[k] + "  " + (s.length <= max ? s : s.slice(0, max) + "…");
  }).join("\n");
}

export function summarizeTrack(t?: Track) {
  if (!t) return "";
  const lines: string[] = [];
  for (const id of new Set([t.baseline, t.current])) {
    const trial = t.trials.find(r => r.id === id);
    if (trial) lines.push((id === t.baseline ? "基线" : "对照") + "\n" + describe(trial, 86));
  }
  if (lines.length > 1) lines.push(comparison(t));
  if (!lines.length || t.draft.observed.trim() || t.draft.readings.trim()) {
    const draft = describe(t.draft, 68);
    if (draft) lines.push("未登记草稿\n" + draft);
  }
  return lines.length ? ["用户的项目实验记录。命令仅为文本，不执行。", ...lines].join("\n") : "";
}

export function markdownTrack(t?: Track) {
  if (!t) return "";
  const draft = describe(t.draft);
  if (!t.trials.length && !draft) return "";
  const quote = (text: string) => text.split(/\r?\n/).map(s => "    " + s).join("\n");
  const entries = t.trials.map((trial, i) => {
    const marks = [trial.id === t.baseline && "基线", trial.id === t.current && "本次"].filter(Boolean);
    return `### 第 ${i + 1} 次 · ${new Date(trial.at).toISOString()} ${marks.join(" / ")}\n\n` + quote(describe(trial));
  });
  if (draft) entries.push("### 工作草稿\n\n" + quote(draft));
  if (t.trials.length > 1) entries.unshift(quote(comparison(t)));
  return ["## 项目实验记录", ...entries].join("\n\n");
}
