import type {CycleReceipt,Design,Request,Step} from "../platform/contract";
import {display,type Catalog} from "../platform/schema";
import {trustedStep} from "./delivery";
import {readyChoices} from "./choices";

export type TimingPolicy={fast:boolean;depth:CycleReceipt["depth"]};
type Route={design:Design;schedule:"declared"|"branch";compared:number;early:boolean};

// Only the order of independent pure steps can change. All routes have the
// same output contract and the same set of operations. Neither a host action
// nor a substitute for a user-selected implementation is a candidate.
export function route(design:Design,req:Request,catalog:Catalog,source:Record<string,string>,
  hits:ReadonlySet<string>,policy:TimingPolicy,within:()=>boolean):Route{
  const fixed:Route={design,schedule:"declared",compared:1,early:false};
  if(req.event!=="run"||req.version!==design.version||req.allowPartial!==true||!req.progressId||
     req.private||req.quiet||design.repeat||design.steps.length<2||policy.depth==="reuse"||
     !within()||!design.steps.every(step=>trustedStep(step,catalog.get(step.op))))return fixed;

  // A leaf can be delivered without exposing a dependency of unfinished work.
  // Do not promise a conversion that requires inspecting an unknown result.
  const used=new Set(design.steps.flatMap(step=>step.from));
  const targets=design.steps.filter(step=>{
    if(used.has(step.id))return false;
    const type=display(catalog.get(step.op)!.capability.output);
    const views=design.views.filter(v=>v.from===step.id);
    return views.length>0&&views.every(v=>v.type==="text"||v.type==="list"||v.type===type);
  });
  if(targets.length<2)return fixed;
  const cost=(step:Step)=>hits.has(step.id)?0:
    1+Math.floor(step.from.reduce((total,id)=>total+(source[id]?.length??0),0)/6000);
  const work=(steps:Step[])=>steps.reduce((sum,step)=>sum+cost(step),0);
  const prefix=design.steps.slice(0,design.steps.indexOf(targets[0])+1);
  const candidates=[{design,cost:work(prefix)}];
  const seen=new Set([JSON.stringify(design.steps.map(s=>s.id))]);
  const cap=policy.depth==="deep"?12:policy.depth==="compare"?5:2;
  // The original topological order is the tie-break. Cost is a proxy for
  // work to first useful output, never a prediction in milliseconds.
  for(const leaf of targets){
    if(candidates.length>=cap||candidates.at(-1)!.cost===0||!within())break;
    const path=new Set([leaf.id]);
    for(let i=design.steps.length-1;i>=0;i--){
      const step=design.steps[i];
      if(path.has(step.id))for(const dep of step.from)path.add(dep);
    }
    const first=design.steps.filter(step=>path.has(step.id));
    const steps=first.concat(design.steps.filter(step=>!path.has(step.id)));
    const key=JSON.stringify(steps.map(s=>s.id));
    if(seen.has(key))continue;
    seen.add(key);
    candidates.push({design:{...design,steps},cost:work(first)});
  }
  if(!within())return fixed;
  const choices=readyChoices(candidates,x=>JSON.stringify(x.design.steps.map(s=>s.id)),
    x=>x.design.version===req.version&&x.design.steps.every(s=>trustedStep(s,catalog.get(s.op))),
    (a,b)=>a.cost-b.cost);
  const winner=choices.take();
  if(!winner||!within())return fixed;
  return {design:winner.design,schedule:winner.design===design?"declared":"branch",
    compared:choices.size,early:policy.fast||winner.cost===0};
}
