const test = require("node:test");
const assert = require("node:assert/strict");
const { makeSchedule, summarizeInputs, compareRuns } = require("./swipe-replay.cjs");

test("fixed extreme pace and reproducible truncated realistic intervals", () => {
  assert.deepEqual(makeSchedule("extreme", 3), [0, 500, 1000]);
  const offsets = makeSchedule("realistic", 300, 123);
  assert.deepEqual(offsets, makeSchedule("realistic", 300, 123));
  assert.notDeepEqual(offsets, makeSchedule("realistic", 300, 124));
  const gaps = offsets.slice(1).map((at, i) => at - offsets[i]);
  assert.ok(gaps.every(ms => ms >= 1500 && ms <= 20000));
  assert.ok(Math.abs(gaps.sort((a, b) => a - b)[149] - 5000) < 800);
});

test("replay uses only anonymous intervals and never fabricates missing inputs", () => {
  assert.deepEqual(makeSchedule("replay", 3, 0, [200, 1100]), [0, 200, 1300]);
  assert.throws(() => makeSchedule("replay", 3, 0, [500]));
  assert.throws(() => makeSchedule("replay", 2, 0, [{ url: "invalid" }]));
  assert.throws(() => makeSchedule("replay", 2, 0, [0]));
});

test("hits include every wheel, coalesced and outstanding inputs remain visible", () => {
  const inputs = [2, 0, 0, 1, 0];
  const result = summarizeInputs(inputs, [900, 37], 2);
  assert.equal(result.readyHitRate, 0.4);
  assert.equal(result.coalesced, 1);
  assert.equal(result.pending, 2);
  assert.equal(result.unserved, 3);
  assert.equal(result.p50ms, 37);
  assert.equal(result.p95ms, 900);
  assert.equal(summarizeInputs([1, null], [], 2).readyHitRate, null);
  assert.equal(summarizeInputs([0], [], 1).p95ms, null);
});

test("a better median alone cannot pass a noisy or incomplete comparison", () => {
  const sample = n => ({ p50ms: n, p95ms: n + 10, shown: 24 });
  const good = [19, 20, 21].map(sample);
  const old = [39, 40, 41].map(sample);
  assert.equal(compareRuns(old, good).improved, true);
  assert.equal(compareRuns(old, [19, 20, 42].map(sample)).improved, false);
  assert.equal(compareRuns(old.slice(1), good.slice(1)).improved, false);
  assert.equal(compareRuns(old, good.map(r => ({ ...r, shown: 1 }))).improved, false);
});
