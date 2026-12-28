import { useEffect, useMemo, useRef, useState } from "react";
import "./LabBench.css";

type Props = { onContext: (text: string) => void };
type Point = { x: number; y: number };
import {trajectory, fitLine, type Launch} from "../lib/labBench";
const initial: Launch = { speed: 20, angle: 45, gravity: 9.81, drag: 0 };
const pretty = (x: number, precision = 4) => Number(x.toPrecision(precision)).toString();

type Flight = ReturnType<typeof trajectory>;

function describe(f: Flight) {
  const p = f.params;
  return "初速 " + p.speed + " m/s，角度 " + p.angle + "°，g=" + p.gravity +
    " m/s²，k=" + p.drag + " /s，射程 " + pretty(f.range) + " m，最高 " +
    pretty(f.peak.y) + " m，飞行 " + pretty(f.time) + " s。";
}

function useSummary(active: boolean, text: string, onContext: Props["onContext"]) {
  const callback = useRef(onContext);
  useEffect(() => { callback.current = onContext; }, [onContext]);
  useEffect(() => {
    if (!active) return;
    callback.current(text);
  }, [active, text]);
}

type Bounds = { minX: number; maxX: number; minY: number; maxY: number };
function plot({ minX, maxX, minY, maxY }: Bounds) {
  const x = (v: number) => 48 + (v - minX) / (maxX - minX) * 235;
  const y = (v: number) => 136 - (v - minY) / (maxY - minY) * 117;
  const xy = (p: Point) => x(p.x).toFixed(2) + "," + y(p.y).toFixed(2);
  const tick = (v: number) => {
    const text = pretty(v, 3);
    return text.length <= 7 ? text : v.toExponential(1).replace("e+", "e");
  };
  const grid = [0, .5, 1].map(f => {
    const a = minX + f * (maxX - minX), b = minY + f * (maxY - minY);
    return <g key={f}>
      <path className="lb-grid" d={"M48 " + y(b) + "H283 M" + x(a) + " 19V136"} />
      <text x="43" y={y(b) + 4} textAnchor="end">{tick(b)}</text>
      <text x={x(a)} y="152" textAnchor={f === 1 ? "end" : "middle"}>{tick(a)}</text>
    </g>;
  });
  return { x, y, xy, grid };
}

function Shot({ active, onContext }: Props & { active: boolean }) {
  const [params, setParams] = useState(initial);
  const [history, setHistory] = useState<Flight[]>([]);
  const [progress, setProgress] = useState(1);
  const [sequence, setSequence] = useState(0);
  const [overlay, setOverlay] = useState(true);
  const flight = useMemo(() => trajectory(params), [params]);
  const previous = overlay ? history.find(f => describe(f) !== describe(flight)) : undefined;
  const current = flight.at(flight.time * progress);
  const chart = plot({
    minX: 0, minY: 0, maxX: Math.max(flight.range, previous?.range || 0),
    maxY: Math.max(flight.peak.y, previous?.peak.y || 0)
  });
  const summary = [
    "抛体模拟，同高起落、无风，空气阻力加速度是 −k 乘速度向量。",
    "当前参数与计算值：" + describe(flight),
    ...history.slice(0, 3).map((f, i) => "记录 " + (history.length - i) + "：" + describe(f))
  ].join("\n");
  useSummary(active, summary, onContext);

  useEffect(() => {
    if (!active || !sequence || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setProgress(1);
      return;
    }
    const begin = performance.now();
    let id = requestAnimationFrame(step);
    function step(now: number) {
      const fraction = Math.min(1, Math.max(0, (now - begin) / 2200));
      setProgress(fraction);
      if (fraction < 1) id = requestAnimationFrame(step);
    }
    return () => cancelAnimationFrame(id);
  }, [sequence, active]);

  function change(p: Partial<Launch>) {
    setSequence(0);
    setProgress(1);
    setParams(old => ({ ...old, ...p }));
  }
  function fire() {
    setHistory(old => [flight, ...old].slice(0, 6));
    setProgress(0);
    setSequence(s => s + 1);
  }
  function slider(field: keyof Launch, title: string, unit: string, min: number, max: number, step: number) {
    return <label className="lb-param">
      <span>{title}</span>
      <input aria-label={title} type="range" min={min} max={max} step={step} value={params[field]}
        onChange={e => change({ [field]: Number(e.currentTarget.value) })} />
      <output>{params[field]} {unit}</output>
    </label>;
  }
  return <section hidden={!active}>
    <div className="lb-key"><span>高度 · m</span>
      {previous && <span className="lb-compare">虚线对照</span>}<span>水平距离 · m</span>
    </div>
    <svg className="lb-chart" role="img" aria-label={describe(flight)} viewBox="0 0 310 162">
      {chart.grid}
      {previous && <polyline className="lb-previous" points={previous.points.map(chart.xy).join(" ")} />}
      <path className="lb-fill" d={"M" + flight.points.map(chart.xy).join(" L") + " Z"} />
      <polyline className="lb-track" points={flight.points.map(chart.xy).join(" ")} />
      <circle className="lb-point" cx={chart.x(flight.peak.x)} cy={chart.y(flight.peak.y)} r="3.5" />
      <circle className="lb-ball" cx={chart.x(current.x)} cy={chart.y(current.y)} r="5" />
    </svg>
    <div className="lb-stats">
      <span>射程<b>{pretty(flight.range)} m</b></span>
      <span>最高点<b>{pretty(flight.peak.y)} m</b></span>
      <span>飞行时间<b>{pretty(flight.time)} s</b></span>
    </div>
    {slider("speed", "初速度", "m/s", 1, 60, 1)}
    {slider("angle", "发射角", "°", 5, 85, 1)}
    {slider("gravity", "重力", "m/s²", 1, 25, .01)}
    <div className="lb-row">
      <label className="lb-check"><input type="checkbox" checked={params.drag > 0}
        onChange={e => change({ drag: e.currentTarget.checked ? .15 : 0 })} />线性空气阻力</label>
      <button type="button" className="lb-link" onClick={() => change(initial)}>恢复默认</button>
    </div>
    {params.drag > 0 && slider("drag", "阻力系数", "/s", .01, 1, .01)}
    <p className="lb-note">同高起落，忽略风。两轴独立缩放，动画约 2 秒。</p>
    <button type="button" className="lb-main" onClick={fire}>发射并记录</button>
    {history.length > 0 && <div className="lb-log">
      <div className="lb-row">
        <strong>最近 {history.length} 次</strong>
        <label className="lb-check"><input type="checkbox" checked={overlay}
          onChange={e => setOverlay(e.currentTarget.checked)} />叠加上组</label>
        <button type="button" className="lb-link" onClick={() => setHistory([])}>清空记录</button>
      </div>
      {history.map((f, i) => <button type="button" className="lb-record" key={i}
        aria-label={"载入 " + describe(f)} onClick={() => change(f.params)}>
        <span>{f.params.speed} m/s · {f.params.angle}° · g {f.params.gravity} · k {f.params.drag}</span>
        <b>{pretty(f.range)} m ↖</b>
      </button>)}
      <p className="lb-note">点记录重现参数。保留最近六次，右侧为射程。</p>
    </div>}
  </section>;
}

const example = "1, 2\n2, 4.5\n3, 5.5\n4, 8\n5, 10.5";
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;
function parseValue(raw: string) {
  const n = Number(raw);
  return decimal.test(raw) && Number.isFinite(n) && Math.abs(n) <= 1e8 && (n === 0 || Math.abs(n) >= 1e-8)
    ? n : NaN;
}

type Fit = ReturnType<typeof fitLine>;

function FitPlot({ fit, x }: { fit: Fit; x: number }) {
  const show = Number.isFinite(x);
  const minX = show ? Math.min(x, fit.min) : fit.min;
  const maxX = show ? Math.max(x, fit.max) : fit.max;
  const values = [...fit.points.map(p => p.y), fit.predict(minX), fit.predict(maxX)];
  const low = Math.min(...values), high = Math.max(...values);
  const pad = (high - low || Math.max(1, Math.abs(low))) * .1;
  const chart = plot({ minX, maxX, minY: low - pad, maxY: high + pad });
  return <svg className="lb-chart" role="img" aria-label="散点为已知数据，直线为拟合，橙点为预测" viewBox="0 0 310 162">
    {chart.grid}
    <line className="lb-track" x1={chart.x(minX)} x2={chart.x(maxX)}
      y1={chart.y(fit.predict(minX))} y2={chart.y(fit.predict(maxX))} />
    {fit.points.map((p, i) => <g key={i}>
      <line className="lb-previous" x1={chart.x(p.x)} x2={chart.x(p.x)}
        y1={chart.y(p.y)} y2={chart.y(fit.predict(p.x))} />
      <circle className="lb-point" cx={chart.x(p.x)} cy={chart.y(p.y)} r="3.5">
        <title>{"x = " + p.x + "，y = " + p.y}</title>
      </circle>
    </g>)}
    {show && <circle className="lb-ball" cx={chart.x(x)} cy={chart.y(fit.predict(x))} r="5" />}
  </svg>;
}

function Regression({ active, onContext }: Props & { active: boolean }) {
  const [input, setInput] = useState(example);
  const [trained, setTrained] = useState<{ raw: string; fit: Fit }>(() => ({ raw: example, fit: fitLine(example) }));
  const [error, setError] = useState("");
  const [target, setTarget] = useState("6");
  const x = parseValue(target.trim());
  const fit = trained.raw === input ? trained.fit : null;
  function train(text: string) {
    try {
      setTrained({ raw: text, fit: fitLine(text) });
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "请检查数据格式。");
    }
  }
  const formula = fit ? "ŷ = " + pretty(fit.slope, 6) + " x " + (fit.offset < 0 ? "− " : "+ ") +
    pretty(Math.abs(fit.offset), 6) : "";
  const r2 = fit?.r2 == null ? "未定义" : pretty(fit.r2, 5);
  const valid = Number.isFinite(x);
  const prediction = fit && valid ? pretty(fit.predict(x), 6) : "";
  const outside = fit && valid && (x < fit.min || x > fit.max);
  const context = fit ? [
    "最小二乘直线回归，" + fit.points.length + " 对数据，x 范围 [" + fit.min + ", " + fit.max + "]。",
    formula + "，训练集 RMSE=" + pretty(fit.rmse) + "，R²=" + r2 + "。",
    valid ? "x=" + x + " 的预测值为 " + prediction + (outside ? "，属于外推。" : "。") : ""
  ].join("") : "用户正在编辑线性回归的数据，还没有得到这批数据的拟合结果。";
  useSummary(active, context, onContext);
  return <section hidden={!active}>
    <div className="lb-row">
      <strong>训练数据</strong>
      <button type="button" className="lb-link" onClick={() => {
        setInput(example); setTarget("6"); train(example);
      }}>载入示例</button>
    </div>
    <label className="lb-note">每行一对 x, y，用逗号或空格分隔。
      <textarea className="lb-samples" rows={5} maxLength={10000} spellCheck={false}
        value={input} onChange={e => { setInput(e.currentTarget.value); setError(""); }} />
    </label>
    {error && <p className="lb-error" role="alert">{error}</p>}
    <button type="button" className="lb-main" onClick={() => train(input)}>
      {fit ? "重新拟合直线" : "训练线性模型"}
    </button>
    {fit && <>
      <div className="lb-key"><span>纵轴 y · 横轴 x</span><span className="lb-compare">橙点为预测</span></div>
      <FitPlot fit={fit} x={x} />
      <div className="lb-formula">{formula}</div>
      <div className="lb-stats">
        <span>样本数<b>{fit.points.length}</b></span>
        <span>均方根误差<b>{pretty(fit.rmse)}</b></span>
        <span>R²<b>{r2}</b></span>
      </div>
      <label className="lb-row lb-forecast">输入 x
        <input type="text" aria-label="要预测的 x" value={target} maxLength={24} inputMode="decimal"
          onChange={e => setTarget(e.currentTarget.value)} />
        <output>{prediction ? "预测 " + prediction : "请输入有效数字"}</output>
      </label>
      <p className="lb-note">{outside ? "预测点超出样本范围，外推可能不可靠。" : ""}
        误差在训练数据上计算。{fit.r2 === null && "所有 y 相同，R² 未定义。"}</p>
    </>}
  </section>;
}

export function LabBench({ onContext }: Props) {
  const [page, setPage] = useState<"shot" | "fit">("shot");
  return <div className="lb-bench">
    <div className="lb-toggle" role="group" aria-label="实验类型">
      <button type="button" aria-pressed={page === "shot"} onClick={() => setPage("shot")}>抛体轨迹</button>
      <button type="button" aria-pressed={page === "fit"} onClick={() => setPage("fit")}>线性回归</button>
    </div>
    <Shot active={page === "shot"} onContext={onContext} />
    <Regression active={page === "fit"} onContext={onContext} />
  </div>;
}
