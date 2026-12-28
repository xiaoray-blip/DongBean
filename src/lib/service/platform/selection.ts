import {confirmedCall} from "../cycle/commit";
import {WaitExpired} from "../cycle/limits";
import {preference} from "../cycle/decision";
import {readyChoices} from "../cycle/choices";
import {budgetFor} from "../cycle/scheduler";
import type {Design} from "./contract";
import {admitRepair,inspectColumns,rehearse,untested,type Trial} from "./decisionTrial";
import type {DecisionPreference} from "./decisionPreference";
import {takeContinuation} from "./comparison";
import {pureImplementation} from "./registry";
import {definition,display,supported,type Catalog} from "./schema";

type Values={quality:number;time:number;preference:number;effort:number;cost:number;continuity:number};
type Evidence={values:Values;firstWork:number;finishWork:number;manual:number;approvals:number;
  reusable:number;retained:number;trial:Trial};
type Gap="ambiguous"|"connection"|"column"|"capability"|"intent"|"draft"|"deadline";
export type Selection={
  source:"declared"|"model"|"rules"|"clarify";
  reason:"fixed"|"only"|"contract"|"value"|"deadline"|"missing"|"agreed"|"preparing"|"immediate"|"cost";
  wait?:{cost:number;gain:number};
  eligible:number;weights:Values;firstMs:number;finishMs:number;elapsedMs:number;
  withinFirst:boolean;withinFinish:boolean;confirmationMs?:number;
  depth:"reuse"|"light"|"compare"|"deep";
  evidence?:{rules?:Evidence;model?:Evidence};
  gap?:Gap;repaired?:boolean;
};
export type DraftProvider=(signal:AbortSignal,hint?:{sequence:number;prepare:boolean},confirming?:()=>()=>void)=>Promise<unknown>;
type Decision={design?:Design;selection:Selection;clarify?:string};
const corrections=new WeakSet<Decision>();
// Only a decision made here, after the independent recheck, can supply
// the single correction category. The public selection flag is descriptive.
export const takeVerifiedCorrection=(decision:Decision)=>corrections.delete(decision);

// Intern expressions rather than expanding a shared dependency tree. IDs
// can change but fields, port order, column bindings and view types cannot.
function describePair(base:Design,next:Design){
  const nodes=new Map<string,number>();
  function describe(d:Design){
    const keys=new Map<string,number>();
    const node=(id:string,value:unknown[])=>{
      const token=JSON.stringify(value);
      if(!nodes.has(token))nodes.set(token,nodes.size);
      keys.set(id,nodes.get(token)!);
      return keys.get(id)!;
    };
    const fields=d.fields.map((f,i)=>node(f.id,["field",i,f.label,f.type,f.required,f.options]));
    const steps=d.steps.map(s=>node(s.id,["step",s.op,s.columns,s.from.map(k=>keys.get(k))]));
    const views=d.views.map(v=>node(v.id,["view",v.type,keys.get(v.from)]));
    return {fields,steps,views};
  }
  return [describe(base),describe(next)] as const;
}
function preserves(base:Design,next:Design){
  if(!!base.repeat!==!!next.repeat||base.fields.length!==next.fields.length)return false;
  const [a,b]=describePair(base,next);
  function ordered(required:number[],available:number[]){
    let i=0;
    for(const item of available)if(item===required[i])i++;
    return i===required.length;
  }
  return ordered(a.fields,b.fields)&&ordered(a.steps,b.steps)&&ordered(a.views,b.views);
}

function qualify(raw:unknown,catalog:Catalog,base?:Design){
  try{
    const d=definition(raw as Design,catalog,1);
    if(d.steps.some(s=>catalog.get(s.op)?.capability.permission!=="local"))return;
    if(base&&!preserves(base,d))return;
    return d;
  }catch{return}
}

// Work units are input reads, bindings and operations, not predicted ms.
// Reuse requires a pure dependency chain. Retention compares the actual
// expressions and bindings instead of just a repeated operation name.
function attributes(d:Design,catalog:Catalog,prior:Design|undefined,requested:boolean,trial:Trial,
  fast:boolean,guided:boolean,history?:DecisionPreference,confirmed=false):Evidence{
  let retained=0,keptNames=false;
  if(prior){
    const [before,now]=describePair(prior,d),remaining=now.steps.slice();
    // Only the previously used, still visible path earns this single
    // point. New steps may have new names. Labels alone never suffice.
    keptNames=confirmed&&!!d.repeat===!!prior.repeat&&before.views.length>0&&
      before.steps.every((key,i)=>now.steps[i]===key&&prior.steps[i].label===d.steps[i].label)&&
      before.views.every((key,i)=>now.views[i]===key&&prior.views[i].label===d.views[i].label);
    for(const node of before.steps){
      const position=remaining.indexOf(node);
      if(position>=0){retained++;remaining.splice(position,1)}
    }
  }
  let finishWork=0,firstWork=0,approvals=0,aligned=0,exposed=0;
  const reusableSteps=new Set<string>(),fields=new Set(d.fields.map(f=>f.id));
  for(const step of d.steps){
    const a=catalog.get(step.op)!,cap=a.capability;
    finishWork+=1+step.from.length+(step.columns?.length??0);
    if(cap.permission!=="local")approvals++;
    if(!d.repeat&&pureImplementation(a)&&step.from.every(id=>fields.has(id)||reusableSteps.has(id)))
      reusableSteps.add(step.id);
    const shown=d.views.filter(v=>v.from===step.id);
    if(shown.length){
      firstWork||=finishWork;
      exposed++;
      aligned+=shown.filter(v=>v.type===display(cap.output)||v.type==="text"||v.type==="list").length;
    }
  }
  const reusable=reusableSteps.size;
  const manual=d.fields.length+d.fields.filter(f=>f.required).length+approvals;
  const primary=d.steps[0],known=catalog.get(primary.op)!.capability.label;
  const familiar=history==="familiar"&&primary.label===known&&
    d.views.filter(view=>view.from===primary.id).every(view=>view.label===known);
  const quiet=history==="minimize"&&!requested;
  return {firstWork,finishWork,manual,approvals,reusable,retained,trial,values:{
    quality:Math.round(100*aligned/d.views.length)+Number(trial.state==="checked"),
    time:-(firstWork*(fast?2:1)+finishWork),
    preference:Number(requested)+Number(guided&&exposed===d.steps.length)+2*Number(familiar||quiet),
    effort:-(manual+d.views.length),
    cost:-(finishWork+approvals*2+d.steps.length-reusable),
    continuity:retained+reusable+Number(d.repeat===true)+Number(keptNames)
  }};
}
function advantage(a:Values,b:Values,w:Values){
  return (Object.keys(w) as (keyof Values)[]).reduce((sum,k)=>sum+w[k]*Math.sign(a[k]-b[k]),0);
}

// Selection is a user-visible result. Charge the final profile read and
// response construction to the original request, including native waiting.
export function selectionTime(start:number,firstMs:number,finishMs:number){
  const elapsed=Math.max(0,performance.now()-start);
  return {elapsedMs:Math.round(elapsed),withinFirst:elapsed<=firstMs,withinFinish:elapsed<=finishMs};
}

type Demand={start:number;load:number;goal:string;propose?:DraftProvider};
export function acceptsPreference(goal:string){
  const pace=preference(goal);
  return pace!=="now"&&pace!=="quick"&&!/教我|跟着学|一步步|带我|(?:用|请|让)(?:本机|内置)模型/.test(goal);
}
export function designBudget(base:Design|undefined,input:Demand){
  const pace=preference(input.goal),fast=pace==="quick"||pace==="now";
  // An immediate local design returns before proposal. A checked model
  // option cannot reserve twelve steps for a call that will never be made.
  const canPropose=!!input.propose&&!(base&&pace==="now");
  return budgetFor({steps:canPropose?12:base?.steps.length??1,ready:false,
    urgent:fast,thorough:pace==="thorough"||!!input.propose&&!fast,start:input.start,load:input.load});
}
export async function selectDesign(base:Design|undefined,prior:Design|undefined,catalog:Catalog,
  input:Demand&{explicit:boolean;signal:AbortSignal;history?:DecisionPreference;historyLive?:()=>boolean;
    guard?:()=>void;gap?:"ambiguous"|"connection";handoff?:boolean}):Promise<Decision>{
  const pace=preference(input.goal);
  const fast=pace==="quick"||pace==="now",thorough=pace==="thorough";
  const guided=/教我|跟着学|一步步|带我/.test(input.goal);
  const reuse=/反复使用|长期使用|保留原|复用|沿用/.test(input.goal);
  let history=base&&!input.explicit&&acceptsPreference(input.goal)?input.history:undefined;
  let continued=base&&prior&&!input.explicit&&acceptsPreference(input.goal)?takeContinuation(base,prior):undefined;
  const complex=()=>!base||base.steps.length>=5||thorough||history==="recheck"||base.steps.some(s=>!!s.columns?.length);
  const priorities=()=>({quality:thorough||history==="recheck"?8:5,time:fast?6:thorough?2:3,preference:guided?4:2,
    effort:guided?1:history==="minimize"?5:3,cost:input.load>=0.55?5:2,continuity:prior||reuse||history==="familiar"?4:1});
  let weights=priorities();
  // A requested draft is a separate turn from executing the resulting
  // design. The original entry time includes context and catalog reads.
  const budget=designBudget(base,input);
  const seed=base;
  const sequence=!!seed&&!prior&&!thorough&&!seed.repeat&&seed.fields.length===1&&
    seed.steps.length>0&&seed.steps.length<=3&&seed.steps.every((step,i)=>
      step.op.startsWith("local.")&&!step.columns?.length&&step.from.length===1&&
      step.from[0]===(i?seed.steps[i-1].id:seed.fields[0].id)&&
      catalog.get(step.op)?.capability.permission==="local");
  // Keep the complete local design within T6 even for a long chain.
  // Only an explicit quality-first request or a missing baseline may
  // spend T7 on a provider. Leave room for the last check and the reply.
  const limited=!!base&&!thorough;
  const reserve=Math.min(16,Math.floor((budget.firstBy-budget.start)/8));
  const hardBy=budget.finishBy-reserve;
  let optionalBy=limited?budget.firstBy-reserve:hardBy;
  let confirmationMs=0;
  const atLimit=()=>performance.now()>=optionalBy;
  const evidence:NonNullable<Selection["evidence"]>={};
  const ensure=()=>{
    input.signal.throwIfAborted();input.guard?.();
    // A sibling task can pause and resume this domain while the model is
    // preparing its proposal. Drop both the weights and the earlier score.
    const revoked=(history||continued)&&input.historyLive?.()===false;
    if(revoked||continued&&!continued()){
      if(revoked)history=undefined;
      continued=undefined;
      weights=priorities();
      if(base&&evidence.rules)evidence.rules=attributes(base,catalog,prior,false,evidence.rules.trial,fast,guided,history);
    }
  };
  let gap:Gap|undefined=input.gap,repaired=false;
  let wait:Selection["wait"];
  const result=(design:Design|undefined,source:Selection["source"],reason:Selection["reason"],
    eligible:number):Decision=>{
    const explored=!!(evidence.rules?.trial.attempts||evidence.model?.trial.attempts);
    const decision:Decision={design,selection:{source,reason,eligible,weights,
      ...(wait?{wait}:{}),
      ...(gap?{gap}:{}),...(repaired?{repaired}:{}),
      ...(evidence.rules||evidence.model?{evidence}:{}),
      firstMs:Math.round(budget.firstBy-budget.start),finishMs:Math.round(budget.finishBy-budget.start),
      ...selectionTime(budget.start,budget.firstBy-budget.start,budget.finishBy-budget.start),
      ...(confirmationMs?{confirmationMs:Math.round(confirmationMs)}:{}),
      depth:input.explicit?"reuse":explored?"deep":eligible>1?"compare":"light"}};
    if(design&&repaired&&evidence.rules?.trial.state==="checked")corrections.add(decision);
    return decision;
  };
  const fallback=(reason:Selection["reason"])=>result(base,base?"rules":"clarify",reason,Number(!!base));
  ensure();
  if(input.explicit)return result(base,"declared","fixed",1);
  if(input.gap||!base&&(input.handoff||prior)){
    gap??=input.handoff?"capability":"intent";
    return result(undefined,"clarify","missing",0);
  }
  if(!base)gap="intent";
  const trial=(d:Design,by:number)=>rehearse(d,catalog,{
    signal:input.signal,guard:input.guard,by:Math.min(by,performance.now()+(input.load>=0.55?8:24))
  });
  if(base){
    const inspection=inspectColumns(base,prior);
    if(!inspection.design||inspection.changed){
      gap="column";
      const decline=(expired:boolean):Decision=>({
        ...result(undefined,"clarify",expired?"deadline":"missing",0),
        clarify:expired?"本次时间内未能复核列名，请确认上一步输出的列名。":
          "无法从上一步的表格唯一确定列名。请确认分组、汇总或排序使用的列名。"
      });
      if(!inspection.design||pace==="now"||atLimit())return decline(atLimit());
      const candidate=definition(inspection.design,catalog,base.version);
      const checked=await trial(candidate,optionalBy);
      ensure();
      if(atLimit()||checked.state==="deadline")return decline(true);
      const fixed=admitRepair(candidate,catalog,checked);
      if(!fixed||atLimit())return decline(atLimit());
      checked.changed=inspection.changed;
      base=fixed;
      repaired=true;
      evidence.rules=attributes(base,catalog,prior,false,checked,fast,guided,history,!!continued);
    }else{
      const checked=complex()&&pace!=="now"&&!atLimit()?await trial(base,budget.firstBy):untested();
      ensure();
      evidence.rules=attributes(base,catalog,prior,false,checked,fast,guided,history,!!continued);
    }
  }
  if(pace==="now"&&base)return fallback("immediate");
  if(!input.propose)return fallback(base?"only":"missing");
  if(atLimit())return fallback("deadline");
  // D11. A constrained sequence can confirm an existing plan but cannot
  // change its structure. Compare that opportunity with the actual share
  // already spent and the pressure on the machine. Scores are policy units,
  // not milliseconds or probabilities. Never decide permission by score.
  if(base&&!thorough&&history!=="recheck"&&!/(?:用|请|让)(?:本机|内置)模型/.test(input.goal)){
    const spent=Math.max(0,performance.now()-budget.start)/Math.max(1,optionalBy-budget.start);
    const pressure=Number.isFinite(input.load)?Math.max(0,Math.min(1,input.load)):0;
    const cost=weights.time*spent+weights.cost*pressure;
    const gain=weights.preference+(sequence?0:weights.quality);
    wait={cost:Math.round(cost*100),gain:gain*100};
    if(wait.cost>=wait.gain)return fallback("cost");
  }
  // Bound optional inference independently of the native consent dialog.
  // One trusted dialog may consume part of the remaining total budget.
  // Its time is still charged to elapsedMs and never moves finishBy.
  const provider=input.propose;
  let expired=false;
  const draft=await confirmedCall(input.signal,optionalBy,ensure,
    (token,confirming)=>provider(token,sequence&&base?{sequence:base.steps.length,prepare:input.load<0.8}:undefined,confirming),
    ms=>{
      confirmationMs+=ms;
      optionalBy=Math.min(hardBy,optionalBy+ms);
    },hardBy).catch(error=>{
      expired=error instanceof WaitExpired;
      return undefined;
    });
  ensure();
  if(expired||atLimit())return fallback("deadline");
  if(sequence&&draft===Symbol.for("dongbean.preparingBase"))return fallback("preparing");
  if(sequence&&base&&Array.isArray(draft)){
    // A constrained sequence can corroborate the local structure only. Never
    // expand a model-provided operation into a different callable capability.
    if(draft.length!==base.steps.length||base.steps.some((s,i)=>draft[i]!==s.op))return fallback("contract");
    return result(base,"rules","agreed",1);
  }
  const model=qualify(draft,catalog,base??prior);
  // The proposal must deliver the whole goal without adding work. Do not
  // rehearse or score a structurally valid, unrequested extra operation.
  if(!model||base&&(model.steps.length!==base.steps.length||model.views.length!==base.views.length)||
     !inspectColumns(model,prior,false).design){
    if(!base&&draft)gap="draft";
    return fallback(draft?"contract":"missing");
  }
  const checked=complex()?await trial(model,optionalBy):untested();
  ensure();
  if(atLimit())return fallback("deadline");
  evidence.model=attributes(model,catalog,prior,true,checked,fast,guided,history,!!continued);
  if(!base){gap=undefined;return result(model,"model","only",1)}
  const choices=readyChoices([
    {source:"rules" as const,design:base,score:evidence.rules!.values},
    {source:"model" as const,design:model,score:evidence.model.values}
  ],x=>JSON.stringify([x.source,x.design]),x=>x.design.steps.every(s=>supported(catalog.get(s.op))),
    (a,b)=>advantage(b.score,a.score,weights));
  if(atLimit())return fallback("deadline");
  const winner=choices.take();
  if(!winner){gap="capability";return result(undefined,"clarify","missing",0)}
  return result(winner.design,winner.source,"value",choices.size);
}
