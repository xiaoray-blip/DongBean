import type { Exposure, ExposureOutcome } from "./exposureTypes";
import { InterleaveSession } from "./interleave";

export type Proposal = ReturnType<InterleaveSession["choose"]> & { choices: string[] };
type Facts = Pick<Exposure,"host" | "theme" | "band" | "score" | "state" | "origin">;

/** Only one ticket is live at a time. A readiness change cannot buy another coin toss. */
export class BrowseExperiment {
  private readonly draft: InterleaveSession;
  private sid?: string;
  private last?: { ticket:symbol; key:string; proposal?:Proposal };

  constructor(random = Math.random) {
    this.draft = new InterleaveSession(random);
  }

  plan(ticket:symbol, eligible:readonly string[], current:string):Proposal | undefined {
    const choices = [...new Set(eligible)];
    const key = JSON.stringify([current,choices]);
    if (this.last?.ticket === ticket) {
      if (this.last.key !== key) this.last.proposal = undefined;
      return this.last.proposal;
    }
    this.last = {ticket,key};
    if (!choices.includes(current) || choices.length > 6) return;
    return this.last.proposal = { ...this.draft.choose(choices,current), choices };
  }

  present(facts:Facts, pos:number, independent:boolean, checked?:Proposal):Exposure {
    const accepted = checked && !independent && checked === this.last?.proposal && checked.host === facts.host
      ? checked : undefined;
    if (this.last) this.last.proposal = undefined;
    const arm = accepted?.arm ?? "base";
    if (arm !== "base") this.draft.shown(arm);
    const choices = accepted?.choices ?? [facts.host];
    const probabilities = accepted?.probabilities ?? [1];
    const policy = independent ? "independent-v1" : !accepted ? "fallback-v1" :
      arm === "base" ? "rank-v9" : "draft-v1";
    return {
      ...facts, pos, eventId:crypto.randomUUID(), sid:this.sid ??= crypto.randomUUID(), ts:Date.now(),
      experiment:this.draft.experiment, independent, arm, policy, choices, probabilities,
      pExpose:probabilities[choices.indexOf(facts.host)]!
    };
  }
}

export function measuredOutcome(label:ExposureOutcome["label"], dwell:number, active:number, depth:number): ExposureOutcome {
  const safe = (n:number) => Number.isFinite(n) ? Math.max(0,n) : 0;
  const dwellMs = Math.round(safe(dwell));
  return {label,dwellMs,activeMs:Math.min(dwellMs,Math.round(safe(active))),scroll:Math.min(1,safe(depth))};
}
