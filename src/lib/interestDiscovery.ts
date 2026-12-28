import { interestHost, requestInterestSites, requestRealtimeCrawl, type InterestTarget } from "./browsePoolService";
import { realtimeCrawlSignal } from "./crawlClientPolicy";
import { browseSiteEvidence, hostKeyFromHref, type BrowseSiteSeed } from "./homeBrowseSitePool";
import { createLiveBoostWindow, hasLiveQuality } from "./browseScoring";
import { BROWSE_THEME_ORDER, type BrowseThemeId } from "./homeBrowseThemes";
import { canBrowseInHomeFrame } from "./homeEmbedPolicy";
import { isPlaymateDesktop } from "./hostBridge";
import { inferBrowseTheme } from "./regionBundle";
import { getBrowseApiKey } from "./serverConfig";
import { idbResult, personalTxn } from "./personalStore";
import { renderBlocked } from "./renderQuality";

// A single process-local queue serves the home feed and assistant. Its key is a
// public category, never a URL, title, search term or user identifier.
type Topic = BrowseThemeId | null;
type Job = InterestTarget & {
  theme: Topic; priority: number; created: number; cooldown: number;
  onEngaged?: () => void;
};
type Active = { job: Job; controller: AbortController };
const queue = new Map<Topic, Job>();
const nextAllowed = new Map<Topic, number>();
const nextEngage = new Map<Topic, number>();
const ENGAGE_INTERVAL = 10 * 60_000;
const listeners = new Set<() => void>();
const BATCH_DELAY = 800;
const GLOBAL_INTERVAL = 8000;
const MAX_WAIT = 5 * 60_000;
const MAX_PENDING = 5;
const MAX_CANDIDATES = 48;
let active: Active | undefined;
let session: AbortSignal | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let pressure = false;
let nextRequestAt = 0;
let candidates: BrowseSiteSeed[] = [];
let blockedHosts = new Set<string>();
let boostWindow: ReturnType<typeof createLiveBoostWindow> | undefined;

function excluded(host: string, hosts: Set<string>): boolean {
  if (!host) return true;
  for (let name = host; name.includes("."); name = name.slice(name.indexOf(".") + 1)) {
    if (hosts.has(name)) return true;
  }
  return false;
}

function requeueActive() {
  if (!active) return;
  const { job, controller } = active;
  active = undefined;
  controller.abort();
  queue.set(job.theme, job);
}

export function setInterestBlockedHosts(hosts: readonly string[]) {
  const next = new Set(hosts.map(interestHost).filter(Boolean));
  const added = [...next].some(host => !blockedHosts.has(host));
  blockedHosts = next;
  if (!added) return;
  boostWindow?.revokeIf(host => excluded(host, next));
  candidates = candidates.filter(item => !excluded(interestHost(hostKeyFromHref(item.href)), next));
  saveCandidates([]);
  requeueActive();
  publish(true);
  pump();
}
let lastUpdatedAt = 0;
let status = { pending: 0, running: false, paused: false, candidates: 0, lastUpdatedAt };

export function subscribeInterestCandidates(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readInterestCandidates(): BrowseSiteSeed[] {
  return candidates;
}

export function readInterestCrawlStatus() {
  return status;
}

function connection() {
  return typeof navigator === "undefined" ? undefined :
    (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean; effectiveType?: string } }).connection;
}

function paused(): boolean {
  const net = connection();
  return pressure || (typeof document !== "undefined" && document.hidden) ||
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    !!net?.saveData || net?.effectiveType === "slow-2g" || net?.effectiveType === "2g";
}

function publish(changed = false) {
  const pending = queue.size;
  const running = !!active;
  const deferred = paused();
  if (!changed && status.pending === pending && status.running === running && status.paused === deferred) return;
  status = { pending, running, paused: deferred, candidates: candidates.length, lastUpdatedAt };
  listeners.forEach(listener => listener());
}

function normalizeCandidate(raw: unknown, theme: BrowseThemeId, fresh: boolean, excludeHosts: Set<string>, local: boolean): BrowseSiteSeed | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<BrowseSiteSeed> & { themeId?: string; loadMs?: number; tags?: unknown[] };
  const title = typeof row.title === "string" ? row.title.trim().slice(0, 120) : "";
  if (!title || typeof row.href !== "string" || row.href.length > 2048) return null;
  let url: URL;
  try { url = new URL(row.href); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !url.hostname.includes(".") || /(?:\.localhost|\.local|\.internal|\.\d+)$/i.test(url.hostname)) return null;
  const href = url.href;
  const host = interestHost(url.hostname);
  if (excluded(host, excludeHosts) || excluded(host, blockedHosts) ||
      renderBlocked(host, isPlaymateDesktop() ? "webview" : "iframe")) return null;
  const blurb = typeof row.blurb === "string" ? row.blurb.slice(0, 240) : "";
  const observed = row.themeId || row.theme || (fresh ? theme : inferBrowseTheme({ href, title, blurb }));
  if (observed !== theme || !canBrowseInHomeFrame(href, title)) return null;
  const quality = row.qualityScore;
  const qualityScore = typeof quality === "number" && quality > 1 ? quality / 100 : quality;
  if (qualityScore != null && (!Number.isFinite(qualityScore) || qualityScore < 0.55 || qualityScore > 1)) return null;
  const perf = row.performance;
  const ms = row.loadMs ?? perf?.avgLoadMs ?? perf?.lastLoadMs;
  if ((ms != null && (!Number.isFinite(ms) || ms < 0 || ms > 8500)) ||
      (perf?.okRate != null && (!Number.isFinite(perf.okRate) || perf.okRate < 0.65 || perf.okRate > 1))) return null;
  const item = {
    id: "interest-" + host, href, title, theme, blurb, qualityScore,
    directEntry: local && row.directEntry === true,
    tags: Array.isArray(row.tags) ? row.tags.filter(x => typeof x === "string" && x.length <= 40).slice(0, 12) : undefined,
    performance: { lastLoadMs: ms, okRate: perf?.okRate }
  };
  return browseSiteEvidence(host, item).unavailable ? null : item;
}

// Persistence is scoped to the caller's privacy grant, independently of
// queue resets and network reachability. Store no job, anchors or trusted
// direct-entry bit: only this session's local discovery can grant an upgrade.
const RETENTION_MS = 7 * 86_400_000;
type SavedCandidate = { savedAt: number; site: BrowseSiteSeed };
type CandidateOwner = {
  owner: AbortSignal;
  controller: AbortController;
  ready: Promise<void>;
  revision: number;
  pending: SavedCandidate[];
  dirty: boolean;
  writing?: Promise<void>;
};
let storage: CandidateOwner | undefined;
let queueGeneration = 0;
const expiresAt = new WeakMap<BrowseSiteSeed, number>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleExpiry() {
  clearTimeout(expiryTimer);
  const state = storage;
  if (!state) return;
  const expiry = (site: BrowseSiteSeed) => expiresAt.get(site) ?? Infinity;
  const next = Math.min(...candidates.map(expiry));
  if (!Number.isFinite(next)) return;
  expiryTimer = setTimeout(() => {
    if (storage !== state) return;
    const now = Date.now();
    const kept = candidates.filter(site => expiry(site) > now);
    if (kept.length !== candidates.length) {
      candidates = kept;
      if (!kept.length) lastUpdatedAt = 0;
      saveCandidates([]);
      publish(true);
    }
    scheduleExpiry();
  }, Math.min(RETENTION_MS, Math.max(1, next - Date.now())));
}

function durable(row: SavedCandidate, now: number): SavedCandidate | null {
  const site = row?.site;
  if (!site?.theme || !BROWSE_THEME_ORDER.includes(site.theme) ||
      !Number.isSafeInteger(row.savedAt) || row.savedAt > now || now - row.savedAt >= RETENTION_MS) return null;
  const checked = normalizeCandidate(site, site.theme, false, new Set(), false);
  if (!checked || checked.qualityScore == null || !hasLiveQuality(checked.qualityScore)) return null;
  const { id, href, title, theme, blurb, performance } = checked;
  const url = new URL(href);
  // Do not retain opaque query strings, fragments or account links.
  if (url.href !== url.origin + url.pathname) return null;
  try {
    const path = decodeURIComponent(url.pathname);
    if (/[?#%\\\x00-\x1f]/.test(path) ||
        /\/(?:account|auth|login|logout|oauth|passport|profile|reset-password|session|signin|signup|sso|token)(?:\/|$)/i.test(path)) return null;
  } catch { return null; }
  return { savedAt: row.savedAt, site: {
    id, href, title, theme, blurb, performance, qualityScore: Math.min(0.86, checked.qualityScore)
  } };
}

function latest(rows: SavedCandidate[]) {
  const byHost = new Map<string, SavedCandidate>();
  for (const row of rows.sort((a, b) => b.savedAt - a.savedAt)) {
    if (!byHost.has(row.site.id)) byHost.set(row.site.id, row);
    if (byHost.size === MAX_CANDIDATES) break;
  }
  return [...byHost.values()];
}

function validRows(rows: SavedCandidate[]) {
  const now = Date.now();
  return rows.map(row => durable(row, now)).filter((row): row is SavedCandidate => !!row);
}

function snapshot(raw: unknown) {
  if (raw === undefined) return { revision: 0, rows: [] };
  const value = raw as { version: number; revision: number; rows: SavedCandidate[] };
  if (value?.version !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      value.revision >= Number.MAX_SAFE_INTEGER || !Array.isArray(value.rows)) return null;
  return { revision: value.revision, rows: latest(validRows(value.rows.slice(0, MAX_CANDIDATES))) };
}

async function restore(state: CandidateOwner) {
  const generation = queueGeneration;
  try {
    const raw = await personalTxn(state.controller.signal, ["candidates"], "readonly",
      db => idbResult(db.candidates.get("pool")));
    if (storage !== state || generation !== queueGeneration) return;
    const saved = snapshot(raw);
    if (!saved) return;
    state.revision = saved.revision;
    // A live service response may have arrived during the database open.
    const fresh = new Set(candidates.filter(site => hasLiveQuality(site.qualityScore)).map(site => site.id));
    const restored = saved.rows.filter(row => !fresh.has(row.site.id));
    if (!restored.length) return;
    const ids = new Set(restored.map(row => row.site.id));
    candidates = [...candidates.filter(site => !ids.has(site.id)), ...restored.map(row => row.site)].slice(0, MAX_CANDIDATES);
    for (const row of restored) expiresAt.set(row.site, row.savedAt + RETENTION_MS);
    scheduleExpiry();
    lastUpdatedAt = Math.max(lastUpdatedAt, restored[0].savedAt);
    publish(true);
  } catch { /* Keep the live in-memory queue when IndexedDB is unavailable. */ }
}

export function startCandidateStorage(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  if (storage?.owner === signal) return storage.ready;
  storage?.controller.abort();
  const state: CandidateOwner = {
    owner: signal, controller: new AbortController(), pending: [], dirty: false, revision: 0, ready: Promise.resolve()
  };
  storage = state;
  const stop = () => state.controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  state.controller.signal.addEventListener("abort", () => {
    signal.removeEventListener("abort", stop);
    state.pending = [];
    if (storage !== state) return;
    storage = undefined;
    clearInterestQueue();
  }, { once: true });
  state.ready = restore(state);
  return state.ready;
}

async function persist(state: CandidateOwner) {
  try {
    await state.ready;
    while (storage === state && state.dirty) {
      state.dirty = false;
      const batch = state.pending;
      const revision = await personalTxn(state.controller.signal, ["candidates"], "readwrite", async db => {
        // Read and merge inside the write transaction. A concurrent view's
        // commit wins a timestamp tie unless we already saw its revision.
        const raw = await idbResult(db.candidates.get("pool"));
        state.controller.signal.throwIfAborted();
        const old = snapshot(raw);
        // An unknown format or a reset in another window must not be
        // overwritten by an older in-flight snapshot.
        if (!old || old.revision < state.revision) return null;
        const changes = validRows(batch);
        const rows = latest(old.revision === state.revision ? [...changes, ...old.rows] : [...old.rows, ...changes]);
        const next = old.revision + 1;
        await idbResult(db.candidates.put({ version: 1, revision: next, rows }, "pool"));
        return next;
      });
      if (revision === null || storage !== state) return;
      state.revision = revision;
      state.pending = state.pending.filter(row => !batch.includes(row));
    }
  } catch {
    state.dirty = true; // Retry on a later change or explicit flush.
  } finally {
    state.writing = undefined;
  }
}

export function flushCandidateStorage(): Promise<void> {
  if (!storage) return Promise.resolve();
  return storage.writing ??= persist(storage);
}

function saveCandidates(sites: BrowseSiteSeed[]) {
  if (!storage) return;
  const added = validRows(sites.map(site => ({ site, savedAt: lastUpdatedAt })));
  if (sites.length && !added.length) return;
  storage.pending = latest([...added, ...storage.pending]);
  storage.dirty = true;
  void flushCandidateStorage();
}

function matchesAnchors(site: BrowseSiteSeed, anchors: readonly string[]): boolean {
  const { tags } = site as BrowseSiteSeed & { tags?: readonly string[] };
  const text = [site.title, site.blurb, ...(tags ?? [])].join(" ").normalize("NFKC").toLowerCase();
  return anchors.some(anchor => {
    const term = anchor.normalize("NFKC").toLowerCase();
    if (/\p{Script=Han}/u.test(term)) return text.includes(term);
    // Literal tokens, not substrings such as "rust" in "trust". Preserve C++.
    const literal = term.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
    return new RegExp("(^|[^a-z0-9_])" + literal + "(?![a-z0-9_])", "u").test(text);
  });
}

function merge(
  theme: BrowseThemeId, rows: unknown[], fresh: boolean, excludeHosts: Set<string>, local: boolean,
  freshAnchors?: readonly string[]
) {
  // Fresh verified entries can replace the homepage returned by an earlier pool read.
  const known = new Set(fresh ? [] : candidates.map(s => s.id));
  const qualified = fresh ? new Set(candidates.filter(s => s.theme === theme && hasLiveQuality(s.qualityScore))
    .map(s => s.id)) : null;
  const added: BrowseSiteSeed[] = [];
  for (const row of rows) {
    const item = normalizeCandidate(row, theme, fresh, excludeHosts, local);
    if (!item || known.has(item.id)) continue;
    // A weaker result can serve the assistant, but should not remove the
    // only feed-eligible result for this topic and normalized host.
    if (qualified?.has(item.id) && !hasLiveQuality(item.qualityScore)) continue;
    known.add(item.id);
    added.push(item);
  }
  if (!added.length) return;
  lastUpdatedAt = Date.now();
  if (fresh && local && freshAnchors?.length) {
    const previous = new Set(candidates.map(s => s.id));
    for (const site of added) {
      if (previous.has(site.id) || !hasLiveQuality(site.qualityScore) || !matchesAnchors(site, freshAnchors)) continue;
      const host = hostKeyFromHref(site.href);
      if (host !== interestHost(host) || browseSiteEvidence(host, site).lastAt) continue;
      boostWindow ??= createLiveBoostWindow();
      boostWindow.grant(site, host, lastUpdatedAt);
    }
  }
  candidates = [...added, ...candidates.filter(s => !fresh || !known.has(s.id))].slice(0, MAX_CANDIDATES);
  for (const site of added) expiresAt.set(site, lastUpdatedAt + RETENTION_MS);
  scheduleExpiry();
  saveCandidates(added);
  publish(true);
}

export function clearInterestQueue() {
  queueGeneration++;
  boostWindow?.revokeIf(() => true);
  boostWindow = undefined;
  clearTimeout(expiryTimer);
  clearTimeout(timer);
  queue.clear();
  nextAllowed.clear();
  nextEngage.clear();
  nextRequestAt = 0;
  active?.controller.abort();
  active = undefined;
  if (candidates.length) candidates = [];
  lastUpdatedAt = 0;
  publish(true);
}

function bindSession(signal: AbortSignal) {
  if (session === signal) return;
  session = signal;
  const events = ["online", "offline"];
  const net = connection();
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", pump);
  events.forEach(name => window.addEventListener?.(name, pump));
  net?.addEventListener?.("change", pump);
  signal.addEventListener("abort", () => {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", pump);
    events.forEach(name => window.removeEventListener?.(name, pump));
    net?.removeEventListener?.("change", pump);
    if (session === signal) {
      session = undefined;
      clearInterestQueue();
    }
  }, { once: true });
}

function pump() {
  clearTimeout(timer);
  if (!session || session.aborted) return;
  const now = Date.now();
  if (active && paused()) {
    // Preserve one intent across a busy interval, ignoring late replies from its aborted request.
    requeueActive();
  }
  for (const [theme, job] of queue) {
    if (now - job.created > MAX_WAIT) queue.delete(theme);
  }
  publish();
  if (active || paused() || !queue.size) return;
  const job = [...queue.values()].sort((a, b) => b.priority - a.priority || b.created - a.created)[0]!;
  const wait = Math.max(nextRequestAt, job.created + BATCH_DELAY) - now;
  if (wait > 0) {
    timer = setTimeout(pump, wait);
    return;
  }
  queue.delete(job.theme);
  nextAllowed.set(job.theme, now + job.cooldown);
  nextRequestAt = now + GLOBAL_INTERVAL;
  const controller = new AbortController();
  active = { job, controller };
  publish();
  const { theme } = job;
  let engaged = false;
  const request = theme === null
    ? requestRealtimeCrawl(controller.signal)
    : requestInterestSites(theme, controller.signal, (rows, fresh, local, freshAnchors) => {
        if (active?.controller !== controller || controller.signal.aborted || paused()) return;
        // A cached GET cannot mask a failed discovery POST. Anonymous pools only support GET.
        if (job.onEngaged && (fresh || (rows.length > 0 && !getBrowseApiKey()))) engaged = true;
        const positive = job.source === "like" || job.source === "favorite" || job.source === "engage";
        merge(theme, rows, fresh, job.excludeHosts, local, positive ? freshAnchors : undefined);
      }, {
        source: job.source, anchors: job.anchors,
        excludeHosts: new Set([...job.excludeHosts, ...blockedHosts])
      });
  void request.catch(() => null).finally(() => {
    if (active?.controller !== controller) return;
    if (engaged && job.onEngaged) {
      nextEngage.set(theme, Date.now() + ENGAGE_INTERVAL);
      job.onEngaged();
    }
    active = undefined;
    pump();
  });
}

export function setInterestCrawlPressure(busy: boolean) {
  if (pressure === busy) return;
  pressure = busy;
  if (session) pump();
  else publish();
}

type Intent = { excludeHosts?: string[]; anchors?: readonly string[] };

export function queueInterestCrawl(
  theme: Topic, cooldown: number, priority: number,
  { excludeHosts, anchors, source }: Intent & { source?: "manual" | "ambient" } = {}
) {
  enqueue(theme, cooldown, priority, { excludeHosts, anchors, source: source === "ambient" ? "ambient" : "manual" });
}

/** Separate the feedback handler from assistant, ambient and manual requests. */
export function queueFeedbackCrawl(
  theme: BrowseThemeId, cooldown: number,
  intent: Intent & { source: "like" | "favorite" | "engage"; onEngaged?: () => void }
) {
  enqueue(theme, cooldown, intent.source === "engage" ? 2 : 3, intent);
}

function enqueue(
  theme: Topic, cooldown: number, priority: number,
  { excludeHosts = [], anchors = [], source, onEngaged }: Intent & {
    source: InterestTarget["source"]; onEngaged?: () => void
  }
) {
  const signal = realtimeCrawlSignal();
  if (!signal || !isPlaymateDesktop() || (theme !== null && !BROWSE_THEME_ORDER.includes(theme))) return;
  bindSession(signal);
  const now = Date.now();
  if (onEngaged && (nextEngage.get(theme) ?? 0) > now) return;
  const pending = queue.get(theme);
  if (pending && now - pending.created > MAX_WAIT) queue.delete(theme);
  const running = active?.job.theme === theme;
  const before = running ? active?.job : queue.get(theme);
  if (!before && (nextAllowed.get(theme) ?? 0) > now) return;
  const excludedHosts = before?.excludeHosts ?? new Set<string>();
  const size = excludedHosts.size;
  for (const raw of excludeHosts) {
    const host = interestHost(raw);
    if (host) excludedHosts.add(host);
  }
  const words = Array.isArray(anchors) ? anchors : [];
  if (running) {
    const promoted = before && (priority > before.priority || (priority === before.priority &&
      (source !== before.source || words.join(" ") !== before.anchors.join(" "))));
    if (!promoted && excludedHosts.size === size) return;
    requeueActive();
  }
  if (!before || priority >= before.priority) {
    queue.set(theme, { theme, cooldown, priority, created: before?.created ?? now, excludeHosts: excludedHosts,
      source, anchors: [...words], onEngaged });
  }
  if (queue.size + Number(Boolean(active)) > MAX_PENDING) {
    const oldest = [...queue.values()].sort((a,b) => a.priority - b.priority || a.created - b.created)[0]!;
    queue.delete(oldest.theme);
  }
  pump();
}

export function suppressInterestCrawl(theme: BrowseThemeId) {
  queue.delete(theme);
  if (active?.job.theme === theme) {
    active.controller.abort();
    active = undefined;
  }
  pump();
}
