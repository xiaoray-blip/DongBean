import { createHash } from 'node:crypto'
import { compatiblePair, normalizeSample, pairGroup, pairId, pairWeight, splitForGroup } from './curator.mjs'

const DAY = 86_400_000
const MAX_SFT = 800
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const digest = text => createHash('sha256').update(text).digest('hex')
const compare = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
const human = value => ({ from: 'human', value })
const gpt = value => ({ from: 'gpt', value })
const instruction = (prompt, answer) => ({ conversations: [human(prompt), gpt(answer)] })

function dataset(stage) {
  const dpo = stage === 'dpo'
  return {
    file_name: stage + '.json', formatting: 'sharegpt',
    ...(dpo ? { ranking: true } : {}),
    columns: { messages: 'conversations', ...(dpo ? { chosen: 'chosen', rejected: 'rejected' } : {}) },
    tags: { role_tag: 'from', content_tag: 'value', user_tag: 'human', assistant_tag: 'gpt' },
  }
}

// A stale active copy must not resurrect a held-out or retired exposure.
// Recompute the canonical unordered split even when an input claims "train".
function trainPairs(rows, now) {
  const blocked = new Set(), used = new Set(), unique = new Map()
  for (const row of rows) {
    const keys = [row?.a?.eventId, row?.b?.eventId]
    if (row?.witnessId != null) keys.push(row.witnessId)
    if (row?.status === 'superseded' || row?.split === 'holdout') {
      for (const key of keys) blocked.add(key)
      blocked.add(row.id)
      continue
    }
    const a = normalizeSample(row?.a, now), b = normalizeSample(row?.b, now)
    if (!a || !b || !compatiblePair(a, b)) continue
    const group = pairGroup(a.host, b.host)
    if (splitForGroup(group) !== 'train') {
      for (const key of keys) blocked.add(key)
      continue
    }
    if (row.status !== 'active' || row.split !== 'train' || row.group !== group ||
        row.id !== pairId(a, b) || row.sid !== a.sid || row.theme !== a.theme ||
        row.ts !== Math.max(a.ts, b.ts) || row.weight !== pairWeight(a)) continue
    if (b.label === 'weak_neg'
      ? typeof row.witnessId !== 'string' || !UUID.test(row.witnessId) || new Set(keys).size !== 3
      : keys.length !== 2) continue
    if (unique.has(row.id)) {
      if (unique.get(row.id).witnessId !== row.witnessId) blocked.add(row.id)
      continue
    }
    keys.push(a.sid + group)
    for (const key of keys) {
      if (used.has(key)) blocked.add(key)
      used.add(key)
    }
    unique.set(row.id, { a, b, id: row.id, ts: row.ts, keys, witnessId: row.witnessId })
  }
  return [...unique.values()].filter(p => !blocked.has(p.id) && !p.keys.some(key => blocked.has(key)))
}

// Retain sufficient precision for model features without exporting long
// numeric sequences indistinguishable from personal identifiers.
function project(features) {
  return Object.fromEntries(Object.entries(features).map(([key, value]) =>
    [key, typeof value === 'number' ? Number(value.toFixed(4)) : value]))
}

function rankQuestions(rows, now) {
  const questions = new Map()
  for (const { a, b, id, ts } of trainPairs(rows, now)) {
    // The target is a decision between projected feature sets. No host, UUID,
    // anchor, outcome or propensity reaches the language model.
    const left = project(a.features), right = project(b.features)
    const winner = JSON.stringify(left), loser = JSON.stringify(right)
    if (winner === loser) continue
    const key = digest(JSON.stringify([a.theme, ...[winner, loser].sort()]))
    const existing = questions.get(key)
    if (existing === null) continue
    if (existing && existing.winner !== winner) {
      questions.set(key, null)
      continue
    }
    if (existing && (existing.ts > ts || (existing.ts === ts && existing.id < id))) continue
    const first = parseInt(id.slice(-2), 16) % 2 === 0
    const options = { theme: a.theme, A: first ? left : right, B: first ? right : left }
    const prompt = 'Which item would this reader prefer? Answer only A or B.\n' + JSON.stringify(options)
    if (clean(prompt)) questions.set(key, { id, ts, winner, row: instruction(prompt, first ? 'A' : 'B') })
  }
  return [...questions.values()].filter(Boolean)
}

// Reject the complete conversation, including its alternative answer, on
// common identifiers, credentials, personal paths or role-token delimiters.
function clean(value) {
  if (typeof value !== 'string' || value.length > 4096) return ''
  const text = value.normalize('NFKC').trim()
  if (!text || text.length > 4096 || /[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(text) ||
      /@|:\/\/|www\.|[A-Za-z]:[\\/]|\\\\|\/(?:home|Users)\/|<\||\|>|\[\/?INST\]|<\/?(?:system|assistant|user|s)>/i.test(text) ||
      /(?:\d[\s().+-]*){7}|[a-z0-9_+/=-]{32}|(?:^|\s)(?:\d{1,3}\.){3}\d{1,3}\b/i.test(text) ||
      /password|passwd|bearer\b|api[ _-]?key|secret|credential|cookie|token\b|private key|social security|bank account|medical record/i.test(text) ||
      /密码|验证码|身份证|手机号|电话号码|病历|诊断书|银行卡|银行账号|收件地址|家庭住址|私钥|密钥|口令|私信/.test(text)) return ''
  return text
}

function assistantRows(rows, now) {
  const votes = new Map()
  for (const item of rows) {
    if (item?.confirmed !== true || !['user_edit', 'user_pick'].includes(item.source) ||
        !Number.isSafeInteger(item.ts) || item.ts < 0 || item.ts > now) continue
    const prompt = clean(item.prompt), chosen = clean(item.chosen), rejected = clean(item.rejected)
    if (!prompt || !chosen || !rejected || chosen === rejected) continue
    const prior = votes.get(prompt)
    if (prior && prior.ts > item.ts) continue
    if (prior?.ts === item.ts && (prior.chosen !== chosen || prior.rejected !== rejected)) {
      votes.set(prompt, { ts: item.ts }) // conflicting votes at the same time
      continue
    }
    votes.set(prompt, { prompt, chosen, rejected, ts: item.ts, id: digest(prompt),
      edited: item.source === 'user_edit' || (prior?.ts === item.ts && prior.edited) })
  }
  const dpo = [], edits = []
  for (const { prompt, chosen, rejected, id, ts, edited } of [...votes.values()].filter(v => v.id).sort(compare)) {
    dpo.push({ conversations: [human(prompt)], chosen: gpt(chosen), rejected: gpt(rejected) })
    if (edited) edits.push({ id, ts, row: instruction(prompt, chosen) })
  }
  return { dpo, edits, reserved: new Set(votes.keys()) }
}

function generalRows(rows, reserved) {
  const seen = new Map()
  for (const item of rows) {
    const prompt = clean(item?.prompt), response = clean(item?.response)
    if (!prompt || !response || reserved.has(prompt)) continue
    seen.set(prompt, seen.has(prompt) && seen.get(prompt) !== response ? null : response)
  }
  return [...seen].filter(([, answer]) => answer).map(([prompt, answer]) =>
    ({ id: digest(prompt), row: instruction(prompt, answer) })).sort(compare)
}

// Deterministic weighted sampling without replacement. Empty buckets yield
// their slots to the others, so small personal collections need no padding.
function blend(buckets, schedule, limit) {
  const offsets = buckets.map(() => 0), output = []
  while (output.length < limit) {
    const prior = output.length
    for (const i of schedule) {
      if (offsets[i] < buckets[i].length) output.push(buckets[i][offsets[i]++])
      if (output.length === limit) break
    }
    if (output.length === prior) break
  }
  return { output, offsets }
}

function byAge(rows, now) {
  const buckets = [[], [], []]
  for (const item of rows.sort(compare)) {
    const age = now - item.ts
    buckets[age > 30 * DAY ? 0 : age > 7 * DAY ? 1 : 2].push(item)
  }
  return blend(buckets, [2, 0, 1, 2, 0, 1, 2, 0, 1, 2], MAX_SFT).output
}

// Pure in-memory export. The two training stages have different schemas;
// unedited votes and rejected answers can never become SFT targets.
export function buildFinetune({ pairs = [], preferences = [], general = [], now = Date.now() } = {}) {
  if (![pairs, preferences, general].every(rows => Array.isArray(rows) && rows.length <= 2000) ||
      !Number.isSafeInteger(now) || now < 0) throw new TypeError('Invalid local training input')
  const { dpo, edits, reserved } = assistantRows(preferences, now)
  const ranks = rankQuestions(pairs, now).filter(item => !reserved.has(item.row.conversations[0].value))
  for (const { row } of ranks) reserved.add(row.conversations[0].value)
  const sources = [byAge(ranks, now), byAge(edits, now), generalRows(general, reserved)]
  const { output, offsets: [rank, assistant, publicCount] } = blend(sources, [0, 1, 2, 0, 2, 1, 0, 2], MAX_SFT)
  return {
    version: 1, sft: output.map(item => item.row), dpo,
    dataset_info: { dongbean_sft: dataset('sft'), dongbean_dpo: dataset('dpo') },
    counts: { rank, assistant, general: publicCount, dpo: dpo.length },
  }
}
