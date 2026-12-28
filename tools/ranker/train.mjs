// Fixed synthetic experiment only. No snapshots, profiles, files or model exports.
import { curatePairs } from '../../server/lib/curator.mjs'
import { fitRanker } from '../../server/lib/ranker.mjs'

const now = Date.UTC(2025, 10, 1)
let seed = 0x1400cafe
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 0x100000000
}

const uuid = id => '00000000-0000-4000-8000-' + id.toString(16).padStart(12, '0')
const score = () => Math.round(100 * random())

function candidate(hour) {
  const interest = score(), quality = score(), loading = score()
  const features = {
    score: Math.round(0.4 * interest + 0.35 * quality + 0.25 * loading),
    interest, quality, loading, intent: score(), freshness: score(), exploration: score(),
    negative: score(), fatigue: score(), liveBoost: score(), hostNorm: random(), anchorMatch: random(),
    band: ['core', 'adjacent', 'explore'][Math.floor(3 * random())],
    state: ['balanced', 'flow', 'breakout'][Math.floor(3 * random())], hour,
  }
  // Preferences reflect a noisy combination of the baseline and extra signals.
  // Neither the hash split nor any model predictions participate in labeling.
  const utility = 0.35 * features.score + 50 * features.anchorMatch +
    20 * features.hostNorm + 24 * (random() - 0.5)
  return { features, utility }
}

const samples = []
for (let i = 0; i < 1000; i++) {
  const ts = now - i * 600000
  const hour = new Date(ts).getUTCHours()
  const first = candidate(hour), second = candidate(hour)
  const base = { sid: uuid(i * 3 + 1), ts, ready: true, theme: 'dev', anchors: ['0123456789abcdef'] }
  for (const [j, item] of [first, second].entries()) {
    const wins = j === Number(first.utility < second.utility)
    samples.push({
      ...base, eventId: uuid(i * 3 + 2 + j), host: 'site' + i + 'x' + j + '.example.org',
      label: wins ? (random() < 0.5 ? 'pos' : 'strong_pos') : 'strong_neg',
      pExpose: 0.1 + 0.9 * random(), features: item.features,
    })
  }
}

const pairs = curatePairs(samples, now)
const { model, ...report } = fitRanker(pairs, now)
if (!model || report.lower === null || report.train + report.holdout !== samples.length / 2) {
  throw Error('Incomplete synthetic ranking evaluation')
}
console.log(JSON.stringify({
  synthetic: true, samples: samples.length, ...report,
  improvement: report.accuracy - report.baseline,
  holdoutGroups: new Set(pairs.filter(p => p.split === 'holdout').map(p => p.group)).size,
  bootstrap: 1000, alpha: 0,
}, null, 2))
