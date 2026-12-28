import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom"
});
after(() => vite.close());
const { buildEvalReport } = await vite.ssrLoadModule("/src/lib/evalReport.ts");

const oldTZ = process.env.TZ;
process.env.TZ = "America/New_York";
after(() => {
  if (oldTZ === undefined) delete process.env.TZ;
  else process.env.TZ = oldTZ;
});
const noon = (day, month = 0, year = 2026) => +new Date(year, month, day, 12);
const now = noon(14); // Wednesday
function event(i, label, ts = noon(12), theme = "dev") {
  return {
    ts, eventId: "event-" + i, sid: "private-session", host: "private-site.example",
    theme, policy: "rank-v1", arm: "base", independent:false, experiment:false,
    outcome: label ? { label, activeMs:2000, dwellMs:2000, scroll:0.2 } : undefined
  };
}
function swipe(at, fields = {}) {
  return { at, path: "preloaded", contentMs: null, inputAt: at - 1, ...fields };
}

test("swipe metrics distinguish launches, cancellation, unobserved samples and true zeros", () => {
  const { current: p } = buildEvalReport([], [
    { at: noon(10), path: "cold", contentMs: 100 },
    swipe(noon(10), { path: "cancelled", readySlotsAtSwipe: 0 }),
    swipe(noon(10), { waitMs: 0, readySlotsAtSwipe: 1, contentMs: 0, blankAfter2s: false }),
    swipe(noon(10), { waitMs: 1400, readySlotsAtSwipe: 0, contentMs: 400, swapFallback:true }),
    swipe(noon(10), { waitMs: NaN, readySlotsAtSwipe: -1, blankAfter2s: null, swapFallback:false }),
    swipe(noon(10), { waitMs: -12, blankAfter2s: "false", swapFallback:"true" }),
    swipe(noon(15), { waitMs: 5000 }),
    null, {}
  ], now);
  assert.deepEqual(p.waitP50, { value: 0, n: 2 });
  assert.deepEqual(p.waitP95, { value: 1400, n: 2 });
  assert.deepEqual(p.waitP99, p.waitP95);
  assert.deepEqual(p.hitRate, { value: 0.5, n: 2 });
  assert.deepEqual(p.swapP50, { value: 0, n: 1 });
  assert.deepEqual(p.blankRate, { value: 0, n: 1 });
  assert.deepEqual(p.fallbackRate, { value: 0.5, n: 2 });
});

test("only graded exposures count toward reading rates, with one outcome per event", () => {
  const items = [event(1), event(1,"pos"), event(2,"strong_pos"), event(3,"neutral"), event(4,"weak_neg"),
    event(5,"strong_neg"), event(6,"weak_pos"), event(7,"noise"), event(8), event(9,"pos",noon(15))];
  const report = buildEvalReport(items, [], now);
  const p = report.current;
  assert.equal(p.shown, 8);
  assert.deepEqual(p.deepRate, { value: 2 / 6, n: 6 });
  assert.deepEqual(p.strongRate, { value: 1 / 6, n: 6 });
  assert.deepEqual(p.negativeRate, { value: 2 / 6, n: 6 });
  assert.deepEqual(p.outcomeRate, { value: 7 / 8, n: 8 });
  assert.equal(p.entropy.value, 0);
  assert.doesNotMatch(JSON.stringify(report), /private-session|private-site|event-\d/);
});

test("unobserved metrics stay unavailable, including an entire missing day", () => {
  const a = buildEvalReport([event(1,"noise"), event(2)], [], now);
  assert.deepEqual(a.current.deepRate, { value:null, n:0 });
  assert.deepEqual(a.current.waitP50, { value:null, n:0 });
  assert.equal(a.current.outcomeRate.value, 0.5);
  assert.equal(a.days.length, 7);
  assert.deepEqual(a.days[0].hitRate, { value:null, n:0 });
  assert.equal(a.previous.outcomeRate.value, null);
});

test("rolling local days are adjacent, the weekly report only includes complete Monday to Sunday intervals", () => {
  const report = buildEvalReport([
    event(1,"pos", noon(7)), event(2,"strong_neg",noon(8)),
    event(3,"pos", noon(11),"music"), event(4,"neutral",noon(12))
  ], [], now);
  assert.equal(report.current.shown, 3);
  assert.equal(report.previous.shown, 1);
  assert.equal(report.current.newTopics.value, 1);
  assert.equal(report.days[0].start, +new Date(2026,0,8));
  assert.equal(report.days[6].start, +new Date(2026,0,14));
  const last = report.weeks[0];
  assert.equal(last.start, +new Date(2026,0,5));
  assert.equal(last.end, +new Date(2026,0,12));
  assert.equal(last.shown, 3);
  assert.equal(last.deepRate.value, 2 / 3);
  assert.equal(report.weeks[1].end, last.start);
});

test("calendar weeks respect year boundaries and daylight saving time", () => {
  const spring = buildEvalReport([], [], noon(10, 2));
  assert.equal(spring.weeks[0].start, +new Date(2026,2,2));
  assert.equal(spring.weeks[0].end, +new Date(2026,2,9));
  assert.equal((spring.weeks[0].end - spring.weeks[0].start) / 3600000, 167);
  const first = buildEvalReport([], [], noon(5));
  assert.equal(first.weeks[0].start, +new Date(2025,11,29));
  assert.equal(first.weeks[0].end, +new Date(2026,0,5));
});

test("a revoked read does not load or cache local swipe history", async () => {
  const api = await vite.ssrLoadModule("/src/lib/swipePerformance.ts");
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let reads = 0;
  const saved = JSON.stringify(Array.from({ length: 247 }, (_, i) => swipe(noon(10), { waitMs:i })));
  Object.defineProperty(globalThis, "localStorage", { configurable:true, value:{
    getItem: () => { reads++; return saved; }
  } });
  try {
    const aborted = new AbortController();
    aborted.abort();
    assert.deepEqual(api.readSwipeSamples(aborted.signal), []);
    assert.equal(reads, 0);
    const list = api.readSwipeSamples(new AbortController().signal);
    assert.equal(list.length, 240);
    assert.equal(list[0].waitMs, 7);
    assert.equal(reads, 1);
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else delete globalThis.localStorage;
  }
});

test("the weekly report compares credited sessions only and does not invent an experiment result", () => {
  const a = { ...event(1,"strong_pos",noon(9)), experiment:true, arm:"A" };
  const b = { ...event(2,"pos",noon(9)), experiment:true, arm:"B" };
  const report = buildEvalReport([a,b], [], now);
  assert.equal(report.weeks[0].interleave.wins, 1);
  assert.equal(report.weeks[0].interleave.rate, 1);
  assert.equal(report.weeks[1].interleave.rate, null);
});

test("only recognized policy identifiers are eligible for the on-device summary", () => {
  const recent = { ...event(1, "pos", noon(13)), policy: "draft-v1" };
  const a = buildEvalReport([recent, { ...event(2,"pos"), policy:"rank-v9" }], [], now);
  assert.equal(a.current.latestPolicy, "draft-v1");
  const b = buildEvalReport([{ ...event(3, "pos"), policy:"a.private.host/path" }], [], now);
  assert.equal(b.current.latestPolicy, null);
  assert.doesNotMatch(JSON.stringify(b), /private\.host/);
});

test("daily metrics keep missing days distinct from a real zero", () => {
  const report = buildEvalReport([event(1, "weak_neg", noon(8)), event(2, "pos", noon(10))], [], now);
  assert.deepEqual(report.days.map(p => p.deepRate.value), [0, null, 1, null, null, null, null]);
});

test("weekly warnings are based only on measured wait and hit values", async () => {
  const { missedGoals } = await vite.ssrLoadModule("/src/lib/evalReport.ts");
  assert.deepEqual(missedGoals(buildEvalReport([], [], now).weeks[0]), []);
  const { weeks } = buildEvalReport([], [
    swipe(noon(8), { waitMs:300, readySlotsAtSwipe:1 }),
    swipe(noon(9), { waitMs:1550, readySlotsAtSwipe:0 })
  ], now);
  assert.deepEqual(missedGoals(weeks[0]), ["waitP95", "hitRate"]);
});

test("clear cancels a scheduled save and late health checks cannot repopulate swipe history", async () => {
  const api = await vite.ssrLoadModule("/src/lib/swipePerformance.ts");
  const storage = new Map();
  const timers = new Map();
  const prev = ["localStorage", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.defineProperty(globalThis, "localStorage", { configurable:true, value:{
    getItem: key => storage.get(key) ?? null, setItem: (key,v) => storage.set(key,v), removeItem:key=>storage.delete(key)
  } });
  Object.defineProperty(globalThis, "window", { configurable:true, value:{
    setTimeout: fn => { timers.set(1,fn); return 1; }, clearTimeout: id => timers.delete(id)
  } });
  try {
    const key = "dongbean-swipe-perf-v1";
    storage.set(key, JSON.stringify([swipe(noon(11))]));
    const stale = api.beginSwipe("preloaded", { inputAt:noon(12), readySlotsAtSwipe:1 });
    const signal = new AbortController().signal;
    const first = api.readSwipeSamples(signal);
    assert.equal(first.length, 2);
    first[1].readySlotsAtSwipe = 6;
    assert.equal(api.readSwipeSamples(signal)[1].readySlotsAtSwipe, 1);
    assert.equal(timers.size, 1);
    const staleTimer = timers.get(1);
    api.clearSwipeSamples();
    staleTimer();
    api.recordSwipeBlank(stale, true);
    api.finishSwipe(stale, stale.at + 10, stale.at);
    assert.equal(timers.size, 0);
    assert.equal(storage.has(key), false);
    assert.deepEqual(api.readSwipeSamples(signal), []);
    api.beginSwipe("inflight", { inputAt:noon(13), readySlotsAtSwipe:0 });
    timers.get(1)();
    assert.equal(JSON.parse(storage.get(key)).length, 1);
    assert.equal(JSON.parse(storage.get(key))[0].path, "inflight");
  } finally {
    for (const [key, descriptor] of prev) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
