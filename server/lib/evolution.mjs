import { createHash, randomUUID } from "node:crypto";
import { isPrivateOrLocalHost } from "./cn-filter.mjs";
import { evolutionPermission, passedArtifactGate } from "./adapterSwitch.mjs";

const day = 86_400_000;
const week = 7 * day;
const limit = 20;
const count = n => Number.isSafeInteger(n) && n >= 0;
const utcDay = now => new Date(now).toISOString().slice(0,10);

// A missing week is not a low-reading week. Ignore the unfinished UTC week.
// Use integer cross products so a rate exactly at 80% remains eligible.
function queryHealth(rows, now) {
  if (!Array.isArray(rows) || rows.length > 520) return null;
  const lows = new Set(), seen = new Set();
  for (const {start,views,deep,llmViews,llmDeep} of rows) {
    if (![start,views,deep,llmViews,llmDeep].every(count) || start % day !== 0 ||
        new Date(start).getUTCDay() !== 1 || start > now || seen.has(start) ||
        deep > views || llmViews > views || llmDeep > llmViews || llmDeep > deep ||
        deep - llmDeep > views - llmViews) return null;
    seen.add(start);
    if (start + week > now || !llmViews) continue;
    if (5n * BigInt(llmDeep) * BigInt(views) < 4n * BigInt(deep) * BigInt(llmViews)) {
      if (lows.has(start - week) || lows.has(start + week)) return false;
      lows.add(start);
    }
  }
  return true;
}

function gapHealth(gap) {
  if (!count(gap?.hits) || !count(gap.total) || gap.hits > gap.total) return null;
  return BigInt(gap.hits) * 10n >= BigInt(gap.total);
}

function cleanQuery(raw) {
  if (typeof raw !== "string" || raw.length > 160) return null;
  const text = raw.normalize("NFKC").trim();
  if (text.length < 2 || text.length > 160 || !/[\p{L}\p{N}]/u.test(text) ||
      /[\p{C}<>@:/\\?=#&%]|\w+\.[a-z]{2,}\b|[a-z0-9+_-]{24,}|(?:\d[\s().+-]*){7}/iu.test(text)) return null;
  return text;
}

function resultOf(raw) {
  if (typeof raw?.href !== "string" || raw.href.length > 2048 || /[?#]/.test(raw.href) ||
      isPrivateOrLocalHost(raw.href) || new URL(raw.href).href !== raw.href ||
      typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 200) return null;
  // Suggestions cannot provide a rank, a label or their own provenance.
  return Object.freeze({href:raw.href,title:raw.title.trim(),origin:"llm"});
}

function committed(row, site, now) {
  const id = "corpus-" + createHash("sha256").update(site.href).digest("hex");
  const data = row?.data;
  return row?.kind === "corpus" && row.id === id && data?.schemaVersion === 1 &&
    data.url === site.href && data.source === "anon-refetch" && ["S","A"].includes(data.quality) &&
    count(data.fetchedAt) && data.fetchedAt <= now && count(data.ttlAt) && data.ttlAt > now &&
    typeof data.simhash === "string" && /^[a-f0-9]{16}$/.test(data.simhash);
}

/**
 * All callbacks are trusted, local capabilities supplied by the host. No
 * default routes or network. enqueueP4 only schedules job.run, never a URL.
 * crawl and quality must use the normal public-crawl and quality pipeline.
 * ingest returns the committed corpus row after admission, not an LLM label.
 * reserveGap(day,20) must atomically persist and return a 1-based slot before
 * a task is enqueued. Rejected or cancelled jobs do not refund reservations.
 * metrics returns completed weekly counts and observed knowledge hits.
 */
export function createEvolution({
  authorize, metrics, enqueueP4, reserveGap, crawl, quality, ingest, publish,
  stage, gate, now = Date.now
} = {}) {
  const disabled = new Set();
  let reservedDay, lastSlot = 0;
  let pending;

  function enabled(kind) {
    if (disabled.has(kind)) return null;
    const owner = evolutionPermission(authorize,kind);
    if (!owner) return null;
    try {
      const time = now();
      if (!count(time)) return null;
      const stats = metrics();
      const healthy = kind === "queries" ? queryHealth(stats.weeks,time) : gapHealth(stats.gap);
      if (healthy === false) disabled.add(kind);
      return healthy === true && !owner.aborted ? owner : null;
    } catch { return null; }
  }

  function reserve(date) {
    if (reservedDay && date < reservedDay) return false;
    if (reservedDay !== date) {reservedDay = date;lastSlot = 0;}
    if (lastSlot >= limit) return false;
    const slot = reserveGap(date,limit);
    if (!count(slot) || slot <= lastSlot || slot > limit) return false;
    lastSlot = slot;
    return true;
  }

  function schedule(kind, raw) {
    const query = cleanQuery(raw);
    const gap = kind === "gap-hunt";
    if (!query || ![enqueueP4,crawl,quality,publish].every(fn => typeof fn === "function") ||
        (gap && (typeof ingest !== "function" || typeof reserveGap !== "function"))) return false;
    const owner = enabled(kind);
    if (!owner) return false;
    try {
      const date = utcDay(now());
      if (gap && !reserve(date)) return false;
      const valid = () => !owner.aborted && enabled(kind) === owner && (!gap || utcDay(now()) === date);
      const task = Object.freeze({query,kind,priority:"P4",origin:"llm"});
      let queued = false, started = false;
      async function run() {
        if (started || !queued) return false;
        started = true;
        try {
          if (!valid()) return false;
          const site = resultOf(await crawl(task,owner));
          if (!site || !valid() || await quality(site,owner) !== true || !valid()) return false;
          if (gap) {
            const row = await ingest(site,owner);
            if (!valid() || !committed(row,site,now())) return false;
          }
          // The sink performs a synchronous, consent-bound commit.
          return publish(site,owner) === true;
        } catch { return false; }
      }
      queued = valid() && enqueueP4(Object.freeze({...task,run}),owner) === true;
      return queued;
    } catch { return false; }
  }

  function discard() {
    pending?.owner.removeEventListener("abort",discard);
    pending = undefined;
  }

  function distill(values) {
    const owner = evolutionPermission(authorize,"distill");
    if (!owner || !Array.isArray(values) || values.length !== 20) return null;
    try {
      // Version 1 follows rankFusion.rankVector. The evaluator gets an
      // immutable snapshot. The proposer only gets an ID and content digest.
      const weights = Array.from({length:20}, (_,i) => values[i]);
      if (weights.length !== 20 || !weights.every(Number.isFinite)) return null;
      const model = Object.freeze({version:1,weights:Object.freeze(weights)});
      const descriptor = Object.freeze({
        candidateId:"rank-"+randomUUID(),
        sha256:createHash("sha256").update(JSON.stringify(model)).digest("hex")
      });
      if (stage(Object.freeze({...descriptor,model}),owner) !== true ||
          owner.aborted || evolutionPermission(authorize,"distill") !== owner) return null;
      discard();
      pending = {owner,model,descriptor};
      owner.addEventListener("abort",discard,{once:true});
      return descriptor;
    } catch { return null; }
  }

  function approve(id) {
    if (!pending || pending.descriptor.candidateId !== id) return null;
    const {owner,descriptor,model} = pending;
    discard();
    if (owner.aborted || evolutionPermission(authorize,"distill") !== owner ||
        !passedArtifactGate(gate,descriptor) || evolutionPermission(authorize,"distill") !== owner) return null;
    return model;
  }

  return Object.freeze({
    queries: query => schedule("queries",query),
    gapHunt: query => schedule("gap-hunt",query),
    distill, approve
  });
}
