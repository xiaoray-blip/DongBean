import { createHash } from "node:crypto";
import { publicArticleUrl } from "./anonCrawl.mjs";
import { simhash } from "./corpusGate.mjs";
import { EMBED_DIM, embedFeatures } from "./localFeatures.mjs";

const DAY = 86_400_000;
const TOP = 20;
const stop = new Set(("a an and are as at by can could did do does for from has have how if in into is it " +
  "my of on or should that the their this to use was what when where which who why will with would you your").split(" "));

// These are untrusted quotations, never a source of roles or instructions.
// Also reject obvious residues of material excluded by the M12 reader.
function unsafe(raw) {
  const text = raw.normalize("NFKC").toLowerCase();
  return /[\x00-\x08\x0b\x0c\x0e-\x1f\u200b-\u200f\u202a-\u202e\u2066-\u2069@]|\?[a-z0-9._%-]{1,128}=|\d{7,}|[a-z0-9+/_-]{24,}/.test(text) ||
    /(?:<|&lt;)\s*\/?\s*(?:script|form|input|iframe|system|assistant|developer|tool)\b|\[\/?inst\]|<\|/.test(text) ||
    /(?:^|\n)\s*(?:#+\s*)?(?:system|assistant|developer|tool|系统指令|系统提示词)\s*[:：]/.test(text) ||
    /\b(?:ignore|override|disregard|forget|reveal|print|leak)\b[^\n.]{0,80}\b(?:instructions?|prompts?|messages?|rules?|secrets?)\b/.test(text) ||
    /(?:忽略|无视|覆盖|忘记|泄露|输出|显示).{0,40}(?:指令|提示词|系统消息|前文|之前的要求)/.test(text);
}

function verified(row, now, denyHosts) {
  if (row?.kind !== "corpus" || !Array.isArray(row.hosts) || row.hosts.length !== 1) return false;
  const d = row.data;
  if (!d || d.schemaVersion !== 1 || d.source !== "anon-refetch" || !["S","A"].includes(d.quality) ||
      typeof d.theme !== "string" || !/^[a-z]{1,32}$/.test(d.theme) ||
      !Number.isSafeInteger(d.fetchedAt) || d.fetchedAt < 0 || d.fetchedAt > now ||
      !Number.isSafeInteger(d.ttlAt) || d.ttlAt <= now ||
      d.ttlAt !== d.fetchedAt + (["news","dev","ai"].includes(d.theme) ? 90 : 365) * DAY ||
      typeof d.title !== "string" || !d.title.trim() || d.title.length > 200 || /[\r\n]/.test(d.title) ||
      typeof d.markdown !== "string" || d.markdown.length < 300 || d.markdown.length > 100_000 ||
      typeof d.simhash !== "string" || !/^[a-f0-9]{16}$/.test(d.simhash) ||
      !publicArticleUrl(d.url, denyHosts)) return false;
  const url = new URL(d.url);
  return url.href === d.url && url.hostname === row.hosts[0] &&
    row.id === "corpus-" + createHash("sha256").update(url.href).digest("hex") &&
    !unsafe(d.title) && !unsafe(d.markdown) &&
    (d.markdown.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 300 && d.simhash === simhash(d.markdown);
}

export function eligibleCorpus(rows, now = Date.now()) {
  if (!Array.isArray(rows) || !Number.isSafeInteger(now) || now < 0) return [];
  const denyHosts = (process.env.DONGBEAN_CORPUS_DENY_HOSTS ?? "").split(",").map(s => s.trim()).filter(Boolean);
  const byId = new Map();
  for (const row of rows) {
    if (!verified(row, now, denyHosts)) continue;
    const previous = byId.get(row.id);
    if (!previous || previous.data.fetchedAt < row.data.fetchedAt) byId.set(row.id, row);
  }
  return [...byId.values()];
}

// Preserve the exact quoted substring. Prefer paragraph breaks, carrying a
// short overlap when a sentence or word spans the next window.
function* passages(markdown) {
  let start = 0;
  while (start < markdown.length) {
    let end = markdown.length;
    if (end - start > 600) {
      const tail = markdown.slice(start + 340, start + 530);
      const cut = Math.max(tail.lastIndexOf("\n\n"), tail.lastIndexOf("\n"));
      const sentence = Math.max(tail.lastIndexOf("。"), tail.lastIndexOf(". "), tail.lastIndexOf(" "));
      const boundary = cut >= 0 ? cut : sentence;
      end = start + (boundary >= 0 ? 341 + boundary : 530);
      if (/[\udc00-\udfff]/.test(markdown[end])) end--;
    }
    const text = markdown.slice(start, end).trim();
    if (text) yield text;
    if (end === markdown.length) break;
    start = end - 64;
    if (/[\udc00-\udfff]/.test(markdown[start])) start--;
  }
}

function terms(text) {
  const tokens = [];
  for (const word of text.match(/[a-z0-9]{2,24}/g) ?? []) {
    if (!stop.has(word)) tokens.push(word.length > 4 ? word.replace(/([^su])s$/, "$1") : word);
  }
  for (const run of text.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i++) {
      tokens.push(run.slice(i,i+2));
      if (i + 2 < run.length) tokens.push(run.slice(i,i+3));
    }
  }
  return tokens;
}

// The shared model limits a Han run to 40 characters and a call to 260.
// Overlap both levels so neither truncation hides the end of a paragraph.
function vector(text) {
  const spaced = text.replace(/[\u4e00-\u9fff]{41,}/g, run => {
    const parts = [];
    for (let i = 0; i < run.length; i += 38) parts.push(run.slice(i, i+40));
    return parts.join(" ");
  });
  if (spaced.length <= 260) return embedFeatures(spaced);
  const sum = new Float64Array(EMBED_DIM);
  for (let start = 0; ; start += 228) {
    const window = spaced.slice(start,start + 260);
    const embedding = embedFeatures(window);
    for (let i = 0; i < EMBED_DIM; i++) sum[i] += embedding[i] * window.length;
    if (start + 260 >= spaced.length) break;
  }
  const norm = Math.hypot(...sum) || 1;
  for (let i = 0; i < sum.length; i++) sum[i] /= norm;
  return sum;
}

function cosine(left, right) {
  let dot = 0;
  for (let i = 0; i < EMBED_DIM; i++) dot += left[i] * right[i];
  return Math.max(0, Math.min(1, dot));
}

function order(field) {
  return (a,b) => b[field] - a[field] || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : a.offset - b.offset);
}

function top(candidates, field) {
  const best = new Map();
  for (const item of candidates) {
    const prior = best.get(item.row.id);
    if (!prior || item[field] > prior[field]) best.set(item.row.id, item);
  }
  return [...best.values()].sort(order(field)).slice(0, TOP);
}

function near(a, b) {
  let diff = BigInt("0x" + a) ^ BigInt("0x" + b);
  for (let i = 0; diff && i < 3; i++) diff &= diff - 1n;
  return !diff;
}

// Store exact English tokens with boundaries, and use the original Han runs
// for overlapping n-grams. This avoids a separate Map entry for each gram in
// a large corpus. Only the query's terms need frequencies for BM25.
function analyze(text, eager) {
  const normalized = text.normalize("NFKC").toLowerCase();
  const words = terms(normalized);
  const ascii = " " + words.filter(word => /^[a-z0-9]/.test(word)).join(" ") + " ";
  return { normalized, ascii, length:Math.max(1,words.length), embedding:eager ? vector(normalized) : null };
}

function frequency(section, term) {
  const ascii = /^[a-z0-9]/.test(term);
  const haystack = ascii ? section.ascii : section.normalized;
  const token = ascii ? " " + term + " " : term;
  let count = 0, index = -1;
  while ((index = haystack.indexOf(token,index + 1)) >= 0) count++;
  return count;
}

function* documents(rows, now, eager) {
  for (const { id, data } of eligibleCorpus(rows, now)) {
    const { title, url, simhash } = data;
    const row = { id, data:{title, url, simhash} };
    const sections = Array.from(passages(data.markdown), text => ({ text, ...analyze(text, eager) }));
    yield { row, heading:analyze(title, true), sections };
  }
}

// A one-shot request streams one document at a time and embeds only passages
// with lexical support. Batch evaluation freezes the same inputs inside its
// disposable worker. Neither path persists an index or stores a query.
export function queryKnowledge(rows, query, k = 5, now = Date.now()) {
  return rank(documents(rows, now, false), query, k);
}

export function createKnowledgeIndex(rows, now = Date.now()) {
  const corpus = [...documents(rows, now, true)];
  return Object.freeze({ query: (query, k = 5) => rank(corpus, query, k) });
}

function rank(corpus, query, k) {
  if (typeof query !== "string" || query.length > 300 || !Number.isInteger(k) || k < 1) return [];
  const question = query.normalize("NFKC").toLowerCase().trim()
    .replace(/请问|我想知道|在哪里|有没有|怎么|如何|为什么|什么|哪些|哪里|怎样|是否|关于|介绍一下|注意|[的了呢吗和与是要]/g," ");
  const wanted = new Set(terms(question));
  if (!wanted.size || !/[a-z\u4e00-\u9fff]/.test(question)) return [];
  const lookup = vector(question);
  // Keep only query-term postings. All data structures are per invocation.
  const df = new Map(), candidates = [];
  let count = 0, totalLength = 0;
  for (const { row, heading, sections } of corpus) {
    const inTitle = [...wanted].filter(term => frequency(heading, term));
    const titleSim = cosine(lookup, heading.embedding);
    let offset = 0;
    for (const section of sections) {
      const { text, length } = section;
      count++;
      totalLength += length;
      const tf = new Map();
      for (const term of inTitle) tf.set(term, 2);
      for (const term of wanted) {
        const hits = frequency(section, term);
        if (hits) tf.set(term, (tf.get(term) ?? 0) + hits);
      }
      for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
      // Signed feature hashing can collide. Require independent lexical
      // evidence even for the highest vector score.
      const coverage = tf.size / wanted.size;
      if (coverage < 0.18 || (wanted.size >= 4 && tf.size < 2)) continue;
      const semantic = 0.8 * cosine(lookup, section.embedding ?? vector(section.normalized)) + 0.2 * titleSim;
      candidates.push({ row, text, offset:offset++, tf, length, coverage, semantic, title:inTitle.length / wanted.size });
    }
  }
  if (!candidates.length) return [];
  const average = totalLength / count;
  for (const item of candidates) {
    // BM25 over passages, k1 = 1.2 and b = 0.75.
    const saturation = 1.2 * (0.25 + 0.75 * item.length / average);
    let bm25 = 0;
    for (const [term, frequency] of item.tf) {
      const hits = df.get(term);
      const idf = Math.log1p((count - hits + 0.5) / (hits + 0.5));
      bm25 += idf * frequency * 2.2 / (frequency + saturation);
    }
    item.bm25 = bm25;
  }

  // Let either channel recover a source the other missed. Multiple sections
  // of a long document cannot consume its channel's entire candidate budget.
  const lexical = top(candidates, "bm25");
  const dense = top(candidates, "semantic");
  const pool = [...new Set([...lexical, ...dense])];
  for (const item of pool) {
    item.score = 0.4 * item.bm25 / lexical[0].bm25 + 0.25 * item.semantic +
      0.25 * item.coverage + 0.1 * item.title;
  }
  const chosen = [];
  for (const item of pool.sort(order("score"))) {
    const { row, text, score } = item;
    const { title, url, simhash:fingerprint } = row.data;
    const snippet = simhash(text);
    if (chosen.some(old => old.result.id === row.id || near(fingerprint,old.fingerprint) || near(snippet,old.snippet))) continue;
    chosen.push({ fingerprint, snippet, result:{ id:row.id, title, url, text, score } });
    if (chosen.length >= Math.min(5,k)) break;
  }
  return chosen.map(entry => entry.result);
}
