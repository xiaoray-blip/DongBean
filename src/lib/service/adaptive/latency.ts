import type {Measurement,Program,PublicRecipe} from "./assessment";
import {interval} from "./competition";
import {supported} from "./labRoutes";
import type {Candidate} from "./proposal";
import type {Design} from "../platform/contract";
import {decodeRecipe} from "../listTool";

// No caller, runner, artifact, task material or input-derived fingerprint.
// The slot and its live assessment already bind the actual channel identity.
type Path={exam:Measurement;program:Program;scope:string;compiler?:symbol;prepared:boolean;packAt?:number};
type Signal={active:boolean;until:number;expires:number};
type Sample=Path&{last:number;shorter?:number;signal:Signal;mask?:number};
const observations=new WeakMap<Candidate,Sample>();
const compilers=new WeakMap<NonNullable<PublicRecipe["compile"]>,symbol>();
const hints=new WeakMap<object,{mask:number;signal:Signal}>();

export function executionPath(exam:Measurement,program:Program,scope:string,
  compile:PublicRecipe["compile"],prepared:boolean,packAt?:number):Path{
  let compiler: symbol|undefined;
  if(compile){
    compiler=compilers.get(compile)??Symbol();
    compilers.set(compile,compiler);
  }
  return {exam,program,scope,compiler,prepared,packAt};
}

export function clearTiming(slot:Candidate){
  const prior=observations.get(slot);
  if(prior)prior.signal.active=false;
  observations.delete(slot);
}
function active(signal:Signal){
  return signal.active&&performance.now()<signal.until&&Date.now()<signal.expires;
}
function current(slot:Candidate,exam:Measurement,path?:Path){
  const row=observations.get(slot);
  if(!row)return;
  if(row.program===slot.stable?.program&&slot.candidateId&&slot.cycle?.exam===exam&&
     !slot.cycle.losses&&!slot.rollback&&!slot.refresh&&row.exam===exam&&active(row.signal)&&
     (!path||row.program===path.program&&row.scope===path.scope&&row.compiler===path.compiler&&
       row.prepared===path.prepared&&row.packAt===path.packAt))return row;
  clearTiming(slot);
}

// A cold run, an inference, a retry, an expired assessment and an explicit
// request to keep a route cannot establish an observation here.
export function observeTiming(slot:Candidate,path:Path,task:PublicRecipe,elapsed:number,expires:number){
  const previous=current(slot,path.exam,path);
  clearTiming(slot);
  if(!Number.isFinite(elapsed)||elapsed<=0||expires<=Date.now())return;
  const match=task.capability?.revision===supported&&/^create-v2-([1-9][0-9]?)$/.exec(task.key);
  const mask=match?Number(match[1]):undefined;
  const shorter=previous?Math.min(previous.last,elapsed):undefined;
  // Repeated deferrals do not refresh the observation or the assessment.
  observations.set(slot,{...path,mask,last:elapsed,shorter,
    signal:{active:true,until:Math.min(previous?.signal.until??Infinity,performance.now()+interval),
      expires:Math.min(previous?.signal.expires??Infinity,expires,Date.now()+interval)}});
}

export function deferForTime(slot:Candidate,path:Path,remaining:number){
  const row=current(slot,path.exam,path);
  return row?.shorter!==undefined&&remaining<=row.shorter;
}

// A newly prepared incumbent may use a different compiler or pack policy.
// A completed P4 comparison cannot keep a latency hint for the old runner.
export function preparedPath(slot:Candidate,exam:Measurement,prepared:boolean,packAt?:number){
  const row=current(slot,exam);
  if(row&&(row.prepared!==prepared||row.packAt!==packAt))clearTiming(slot);
}

export function timingHint(slot:Candidate,exam:Measurement){
  const row=current(slot,exam);
  if(row?.shorter!==undefined&&row.mask)return row.signal;
}
export function bindTiming(target:object,slot:Candidate,exam:Measurement){
  const row=current(slot,exam);
  if(row?.shorter!==undefined&&row.mask)hints.set(target,{mask:row.mask,signal:row.signal});
}

// The platform shares the public list rules only. Match their complete
// ordered linear graph. A released label, copied receipt or reused field
// cannot supply this internal observation. It never authorizes execution.
export function projectTiming<T extends {ready:boolean}>(source:object,model:T,design:Design):T&{timing?:"limited"}{
  const hint=hints.get(source);
  if(!hint||!active(hint.signal)||design.repeat||design.fields.length!==1)return model;
  const rules=decodeRecipe(hint.mask);
  if(!rules||rules.length!==design.steps.length||!design.steps.every((step,i)=>
    step.op==="local."+rules[i]&&!step.columns?.length&&step.from.length===1&&
    step.from[0]===(i?design.steps[i-1].id:design.fields[0].id)))return model;
  const result=Object.freeze({...model,timing:"limited" as const,ready:false});
  hints.set(result,hint);
  return result;
}
