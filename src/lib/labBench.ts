type Point = { x: number; y: number };
export type Launch = { speed: number; angle: number; gravity: number; drag: number };
const pretty = (x: number, precision = 4) => Number(x.toPrecision(precision)).toString();

/** Exact flight with dv/dt = -k v - g e_y, flat ground, no wind. */
export function trajectory(p: Launch) {
  if (!p || ![p.angle, p.speed, p.gravity, p.drag].every(Number.isFinite) ||
      p.angle < 5 || p.angle > 85 || p.speed < 1 || p.speed > 60 ||
      p.gravity < 1 || p.gravity > 25 || p.drag < 0 || p.drag > 1)
    throw Error("初速度须为 1–60 m/s，发射角为 5–85°，重力为 1–25 m/s²，阻力系数为 0–1 /s。");
  const a = p.angle * Math.PI / 180;
  const vx = p.speed * Math.cos(a), vy = p.speed * Math.sin(a);
  const g = p.gravity, k = p.drag;
  function at(t: number): Point {
    const integral = k ? -Math.expm1(-k * t) / k : t;
    // Avoid cancellation in (t - integral) when the drag is nearly zero.
    const z = k * t;
    const drop = Math.abs(z) < 0.0001
      ? g * t * t * (0.5 - z * (1/6 - z * (1/24 - z/120)))
      : g * (t - integral) / k;
    return { x: vx * integral, y: Math.max(0, vy * integral - drop) };
  }
  const apex = k ? Math.log1p(k * vy / g) / k : vy / g;
  let lo = apex, hi = 2 * vy / g;
  // The second ground crossing is after the apex and no later than in vacuum.
  if (k) {
    for (let j = 0; j < 54; j++) {
      const mid = (lo + hi) / 2;
      if (at(mid).y > 0) lo = mid;
      else hi = mid;
    }
  }
  const points = Array.from({ length: 97 }, (_, i) => at(hi * i / 96));
  return { params: p, at, points, time: hi, range: at(hi).x, peak: at(apex) };
}
type Flight = ReturnType<typeof trajectory>;

function describe(f: Flight) {
  const p = f.params;
  return "初速 " + p.speed + " m/s，角度 " + p.angle + "°，g=" + p.gravity +
    " m/s²，k=" + p.drag + " /s，射程 " + pretty(f.range) + " m，最高 " +
    pretty(f.peak.y) + " m，飞行 " + pretty(f.time) + " s。";
}

const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;
function parseValue(raw: string) {
  const n = Number(raw);
  return decimal.test(raw) && Number.isFinite(n) && Math.abs(n) <= 1e8 && (n === 0 || Math.abs(n) >= 1e-8)
    ? n : NaN;
}

/** A real two-parameter least-squares fit. No model call or external dependency. */
export function fitLine(raw: string) {
  if (typeof raw !== "string" || raw.length > 10000) throw Error("请提供 1 万字以内的数据。");
  const points: Point[] = [];
  const lines = raw.trim().split(/\r\n?|\n|[；;]/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const columns = lines[i].trim().split(/\s*[,，]\s*|\s+/);
    const [x, y] = columns.map(parseValue);
    if (columns.length !== 2 || !Number.isFinite(x) || !Number.isFinite(y))
      throw new Error("第 " + (i + 1) + " 行需要两个有效数字，例如 2, 4.5。");
    points.push({ x, y });
  }
  const n = points.length;
  if (n < 2 || n > 200) throw new Error("请输入 2 至 200 组数据。");
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  const min = Math.min(...points.map(p => p.x)), max = Math.max(...points.map(p => p.x));
  if (max - min < 1e-8) throw new Error("x 取值太接近，至少有两个 x 应相差 0.00000001 或更多。");
  const xx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  const xy = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const slope = xy / xx, offset = my - slope * mx;
  const predict = (v: number) => my + slope * (v - mx);
  const sse = points.reduce((s, p) => s + (p.y - predict(p.x)) ** 2, 0);
  const sst = points.reduce((s, p) => s + (p.y - my) ** 2, 0);
  const constant = points.every(p => p.y === points[0].y);
  return { points, min, max, slope, offset, predict, rmse: Math.sqrt(sse / n), r2: constant ? null : 1 - sse / sst };
}

export type BenchInput = ({kind: "trajectory"} & Launch) | {kind: "fit"; data: string; x?: number};

/** Transport-safe experiment results. No callbacks or UI state in the returned document. */
export function benchV2(input: BenchInput) {
  if (input?.kind === "trajectory") {
    const {speed, angle, gravity, drag} = input;
    const f = trajectory({speed, angle, gravity, drag});
    return {
      kind: input.kind, params: f.params, points: f.points, time: f.time, range: f.range, peak: f.peak,
      summary: "同高起落、无风、线性空气阻力。"+describe(f)
    };
  }
  if (input?.kind !== "fit") throw Error("请选择抛体模拟或直线拟合。");
  const {data, x} = input;
  if (x !== undefined && (typeof x !== "number" || !Number.isFinite(parseValue(String(x)))))
    throw Error("预测点需要一个有效的数值。");
  const fit = fitLine(data);
  const {points, min, max, slope, offset, rmse, r2} = fit;
  const prediction = x === undefined ? null : {x, y: fit.predict(x), outside: x < min || x > max};
  const formula = "ŷ = " + pretty(slope, 6) + " x " + (offset < 0 ? "− " : "+ ") + pretty(Math.abs(offset), 6);
  const summary = [
    "最小二乘直线回归，" + points.length + " 对数据，x 范围 [" + min + ", " + max + "]。",
    formula + "，训练集 RMSE=" + pretty(rmse) + "，R²=" + (r2 === null ? "未定义" : pretty(r2, 5)) + "。",
    prediction ? "x=" + x + " 的预测值为 " + pretty(prediction.y, 6) +
      (prediction.outside ? "，属于外推，结果可能不可靠。" : "。") : ""
  ].join("");
  return {kind: input.kind, points, min, max, slope, offset, rmse, r2, prediction, summary};
}
