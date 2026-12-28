import type {Host} from "../access";
import type {AdaptiveKind} from "../adaptive/assessment";
import type {StudyContext} from "../cycle/lab/lessons";
import {bindObservation} from "../cycle/lab/observation";
import type {Aggregate} from "../cycle/research/filter";
import {classify} from "../cycle/research/filter";
import {bindSystemView,serviceInventory,strategy,type Methods,type LiveRoute} from "../cycle/library";
import {check} from "../protocol";
import type {Capability,CycleReceipt,Design} from "./contract";
import {record,researchAllowed,type Signal} from "./improve";
import {definition,type Catalog} from "./schema";

type Observation=LiveRoute|Promise<LiveRoute>;
export type Benchmark=(kind:AdaptiveKind,host:Host,signal:AbortSignal,until:number)=>Observation;

// Use only published scenarios whose public test actually exercises this
// transformation. A hint may increase optional comparison, never permission.
export function benchmarkFor<T>(d:Design,read:(kind:AdaptiveKind)=>T){
  if(d.steps.every(s=>/^local\.(?:trim|compact|split|sort|unique|number)$/.test(s.op)))return read("create");
  if(d.steps.every(s=>s.op==="local.claims"))return read("study");
}

export function otherDomains(d:Design,catalog:Catalog,primary:string){
  const list=new Map<string,Capability>();
  for(const step of d.steps){
    const cap=catalog.get(step.op)?.capability;
    if(cap&&cap.domain!==primary)list.set(cap.domain,cap);
  }
  return list.values();
}
export async function qualifyStudy(host:Host,design:Design,inventory:()=>Promise<Catalog>,
  receipt:CycleReceipt,load:()=>number,read:(kind:AdaptiveKind)=>Observation,confirmed:()=>void,
  methods?:(policy:Signal|undefined)=>Methods|undefined){
  const catalog=await inventory();
  confirmed();
  const d=definition(design,catalog,design.version);
  const primary=catalog.get(d.steps[0].op)!.capability;
  const profile=await record(host,primary,"read");
  confirmed();
  const sample:Aggregate|undefined=researchAllowed(profile)?profile.researchSample:undefined;
  const topic=sample&&classify(sample)?.goal;
  const e=receipt.evaluation;
  check(sample&&topic&&e&&receipt.version===d.version&&e.feedback==="pending","没有合格的研究证据。");
  for(const cap of otherDomains(d,catalog,primary.domain)){
    const policy=await record(host,cap,"read");
    confirmed();
    check(researchAllowed(policy),"研究授权已变化。");
  }
  // Never pass the receipt itself, the inventory or a capability name into
  // the lab. The caller checks the host epoch again after this await.
  const route=await benchmarkFor(d,read);
  confirmed();
  const overview=serviceInventory(d,catalog,0,false,route,methods?.(profile));
  const competition=strategy(route);
  const context:StudyContext={sample,version:d.version,goalVersion:e.goalVersion,origin:e.origin,
    execution:e.execution,expectedViews:e.expectedViews,deliveredViews:e.deliveredViews,
    elapsedMs:receipt.elapsedMs,firstMs:receipt.firstMs,finishMs:receipt.finishMs,
    ...(receipt.firstResultMs===undefined?{}:{firstResultMs:receipt.firstResultMs,
      firstWithinBudget:receipt.firstWithinBudget,finishWithinBudget:receipt.finishWithinBudget}),
    available:overview.available,load:load(),
    ...(competition?{competition}:{})};
  bindSystemView(context,overview);
  bindObservation(context,d,receipt);
  return {topic,context};
}

// A new run can consider a local study only under the original consent
// window. An optimization never prompts or borrows execution authority.
export async function inspectStudy<T>(host:Host,design:Design,catalog:Catalog,
  checkLive:()=>void,describe:(profile:Signal)=>T|undefined,
  checked?:ReadonlyMap<string,Signal|undefined>){
  const primary=catalog.get(design.steps[0].op)?.capability;
  if(!primary)return;
  checkLive();
  // Reuse this turn's policy observations. A second read must not be
  // allowed to replace a refusal or drift in the first one.
  const profile=checked?checked.get(primary.domain):await record(host,primary,"read");
  checkLive();
  if(!researchAllowed(profile))return;
  for(const cap of otherDomains(design,catalog,primary.domain)){
    const policy=checked?checked.get(cap.domain):await record(host,cap,"read");
    checkLive();
    if(!researchAllowed(policy))return;
  }
  return describe(profile);
}
