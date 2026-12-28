import type {ServiceScheduler} from "../cycle/scheduler";
import {limits,registeredWorkflow,type AdmittedRecipe} from "../cycle/research/workflow";
import type {Design,Step,View} from "../platform/contract";
import type {Improvement} from "../platform/improve";
import {localTransforms,pureImplementation} from "../platform/registry";
import {definition,type Catalog} from "../platform/schema";

type Plan=NonNullable<ReturnType<typeof registeredWorkflow>>;
type Proof={recipe:AdmittedRecipe;plan:Plan;version:number;source:string};
type Prepared=Proof&{steps:Step[];view:View;expires:number};

// The only operation names here come from a sealed research program.
// Build once per session revision, using public labels from bundled code.
// No inputs, task labels, live catalog, proposal, or executable enter P3.
let bundled:Catalog|undefined;
// A local trim can supply an already normalized list either by itself or
// directly after splitting the same input. No branches or extra producers.
export function workflowSource(d:Design){
  if(d.repeat)return;
  const [first,last]=d.steps;
  if(d.steps.length===1&&(first.op===limits.source||first.op==="local.trim"))return first;
  if(d.steps.length===2&&first.op===limits.source&&last.op==="local.trim"&&
    last.from.length===1&&last.from[0]===first.id)return last;
}
function assemble(proof:Proof,valid:()=>boolean){
  const catalog=bundled??=localTransforms();
  const key=()=>"n"+crypto.randomUUID().replaceAll("-","").slice(0,12);
  const steps:Step[]=[];
  let input="source";
  for(const op of proof.plan.program){
    const id="local."+op,adapter=catalog.get(id);
    if(!adapter||!pureImplementation(adapter)||!valid())return;
    const step={id:key(),op:id,label:adapter.capability.label,from:[input]};
    input=step.id;
    steps.push(step);
  }
  if(!valid())return;
  const label=steps.map(x=>x.label).join(" → ");
  const view:View={id:key(),from:input,label,type:"list"};
  const skeleton=definition({version:1,title:"清单",summary:label,
    fields:[{id:"material",label:"材料",type:"textarea",required:true}],
    steps:[{id:"source",label:"原步骤",op:proof.source,from:["material"]},...steps],
    views:[{id:"original",label:"原清单",type:"list",from:"source"},view]},catalog,1);
  return {steps:skeleton.steps.slice(1),view:skeleton.views[1]};
}

export class WorkflowPreparation {
  private key:string;
  private pending?:Proof;
  private ready?:Prepared;
  constructor(private scheduler:ServiceScheduler,taskId:string,private current:()=>AdmittedRecipe|undefined){
    this.key="module:"+taskId;
  }
  interrupt(){
    if(!this.pending)return;
    this.pending=undefined;
    this.scheduler.cancel(this.key);
  }
  reset(){this.interrupt();this.ready=undefined}

  // Called only after the foreground has selected its final offer. Project
  // its identity here, outside the lexical scope of the scheduled closure.
  stage(offer:Improvement|undefined,d:Design,signal:AbortSignal,restricted:()=>boolean,
    foreground:(()=>boolean)|undefined,finishBy:number){
    const recipe=offer?.recipe,source=recipe&&workflowSource(d)?.op;
    if(!recipe||!offer.parts||offer.tool||!foreground||signal.aborted||!source||
       recipe!==this.current())return this.reset();
    const plan=registeredWorkflow(recipe,offer.parts.map(x=>x.id),source);
    if(!plan)return this.reset();
    if(this.ready?.recipe===recipe&&this.ready.plan===plan&&this.ready.version===d.version&&
      performance.now()<this.ready.expires)return;
    this.reset();
    const until=Math.min(finishBy,performance.now()+180);
    if(performance.now()<until)this.schedule({recipe,plan,version:d.version,source},signal,restricted,foreground,until);
  }

  private schedule(proof:Proof,owner:AbortSignal,restricted:()=>boolean,foreground:()=>boolean,until:number){
    this.pending=proof;
    const clear=()=>{if(this.pending===proof)this.pending=undefined};
    if(!this.scheduler.defer(this.key,3,(signal,current=()=>!signal.aborted)=>{
      const deadline=Math.min(until,performance.now()+8);
      const valid=()=>this.pending===proof&&!owner.aborted&&!signal.aborted&&current()&&performance.now()<deadline;
      const allowed=()=>valid()&&!restricted()&&foreground()===true&&this.current()===proof.recipe&&valid();
      try{
        if(!allowed())return;
        const graph=assemble(proof,valid);
        if(graph&&allowed())this.ready={...proof,...graph,expires:performance.now()+300000};
      }finally{clear()}
    },until,clear))clear();
  }

  // A hit saves graph assembly only. The caller still checks every current
  // port, executes all transforms, validates output and re-scores the offer.
  lookup(recipe:AdmittedRecipe,plan:Plan,d:Design,from:string,catalog:Catalog){
    const saved=this.ready;
    if(!saved)return;
    const source=workflowSource(d);
    if(saved.recipe!==recipe||saved.plan!==plan||saved.version!==d.version||
       !source||source.op!==saved.source||from!==source.id||
       performance.now()>=saved.expires||this.current()!==recipe)return this.reset();
    const available=(id:string)=>{
      const live=catalog.get(id),known=bundled?.get(id);
      return live&&known&&live.capability.label===known.capability.label&&
        live.capability.domain===known.capability.domain&&pureImplementation(live)===pureImplementation(known);
    };
    const conflict=(id:string)=>d.fields.some(x=>x.id===id)||d.steps.some(x=>x.id===id)||d.views.some(x=>x.id===id);
    if(!d.steps.every(x=>available(x.op))||conflict(saved.view.id)||
       saved.steps.some(x=>!available(x.op)||conflict(x.id)))return this.reset();
    const steps=saved.steps.slice();
    steps[0]={...steps[0],from:[from]};
    return {steps,view:saved.view};
  }
}
