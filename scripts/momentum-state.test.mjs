import assert from "node:assert/strict";
import test from "node:test";
import { buildSync } from "esbuild";

const { outputFiles: [bundle] } = buildSync({
  entryPoints: ["src/lib/momentumState.ts"], platform: "node", format: "esm", bundle: true, write: false
});
const { MomentumState } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

function signal(session, kind, overrides = {}) {
  session.feedback({ kind, theme: "art", cluster: "ink", core: true, ...overrides });
  return session.plan().state;
}

function enterBreakout(session) {
  for (let i = 0; i < 3; i++) assert.equal(signal(session, "quick"), "balanced");
  assert.equal(signal(session, "quick"), "breakout");
}

test("previews never spend quota; only unique, non-empty event IDs advance the visible position", () => {
  const session = new MomentumState();
  const first = { state: "balanced", band: "core", independent: false };
  for (let i = 0; i < 1000; i++) {
    assert.deepEqual(session.plan(), first);
    assert.equal(session.plan(i).independent, (i + 1) % 10 === 0);
  }
  assert.equal(session.shown("  ", true), false);
  assert.equal(session.stats().shown, 0);
  for (let i = 1; i < 10; i++) {
    assert.equal(session.shown(String(i), false), true);
    assert.equal(session.shown(String(i), true), false);
  }
  assert.deepEqual(session.plan(), { state: "balanced", band: "explore", independent: true });
  assert.equal(session.shown("10", true), true);
  assert.equal(session.shown("1", false), false);
  assert.deepEqual(session.stats(), { state: "balanced", shown: 10, independent: 1, deficit: 0, missed: 0 });
});

// Hold feedback constant to measure each state's allocation independently.
for (const [state, expected] of [
  ["balanced", { core: 585, adjacent: 180, explore: 135 }],
  ["flow", { core: 720, adjacent: 135, explore: 45 }],
  ["breakout", { core: 405, adjacent: 225, explore: 270 }]
]) {
  test(state + " reserves exactly 100 of 1000 visible positions before splitting the other 900", () => {
    const session = new MomentumState();
    if (state === "flow") signal(session, "like");
    if (state === "breakout") enterBreakout(session);
    const counts = { core: 0, adjacent: 0, explore: 0 };
    const preview = Array.from({ length: 1000 }, (_, i) => session.plan(i));
    for (let i = 1; i <= 1000; i++) {
      const slot = session.plan();
      assert.deepEqual(slot, preview[i - 1]);
      assert.equal(slot.state, state);
      assert.equal(slot.independent, i % 10 === 0);
      if (slot.independent) assert.equal(slot.band, "explore");
      else counts[slot.band]++;
      session.shown(String(i), slot.independent);
    }
    assert.deepEqual(counts, expected);
    assert.deepEqual(session.stats(), { state, shown: 1000, independent: 100, deficit: 0, missed: 0 });
  });
}

test("fallback consumes an ordinary position, exposes the gap and makes up missed slots at the first opportunity", () => {
  const session = new MomentumState();
  for (let i = 1; i <= 23; i++) {
    assert.equal(session.plan().independent, i >= 10);
    session.shown(String(i), false);
  }
  assert.deepEqual(session.stats(), { state: "balanced", shown: 23, independent: 0, deficit: 2, missed: 14 });
  const forecast = Array.from({ length: 30 }, (_, i) => session.plan(i));
  const actual = [];
  for (let i = 24; i <= 53; i++) {
    const slot = session.plan();
    assert.deepEqual(slot, forecast[i - 24]);
    if (slot.independent) actual.push(i);
    session.shown(String(i), slot.independent);
  }
  assert.deepEqual(actual, [24, 25, 30, 40, 50]);
  assert.equal(session.stats().deficit, 0);
  assert.equal(session.stats().missed, 14);
});

test("an independent item displayed out of order protects rolling ten-item windows across state changes", () => {
  const session = new MomentumState();
  const positions = [];
  for (let i = 1; i <= 1000; i++) {
    if (i % 7 === 0) signal(session, "like");
    else if (i % 7 === 2) signal(session, "normal", { theme: "sport" });
    const independent = i === 4 || session.plan().independent;
    if (independent) positions.push(i);
    session.shown(String(i), independent);
  }
  assert.deepEqual(positions, Array.from({ length: 100 }, (_, i) => 4 + i * 10));
  assert.equal(session.stats().missed, 0);
});

test("like is immediate; deep reads must be consecutive, in the same identified cluster and theme", () => {
  const session = new MomentumState();
  for (const cluster of ["", "", "ink", "oil"]) assert.equal(signal(session, "deep", { cluster }), "balanced");
  assert.equal(signal(session, "deep", { cluster: "oil", theme: "craft" }), "balanced");
  signal(session, "deep");
  signal(session, "normal");
  assert.equal(signal(session, "deep"), "balanced");
  signal(session, "ignore");
  assert.equal(signal(session, "deep"), "flow");
  assert.equal(signal(session, "normal"), "flow");
  assert.equal(signal(session, "normal", { theme: "music" }), "balanced");
  assert.equal(signal(session, "like", { core: false }), "flow");
});

test("only consecutive valid quick skips of core sites in balanced or the same cluster in flow cause fatigue", () => {
  const session = new MomentumState();
  for (let i = 0; i < 3; i++) signal(session, "quick");
  assert.equal(signal(session, "quick", { core: false }), "balanced");
  signal(session, "ignore");
  enterBreakout(session);
  assert.equal(session.plan().band, "explore");
  assert.equal(signal(session, "deep", { theme: "music", cluster: "jazz", core: false }), "flow");
  signal(session, "like");
  for (let i = 0; i < 6; i++) assert.equal(signal(session, "quick", { cluster: i % 2 ? "oil" : "ink" }), "flow");
  for (let i = 0; i < 3; i++) assert.equal(signal(session, "quick"), "flow");
  assert.equal(signal(session, "ignore"), "flow");
  assert.equal(signal(session, "quick"), "breakout");
  assert.equal(signal(session, "like"), "flow");
});

test("breakout starts with exploration, expires after five valid visits and leaves no stale skip streak", () => {
  const session = new MomentumState();
  for (let batch = 0; batch < 4; batch++) {
    enterBreakout(session);
    assert.equal(session.plan().band, "explore");
    for (let i = 0; i < 5; i++) {
      const slot = session.plan();
      session.shown(batch + "-" + i, slot.independent);
      assert.equal(signal(session, "ignore"), "breakout");
      assert.equal(signal(session, "quick"), i === 4 ? "balanced" : "breakout");
    }
  }
});

test("real visits can cross state boundaries without resetting either quota or spending previews", () => {
  const session = new MomentumState();
  const totals = {
    balanced: { core: 0, adjacent: 0, explore: 0 },
    flow: { core: 0, adjacent: 0, explore: 0 },
    breakout: { core: 0, adjacent: 0, explore: 0 }
  };
  // 20 visible visits per cycle. The first breakout visit can coincide with
  // independent exploration, so charge it to exactly one channel.
  const sequence = [
    "normal", "normal", "normal", "normal", "like", "quick", "quick", "quick", "quick",
    "normal", "normal", "normal", "normal", "normal", "like", "normal", "normal", "normal", "normal", "normal"
  ];
  for (let index = 0; index < 1000; index++) {
    const current = session.plan();
    const step = index % sequence.length;
    const expected = step < 5 || step === 14 ? "balanced" : step >= 9 && step < 14 ? "breakout" : "flow";
    assert.equal(current.state, expected);
    assert.equal(current.independent, (index + 1) % 10 === 0);
    if (!current.independent) totals[expected][current.band]++;
    session.shown(String(index), current.independent);
    signal(session, sequence[step], { theme: step === 19 ? "music" : "art" });
  }
  assert.equal(session.stats().independent, 100);
  assert.deepEqual(totals, {
    balanced: { core: 195, adjacent: 60, explore: 45 },
    flow: { core: 320, adjacent: 60, explore: 20 },
    breakout: { core: 90, adjacent: 50, explore: 60 }
  });
});
