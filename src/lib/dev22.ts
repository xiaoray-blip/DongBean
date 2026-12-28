import type { Wave22 } from "./rtl22";

export type DevFile22 = { name: string; text: string };
export type DevProject22 = { files: DevFile22[]; entry: string; data: string; params: string };
export type DevRun22 = { project: DevProject22; at: number; ok: boolean; excerpt: string };
export type DevStore22 = DevProject22 & { version: 1; history: DevRun22[] };
export type DevAnswer22 = { ok: boolean; text: string; wave?: Wave22 };
export type DevJob22 = { files: DevFile22[]; entry: string; data: string; params: number[] };
const limit = 196000;
const rtl: DevProject22 = {
  files: [
    {name: "mac.rtl", text: [
      "// 8 位乘法，16 位累加。每行输入推进一个时钟。",
      "input rst:1",
      "input en:1",
      "input a:8",
      "input b:8",
      "reg acc:16 = 0",
      "wire product:16 = a * b",
      "next acc = rst ? 0 : en ? acc + product * param : acc",
      "out sum:16 = acc",
      "out odd:1 = acc & 1"
    ].join("\n")},
    {name: "readme.md", text: "参数为累加倍率，默认 1。改变倍率前可先删掉 expect_sum 列，比较各组波形。\\n切换入口到 check.js，粘贴仿真发布的 CSV 可分析最大值。".replace("\\n", "\n")},
    {name: "check.js", text: [
      "const [header, ...rows] = input.trim().split(/\\r?\\n/)",
      "const column = header.split(',').indexOf('sum')",
      "assert(column >= 0, '请在输入里粘贴有 sum 列的仿真结果')",
      "const sums = rows.map(row => Number(row.split(',')[column]))",
      "module.exports = {samples: sums.length, max: Math.max(...sums)}"
    ].join("\n")}
  ], entry: "mac.rtl", params: "1",
  data: "rst,en,a,b,expect_sum\n1,0,0,0,0\n0,1,2,3,6\n0,1,5,3,21\n0,0,4,3,21\n0,1,6,7,63\n0,1,255,255,65088\n0,1,32,16,64\n1,1,2,3,0"
};
const js: DevProject22 = {
  files: [
    {name: "main.js", text: [
      "const mean = require('./stats.js')",
      "const samples = input.trim().split(/[\\s,，]+/).map(Number)",
      "assert(input.trim() && samples.every(Number.isFinite), '请填写有效数字')",
      "assert(mean([1, 2, 3]) === 2, '均值测试失败')",
      "module.exports = { n: samples.length, mean: mean(samples) * param }"
    ].join("\n")},
    {name: "stats.js", text: [
      "// 在项目内共享函数",
      "module.exports = function mean(values) {",
      "  return values.reduce((a, b) => a + b, 0) / values.length",
      "}"
    ].join("\n")}
  ], entry: "main.js", params: "1, 2, 4", data: "8, 13, 21, 34"
};
/** New projects start empty. Only a named example supplies code and data. */
export function createDev22(example?: "rtl" | "js") {
  const blank: DevProject22 = { files: [{name: "main.js", text: ""}], entry: "main.js", data: "", params: "" };
  const project = example === "rtl" ? rtl : example === "js" ? js : blank;
  return JSON.stringify({version: 1, ...project, history: []});
}
export function validFile22(name: string): boolean {
  return name.length > 0 && name.length <= 128 && name === name.trim() &&
    name.split("/").every(s => s && !s.startsWith(".") && /^[\p{L}\p{N}_.() -]+$/u.test(s));
}
const text = (s: unknown, n: number) => {
  if (typeof s !== "string" || s.length > n || s.includes("\0")) throw Error("开发台的文件或输入超出长度限制。");
  return s;
};
function project(raw: DevProject22): DevProject22 {
  if (!Array.isArray(raw?.files) || raw.files.length < 1 || raw.files.length > 12) throw Error("每个项目支持 1 到 12 个文件。");
  const names = new Set<string>();
  const files = raw.files.map(f => {
    const name = text(f?.name, 128);
    if (!validFile22(name) || names.has(name)) throw Error("请检查文件名，避免重复或路径跳转。");
    names.add(name);
    return {name, text: text(f.text, 40000)};
  });
  const entry = text(raw.entry, 128);
  if (!names.has(entry) || !/\.(js|rtl)$/.test(entry)) throw Error("请选择 .js 或 .rtl 文件作为入口。");
  const out = {files, entry, data: text(raw.data, 24000), params: text(raw.params, 120)};
  if (JSON.stringify(out).length > 88000) throw Error("请精简文件或输入，项目序列化上限 88000 字。");
  return out;
}
export function readDev22(value: string): DevStore22 {
  if (typeof value !== "string" || value.length > 200000) throw Error("无法打开开发台内容。");
  const raw = JSON.parse(value || createDev22()) as DevStore22;
  if (raw?.version !== 1 || !Array.isArray(raw.history) || raw.history.length > 8) throw Error("开发台记录版本或格式不支持。");
  const history = raw.history.map(h => {
    if (!Number.isSafeInteger(h?.at) || h.at < 0 || h.at > 8640000000000000 || typeof h.ok !== "boolean")
      throw Error("运行历史格式错误。");
    return {project: project(h.project), at: h.at, ok: h.ok, excerpt: text(h.excerpt, 800)};
  });
  return {version: 1, ...project(raw), history};
}
export function cleanDev22(value: string): string {
  const clean = JSON.stringify(readDev22(value));
  if (clean.length > limit) throw Error("开发台数据过长。");
  return clean;
}
export function saveDev22(raw: DevStore22, answer?: DevAnswer22): string {
  const current = project(raw);
  const history = raw.history.slice(0, 8);
  if (answer) history.unshift({project:current, ok:answer.ok, at:Date.now(), excerpt:answer.text.slice(0,800)});
  const packed = {version:1, ...current, history};
  while (history.length > 8 || (history.length > 0 && JSON.stringify(packed).length > limit)) history.pop();
  return JSON.stringify(packed);
}
export function prepareDev22(raw: DevProject22, input: string): DevJob22 {
  const p = project(raw);
  const params = p.params.trim().split(/[,，\s]+/).map(x => x ? Number(x) : NaN);
  if (params.length > 12 || !params.every(Number.isFinite)) throw Error("请输入 1 到 12 个有限数字，逗号分隔。");
  if (new Set(params).size !== params.length) throw Error("请去掉重复的扫描参数。");
  return {files:p.files, entry:p.entry, data:text(input || p.data, 24000), params};
}
export function describeDev22(value: string): string {
  const p = readDev22(value);
  return ["执行入口 "+p.entry, "扫描参数 "+p.params,"台内输入（工作流如有输入则替换此项）", p.data,
    ...p.files.map(f => "── " + f.name + " ──\n" + f.text)].join("\n");
}
export async function executeDev22(raw: DevProject22, input = "", signal?: AbortSignal): Promise<DevAnswer22> {
  const job = prepareDev22(raw, input);
  const {default: Sandbox} = await import("../components/dev22Worker?worker&inline");
  signal?.throwIfAborted();
  return new Promise<DevAnswer22>((resolve, reject) => {
    const worker = new Sandbox();
    function close() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      worker.terminate();
    }
    function stop() { close(); reject(Error("已停止，隔离环境已释放。")); }
    const timer = setTimeout(() => { close(); reject(Error("运行超时，已关闭隔离环境。")); }, 3400);
    signal?.addEventListener("abort", stop, {once:true});
    worker.onmessage = e => { close(); resolve(e.data); };
    worker.onerror = () => { close(); reject(Error("隔离环境意外中止。")); };
    try { worker.postMessage(job); } catch(e) { close(); reject(e); }
  });
}
/** Call only after explicit run approval. No device actions or automatic writes. */
export async function runDev22(value: string, input: string, signal?: AbortSignal): Promise<string> {
  const answer = await executeDev22(readDev22(value), input, signal);
  if (!answer.ok) throw Error(answer.text.slice(0,500));
  return answer.text;
}
