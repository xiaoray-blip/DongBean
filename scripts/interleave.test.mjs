import assert from "node:assert/strict";
import test from "node:test";
import { buildSync } from "esbuild";

const { outputFiles: [bundle] } = buildSync({
  entryPoints: ["src/lib/interleave.ts"], platform: "node", format: "esm", bundle: true, write: false
});
const { InterleaveSession, summarizeInterleave } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

function sequence(...draws) {
  return () => {
    assert.ok(draws.length, "unexpected extra draw");
    return draws.shift();
  };
}

test("session assignment happens once, at 30%; singletons are never experimental", () => {
  const production = new InterleaveSession(sequence(0.30));
  assert.equal(production.experiment, false);
  const sites = ["a", "b", "c"];
  for (let i = 0; i < 15; i++) {
    assert.deepEqual(production.choose(sites, "c"), { host: "c", arm: "base", probabilities: [0, 0, 1] });
    production.shown("base");
  }
  const session = new InterleaveSession(sequence(0.2999));
  assert.equal(session.experiment, true);
  assert.deepEqual(session.choose(["a"], "a"), { host: "a", arm: "base", probabilities: [1] });
});

test("a rejected proposal or a fallback cannot consume a team pick; only a shown arm affects later choices", () => {
  const session = new InterleaveSession(sequence(0.1, 0.1, 0.9, 0.1));
  assert.deepEqual(session.choose(["x", "q", "y"], "y"), { host: "y", arm: "A", probabilities: [0.5, 0, 0.5] });
  session.shown("base"); // recheck failed; the next call is a new user gesture
  const next = session.choose(["t", "x"], "x");
  assert.deepEqual(next, { host: "t", arm: "B", probabilities: [0.5, 0.5] });
  session.shown(next.arm);
  const another = session.choose(["v", "w", "a"], "w");
  assert.deepEqual(another, { host: "w", arm: "A", probabilities: [0, 1, 0] });
  session.shown(another.arm);
  assert.deepEqual(session.choose(["q", "m"], "m"), { host: "m", arm: "A", probabilities: [0.5, 0.5] });
});

test("when both teams choose the same item, its exposure probability is 1; credit still alternates", () => {
  const session = new InterleaveSession(sequence(0.1, 0.4999, 0.5));
  for (const arm of ["A", "B", "B", "A"]) {
    const pick = session.choose(["common", "other"], "common");
    assert.deepEqual(pick, { host: "common", arm, probabilities: [1, 0] });
    session.shown(arm);
  }
});

const exposure = (sid, eventId, arm, label, extra = {}) => ({
  sid, eventId, arm, experiment: true, independent: false, outcome: label ? { label } : undefined, ...extra
});
test("session totals use 2/1 points, count ties separately, omit missing or non-experimental data", () => {
  const samples = [
    exposure("win", "w1", "A", "strong_pos"), exposure("win", "w2", "B", "pos"),
    exposure("loss", "l1", "A", "neutral"), exposure("loss", "l2", "B", "pos"),
    exposure("draw", "d1", "A", "strong_pos"), exposure("draw", "d2", "B", "pos"),
    exposure("draw", "d3", "B", "pos"), exposure("draw", "d3", "B", "pos"),
    exposure("empty", "e1", "B", "weak_pos"), exposure("empty", "e2", "A", "strong_neg"),
    exposure("pending", "p", "A"), exposure("other", "o", "base", "pos"),
    exposure("noisy", "n", "A", "noise"), exposure("reserve", "r", "A", "pos", { independent: true }),
    exposure("regular", "z", "B", "pos", { experiment: false })
  ];
  const result = summarizeInterleave(samples);
  assert.deepEqual([result.wins, result.losses, result.ties, result.rate, result.pValue], [1, 1, 2, 0.5, 1]);
  assert.deepEqual(summarizeInterleave(samples.filter(row => row.sid === "empty")), {
    wins: 0, losses: 0, ties: 1, rate: null, lower: null, upper: null, pValue: null
  });
});

test("Wilson 95% and exact two-sided binomial test use decisive sessions, not clicks", () => {
  const samples = Array.from({ length: 10 }, (_, i) => exposure("s" + i, "e" + i, i < 9 ? "A" : "B", "pos"));
  const result = summarizeInterleave(samples);
  assert.ok(Math.abs(result.lower - 0.5958499732) < 1e-8);
  assert.ok(Math.abs(result.upper - 0.9821237869) < 1e-8);
  assert.ok(Math.abs(result.pValue - 22 / 1024) < 1e-12);
  assert.equal(result.rate, 0.9);
});

test("identical rankings show no systematic session-level winner over 20,000 sessions", () => {
  let seed = 717;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32);
  const samples = [];
  let enrolled = 0;
  for (let i = 0; i < 20000; i++) {
    const session = new InterleaveSession(random);
    if (!session.experiment) continue;
    enrolled++;
    const sid = "s" + i;
    for (let j = 0; j < 4; j++) {
      const ready = ["a" + j, "b" + j];
      const { arm, host } = session.choose(ready, ready[0]);
      assert.equal(host, ready[0]);
      session.shown(arm);
      samples.push(exposure(sid, sid + "/" + j, arm, j === 0 ? "pos" : "neutral"));
    }
  }
  const result = summarizeInterleave(samples);
  assert.ok(Math.abs(enrolled / 20000 - 0.3) < 0.01);
  assert.equal(result.wins + result.losses, enrolled);
  assert.ok(Math.abs(result.rate - 0.5) < 0.02, JSON.stringify(result));
  assert.ok(result.pValue >= 0 && result.pValue <= 1);
});
