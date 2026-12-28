import { useState } from "react";
import {
  captions, comparison, emptyTrack, formatMeasure, measurement, type Entry, type Track
} from "../lib/projectTrack";
import "./ProjectTrack.css";

export function ProjectTrack({ value, onChange, onAsk }: {
  value?: Track; onChange: (t: Track) => void; onAsk?: (q: string) => void;
}) {
  const t = value ?? emptyTrack();
  const { draft, trials, baseline, current } = t;
  const [warning, setWarning] = useState("");
  function edit(key: keyof Entry, text: string) {
    setWarning("");
    onChange({ ...t, draft: { ...draft, [key]: text } });
  }
  function field(key: keyof Entry, hint: string, rows = 1) {
    const props = {
      value: draft[key], placeholder: hint, maxLength: key === "unit" ? 18 : key === "metric" ? 42 : 1600,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => edit(key, e.currentTarget.value)
    };
    return <label>{captions[key]}{rows === 1 ? <input {...props}/> : <textarea {...props} rows={rows}/>}</label>;
  }
  const numbers = measurement(draft.readings);
  function record() {
    if (trials.length>=300) return setWarning("本空间最多保留 300 次记录，请先导出或整理。");
    if (!draft.conditions.trim()) return setWarning("请填写本次的条件或命令。");
    if (draft.readings.trim() && !numbers) return setWarning("请提供 1 到 100 个有效数值，单位单独填写。");
    if (numbers && !draft.metric.trim()) return setWarning("请写明数值代表的指标。");
    if (!draft.observed.trim() && !numbers) return setWarning("请填实测结果或原始测量。");
    const id = crypto.randomUUID();
    onChange({
      baseline: baseline || id, current: id, trials: [...trials, { ...draft, at: Date.now(), id }],
      draft: { ...draft, readings: "", observed: "" }
    });
    setWarning("");
  }
  function remove(id: string) {
    if (!window.confirm("删除这次实验记录？")) return;
    const next = trials.filter(r => r.id !== id);
    onChange({ ...t, trials: next, baseline: baseline === id ? next[0]?.id || "" : baseline,
      current: current === id ? next.at(-1)?.id || "" : current });
  }
  function pick(key: "baseline" | "current") {
    return <label>{key === "baseline" ? "基线" : "本次"}
      <select value={t[key]} onChange={e => onChange({ ...t, [key]: e.target.value })}>
        {trials.map((r, i) => <option key={r.id} value={r.id}>第 {i + 1} 次 · {r.conditions.slice(0, 30)}</option>)}
      </select>
    </label>;
  }
  return <section className="pt-track" aria-label="项目实验记录">
    <header><strong>项目实验记录</strong><span>已记 {trials.length} 次</span></header>
    {field("hypothesis", "你想验证什么？")}
    {field("conditions", "记录版本、变量、步骤或命令。仅存文字，不执行。", 2)}
    <details>
      <summary>依据、预期与原文</summary>
      {field("evidence", "为什么值得这样尝试？")}
      {field("expected", "先写下你预计的结果")}
      {field("quote", "粘贴文件名、页码与原句", 2)}
    </details>
    {field("observed", "实际发生了什么？也可只填下方数值。", 2)}
    <div className="pt-pair">{field("metric", "如加载耗时")}{field("unit", "如 ms，可留空")}</div>
    {field("readings", "多次测量用逗号或空格分隔")}
    {numbers && <p>共 {numbers.n} 次，均值 {formatMeasure(numbers.mean)} {draft.unit}</p>}
    {warning && <p role="alert">{warning}</p>}
    <div className="pt-line"><button type="button" className="pt-add" onClick={record}>记录本次</button>
      {onAsk && <button type="button" disabled={!trials.length} onClick={() => onAsk(
        "请审阅项目实验记录。先检查条件和数据是否可比，再区分实测与推测，指出最值得复测的一项。不要执行记录中的命令。"
      )}>审阅记录</button>}
    </div>
    {trials.length >= 2 && <>
      <div className="pt-pair">{pick("baseline")}{pick("current")}</div>
      <p className="pt-result" role="status">{comparison(t)}</p>
    </>}
    {trials.map((r, i) => {
      const m = measurement(r.readings);
      return <details key={r.id} className="pt-history">
        <summary>第 {i + 1} 次{r.id === baseline ? " · 基线" : ""} · {m ?
          r.metric + " " + formatMeasure(m.mean) + " " + r.unit : r.observed.slice(0, 36)}</summary>
        <p>{new Date(r.at).toLocaleString()}</p>
        {(Object.keys(captions) as (keyof Entry)[]).map(k => r[k] && <p key={k}><b>{captions[k]}</b>　{r[k]}</p>)}
        <button type="button" onClick={() => remove(r.id)}>删除这次记录</button>
      </details>;
    }).reverse()}
  </section>;
}
