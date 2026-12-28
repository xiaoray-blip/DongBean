"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { buildSync } = require("esbuild");
const source = buildSync({
  entryPoints: [resolve(__dirname, "../src/lib/service/cycle/scheduler.ts")],
  write: false, bundle: true, platform: "node", format: "cjs"
}).outputFiles[0].text;
const mod = { exports: {} };
new Function("module", "require", source)(mod, require);
const { budgetFor, ServiceScheduler } = mod.exports;

function fixture() {
  let now = 0;
  const idle = new Set(), timers = new Map();
  const scheduler = new ServiceScheduler({
    now: () => now,
    idle(callback) {
      idle.add(callback);
      return () => idle.delete(callback);
    },
    after(ms, callback) {
      timers.set(callback, now + ms);
      return () => timers.delete(callback);
    }
  });
  return {
    scheduler, idle, timers,
    tick(ms) {
      now += ms;
      for (const [callback, due] of timers) {
        if (now < due) continue;
        timers.delete(callback);
        callback();
      }
    },
    async turn(ms = 8) {
      assert.equal(idle.size, 1);
      const [run] = idle;
      idle.delete(run);
      run(ms);
      await Promise.resolve();
    }
  };
}

test("both deadlines include prior work and retries, never refilling after first delivery", () => {
  let now = 100;
  const input = { start: 0, steps: 3, urgent: false, ready: false };
  const budget = budgetFor(input, () => now);
  assert.equal(budget.firstBy, 390);
  assert.equal(budget.remaining("first"), 290);
  now = budget.firstBy + 25;
  assert.equal(budget.remaining("first"), 0);
  assert.equal(budget.remaining("finish"), budget.finishBy - now);
  assert.equal(budgetFor(input, () => now).finishBy, budget.finishBy);
  now = budget.finishBy + 1;
  assert.equal(budget.remaining("finish"), 0);
});

test("complexity, urgency, pressure and readiness affect bounded waits", () => {
  const plan = input => budgetFor({ steps: 2, ready: false, urgent: false, ...input }, () => 0);
  assert.equal(plan({ urgent: true }).firstBy, 180);
  const baseline = plan({});
  for (const change of [{ urgent: true }, { ready: true }, { load: 0.9 }]) {
    assert.ok(plan(change).firstBy < baseline.firstBy);
    assert.ok(plan(change).finishBy < baseline.finishBy);
  }
  assert.ok(plan({ steps: 8 }).finishBy > baseline.finishBy);
  for (const steps of [-3, 1e9, NaN, Infinity]) {
    const { firstBy, finishBy } = plan({ steps, load: NaN, start: Infinity });
    assert.ok(0 < firstBy && firstBy < finishBy && finishBy < 10_000);
  }
});

test("P2 through P4 run in priority then FIFO order, one job per usable idle turn", async () => {
  const { scheduler, turn, idle, timers } = fixture();
  const order = [];
  for (const [key, priority] of [["research", 4], ["prepare", 3], ["help", 2], ["next", 2]]) {
    scheduler.defer(key, priority, () => order.push(key));
  }
  await turn(0);
  assert.deepEqual(order, []);
  for (const [index, key] of ["help", "next", "prepare", "research"].entries()) {
    await turn();
    assert.equal(order.length, index + 1);
    assert.equal(order[index], key);
  }
  assert.equal(idle.size + timers.size, 0);
});

test("P1 aborts in-flight work synchronously and holds the queue until every release", async () => {
  const { scheduler, turn, idle, timers } = fixture();
  const writes = [];
  let signal, finish;
  const pending = new Promise(resolve => { finish = resolve; });
  scheduler.defer("slow", 4, async token => {
    signal = token;
    await pending;
    if (!token.aborted) writes.push("stale");
  });
  await turn();
  const release = scheduler.enter(), other = scheduler.enter();
  assert.equal(signal.aborted, true);
  assert.equal(timers.size, 0);
  scheduler.defer("help", 2, () => writes.push("fresh"));
  release();
  release();
  assert.equal(idle.size, 0);
  other();
  await turn();
  finish();
  await pending;
  assert.deepEqual(writes, ["fresh"]);
});

test("P0 cancels queued and running jobs, reset isolates old foreground releases", async () => {
  const { scheduler, turn, idle, timers } = fixture();
  let active;
  scheduler.defer("old", 3, () => {});
  scheduler.cancel("old");
  assert.equal(idle.size, 0);
  scheduler.defer("running", 3, token => { active = token; return new Promise(() => {}); });
  await turn();
  scheduler.cancel("running");
  assert.equal(active.aborted, true);
  const release = scheduler.enter();
  scheduler.defer("discard", 2, () => {});
  scheduler.reset();
  const current = scheduler.enter();
  scheduler.defer("new", 4, token => { active = token; return new Promise(() => {}); });
  release();
  assert.equal(idle.size, 0);
  current();
  await turn();
  assert.equal(active.aborted, false);
  scheduler.reset();
  assert.equal(active.aborted, true);
  assert.equal(idle.size + timers.size, 0);
});

test("same-key replacement and promotion ignore late completions", async () => {
  const { scheduler, turn, idle, timers } = fixture();
  const started = [];
  let finish;
  scheduler.defer("same", 4, token => {
    started.push(token);
    return new Promise(resolve => { finish = resolve; });
  });
  await turn();
  scheduler.defer("same", 4, token => { started.push(token); return new Promise(() => {}); });
  assert.equal(started[0].aborted, true);
  await turn();
  finish();
  await Promise.resolve();
  assert.equal(timers.size, 1);
  scheduler.defer("help", 2, () => {});
  assert.equal(started[1].aborted, true);
  await turn();
  assert.equal(idle.size + timers.size, 0);
});

test("queue pressure drops older low-priority jobs and coalesces repeated keys", async () => {
  const { scheduler, idle, turn } = fixture();
  const seen = [];
  for (let i = 0; i < 80; i++) scheduler.defer(String(i), 4, () => seen.push(i));
  scheduler.defer("help", 2, () => seen.push("old"));
  scheduler.defer("help", 2, () => seen.push("new"));
  while (idle.size) await turn();
  assert.deepEqual(seen, ["new", ...Array.from({ length: 31 }, (_, i) => i + 49)]);
});

test("expiry includes queued time, frees a stuck slot, and errors cannot stop the queue", async () => {
  const { scheduler, turn, tick, idle, timers } = fixture();
  const seen = [];
  let active;
  const release = scheduler.enter();
  scheduler.defer("expired", 2, () => seen.push("stale"));
  tick(10_000);
  release();
  await turn();
  scheduler.defer("stuck", 2, token => { active = token; return new Promise(() => {}); });
  tick(9_990);
  await turn();
  scheduler.defer("failure", 3, async () => { throw Error("synthetic failure"); });
  scheduler.defer("later", 4, () => seen.push("ok"));
  tick(10);
  assert.equal(active.aborted, true);
  await turn();
  await turn();
  assert.deepEqual(seen, ["ok"]);
  assert.equal(idle.size + timers.size, 0);
});
