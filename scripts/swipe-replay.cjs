const assert = require("node:assert/strict");

// One input at time zero, followed by count - 1 intervals. Both builds get the
// same schedule. Rejection sampling avoids artificial peaks at the two limits.
function makeSchedule(pace, count, seed = 20261215, gaps) {
  assert.ok(["extreme", "realistic", "replay"].includes(pace), "invalid --pace");
  assert.ok(Number.isInteger(count) && count >= 1 && count <= 300, "--count must be 1..300");
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, "invalid --seed");
  if (pace === "replay") {
    assert.ok(Array.isArray(gaps) && gaps.length >= count - 1 &&
      gaps.every(ms => Number.isInteger(ms) && ms > 0 && ms <= 120000),
    "expected a JSON array of count - 1 or more intervals in milliseconds (1..120000)");
  }
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) + 0.5) / 2 ** 32;
  const offsets = [0];
  for (let i = 1; i < count; i++) {
    let ms = pace === "replay" ? gaps[i - 1] : 500;
    if (pace === "realistic") {
      do {
        const z = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
        ms = Math.round(5000 * Math.exp(0.6 * z));
      } while (ms < 1500 || ms > 20000);
    }
    offsets.push(offsets[i - 1] + ms);
  }
  return offsets;
}

function summarizeInputs(readyCounts, waits, pending) {
  const gestures = readyCounts.length;
  const shown = waits.length;
  const known = readyCounts.filter(n => Number.isInteger(n) && n >= 0);
  const readyHits = known.filter(n => n > 0).length;
  const sorted = [...waits].sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(p * shown) - 1] ?? null;
  return {
    gestures, shown, unserved: gestures - shown, pending, coalesced: gestures - shown - pending,
    readyHits, readySamples: known.length,
    readyHitRate: gestures && known.length === gestures ? readyHits / gestures : null,
    within100ms: waits.filter(ms => ms <= 100).length, p50ms: percentile(.5), p90ms: percentile(.9),
    p95ms: percentile(.95), p99ms: percentile(.99), maxMs: percentile(1)
  };
}

function compareRuns(a, b) {
  function aggregate(runs, key) {
    const values = runs.map(r => r[key]).sort((x, y) => x - y);
    if (!values.length || !values.every(Number.isFinite)) return null;
    const mid = Math.floor(values.length / 2);
    return { min: values[0], median: (values[mid] + values[values.length - 1 - mid]) / 2, max: values.at(-1) };
  }
  function compare(key) {
    const baseline = aggregate(a, key);
    const current = aggregate(b, key);
    const exceedsSpread = Boolean(baseline && current && baseline.median - current.median >
      Math.max(baseline.max - baseline.min, current.max - current.min));
    return { baseline, current, exceedsSpread };
  }
  const p50ms = compare("p50ms");
  const p95ms = compare("p95ms");
  const shown = compare("shown");
  const improved = a.length === b.length && a.length >= 3 && p50ms.exceedsSpread && p95ms.exceedsSpread &&
    shown.current.median >= shown.baseline.median;
  return { p50ms, p95ms, shown, improved };
}

module.exports = { makeSchedule, summarizeInputs, compareRuns };
