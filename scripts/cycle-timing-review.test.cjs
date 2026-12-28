"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { buildSync } = require("esbuild");

const source = buildSync({
  stdin: {
    resolveDir: resolve(__dirname, "../src/lib/service"),
    contents: [
      'export { ServiceScheduler } from "./cycle/scheduler";',
      'export { TaskCycle } from "./cycle/decision";',
      'export { execute } from "./platform/execute";',
      'export { DeliveryPause, ComparisonWindow, ExecutionWindow } from "./cycle/window";',
      'export { precompute } from "./cycle/precompute";',
      'export { ResultCache } from "./cycle/cache";',
      'export { localTransforms } from "./platform/registry";'
    ].join("\n")
  },
  bundle: true, platform: "node", format: "cjs", write: false, external: ["*?worker&inline"]
}).outputFiles[0].text;
const load = new Function("module", "require", "performance", "structuredClone", source);

// Synchronous probes and copying advance the clock without dispatching timers.
function fixture() {
  const state = { now: 0, probeMs: 0, copyMs: 0 };
  const counters = { total: 100, idle: 50, free: 30, capacity: 100 };
  const idle = new Set(), timers = new Map(), mod = { exports: {} };
  const clock = {
    now: () => state.now,
    idle(fn) { idle.add(fn); return () => idle.delete(fn); },
    after(ms, fn) { timers.set(fn, state.now + ms); return () => timers.delete(fn); }
  };
  load(mod, require, clock, value => {
    state.now += state.copyMs;
    return structuredClone(value);
  });
  const scheduler = new mod.exports.ServiceScheduler(clock, () => {
    state.now += state.probeMs;
    return { ...counters };
  });
  function tick(ms) {
    state.now += ms;
    for (const [fn, due] of timers) if (due <= state.now) {
      timers.delete(fn);
      fn();
    }
  }
  async function turn() {
    assert.equal(idle.size, 1);
    const [fn] = idle;
    idle.delete(fn);
    fn(8);
    await Promise.resolve();
  }
  return { ...mod.exports, scheduler, state, counters, tick, turn, timers };
}

const design = {
  title: "两项变换", summary: "独立分支", version: 1,
  fields: [{ id: "input", type: "textarea", label: "输入", required: true }],
  steps: ["upper", "lower"].map(id => ({ id, label: id, op: "local." + id, from: ["input"] })),
  views: ["upper", "lower"].map(from => ({ id: "v_" + from, label: from, from, type: "text" }))
};

test("T3、TP3、TP4 在 CPU 恰好达到阈值时推迟作业，95% 达到最大压力", async () => {
  for (const [idleTicks, pressure, priority] of [[56, 0.8, 3], [101, 0.55, 4], [20, 1, 3]]) {
    const { scheduler, counters, tick, turn } = fixture();
    assert.equal(scheduler.load(), 0);
    tick(500);
    counters.total += 400;
    counters.idle += idleTicks;
    let ran = false;
    scheduler.defer("boundary", priority, () => { ran = true; });
    await turn();
    assert.equal(ran, false);
    assert.equal(scheduler.load(), pressure);
    counters.total += 100;
    counters.idle += 90;
    tick(500);
    await turn();
    assert.equal(ran, true);
  }
});

test("T8 排队期限包含采样时间，慢采样后跳过过期作业并继续队列", async () => {
  const { scheduler, state, turn, timers } = fixture(), seen = [];
  state.probeMs = 10;
  scheduler.defer("expired", 3, () => seen.push("old"), 10);
  scheduler.defer("next", 3, () => seen.push("new"), 30);
  await turn();
  await turn();
  assert.deepEqual(seen, ["new"]);
  assert.equal(timers.size, 0);
});

test("T8 采样不能延后运行中的原截止，采样返回时已超时就立即中止", async () => {
  for (const [initialCost, monitorCost, expires] of [[10, 0, 20], [0, 5, 505]]) {
    const { scheduler, state, turn, tick, timers } = fixture();
    state.probeMs = initialCost;
    let active;
    scheduler.defer("pending", 3, signal => {
      active = signal;
      return new Promise(() => {});
    }, expires);
    await turn();
    state.probeMs = monitorCost;
    tick(expires - initialCost - monitorCost);
    assert.equal(active.aborted, true);
    assert.equal(timers.size, 0);
  }
});

test("TP2 优先占满队列时，TP3 预计算不得报告已接受或留下取消凭据", () => {
  const { scheduler, ResultCache, precompute } = fixture();
  const cache = new ResultCache();
  for (let i = 0; i < 32; i++) scheduler.defer("help" + i, 2, () => {});
  const host = { sensitive: () => false, foreground: () => true, blocked: () => false };
  const request = { taskId: "demo", event: "precompute", version: 1, inputs: { input: "abc" } };
  assert.equal(precompute(scheduler, cache, design, request, host, () => false), false);
  let cancelled = false;
  scheduler.cancel = () => { cancelled = true; };
  cache.reset();
  assert.equal(cancelled, false);
  scheduler.reset();
});

test("T5–T7 无效并发读数不能掩盖设备压力，回执与决策使用同一有效起点", () => {
  const { scheduler, TaskCycle, counters, tick } = fixture();
  counters.free = 1;
  const cycle = new TaskCycle("demo", scheduler);
  const decision = cycle.decide(design, 5000, false, false, 0, NaN);
  assert.equal(decision.optional(0).ms, 38);
  tick(10);
  const { firstMs, finishMs, elapsedMs } = decision.receipt("unknown", 0, cycle);
  assert.deepEqual([firstMs, finishMs, elapsedMs], [180, 680, 10]);
});

test("D11 首次试算耗时为零也参与平滑，第二次耗时 8 毫秒后按 4 毫秒判断", () => {
  const { ComparisonWindow, tick } = fixture();
  const comparison = new ComparisonWindow(30, 1);
  comparison.measured(0);
  tick(8);
  comparison.measured(0);
  assert.equal(comparison.worthTrying(65.25, 64, 0), true);
  assert.equal(comparison.worthTrying(65, 64, 0), false);
});

test("D14 构造分段副本耗尽完成预算时不再推送", () => {
  const { ExecutionWindow, localTransforms, state } = fixture();
  const window = new ExecutionWindow(10, 20), catalog = localTransforms();
  const req = { event: "run", version: 1, progressId: "demo", allowPartial: true };
  state.now = 19;
  state.copyMs = 1;
  const part = window.stage(design, req, catalog,
    [{ id: "upper", label: "upper", verified: true }], { upper: "ABC" });
  assert.equal(state.now, 20);
  assert.equal(part, undefined);
});

test("D14–D19 推送阶段结果耗尽完成预算时，不再启动下一步纯计算", async () => {
  const { ExecutionWindow, DeliveryPause, execute, localTransforms, state } = fixture();
  const window = new ExecutionWindow(10, 20), catalog = localTransforms(), stages = [];
  const req = { event: "run", version: 1, taskId: "demo", progressId: "demo",
    allowPartial: true, inputs: { input: "abc" } };
  catalog.get("local.upper").verify = () => { state.now = 11; return true; };
  await assert.rejects(execute(design, req, catalog, {
    window, signal: new AbortController().signal, guard() {}, observed() {},
    progress(part) { stages.push(part.outputs); state.now = 20; }
  }), error => {
    assert.ok(error instanceof DeliveryPause);
    assert.equal(error.remaining, 1);
    assert.deepEqual(error.partial.outputs, { upper: "ABC" });
    return true;
  });
  assert.deepEqual(stages, [{ upper: "ABC" }]);
});
