import { createHash } from "node:crypto";
import { isCrawlHostname } from "./cn-filter.mjs";
import { publicArticleUrl } from "./anonCrawl.mjs";

const WINDOW = 14 * 86_400_000;
const MAX_SAMPLES = 2000;
const NEIGHBORS = 8;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const scores = ["score", "interest", "intent", "quality", "loading", "freshness",
  "exploration", "negative", "fatigue", "liveBoost"];
const dimensions = [...scores, "hostNorm", "anchorMatch", "band", "state", "hour"];
const positive = label => label === "strong_pos" || label === "pos";
const negative = label => label === "strong_neg" || label === "weak_neg";
const plain = x => x && typeof x === "object" && [Object.prototype,null].includes(Object.getPrototypeOf(x));
const range = (x, max) => Number.isFinite(x) && x >= 0 && x <= max;
const uuid = x => typeof x === "string" && UUID.test(x);
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function canonical(input) {
  if (typeof input !== "string" || input.length > 255 || /[^\x20-\x7e]/.test(input)) return "";
  const host = input.trim().toLowerCase().replace(/\.$/, "").replace(/^(?:www\.)+/, "");
  return !host.endsWith(".") && isCrawlHostname(host) ? host : "";
}

// Explicit projection only. No page URL, free text, original anchor, outcome
// metadata or caller-supplied train/holdout flag is carried into a pair.
export function normalizeSample(raw, now = Date.now()) {
  if (!plain(raw) || !Number.isSafeInteger(now) || !uuid(raw.eventId) || !uuid(raw.sid) ||
      !Number.isSafeInteger(raw.ts) || raw.ts < 0 || raw.ts > now || raw.ready !== true ||
      typeof raw.theme !== "string" || !/^[a-z]{1,32}$/.test(raw.theme) ||
      (!positive(raw.label) && !negative(raw.label)) || !range(raw.pExpose,1) || raw.pExpose === 0 ||
      !Array.isArray(raw.anchors) || !raw.anchors.length || raw.anchors.length > 8) return null;
  const host = canonical(raw.host);
  if (!host || !publicArticleUrl("https://" + host + "/")) return null;
  const anchors = [...new Set(raw.anchors)];
  if (anchors.length !== raw.anchors.length ||
      anchors.some(a => typeof a !== "string" || !/^[a-f0-9]{16}$/.test(a))) return null;
  const f = raw.features;
  if (!plain(f) || !scores.every(key => range(f[key],100)) ||
      !range(f.hostNorm,1) || !range(f.anchorMatch,1) ||
      !["core","adjacent","explore"].includes(f.band) || !["balanced","flow","breakout"].includes(f.state) ||
      !Number.isInteger(f.hour) || !range(f.hour,23)) return null;
  const features = Object.fromEntries(dimensions.map(key => [key,f[key]]));
  const { eventId, sid, ts, theme, label, pExpose } = raw;
  return { eventId, sid, ts, host, theme, anchors:anchors.sort(), ready:true, label, pExpose, features };
}

// Membership is a function of two canonical hosts alone. No changing salt,
// theme, direction or session may move a held-out pair into training.
export function pairGroup(host1, host2) {
  const a = canonical(host1), b = canonical(host2);
  if (!a || !b || a === b) throw Error("Invalid host pair");
  return digest(["host-pair-v1", ...[a,b].sort()]);
}

export function splitForGroup(group) {
  if (typeof group !== "string" || !/^[a-f0-9]{64}$/.test(group)) throw Error("Invalid preference group");
  return BigInt("0x" + group) % 10n === 0n ? "holdout" : "train";
}

function identity(sample) {
  return [sample.eventId, sample.sid, sample.ts, sample.host, sample.theme, sample.anchors,
    sample.ready, sample.label, sample.pExpose, ...dimensions.map(key => sample.features[key])];
}

export function pairId(a, b) {
  return digest(["preference-v1", identity(a), identity(b)]);
}

export function pairWeight(a) {
  const confidence = a.label === "strong_pos" ? 1 : 0.7;
  return Math.max(0.5, Math.min(3, confidence / Math.sqrt(a.pExpose)));
}

function jaccard(a,b) {
  let common = 0;
  for (const term of a) if (b.includes(term)) common++;
  return common / (a.length + b.length - common);
}

// Both inputs must already be normalized. The second weak-negative exposure
// is checked during curation, before either observation can be consumed.
export function compatiblePair(a, b) {
  return a.ready === true && b.ready === true && positive(a.label) && negative(b.label) &&
    a.eventId !== b.eventId && a.sid === b.sid && a.theme === b.theme && a.host !== b.host &&
    jaccard(a.anchors,b.anchors) >= 0.3;
}

function remember(index,key,item) {
  let recent = index.get(key);
  if (!recent) index.set(key,recent = []);
  recent.push(item);
  if (recent.length > NEIGHBORS) recent.shift();
}

function propose(events, choices) {
  const wins = new Map(), losses = new Map(), weak = new Map();
  const confirmations = new Map();
  for (const item of events) {
    const winner = positive(item.label);
    if (item.label === "weak_neg") {
      const prior = (weak.get(item.host) ?? []).filter(other => jaccard(item.anchors,other.anchors) >= 0.3);
      remember(weak,item.host,item);
      if (!prior.length) continue;
      confirmations.set(item,prior.reverse());
    }
    // At most eight recent counterparts per shared anchor, even if a
    // session consists of a single subject and thousands of exposures.
    const peers = new Set();
    for (const anchor of item.anchors) {
      for (const peer of (winner ? losses : wins).get(anchor) ?? []) peers.add(peer);
      remember(winner ? wins : losses,anchor,item);
    }
    for (const other of peers) {
      const a = winner ? item : other, b = winner ? other : item;
      if (!compatiblePair(a,b)) continue;
      const witnesses = confirmations.get(b)?.filter(w => compatiblePair(a,w));
      if (witnesses && !witnesses.length) continue;
      choices.push({ a, b, witnesses, ts:Math.max(a.ts,b.ts),
        strength:(b.label === "strong_neg" ? 2 : 0) + (a.label === "strong_pos" ? 1 : 0),
        similarity:jaccard(a.anchors,b.anchors), distance:Math.abs(a.ts-b.ts) });
    }
  }
}

function choose(choices, history) {
  choices.sort((x,y) => y.strength - x.strength || y.similarity - x.similarity ||
    x.distance - y.distance || y.ts - x.ts || compare(x.a.eventId,y.a.eventId) || compare(x.b.eventId,y.b.eventId));
  const used = new Set(), taken = new Set(), pairs = [];
  for (const { a, b, witnesses, ts } of choices) {
    if (used.has(a) || used.has(b)) continue;
    const group = pairGroup(a.host,b.host);
    const split = splitForGroup(group);
    const allowed = item => !history.has(item.eventId) || history.get(item.eventId).split === split;
    if (!allowed(a) || !allowed(b)) continue;
    const witness = witnesses?.find(w => !used.has(w) && allowed(w));
    if (witnesses && !witness) continue;
    const key = a.sid + group;
    if (taken.has(key)) continue;
    taken.add(key);
    used.add(a);
    used.add(b);
    if (witness) used.add(witness);
    pairs.push({ id:pairId(a,b), group, sid:a.sid, ts, theme:a.theme, a, b,
      ...(witness ? { witnessId:witness.eventId } : {}),
      weight:pairWeight(a), status:[a,b,witness].some(x => x && history.get(x.eventId)?.retired)
        ? "superseded" : "active", split });
  }
  return pairs.sort((a,b) => a.ts-b.ts || compare(a.id,b.id));
}

// Within one host pair and subtopic, a recent uninterrupted reversal must
// match the entire count of opposing active sessions. Simultaneous conflicting
// votes establish no time order and cannot supersede one another.
function applyReversals(pairs, cutoff) {
  const active = new Map();
  let direction, count = 0;
  for (let i = 0; i < pairs.length;) {
    const first = pairs[i];
    let end = i, tied = false;
    while (end < pairs.length && pairs[end].ts === first.ts) {
      const pair = pairs[end++];
      if (pair.a.host !== first.a.host) tied = true;
      if (!active.has(pair.a.host)) active.set(pair.a.host,[]);
      active.get(pair.a.host).push(pair);
    }
    if (tied || direction !== first.a.host || first.ts < cutoff) count = 0;
    direction = tied ? undefined : first.a.host;
    if (!tied && first.ts >= cutoff) count += end - i;
    const previous = active.get(first.b.host);
    if (previous?.length && count >= previous.length) {
      for (const item of previous) item.status = "superseded";
      previous.length = 0;
    }
    i = end;
  }
}

export function curatePairs(samples, now = Date.now(), history = new Map()) {
  return curate(samples,now,history,MAX_SAMPLES);
}

// A local training window needs room for 200 independent held-out pairs.
// Keep the public offline batch limit separate from the bounded vault.
export const VAULT_SAMPLES = 6000;
export function curateVaultPairs(samples,now,history) {
  return curate(samples,now,history,VAULT_SAMPLES);
}

function curate(samples,now,history,limit) {
  if (!Array.isArray(samples) || samples.length > limit || !Number.isSafeInteger(now)) return [];
  const unique = new Map();
  for (const raw of samples) {
    const event = normalizeSample(raw,now);
    if (!event) continue;
    const prior = unique.get(event.eventId);
    if (prior === undefined) unique.set(event.eventId,event);
    // Conflicting replays invalidate the event irrespective of arrival order.
    else if (prior && JSON.stringify(prior) !== JSON.stringify(event)) unique.set(event.eventId,null);
  }
  const sessions = new Map(), choices = [];
  for (const item of unique.values()) {
    if (!item) continue;
    const key = item.sid + item.theme;
    if (!sessions.has(key)) sessions.set(key,[]);
    sessions.get(key).push(item);
  }
  for (const events of sessions.values()) {
    events.sort((a,b) => a.ts-b.ts || compare(a.eventId,b.eventId));
    propose(events,choices);
  }
  const pairs = choose(choices,history), clusters = new Map();
  for (const pair of pairs) {
    if (pair.status === "superseded") continue;
    const key = pair.group + pair.theme;
    if (!clusters.has(key)) clusters.set(key,[]);
    const options = clusters.get(key);
    const anchors = pair.a.anchors.filter(term => pair.b.anchors.includes(term));
    let cluster = options.find(entry => jaccard(entry.anchors,anchors) >= 0.3);
    if (!cluster) options.push(cluster = { anchors, pairs:[] });
    cluster.pairs.push(pair);
  }
  for (const options of clusters.values()) {
    for (const cluster of options) applyReversals(cluster.pairs,now - WINDOW);
  }
  return pairs;
}
