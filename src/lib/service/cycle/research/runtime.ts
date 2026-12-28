import type {Capability} from "../../platform/contract";
import {runListTool} from "../../listTool";
import {table} from "../../platform/tabular";
import {distinct,inspectList} from "../lab/algorithms";
import {referencePressure,referenceUnits,tableBytes} from "../lab/methods";
import {claimPressure,discardPressure} from "./pressure";
import type {Area} from "../lab/trials";
import type {Projection,Release} from "./admission";
import type {CheckResult,Goal,classify} from "./filter";
import {limits} from "./workflow";

type Dataset=NonNullable<ReturnType<typeof classify>>;
type Option={source:Capability;cap:Capability;priority:number;weight:number;goal:string};
export type Application={
  // No weights, classifier examples, raw scores, commands or operation IDs.
  inference?:{calls:number;units:number;referenceUnits:number;reused?:number;avoidedUnits?:number};
  layout?:{editor:4;results:8};
  tsv?:{count:number;bytes:number};
};

// One foreground run only. All material stays on the foreground side of
// the boundary. This object can neither schedule work nor invoke adapters.
// Revocation invalidates outstanding references as well as future lookups.
export class ResearchRuntime{
  readonly goal:Goal;
  readonly #methods=new Map<Area,Release>();
  readonly #used=new Set<Area>();
  readonly #application:Application={};
  readonly #pressure?:ReturnType<typeof claimPressure>;
  #baseline=false;
  constructor(readonly data:Dataset,releases:readonly Release[],private readonly current:()=>boolean,
    private readonly record:(row:CheckResult)=>void){
    this.goal=data.goal;
    for(const item of releases)this.#methods.set(item.method.engine,item);
    const model=this.#methods.get("RE2");
    if(model)this.#pressure=claimPressure(model,this.goal);
  }
  private method<T extends Area>(engine:T){
    if(!this.current())return;
    const value=this.#methods.get(engine)?.method;
    if(value?.engine===engine)return value as Extract<Projection,{engine:T}>;
  }
  private check(engine:CheckResult["engine"],matched:boolean){
    const release=this.#methods.get(engine);
    if(!release||!this.current())return false;
    this.record({engine,version:release.version,result:matched?"matched":"failed"});
    if(!matched){
      if(engine==="RE2")discardPressure(release);
      this.#methods.delete(engine);
    }
    return matched;
  }
  // The consumer may reject a transferred workflow or ranking policy.
  // Neither the retired version nor its original lab verdict can be used
  // by subsequent inventory reads, and only the first failure is recorded.
  withdraw(engine:"RE4"|"RE7"){this.check(engine,false)}

  // RE1. A trained classification of fixed built-in descriptions may break
  // ties between local suggestions. It never receives the user's wording or
  // changes a score, filter, explicit next step or remote candidate.
  order<T extends Option>(ranked:T[]):T[]{
    const model=this.method("RE1");
    const tool=this.goal==="continuity"&&this.data.strength==="repeated"?this.method("RE3"):undefined;
    if((!model&&!tool)||this.goal==="intent")return ranked;
    const result=ranked.slice();
    const eligible=(x:T)=>x.goal!=="immediate"&&x.source.permission==="local"&&x.cap.permission==="local";
    const affinity=(x:T)=>{
      // Keep a validated composition together before the existing read
      // limit. Each part must independently survive the limit and checks.
      const part=Number(x.source.id===limits.source&&tool?.steps.some(step=>"local."+step===x.cap.id)===true);
      const kind=model?.groups[x.cap.id];
      if(kind===undefined)return 2*part;
      this.#used.add("RE1");
      return 2*part+Number(kind===-1&&x.source.output==="lines"||kind===1&&
        (x.source.output==="numbers"||x.source.output==="table"));
    };
    for(let i=0;i<result.length;){
      const first=result[i];
      if(!eligible(first)){i++;continue}
      let end=i+1;
      while(end<result.length&&eligible(result[end])&&result[end].priority===first.priority&&
         result[end].weight===first.weight&&result[end].source.id===first.source.id)end++;
      if(end-i>1)result.splice(i,end-i,...result.slice(i,end).sort((a,b)=>affinity(b)-affinity(a)));
      i=end;
    }
    return result;
  }

  // RE2. The first live request must agree with the original network.
  // New cells run compact inference. Only repeated cells may use READY.
  cost(pressure:number,chars:number){
    if(!this.current()||!Number.isFinite(pressure)||pressure<0||pressure>1||
       !Number.isSafeInteger(chars)||chars<0||chars>24000)return 0;
    const x=Math.round(pressure*16),y=Math.round(chars*16/24000);
    const charge=(value:number)=>Math.min(4,Math.floor(value/48));
    if(this.#baseline)return charge(referencePressure(x,y));
    const compact=this.#methods.get("RE2")?.method,plan=this.#pressure;
    if(compact?.engine!=="RE2"||!plan)return 0;
    let result;
    try{result=plan.estimate(x,y)}catch{result=undefined}
    const stats=this.#application.inference;
    if(!result||!stats&&result.output!==referencePressure(x,y)){
      if(!this.current()||!plan.current())return 0;
      this.check("RE2",false);
      this.#baseline=true;
      delete this.#application.inference;
      return charge(referencePressure(x,y));
    }
    if(!stats&&!this.check("RE2",true))return 0;
    this.#used.add("RE2");
    const use=stats??{calls:0,units:compact.nodes.length/4,referenceUnits};
    if(result.reused){
      use.reused=(use.reused??0)+1;
      use.avoidedUnits=use.units*use.reused;
    }else use.calls++;
    this.#application.inference=use;
    // A surcharge can only reduce optional work, never extend a budget.
    return charge(result.output);
  }

  // RE5. Compute stable first occurrence on the actual foreground list.
  // Consumers independently check against the materialized outputs.
  unique(rows:string[]){
    const method=this.method("RE5");
    if(!method||rows.length>limits.maxRows)return [...new Set(rows)];
    this.#used.add("RE5");
    return distinct(rows,method.mode).result;
  }

  // RE3 and RE9. Run the new tool only for a repeated, unambiguous need
  // with all steps already eligible. The pure checks can't change approval.
  tool(text:string,eligible:(step:string)=>boolean,expired:()=>boolean){
    const method=this.method("RE3");
    if(!method||this.goal!=="continuity"||this.data.strength!=="repeated"||
       text.length>limits.maxChars||/[\t\r\0]/.test(text)||expired()||
       !method.steps.every(eligible))return;
    const lines=text.split("\n");
    if(lines.length>limits.maxRows||lines.some(x=>!x.trim())||expired())return;
    const order=this.method("RE9");
    if(order)this.#used.add("RE9");
    const {output}=inspectList(text,lines,order?.mode,this.method("RE5")?.mode===1,
      rows=>this.unique(rows),()=>{
        this.#used.add("RE3");
        return runListTool(text,method.steps).result.output;
      },()=>expired()||!this.current());
    if(output!==undefined&&!expired()&&this.current())return {
      steps:method.steps,matches:(actual:string)=>!expired()&&this.check("RE3",actual===output)
    };
  }

  // RE6/8. Only visible, already verified local tables reach this check.
  // Extend the measured two-byte law by the exact UTF-8 difference for
  // each normalized cell. Reject a mismatch with the actual serializer.
  table(text:string,expired:()=>boolean){
    if(expired())return;
    const layout=this.method("RE8");
    if(layout){
      this.#application.layout={editor:layout.editor,results:layout.results};
      this.#used.add("RE8");
    }
    const method=this.method("RE6");
    if(!method||text.length>limits.maxChars||!text.includes("\t"))return;
    const rows=text.split("\n").map(x=>x.split("\t")),columns=rows[0].length;
    if(rows.length>16||columns>16||rows.some(row=>row.length!==columns)||table(rows)!==text||expired())return;
    const utf8=new TextEncoder();
    let bytes=tableBytes(method.law,rows.length,columns);
    for(const row of rows)for(const value of row)bytes+=utf8.encode(value).length-2;
    const exact=bytes===utf8.encode(text).length;
    if(expired()||!this.check("RE6",exact))return;
    this.#used.add("RE6");
    const prior=this.#application.tsv;
    this.#application.tsv={count:(prior?.count??0)+1,bytes:(prior?.bytes??0)+bytes};
  }

  // Only a live service instance can inspect actual consumption. Engine
  // labels stay out of the service receipt and the feedback journal.
  inventory(){
    if(!this.current())return;
    const revisions:Partial<Record<Area,number>>={};
    for(const [engine,item] of this.#methods){
      if(engine==="RE2"&&!this.#pressure?.current())continue;
      revisions[engine]=item.version;
    }
    if(this.current())return Object.freeze({revisions:Object.freeze(revisions)});
  }
  used(){return this.current()?[...this.#used]:[]}
  application(){
    if(this.current()&&Object.keys(this.#application).length)return structuredClone(this.#application);
  }
}
