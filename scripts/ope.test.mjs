import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { snips } from "../tools/eval/ope.mjs";

const entry = fileURLToPath(new URL("../tools/eval/ope.mjs", import.meta.url));
const row = (sid, eventId, arm, label, options = {}) => ({
  sid, eventId, host: arm ? "b.example" : "a.example",
  choices: ["a.example", "b.example"], probabilities: [0.5, 0.5],
  pExpose: 0.5, target: [0.5, 0.5], outcome: { label }, ...options
});

test("SNIPS estimates a different policy from synthetic randomized choices with <5% relative error", () => {
  // The generator chooses B 25% of the time. The target chooses B 80%.
  // True conditional positive rates are A=10%, B=70% (target value 58%).
  let seed = 731;
  const draw = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32);
  const rows = Array.from({ length: 20000 }, (_, i) => {
    const b = draw() < 0.25;
    return row(String(i >> 4), "e" + i, b, draw() < (b ? 0.7 : 0.1) ? "pos" : "neutral", {
      probabilities: [0.75, 0.25], pExpose: b ? 0.25 : 0.75, target: [0.2, 0.8]
    });
  });
  const result = snips(rows);
  assert.equal(result.ok, true);
  assert.ok(Math.abs(result.estimate / 0.58 - 1) < 0.05, JSON.stringify(result));
  assert.ok(Math.abs(result.baseline - 0.25) < 0.02);
  assert.equal(result.sessions, 1250);
  assert.equal(result.bootstrap, 1000);
  assert.ok(result.ci95[0] < result.estimate && result.ci95[1] > result.estimate);
  assert.ok(result.delta95[0] > 0.2);
  assert.deepEqual(snips(rows), result, "fixed seed produces reproducible intervals");
});

test("whole sessions are resampled together; outcomes inside each synthetic session are perfectly correlated", () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(i < 100 ? "x" : "y",
    "e" + i, false, i < 100 ? "strong_pos" : "weak_pos"));
  const result = snips([...rows, row("z", "noise", false, "noise")]);
  assert.equal(result.estimate, 0.5);
  assert.equal(result.ignoredNoise, 1);
  assert.equal(result.sessions, 2);
  assert.deepEqual(result.ci95, [0, 1]);
  assert.deepEqual(result.delta95, [0, 0]);
});

test("weights clip at 20, with paired comparison to observed production reward", () => {
  const result = snips([
    row("x", "1", false, "strong_pos", { probabilities: [0.01, 0.99], target: [1,0], pExpose: 0.01 }),
    row("y", "2", true, "weak_neg")
  ]);
  assert.equal(result.estimate, 20 / 21);
  assert.equal(result.clipped, 1);
  assert.equal(result.baseline, 0.5);
  assert.equal(result.delta, 20 / 21 - 0.5);
  assert.ok(result.effectiveN > 1 && result.effectiveN < 2);
});

test("no estimate for absent, unsupported, inconsistent or duplicate observations", () => {
  const ok = row("x", "1", false, "pos");
  for (const invalid of [
    { target: undefined }, { probabilities: undefined }, { pExpose: undefined },
    { probabilities: [1, 0], pExpose: 1 }, { pExpose: 0.4 }, { pExpose: 0 },
    { target: [1, -1] }, { target: [0.5, 0.4] }, { target: [0, 1, 0] },
    { target: [NaN, 1] }, { probabilities: [0.5, 0.4] }, { probabilities: [0.5, Infinity] },
    { choices: ["a.example", "a.example"] }, { host: "not-ready" },
    { eventId: "" }, { sid: "" }, { outcome: undefined }, { outcome: { label: "unknown" } }
  ]) {
    const result = snips([ok, { ...ok, eventId: "2", ...invalid }]);
    assert.equal(result.ok, false, JSON.stringify(invalid));
    assert.equal(result.estimate, undefined);
  }
  for (const invalid of [[], [ok, ok], [{...ok, target: [0, 1]}], [{...ok, outcome:{label:"noise"}}]]) {
    assert.equal(snips(invalid).ok, false);
  }
});

test("deterministic serving permits only the supported target and a single session has no interval", () => {
  const ok = row("x", "only", false, "pos", { probabilities: [1, 0], pExpose: 1, target: [1, 0] });
  assert.equal(snips([ok]).estimate, 1);
  assert.equal(snips([ok]).ci95, null);
  assert.equal(snips([{ ...ok, target: [0.9999, 0.0001] }]).ok, false);
});

test("JSONL CLI reads stdin and fails closed without echoing any input on errors", () => {
  const sample = row("private-session", "secret-event", false, "pos");
  const run = input => spawnSync(process.execPath, [entry, "-"], { input, encoding: "utf8" });
  const result = run(JSON.stringify(sample) + "\n");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).estimate, 1);
  for (const input of [
    JSON.stringify({ ...sample, probabilities: [1, 0], pExpose: 1 }),
    JSON.stringify(sample) + "\n" + "secret-event INVALID JSON",
    ""
  ]) {
    const denied = run(input);
    assert.notEqual(denied.status, 0);
    assert.doesNotMatch(denied.stdout + denied.stderr, /secret-event|private-session|\.example/);
    assert.doesNotMatch(denied.stdout, /estimate/);
  }
});
