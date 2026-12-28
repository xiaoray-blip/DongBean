import {exam,examSystem,grade,programSystem,readProgram,unmeasured,
  type AdaptiveKind,type Endpoint,type Measurement,type Observation,type PublicRecipe,type Stage,type Suite} from "./assessment";
import {waitUntil} from "../cycle/limits";
import type {Cycle} from "./competition";
import type {Ready} from "./preparation";
import {activeSteps,choose,retain,signature,type Choice} from "./selection";

import {complete} from "./labRoutes";
export type Counter={calls:number;budget:number;avoidedRetry?:boolean};
export type Evaluation={evaluated?:Measurement;expires:number};
export type LocalExam={controller:AbortController;result?:Promise<Measurement>};
export type Candidate={
  rejected:Set<string>;observed:Observation;stable?:Choice;proposing?:Promise<Choice|undefined>;
  candidateId?:string;attempted?:boolean;refresh?:boolean;
  cycle?:Cycle;degraded?:Set<string>;rollback?:boolean;
  baseline?:Pick<Choice,"program"|"native">;history?:Choice;
  ready?:Ready[];goal?:string;proposedFor?:Measurement;
};
type Context={
  kind:AdaptiveKind;suite:Suite;endpoint:Endpoint;cost:Counter;exam?:LocalExam;completion?:number;
  signal:AbortSignal;current:()=>Promise<boolean>;live:()=>boolean;preferReuse:boolean;onRejected?:()=>void;
};

// Enforce the wall budget even for a provider that ignores cancellation.
// No late completion can authorize another call or populate the cache.
export async function bounded<T>(parent:AbortSignal,ms:number,fn:(signal:AbortSignal)=>Promise<T>):Promise<T>{
  return waitUntil(parent,performance.now()+ms,fn);
}

export function opportunity(test:Measurement,endpoint:Endpoint,recipe:PublicRecipe):Stage[]{
  const enabled=activeSteps(recipe);
  const viable=enabled.filter(stage=>test[stage]>0);
  if(!viable.length)return [];
  const full=viable.every(stage=>test[stage]===2);
  // A background cold start costs compute but is not foreground latency.
  // A live request with a partial score cannot spend a second cloud call.
  if(endpoint.source==="cloud"&&(!full||viable.length!==enabled.length||test.ms>7000))return [];
  if(full&&(endpoint.source==="builtin"||test.ms<=2500))return viable;
  return [viable.reduce((a,b)=>test[a]>=test[b]?a:b)];
}

async function invoke(ctx:Context,system:string,user:string){
  const {cost,endpoint}=ctx;
  if(!ctx.live()||cost.calls>=cost.budget)throw Error("预算已用完。");
  const max=endpoint.source==="cloud"?14_000:endpoint.source==="builtin"?90_000:3500;
  cost.calls++;
  return bounded(ctx.signal,max,token=>endpoint.ask(system,user,token));
}

async function assess(ctx:Context):Promise<Measurement>{
  const start=performance.now();
  const elapsed=()=>Math.round(performance.now()-start);
  try{
    const answer=await invoke(ctx,examSystem,exam(ctx.kind,ctx.suite));
    try{return grade(ctx.suite,answer,elapsed())}
    catch{return {prepare:0,finish:0,total:2,ms:elapsed()}}
  }catch{return {...unmeasured(),ms:elapsed()}}
}

// The only provider inputs are fixed tests and public program specifications.
// User inputs, task-specific masks and expected answers stay in the host.
async function propose(ctx:Context,recipe:PublicRecipe,slot:Candidate,test:Measurement,enabled:Stage[]){
  const {cost,endpoint}=ctx;
  let winner:Choice|undefined;
  const admission={failed:false,passed:false};
  const started=performance.now();
  for(let attempt=0;attempt<(endpoint.source==="builtin"?1:2)&&cost.calls<cost.budget;attempt++){
    if(!await ctx.current())return;
    const message=JSON.stringify({version:1,phase:"program",kind:ctx.kind,instructions:recipe.instructions,
      ...(attempt?{retry:"请尝试另一种满足约束且减少工作量的方案，检查顺序和完整性。"}:{})});
    const answer=await invoke(ctx,programSystem,message).catch(()=>undefined);
    if(!ctx.live()||answer===undefined)break;
    try{
      const ranked=choose(recipe,readProgram(answer),enabled,slot.rejected,{
        test,source:endpoint.source,...cost,preferReuse:ctx.preferReuse,
        // A new proposal cannot borrow the installed candidate's track record.
        votes:{accepted:0,rejected:0},generationMs:Math.round(performance.now()-started)
      },admission);
      const [valid,...rest]=ranked?[ranked,...(ranked.alternatives??[])].filter(
        candidate=>!slot.degraded?.has(signature(candidate.program))):[];
      if(valid){
        const option={...valid,alternatives:rest};
        if(!winner)winner=option;
        else{
          const [best,other]=option.rank>winner.rank?[option,winner]:[winner,option];
          winner=retain(best,[other,...(other.alternatives??[])]);
        }
      }
      if(winner&&Object.keys(winner.program).length===enabled.length)break;
      if(winner&&attempt===0&&ctx.completion&&cost.calls<cost.budget&&!slot.baseline){
        const combined=complete(ctx.completion,recipe,winner,enabled,test,ctx.preferReuse,slot.rejected,slot.degraded);
        if(combined){cost.avoidedRetry=true;return combined}
      }
    }catch{admission.failed=true}
  }
  // X14 requires an actual answer and an unsuccessful check. A transport
  // failure, a withdrawn recipe or an earlier user's veto is not a test.
  if(admission.failed&&!admission.passed&&!winner&&ctx.live())ctx.onRejected?.();
  return winner;
}

export async function explore(ctx:Context,recipe:PublicRecipe,evaluation:Evaluation,slot:Candidate){
  if(!evaluation.evaluated){
    const {exam}=ctx;
    // A shared local challenge has its own lifetime. Each caller can stop
    // waiting immediately, even if the provider ignores its abort signal.
    const result=exam?await bounded(ctx.signal,3500,()=>
      exam.result??=assess({...ctx,signal:exam.controller.signal})).catch(()=>undefined):await assess(ctx);
    if(!result||!await ctx.current()||!ctx.live())return;
    evaluation.evaluated=result;
    // Failed transport and preemption are not evidence about the model.
    if(!result.total)evaluation.expires=Date.now()+15_000;
  }
  const test=evaluation.evaluated;
  const enabled=opportunity(test,ctx.endpoint,recipe);
  if(!enabled.length)return;
  const pending=slot.proposing=propose(ctx,recipe,slot,test,enabled);
  try{return await pending}
  finally{if(pending===slot.proposing)delete slot.proposing}
}
