import type { ConsolidatedMemoryFact, MemoryEpisode } from "./agentMemory";
import { idbResult, personalTxn } from "./personalStore";

export const LEGACY_MEMORY = "playmate-agent-memory-v1";
export const EPISODE_LIMIT = 5000;
export const HOT_LIMIT = 200;

type Search = { query: string; timestamp: number };
type Details = {
  facts: ConsolidatedMemoryFact[];
  recentSearches: Search[];
};
type MemoryMeta = Details & { version: 2; migrated: boolean; updatedAt: number };
export type StoredMemory = Details & { episodes: MemoryEpisode[]; count: number };

// Equal timestamps use the primary key order of the IndexedDB index.
export function byTime(a: MemoryEpisode, b: MemoryEpisode) {
  return a.timestamp - b.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function latestEpisodes(rows: MemoryEpisode[]) {
  const unique = new Map<string, MemoryEpisode>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || !Number.isFinite(row.timestamp) ||
        typeof row.host !== "string" || typeof row.theme !== "string" || typeof row.title !== "string" ||
        !Number.isFinite(row.valence) || !Number.isFinite(row.importance)) {
      throw Error("Invalid memory episode");
    }
    const prior = unique.get(row.id);
    if (!prior || prior.timestamp <= row.timestamp) unique.set(row.id, row);
  }
  return [...unique.values()].sort(byTime);
}

function validateDetails(data: Details) {
  if (!Array.isArray(data.facts) || data.facts.some(f => typeof f?.text !== "string") ||
      !Array.isArray(data.recentSearches) ||
      data.recentSearches.some(s => typeof s?.query !== "string" || !Number.isFinite(s.timestamp))) {
    throw Error("Invalid memory metadata");
  }
}

function legacy(raw: string | null) {
  const data = raw === null ? { version: 1, episodes: [], facts: [], recentSearches: [] } : JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.episodes)) throw Error("Invalid legacy memory");
  validateDetails(data);
  return {
    episodes: latestEpisodes(data.episodes),
    facts: data.facts as ConsolidatedMemoryFact[],
    recentSearches: data.recentSearches as Search[]
  };
}

function hot(rows: MemoryEpisode[], details: Details, total = rows.length): StoredMemory {
  return {
    count: Math.min(EPISODE_LIMIT, total),
    episodes: rows.slice(-HOT_LIMIT),
    facts: details.facts.slice(0, 16),
    recentSearches: details.recentSearches.slice(-20)
  };
}

async function trim(table: IDBObjectStore) {
  const count = await idbResult(table.count());
  if (count <= EPISODE_LIMIT) return count;
  const keys = await idbResult(table.index("timestamp").getAllKeys(undefined, count - EPISODE_LIMIT));
  if (keys.length !== count - EPISODE_LIMIT) throw Error("Incomplete timestamp index");
  for (const key of keys) table.delete(key);
  return EPISODE_LIMIT;
}

export async function readMemory(
  signal: AbortSignal, onUnmigrated: (backup: StoredMemory) => void
): Promise<StoredMemory> {
  return personalTxn(signal, ["episodes", "meta"], "readwrite", async ({ episodes, meta }) => {
    const state: MemoryMeta | undefined = await idbResult(meta.get("memory"));
    signal.throwIfAborted();
    if (state !== undefined) {
      if (state?.version !== 2 || state.migrated !== true) throw Error("Unknown memory layout");
      validateDetails(state);
      // Only deserialize the hot window. Timestamp keys are ordered by
      // (timestamp, primary key), including when several events share a clock tick.
      const keys = await idbResult(episodes.index("timestamp").getAllKeys());
      const recent = keys.slice(-HOT_LIMIT);
      const rows = await Promise.all(recent.map(key => idbResult(episodes.get(key))));
      if (rows.some((row, i) => row?.id !== recent[i])) throw Error("Misplaced memory episode");
      if (keys.length > EPISODE_LIMIT) await trim(episodes);
      return hot(latestEpisodes(rows), state, keys.length);
    }

    // Copy, read back and publish in one transaction. Never delete or
    // overwrite the original backup, including when upgrading a partial copy.
    const raw = localStorage.getItem(LEGACY_MEMORY);
    const old = legacy(raw);
    onUnmigrated(hot(old.episodes, old));
    const rows = latestEpisodes([...old.episodes, ...await idbResult(episodes.getAll())]);
    const draft: MemoryMeta = {
      version: 2, migrated: false, updatedAt: Date.now(),
      facts: old.facts, recentSearches: old.recentSearches
    };
    for (const ep of rows) episodes.put(ep, ep.id);
    meta.put(draft, "memory");
    const index = episodes.index("timestamp");
    const [keys, copies, details] = await Promise.all([
      idbResult(index.getAllKeys()), idbResult(index.getAll()), idbResult(meta.get("memory"))
    ]);
    signal.throwIfAborted();
    if (copies.length !== rows.length || JSON.stringify(draft) !== JSON.stringify(details) ||
        copies.some((copy, i) => keys[i] !== rows[i]!.id || JSON.stringify(copy) !== JSON.stringify(rows[i])) ||
        localStorage.getItem(LEGACY_MEMORY) !== raw) throw Error("Memory migration did not verify");
    if (rows.length > EPISODE_LIMIT) await trim(episodes);
    meta.put({ ...draft, migrated: true }, "memory");
    return hot(rows, draft);
  });
}

export async function appendMemory(signal: AbortSignal, changed: MemoryEpisode[], details: Details) {
  return personalTxn(signal, ["episodes", "meta"], "readwrite", async ({ episodes, meta }) => {
    const previous: MemoryMeta | undefined = await idbResult(meta.get("memory"));
    if (previous?.version !== 2 || !previous.migrated) throw Error("Memory was reset");
    // Only changed IDs are touched. Replaying the same batch after an
    // interrupted commit cannot insert a second copy or regress its time.
    const existing = await Promise.all(changed.map(ep => idbResult(episodes.get(ep.id))));
    changed.forEach((ep, i) => {
      if (!existing[i] || existing[i].timestamp <= ep.timestamp) episodes.put(ep, ep.id);
    });
    const next: MemoryMeta = { version: 2, migrated: true, updatedAt: Date.now(), ...details };
    meta.put(next, "memory");
    return trim(episodes);
  });
}
