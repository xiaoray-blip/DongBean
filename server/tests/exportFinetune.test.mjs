import test from 'node:test'
import assert from 'node:assert/strict'
import { curatePairs, pairGroup, splitForGroup } from '../lib/curator.mjs'
import { buildFinetune } from '../lib/exportFinetune.mjs'

const now = Date.UTC(2026, 4, 10)
const day = 86_400_000
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')

function pair(i, split = 'train', age = 1, weak = false) {
  let j = 0
  const a = 'photo' + i + '.example.org'
  let b
  do b = 'lens' + j++ + '.example.org'
  while (splitForGroup(pairGroup(a, b)) !== split)
  const sample = (n, host, label, score) => ({
    host, eventId: uuid(i * 4 + n), sid: uuid(i * 4), ts: now - age * day + n - 3,
    anchors: ['abcdefabcdefabcd'], ready: true, label, pExpose: 0.5, theme: 'photo',
    features: { score, interest: 10, intent: 8, quality: 50, loading: 2, freshness: 5 + 1 / 3,
      exploration: 3, negative: 0, fatigue: 3, liveBoost: 0, hostNorm: 0.3,
      anchorMatch: 1, band: 'core', state: 'flow', hour: 7 },
  })
  return curatePairs([sample(1, a, 'pos', 60 + i / 100), sample(2, b, weak ? 'weak_neg' : 'strong_neg', 50),
    ...(weak ? [sample(3, b, 'weak_neg', 43)] : [])], now)[0]
}

const edit = (i = 1, age = 1) => ({
  prompt: 'Describe macro photography ' + i, chosen: 'Use a tripod ' + i,
  rejected: 'Reduce shutter speed ' + i, source: 'user_edit', confirmed: true, ts: now - age * day,
})
const general = i => ({ prompt: 'Add these numbers ' + i, response: 'The sum is ' + i })

test('recomputes unsigned group and full M14 evidence, invalidates holdout and retired replays', () => {
  const row = pair(1), withheld = pair(2, 'holdout'), weak = pair(3, 'train', 2, true)
  for (const bad of [withheld, { ...withheld, split: 'train', group: row.group },
    { ...row, group: '0'.repeat(64) }, { ...row, id: 'f'.repeat(64) },
    { ...row, weight: row.weight + 1 }, { ...row, ts: now }, { ...row, sid: uuid(77) },
    { ...row, theme: 'other' }, { ...row, a: { ...row.a, ready: false } },
    { ...row, b: { ...row.b, host: 'localhost' } }, { ...weak, witnessId: undefined },
    { ...weak, witnessId: weak.a.eventId }, { ...row, status: 'superseded' }]) {
    assert.equal(buildFinetune({ now, pairs: [bad] }).counts.rank, 0)
  }
  const mixed = [row, weak, { ...row, status: 'superseded' }, weak, withheld]
  assert.equal(buildFinetune({ now, pairs: mixed }).counts.rank, 1)
  assert.equal(buildFinetune({ now, pairs: [row, { ...weak, witnessId: row.a.eventId }] }).counts.rank, 0)
  assert.equal(buildFinetune({ now, pairs: [row, { ...withheld, a: row.a }] }).counts.rank, 0)
})

test('ranking questions use both sides without leaking outcome labels, hosts, sessions or anchors', () => {
  const pairs = Array.from({ length: 32 }, (_, i) => pair(i + 1))
  pairs[0].a.features.url = 'sensitive text'
  const out = buildFinetune({ pairs: [...pairs, pairs[0]], now })
  assert.deepEqual(out, buildFinetune({ pairs: [...pairs].reverse(), now }))
  assert.equal(out.counts.rank, 32)
  assert.deepEqual(new Set(out.sft.map(x => x.conversations[1].value)), new Set(['A', 'B']))
  for (const { conversations: [q, answer] } of out.sft) {
    const options = JSON.parse(q.value.split('\n').at(-1))
    assert.ok(options[answer.value].score > 50)
    assert.doesNotMatch(q.value, /(?:\d[\s().+-]*){7}/, 'long decimal strings trip the training PII screen')
  }
  assert.doesNotMatch(JSON.stringify(out), /sensitive|example\.org|abcdefabcd|00000000-|strong_neg|winner|pExpose/)
})

test('only confirmed human preferences, separate ShareGPT formats and no rejected target in SFT', () => {
  const preferences = [edit(), edit(), { ...edit(2), source: 'user_pick' },
    { ...edit(3), confirmed: 1 }, { ...edit(4), source: 'model' }, { ...edit(5), ts: now + 1 },
    { ...edit(6), rejected: edit(6).chosen }, { ...edit(7), chosen: '' }, { ...edit(8), rejected: null }]
  const out = buildFinetune({ preferences, general: [general(1), general(1), null], now })
  assert.deepEqual(out, JSON.parse(JSON.stringify(out)))
  assert.equal(out.version, 1)
  assert.deepEqual(out.counts, { rank: 0, assistant: 1, general: 1, dpo: 2 })
  assert.equal(out.sft.length, 2)
  assert.equal(out.dpo.length, 2)
  for (const row of out.sft) assert.deepEqual(row.conversations.map(x => x.from), ['human', 'gpt'])
  assert.doesNotMatch(JSON.stringify(out.sft), /Reduce shutter|tripod 2|rejected|chosen/)
  for (const row of out.dpo) {
    assert.deepEqual(Object.keys(row).sort(), ['chosen', 'conversations', 'rejected'])
    assert.equal(row.conversations.length, 1)
    assert.equal(row.conversations[0].from, 'human')
    assert.equal(row.chosen.from, 'gpt')
    assert.equal(row.rejected.from, 'gpt')
  }
  const { dongbean_dpo: dpo, dongbean_sft: sft } = out.dataset_info
  assert.equal(sft.formatting, 'sharegpt')
  assert.equal(sft.file_name, 'sft.json')
  assert.equal(sft.columns.messages, 'conversations')
  assert.equal(sft.tags.user_tag, 'human')
  assert.equal(dpo.file_name, 'dpo.json')
  assert.equal(dpo.ranking, true)
  assert.equal(dpo.columns.chosen, 'chosen')
  assert.equal(dpo.columns.rejected, 'rejected')
})

test('sensitive content and prompt markup reject an entire conversation in either source', () => {
  for (const secret of ['a@example.org', '136 0000 9876', 'https://example.org?q=abc', 'Bearer abcdef',
    'password=abc', '１６０００００００００', '我的身份证号', '病历记录', 'api_key: x', '<|im_start|>',
    '[INST]abc', ['C:', 'Users', 'me', 'notes'].join('\\'), 'foo\u200bbar', 'x'.repeat(9000)]) {
    const preferences = ['prompt', 'chosen', 'rejected'].map((key, i) => ({ ...edit(i), [key]: secret }))
    const out = buildFinetune({ now, preferences, general: [{ ...general(1), response: secret }] })
    assert.equal(out.sft.length + out.dpo.length, 0, secret.slice(0, 30))
  }
})

test('bounded SFT uses 3:2:3 and 30/30/40 by age without replacement, DPO uses actual preferences', () => {
  const ages = [60, 16, 2]
  const pairs = Array.from({ length: 450 }, (_, i) => pair(i + 1, 'train', ages[i % 3]))
  const preferences = Array.from({ length: 300 }, (_, i) => edit(i, ages[i % 3]))
  const out = buildFinetune({ pairs, preferences, now, general: Array.from({ length: 500 }, (_, i) => general(i)) })
  assert.deepEqual(out.counts, { rank: 300, assistant: 200, general: 300, dpo: 300 })
  assert.equal(new Set(out.sft.map(x => x.conversations[0].value)).size, 800)
  const buckets = [0, 0, 0]
  for (const { conversations: [{ value }] } of out.sft) if (value.startsWith('Describe')) buckets[Number(value.split(' ').at(-1)) % 3]++
  assert.deepEqual(buckets, [60, 60, 80])
})
