import type {Area} from "./lab/trials";
import type {Design} from "../platform/contract";
import {supported,type Catalog} from "../platform/schema";
import {projectTiming} from "../adaptive/latency";

// LIB, PREF and READY share a scoped, read-only description. Cache entries,
// grants, prompt material and callable handles never pass this boundary.
// Rebuild the view from the live catalog for each decision, never read the
// last displayed receipt as a substitute for an implementation check.
export type Label="opportunity"|"rejected";
export type RouteState=Readonly<{scope?:"scene";label?:Label;release:number;
  preferred:"model"|"hybrid"|"tool";ready:boolean;timing?:"limited"}>;
export type Methods=Readonly<{revisions:Readonly<Partial<Record<Area,number>>>}>;
export type LiveRoute=Label|RouteState|undefined;

export function strategy(value:LiveRoute):Label|undefined {
  const label=typeof value==="object"?value?.label:value;
  if(label==="opportunity"||label==="rejected")return label;
}

function route(row:LiveRoute,design:Design):RouteState|undefined{
  if(!row||typeof row!=="object"||!Number.isSafeInteger(row.release)||row.release<1||
     !["model","hybrid","tool"].includes(row.preferred)||typeof row.ready!=="boolean")return;
  const label=strategy(row);
  return projectTiming(row,Object.freeze({...(row.scope==="scene"?{scope:"scene" as const}:{}),...(label?{label}:{}),
    release:row.release,preferred:row.preferred,ready:row.ready}),design);
}

function directions(study?:Methods):Methods|undefined{
  if(!study)return;
  const revisions:Partial<Record<Area,number>>={};
  for(let n=1;n<=9;n++){
    const area=("RE"+n) as Area;
    const revision=study.revisions[area];
    if(revision&&Number.isSafeInteger(revision)&&revision>0)revisions[area]=revision;
  }
  if(Object.keys(revisions).length)return Object.freeze({revisions:Object.freeze(revisions)});
}

export function serviceInventory(design:Design,catalog:Catalog,matched:number,
  ports:boolean,hint?:LiveRoute,releases?:Methods){
  let local=0,host=0;
  for(const adapter of catalog.values())if(supported(adapter)){
    if(adapter.capability.permission==="local")local++;
    else host++;
  }
  const model=route(hint,design),study=directions(releases);
  // Only a complete, same-task set of local adapters can use the admitted
  // pressure estimator as a preparation hint. It is not a result cache hit.
  const costPrepared=!!study?.revisions.RE2&&design.steps.every(step=>{
    const a=catalog.get(step.op);
    return supported(a)&&a.capability.permission==="local";
  });
  return Object.freeze({version:design.version,available:local+host,local,host,
    matched,ports,costPrepared,...(model?{model}:{}),...(study?{study}:{})});
}
export type Inventory=ReturnType<typeof serviceInventory>;

// P0 receives two facts once, attached to the authorized StudyContext by
// object identity. Serialization, a copied context, or a second read cannot
// enroll a release or transfer a vote. The lab still validates DATA first.
const reads=new WeakMap<object,Readonly<{route:boolean;method:boolean}>>();
export function bindSystemView(context:object,view:Inventory){
  reads.set(context,Object.freeze({route:view.model?.ready===true&&view.model.label!=="rejected",
    method:!!view.study}));
}
export function takeSystemView(context:object){
  const view=reads.get(context);
  reads.delete(context);
  return view;
}
