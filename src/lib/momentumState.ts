export type MomentumMode = "balanced" | "flow" | "breakout";
export type MomentumPlan = {
  state: MomentumMode;
  band: "core" | "adjacent" | "explore";
  independent: boolean;
};
export type MomentumFeedback = {
  cluster: string;
  theme: string;
  core: boolean;
  kind: "like" | "deep" | "quick" | "normal" | "ignore";
};

// Per 20 ordinary positions, after reserving the independent channel.
const mix = {
  balanced: { core: 13, adjacent: 4, explore: 3 },
  flow: { core: 16, adjacent: 3, explore: 1 },
  breakout: { core: 9, adjacent: 5, explore: 6 }
};
const interval = 10;
const breakoutVisits = 5;

/** One instance per active browsing session. Previewing a candidate is read-only. */
export class MomentumState {
  private state: MomentumMode = "balanced";
  private readonly events = new Set<string>();
  private independent = 0;
  private lastIndependent = 0;
  private missed = 0;
  private readonly ordinary = {
    balanced: { shown: 0, explored: 0 },
    flow: { shown: 0, explored: 0 },
    breakout: { shown: 0, explored: 0 }
  };
  private previous?: MomentumFeedback;
  private quick = 0;
  private focusTheme = "";
  private breakoutLeft = 0;
  private surprise = false;

  // Forecast successful reservations. Pay outstanding quota first; an early
  // independent impression also brings forward the next rolling deadline.
  private reservations(extra: number) {
    const n = this.events.size;
    const due = Math.floor((n + extra) / interval) - this.independent;
    const first = Math.max(1, this.lastIndependent + interval - n);
    const rolling = extra < first ? 0 : 1 + Math.floor((extra - first) / interval);
    return Math.min(extra, Math.max(due, rolling));
  }

  // Round cumulative targets, not each preload batch. A surprise borrows the
  // next ordinary exploration slot, preserving the split over repeated visits.
  private ordinaryBand(offset: number): MomentumPlan["band"] {
    if (this.surprise && offset === 0) return "explore";
    const { core, adjacent, explore } = mix[this.state];
    const { shown, explored } = this.ordinary[this.state];
    const n = shown + offset;
    const target = (count: number) => Math.round(count * explore / (core + adjacent + explore));
    const used = Math.max(explored + Number(this.surprise), target(n));
    if (target(n + 1) > used) return "explore";
    const other = n - used;
    const nearby = (count: number) => Math.round(count * adjacent / (core + adjacent));
    return nearby(other + 1) > nearby(other) ? "adjacent" : "core";
  }

  plan(offset = 0): MomentumPlan {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError("Invalid preview offset");
    const reserved = this.reservations(offset);
    const independent = this.reservations(offset + 1) > reserved;
    const band = independent ? "explore" : this.ordinaryBand(offset - reserved);
    return { state: this.state, band, independent };
  }

  /** Pass actual provenance, including false when the independent pool ran dry. */
  shown(eventId: string, independent: boolean): boolean {
    const id = eventId.trim();
    if (!id || this.events.has(id)) return false;
    this.events.add(id);
    if (independent) {
      this.independent++;
      this.lastIndependent = this.events.size;
    } else {
      if (this.events.size - this.lastIndependent >= interval) this.missed++;
      const position = this.ordinary[this.state];
      if (this.ordinaryBand(0) === "explore") position.explored++;
      position.shown++;
      this.surprise = false;
    }
    return true;
  }

  /** Once per graded visit. Failed loads and unfocused visits are not evidence. */
  feedback(input: MomentumFeedback) {
    if (input.kind === "ignore") return;
    const { theme, cluster, kind, core } = input;
    const last = this.previous;
    this.previous = { ...input };
    const sameCluster = !!cluster && !!theme && cluster === last?.cluster && theme === last.theme;
    const deepPair = kind === "deep" && last?.kind === "deep" && sameCluster;
    const newInterest = kind === "deep" && (!core || theme !== this.focusTheme);

    if (kind === "like" || (this.state === "breakout" ? newInterest : deepPair)) {
      this.state = "flow";
      this.focusTheme = theme;
      this.breakoutLeft = this.quick = 0;
      this.surprise = false;
    } else if (this.state === "breakout") {
      if (--this.breakoutLeft === 0) {
        this.state = "balanced";
        this.previous = undefined;
        this.surprise = false;
      }
    } else if (kind === "quick" && (this.state === "balanced" ? core : !!cluster && !!theme)) {
      this.quick = this.state === "flow" && !sameCluster ? 1 : this.quick + 1;
      if (this.quick === 4) {
        this.state = "breakout";
        this.focusTheme = theme;
        this.breakoutLeft = breakoutVisits;
        this.quick = 0;
        this.surprise = true;
      }
    } else {
      this.quick = 0;
      if (this.state === "flow" && kind !== "quick" && theme && theme !== this.focusTheme) {
        this.state = "balanced";
      }
    }
  }

  stats() {
    const shown = this.events.size;
    const deficit = Math.max(Math.floor(shown / interval) - this.independent,
      shown - this.lastIndependent >= interval ? 1 : 0);
    return { state: this.state, shown, independent: this.independent, deficit, missed: this.missed };
  }
}
