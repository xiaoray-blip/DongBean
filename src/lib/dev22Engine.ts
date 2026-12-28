import type {QuickJSWASMModule} from "quickjs-emscripten-core";
import type {DevAnswer22, DevJob22} from "./dev22";
import {simulate22} from "./rtl22";

// This entire module system is guest code. It only receives strings copied
// into the guest heap. No host callback or module loader is ever installed.
const bootstrap = String.raw`
(function(serialized) {
  "use strict";
  const {files, entry, data, param, cap} = JSON.parse(serialized);
  const sources = new Map(files.map(f => [f.name, f.text]));
  const modules = new Map();
  function assert(condition, message) {
    if (!condition) throw Error(message || "断言失败");
  }
  function load(name) {
    if (modules.has(name)) return modules.get(name).exports;
    if (!sources.has(name)) throw Error("项目内找不到 " + name);
    const source = sources.get(name);
    if (!name.endsWith(".js")) return name.endsWith(".json") ? JSON.parse(source) : source;
    const dir = name.slice(0, name.lastIndexOf("/") + 1);
    const mod = {exports:{}};
    modules.set(name, mod);
    function require(key) {
      if (typeof key !== "string" || !key.startsWith("./") || key.split("/").includes(".."))
        throw Error("仅可读取项目内的相对模块，如 ./stats.js");
      return load(dir + key.slice(2));
    }
    const run = new Function("module","exports","require","input","param","assert","print", '"use strict";\n' + source);
    const returned = run(mod, mod.exports, require, data, param, assert, print);
    if (returned !== undefined) mod.exports = returned;
    return mod.exports;
  }
  function format(v) {
    if (typeof v === "string") return v;
    return JSON.stringify(v, null, 2) ?? String(v);
  }
  let lines = "";
  function print(...args) {
    lines += args.map(format).join(" ") + "\n";
    if (lines.length > cap) throw Error("打印内容过长，请只输出摘要。");
  }
  const result = load(entry);
  const rendered = format(result);
  const text = lines && rendered === "{}" ? lines.trimEnd() : lines + rendered;
  if (typeof text !== "string" || text.length > cap) throw Error("输出过长，请只返回摘要。");
  return text;
})(__job)
`;

export async function runJob22(job: DevJob22, createEngine: () => Promise<QuickJSWASMModule>): Promise<DevAnswer22> {
  if (job.entry.endsWith(".rtl")) {
    const wave = simulate22(job.files.find(f=>f.name===job.entry)!.text,job.data,job.params);
    const csv = [["param","cycle",...wave.names].join(","),...wave.rows.map(r=>r.join(","))].join("\n");
    if (csv.length > 40000) throw Error("请精简波形后再试。");
    return {ok: !wave.failures.length, text: wave.failures.length ?
      wave.failures.slice(0,12).join("\n")+"\n\n"+csv : csv, wave};
  }
  const engine = await createEngine();
  const totalDeadline = performance.now() + 1800;
  const rows: string[] = [];
  for (const param of job.params) {
    const rt = engine.newRuntime();
    rt.setMemoryLimit(12*1024*1024);
    rt.setMaxStackSize(256*1024);
    const vm = rt.newContext();
    const deadline = Math.min(performance.now()+250,totalDeadline);
    rt.setInterruptHandler(()=>performance.now() >= deadline);
    try {
      const cap = Math.floor(12000 / job.params.length);
      const payload = JSON.stringify({files:job.files,entry:job.entry,data:job.data,param,cap});
      vm.newString(payload).consume(h=>vm.setProp(vm.global,"__job",h));
      const result = vm.evalCode(bootstrap, "project-runner.js", {type:"global"});
      if (result.error) {
        const msg = result.error.consume(h=>vm.getString(h)).slice(0,400);
        if (performance.now()>=deadline || msg.includes("interrupted")) throw Error("运行超过时间限制，已结束。");
        if (/out of memory/i.test(msg)) throw Error("超出 12 MiB 内存限制。");
        throw Error(msg || "脚本出错。");
      }
      const answer = result.value.consume(h=>vm.getString(h));
      if (answer.length > cap) throw Error("输出过长。");
      rows.push(job.params.length === 1 ? answer : "param = " + param + "\n" + answer);
    } catch (e) {
      throw Error("参数 " + param + " · " + (e as Error).message);
    } finally {
      vm.dispose(); rt.dispose();
    }
  }
  return {ok:true,text:rows.join("\n\n")};
}
