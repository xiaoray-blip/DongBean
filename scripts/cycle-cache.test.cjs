"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { buildSync } = require("esbuild");

const source = buildSync({
  stdin: {
    resolveDir: resolve(__dirname, "../src/lib/service"),
    contents: [
      'export { precompute } from "./cycle/precompute";',
      'export { ResultCache } from "./cycle/cache";',
      'export { registry } from "./platform/registry";',
      'export { execute } from "./platform/execute";'
    ].join("\n")
  },
  // No worker may run while testing input-only transforms.
  external: ["*?worker&inline"], write: false, bundle: true, format: "cjs", platform: "node"
}).outputFiles[0].text;
const mod = { exports: {} };
new Function("module", "require", source)(mod, require);
const { ResultCache, registry, execute } = mod.exports;

async function catalog(platform) {
  const rows = await registry({ guard() {}, blocked: () => false, platform }, { signal: new AbortController().signal });
  return new Map(rows.map(adapter => [adapter.capability.id, adapter]));
}
function design(...steps) {
  const ids = new Set(steps.map(([id]) => id));
  const fields = new Set(steps.flatMap(([, , from]) => from).filter(key => !ids.has(key)));
  return {
    title: "示例", summary: "处理输入", version: 1,
    fields: [...fields].map(id => ({ id, type: "textarea", label: id, required: true })),
    steps: steps.map(([id, op, from, columns]) => ({ id, op, from, label: id, columns })),
    views: [...ids].map(from => ({ id: "view_" + from, from, label: from, type: "text" }))
  };
}
function fixture(t) {
  let now = 0;
  const cache = new ResultCache(() => now);
  t.after(() => cache.reset());
  async function run(d, inputs, { adapters, req, hooks } = {}) {
    let hits = 0, guards = 0;
    const seen = [];
    const result = await execute(d, { action: "platform", event: "run", taskId: "one", version: d.version, inputs, ...req },
      adapters ?? await catalog(), {
        cache, signal: new AbortController().signal, guard: () => guards++,
        observed: (cap, success) => seen.push([cap.id, success]), reused: () => hits++, ...hooks
      });
    return { hits, guards, seen, result };
  }
  return { cache, run, advance(ms) { now += ms; } };
}

test("跨目录刷新复用已验证的纯步骤，变更只影响该分支和它的下游", async t => {
  const { run, cache } = fixture(t);
  const d = design(["clean", "local.trim", ["a"]], ["dedup", "local.unique", ["clean"]],
    ["total", "local.count", ["b"]]);
  const inputs = { a: " first  \nfirst ", b: "字数" };
  const first = await run(d, inputs);
  const again = await run(d, inputs);
  assert.equal(first.hits, 0);
  assert.equal(again.hits, 3);
  assert.equal(again.guards, 6);
  assert.deepEqual(again.seen, first.seen);
  assert.deepEqual(again.result, first.result);
  assert.equal(again.result.outputs.dedup, "first");
  assert.equal(JSON.stringify(cache).includes("first"), false);
  const changed = await run(d, { ...inputs, a: "first\nfirst" });
  assert.equal(changed.hits, 1); // Even if trimmed text is identical, its source changed.
  assert.deepEqual(changed.result, first.result);
});

test("列参数、修订、任务和算子变更均不能沿用旧结果", async t => {
  const { run } = fixture(t);
  const d = design(["out", "local.column", ["a"], ["甲"]]);
  const inputs = { a: "甲\t乙\n1\t2" };
  assert.equal((await run(d, inputs)).result.outputs.out, "1");
  assert.equal((await run(d, inputs)).hits, 1);
  d.steps[0].columns = ["乙"];
  const changed = await run(d, inputs);
  assert.equal(changed.hits, 0);
  assert.equal(changed.result.outputs.out, "2");
  d.version++;
  assert.equal((await run(d, inputs)).hits, 0);
  assert.equal((await run(d, inputs, { req: { taskId: "two" } })).hits, 0);
  d.steps[0].op = "local.groupCount";
  assert.equal((await run(d, inputs, { req: { taskId: "two" } })).hits, 0);
});

test("新实现、仿冒本机名称与权限变化均不能获取可信标记", async t => {
  const { run } = fixture(t);
  const d = design(["out", "local.upper", ["a"]]);
  const inputs = { a: "hello" };
  const adapters = await catalog();
  await run(d, inputs);
  const local = adapters.get("local.upper");
  const original = local.run;
  local.run = () => "replacement";
  const changed = await run(d, inputs, { adapters });
  assert.equal(changed.result.outputs.out, "replacement");
  assert.equal(changed.hits, 0);
  local.run = original;
  await run(d, inputs);
  local.capability.permission = "confirm";
  assert.equal((await run(d, inputs, { adapters })).hits, 0);
  await run(d, inputs);
  local.capability.permission = "local";
  adapters.set("local.upper", { ...local });
  assert.equal((await run(d, inputs, { adapters })).hits, 0);
  local.capability.available = false;
  await assert.rejects(run(d, inputs, { adapters }), /停用/);
});

test("每次重新调用保存的宿主工具，读取的内容及其所有派生结果均不进入缓存", async t => {
  const { run } = fixture(t);
  const d = design(["source", "host.saved", ["a"]], ["upper", "local.upper", ["source"]],
    ["clean", "local.trim", ["upper"]]);
  let calls = 0;
  const platform = {
    inventory: async () => [{
      id: "host.saved", op: "useSoftware", domain: "software", label: "示例", description: "示例",
      available: true, permission: "sandbox", input: "text", output: "text"
    }],
    run: async () => ++calls > 2 ? "new" : "same"
  };
  for (const text of ["SAME", "SAME", "NEW"]) {
    const out = await run(d, { a: "input" }, { adapters: await catalog(platform) });
    assert.equal(out.hits, 0);
    assert.equal(out.result.outputs.clean, text);
  }
  assert.equal(calls, 3);
});

test("每次重新验证输入、授权和输出，失败的运行不能发布部分缓存", async t => {
  const { run } = fixture(t);
  const d = design(["upper", "local.upper", ["a"]], ["total", "local.count", ["upper"]]);
  const inputs = { a: "ok" };
  const adapters = await catalog();
  let checks = 0;
  adapters.get("local.count").verify = () => { checks++; return false; };
  await assert.rejects(run(d, inputs, { adapters }), /未通过验证/);
  assert.equal((await run(d, inputs)).hits, 0);
  await assert.rejects(run(d, inputs, { adapters }), /未通过验证/);
  assert.equal(checks, 2);
  await assert.rejects(run(d, { a: "" }), /必填/);
  let guards = 0;
  await assert.rejects(run(d, inputs, { hooks: {
    guard() { if (++guards >= 2) throw Error("权限已撤回"); }
  } }), /权限已撤回/);
});

test("五分钟到期、主动清除、隐私与静默不会给旧结果续期", async t => {
  const { run, cache, advance } = fixture(t);
  const d = design(["out", "local.upper", ["a"]]);
  const inputs = { a: "abc" };
  await run(d, inputs);
  advance(299_999);
  assert.equal((await run(d, inputs)).hits, 1);
  advance(1);
  assert.equal((await run(d, inputs)).hits, 0);
  cache.reset();
  assert.equal((await run(d, inputs)).hits, 0);
  for (const req of [{ private: true }, { quiet: true }]) {
    assert.equal((await run(d, inputs, { req })).hits, 0);
    assert.equal((await run(d, inputs)).hits, 0);
  }
  await run(d, inputs, { hooks: { observed: () => cache.reset() } });
  assert.equal((await run(d, inputs)).hits, 0);
});

test("过大的条目与多行记录不复用，仍按本次输入生成结果", async t => {
  const { run } = fixture(t);
  const d = design(["out", "local.upper", ["a"]]);
  const inputs = { a: "x".repeat(65536) };
  await run(d, inputs);
  assert.equal((await run(d, inputs)).hits, 0);
  const repeated = { ...design(["out", "local.record", ["a"]]), repeat: true };
  for (const a of ["second", "changed"]) {
    const out = await run(repeated, {}, { req: { rows: [{ a: "first" }, { a }] } });
    assert.equal(out.hits, 0);
    assert.equal(out.result.outputs.out, "a\nfirst\n" + a);
  }
});

function preview(t) {
  const f=fixture(t);
  const d=design(["first","local.trim",["a"]],["only","local.unique",["first"]],["other","local.upper",["b"]]);
  const req={action:"platform",event:"precompute",taskId:"one",version:1,inputs:{a:" x \nx",b:"item"}};
  const host={guard(){},foreground:()=>true,blocked:()=>false,sensitive:x=>x.includes("private"),
    feedback:async req=>{assert.equal(req.event,"read");return {platform:{paused:false}}},
    get platform(){throw Error("no bridge access")}};
  let job;
  const scheduler={
    defer(key,p,work){assert.equal(p,3);job={key,work,token:new AbortController()}},
    cancel(key){if(job?.key===key){job.token.abort();job=undefined}}
  };
  return {d,req,host,cache:f.cache,queue:()=>mod.exports.precompute(scheduler,f.cache,d,req,host,()=>false),
    idle:()=>job?.work(job.token.signal),run:()=>f.run(d,req.inputs)};
}

test("P3 提前试算，首次运行直接命中，改动仅影响下游",async t=>{
  const f=preview(t);
  assert.equal(f.queue(),true);
  await f.idle();
  const first=await f.run();
  assert.equal(first.hits,3);
  assert.equal(first.result.outputs.only,"x");
  f.req.inputs.a=" y \ny";
  const second=await f.run();
  assert.equal(second.hits,1);
  assert.equal(second.result.outputs.only,"y");
});

test("不合格的输入、版本和能力均不交给调度器",t=>{
  const f=preview(t);
  for(const extra of [{version:2},{rows:[]},{private:true},{quiet:true},{inputs:{a:"private",b:"x"}},
    {inputs:{a:"x".repeat(8200),b:"y"}},{inputs:{a:"x"}},{event:"run"}]){
    const g=preview(t);
    Object.assign(g.req,extra);
    assert.equal(g.queue(),false);
  }
  for(const op of ["local.record","host.sample","local.fit","local.links","local.fake"]){
    f.d.steps[0].op=op;
    assert.equal(f.queue(),false);
  }
});

test("排队、执行和提交后撤回均不发布试算，前台缓存独立",async t=>{
  for(const phase of ["queued","running","published"]){
    const f=preview(t);
    assert.ok(f.queue());
    const pending=phase==="queued"?undefined:f.idle();
    if(phase==="published")await pending;
    f.cache.discardPreview();
    if(phase==="running")await assert.rejects(pending);
    assert.equal((await f.run()).hits,0);
    f.cache.discardPreview();
    assert.equal((await f.run()).hits,3);
  }
});

test("排队后环境失效或步骤验证失败时没有试算残留",async t=>{
  const f=preview(t);
  f.queue();f.host.foreground=()=>false;
  await assert.rejects(f.idle());
  f.host.foreground=()=>true;
  f.d.steps[2].op="local.chart";
  f.queue();await assert.rejects(f.idle());
  f.d.steps[2].op="local.upper";
  assert.equal((await f.run()).hits,0);
});

test("同一任务的旧快照不会覆盖更新的输入",async t=>{
  const f=preview(t);
  f.queue();const first=f.idle();f.req.inputs.a="new";f.queue();
  await assert.rejects(first);
  await f.idle();
  const {hits,result}=await f.run();
  assert.equal(hits,3);
  assert.equal(result.outputs.only,"new");
});

test("尚未载入设置、读取失败及已持久化暂停均不能发布预计算",async t=>{
  for(const platform of [undefined,{}, {paused:true}]){
    const f=preview(t);
    f.host.feedback=async()=>({platform});
    assert.ok(f.queue());await f.idle();
    assert.equal((await f.run()).hits,0);
  }
  const f=preview(t);
  f.host.feedback=async()=>{throw Error("unavailable")};
  f.queue();await assert.rejects(f.idle());
  assert.equal((await f.run()).hits,0);
});
