import {jointTrial,stages,type Endpoint,type Measurement,type Observation,type Program,type Recipe,type Sample,type Stage,
  type ValueEvidence} from "./assessment";

// Background review has no execute function or user material.
export type Checks=Pick<Recipe<unknown>,"trial"|"benchmark"|"compile"|"activeStages"|"candidateStages"|"toolOnly"|"capability">;
export type Evidence={
  test:Measurement; source:Endpoint["source"]; votes:Observation;
  calls:number; budget:number; generationMs:number; preferReuse?:boolean
};
export type Choice={
  program:Program; trials:number; rank:number; tool:Sample; sample:Sample;
  evidence:Evidence; alternatives?:Choice[];
  value?:ValueEvidence;
  workflow?:boolean;
  native?:{stage:Stage;revision:string};
};

// Only a validated public program ever enters this per-session refusal list.
// Key order and whitespace must not let a discarded program reappear.
export function signature(program:Program):string {
  function canonical(value:unknown,depth:number):unknown {
    if (depth>12) throw Error("方案层级过深。");
    if (Array.isArray(value)) return value.map(item=>canonical(item,depth+1));
    if (value && typeof value==="object") {
      const record=value as Record<string,unknown>;
      return Object.fromEntries(Object.keys(record).sort().map(k=>[k,canonical(record[k],depth+1)]));
    }
    return value;
  }
  return JSON.stringify(canonical(program,0));
}

export function refused(program:Program,rejected:ReadonlySet<string>):boolean {
  if (!rejected.size) return false;
  const value=signature(program);
  if (rejected.has(value)) return true;
  // A new complete recipe may replace a rejected one. Replaying a rejected
  // whole as either of its exact, unmodified subsets is not a new proposal.
  const selected=stages.filter(stage=>program[stage]!==undefined);
  if (selected.length!==1) return false;
  const stage=selected[0];
  for (const archived of rejected) {
    const previous=JSON.parse(archived) as Program;
    if (previous[stage]!==undefined && signature({[stage]:previous[stage]})===value) return true;
  }
  return false;
}

function valid(x:Sample) {
  return Number.isSafeInteger(x.checks) && x.checks>0 && Number.isFinite(x.quality) &&
    x.quality>=0 && x.quality<=100 && Number.isSafeInteger(x.work) && x.work>0;
}

// Compare with the tool first. Strong exam performance can reduce uncertainty
// about a measured gain, but it cannot manufacture one.
function utility(tool:Sample,option:Sample,keys:Stage[],e:Evidence,reuse:boolean,
  actual?:{extraWaitMs:number;moreEffort:boolean}) {
  if (option.quality===tool.quality && option.work>=tool.work) return;
  const {test,source,calls,budget,votes,generationMs,preferReuse}=e;
  const confidence=Math.min(...keys.map(k=>test[k]/test.total));
  if (!(confidence>0 && confidence<=1) || (preferReuse && confidence<1) ||
      votes.rejected>votes.accepted) return;
  const workSaved=(tool.work-option.work)/Math.max(tool.work,option.work);
  // With a retained method, a small reduction in work is worth less than
  // preserving its proven quality. Extra work never receives a discount.
  const weight=preferReuse&&workSaved>0?8:10;
  const gain=option.quality-tool.quality + weight*workSaved;
  if (gain<=0) return;
  const trust=(votes.accepted-votes.rejected)/(votes.accepted+votes.rejected+2);
  // Cached code has no extra generation bill. Built-in probes run in the
  // background, measured against the worker budget instead of foreground time.
  const wait=actual?actual.extraWaitMs/1_000:reuse ? 0 : (test.ms+generationMs)/(source==="builtin"?60_000:1_000);
  const cost=reuse ? 0 : (source==="cloud"?2:source==="local"?0.65:0.45)*calls/budget;
  // A retained method is evidence in favor of continuity. Require a margin
  // (one quality point or 10% less work) before replacing it. An accepted,
  // reusable choice can keep its place without paying this margin again.
  const margin=actual?.moreEffort||preferReuse&&!(reuse&&votes.accepted>votes.rejected)?1:0;
  // Past acceptances are supporting evidence. Cap their absolute credit so
  // a frequently used incumbent cannot freeze out a material improvement.
  const measured=gain*confidence;
  const credit=Math.min(2,measured*0.5)*trust;
  return {rank:measured+credit-wait-cost-margin,
    value:{qualityGain:option.quality-tool.quality,waitPenalty:wait,changePenalty:margin,
      workBenefit:weight*workSaved,callPenalty:cost,confidence,feedbackCredit:credit}};
}

// Compare a delivered, approved route with the same preset's verified tool
// baseline. Only apply observed disadvantages. A faster run or a lighter
// interaction cannot rescue a result that lacks a measurable quality gain.
export function deliveryValue(choice:Choice,quality:number,baseline:number,parts:number,
  extraWaitMs:number,moreEffort:boolean){
  const keys=stages.filter(k=>choice.program[k]!==undefined&&choice.native?.stage!==k);
  const tool={checks:1,quality:baseline,work:parts},option={checks:1,quality,work:parts};
  if(!keys.length||!valid(tool)||!valid(option)||!Number.isFinite(extraWaitMs)||extraWaitMs<0)return;
  // BoardComparison supplies exactly one explicitly accepted delivery.
  // Other presets share public code but must not contribute their votes.
  const confirmed={...choice.evidence,votes:{accepted:1,rejected:0}};
  return utility(tool,option,keys,confirmed,true,{extraWaitMs,moreEffort});
}

type TrialBatch=Generator<void,Choice|undefined>;
type Admission={failed:boolean;passed:boolean};
function* compare(recipe:Checks,options:Program[],rejected:ReadonlySet<string>,e:Evidence,reuse:boolean,
  prior?:ReadonlyMap<Program,Choice>,admission?:Admission):TrialBatch {
  if (!recipe.benchmark || !Number.isSafeInteger(e.test.total) || e.test.total<=0 ||
      !Number.isSafeInteger(e.budget) || e.budget<=0 || !Number.isSafeInteger(e.calls) ||
      e.calls<0 || e.calls>e.budget || !(e.test.ms>=0 && e.generationMs>=0)) return;
  let tool:Sample;
  try {tool=recipe.benchmark({})} catch {return}
  if (!valid(tool)) return;
  const viable:Choice[]=[];
  for (const program of options) {
    yield;
    const keys=stages.filter(k=>program[k]!==undefined);
    if (!keys.length || refused(program,rejected)) continue;
    try {
      // A trial that is exactly benchmark(p).checks can share its verified
      // sample. A separate (including wrapped) validator never gets skipped.
      const joint=jointTrial(recipe.trial,recipe.benchmark);
      const independent=joint?undefined:recipe.trial(program);
      if (!joint&&(!Number.isSafeInteger(independent)||!independent||independent<1)){
        if(admission)admission.failed=true;
        continue;
      }
      const sample=recipe.benchmark(program);
      const trials=independent??sample.checks;
      const record=prior?.get(program);
      const evidence=record?{...record.evidence,test:e.test,preferReuse:e.preferReuse}:e;
      // The model's exam applies to its own steps. A native complement
      // still needs its exact revision, public parameters and full trial.
      const modelKeys=keys.filter(k=>k!==record?.native?.stage);
      if(!modelKeys.length)continue;
      // X13 is a hard gate. A qualified tie or a valid candidate that
      // costs too much at X16 is not evidence of a capability failure.
      if(!valid(sample)||tool.checks!==sample.checks||sample.quality<tool.quality){
        if(admission)admission.failed=true;
        continue;
      }
      if(admission)admission.passed=true;
      const score=utility(tool,sample,modelKeys,evidence,reuse);
      if (score&&Number.isFinite(score.rank)&&score.rank>0)viable.push({program,trials,...score,tool,sample,
        ...(record?.workflow?{workflow:true}:{}),
        ...(record?.native?{native:record.native}:{}),
        evidence:{...evidence,test:{...e.test},votes:{...evidence.votes}}});
    } catch { if(admission)admission.failed=true }
  }
  // A stage that adds no value should not be counted as a model contribution.
  viable.sort((a,b)=>b.rank-a.rank || b.sample.quality-a.sample.quality || a.sample.work-b.sample.work ||
    Object.keys(a.program).length-Object.keys(b.program).length);
  const [best,...alternatives]=viable;
  if (best && alternatives.length) best.alternatives=alternatives;
  return best;
}

function foreground(batch:TrialBatch):Choice|undefined {
  let next=batch.next();
  while(!next.done)next=batch.next();
  return next.value;
}

export function choose(recipe:Checks,raw:Program,enabled:readonly Stage[],
  rejected:ReadonlySet<string>,e:Evidence,admission?:Admission):Choice|undefined {
  if (recipe.toolOnly || refused(raw,rejected)) return;
  const available=activeSteps(recipe).filter(k=>enabled.includes(k) && e.test[k]>0 &&
    raw[k]!==undefined && raw[k]!==null);
  if (!available.length){if(admission)admission.failed=true;return}
  const subsets=available.length===2 ? [available,...available.map(k=>[k])] : [available];
  return foreground(compare(recipe,subsets.map(keys=>Object.fromEntries(keys.map(k=>[k,raw[k]]))),
    rejected,e,false,undefined,admission));
}

export function available(checks:Checks,choice:Choice){
  if(!choice.native)return true;
  const {stage,revision}=choice.native;
  const set=checks.capability;
  return !!set&&set.revision===revision&&set.steps.some(s=>s.stage===stage&&
    signature({[stage]:s.value})===signature({[stage]:choice.program[stage]}));
}

// A candidate mask may narrow active operations, never enable an unrequested step.
export function activeSteps(recipe:Checks) {
  return stages.filter(stage=>(recipe.activeStages??stages).includes(stage)&&
    (recipe.candidateStages??stages).includes(stage));
}

// Use the same tool, eligibility gates and current exam for all versions.
// An endorsement for a delivered version never belongs to a challenger.
function* cachedBatch(recipe:Checks,choices:Choice[],enabled:readonly Stage[],
  rejected:ReadonlySet<string>,preferReuse:boolean,test:Measurement):TrialBatch {
  if (recipe.toolOnly || !choices.length) return;
  const active=activeSteps(recipe);
  const candidates=choices.filter(c=>available(recipe,c)&&stages.every(k=>
    c.program[k]===undefined||(active.includes(k)&&(enabled.includes(k)||c.native?.stage===k))));
  if (!candidates.length) return;
  const records=new Map(candidates.map(c=>[c.program,c]));
  return yield* compare(recipe,[...records.keys()],rejected,{...candidates[0].evidence,test,preferReuse},true,records);
}

export function compareCached(...args:Parameters<typeof cachedBatch>){
  return foreground(cachedBatch(...args));
}

// Exactly the same eligibility, reference and scoring as a foreground check.
// Keep one baseline per batch and let P0/P1 interrupt between synthetic trials.
export async function compareIdle(live:()=>boolean,...args:Parameters<typeof cachedBatch>) {
  const batch=cachedBatch(...args);
  let start=performance.now();
  while(live()){
    const next=batch.next();
    if(next.done)return next.value;
    if(performance.now()-start>=3){
      await new Promise<void>(resume=>setTimeout(resume,0));
      start=performance.now();
    }
  }
}

export function reselect(recipe:Checks,choice:Choice,enabled:readonly Stage[],
  rejected:ReadonlySet<string>,votes:Observation,preferReuse:boolean,test:Measurement):Choice|undefined {
  if (refused(choice.program,rejected) || votes.rejected>votes.accepted) return;
  const incumbent={...choice,evidence:{...choice.evidence,votes}};
  return compareCached(recipe,[incumbent,...(choice.alternatives??[])],enabled,rejected,preferReuse,test);
}

// Keep separately verified fallbacks from both attempts. Limit the pool and
// flatten it so subsequent reviews cannot grow a recursive history.
export function retain(best:Choice,others:Choice[]):Choice {
  const seen=new Set([signature(best.program)]);
  const alternatives:Choice[]=[];
  for(const c of [...(best.alternatives??[]),...others]){
    const key=signature(c.program);
    if(seen.has(key))continue;
    seen.add(key);
    alternatives.push({...c,alternatives:undefined});
    if(alternatives.length===7)break;
  }
  return {...best,alternatives:alternatives.length?alternatives:undefined};
}
