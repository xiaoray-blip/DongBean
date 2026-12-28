import { createHash } from "node:crypto";
import { isCrawlHostname } from "./cn-filter.mjs";

const day = 86_400_000;
const shortLived = new Set(["ai", "dev", "news"]);
const lifetime = theme => (shortLived.has(theme) ? 90 : 365) * day;
const derivatives = new Set(["index", "cache", "eval", "adapter"]);
const validTime = value => Number.isSafeInteger(value) && value >= 0;
const validLength = n => Number.isSafeInteger(n) && n >= 300 && n <= 1_000_000;

// Two seeded 32-bit lanes and the MurmurHash3 finalizer. This fingerprint
// is a similarity hint, never an identifier or an authentication mechanism.
function mix(n) {
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return n ^ (n >>> 16);
}

export function simhash(text) {
  // Character trigrams work without a Chinese word segmenter. Whitespace,
  // punctuation and Markdown layout have no vote. Repetition supplies weight.
  const chars = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]/gu) ?? [];
  const width = Math.min(3, chars.length);
  const votes = new Int32Array(64);
  for (let i = 0; width && i + width <= chars.length; i++) {
    let left = 0x811c9dc5, right = 0x9e3779b9;
    for (let j = i; j < i + width; j++) {
      const code = chars[j].codePointAt(0);
      left = Math.imul(left ^ code, 0x01000193);
      right = Math.imul(right ^ code, 0x5bd1e995);
    }
    left = mix(left);
    right = mix(right);
    for (let bit = 0; bit < 32; bit++) {
      votes[bit] += ((left >>> bit) & 1) * 2 - 1;
      votes[bit + 32] += ((right >>> bit) & 1) * 2 - 1;
    }
  }
  let result = 0n;
  for (let bit = 0; bit < votes.length; bit++) {
    if (votes[bit] > 0) result |= 1n << BigInt(bit);
  }
  return result.toString(16).padStart(16, "0");
}

function similar(a, b) {
  if (typeof b !== "string" || !/^[0-9a-f]{16}$/.test(b)) return false;
  let diff = BigInt("0x" + a) ^ BigInt("0x" + b);
  for (let i = 0; i < 3 && diff; i++) diff &= diff - 1n;
  return diff === 0n;
}

// Explicit corpus links take precedence over coarse provenance. Only
// derivatives expire with a document; preference samples and pairs do not.
function withoutDocuments(rows, removed) {
  if (!removed.size) return rows;
  const ids = new Set(), hosts = new Set();
  for (const row of removed) {
    ids.add(row.id);
    for (const host of row.hosts) hosts.add(host);
  }
  return rows.filter(row => {
    if (removed.has(row)) return false;
    if (!derivatives.has(row.kind) || row.id==="gap15-daily") return true;
    const { corpusId, corpusIds } = row.data;
    const links = Array.isArray(corpusIds) ? [...corpusIds] : [];
    if (typeof corpusId === "string") links.push(corpusId);
    if (links.length) return !links.some(id => ids.has(id));
    return row.hosts.length > 0 && !row.hosts.some(host => hosts.has(host));
  });
}

export function pruneCorpus(rows, now = Date.now()) {
  if (!validTime(now)) return rows;
  const expired = new Set();
  for (const row of rows) {
    if (row.kind !== "corpus") continue;
    const { ttlAt, fetchedAt, theme } = row.data;
    if (!validTime(ttlAt) || ttlAt <= now ||
        (validTime(fetchedAt) && fetchedAt + lifetime(theme) <= now)) expired.add(row);
  }
  return withoutDocuments(rows, expired);
}

function checkedUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048 || /[?#]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (url.href === raw && url.protocol === "https:" && !url.username && !url.password && !url.port &&
        isCrawlHostname(url.hostname) && /\.[a-z][a-z0-9-]*$/.test(url.hostname)) return url;
  } catch { /* Reject malformed input without reporting potentially sensitive URLs. */ }
}

export function mergeCorpus(rows, candidate, article, now = Date.now()) {
  if (!["pos","strong_pos"].includes(candidate?.label))return rows;
  return admit(rows,candidate,article,now,false);
}

// A gap proposal is not a reading signal. Only the G3-authorized host can
// call this after independent quality checks and an anonymous re-fetch.
export function mergeGapCorpus(rows,candidate,article,now=Date.now()){
  if (!candidate || "label" in candidate)return rows;
  return admit(rows,candidate,article,now,true);
}

function admit(rows,candidate,article,now,gap){
  // Admission, robots and consent are checked by the caller. Never use
  // title, HTML, form data or page text from the signed-in browsing session.
  if (!validTime(now) || !candidate || !article ||
      !["S", "A"].includes(candidate.quality) ||
      typeof candidate.theme !== "string" || !/^[a-z]{1,32}$/.test(candidate.theme) ||
      !validLength(candidate.textLen) || !validLength(article.textLen) ||
      Math.abs(article.textLen - candidate.textLen) * 5 > candidate.textLen * 2) return rows;
  const url = checkedUrl(candidate.url);
  const { theme, quality } = candidate;
  const { title, markdown } = article;
  const ttlAt = now + lifetime(theme);
  if (!url || !validTime(ttlAt) || typeof title !== "string" || !title.trim() || title.length > 200 ||
      typeof markdown !== "string" || markdown.length > 100_000 ||
      (markdown.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 300) return rows;

  const fresh = pruneCorpus(rows, now);
  const id = "corpus-" + createHash("sha256").update(url.href).digest("hex");
  const data = {
    schemaVersion: 1, url: url.href, title, theme, markdown, quality, fetchedAt: now, ttlAt,
    simhash: simhash(markdown), source: "anon-refetch", ...(gap ? {origin:"llm"} : {})
  };
  const next = { id, kind: "corpus", hosts: [url.hostname], data };
  const previous = new Set();
  const duplicates = new Set();
  let refresh, keep;
  for (const row of fresh) {
    if (row.kind !== "corpus") continue;
    const old = row.data;
    const same = old.url === url.href;
    if (same) {
      if (old.fetchedAt > now) return fresh;
      if (row.id === id && old.markdown === markdown && old.title === title &&
          old.theme === theme && old.quality === quality) {
        refresh = row;
        continue;
      }
      previous.add(row);
    }
    if (typeof old.markdown !== "string" || !similar(data.simhash, old.simhash)) continue;
    duplicates.add(row);
    const bestLength = keep?.data.markdown.length ?? markdown.length;
    if (old.markdown.length > bestLength || (!same && !keep && old.markdown.length === bestLength)) keep = row;
  }
  if (keep) {
    // A new mirror does not replace the longer source. A previous, different
    // document at the mirror's URL is nevertheless obsolete.
    previous.delete(keep);
    return withoutDocuments(fresh, previous);
  }
  for (const duplicate of duplicates) previous.add(duplicate);
  const kept = withoutDocuments(fresh, previous);
  // A successful recheck extends freshness without evicting a valid index.
  return refresh ? kept.map(item => item === refresh ? next : item) : [...kept, next];
}
