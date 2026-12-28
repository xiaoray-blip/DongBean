// Aggregate counters from the trusted desktop. No process list, hardware
// identifiers, request data, IPC method or continuous monitoring.
export type DeviceProbe = () => { idle: number; total: number; free: number; capacity: number };

const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const sampleInterval = 500;
const MiB = 1024 * 1024;

export class DeviceLoad {
  private previous?: { idle: number; total: number; at: number };
  private sampledAt = -Infinity;
  private pressure = 0;

  constructor(private readonly probe?: DeviceProbe) {}

  reset() {
    this.previous = undefined;
    this.sampledAt = -Infinity;
    this.pressure = 0;
  }

  read(now: number) {
    if (!this.probe || now - this.sampledAt < sampleInterval) return this.pressure;
    this.sampledAt = now;
    const last = this.previous;
    this.previous = undefined;
    this.pressure = 0;
    try {
      const { idle, total, free, capacity } = this.probe();
      if (Number.isFinite(free) && Number.isFinite(capacity) && capacity > 0 && free >= 0 && free <= capacity) {
        // Reserve 12% of RAM up to 2 GiB. Below a quarter of the reserve,
        // give all optional background capacity back to the foreground.
        const reserve = Math.min(2048 * MiB, capacity * 0.12);
        this.pressure = clamp((reserve - free) / (reserve * 0.75));
      }
      if (Number.isFinite(idle) && Number.isFinite(total) && idle >= 0 && total >= idle) {
        this.previous = { idle, total, at: now };
        // Cumulative CPU ticks need two recent, comparable samples.
        if (last && now - last.at <= 5000 && total > last.total && idle >= last.idle) {
          // Normalize in ticks. Rounding the busy fraction first can put
          // exactly 86% CPU just under the P3 threshold of 0.8.
          const ticks = total - last.total;
          const pressure = (ticks * 0.5 - (idle - last.idle)) / (ticks * 0.45);
          this.pressure = Math.max(this.pressure, clamp(pressure));
        }
      }
    } catch {
      // Unavailable platform counters never block a user's request.
    }
    return this.pressure;
  }
}
