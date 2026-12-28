import assert from 'node:assert/strict'
import test from 'node:test'
import { fitRanker } from '../lib/ranker.mjs'
import { fuseTop, nextAlpha, rankVector } from '../lib/rankFusion.mjs'
import { curatePairs, pairGroup, splitForGroup } from '../lib/curator.mjs'

const now = Date.UTC(2025, 10, 1)
const features = {
  score: 50, interest: 50, intent: 50, quality: 50, loading: 50,
  freshness: 50, exploration: 50, negative: 0, fatigue: 0, liveBoost: 0,
  hostNorm: 0.5, anchorMatch: 0.5, band: 'core', state: 'balanced', hour: 12,
}
const uuid = i => '00000000-0000-4000-8000-' + i.toString(16).padStart(12, '0')
function pair(i, split, { group = i, session = i, direction = 1, p = 1, gap = 0, reverse = false } = {}) {
  let a, b
  for (let j = 0; j < 100; j++) {
    a = 'one' + group + 'x' + j + '.example.org'
    b = 'two' + group + 'x' + j + '.example.org'
    if (splitForGroup(pairGroup(a, b)) === split) break
  }
  if (reverse) [a, b] = [b, a]
  const base = {
    sid: uuid(3 * session + 1), ts: now - i, theme: 'dev', anchors: ['0123456789abcdef'],
    ready: true, pExpose: 1,
  }
  const [result] = curatePairs([
    { ...base, eventId: uuid(3 * i + 2), label: 'strong_pos', host: a, pExpose: p,
      features: { ...features, score: 50 + gap, anchorMatch: (1 + direction) / 2 } },
    { ...base, eventId: uuid(3 * i + 3), label: 'strong_neg', host: b,
      features: { ...features, score: 50 - gap, anchorMatch: (1 - direction) / 2 } },
  ], now)
  assert.equal(result?.split, split)
  return result
}
const train = () => Array.from({ length: 50 }, (_, i) => pair(i, 'train'))
const holdout = () => Array.from({ length: 20 }, (_, i) => pair(100 + i, 'holdout', { gap: -1 }))
const empty = {
  train: 0, holdout: 0, baseline: null, accuracy: null, lower: null,
  upper: null, eligible: false, model: null,
}

test('50 distinct active training pairs are required, even with a large holdout', () => {
  assert.deepEqual(fitRanker([]), empty)
  const rows = train()
  const [first, ...rest] = rows
  assert.deepEqual(fitRanker([...rest, ...rest, ...holdout(), { ...first, status: 'superseded' }]),
    { ...empty, train: 49, holdout: 20 })
  const { model, ...summary } = fitRanker(rows)
  assert.equal(model.version, 1)
  assert.ok(model.weights.every(Number.isFinite))
  assert.deepEqual({ ...summary, model: null }, { ...empty, train: 50 })
})

test('counterfeit groups, splits, metadata and overlapping exposure IDs cannot enter the model', () => {
  const [valid, ...rest] = train()
  const withheld = pair(100, 'holdout')
  assert.equal(valid.group, pairGroup(valid.b.host, valid.a.host))
  for (const bad of [
    { ...withheld, split: 'train' },
    { ...withheld, split: 'train', group: valid.group },
    { ...valid, id: 'f'.repeat(64) },
    { ...valid, ts: valid.ts + 1 },
    { ...valid, weight: 2 },
    { ...valid, theme: 'news' },
    { ...valid, sid: uuid(999) },
    { ...valid, status: 'unknown' },
    { ...valid, a: { ...valid.a, features: { ...features, hour: 24 } } },
    { ...valid, a: { ...valid.a, ready: false } },
    { ...valid, b: { ...valid.b, label: 'pos' } },
    null, {},
  ]) assert.deepEqual(fitRanker([...rest, bad]), { ...empty, train: 49 })
  const repeated = pair(500, 'train', { group: 0, session: 0 })
  assert.deepEqual(fitRanker([...rest, valid, repeated]), { ...empty, train: 49 })
  const overlap = pair(0, 'holdout')
  assert.deepEqual(fitRanker([...rest, valid, overlap]), { ...empty, train: 49 })
  assert.deepEqual(fitRanker([...rest, valid, { ...valid, status: 'superseded' }]), { ...empty, train: 49 })
})

test('precomputed pair weights influence fitting, never the holdout or tie credit', () => {
  function weighted(lowProbability) {
    return Array.from({ length: 50 }, (_, i) => pair(i, 'train', {
      direction: i % 2 ? 1 : -1, p: (i % 2 === lowProbability) ? 0.1 : 1,
    }))
  }
  const evaluation = [pair(60, 'holdout'), pair(61, 'holdout')]
  const plus = fitRanker([...weighted(1), ...evaluation])
  const minus = fitRanker([...weighted(0), ...evaluation])
  assert.equal(plus.accuracy, 1)
  assert.equal(minus.accuracy, 0)
  assert.equal(plus.baseline, 0.5)
  assert.equal(minus.baseline, 0.5)
  const ties = fitRanker([...train(), pair(60, 'holdout', { direction: 0 }), pair(61, 'holdout', { direction: 0 })])
  assert.equal(ties.accuracy, 0.5)
  assert.equal(ties.lower, 0)
  assert.equal(ties.eligible, false)
})

test('bootstrap is reproducible, isolated from fitting, and resamples whole host pairs', () => {
  const rows = train()
  const success = fitRanker([...rows, ...holdout()])
  assert.equal(success.accuracy, 1)
  assert.equal(success.baseline, 0)
  assert.equal(success.lower, 1)
  assert.equal(success.upper, 1)
  assert.equal(success.eligible, true)
  assert.deepEqual(success.model, fitRanker(rows).model)
  const clustered = Array.from({ length: 20 }, (_, i) =>
    pair(100 + i, 'holdout', { group: 123, gap: -1, reverse: !!(i % 2) }))
  const single = fitRanker([...rows, ...clustered])
  assert.equal(single.lower, null)
  assert.equal(single.upper, null)
  assert.equal(single.eligible, false)
  const mixed = [...rows, ...clustered, pair(130, 'holdout', { direction: -1, gap: 1 })]
  const result = fitRanker(mixed)
  assert.deepEqual(result, fitRanker(mixed.reverse()))
  assert.deepEqual(result.model, success.model)
  assert.equal(result.accuracy, 20 / 21)
  assert.equal(result.lower, -1)
  assert.equal(result.upper, 1)
  assert.equal(result.eligible, false)
})

test('fusion reorders only the top eight by blended score, with stable ties and original identities', () => {
  const { model } = fitRanker(train())
  const items = Object.freeze(Array.from({ length: 10 }, (_, i) => Object.freeze({
    id: i, features: { ...features, score: i < 7 ? 52 : 50, anchorMatch: i < 7 ? 0 : 1 },
  })))
  assert.deepEqual(fuseTop(items, model), items)
  const reordered = fuseTop(items, model, 0.2)
  const ids = [7, 0, 1, 2, 3, 4, 5, 6, 8, 9]
  ids.forEach((id, i) => assert.equal(reordered[i], items[id]))
  assert.equal(items[0].id, 0)
  const spread = [{ features: { ...features, score: 100, anchorMatch: 0 } }, items[7]]
  assert.deepEqual(fuseTop(spread, model, 0.2), spread)
  assert.equal(fuseTop(spread, model, 0.6)[0], items[7])
})

test('invalid inputs and out-of-range alpha fall back to the original ranking', () => {
  const { model } = fitRanker(train())
  const items = [{ features: { ...features, anchorMatch: 0 } }, { features: { ...features, anchorMatch: 1 } }]
  for (const value of [-1, 0.61, NaN, Infinity, '0.3']) assert.deepEqual(fuseTop(items, model, value), items)
  for (const bad of [null, {}, { ...model, version: 2 }, { ...model, weights: [1] },
    { ...model, weights: Array(model.weights.length) }, { ...model, weights: model.weights.map(() => NaN) }])
    assert.deepEqual(fuseTop(items, bad, 0.2), items)
  for (const invalid of [
    { score: 101 }, { hour: 24 }, { hour: 2.1 }, { quality: NaN }, { hostNorm: -1 },
    { anchorMatch: 2 }, { band: 'other' }, { state: 'unknown' }, { loading: '0' },
  ]) {
    const malformed = { features: { ...features, ...invalid } }
    assert.equal(rankVector(malformed.features), null)
    assert.deepEqual(fuseTop([...items, malformed], model, 0.2), [...items, malformed])
  }
})

test('alpha requires both a positive lower bound and independent G4 on each step', () => {
  assert.equal(nextAlpha(), 0)
  let alpha = 0
  for (const expected of [0.2, 0.3, 0.4, 0.5, 0.6, 0.6]) {
    alpha = nextAlpha(alpha, true, true)
    assert.equal(alpha, expected)
    assert.equal(nextAlpha(alpha, false, true), 0)
    assert.equal(nextAlpha(alpha, true, false), 0)
    assert.equal(nextAlpha(alpha, true, 'true'), 0)
  }
  assert.equal(nextAlpha(0.1, true, true), 0)
  assert.equal(nextAlpha(NaN, true, true), 0)
})
