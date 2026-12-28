import { idbResult, personalTxn } from "./personalStore";
import type { Exposure, ExposureOutcome } from "./exposureTypes";

type Patch = { event?: Exposure; outcome?: ExposureOutcome };
type Session = {
  owner: AbortSignal;
  controller: AbortController;
  pending: Map<string, Patch>;
  writing?: Promise<void>;
};

let session: Session | undefined;
const BATCH = 128;
const MAX_PENDING = 16_384; // Bound memory even if the disk is unavailable.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const policies = new Set(["rank-v9", "rank-v0", "draft-v1", "independent-v1", "fallback-v1"]);
const labels = new Set(["noise", "strong_neg", "weak_neg", "neutral", "weak_pos", "pos", "strong_pos"]);
const integer = (x: number) => Number.isSafeInteger(x) && x >= 0;
const identifier = (s: string) => typeof s === "string" && uuid.test(s);

function validHost(host: string) {
  return typeof host === "string" && host.length <= 253 && host.includes(".") &&
    host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

// Subtract one UTC calendar year, clamping February 29 to February 28.
function cutoff(now: number) {
  const date = new Date(now);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.getTime();
}

// Project an immutable decision at display time. Never persist URLs, titles,
// arbitrary extra properties, or caller-owned arrays that may change later.
function decision(row: Exposure, oldest: number, now: number): Exposure | undefined {
  if (!row || !identifier(row.eventId) || !identifier(row.sid) || !integer(row.ts) ||
      row.ts <= oldest || row.ts > now || !integer(row.pos) || !row.pos ||
      !integer(row.score) || row.score > 100 || !policies.has(row.policy) ||
      typeof row.theme !== "string" || !/^[a-z]{1,32}$/.test(row.theme) ||
      !["balanced", "flow", "breakout"].includes(row.state) || !["core", "adjacent", "explore"].includes(row.band) ||
      !["pool", "discovered", "live", "llm"].includes(row.origin) || !["base", "A", "B"].includes(row.arm) ||
      typeof row.experiment !== "boolean" || typeof row.independent !== "boolean" ||
      !Array.isArray(row.choices) || !row.choices.length || row.choices.length > 6 ||
      !Array.isArray(row.probabilities) || row.probabilities.length !== row.choices.length) return;
  const choices = [...row.choices], probabilities = [...row.probabilities];
  const selected = choices.indexOf(row.host);
  if (selected < 0 || !choices.every(validHost) || new Set(choices).size !== choices.length ||
      probabilities.some(p => !Number.isFinite(p) || p < 0 || p > 1) ||
      Math.abs(probabilities.reduce((sum, p) => sum + p, 0) - 1) > 1e-9 ||
      row.pExpose !== probabilities[selected] || row.pExpose <= 0) return;
  const { eventId, sid, ts, pos, host, theme, state, band, score, policy, arm, experiment, independent, origin, pExpose } = row;
  return { eventId, sid, ts, pos, host, theme, state, band, score, policy, arm, experiment, independent, origin,
    choices, probabilities, pExpose };
}

function result(row?: ExposureOutcome): ExposureOutcome | undefined {
  if (!row || !labels.has(row.label) || !integer(row.activeMs) || !integer(row.dwellMs) ||
      !Number.isFinite(row.scroll) || row.scroll < 0 || row.scroll > 1) return;
  const { label, activeMs, dwellMs, scroll } = row;
  return { label, activeMs, dwellMs, scroll, ...(row.waitMs !== undefined && integer(row.waitMs) ? {waitMs:row.waitMs} : {}) };
}

export function openExposureLog(signal: AbortSignal): void {
  if (signal.aborted || session?.owner === signal) return;
  session?.controller.abort();
  const active: Session = { owner: signal, controller: new AbortController(), pending: new Map() };
  session = active;
  const close = () => active.controller.abort();
  signal.addEventListener("abort", close, { once: true });
  active.controller.signal.addEventListener("abort", () => {
    signal.removeEventListener("abort", close);
    active.pending.clear();
    if (session === active) session = undefined;
  }, { once: true });
  void flushExposures().catch(() => {}); // Trim on open, even before another impression.
}

function stage(active: Session, id: string, change: Patch) {
  const previous = active.pending.get(id);
  if (previous || active.pending.size < MAX_PENDING) {
    active.pending.set(id, {
      event: previous?.event ?? change.event,
      outcome: previous?.outcome ?? change.outcome
    });
  }
  // Even a full buffer must attempt to drain when the disk becomes available.
  if (!active.writing) void flushExposures().catch(() => {}); // Retain pending writes for a retry.
}

export function logExposure(event: Exposure): void {
  if (!session) return;
  const now = Date.now();
  const row = decision(event, cutoff(now), now);
  if (row) stage(session, row.eventId, { event: row });
}

export function finishExposure(eventId: string, outcome: ExposureOutcome): void {
  if (!session || !identifier(eventId)) return;
  const completed = result(outcome);
  if (completed) stage(session, eventId, { outcome: completed });
}

async function purge(table: IDBObjectStore, oldest: number) {
  const index = table.index("ts");
  for (;;) {
    const keys = await idbResult(index.getAllKeys(IDBKeyRange.upperBound(oldest), BATCH));
    for (const key of keys) table.delete(key);
    if (keys.length < BATCH) return;
  }
}

async function write(active: Session): Promise<void> {
  const signal = active.controller.signal;
  try {
    do {
      const batch: [string, Patch][] = [];
      for (const entry of active.pending) {
        batch.push(entry);
        if (batch.length === BATCH) break;
      }
      await personalTxn(signal, ["exposures"], "readwrite", async ({ exposures }) => {
        const now = Date.now(), oldest = cutoff(now);
        await purge(exposures, oldest);
        const existing: (Exposure | undefined)[] = await Promise.all(batch.map(([id]) => idbResult(exposures.get(id))));
        batch.forEach(([id, patch], i) => {
          const saved = existing[i];
          if (saved && (saved.eventId !== id || saved.outcome || !patch.outcome)) return;
          const event = saved ? decision(saved, oldest, now) : patch.event;
          if (!event || event.ts <= oldest || event.ts > now) return; // No orphan result rows.
          exposures.put(patch.outcome ? { ...event, outcome: patch.outcome } : event, id);
        });
      });
      // A completion arriving during the transaction replaces its patch.
      // Remove only the exact versions that were durably committed.
      for (const [id, patch] of batch) if (active.pending.get(id) === patch) active.pending.delete(id);
    } while (active.pending.size);
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof DOMException && error.name === "AbortError") active.controller.abort();
    throw error;
  } finally {
    active.writing = undefined;
  }
}

export function flushExposures(): Promise<void> {
  if (!session) return Promise.resolve();
  return session.writing ??= write(session);
}

export async function readExposures(signal: AbortSignal, since: number): Promise<Exposure[]> {
  const active = session;
  if (!active || signal.aborted || !Number.isFinite(since)) return [];
  const reading = AbortSignal.any([active.controller.signal, signal]);
  try {
    await flushExposures();
    if (reading.aborted) return [];
    const now = Date.now();
    if (since > now) return [];
    const oldest = cutoff(now);
    const range = IDBKeyRange.bound(Math.max(since, oldest + 1), now);
    const rows: Exposure[] = await personalTxn(reading, ["exposures"], "readonly",
      ({ exposures }) => idbResult(exposures.index("ts").getAll(range)));
    if (reading.aborted) return [];
    const checked: Exposure[] = [];
    for (const row of rows) {
      const event = decision(row, oldest, now);
      if (!event) continue;
      const outcome = result(row.outcome);
      if (outcome) event.outcome = outcome;
      checked.push(event);
    }
    return checked;
  } catch (error) {
    if (reading.aborted) return [];
    throw error;
  }
}
