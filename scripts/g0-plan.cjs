// The only pool source is the code-shipped public list. Never use the runtime
// database, a browser profile, telemetry or a caller-provided URL list.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { makeSchedule, compareRuns } = require("./swipe-replay.cjs");

const seed = 20261215;
// Ordered 300-root sample from the source distribution. Never derive this pin at runtime.
const poolHash = "f384770a570180d8bb263636652789800f07747be1e35bbb973a9e427caef9e7";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function selectPool(source) {
  const entries = Array.from(source.matchAll(/href:\s*"(https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/)"/g), m => m[1]).sort();
  const seen = new Set(), sites = [];
  for (const href of entries) {
    const host = new URL(href).hostname.replace(/^www\./, "");
    if (seen.has(host) || /(?:^|\.)(?:arpa|localhost|internal|local|invalid|test|example|onion|home|lan)$/.test(host)) continue;
    seen.add(host);
    sites.push(href);
  }
  let state = seed;
  for (let i = sites.length - 1; i > 0; --i) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [sites[i], sites[j]] = [sites[j], sites[i]];
  }
  const pool = sites.slice(0, 300);
  assert.equal(pool.length, 300, "Fewer than 300 distinct public roots");
  assert.equal(hash(pool), poolHash, "Frozen public sample changed");
  return pool;
}

function readPool(root) {
  return selectPool(fs.readFileSync(path.join(root, "src/lib/homeBrowseSitePoolData.ts"), "utf8"));
}

function plan(mode, count, rounds) {
  assert.ok(["live", "local"].includes(mode));
  assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 10);
  const offsets = makeSchedule("realistic", count, seed);
  return { mode, seed, count, rounds, offsets, scheduleHash: hash(offsets),
    poolHash: mode === "live" ? poolHash : "local-hero-v1" };
}

// Raw attempts may be interrupted or reused. Keep unclassified deadline
// failures explicit. Only an observed, sole broken-image blocker earns credit.
function summarizeSlots(rows) {
  const counts = { started: rows.length, ready: 0, failed: 0, replaced: 0, promoted: 0,
    pending: 0, timer: 0, exhausted: 0, timerBroken: 0, exhaustedBroken: 0, timerUnknown: 0, exhaustedUnknown: 0, unknown: 0 };
  for (const row of rows) {
    assert.ok(["ready", "failed", "replaced", "promoted", "pending", "timer", "exhausted"].includes(row.end));
    counts[row.end]++;
    if (row.end === "timer" || row.end === "exhausted") {
      if (row.cause === true) counts[row.end + "Broken"]++;
      else if (row.cause !== false) { counts[row.end + "Unknown"]++; counts.unknown++; }
    }
  }
  const broken = counts.timerBroken + counts.exhaustedBroken;
  return { ...counts, broken, rate: rows.length && !counts.unknown ? broken / rows.length : null,
    timerRate: rows.length && !counts.timerUnknown ? counts.timerBroken / rows.length : null };
}

function pairedReport(config, runs) {
  const { mode, count, rounds, poolHash: expected, scheduleHash } = config;
  const expectedPlan = plan(mode, count, rounds);
  assert.equal(hash(config.offsets), expectedPlan.scheduleHash);
  assert.equal(expected, expectedPlan.poolHash);
  assert.equal(scheduleHash, expectedPlan.scheduleHash);
  assert.equal(runs.length, rounds * 2, "Missing A/B pair");
  const sets = { baseline: [], current: [] };
  for (const [i, row] of runs.entries()) {
    const version = i % 2 ? "current" : "baseline";
    assert.equal(row.version, version);
    assert.equal(row.round, 1 + Math.floor(i / 2));
    assert.equal(row.poolHash, expected);
    assert.equal(row.scheduleHash, scheduleHash);
    assert.equal(row.gestures, count);
    assert.ok(row.shown + row.pending + row.coalesced === count && row.pending >= 0 && row.coalesced >= 0);
    assert.ok(row.buildHash && (!sets[version].length || sets[version][0].buildHash === row.buildHash),
      "Source changed between rounds");
    sets[version].push(row);
  }
  assert.notEqual(sets.baseline[0].buildHash, sets.current[0].buildHash);
  const slots = (version, numerator, missing) => {
    let started = 0, broken = 0, unknown = 0;
    for (const row of sets[version]) {
      started += row.slots.started;
      broken += row.slots[numerator];
      unknown += row.slots[missing];
    }
    return { started, broken, unknown, rate: started && !unknown ? broken / started : null,
      lowerRate: started ? broken / started : null, upperRate: started ? (broken + unknown) / started : null };
  };
  function effect(numerator, missing) {
    const baseline = slots("baseline", numerator, missing), current = slots("current", numerator, missing);
    const valid = runs.every(r => Number.isInteger(r.slots.started) && r.slots.started > 0 &&
      Number.isInteger(r.slots[missing]) && r.slots[missing] >= 0 &&
      Number.isInteger(r.slots[numerator]) && r.slots[numerator] >= 0 &&
      r.slots[numerator] + r.slots[missing] <= r.slots.started);
    const reduction = valid && baseline.rate > 0 && current.rate !== null ? 1 - current.rate / baseline.rate : null;
    // Worst case: none of A's unknowns and all of B's were broken-image
    // timeouts. Best case reverses that assignment. Never divide by zero.
    const lower = valid && baseline.lowerRate > 0 ? 1 - current.upperRate / baseline.lowerRate : null;
    const upper = valid && baseline.upperRate > 0 ? 1 - current.lowerRate / baseline.upperRate : null;
    return { baseline, current, reduction, lower, upper };
  }
  // The timer is the strict gate. Probe exhaustion is a separate diagnostic:
  // a failed content check can receive a synthetic 8.5 s load metric.
  const timer = effect("timerBroken", "timerUnknown");
  const includingExhausted = effect("broken", "unknown");
  const eligible = mode === "live" && count === 300 && rounds >= 3;
  // If a gesture drifts by a full minimum interval, the intended pacing
  // is no longer established. Keep the samples, but withhold a verdict.
  const minGap = Math.min(...config.offsets.slice(1).map((time, i) => time - config.offsets[i]));
  const timingValid = runs.every(r => Number.isFinite(r.maxInputDriftMs) && r.maxInputDriftMs >= 0 &&
    r.maxInputDriftMs < minGap);
  const complete = timingValid && runs.every(r => r.shown > 0 && r.readySamples === count &&
    r.unverifiedPaints === 0 && r.crashes === 0 && r.dispatched === count);
  const comparison = compareRuns(sets.baseline, sets.current);
  return { timer, includingExhausted, eligible, timingValid, complete, comparison,
    brokenTargetMet: !eligible || !complete || timer.lower === null ? null
      : timer.lower >= .8 ? true : timer.upper < .8 ? false : null,
    waitImprovement: eligible && complete ? comparison.improved : null };
}

module.exports = { hash, selectPool, readPool, plan, summarizeSlots, pairedReport };
