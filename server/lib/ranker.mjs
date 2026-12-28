import { compatiblePair, normalizeSample, pairGroup, pairId, pairWeight, splitForGroup } from './curator.mjs'
import { rankVector } from './rankFusion.mjs'

// Never trust an imported split, ID or propensity weight. An exposure cannot be
// reused in a different pair, even if the second pair hashes to the other split.
function verifiedPairs(rows, now) {
  const unique = new Map()
  const retired = new Set()
  // One vote per session and host pair, and one use per exposure.
  const seen = new Set()
  const conflicts = new Set()
  for (const row of rows) {
    if (row?.status === 'superseded') retired.add(row.id)
    if (row?.status !== 'active' || unique.has(row.id)) continue
    const a = normalizeSample(row.a, now)
    const b = normalizeSample(row.b, now)
    if (!a || !b || !compatiblePair(a, b)) continue
    const group = pairGroup(a.host, b.host)
    const split = splitForGroup(group)
    const weight = pairWeight(a)
    if (row.id !== pairId(a, b) || row.group !== group || row.split !== split
      || row.sid !== a.sid || row.theme !== a.theme || row.weight !== weight
      || row.ts !== Math.max(a.ts, b.ts)) continue
    unique.set(row.id, { id: row.id, a, b, group, split, weight })
    for (const key of [a.eventId, b.eventId, a.sid + group]) {
      if (seen.has(key)) conflicts.add(key)
      seen.add(key)
    }
  }
  const valid = [...unique.values()].filter(({ id, a, b, group }) =>
    !retired.has(id) && !conflicts.has(a.eventId) && !conflicts.has(b.eventId) && !conflicts.has(a.sid + group))
  valid.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return valid.map(({ a, b, weight, split, group }) => {
    const winner = rankVector(a.features)
    const loser = rankVector(b.features)
    return {
      weight, split, group, baseline: credit(a.features.score - b.features.score),
      difference: winner.map((x, j) => x - loser[j]),
    }
  })
}

function dot(w, x) {
  let sum = 0
  for (let j = 0; j < w.length; j++) sum += w[j] * x[j]
  return sum
}

// Full batch gradient descent on weighted log(1 + exp(-w·(winner-loser)))
// plus L2. The curator already corrected exposure propensities in pairWeight.
function trainLogistic(rows) {
  const weights = Array(rows[0].difference.length).fill(0)
  const total = rows.reduce((sum, row) => sum + row.weight, 0)
  const gradient = new Float64Array(weights.length)
  for (let iteration = 0; iteration < 160; iteration++) {
    gradient.fill(0)
    for (const { difference, weight } of rows) {
      const scale = weight / (1 + Math.exp(dot(weights, difference)))
      for (let j = 0; j < weights.length; j++) gradient[j] += scale * difference[j]
    }
    for (let j = 0; j < weights.length; j++) {
      weights[j] += 0.3 * (gradient[j] / total - 0.01 * weights[j])
    }
  }
  return { version: 1, weights }
}

// Equal scores must not give credit for the input convention that a is the winner.
function credit(margin) {
  return margin === 0 ? 0.5 : Number(margin > 0)
}

function pairedInterval(groups) {
  if (groups.length < 2) return { lower: null, upper: null }
  const draws = []
  let seed = 0x1400beef
  for (let round = 0; round < 1000; round++) {
    let delta = 0
    let count = 0
    // Both predictors see exactly the same draw of complete, unordered host groups.
    for (let i = 0; i < groups.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const group = groups[Math.floor(seed / 0x100000000 * groups.length)]
      count += group.count
      delta += group.delta
    }
    draws.push(delta / count)
  }
  draws.sort((a, b) => a - b)
  return { lower: draws[24], upper: draws[974] }
}

/** Offline eligibility is only the statistical prerequisite. It cannot enable fusion. */
export function fitRanker(pairs, now = Date.now()) {
  const valid = verifiedPairs(Array.isArray(pairs) ? pairs : [], now)
  const training = valid.filter(row => row.split === 'train')
  const held = valid.filter(row => row.split === 'holdout')
  const report = {
    train: training.length, holdout: held.length, baseline: null, accuracy: null,
    lower: null, upper: null, eligible: false, model: null,
  }
  if (training.length < 50) return report
  report.model = trainLogistic(training)
  if (!held.length) return report

  let baseline = 0
  let correct = 0
  const groups = new Map()
  for (const row of held) {
    const prediction = credit(dot(report.model.weights, row.difference))
    correct += prediction
    baseline += row.baseline
    const stats = groups.get(row.group) || { delta: 0, count: 0 }
    stats.delta += prediction - row.baseline
    stats.count++
    groups.set(row.group, stats)
  }
  const { lower, upper } = pairedInterval([...groups.values()])
  return {
    ...report, baseline: baseline / held.length, accuracy: correct / held.length,
    lower, upper, eligible: lower !== null && lower > 0,
  }
}
