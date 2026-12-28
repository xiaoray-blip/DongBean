// node tools/eval/ope.mjs [path.jsonl|-]
// Each line is one finalized Exposure with a precomputed target probability
// vector in the same order as choices. No URLs, scores or ranking heuristics
// are used to infer support. The estimand is per eligible impression, with
// uncertainty clustered by session, conditional on the logged ready set.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const labels = new Set(["strong_neg", "weak_neg", "neutral", "weak_pos", "pos", "strong_pos", "noise"]);
const validId = s => typeof s === "string" && s.length > 0 && s === s.trim();
const invalid = reason => ({ ok: false, reason });
const repetitions = 1000;

function distribution(xs, n) {
  if (!Array.isArray(xs) || xs.length !== n) return false;
  let total = 0;
  for (const p of xs) {
    if (!Number.isFinite(p) || p < 0 || p > 1) return false;
    total += p;
  }
  return Math.abs(total - 1) < 1e-10;
}

function interval(draws) {
  draws.sort((a, b) => a - b);
  const percentile = p => {
    const index = (draws.length - 1) * p;
    const i = Math.floor(index);
    return draws[i] + (draws[i + 1] - draws[i]) * (index - i);
  };
  return [percentile(0.025), percentile(0.975)];
}

function bootstrap(sessions) {
  const missing = { bootstrap: 0, ci95: null, delta95: null };
  if (sessions.length < 2) return missing;
  const estimates = [], deltas = [];
  // A repeatable seed makes comparisons of policies on the same sample paired.
  let seed = 0x9e3779b9;
  for (let b = 0; b < repetitions; b++) {
    let sum = 0, weight = 0, positives = 0, count = 0;
    for (let i = 0; i < sessions.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const session = sessions[Math.floor(seed / 2 ** 32 * sessions.length)];
      sum += session.sum;
      weight += session.weight;
      positives += session.positives;
      count += session.count;
    }
    // Never drop zero-support samples and quietly narrow the interval.
    if (!(weight > 0)) return missing;
    estimates.push(sum / weight);
    deltas.push(sum / weight - positives / count);
  }
  return { bootstrap: repetitions, ci95: interval(estimates), delta95: interval(deltas) };
}

export function snips(rows) {
  if (!Array.isArray(rows)) return invalid("invalid-input");
  const seen = new Set();
  const groups = new Map();
  let count = 0, ignoredNoise = 0, clipped = 0, sum = 0, weight = 0, squared = 0, positives = 0;
  for (const row of rows) {
    if (!validId(row?.sid) || !validId(row?.eventId)) return invalid("missing-identity");
    if (seen.has(row.eventId)) return invalid("duplicate-event");
    seen.add(row.eventId);
    const { choices, probabilities, pExpose, target, outcome } = row;
    if (!Array.isArray(choices) || !choices.length || !choices.every(validId) ||
        new Set(choices).size !== choices.length) return invalid("invalid-choices");
    const action = choices.indexOf(row.host);
    if (action < 0 || !distribution(probabilities, choices.length) ||
        !(probabilities[action] > 0) || !(pExpose > 0 && pExpose <= 1) || !Number.isFinite(pExpose) ||
        Math.abs(pExpose - probabilities[action]) > 1e-10 * pExpose) return invalid("unknown-propensity");
    if (!distribution(target, choices.length)) return invalid("invalid-target");
    if (target.some((p, i) => p > 0 && !probabilities[i])) return invalid("unsupported-target");
    if (!labels.has(outcome?.label)) return invalid("missing-outcome");
    if (outcome.label === "noise") { ignoredNoise++; continue; }

    const reward = Number(outcome.label === "strong_pos" || outcome.label === "pos");
    const ratio = target[action] / pExpose;
    const w = Math.min(20, ratio);
    if (ratio > 20) clipped++;
    const session = groups.get(row.sid) ?? { count: 0, positives: 0, sum: 0, weight: 0 };
    session.count++;
    session.positives += reward;
    session.sum += reward * w;
    session.weight += w;
    groups.set(row.sid, session);
    count++;
    positives += reward;
    sum += reward * w;
    weight += w;
    squared += w * w;
  }

  if (!count) return invalid("no-valid-outcomes");
  if (!(weight > 0 && squared > 0)) return invalid("no-observed-overlap");
  const estimate = sum / weight;
  const baseline = positives / count;
  return {
    ok: true, count, sessions: groups.size, ignoredNoise, clipped, effectiveN: weight * weight / squared,
    estimate, baseline, delta: estimate - baseline, ...bootstrap([...groups.values()])
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let result;
  try {
    const file = process.argv[2] ?? "-";
    const text = readFileSync(file === "-" ? 0 : file, "utf8");
    result = snips(text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line.trim())));
  } catch {
    // Parsing errors may include original data. Only print the reason code.
    result = invalid("unreadable-jsonl");
  }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
