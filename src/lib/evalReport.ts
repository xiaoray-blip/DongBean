import type { Exposure, ExposureOutcome } from "./exposureTypes";
import type { SwipeSample } from "./swipePerformance";
import { summarizeInterleave } from "./interleave";

export type EvalMetric = { value: number | null; n: number };

function ratio(count: number, n: number): EvalMetric {
  return { value: n ? count / n : null, n };
}

function percentile(sorted: number[], fraction: number): EvalMetric {
  const n = sorted.length;
  return { value: n ? sorted[Math.ceil(fraction * n) - 1]! : null, n };
}

function validMs(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
}

function isSwipe(sample: unknown): sample is SwipeSample {
  const s = sample as Partial<SwipeSample> | null;
  return !!s && validMs(s.at) && validMs(s.inputAt) && s.inputAt <= s.at &&
    (s.path === "preloaded" || s.path === "current" || s.path === "inflight" || s.path === "cold");
}

function performanceMetrics(swipes: SwipeSample[]) {
  const wait = swipes.map(s => s.waitMs).filter(validMs).sort((a,b) => a - b);
  const measured = swipes.filter(s => Number.isSafeInteger(s.readySlotsAtSwipe) && s.readySlotsAtSwipe! >= 0);
  const hits = measured.filter(s => s.readySlotsAtSwipe! > 0);
  const swap = hits.filter(s => s.path === "preloaded").map(s => s.contentMs).filter(validMs).sort((a,b) => a - b);
  const blank = swipes.filter(s => typeof s.blankAfter2s === "boolean");
  const checked = swipes.filter(s => typeof s.swapFallback === "boolean");
  return {
    swipes: swipes.length,
    waitP50: percentile(wait, .5), waitP95: percentile(wait, .95), waitP99: percentile(wait, .99),
    hitRate: ratio(hits.length, measured.length), swapP50: percentile(swap, .5),
    blankRate: ratio(blank.filter(s => s.blankAfter2s).length, blank.length),
    fallbackRate: ratio(checked.filter(s => s.swapFallback).length, checked.length)
  };
}

const grades = new Set<ExposureOutcome["label"]>([
  "weak_neg", "strong_neg", "weak_pos", "pos", "strong_pos", "noise", "neutral"
]);
const policies = new Set(["rank-v9", "rank-v0", "draft-v1", "independent-v1", "fallback-v1"]);
const deep = (e: Exposure) => e.outcome?.label === "pos" || e.outcome?.label === "strong_pos";

function recommendations(rows: Exposure[], firstPositive: Map<string,number>, start: number, end: number) {
  const graded = rows.filter(e => e.outcome && grades.has(e.outcome.label));
  const usable = graded.filter(e => e.outcome?.label !== "noise");
  const topics = new Map<string,number>();
  let n = 0;
  for (const { theme } of rows) {
    if (!theme) continue;
    topics.set(theme, (topics.get(theme) ?? 0) + 1);
    n++;
  }
  let entropy = 0;
  for (const count of topics.values()) entropy -= count / n * Math.log(count / n);
  const latest = rows.reduce<Exposure | undefined>((a, b) => a && a.ts > b.ts ? a : b, undefined);
  const discoveries = [...firstPositive.values()].filter(ts => ts >= start && ts < end);
  return {
    shown: rows.length,
    latestPolicy: latest && policies.has(latest.policy) ? latest.policy : null,
    outcomeRate: ratio(graded.length, rows.length),
    deepRate: ratio(usable.filter(deep).length, usable.length),
    strongRate: ratio(usable.filter(e => e.outcome?.label === "strong_pos").length, usable.length),
    negativeRate: ratio(usable.filter(e => e.outcome?.label === "strong_neg" || e.outcome?.label === "weak_neg").length, usable.length),
    entropy: { value: n ? entropy : null, n },
    newTopics: { value: usable.length ? discoveries.length : null, n: usable.length },
    interleave: summarizeInterleave(usable)
  };
}

/** Calendar-day boundaries use local midnight, including through DST and year changes. */
export function buildEvalReport(exposures: readonly Exposure[], samples: readonly unknown[], now = Date.now()) {
  const today = new Date(now);
  const day = (offset: number) => +new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const monday = -((today.getDay() + 6) % 7);
  const seen = new Map<string,Exposure>();
  for (const row of exposures) {
    if (!row?.eventId || !validMs(row.ts) || row.ts > now) continue;
    const old = seen.get(row.eventId);
    if (!old) seen.set(row.eventId, row);
    else if (!old.outcome && row.outcome) seen.set(row.eventId, { ...old, outcome: row.outcome });
  }
  const first = new Map<string,number>();
  const recent: Exposure[] = [];
  const oldest = day(monday - 35);
  for (const row of seen.values()) {
    if (row.theme && deep(row)) first.set(row.theme, Math.min(row.ts, first.get(row.theme) ?? Infinity));
    if (row.ts >= oldest) recent.push(row);
  }
  const swipes = samples.filter(isSwipe).filter(s => s.at <= now);
  const period = (start: number, end: number) => ({
    start, end,
    ...performanceMetrics(swipes.filter(s => s.at >= start && s.at < end)),
    ...recommendations(recent.filter(e => e.ts >= start && e.ts < end), first, start, end)
  });
  // Keep only aggregates. An archived week's totals can be rebuilt after
  // a late outcome, a history deletion or a change to the local time zone.
  return {
    current: period(day(-6), day(1)),
    previous: period(day(-13), day(-6)),
    days: Array.from({ length: 7 }, (_, i) => period(day(i - 6), day(i - 5))),
    // Four selectable full weeks, plus a fifth for the oldest comparison.
    weeks: Array.from({ length: 5 }, (_, i) => period(day(monday - 7 * (i + 1)), day(monday - 7 * i)))
  };
}

export type EvalReport = ReturnType<typeof buildEvalReport>;

export function missedGoals(period: EvalReport["current"]) {
  const missed: ("waitP50" | "waitP95" | "hitRate")[] = [];
  if (period.waitP50.value != null && period.waitP50.value > 300) missed.push("waitP50");
  if (period.waitP95.value != null && period.waitP95.value > 1500) missed.push("waitP95");
  if (period.hitRate.value != null && period.hitRate.value < .85) missed.push("hitRate");
  return missed;
}
