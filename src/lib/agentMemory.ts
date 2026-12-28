/**
 * Agent 化三层记忆系统（Working Memory + Episodic Memory + Semantic Consolidation）
 *
 * 借鉴现代 LLM Agent（Generative Agents / Mem0）的记忆架构，但完全本地、零延迟、尊重隐私模式：
 * 1. 工作记忆（Working Memory）：当前会话最近 24 条轨迹、实时会话意图向量、排斥向量、滑动节律（速刷/精读）。
 * 2. 情景记忆（Episodic Memory）：持久化高显著性事件（喜欢、收藏、深读、搜索、屏蔽、换站），带时间衰减与重要性评分。
 * 3. 语义提炼（Semantic Memory）：空闲期自动将情景记忆归纳为结构化偏好事实与时段规律。
 * 4. 混合召回（Hybrid Retrieval）：Recency × Importance × Semantic Similarity，为本地小模型重排、远端 LLM 推荐和自适应爬虫提供上下文。
 */

import {
  appendMemory, byTime, EPISODE_LIMIT, HOT_LIMIT, latestEpisodes,
  LEGACY_MEMORY, readMemory, type StoredMemory
} from "./episodeStorage";
import type { BrowseThemeId } from "./homeBrowseThemes";
import { browseThemeLabel } from "./regionBundle";
import type { SceneHint } from "./store";
import type { TimeOfDayId } from "./timeOfDay";
import {
  blendVectors,
  cosineSimilarity,
  embedSiteItem,
  embedTextLocal,
  recordSmallModelImpression,
  trainSmallModelFromFeedback
} from "./localSmallModel";

export type MemoryEventKind =
  | "like"
  | "favorite"
  | "later"
  | "linger"
  | "engage"
  | "swap"
  | "search"
  | "glance"
  | "skip"
  | "dislike"
  | "block";

export type SwipeCadence = "skimming" | "balanced" | "deep_reading";

export type MemoryEpisode = {
  id: string;
  kind: MemoryEventKind;
  theme: BrowseThemeId;
  host: string;
  title: string;
  blurb?: string;
  query?: string;
  dwellMs: number;
  engaged: boolean;
  /** 情感效价：-1（强负反馈）~ +1（强正反馈） */
  valence: number;
  /** 显著性/重要性：0 ~ 1 */
  importance: number;
  timeOfDay: TimeOfDayId;
  scene: SceneHint;
  timestamp: number;
  accessCount: number;
  lastRecalledAt: number;
};

export type ConsolidatedMemoryFact = {
  id: string;
  text: string;
  category: "interest" | "avoid" | "rhythm" | "session";
  confidence: number;
  updatedAt: number;
};

export type AgentMemorySnapshot = {
  sessionIntentSummary: string;
  activeThemes: BrowseThemeId[];
  swipeCadence: SwipeCadence;
  episodicHighlights: Array<{
    title: string;
    host: string;
    theme: BrowseThemeId;
    valence: number;
    kind: MemoryEventKind;
  }>;
  memoryFacts: string[];
  recentSearches: string[];
  episodeCount: number;
  updatedAt: number;
};

const MAX_WORKING_ITEMS = 24;
const MAX_SEARCHES = 20;
const SESSION_HALF_LIFE_MS = 12 * 60 * 1000; // 会话意图 12 分钟半衰期
const EPISODIC_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000; // 情景记忆 7 天半衰期

let episodes: MemoryEpisode[] = [];
let consolidatedFacts: ConsolidatedMemoryFact[] = [];
let recentSearches: Array<{ query: string; timestamp: number }> = [];
const workingMemory: MemoryEpisode[] = [];
let consolidationTicket: symbol | undefined;

/** 记忆向量缓存（避免高频重算） */
let cachedSessionPosVec: { at: number; vec: Float32Array | null } | null = null;
let cachedSessionNegVec: { at: number; vec: Float32Array | null } | null = null;
let cachedLongPosVec: { at: number; vec: Float32Array | null } | null = null;
let cachedLongNegVec: { at: number; vec: Float32Array | null } | null = null;

function invalidateVectorCaches(): void {
  cachedSessionPosVec = null;
  cachedSessionNegVec = null;
  cachedLongPosVec = null;
  cachedLongNegVec = null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function expDecay(ageMs: number, halfLifeMs: number): number {
  if (ageMs <= 0) return 1;
  return Math.pow(0.5, ageMs / halfLifeMs);
}

type MemorySession = {
  owner: AbortSignal;
  stop: () => void;
  controller: AbortController;
  pending: Map<string, MemoryEpisode>;
  pendingSearches: StoredMemory["recentSearches"];
  revision: number;
  dirty: boolean;
  restored: boolean;
  triedFallback: boolean;
  running?: Promise<void>;
};

let session: MemorySession | undefined;
// Before the app selects a mode, standalone consumers have a volatile
// memory only. Unlike the old getter, no snapshot touches localStorage.
let suspended = false;
let episodeCount = 0;

function clearHotMemory() {
  consolidationTicket = undefined;
  workingMemory.length = 0;
  episodes = [];
  episodeCount = 0;
  consolidatedFacts = [];
  recentSearches = [];
  invalidateVectorCaches();
}

export function suspendMemoryStorage(): void {
  suspended = true;
  const previous = session;
  session = undefined;
  if (previous) {
    previous.owner.removeEventListener("abort", previous.stop);
    previous.controller.abort();
    previous.pending.clear();
    previous.pendingSearches.length = 0;
  }
  clearHotMemory();
}

export function startMemoryStorage(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    if (!session) suspendMemoryStorage();
    return Promise.resolve();
  }
  if (session?.owner === signal) return flushMemoryStorage();
  if (session) suspendMemoryStorage();
  suspended = false;
  const stop = () => { if (session?.owner === signal) suspendMemoryStorage(); };
  session = {
    owner: signal, controller: new AbortController(), stop,
    pending: new Map(), pendingSearches: [], revision: 0, dirty: false, restored: false, triedFallback: false
  };
  signal.addEventListener("abort", stop, { once: true });
  return flushMemoryStorage();
}

function hydrate(data: StoredMemory, active: MemorySession) {
  const combined = latestEpisodes([...data.episodes, ...active.pending.values()]);
  episodeCount = Math.min(EPISODE_LIMIT, data.count + combined.length - data.episodes.length);
  episodes = combined.slice(-HOT_LIMIT);
  const searches = new Map<string, { query: string; timestamp: number }>();
  for (const entry of [...data.recentSearches, ...active.pendingSearches].sort((a, b) => a.timestamp - b.timestamp)) {
    searches.delete(entry.query);
    searches.set(entry.query, entry);
  }
  recentSearches = [...searches.values()].slice(-MAX_SEARCHES);
  consolidatedFacts = active.dirty ? deriveMemoryFacts(Date.now(), data.facts) : data.facts;
  invalidateVectorCaches();
}

// Serialized batches. Producers update the hot window synchronously while
// an earlier transaction is open. Only remove the exact rows it committed.
export function flushMemoryStorage(): Promise<void> {
  const active = session;
  if (!active) return Promise.resolve();
  if (active.running) return active.running;
  const signal = active.controller.signal;
  active.running = Promise.resolve().then(async () => {
    let backup: StoredMemory | undefined;
    try {
      if (!active.restored) {
        // A backup is safe to show only after checking the IDB migration
        // marker. Failure to open the database must not revive stale searches.
        const data = await readMemory(signal, old => { backup = old; });
        if (session !== active) return;
        hydrate(data, active);
        active.restored = true;
        active.pendingSearches.length = 0;
      }
      while (session === active && active.dirty) {
        const revision = active.revision;
        const changes = [...active.pending.values()];
        const count = await appendMemory(signal, changes, { facts: consolidatedFacts, recentSearches });
        if (session !== active) return;
        for (const row of changes) {
          if (active.pending.get(row.id) === row) active.pending.delete(row.id);
        }
        if (revision === active.revision) {
          active.dirty = false;
          episodeCount = count;
        }
      }
    } catch (error) {
      // Never overwrite the backup on quota, corrupt input or blocked IDB.
      // A subsequent mutation or explicit flush retries the retained batch.
      if (backup && session === active && !active.restored && !active.triedFallback &&
          !(error instanceof DOMException && error.name === "AbortError")) {
        active.triedFallback = true;
        try { hydrate(backup, active); } catch { /* Volatile memory remains available. */ }
      }
    } finally {
      active.running = undefined;
    }
  });
  return active.running;
}

function persist(episode?: MemoryEpisode) {
  if (!session || suspended) return;
  if (episode) {
    session.pending.set(episode.id, episode);
    // Bound a long offline queue as well as the durable store.
    if (session.pending.size > EPISODE_LIMIT) {
      let oldest = episode;
      for (const row of session.pending.values()) if (byTime(row, oldest) < 0) oldest = row;
      session.pending.delete(oldest.id);
    }
  }
  session.revision++;
  session.dirty = true;
  void flushMemoryStorage();
}

function computeValenceAndImportance(
  kind: MemoryEventKind,
  dwellMs: number,
  engaged: boolean
): { valence: number; importance: number; persistable: boolean } {
  const dwellFactor = clamp(dwellMs / 25_000, 0, 1);
  switch (kind) {
    case "like":
      return { valence: 0.95, importance: 0.9, persistable: true };
    case "favorite":
      return { valence: 0.92, importance: 0.92, persistable: true };
    case "later":
      return { valence: 0.72, importance: 0.76, persistable: true };
    case "engage":
      return { valence: 0.75, importance: 0.7 + dwellFactor * 0.2, persistable: true };
    case "linger":
      return {
        valence: engaged ? 0.72 : 0.45 + dwellFactor * 0.3,
        importance: engaged ? 0.72 : 0.45 + dwellFactor * 0.3,
        persistable: engaged || dwellMs >= 10_000
      };
    case "search":
      return { valence: 0.8, importance: 0.82, persistable: true };
    case "swap":
      return { valence: 0.2, importance: 0.38, persistable: false };
    case "glance":
      return { valence: -0.35, importance: 0.28, persistable: false };
    case "skip":
      return { valence: -0.45, importance: 0.35, persistable: false };
    case "dislike":
      return { valence: -0.82, importance: 0.85, persistable: true };
    case "block":
      return { valence: -1.0, importance: 0.96, persistable: true };
    default:
      return { valence: 0, importance: 0.2, persistable: false };
  }
}

function episodeVector(ep: MemoryEpisode): Float32Array {
  if (ep.kind === "search" && ep.query) {
    return embedTextLocal(ep.query);
  }
  return embedSiteItem({
    title: ep.title,
    blurb: ep.blurb,
    host: ep.host,
    theme: ep.theme
  });
}

function scheduleConsolidation(privacyMode: boolean): void {
  if (consolidationTicket || suspended || privacyMode) return;
  const ticket = consolidationTicket = Symbol();
  const run = () => {
    if (ticket !== consolidationTicket) return;
    consolidationTicket = undefined;
    consolidateAgentMemories(privacyMode);
  };
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    run();
  }
}

/** 记录一条浏览或交互事件到三层记忆系统，并同步增量更新本地小模型 */
export function recordAgentMemoryEvent(input: {
  kind: MemoryEventKind;
  theme: BrowseThemeId;
  host: string;
  title: string;
  blurb?: string;
  query?: string;
  dwellMs?: number;
  engaged?: boolean;
  timeOfDay: TimeOfDayId;
  scene: SceneHint;
  privacyMode?: boolean;
  now?: number;
  themeAffinity?: number;
  hostAffinity?: number;
  perfScore?: number;
  qualityScore?: number;
}): void {
  const privacyMode = Boolean(input.privacyMode);
  if (privacyMode || suspended) return;

  const now = Number.isFinite(input.now) ? input.now! : Date.now();
  const dwellMs = Math.max(0, input.dwellMs ?? 0);
  const engaged = Boolean(input.engaged);
  const { valence, importance, persistable } = computeValenceAndImportance(input.kind, dwellMs, engaged);

  // 先基于事件发生前的记忆计算特征，喂给本地小模型做在线增量训练
  const preSignals = computeCandidateMemorySignals({
    title: input.title,
    blurb: input.blurb,
    host: input.host,
    theme: input.theme
  });
  trainSmallModelFromFeedback(
    {
      sessionSim: preSignals.sessionSim,
      memorySim: preSignals.memorySim,
      memoryRepel: preSignals.memoryRepel,
      themeAff: input.themeAffinity ?? 0.5,
      hostAff: input.hostAffinity ?? 0.5,
      perfScore: input.perfScore ?? 0.55,
      qualityScore: input.qualityScore ?? 0.55
    },
    valence,
    privacyMode
  );
  recordSmallModelImpression(input.theme, privacyMode);

  const ep: MemoryEpisode = {
    id: globalThis.crypto?.randomUUID?.() ?? `ep-${now.toString(36)}-${Math.random().toString(36).slice(2)}`,
    kind: input.kind,
    theme: input.theme,
    host: input.host,
    title: input.title.slice(0, 120),
    blurb: input.blurb?.slice(0, 180),
    query: input.query?.slice(0, 80),
    dwellMs,
    engaged,
    valence,
    importance,
    timeOfDay: input.timeOfDay,
    scene: input.scene,
    timestamp: now,
    accessCount: 0,
    lastRecalledAt: now
  };

  workingMemory.push(ep);
  if (workingMemory.length > MAX_WORKING_ITEMS) {
    workingMemory.splice(0, workingMemory.length - MAX_WORKING_ITEMS);
  }

  if (input.kind === "search" && input.query?.trim()) {
    const q = input.query.trim().slice(0, 80);
    const append = (items: StoredMemory["recentSearches"]) => [
      ...items.filter((s) => s.query !== q),
      { query: q, timestamp: now }
    ].slice(-MAX_SEARCHES);
    recentSearches = append(recentSearches);
    if (session && !session.restored) session.pendingSearches = append(session.pendingSearches);
  }

  if (persistable) {
    // 同一域名相同方向的近期重复情景合并升级，避免记忆库膨胀
    const existingIdx = episodes.findIndex(
      (x) =>
        x.host === ep.host &&
        x.theme === ep.theme &&
        Math.sign(x.valence) === Math.sign(ep.valence) &&
        now >= x.timestamp && now - x.timestamp < 30 * 60 * 1000
    );
    let changed = ep;
    if (existingIdx >= 0) {
      const [prev] = episodes.splice(existingIdx, 1);
      changed = {
        ...prev,
        kind: ep.importance >= prev.importance ? ep.kind : prev.kind,
        dwellMs: Math.max(prev.dwellMs, ep.dwellMs),
        engaged: prev.engaged || ep.engaged,
        valence: clamp((prev.valence + ep.valence) * 0.55, -1, 1),
        importance: clamp(Math.max(prev.importance, ep.importance) + 0.05, 0, 1),
        timestamp: now
      };
    } else {
      episodeCount = Math.min(session ? EPISODE_LIMIT : HOT_LIMIT, episodeCount + 1);
    }
    const last = episodes.at(-1);
    episodes.push(changed);
    if (last && byTime(last, changed) > 0) episodes.sort(byTime);
    if (episodes.length > HOT_LIMIT) episodes.shift();
    persist(changed);
    scheduleConsolidation(privacyMode);
  }

  invalidateVectorCaches();
}

/** 推断当前滑动节律：速刷（skimming）/ 平衡（balanced）/ 精读（deep_reading） */
export function inferSwipeCadence(): SwipeCadence {
  const recent = workingMemory.filter((e) => e.kind !== "search").slice(-6);
  if (recent.length < 3) return "balanced";
  const dwells = recent.map((e) => e.dwellMs).sort((a, b) => a - b);
  const median = dwells[Math.floor(dwells.length / 2)] ?? 3000;
  const engageCount = recent.filter((e) => e.engaged || e.kind === "like" || e.kind === "favorite").length;
  if (engageCount >= 2 || median >= 10_000) return "deep_reading";
  if (median <= 1800 && engageCount === 0) return "skimming";
  return "balanced";
}

function getSessionVectors(now = Date.now()): { pos: Float32Array | null; neg: Float32Array | null } {
  if (
    cachedSessionPosVec &&
    cachedSessionNegVec &&
    now - cachedSessionPosVec.at < 2000
  ) {
    return { pos: cachedSessionPosVec.vec, neg: cachedSessionNegVec.vec };
  }
  const posItems: Array<{ vector: Float32Array; weight: number }> = [];
  const negItems: Array<{ vector: Float32Array; weight: number }> = [];
  for (const ep of workingMemory) {
    const decay = expDecay(now - ep.timestamp, SESSION_HALF_LIFE_MS);
    const w = Math.abs(ep.valence) * (0.4 + ep.importance * 0.6) * decay;
    if (w < 0.03) continue;
    const vec = episodeVector(ep);
    if (ep.valence > 0.1) posItems.push({ vector: vec, weight: w });
    else if (ep.valence < -0.1) negItems.push({ vector: vec, weight: w });
  }
  const pos = posItems.length ? blendVectors(posItems) : null;
  const neg = negItems.length ? blendVectors(negItems) : null;
  cachedSessionPosVec = { at: now, vec: pos };
  cachedSessionNegVec = { at: now, vec: neg };
  return { pos, neg };
}

function getLongTermVectors(now = Date.now()): { pos: Float32Array | null; neg: Float32Array | null } {
  if (
    cachedLongPosVec &&
    cachedLongNegVec &&
    now - cachedLongPosVec.at < 8000
  ) {
    return { pos: cachedLongPosVec.vec, neg: cachedLongNegVec.vec };
  }
  const posItems: Array<{ vector: Float32Array; weight: number }> = [];
  const negItems: Array<{ vector: Float32Array; weight: number }> = [];
  for (const ep of episodes) {
    const decay = expDecay(now - ep.timestamp, EPISODIC_HALF_LIFE_MS);
    const w = Math.abs(ep.valence) * (0.35 + ep.importance * 0.65) * decay;
    if (w < 0.04) continue;
    const vec = episodeVector(ep);
    if (ep.valence > 0.1) posItems.push({ vector: vec, weight: w });
    else if (ep.valence < -0.1) negItems.push({ vector: vec, weight: w });
  }
  const pos = posItems.length ? blendVectors(posItems) : null;
  const neg = negItems.length ? blendVectors(negItems) : null;
  cachedLongPosVec = { at: now, vec: pos };
  cachedLongNegVec = { at: now, vec: neg };
  return { pos, neg };
}

/** 计算候选站点与工作记忆/长期记忆的语义匹配与排斥信号（0..1） */
export function computeCandidateMemorySignals(
  candidate: { title?: string; blurb?: string; href?: string; host?: string; theme?: BrowseThemeId },
  now = Date.now()
): { sessionSim: number; memorySim: number; memoryRepel: number } {
  if (suspended) return { sessionSim: 0, memorySim: 0, memoryRepel: 0 };
  const sess = getSessionVectors(now);
  const long = getLongTermVectors(now);
  if (!sess.pos && !sess.neg && !long.pos && !long.neg) {
    return { sessionSim: 0, memorySim: 0, memoryRepel: 0 };
  }
  const cVec = embedSiteItem(candidate);
  const sessionSim = sess.pos ? clamp(cosineSimilarity(cVec, sess.pos), 0, 1) : 0;
  const memorySim = long.pos ? clamp(cosineSimilarity(cVec, long.pos), 0, 1) : 0;
  const sessRepel = sess.neg ? clamp(cosineSimilarity(cVec, sess.neg), 0, 1) : 0;
  const longRepel = long.neg ? clamp(cosineSimilarity(cVec, long.neg), 0, 1) : 0;
  const memoryRepel = clamp(Math.max(sessRepel * 0.85, longRepel * 0.7), 0, 1);
  return { sessionSim, memorySim, memoryRepel };
}

/**
 * 混合召回（Recency × Importance × Semantic Relevance）：
 * 返回与当前查询或上下文最相关的 Top-K 情景记忆。
 */
export function recallRelevantMemories(
  query: string | { title?: string; blurb?: string; host?: string; theme?: BrowseThemeId },
  opts?: { limit?: number; now?: number; minScore?: number }
): Array<{ episode: MemoryEpisode; score: number }> {
  if (suspended) return [];
  const now = opts?.now ?? Date.now();
  const limit = Math.max(1, opts?.limit ?? 6);
  const minScore = opts?.minScore ?? 0.15;

  const qVec = typeof query === "string" ? embedTextLocal(query) : embedSiteItem(query);
  const pool = [...episodes, ...workingMemory];
  const seenIds = new Set<string>();
  const scored: Array<{ episode: MemoryEpisode; score: number }> = [];

  for (const ep of pool) {
    if (seenIds.has(ep.id)) continue;
    seenIds.add(ep.id);
    const recency = expDecay(now - ep.timestamp, EPISODIC_HALF_LIFE_MS);
    const sim = clamp((cosineSimilarity(qVec, episodeVector(ep)) + 1) / 2, 0, 1);
    const score = recency * 0.3 + ep.importance * 0.3 + sim * 0.4;
    if (score >= minScore) {
      scored.push({ episode: ep, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);
  for (const item of top) {
    const index = episodes.indexOf(item.episode);
    item.episode = { ...item.episode, accessCount: item.episode.accessCount + 1, lastRecalledAt: now };
    if (index >= 0) {
      episodes[index] = item.episode;
      persist(item.episode);
    }
  }
  return top;
}

/**
 * 语义记忆整理（Reflection / Consolidation）：
 * 把零散的情景记忆与当前会话轨迹提炼成紧凑、可解释的偏好事实。
 */
export function consolidateAgentMemories(privacyMode = false, now = Date.now()): ConsolidatedMemoryFact[] {
  if (privacyMode || suspended) return [];
  consolidatedFacts = deriveMemoryFacts(now, consolidatedFacts);
  persist();
  return consolidatedFacts;
}

function deriveMemoryFacts(now: number, existing: ConsolidatedMemoryFact[]): ConsolidatedMemoryFact[] {
  const facts: ConsolidatedMemoryFact[] = [];

  // 1) 长期正向主题聚类
  const themePos = new Map<BrowseThemeId, number>();
  const themeNeg = new Map<BrowseThemeId, number>();
  const rhythmTheme = new Map<string, number>();

  for (const ep of episodes) {
    const w = expDecay(now - ep.timestamp, EPISODIC_HALF_LIFE_MS) * ep.importance;
    if (ep.valence > 0.2) {
      themePos.set(ep.theme, (themePos.get(ep.theme) ?? 0) + w * ep.valence);
      const rk = `${ep.timeOfDay}::${ep.theme}`;
      rhythmTheme.set(rk, (rhythmTheme.get(rk) ?? 0) + w * ep.valence);
    } else if (ep.valence < -0.3) {
      themeNeg.set(ep.theme, (themeNeg.get(ep.theme) ?? 0) + w * Math.abs(ep.valence));
    }
  }

  const topPos = [...themePos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (topPos.length > 0) {
    const names = topPos.map(([t]) => browseThemeLabel(t)).join("、");
    facts.push({
      id: "fact-long-interest",
      text: `长期高频深度兴趣集中在：${names}`,
      category: "interest",
      confidence: clamp(topPos[0]![1] / 2.5, 0.35, 0.98),
      updatedAt: now
    });
  }

  const topNeg = [...themeNeg.entries()].filter(([, v]) => v >= 0.6).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (topNeg.length > 0) {
    const names = topNeg.map(([t]) => browseThemeLabel(t)).join("、");
    facts.push({
      id: "fact-long-avoid",
      text: `明确回避或负反馈较多的主题：${names}`,
      category: "avoid",
      confidence: clamp(topNeg[0]![1] / 2.0, 0.4, 0.95),
      updatedAt: now
    });
  }

  // 2) 时段节律记忆
  const topRhythm = [...rhythmTheme.entries()]
    .filter(([, v]) => v >= 0.9)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  const timeLabels: Record<string, string> = {
    morning: "早晨",
    work: "工作时段",
    noon: "午间",
    evening: "晚间",
    late: "深夜"
  };
  for (const [key, weight] of topRhythm) {
    const [tod, theme] = key.split("::") as [TimeOfDayId, BrowseThemeId];
    facts.push({
      id: `fact-rhythm-${tod}-${theme}`,
      text: `${timeLabels[tod] ?? tod}更偏爱浏览${browseThemeLabel(theme)}`,
      category: "rhythm",
      confidence: clamp(weight / 2.5, 0.4, 0.9),
      updatedAt: now
    });
  }

  // 3) 最近搜索意图
  const recentQ = recentSearches
    .filter((s) => now - s.timestamp < 3 * 24 * 60 * 60 * 1000)
    .slice(-4)
    .map((s) => s.query);
  if (recentQ.length > 0) {
    facts.push({
      id: "fact-recent-search",
      text: `近期主动检索关键词：${recentQ.join("、")}`,
      category: "session",
      confidence: 0.85,
      updatedAt: now
    });
  }

  const retained = existing.filter(f => !/^fact-(?:long-interest$|long-avoid$|recent-search$|rhythm-)/.test(f.id));
  return [...facts, ...retained].slice(0, 16);
}

/** 计算记忆驱动的主题实时加权（供推荐配额与自适应爬虫调度共用） */
export function getMemoryThemeBoosts(
  timeOfDay?: TimeOfDayId,
  now = Date.now()
): Partial<Record<BrowseThemeId, number>> {
  const boost: Partial<Record<BrowseThemeId, number>> = {};

  // 1) 当前会话短期势能（正向提权，连续速划降权）
  for (const ep of workingMemory) {
    const decay = expDecay(now - ep.timestamp, SESSION_HALF_LIFE_MS);
    const delta = ep.valence * (0.25 + ep.importance * 0.25) * decay;
    boost[ep.theme] = (boost[ep.theme] ?? 1) + delta;
  }

  // 2) 同时间段的历史偏好提权
  if (timeOfDay) {
    for (const ep of episodes) {
      if (ep.timeOfDay !== timeOfDay) continue;
      const decay = expDecay(now - ep.timestamp, EPISODIC_HALF_LIFE_MS);
      const delta = ep.valence * 0.08 * ep.importance * decay;
      boost[ep.theme] = (boost[ep.theme] ?? 1) + delta;
    }
  }

  for (const k of Object.keys(boost) as BrowseThemeId[]) {
    boost[k] = clamp(boost[k]!, 0.45, 1.85);
  }
  return boost;
}

/** 导出给 LLM 推荐中枢和画像页的紧凑记忆摘要快照 */
export function buildAgentMemorySnapshot(now = Date.now()): AgentMemorySnapshot {
  const cadence = inferSwipeCadence();

  // 当前会话活跃主题
  const sessThemes = new Map<BrowseThemeId, number>();
  for (const ep of workingMemory) {
    if (ep.valence <= 0) continue;
    const decay = expDecay(now - ep.timestamp, SESSION_HALF_LIFE_MS);
    sessThemes.set(ep.theme, (sessThemes.get(ep.theme) ?? 0) + ep.valence * decay);
  }
  const activeThemes = [...sessThemes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  const cadenceDesc =
    cadence === "deep_reading"
      ? "当前处于深度阅读模式（停留较久/有页内交互），优先推高质量深度内容"
      : cadence === "skimming"
        ? "当前处于快速浏览模式（滑动节奏快），优先推开屏即看、加载极快的站点"
        : "浏览节奏均衡，兼顾高匹配主题与适度新鲜探索";

  const sessionIntentSummary = activeThemes.length
    ? `本轮实时关注：${activeThemes.map((t) => browseThemeLabel(t)).join("、")}；${cadenceDesc}`
    : cadenceDesc;

  // 高显著性情景精选（正负反馈各取最有代表性的几条）
  const rankedEps = [...episodes]
    .map((ep) => ({
      ep,
      rank: ep.importance * expDecay(now - ep.timestamp, EPISODIC_HALF_LIFE_MS)
    }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 8)
    .map(({ ep }) => ({
      title: ep.title,
      host: ep.host,
      theme: ep.theme,
      valence: Math.round(ep.valence * 100) / 100,
      kind: ep.kind
    }));

  // Snapshots are read-only, including between clear and a new session.
  const facts = consolidatedFacts.length || !episodes.length ? consolidatedFacts : deriveMemoryFacts(now, []);

  return {
    sessionIntentSummary,
    activeThemes,
    swipeCadence: cadence,
    episodicHighlights: rankedEps,
    memoryFacts: facts.map((f) => f.text).slice(0, 8),
    recentSearches: recentSearches.slice(-5).map((s) => s.query),
    episodeCount,
    updatedAt: now
  };
}

export function clearAgentMemory(): void {
  if (session) suspendMemoryStorage();
  else clearHotMemory();
  try { localStorage.removeItem(LEGACY_MEMORY); } catch { /* Storage may be unavailable. */ }
}
