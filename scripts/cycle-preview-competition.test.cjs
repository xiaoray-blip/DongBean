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
      'export { localTransforms } from "./platform/registry";',
      'export { execute } from "./platform/execute";'
    ].join("\n")
  },
  external: ["*?worker&inline"], write: false, bundle: true, format: "cjs", platform: "node"
}).outputFiles[0].text;
const mod = { exports: {} };
new Function("module", "require", source)(mod, require);
const { ResultCache, localTransforms, execute, precompute } = mod.exports;

const prior = { a: "old", b: "first" };
const changed = { a: "new", b: "second" };
function setup(t) {
  let time = 0;
  const cache = new ResultCache(() => time);
  t.after(() => cache.reset());
  const d = {
    title: "两个独立分支", summary: "检查命中来源", version: 1,
    fields: ["a", "b"].map(id => ({ id, type: "textarea", label: id, required: true })),
    steps: [
      { id: "left", op: "local.upper", from: ["a"], label: "左侧" },
      { id: "right", op: "local.lower", from: ["b"], label: "右侧" },
      { id: "tail", op: "local.upper", from: ["right"], label: "右侧下游" }
    ],
    views: ["left", "tail"].map(from => ({ id: "view_" + from, from, label: from, type: "list" }))
  };
  const req = { action: "platform", taskId: "demo", version: 1 };
  const host = {
    blocked: () => false, foreground: () => true, sensitive: () => false, guard() {},
    feedback: async event => {
      assert.equal(event.event, "read");
      assert.equal(Object.hasOwn(event, "inputs"), false);
      return { platform: { paused: false } };
    },
    get platform() { throw Error("不允许宿主工具访问"); }
  };
  function queue(inputs, overrides = {}) {
    let job;
    // Simulate a provider ignoring abort. Ownership must suffice on its own.
    const scheduler = { cancel() {}, defer(key, priority, work) {
      assert.equal(priority, 3);
      job = () => work(new AbortController().signal);
    }};
    const ok = precompute(scheduler, cache, d,
      { ...req, event: "precompute", inputs, ...overrides }, host, () => false);
    assert.equal(ok, true);
    return job;
  }
  async function run(inputs, overrides = {}, catalog = localTransforms()) {
    let hits = 0;
    const response = await execute(d, { ...req, event: "run", inputs, ...overrides }, catalog, {
      signal: new AbortController().signal, cache, observed() {}, guard() {}, reused() { hits++; }
    });
    assert.equal(response.checks.length, 3);
    assert.equal(response.verified, true);
    assert.equal(response.outputs.left, inputs.a.toUpperCase());
    assert.equal(response.outputs.tail, inputs.b.toLowerCase().toUpperCase());
    return hits;
  }
  return { cache, d, host, run, queue, advance(ms) { time += ms; } };
}

test("正式基线与已验证试算按分支竞争，命中时重新核验，完整运行后只留当次结果", async t => {
  const f = setup(t);
  assert.equal(await f.run(prior), 0);
  await f.queue(changed)();
  const mixed = { a: prior.a, b: changed.b };
  const catalog = localTransforms();
  let checked = 0;
  for (const adapter of catalog.values()) adapter.verify = () => { checked++; return true; };
  assert.equal(await f.run(mixed, {}, catalog), 3);
  assert.equal(checked, 3);
  f.cache.discardPreview();
  assert.equal(await f.run(mixed), 3);
  assert.equal(await f.run({ a: changed.a, b: prior.b }), 0);
  assert.doesNotMatch(JSON.stringify(f.cache), /first|second|old|new/);
});

test("相同输入保留正式结果，撤回补充项仍能复用全部基线", async t => {
  const f = setup(t);
  await f.run(prior);
  for (const material of [prior, changed, { ...prior, b: "new" }]) {
    await f.queue(material)();
    f.cache.discardPreview();
    assert.equal(await f.run(prior), 3);
  }
});

test("零命中按需计算，上游输出相同也不能借用旧分支", async t => {
  const f = setup(t);
  await f.run(prior);
  await f.queue(changed)();
  assert.equal(await f.run({ a: "third", b: "FIRST" }), 0);
  await f.queue(changed)();
  assert.equal(await f.run({ a: changed.a, b: "SECOND" }), 1);
});

test("共享容量不足时保留正式基线，在剩余空间优先选能多复用一步的闭合分支", async t => {
  const f = setup(t);
  // The verified left side leaves about 5k characters. The first preview
  // entry costs ~4k. Its two siblings together cost ~4.8k and save two runs.
  const big = { a: "q".repeat(62800), b: "prior" };
  const preview = { a: "r".repeat(2000), b: "s".repeat(1160) };
  await f.run(big);
  await f.queue(preview)();
  assert.equal(await f.run(preview), 2);

  const g = setup(t);
  await g.run(big);
  await g.queue(preview)();
  assert.equal(await g.run({ a: big.a, b: preview.b }), 3);
});

test("撤回、排队替换及迟到提交不能污染获胜分支，即便调度器没有转发中止", async t => {
  const f = setup(t);
  await f.run(prior);
  const stale = f.queue(changed);
  const selected = f.queue({ a: "replacement", b: changed.b });
  await assert.rejects(stale(), /失效/);
  await selected();
  assert.equal(await f.run({ a: "replacement", b: prior.b }), 3);

  let release;
  f.host.feedback = () => new Promise(resolve => { release = resolve; });
  const pending = f.queue(changed)();
  f.cache.discardPreview();
  release({ platform: { paused: false } });
  await assert.rejects(pending, /失效/);
  assert.equal(await f.run({ a: "replacement", b: prior.b }), 3);
});

test("预计算不延长旧条目存活时间，过期后两组结果同时失效", async t => {
  const f = setup(t);
  await f.run(prior);
  f.advance(299990);
  await f.queue(changed)();
  f.advance(10);
  assert.equal(await f.run({ a: changed.a, b: prior.b }), 0);
});

test("错误任务无法借用或替换本任务缓存，换版、暂停与验证失败不能提升试算", async t => {
  const f = setup(t);
  await f.run(prior);
  await f.queue(changed, { taskId: "other" })();
  assert.equal(await f.run(prior), 3);
  f.host.feedback = async () => ({ platform: { paused: true } });
  await f.queue(changed)();
  assert.equal(await f.run(changed), 0);
  const g = setup(t);
  await g.run(prior);
  await g.queue(changed)();
  const catalog = localTransforms();
  catalog.get("local.lower").verify = () => false;
  await assert.rejects(g.run(changed, {}, catalog), /未通过验证/);
  g.cache.discardPreview();
  assert.equal(await g.run(prior), 3);
  await g.queue(changed)();
  g.d.version = 2;
  assert.equal(await g.run(changed, { version: 2 }), 0);
});

test("同样只容纳一个分支时选较小者，不单独保存缺少父步骤的下游", async t => {
  const f = setup(t);
  // About 3k characters free. Left costs 2.8k, right ~2k. The cheaper
  // combination is right alone, never a detached tail.
  const big = { a: "q".repeat(63800), b: "prior" };
  const preview = { a: "v".repeat(1400), b: "z".repeat(1000) };
  await f.run(big);
  await f.queue(preview)();
  assert.equal(await f.run({ a: big.a, b: preview.b }), 2);
});

test("没有可保留增量时保持正式缓存，撤销后再次提交仍需获得新凭据", async t => {
  const f = setup(t);
  const big = { a: "q".repeat(64800), b: "prior" };
  const preview = { a: "r".repeat(1800), b: "s".repeat(1200) };
  await f.run(big);
  const once = f.queue(preview);
  await once();
  await assert.rejects(once(), /失效/);
  assert.equal(await f.run(big), 3);
});

test("候选选择结束仍检查授权，失效或晚到的事务没有发布权", async t => {
  const f = setup(t);
  await f.run(prior);
  const ticket = f.cache.trackPreview(() => {});
  ticket.verify(() => { throw Error("授权已撤回"); });
  const pending = execute(f.d, {
    action: "platform", taskId: "demo", event: "precompute", version: 1, inputs: changed
  }, localTransforms(), {
    signal: new AbortController().signal, cache: f.cache, observed() {}, guard() {}
  });
  await assert.rejects(pending, /授权已撤回/);
  ticket.finish();
  assert.equal(await f.run(changed), 0);
});
