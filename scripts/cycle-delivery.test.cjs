"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { buildSync } = require("esbuild");

const source = buildSync({
  stdin: {
    resolveDir: resolve(__dirname, "../src/lib/service"),
    contents: [
      'export { ValidationError, validateRequest } from "./protocol";',
      'export { ResultCache } from "./cycle/cache";',
      'export { registry } from "./platform/registry";',
      'export { execute } from "./platform/execute";',
      'export { PlatformService } from "./platform/platform";'
    ].join("\n")
  },
  external: ["*?worker&inline"], write: false, bundle: true, format: "cjs", platform: "node"
}).outputFiles[0].text;
const mod = { exports: {} };
new Function("module", "require", source)(mod, require);
const { ValidationError, validateRequest, ResultCache, registry, execute, PlatformService } = mod.exports;

const step = (id, op, key) => ({ id, op, from: [key], label: id });
const view = (from, type = "text") => ({ id: "v_" + from + "_" + type, label: from, from, type });
const design = () => ({
  version: 1, title: "分支示例", summary: "文本处理与汇总",
  fields: ["a", "b"].map(id => ({ id, label: id, type: "textarea", required: true })),
  steps: [
    step("hidden", "local.upper", "a"), step("ready", "local.lower", "hidden"),
    step("size", "local.count", "a"), step("ancestor", "local.trim", "b"),
    step("ordered", "local.sort", "ancestor"), step("summary", "local.describe", "ordered")
  ],
  views: [view("ready"), view("ready", "list"), view("size", "metrics"), view("ancestor"), view("summary", "metrics")]
});
const inputs = { a: "AbC", b: "非数字" };
async function fixture(t, platform) {
  const controller = new AbortController();
  const { signal } = controller;
  const rows = await registry({ guard() {}, blocked: () => false, platform }, { signal });
  const catalog = new Map(rows.map(a => [a.capability.id, a]));
  const cache = new ResultCache();
  t.after(() => cache.reset());
  const taskId = randomUUID(), d = design();
  const observed = [], partial = [], hits = [];
  const run = (options = {}, hooks = {}) => execute(d,
    { action: "platform", event: "run", taskId, version: d.version, inputs, ...options },
    catalog, {
      cache, signal, guard() {}, observed: (cap, success) => observed.push([cap.id, success]),
      partial: checked => partial.push(checked), reused: () => hits.push(true), ...hooks
    });
  const split = (options, hooks) => run({ allowPartial: true, ...options }, hooks);
  return { run, split, d, catalog, observed, partial, hits, controller };
}

test("只有本次明确允许拆分才交付独立视图，隐藏步骤、失败祖先和重复视图均不泄露", async t => {
  const f = await fixture(t);
  for (const options of [{}, { allowPartial: false }, { allowPartial: 1 }, { allowPartial: "true" }]) {
    await assert.rejects(f.run(options), /第 6 步未完成/);
  }
  for (const options of [{ private: true }, { quiet: true }, { version: 2 }]) {
    await assert.rejects(f.split(options), /第 6 步未完成/);
  }
  assert.deepEqual(f.partial, []);
  f.observed.length = 0;
  await assert.rejects(f.split(), /第 6 步未完成/);
  assert.equal(f.partial.length, 1);
  assert.deepEqual(f.partial[0].outputs, { ready: "abc", size: "非空行 1\n字符数 3" });
  assert.deepEqual(f.partial[0].checks.map(row => [row.id, row.verified]), [["ready", true], ["size", true]]);
  assert.deepEqual(f.observed, [["local.describe", false]]);
  await assert.rejects(f.run(), /第 6 步未完成/);
  assert.equal(f.partial.length, 1);
});

test("无独立结果时拒绝交付，步骤校验明确返回 false 时只交付此前独立结果", async t => {
  const f = await fixture(t);
  f.d.views = [view("summary", "metrics"), view("ancestor"), view("ready", "chart"), view("size", "chart")];
  await assert.rejects(f.split(), /第 6 步未完成/);
  assert.deepEqual(f.partial, []);
  f.d.views = design().views;
  f.catalog.get("local.count").verify = () => false;
  await assert.rejects(f.split(), /第 3 步未完成/);
  assert.deepEqual(f.partial.map(row => row.outputs), [{ ready: "abc" }]);
  f.catalog.get("local.upper").verify = () => false;
  await assert.rejects(f.split(), /第 1 步未完成/);
  assert.equal(f.partial.length, 1);
});

test("部分合格不发布缓存，修正后完整运行才可复用", async t => {
  const f = await fixture(t);
  await assert.rejects(f.split(), /第 6 步未完成/);
  const options = { inputs: { ...inputs, b: "1\n3" } };
  const complete = await f.split(options);
  assert.equal(complete.verified, true);
  assert.equal(complete.checks.length, f.d.steps.length);
  assert.equal(f.hits.length, 0);
  assert.deepEqual(f.observed.slice(1), f.d.steps.map(s => [s.op, true]));
  assert.deepEqual(await f.run(options), complete);
  assert.equal(f.hits.length, f.d.steps.length);
  assert.equal(f.partial.length, 1);
});

test("守卫拒绝、撤权、取消及验证器异常均不得交付", async t => {
  const f = await fixture(t);
  const adapter = f.catalog.get("local.count");
  for (const error of [Error("未知异常"), new ValidationError("请求已经过期。"), Error("权限已撤回")]) {
    adapter.verify = () => { throw error; };
    await assert.rejects(f.split());
  }
  delete adapter.verify;
  let guards = 0;
  await assert.rejects(f.split({}, { guard() {
    if (++guards === 6) throw new ValidationError("请求已经过期。");
  } }));
  await assert.rejects(f.split({}, { observed() { f.controller.abort(); } }));
  assert.deepEqual(f.partial, []);
});

test("冒用本机名称、修改权限或整条流程中有宿主步骤均拒绝拆分", async t => {
  const f = await fixture(t);
  const upper = f.catalog.get("local.upper");
  f.catalog.set("local.upper", { ...upper });
  await assert.rejects(f.split(), /第 6 步未完成/);
  f.catalog.set("local.upper", upper);
  upper.capability.permission = "confirm";
  await assert.rejects(f.split(), /第 6 步未完成/);
  assert.deepEqual(f.partial, []);

  for (const before of [true, false]) {
    let calls = 0;
    const g = await fixture(t, {
      inventory: async () => [{
        id: "host.saved", op: "useSoftware", domain: "software", label: "示例", description: "示例",
        available: true, permission: "sandbox", input: "text", output: "text"
      }],
      run: async () => { calls++; return "宿主内容"; }
    });
    const host = step("host", "host.saved", "a");
    if (before) g.d.steps.unshift(host);
    else g.d.steps.push(host);
    g.d.views.push(view("host"));
    await assert.rejects(g.split(), /步未完成/);
    assert.equal(calls, Number(before));
    assert.deepEqual(g.partial, []);
  }
});

test("平台只保存故障证据，部分交付没有成功凭据，下一轮重新征得允许", async t => {
  const service = new PlatformService();
  t.after(() => service.reset());
  const events = [], taskId = randomUUID();
  const host = {
    guard() {}, id: randomUUID, blocked: () => false, sensitive: () => false,
    platform: { load: async () => design() },
    feedback: async event => {
      events.push(event);
      return { platform: { level: 1, persistent: false, paused: false, actions: {} } };
    }
  };
  const send = (event, options) => {
    const req = { action: "platform", event, taskId, ...options };
    validateRequest(req);
    return service.handle(req, host, { guard() {}, restricted: () => false });
  };
  const { design: loaded } = await send("load", { moduleId: randomUUID() });
  const version = loaded.version;
  await assert.rejects(send("run", { inputs, version, allowPartial: "true" }));
  await assert.rejects(send("inspect", { allowPartial: true }));
  const result = await send("run", { inputs, version, allowPartial: true });
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.equal(result.partial, true);
  assert.equal(result.cycle.outcome, "unmet");
  assert.equal(result.cycle.runId, undefined);
  assert.match(result.error, /第 6 步未完成/);
  assert.deepEqual(Object.keys(result.outputs), ["ready", "size"]);
  assert.deepEqual(result.checks.map(row => row.id), ["ready", "size"]);
  assert.deepEqual(events.map(e => [e.event, e.capability]), [["failed", "local.describe"]]);
  assert.doesNotMatch(JSON.stringify(events), /AbC|abc|非数字/);
  const next = await send("run", { inputs, version });
  assert.equal(next.partial, undefined);
  assert.equal(next.outputs, undefined);
  assert.equal(next.checks, undefined);
  assert.equal(next.cycle.reused, 0);
});

test("H1 尾部视图无效时只保留独立合格视图，不复用整次结果或错误分支", async t=>{
  const service=new PlatformService();
  t.after(()=>service.reset());
  const taskId=randomUUID(), events=[];
  const draft=design();
  draft.steps=[step("ready","local.upper","a"),step("ancestor","local.trim","b"),
    step("bad","local.lower","ancestor"),step("child","local.upper","bad")];
  draft.views=[view("ready"),view("ancestor"),view("bad","chart"),view("bad"),view("child")];
  const host={guard(){},id:randomUUID,blocked:()=>false,sensitive:()=>false,foreground:()=>true,
    platform:{load:async()=>draft},
    feedback:async e=>{events.push(e);return {platform:{level:1,persistent:false,paused:false,actions:{}}}}};
  const send=(event,options)=>{
    const req={action:"platform",event,taskId,...options};
    validateRequest(req);
    return service.handle(req,host,{guard(){},restricted:()=>false});
  };
  const {design:loaded}=await send("load",{moduleId:randomUUID()});
  const version=loaded.version;
  const result=await send("run",{inputs,version,allowPartial:true});
  assert.equal(result.ok,false);
  assert.equal(result.verified,false);
  assert.match(result.error,/图表/);
  assert.equal(result.partial,true);
  assert.deepEqual(result.outputs,{ready:"ABC"});
  assert.deepEqual(result.checks.map(x=>x.id),["ready"]);
  assert.equal(result.cycle.evaluation.deliveredViews,1);
  assert.equal(result.cycle.runId,undefined);
  assert.equal(result.cycle.outcome,"unmet");
  const again=await send("run",{inputs,version});
  assert.equal(again.partial,undefined);
  assert.equal(again.outputs,undefined);
  assert.equal(again.cycle.reused,0);
  assert.equal(again.cycle.evaluation.deliveredViews,0);
  assert.ok(events.every(e=>e.event==="read"));
});
