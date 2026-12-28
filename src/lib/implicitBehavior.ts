import { gradeSignal, type SignalGrade } from "./signalGrader";

export { gradeSignal };

const IDLE_MS = 60_000;

/** A visit owns its clock. A stale effect cannot restart a finished visit. */
export class ReadingVisit {
  private start: number | null = null;
  private total = 0;
  private until = 0;
  private finished = false;
  revisits?: number;
  expanded = false;
  wake?: () => void;

  resume(now: number) {
    if (this.finished || this.start !== null) return;
    this.start = now;
    this.until = now + IDLE_MS;
  }

  elapsed(now: number) {
    return this.total + (this.start === null ? 0 : Math.max(0, Math.min(now, this.until) - this.start));
  }

  pause(now: number) {
    this.total = this.elapsed(now);
    this.start = null;
  }

  interact(now: number) {
    if (this.start === null) {
      this.wake?.();
      return;
    }
    this.pause(now);
    this.resume(now);
  }

  finish(now: number) {
    if (this.finished) return null;
    this.pause(now);
    this.finished = true;
    return this.total;
  }
}

/** Volatile, bounded and discarded on reset or a privacy change. */
export class ReadingSession {
  private returns = new Map<string, number>();
  private lastHost = "";
  private lastSkip = "";

  observe(visit: ReadingVisit, host: string): number {
    if (visit.revisits !== undefined) return visit.revisits;
    const previous = this.returns.get(host);
    const count = previous === undefined ? 0 : Math.min(2, previous + Number(this.lastHost !== host));
    this.lastHost = host;
    this.returns.delete(host);
    this.returns.set(host, count);
    if (this.returns.size > 128) this.returns.delete(this.returns.keys().next().value!);
    visit.revisits = count;
    return count;
  }

  reaction(label: SignalGrade, cluster: string): "glance" | "linger" | null {
    const repeat = cluster !== "" && this.lastSkip === cluster;
    this.lastSkip = label === "weak_neg" ? cluster : "";
    if (label === "weak_neg" && repeat) return "glance";
    if (label === "weak_pos" || label === "pos" || label === "strong_pos") return "linger";
    return null;
  }
}

type ReadingFrame = {
  checkReadingHealth(): Promise<boolean>;
  getEngagementSnapshot(): { clicks: number; navigations: number; scrollDepth: number };
};

/** The foreground clock starts only after a readable guest is confirmed.
 * Repeated failures go quiet until focus or an actual interaction returns. */
export function observeReadingTime(
  visit: ReadingVisit, getFrame: () => ReadingFrame | null, stillEligible: () => boolean, live: () => void, discover = true
): () => void {
  let generation = 0;
  let attempts = 0;
  let waiting = false;
  let ready = false;
  let retry: number | undefined;
  const suspend = () => {
    generation++;
    window.clearTimeout(retry);
    waiting = ready = false;
    visit.pause(performance.now());
  };
  const focused = () => !document.hidden && document.hasFocus();
  const probe = async () => {
    if (waiting || !focused() || !stillEligible()) return;
    const token = generation;
    const started = performance.now();
    const frame = getFrame();
    waiting = true;
    const healthy = await frame?.checkReadingHealth().catch(() => false);
    if (token !== generation) return;
    waiting = false;
    if (!focused() || !stillEligible()) return;
    if (healthy && frame === getFrame()) {
      attempts = 0;
      if (ready) live();
      else visit.resume(started);
      ready = true;
      return;
    }
    suspend();
    if (attempts < 5) retry = window.setTimeout(probe, 250 * 2 ** attempts++);
  };
  const sync = () => {
    suspend();
    attempts = 0;
    void probe();
  };
  visit.wake = () => {
    if (!ready && !waiting && attempts >= 5) sync();
  };
  const timer = window.setInterval(() => {
    if (!ready || waiting || visit.expanded || !stillEligible()) return;
    const guest = getFrame()?.getEngagementSnapshot();
    if (!guest) return;
    const activeMs = visit.elapsed(performance.now());
    const label = gradeSignal({ ...guest, activeMs, revisits: visit.revisits ?? 0, healthy: true, focused: focused() });
    if ((visit.revisits === undefined && (activeMs >= 4000 || guest.clicks > 0)) ||
        (discover && (label === "pos" || label === "strong_pos"))) void probe();
  }, 1000);
  sync();
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("blur", suspend);
  return () => {
    suspend();
    visit.wake = undefined;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("focus", sync);
    window.removeEventListener("blur", suspend);
  };
}
