import {
  ensureLocalServerReady, getBrowseApiKey, getLocalServerBaseUrl, getServerConfigSync,
  isCurrentEmbeddedServer, watchServerMode
} from "./serverConfig";

type Carrier = "webview" | "iframe";
export type RenderReport = {
  eventId: string;
  host: string;
  carrier: Carrier;
  outcome: "ready" | "login" | "blank" | "timeout";
  fcpMs: number | null;
  textLen: number;
  hasMedia: boolean;
};

type Verdict = { revision: number; cooldownUntil: number; grade: "S" | "D" | null };
type Session = { base: string; key: string; epoch: string; queued: number; controller: AbortController };
type Snapshot = { epoch?: string; version: number };
let snapshot: Snapshot = { version: 0 };
let current: Session | undefined;
let generation = 0;
let unsubscribe: (() => void) | undefined;
let requested = false;
const decisions = new Map<string, Verdict>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

export function renderSnapshot() { return snapshot; }
export function subscribeRenderQuality(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function publish() {
  snapshot = { epoch: current?.epoch, version: snapshot.version + 1 };
  for (const fn of listeners) fn();
}

function permitted() {
  return typeof window !== "undefined" && window.playmateDesktop?.isDesktop &&
    window.playmateDesktop.setRenderSession && getServerConfigSync().serverMode === "local";
}

function closeEpoch() {
  generation++;
  current?.controller.abort();
  current = undefined;
  pending.clear();
  decisions.clear();
  if (requested) {
    requested = false;
    void window.playmateDesktop?.setRenderSession?.(false).catch(() => {});
  }
  if (snapshot.epoch) publish();
}

// A privacy change or switch to a remote server revokes pending grants
// synchronously. The secret is never included in a URL or browser storage.
async function refresh() {
  closeEpoch();
  const id = generation;
  if (!permitted() || !await ensureLocalServerReady() || generation !== id || !permitted()) return;
  const base = getLocalServerBaseUrl(), key = getBrowseApiKey();
  if (!await isCurrentEmbeddedServer(base, key) || id !== generation || !permitted()) return;
  requested = true;
  const epoch = await window.playmateDesktop?.setRenderSession?.(true);
  if (id !== generation) return;
  if (typeof epoch !== "string" || !/^[a-f0-9]{32}$/.test(epoch) || !permitted() ||
      !await isCurrentEmbeddedServer(base, key)) {
    if (id === generation) closeEpoch();
    return;
  }
  if (generation !== id || !permitted()) return;
  current = { base, key, epoch, queued: 0, controller: new AbortController() };
  publish();
}

export function stopRenderQuality() {
  unsubscribe?.();
  unsubscribe = undefined;
  closeEpoch();
}

export function startRenderQuality(networkReady: boolean, enabled: boolean, privateMode: boolean) {
  stopRenderQuality();
  if (!networkReady || !enabled || privateMode) return;
  const update = () => {
    const id = generation + 1;
    void refresh().catch(() => { if (generation === id) closeEpoch(); });
  };
  unsubscribe = watchServerMode(update);
  update();
  return stopRenderQuality;
}

function decisionKey(host: string, carrier: Carrier) {
  return carrier + ":" + host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

function valid(row: RenderReport) {
  const { eventId, host, outcome, carrier, fcpMs, textLen, hasMedia } = row;
  return typeof host === "string" && host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(host) &&
    !/\.(?:localhost|local|internal|home|lan|arpa|invalid|onion|private|intranet|corp|localdomain)$/.test(host) &&
    typeof eventId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(eventId) &&
    (carrier === "webview" || carrier === "iframe") && ["ready","login","blank","timeout"].includes(outcome) &&
    (fcpMs === null || (Number.isFinite(fcpMs) && fcpMs > 0 && fcpMs <= 120000)) &&
    typeof hasMedia === "boolean" && Number.isInteger(textLen) && textLen >= 0 && textLen <= 1_000_000;
}

function active(s: Session) {
  return current === s && !s.controller.signal.aborted && permitted() &&
    getLocalServerBaseUrl() === s.base && getBrowseApiKey() === s.key;
}

async function stillAuthorized(s: Session) {
  if (active(s) && await isCurrentEmbeddedServer(s.base, s.key) && active(s)) return true;
  if (current === s) closeEpoch();
  return false;
}

async function deliver(s: Session, report: RenderReport, slot: string) {
  if (!await stillAuthorized(s) || !active(s)) return;
  const signal = AbortSignal.any([s.controller.signal, AbortSignal.timeout(2500)]);
  const response = await fetch(s.base + "/api/v1/browse/render-report", {
    method: "POST", signal, redirect: "error", cache: "no-store", credentials: "omit",
    referrerPolicy: "no-referrer", headers: { "Content-Type": "application/json", Authorization: "Bearer " + s.key },
    body: JSON.stringify({ ...report, epoch: s.epoch })
  });
  if (current === s && (response.status === 401 || response.status === 403 || !active(s))) closeEpoch();
  if (!response.ok || !active(s) || signal.aborted) return;
  const body = await response.json();
  if (!body || body.ok !== true || body.host !== report.host || body.carrier !== report.carrier ||
      !Number.isSafeInteger(body.revision) || body.revision <= 0 ||
      !Number.isSafeInteger(body.cooldownUntil) || body.cooldownUntil < 0 ||
      ![null,"D","S"].includes(body.grade) || signal.aborted ||
      !await stillAuthorized(s) || !active(s) || signal.aborted) return;
  const prev = decisions.get(slot);
  if (prev && prev.revision >= body.revision) return;
  const { grade, revision, cooldownUntil } = body;
  decisions.set(slot, { grade, revision, cooldownUntil });
  if (grade !== (prev?.grade ?? null) || cooldownUntil !== (prev?.cooldownUntil ?? 0)) publish();
}

// Serialize only reports from the same host and carrier. A stalled page
// must not block a different host or hold up navigation.
export async function sendRenderReport(epoch: string, event: RenderReport) {
  const s = current;
  if (!s || epoch !== s.epoch) return;
  if (!active(s)) return closeEpoch();
  if (s.queued >= 32) return;
  const { eventId, host, carrier, outcome, textLen, hasMedia, fcpMs } = event;
  const report = { eventId, host, carrier, outcome, textLen, hasMedia, fcpMs };
  if (!valid(report)) return;
  report.host = host.replace(/^www\./, "");
  const slot = decisionKey(host, carrier);
  s.queued++;
  const previous = pending.get(slot) ?? Promise.resolve();
  const task = previous.then(() => deliver(s, report, slot)).catch(() => {});
  pending.set(slot, task);
  await task;
  s.queued--;
  if (pending.get(slot) === task) pending.delete(slot);
}

export function renderBlocked(host: string, carrier: Carrier = "webview", now = Date.now()) {
  const verdict = decisions.get(decisionKey(host, carrier));
  return !!verdict && (verdict.grade === "D" || verdict.cooldownUntil > now);
}

export function renderGrade(host: string, carrier: Carrier = "webview") {
  return decisions.get(decisionKey(host, carrier))?.grade ?? null;
}
