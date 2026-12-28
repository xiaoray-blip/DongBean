/** 按最近的翻页间隔和后台网页可读耗时决定同时加载数。仅在当前窗口内采样。 */
export class SwipePace {
  private lastAt = 0;
  private intervalMs = 1500;
  private readyMs = 1800;

  promoted(now: number) {
    const gap = now - this.lastAt;
    this.intervalMs = this.lastAt && gap < 3500
      ? this.intervalMs * 0.25 + Math.max(250, gap) * 0.75
      : 1500;
    this.lastAt = now;
  }

  loaded(ms: number) {
    if (ms > 0) this.readyMs = this.readyMs * 0.75 + Math.min(ms, 8500) * 0.25;
  }

  parallelism(capacity: number, ready: number, waiting: boolean, warming: boolean, now: number) {
    const spare = Math.max(0, capacity - ready);
    if (waiting) return spare;
    const interval = now - this.lastAt > 3500 ? 2000 : this.intervalMs;
    // 预估一个站加载期间会刷走几站，并留出一次慢响应的余量。
    const demand = Math.ceil(this.readyMs / interval) + 1;
    const floor = warming ? 4 : interval < 900 && ready <= 2 ? 5 : 2;
    return Math.min(spare, Math.max(floor, demand));
  }
}

type SwipePath = "cold" | "inflight" | "preloaded" | "current" | "cancelled";
export type SwipeInput = { inputAt: number; readySlotsAtSwipe: number };
export type SwipeCheck = { swapCheckMs: number; swapFallback: boolean; brokenHero: number };
export type SwipeTiming = SwipeInput & SwipeCheck;
export type SwipeSample = {
  at: number; path: SwipePath; contentMs: number | null;
  waitMs?: number; blankAfter2s?: boolean;
} & Partial<SwipeTiming>;
const storageKey = "dongbean-swipe-perf-v1";
let samples: SwipeSample[] | undefined;
let saveTimer: number | undefined;

function saveSoon() {
  if (saveTimer !== undefined) return;
  const batch = samples;
  saveTimer = window.setTimeout(() => {
    if (batch !== samples) return;
    saveTimer = undefined;
    try { localStorage.setItem(storageKey, JSON.stringify(samples)); } catch { /* storage unavailable */ }
  }, 150);
}

function loadSwipeSamples(): SwipeSample[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(saved) ? saved.slice(-240) : [];
  } catch { return []; }
}

// Opening settings must not start collection or hold onto a live, mutable sample.
export function readSwipeSamples(signal: AbortSignal): readonly Readonly<SwipeSample>[] {
  if (signal.aborted) return [];
  return (samples ?? loadSwipeSamples()).map(sample => ({ ...sample }));
}

// Join by the original accepted gesture, never by the most recent page.
// No navigation, no measurement, or a cancelled gesture stays unknown.
export function measuredSwipeWait(inputAt?:number): number | undefined {
  if (inputAt === undefined || !samples) return;
  const sample = samples.find(s=>s.inputAt===inputAt && s.path!=="cancelled");
  if (sample?.waitMs !== undefined && Number.isSafeInteger(sample.waitMs) && sample.waitMs >= 0) return sample.waitMs;
}

export function clearSwipeSamples() {
  if (saveTimer !== undefined) window.clearTimeout(saveTimer);
  saveTimer = undefined;
  samples = [];
  try { localStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
}

export function beginSwipe(path: SwipePath, input?: SwipeInput | SwipeTiming) {
  samples ??= loadSwipeSamples();
  const sample: SwipeSample = { at: performance.timeOrigin + performance.now(), path, contentMs: null, ...input };
  samples.push(sample);
  if (samples.length > 240) samples.shift();
  saveSoon();
  return sample;
}

// Missing means the document changed or left the foreground before sampling.
export function recordSwipeBlank(sample: SwipeSample, blank: boolean) {
  if (!samples?.includes(sample)) return;
  sample.blankAfter2s = blank;
  saveSoon();
}

// A prepainted guest still needs a host frame after promotion. This estimates
// visible content time without treating the guest's earlier FCP as a zero-cost swipe.
export function finishSwipe(sample: SwipeSample, hostFrameAt: number, guestFcpAt: number) {
  if (!samples?.includes(sample)) return;
  const visibleAt = Math.max(hostFrameAt, guestFcpAt, sample.at);
  sample.contentMs = Math.round(visibleAt - sample.at);
  if (sample.inputAt != null) sample.waitMs = Math.round(visibleAt - sample.inputAt);
  console.info("[swipe-perf]", { ...sample });
  saveSoon();
}
