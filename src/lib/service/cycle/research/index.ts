import {admitRecipe,discover,type Question} from "./workflow";
import {claimStudy,type StudyOffer} from "../lab/program";
import {qualifyData,Evidence,type Aggregate,type Goal} from "./filter";
import {ResearchRuntime} from "./runtime";
import type {Allowed} from "./isolation";
import {baseline,experiment,score,type Edge,type Policy} from "./experiment";
import {verify} from "./verify";

type Result={
  goal:Goal;
  status:"admitted"|"rejected"|"plateau";
  development:ReturnType<typeof experiment>["result"];
  control?:NonNullable<ReturnType<typeof verify>>["control"];
};

// Session-local ordering and composition of optional suggestions. The host
// owns consent, cancellation and admission of the underlying capabilities.
export class LocalResearch {
  #evidence=new Evidence();
  #policy:Policy=baseline;
  #version=0;
  #experiments=0;
  #results=new Map<Goal,Result>();
  #day?:string;
  #questions=new Map<Question,NonNullable<ReturnType<typeof discover>>>();
  #active?:Question;
  #runtime?:ResearchRuntime;
  #admission?:{key:number;allows:Allowed};
  #returned?:{workflow?:"admitted"|"retained";ranking?:"admitted"|"retained"};

  constructor(private readonly now:()=>number=Date.now){}

  reset(){
    this.#evidence=new Evidence();
    this.#policy=baseline;
    this.#version=0;
    this.#experiments=0;
    this.#results.clear();
    this.#day=undefined;
    this.#active=undefined;
    this.#runtime=undefined;
    this.#admission=undefined;
    this.#returned=undefined;
    this.#questions.clear();
  }

  // The backing journal has a rolling window. Require fresh evidence on
  // day changes, even when the process itself runs for several days.
  private checkDay(){
    const day=new Date(this.now()).toDateString();
    if(this.#day!==undefined&&day!==this.#day)this.reset();
    this.#day=day;
  }

  // The same recipe or ranking can also arise from the automatic experiment.
  // Retire only an identical projection. A different, still-valid incumbent
  // survives a failed challenger. Nothing here can authorize a fresh trial.
  private retire(engine:"RE4"|"RE7"){
    const allowed=this.#admission?.allows;
    if(!allowed)return;
    if(engine==="RE4"){
      for(const [goal,entry] of this.#questions){
        if(entry.approved&&!allowed({engine,steps:entry.approved.program}))
          this.#questions.set(goal,{...entry,approved:undefined});
      }
    }else if(this.#version&&!allowed({engine,policy:this.#policy})){
      this.#policy=baseline;
      this.#version=0;
      this.#results.clear();
    }
    const kept={...this.#returned};
    if(engine==="RE4")delete kept.workflow;
    else delete kept.ranking;
    this.#returned=kept.workflow||kept.ranking?Object.freeze(kept):undefined;
  }

  observe(sample:Aggregate,authorized:boolean,offer?:StudyOffer,restricted:()=>boolean=()=>false){
    if(authorized!==true){this.reset();return}
    this.checkDay();
    const data=qualifyData(!restricted(),sample);
    if(!data){this.reset();return}
    const {goal,key}=data;
    if(this.#admission?.key!==key)this.#admission=undefined;
    this.clearReturn();
    this.#active=goal==="intent"?undefined:goal;
    this.#evidence.add(sample);
    const day=this.#day!;
    const transfer=offer&&claimStudy(offer,this,key,goal,day);
    if(!transfer||restricted())return;
    const {releases:methods,record,allows}=transfer;
    this.#admission={key,allows};
    const runtime:ResearchRuntime=new ResearchRuntime(data,methods,()=>{
      try{return this.#runtime===runtime&&!restricted()&&day===new Date(this.now()).toDateString()}
      catch{return false}
    },row=>{
      record(row);
      if(row.result==="failed"&&(row.engine==="RE4"||row.engine==="RE7"))this.retire(row.engine);
    });
    this.#runtime=runtime;
    const workflow=methods.find(x=>x.method.engine==="RE4")?.method;
    const ranking=methods.find(x=>x.method.engine==="RE7");
    const result:NonNullable<ReturnType<LocalResearch["returned"]>>={};
    // Data is re-evaluated under the live service gate. The synthetic
    // report's verdict, scores, order and permissions are never imported.
    if(workflow?.engine==="RE4"){
      const approved=goal!=="intent"&&admitRecipe(goal,workflow.steps);
      if(!approved)runtime.withdraw("RE4");
      else{
        const current=this.#questions.get(approved.question);
        if(!current?.approved){
          this.#questions.set(approved.question,{attempts:current?.attempts??0,before:approved.before,
            after:approved.after,approved});
          result.workflow="admitted";
        }else result.workflow="retained";
      }
    }
    if(ranking?.method.engine==="RE7"){
      const gate=verify(this.#policy,ranking.method.policy);
      if(!gate||gate.control.regressions>0)runtime.withdraw("RE7");
      else if(gate.policy){
        this.#policy=gate.policy;
        this.#version++;
        result.ranking="admitted";
      }else result.ranking="retained";
    }
    if(result.ranking||result.workflow)this.#returned=Object.freeze(result);
  }
  returned(){this.checkDay();return this.#returned}
  clearReturn(){this.#returned=undefined;this.#runtime=undefined}
  runtime(){this.checkDay();return this.#runtime}

  run(signal:AbortSignal,current=()=>!signal.aborted){
    this.checkDay();
    const batch=this.#evidence;
    // At most three distinct questions and five trials per question.
    for(const goal of batch.goals()){
      if(!current()||batch!==this.#evidence)return;
      const {candidate,trials,result}=experiment(goal,this.#policy);
      const allowed=this.#admission?.allows;
      const gate=candidate&&(!allowed||allowed({engine:"RE7",policy:candidate}))?
        verify(this.#policy,candidate):undefined;
      if(!current()||batch!==this.#evidence)return;
      // Explore combinations separately from ranking weights. Previously
      // settled questions remain closed until the evidence window changes.
      if(goal!=="intent"&&!this.#questions.has(goal)){
        const study=discover(goal,signal);
        if(!current()||batch!==this.#evidence)return;
        if(study){
          const rejected=study.approved&&allowed&&!allowed({engine:"RE4",steps:study.approved.program});
          if(!current()||batch!==this.#evidence)return;
          this.#questions.set(goal,rejected?{...study,approved:undefined}:study);
        }
      }
      batch.settle(goal);
      this.#experiments+=trials;
      this.#results.set(goal,{goal,development:result,control:gate?.control,
        status:gate?.policy?"admitted":candidate?"rejected":"plateau"});
      if(gate?.policy){
        this.#policy=gate.policy;
        this.#version++;
      }
    }
  }

  rank(input:Edge){
    if(!this.#version)return input.weight;
    this.checkDay();
    return score(this.#policy,input);
  }

  workflow(){
    this.checkDay();
    return this.#active?this.#questions.get(this.#active)?.approved:undefined;
  }

  report(){
    this.checkDay();
    return {version:this.#version,samples:this.#evidence.size,experiments:this.#experiments,
      compositions:[...this.#questions].map(([question,x])=>({
        question,trials:x.attempts,before:x.before,after:x.after,
        checks:x.approved?.checks??0,passed:x.approved?.after??0,revision:x.approved?.revision
      })),
      policy:{...this.#policy},metric:"synthetic-pairwise-wins",
      results:structuredClone([...this.#results.values()])};
  }
}
