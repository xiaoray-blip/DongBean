// Keep this module browser-safe. The offline trainer uses the identical feature order.
const scores = [
  'score', 'interest', 'intent', 'quality', 'loading',
  'freshness', 'exploration', 'negative', 'fatigue', 'liveBoost',
]
const bands = ['core', 'adjacent', 'explore']
const states = ['balanced', 'flow', 'breakout']
const inRange = (value, max) => Number.isFinite(value) && value >= 0 && value <= max

/** Schema v1. Center continuous inputs around a neutral reference for scoring. */
export function rankVector(features) {
  if (!features || !scores.every(key => inRange(features[key], 100))
    || !inRange(features.hostNorm, 1) || !inRange(features.anchorMatch, 1)
    || !bands.includes(features.band) || !states.includes(features.state)
    || !Number.isInteger(features.hour) || !inRange(features.hour, 23)) return null
  const angle = features.hour * Math.PI / 12
  return [
    ...scores.map(key => features[key] / 100 - 0.5),
    features.hostNorm - 0.5, features.anchorMatch - 0.5,
    ...bands.map(b => Number(features.band === b)),
    ...states.map(s => Number(features.state === s)),
    Math.sin(angle), Math.cos(angle),
  ]
}

/** Separate from scoring. A failed or missing gate rolls back immediately. */
export function nextAlpha(current = 0, eligible = false, g4Passed = false) {
  const steps = [0, 0.2, 0.3, 0.4, 0.5, 0.6]
  const index = steps.indexOf(current)
  if (eligible !== true || g4Passed !== true || index < 0) return 0
  return steps[Math.min(index + 1, steps.length - 1)]
}

/** Input is already ranked by S4. Never mutate it or inspect features beyond the prefix. */
export function fuseTop(candidates, model, alpha = 0) {
  const result = candidates.slice()
  if (!inRange(alpha, 0.6) || alpha === 0 || model?.version !== 1 || !Array.isArray(model.weights)) return result
  const prefix = []
  for (let i = 0; i < Math.min(8, candidates.length); i++) {
    const item = candidates[i]
    const vector = rankVector(item?.features)
    if (!vector || vector.length !== model.weights.length) return result
    let logit = 0
    for (let j = 0; j < vector.length; j++) {
      const weight = model.weights[j]
      if (!Number.isFinite(weight)) return result
      logit += vector[j] * weight
    }
    if (!Number.isFinite(logit)) return result
    const score = (1 - alpha) * item.features.score + alpha * 100 / (1 + Math.exp(-logit))
    prefix.push({ index: i, item, score })
  }
  prefix.sort((a, b) => b.score - a.score || a.index - b.index)
  for (let i = 0; i < prefix.length; i++) result[i] = prefix[i].item
  return result
}
