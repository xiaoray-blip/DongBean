import assert from "node:assert/strict";
import test from "node:test";
import { buildSync } from "esbuild";

const { outputFiles: [bundle] } = buildSync({
  entryPoints: ["src/lib/implicitBehavior.ts"], platform: "node", format: "esm", bundle: true, write: false
});
const { gradeSignal, ReadingVisit, ReadingSession, observeReadingTime } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

const base = { healthy: true, focused: true, activeMs: 9000, scrollDepth: 0, clicks: 0, navigations: 0, revisits: 0 };
const grade = input => gradeSignal({ ...base, ...input });

test("uncertain, unfocused or interrupted readings never imply preference", () => {
  for (const input of [{ healthy: false }, { focused: false }, { activeMs: NaN }, { activeMs: -1 },
      { scrollDepth: 1.1 }, { clicks: -1 }, { navigations: Infinity }, { revisits: 0.5 }]) {
    assert.equal(grade({ activeMs: 65000, scrollDepth: 0.8, ...input }), "noise");
  }
});

test("seven grades keep exact time, depth and interaction boundaries", () => {
  for (const [activeMs, label] of [[0, "noise"], [1499, "neutral"], [1500, "weak_neg"], [3999, "weak_neg"],
      [4000, "neutral"], [20000, "neutral"], [20001, "weak_pos"], [50000, "weak_pos"]]) {
    assert.equal(grade({ activeMs }), label);
  }
  assert.equal(grade({ activeMs: 45000, scrollDepth: 0.7 }), "weak_pos");
  assert.equal(grade({ activeMs: 45001, scrollDepth: 0.35 }), "weak_pos");
  assert.equal(grade({ activeMs: 45001, scrollDepth: 0.351 }), "pos");
  assert.equal(grade({ activeMs: 1800, clicks: 1 }), "weak_pos");
  assert.equal(grade({ activeMs: 1800, scrollDepth: 0.1 }), "neutral");
  assert.equal(grade({ navigations: 2 }), "strong_pos");
  assert.equal(grade({ revisits: 1 }), "neutral");
  assert.equal(grade({ revisits: 2 }), "strong_pos");
  for (const explicit of ["like", "favorite"]) assert.equal(grade({ explicit }), "strong_pos");
  for (const explicit of ["block", "dislike"]) assert.equal(grade({ explicit, revisits: 2 }), "strong_neg");
});

test("exposure clock excludes pauses and prolonged idle, emits once", () => {
  const visit = new ReadingVisit();
  visit.resume(0);
  visit.resume(100);
  visit.pause(1000);
  visit.pause(5000);
  assert.equal(visit.elapsed(20000), 1000);
  visit.resume(30000);
  assert.equal(visit.elapsed(130000), 61000);
  visit.interact(140000);
  assert.equal(visit.elapsed(141000), 62000);
  assert.equal(visit.finish(141000), 62000);
  visit.resume(150000);
  assert.equal(visit.finish(160000), null);
});

test("only distinct validated visits count, consecutive repeats are not returns", () => {
  const s = new ReadingSession();
  for (const [host, count] of [["a",0],["a",0],["b",0],["a",1],["c",0],["a",2]]) {
    const v = new ReadingVisit();
    assert.equal(s.observe(v, host), count);
    assert.equal(s.observe(v, host), count);
  }
  assert.equal(new ReadingSession().observe(new ReadingVisit(), "a"), 0);
});

test("only repeated same-topic skips yield a mild signal, positive breaks streak", () => {
  const s = new ReadingSession();
  assert.equal(s.reaction("weak_neg", "a"), null);
  assert.equal(s.reaction("weak_neg", "b"), null);
  assert.equal(s.reaction("weak_neg", "b"), "glance");
  assert.equal(s.reaction("weak_neg", "b"), "glance");
  assert.equal(s.reaction("pos", "b"), "linger");
  assert.equal(s.reaction("weak_neg", "b"), null);
  assert.equal(s.reaction("strong_pos", "b"), "linger");
  assert.equal(s.reaction("neutral", "b"), null);
  assert.equal(s.reaction("noise", "b"), null);
});

test("readiness retries are bounded and a stale health reply cannot reopen a visit", async t => {
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const timers = new Map();
  let id = 0, tick;
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval: fn => { tick = fn; return ++id; },
    clearInterval: () => { tick = null; },
    setTimeout: fn => { timers.set(++id, fn); return id; },
    clearTimeout: key => timers.delete(key)
  });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true });
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });
  let checks = 0, live = 0;
  const visit = new ReadingVisit();
  const frame = { checkReadingHealth: async () => { checks++; return false; },
    getEngagementSnapshot: () => ({ clicks: 2, navigations: 2, scrollDepth: 0 }) };
  const stop = observeReadingTime(visit, () => frame, () => true, () => { live++; });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  for (let i = 0; i < 30; i++) {
    for (const [key, callback] of [...timers]) { timers.delete(key); callback(); }
    tick();
    await flush();
  }
  assert.ok(checks >= 2 && checks <= 6);
  assert.equal(visit.elapsed(performance.now()), 0);
  let resolve;
  frame.checkReadingHealth = () => new Promise(done => { resolve = done; });
  window.dispatchEvent(new Event("focus"));
  stop();
  resolve(true);
  await flush();
  assert.equal(visit.elapsed(performance.now() + 60000), 0);
  assert.equal(live, 0);
  assert.equal(timers.size, 0);
  assert.equal(tick, null);
});
