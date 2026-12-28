const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { readPool, selectPool, hash, plan, summarizeSlots, pairedReport } = require("./g0-plan.cjs");
const { slotRecorder, instrumentFrame, instrumentHealth } = require("./g0-telemetry.cjs");

test("embedded roots, order and 300 gestures are pinned independently of runtime data", () => {
  const live = plan("live", 300, 3);
  const sites = readPool(path.resolve(__dirname, ".."));
  assert.equal(hash(sites), live.poolHash);
  assert.equal(new Set(sites.map(s => new URL(s).hostname.replace(/^www\./, ""))).size, 300);
  assert.ok(sites.every(s => /^https:\/\/[a-z0-9.-]+\/$/.test(s)));
  assert.equal(live.offsets.at(-1), 1734551);
  assert.throws(() => selectPool('href: "https://localhost/"'));
  assert.throws(() => selectPool(Array.from({ length: 300 }, (_, i) => 'href: "https://s' + i + '.org/"').join("\n")));
  assert.throws(() => plan("live", 301, 3));
});

test("rearming, slot reuse, outstanding and missing probes do not invent a cause", () => {
  const r = slotRecorder();
  r.arm(1); r.arm(1); r.probe(1, 2, true); r.finish(1, "timer", 2); r.finish(1, "timer", 2);
  r.arm(1); r.probe(1, 3, true); r.finish(1, "timer", 4);
  r.arm(1); r.probe(1, 5, true); r.reset(1); r.finish(1, "exhausted", 5);
  r.arm(1); r.probe(1, 6, true); r.probe(1, 6, false); r.finish(1, "exhausted", 6);
  r.arm(1); r.finish(1, "timer", 7, true);
  r.arm(2);
  const s = summarizeSlots(r.rows());
  assert.equal(s.started, 6);
  assert.equal(s.timerBroken, 1);
  assert.equal(s.exhaustedBroken, 0);
  assert.equal(s.unknown, 2);
  assert.equal(s.timerUnknown, 1);
  assert.equal(s.exhaustedUnknown, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.rate, null);
  assert.equal(summarizeSlots([]).rate, null);
});

test("guest policy rejects local, custom, write, download and off-pool targets", () => {
  const { permitRequest } = require("./g0-reader-policy.cjs");
  const root = "https://static.example.org/";
  const roots = new Set([root]);
  const permit = (url, kind = "mainFrame", method = "GET", referrer = root) =>
    permitRequest({ url, resourceType: kind, method, referrer }, roots);
  assert.ok(permit(root));
  assert.ok(permit(root + "images/hero.png", "image"));
  for (const href of ["http://static.example.org/", "https://user@static.example.org/",
    "https://localhost/", "https://192.168.10.1/", "https://[::1]/", "https://internal.lan/",
    "https://other.example.org/", "mailto:person@example.org", "file:///c:/data", "javascript:void(0)",
    root + "?token=hidden", root + "a.exe", root + "login", root + "app.js"]) assert.ok(!permit(href));
  assert.ok(!permit(root, "mainFrame", "POST"));
  assert.ok(!permit(root, "xhr"));
  assert.ok(!permit(root + "pic.jpg", "image", "GET", "https://elsewhere.example/"));
  assert.ok(!permit(root + "pic.jpg?tracking", "image"));
  assert.ok(!permit(root + "script.js", "subFrame"));
});

test("the isolated reader does not fall back to direct sockets through a proxy", async t => {
  const stop = t.mock.method(require("node:https"), "get", () => { throw Error("External network disabled"); });
  const { liveReader } = require("./g0-reader-policy.cjs");
  const root = "https://static.example.org/";
  let checked = 0;
  const guest = { resolveProxy: async () => { checked++; return "PROXY unavailable"; } };
  const read = await liveReader(guest, new Set([root]));
  assert.equal((await read(new Request("https://localhost/"))).type, "error");
  assert.equal(checked, 0);
  assert.equal((await read(new Request(root))).type, "error");
  assert.equal(checked, 1);
  assert.equal(stop.mock.callCount(), 0);
});

function image(complete, naturalWidth = 0) {
  return { complete, naturalWidth, currentSrc: "x", checkVisibility: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 250, bottom: 250 }) };
}
function health(reader, images, responseStatus) {
  const expr = reader.match(/const readHealth = .([^\x60]+)\x60;/)[1];
  return vm.runInNewContext(expr, { document: { body: { innerText: "a".repeat(200) },
    images, title: "", readyState: "complete" }, innerHeight: 1000, innerWidth: 1000,
    performance: { now: () => 500, getEntriesByType: () => [{ domInteractive: 50 }],
      getEntriesByName: () => [{ startTime: 20, responseStatus }] } });
}

test("legacy counterfactual excludes slow heroes and independent blockers", () => {
  const legacy = [
    'const readHealth = ' + String.fromCharCode(96) + '(() => {',
    'const raw = document.body.innerText; const hasMedia = false; const painted = true;',
    'let missingArea = 0;',
    'const pendingHero = Array.prototype.some.call(document.images, (el) => {',
    'if (el.complete && el.naturalWidth) return false;',
    'const rect = el.getBoundingClientRect(), w = rect.right, h = rect.bottom;',
    'missingArea += w * h;',
    'return w*h > innerWidth*innerHeight*.04 || missingArea > innerWidth*innerHeight*.09;',
    '});',
    'const parsing = document.readyState === "loading";',
    'const visualPending = !painted || pendingHero;',
    'return { title: document.title.slice(0, 256), fill: raw.length || Number(hasMedia), visualPending, parsing,',
    'textLen: raw.length }; })()' + String.fromCharCode(96) + ';'
  ].join("\n");
  // A blocked external asset and a genuine HTTP 404 both look like a
  // broken image in the DOM. Only the second is positive live evidence.
  const live = instrumentHealth(legacy, "live");
  for (const code of [undefined, 0, 403]) assert.equal(health(live, [image(true)], code).g0Blocked, null);
  for (const code of [200, 404, 410]) assert.equal(health(live, [image(true)], code).g0Blocked, true);
  assert.equal(health(live, [image(false)], 0).g0Blocked, false);
  for (const [images, cause] of [[[image(true)], true], [[image(false)], false],
    [[image(true), image(false)], false], [[image(true, 50)], false]]) {
    const original = health(legacy, images);
    const marked = health(instrumentHealth(legacy), images);
    assert.equal(marked.g0Blocked, cause);
    assert.equal(marked.visualPending, original.visualPending);
  }
});

test("instrumentation preserves current readiness and rejects unknown source layouts", () => {
  const source = fs.readFileSync(path.join(__dirname, "../electron/browsePreload.cjs"), "utf8");
  const marked = instrumentHealth(source);
  for (const images of [[image(true)], [image(true), image(false)], []]) {
    const before = health(source, images);
    const after = health(marked, images);
    assert.equal(after.g0Blocked, false);
    assert.equal(after.visualPending, before.visualPending);
    assert.equal(after.brokenHero, before.brokenHero);
    assert.equal(before.fcpMs, 20, "quality feedback uses relative paint milliseconds");
    assert.equal(after.fcpMs, before.fcpMs);
  }
  assert.throws(() => instrumentHealth("unknown"));
  assert.throws(() => instrumentFrame("unknown"));
});

test("frozen probe layout still instruments readiness, timeout and supersession", async () => {
  const frame = fs.readFileSync(path.join(__dirname, "fixtures/g0-frame.txt"), "utf8");
  const marked = instrumentFrame(frame);
  assert.ok(marked.includes("__g0.arm(idx)"));
  for (const [mode, expected] of [["ready","ready"], ["blocked","exhausted"], ["timer","timer"], ["replace","replaced"]]) {
    const context = { window: {}, performance, mode };
    await vm.runInNewContext(marked, context);
    const rows = JSON.parse(JSON.stringify(context.window.__g0.rows()));
    assert.deepEqual(rows, [{end:expected,cause:mode === "timer" || mode === "replace" ? null : mode === "blocked"}]);
  }
});

function reports(mode = "live", count = 300, rounds = 3) {
  const config = plan(mode, count, rounds);
  const runs = Array.from({ length: 2 * rounds }, (_, i) => ({
    version: i % 2 ? "current" : "baseline", buildHash: "build-" + (i % 2),
    round: 1 + Math.floor(i / 2), poolHash: config.poolHash, scheduleHash: config.scheduleHash,
    gestures: count, dispatched: count, shown: count - 2, pending: 1, coalesced: 1, readySamples: count,
    crashes: 0, maxInputDriftMs: 3, unverifiedPaints: 0, p50ms: i % 2 ? 10 : 20, p95ms: i % 2 ? 18 : 28,
    slots: { started: 300, broken: i % 2 ? 2 : 10, unknown: 0, timerBroken: i % 2 ? 2 : 10, timerUnknown: 0 }
  }));
  return { config, runs };
}

test("unknowns keep the point estimate missing and preserve conclusive bounds", () => {
  const { config, runs } = reports();
  runs[0].slots.timerUnknown = 2;
  const secure = pairedReport(config, runs);
  assert.equal(secure.timer.reduction, null);
  assert.equal(secure.timer.lower, .8);
  assert.equal(secure.brokenTargetMet, true);
  runs[1].slots.timerUnknown = 1;
  assert.equal(pairedReport(config, runs).brokenTargetMet, null);
  runs[1].slots.timerBroken = 5;
  assert.equal(pairedReport(config, runs).brokenTargetMet, false);
  for (const run of runs) run.slots.timerBroken = 0;
  assert.equal(pairedReport(config, runs).brokenTargetMet, null);
});

test("paired acceptance requires 3 live rounds, exact order, same builds and proof", () => {
  const { config, runs } = reports();
  assert.equal(pairedReport(config, runs).brokenTargetMet, true);
  assert.equal(pairedReport(config, runs).waitImprovement, true);
  assert.throws(() => pairedReport(config, runs.slice(1)));
  assert.throws(() => pairedReport(config, [...runs].reverse()));
  for (const bad of [{ buildHash: "changed" }, { scheduleHash: "wrong" }, { poolHash: "wrong" }, { pending: 3 }]) {
    assert.throws(() => pairedReport(config, [{ ...runs[0], ...bad }, ...runs.slice(1)]));
  }
  for (const bad of [{ unverifiedPaints: 1 }, { dispatched: 299 }, { readySamples: 299 }, { maxInputDriftMs: 30000 }]) {
    assert.equal(pairedReport(config, [{ ...runs[0], ...bad }, ...runs.slice(1)]).brokenTargetMet, null);
  }
  runs[0].slots.unknown = 1;
  assert.equal(pairedReport(config, runs).includingExhausted.reduction, null);
  runs[0].slots.timerUnknown = 1;
  assert.equal(pairedReport(config, runs).timer.reduction, null);
  for (const run of runs) run.slots = { started: 300, broken: 1, unknown: 0, timerBroken: 0, timerUnknown: 0 };
  assert.equal(pairedReport(config, runs).includingExhausted.reduction, 0);
  assert.equal(pairedReport(config, runs).brokenTargetMet, null);
  for (const options of [["local"], ["live", 4], ["live", 300, 2]]) {
    const small = reports(...options);
    assert.equal(pairedReport(small.config, small.runs).brokenTargetMet, null);
  }
});
