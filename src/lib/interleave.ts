import type { Arm, Exposure } from "./exposureTypes";

type PickResult = { host: string; arm: Arm; probabilities: number[] };

/**
 * Team draft over the eligible, already-ready queue. The caller requests a
 * decision once per navigation, then either commits it on display or discards
 * it on recheck failure. Sampling, rendering and attribution are separate.
 */
export class InterleaveSession {
  readonly experiment: boolean;
  private balance = 0;

  constructor(private readonly random: () => number = Math.random) {
    this.experiment = random() < 0.3;
  }

  choose(choices: readonly string[], current: string): PickResult {
    const a = choices.indexOf(current);
    if (a < 0 || !current || choices.some(host => !host) || new Set(choices).size !== choices.length) {
      throw new RangeError("Expected distinct eligible hosts including the current pick");
    }
    const probabilities = choices.map(() => 0);
    if (!this.experiment || choices.length < 2) {
      probabilities[a] = 1;
      return { host: current, arm: "base", probabilities };
    }

    // rank-v0 is frozen at queue order. Conditional on enrollment and the
    // visible history, both teams can win a tie; otherwise the trailing team picks.
    const pA = this.balance === 0 ? 0.5 : this.balance < 0 ? 1 : 0;
    const arm = pA === 1 || (pA === 0.5 && this.random() < pA) ? "A" : "B";
    probabilities[a] = pA;
    probabilities[0] += 1 - pA; // shared top choice has probability 1
    return { host: arm === "A" ? current : choices[0]!, arm, probabilities };
  }

  shown(arm: Arm) {
    if (this.experiment) this.balance += arm === "A" ? 1 : arm === "B" ? -1 : 0;
  }
}

// Twice the smaller tail under p=1/2. Start at the largest mass in the
// tail and accumulate ratios, avoiding overflow in binomial coefficients.
function exactP(n: number, k: number) {
  if (n - 2 * k <= 1) return 1;
  let logMass = -n * Math.LN2;
  for (let i = 1; i <= k; i++) logMass += Math.log((n - i + 1) / i);
  let factor = 1, tail = 1;
  for (let i = k; i > 0; i--) {
    factor *= i / (n - i + 1);
    tail += factor;
    if (factor < Number.EPSILON * tail) break;
  }
  return Math.min(1, Math.exp(logMass + Math.log(2 * tail)));
}

export function summarizeInterleave(rows: readonly Exposure[]) {
  const sessions = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.experiment || row.independent || (row.arm !== "A" && row.arm !== "B") ||
        !row.outcome || row.outcome.label === "noise" || seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    const points = row.outcome.label === "strong_pos" ? 2 : row.outcome.label === "pos" ? 1 : 0;
    const credit = row.arm === "A" ? points : -points;
    sessions.set(row.sid, (sessions.get(row.sid) ?? 0) + credit);
  }
  let wins = 0, losses = 0, ties = 0;
  for (const score of sessions.values()) {
    if (score > 0) wins++;
    else if (score < 0) losses++;
    else ties++;
  }
  const n = wins + losses;
  if (!n) return { wins, losses, ties, rate: null, lower: null, upper: null, pValue: null };

  // Wilson score interval over decisive sessions only.
  const z = 1.959963984540054;
  const rate = wins / n;
  const center = (wins + z * z / 2) / (n + z * z);
  const half = z * Math.sqrt(n * rate * (1 - rate) + z * z / 4) / (n + z * z);
  return {
    wins, losses, ties, rate,
    lower: wins === 0 ? 0 : center - half,
    upper: losses === 0 ? 1 : center + half,
    pValue: exactP(n, Math.min(wins, losses))
  };
}
