import type {AdaptiveKind,Allocation} from "../../lib/service/adaptive/assessment";
export type {Mode,Allocation} from "../../lib/service/adaptive/assessment";
export type CapabilityKind=AdaptiveKind;
export type Report={kind:CapabilityKind;allocation:Allocation};

const count=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
export const isCandidateId=(value:unknown):value is string=>typeof value==="string"&&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const mode=(m:unknown)=>m==="tool"||m==="hybrid"||m==="model";

// Older engines can return a normal delivery without any allocation metadata.
// A partial report is not enough to display a result or infer a missing score.
export function isAllocation(value:unknown):value is Allocation {
  const a=value as Allocation|undefined;
  return !!a&&mode(a.mode)&&["none","builtin","local","cloud"].includes(a.source)&&
    typeof a.reason==="string"&&(a.alternative===undefined||typeof a.alternative==="string")&&count(a.calls)&&count(a.budget)&&typeof a.reused==="boolean"&&
    Array.isArray(a.steps)&&a.steps.length>0&&a.steps.length<=24&&a.steps.every(step=>
      step&&mode(step.mode)&&typeof step.name==="string"&&count(step.passed)&&
      count(step.total)&&step.passed<=step.total&&Number.isFinite(step.ms)&&step.ms>=0&&
      typeof step.verified==="boolean"&&(!step.fallback||typeof step.fallback==="string")&&
      (!step.observed||count(step.observed.accepted)&&count(step.observed.rejected)));
}
