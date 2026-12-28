import { DeviceLoad, sampleInterval, type DeviceProbe } from "./device";

type Demand = {
  steps: number;
  ready: boolean;
  urgent: boolean;
  thorough?: boolean;
  load?: number; // Normalized pressure on the device, from 0 to 1.
  start?: number; // Same monotonic clock as now(), including time already spent.
};

const monotonic = () => performance.now();

// A retry or a partial delivery spends the same original wall-clock budget.
export function budgetFor(input: Demand, now = monotonic) {
  const current = now();
  const start = input.start !== undefined && Number.isFinite(input.start)
    ? Math.min(current, input.start) : current;
  const steps = Number.isFinite(input.steps) ? Math.min(32, Math.max(1, Math.ceil(input.steps))) : 1;
  const load = Number.isFinite(input.load) ? Math.min(1, Math.max(0, input.load ?? 0)) : 0;
  const scale = (input.ready ? 0.6 : 1) * (input.urgent ? 0.5 : input.thorough ? 1.25 : 1) * (1 - load * 0.5);

  // Cap the first wait even for many steps. Allow the remaining steps more time.
  const firstBy = start + Math.min(600, Math.round(Math.min(600, 300 + 30 * steps) * scale));
  const finishBy = firstBy + Math.min(8500, Math.round((500 + 250 * steps) * scale));
  return {
    start, firstBy, finishBy,
    remaining: (phase: "first" | "finish") => Math.max(0, (phase === "first" ? firstBy : finishBy) - now())
  };
}

type Cancel = () => void;
type Clock = {
  now: () => number;
  idle: (run: (availableMs: number) => void) => Cancel;
  after: (ms: number, run: () => void) => Cancel;
};

function after(ms: number, run: () => void) {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
}

const clock: Clock = {
  now: monotonic,
  after,
  idle(run) {
    // The main process has no idle callback. Yield a turn between jobs there.
    if (typeof requestIdleCallback !== "function") return after(32, () => run(4));
    const id = requestIdleCallback(deadline => run(deadline.timeRemaining()), { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
};

type Priority = 2 | 3 | 4;
type Work = (signal: AbortSignal, current: () => boolean) => void | Promise<void>;
type Job = { key: string; priority: Priority; work: Work; expires: number; stopQueued?: Cancel; discarded?: Cancel };
type Active = { job: Job; controller: AbortController; stopTimer: Cancel };
const maxQueued = 32;
const lifetimeMs = { 2: 10_000, 3: 30_000, 4: 60_000 };

/**
 * One short unit of optional work per idle turn. Split CPU work across turns
 * or use a worker. Pass the signal to cancellable calls and check current()
 * before publishing, even if a long synchronous step delayed the alarm.
 */
export class ServiceScheduler {
  private readonly clock: Clock;
  private readonly foreground = new Set<symbol>();
  private readonly queued = new Map<string, Job>();
  private running?: Active;
  private stopIdle?: Cancel;

  private readonly device: DeviceLoad;
  private readonly monitored: boolean;
  private retry?: Cancel;

  constructor(source: Clock = clock, probe?: DeviceProbe) {
    this.clock = source;
    this.device = new DeviceLoad(probe);
    this.monitored = !!probe;
  }

  load() {
    const peers = Math.min(1, (this.foreground.size - 1) / 4);
    return Math.max(peers, this.device.read(this.clock.now()));
  }

  // Long, independently approved desktop jobs cannot be split at a 60 s
  // preview deadline. Gate admission only, without minting a grant or
  // consuming an attempt. Their own controller owns the remaining lifetime.
  canStartBackground() {
    const idle=()=>!this.foreground.size&&!this.running&&!this.queued.size;
    return idle()&&this.device.read(this.clock.now())<0.55&&idle();
  }

  // P1 holds are independent, including across a reset and late finally blocks.
  enter(): Cancel {
    const task = Symbol();
    this.foreground.add(task);
    this.unschedule();
    this.interrupt();
    return () => {
      if (this.foreground.delete(task)) this.schedule();
    };
  }

  // P0 never waits for an idle callback or for an interrupted promise to settle.
  cancel(key: string): void {
    this.drop(key);
    if (!this.queued.size) this.unschedule();
    if (this.running?.job.key === key) this.interrupt();
    this.schedule();
  }

  reset(): void {
    this.interrupt();
    this.unschedule();
    for (const key of this.queued.keys()) this.drop(key);
    this.foreground.clear();
    this.device.reset();
  }

  // A blocked event loop can leave an expired job in the queue. The next
  // admission must not coalesce with it before the expiry timer runs.
  waiting(key: string, priority: Priority) {
    const job = this.queued.get(key);
    return !!job && job.priority === priority && this.clock.now() < job.expires;
  }

  // Admission is synchronous. Accepted jobs may still expire or be displaced.
  defer(key: string, priority: Priority, work: Work, expiresBy?: number, discarded?: Cancel): boolean {
    const now = this.clock.now();
    this.prune(now);
    const expires = Math.min(now + lifetimeMs[priority], expiresBy ?? Infinity);
    if (!(expires > now)) {
      this.cancel(key);
      return false;
    }
    this.drop(key);
    if (this.queued.size >= maxQueued) {
      // Evict the oldest job in the lowest priority class, never a higher class.
      let victim: Job | undefined;
      for (const job of this.queued.values()) {
        if (job.priority >= priority && (!victim || job.priority > victim.priority)) victim = job;
      }
      if (!victim) return false;
      this.drop(victim.key);
    }
    const job: Job = { key, priority, work, expires, discarded };
    // A request-scoped preview can hold an input copy. Release it at its
    // shorter deadline even if another foreground call never yields an idle turn.
    if (expiresBy !== undefined) job.stopQueued = this.clock.after(expires - now, () => {
      if (this.queued.get(key) === job) this.cancel(key);
    });
    this.queued.set(key, job);
    // A waiting research job must not delay new work on a current problem.
    if (priority < 4 && this.retry) this.unschedule();
    const active = this.running?.job;
    if (active && (active.key === key || active.priority > priority)) this.interrupt();
    this.schedule();
    return true;
  }

  private drop(key: string, starting=false) {
    const job=this.queued.get(key);
    if(!job)return;
    job.stopQueued?.();
    this.queued.delete(key);
    // A discarded queued job never receives a signal or runs its finally.
    if(!starting)job.discarded?.();
  }

  private prune(now: number) {
    for (const job of this.queued.values()) {
      if (now >= job.expires) this.drop(job.key);
    }
  }

  private interrupt() {
    const active = this.running;
    if (!active) return;
    this.running = undefined;
    active.stopTimer();
    active.controller.abort();
  }

  private unschedule() {
    this.retry?.();
    this.retry = undefined;
    this.stopIdle?.();
    this.stopIdle = undefined;
  }

  private schedule() {
    if (this.foreground.size || this.running || this.stopIdle || this.retry || !this.queued.size) return;
    this.stopIdle = this.clock.idle(available => {
      this.stopIdle = undefined;
      const now = this.clock.now();
      this.prune(now);
      if (!this.queued.size || this.foreground.size || this.running) return;
      if (available < 2) return this.schedule();

      let next: Job | undefined;
      for (const job of this.queued.values()) {
        if (!next || job.priority < next.priority) next = job;
      }
      if (!next) return;
      const load = next.priority === 2 ? 0 : this.device.read(now);
      // A synchronous host sample can outlast a queued deadline before
      // the corresponding timer has had a chance to run.
      if (this.queued.get(next.key) !== next || this.foreground.size || this.running) return this.schedule();
      if (this.clock.now() >= next.expires) {
        this.drop(next.key);
        return this.schedule();
      }
      if (this.busy(next, load)) {
        // Leave the job queued with its original expiry. Retry without
        // continuously claiming idle callbacks on an overloaded machine.
        this.retry = this.clock.after(sampleInterval, () => {
          this.retry = undefined;
          this.schedule();
        });
        return;
      }
      void this.run(next, now, load);
    });
  }

  private busy(job: Job, load: number) {
    return job.priority === 4 ? load >= 0.55 : job.priority === 3 && load >= 0.8;
  }

  private async run(job: Job, now: number, load: number) {
    this.drop(job.key,true);
    const controller = new AbortController();
    const monitor = this.monitored && job.priority !== 2;
    const until = Math.min(job.expires, now + lifetimeMs[job.priority] * (1 - load));
    const watch = () => {
      const active = this.running;
      if (active?.controller !== controller) return;
      const current = this.clock.now();
      const busy = monitor && current < until && this.busy(job, this.device.read(current));
      if (this.running !== active) return;
      const left = until - this.clock.now();
      if (left <= 0 || busy) {
        this.interrupt();
        this.schedule();
      } else {
        active.stopTimer = this.clock.after(Math.min(sampleInterval, left), watch);
      }
    };
    const left = until - this.clock.now();
    if (left <= 0) { job.discarded?.(); return this.schedule(); }
    const stopTimer = this.clock.after(Math.min(monitor ? sampleInterval : Infinity, left), watch);
    this.running = { job, controller, stopTimer };
    const current = () => {
      if (this.running?.controller !== controller || controller.signal.aborted) return false;
      if (this.clock.now() < until) return true;
      // An old continuation can run after a same-key replacement.
      if (this.running?.controller === controller) {
        this.interrupt();
        this.schedule();
      }
      return false;
    };
    try {
      if (current()) await job.work(controller.signal, current);
      else job.discarded?.();
    } catch {
      // Optional work may be cancelled or fail. Never retry stale inputs.
    } finally {
      // An uncooperative provider can finish after its replacement has started.
      if (this.running?.controller === controller) {
        this.running.stopTimer();
        this.running = undefined;
        this.schedule();
      }
    }
  }
}
