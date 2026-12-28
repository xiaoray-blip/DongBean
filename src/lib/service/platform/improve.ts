import type {PreparedEdges} from "../cycle/decision";
import type {ComparisonWindow} from "../cycle/window";
import {scoreService} from "../ongoing/policy";
import type {Capability,Design,Goal,Reply,Suggestion} from "./contract";
import type {Host} from "../access";
import {compatible,definition,display,ports,supported,type Catalog} from "./schema";

import type {Complete} from "./execute";

export type Signal={level:number;paused:boolean;persistent:boolean;research?:boolean;
  researchSample?:import("../cycle/research/filter").Aggregate;
  actions:Record<string,{accepted:number;dismissed:number;failed:number;days:number}>};
export type Event="read"|"complete"|"failed"|"dismissed"|"undo"|"pause"|"resume"|"forget";
export function defaultSignal():Signal{return {level:2,persistent:false,paused:false,actions:{}}}
export function researchAllowed(policy:Signal|undefined):policy is Signal & {persistent:true;research:true;paused:false}{
  return policy?.persistent===true&&policy.research===true&&policy.paused===false;
}
export async function record(host:Host,c:Capability,
  ...args:[event:"read"]|[event:Event,beforeWrite:()=>void,token?:string,adoption?:string]){
  const [event,beforeWrite,token,adoption]=args;
  const reply=await host.feedback({action:"platformSignals",agent:true,domain:c.domain,
    capability:c.id,code:c.op,input:c.input,output:c.output,event,
    ...(token?{token}:{}),...(adoption?{adoption}:{})},beforeWrite);
  return reply.platform;
}

export type Improvement={
  tool?:import("../cycle/research/runtime").ResearchRuntime;
  parts?:Capability[];recipe?:import("../cycle/research/workflow").AdmittedRecipe;
  suggestion:Suggestion;proposal:Design;cap:Capability;assessment:NonNullable<Reply["assessment"]>;
};

export function assess(cap:Capability,signal:Signal,d:Design,asked:boolean,goal:Goal,attempts=0){
  return scoreAtDepth(cap,signal,d.steps.length,asked,goal,attempts);
}

function scoreAtDepth(cap:Capability,signal:Signal,steps:number,asked:boolean,goal:Goal,attempts:number){
  const facts=signal.actions[cap.op];
  return scoreService({level:signal.level,persistent:signal.persistent,seen:false,feedback:facts,
    urgency:goal==="immediate"?5:goal==="experience"?4:3,savedSteps:Math.min(5,steps+1),
    learning:goal==="discovery"?4:3,repeatable:true,mastered:(facts?.accepted??0)>=3,
    used:facts?.accepted??0,comparison:cap.domain==="data",study:cap.domain==="research",
    resources:cap.domain==="resources",editable:true,complexity:steps,
    verified:cap.available,asked,attempts});
}

type State={runs:number;ignored:Set<string>;paused:boolean};
type Edge={from:string;source:Capability;cap:Capability;goal:Goal;weight:number;priority:number;text:string};

// Candidates are dataflow edges, never module names or executable commands.
// Only the producer's artifact is tested and nothing from the test is retained.
export function edges(d:Design,catalog:Catalog,result:Complete,blocked:Set<string>,state:State,context?:string,
  prepared?:PreparedEdges,rank?:(edge:{exact:boolean;related:boolean;next:boolean;weight:number;local:boolean})=>number,
  expired:()=>boolean=()=>false){
  const candidates:Edge[]=[];
  if(expired()||state.paused||d.steps.length>=12||d.views.length>=12)return candidates;
  const seen=new Set(d.steps.map(s=>s.op));
  // A generic next operation (e.g. flow or useSoftware) is not an
  // instruction to pick any implementation that happens to share its name.
  const direct:Capability[]=[];
  if(context)for(const adapter of catalog.values()){
    if(expired())return [];
    if(supported(adapter)&&adapter.capability.op===context)direct.push(adapter.capability);
    if(direct.length>1)break;
  }
  const target=direct.length===1&&direct[0].permission==="local"?direct[0].id:undefined;
  const consumed=new Set(d.steps.flatMap(step=>step.from));
  for(const step of [...d.steps].reverse()){
    if(expired())return [];
    const source=catalog.get(step.op)!.capability,text=result.outputs[step.id];
    if(!text||text.length>24000||!d.views.some(view=>view.from===step.id))continue;
    const options=prepared?.get(step.op)??catalog.keys();
    for(const id of options){
      if(expired())return [];
      const adapter=catalog.get(id);
      if(!supported(adapter))continue;
      const cap=adapter.capability;
      if(ports(cap).length!==1||cap.id==="local.record"||blocked.has(cap.id)||state.ignored.has(cap.id)||
          seen.has(cap.id)||!compatible(source.output,cap.input)||cap.output==="none")continue;
      const exact=source.output===cap.input;
      const projection=cap.input==="numbers"&&["chart","metrics"].includes(cap.output)&&
        ["table","lines","numbers","chart"].includes(source.output);
      const cleanup=source.output===cap.output;
      const related=source.domain===cap.domain||source.op===cap.op;
      const next=target===cap.id;
      // Unknown adapters can participate through typed ports, explicit
      // context or actual outcomes. A broad text port alone is not relevance.
      const scalar=source.output==="metrics"||source.output==="chart";
      if(cap.permission==="local"&&!next&&!projection&&
        (scalar||!exact||cap.input==="text"&&!related))continue;
      // A rendered report is not new source material. A broad text match
      // would suggest counting characters in a table or summarising a chart.
      if(!next&&!projection&&(scalar||source.output==="table"&&cap.input==="text"))continue;
      const weight=Number(exact)*3+Number(projection)*6+Number(related)*2+Number(next)*6-
        Number(consumed.has(step.id))*2-Number(cap.permission!=="local")*2;
      candidates.push({from:step.id,source,cap,goal:next?"immediate":cleanup?"experience":"discovery",
        weight,priority:rank?.({exact,related,next,weight,local:cap.permission==="local"})??weight,text});
    }
  }
  if(expired())return [];
  // Apply admitted ordering before both limits. Keep baseline order on ties
  // and the original weight for the minimum acceptance score below.
  const queue=candidates.sort((a,b)=>b.priority-a.priority||b.weight-a.weight).slice(0,24);
  return expired()?[]:queue;
}

export async function improvements(d:Design,state:State,catalog:Catalog,queue:Edge[],
  profiles:Map<string,Signal>,signal:AbortSignal,expired:()=>boolean,
  comparison?:ComparisonWindow):Promise<Improvement|undefined>{
  const minimum=65;
  let best:(Improvement&{rank:number})|undefined;
  let tested=0;
  for(const {from,source,cap,goal,text,weight,priority} of queue){
    signal.throwIfAborted();
    if(expired())return;
    const profile=profiles.get(cap.id);
    if(!profile||profile.paused||profile.level<2||profiles.get(source.id)?.paused)continue;
    const history=profile.actions[cap.op];
    if(history?.dismissed||history?.failed)continue;
    const sandbox=cap.permission!=="local";
    // This proposal always adds exactly one step. Its unknown gain is
    // bounded by the same tests used below, before any speculative run.
    const assessment=scoreAtDepth(cap,profile,d.steps.length+1,false,goal,0);
    const base=assessment.score+weight+Math.min(8,(history?.accepted??0)*2);
    const bonus=priority-weight;
    const ceiling=base+(sandbox?0:source.output===cap.output?7:cap.output==="chart"?4:1);
    if(!Number.isFinite(ceiling+bonus)||ceiling<minimum)continue;
    let gain=0,detail="";
    if(sandbox){
      if(goal!=="immediate"&&(!history?.accepted||!profile.persistent||
          cap.input!==source.output&&source.domain!==cap.domain))continue;
      // An approved sandbox is still not safe to run speculatively.
      detail="输入契约与「"+source.label+"」匹配。只增加连接，运行前仍需按原流程确认。";
    }else{
      if(tested>=10||comparison&&!comparison.worthTrying(ceiling+bonus,best?.rank??minimum-1,text.length))continue;
      if(expired())return;
      tested++;
      const adapter=catalog.get(cap.id)!;
      const started=performance.now();
      try{
        const trial=await adapter.run!([text],signal);
        signal.throwIfAborted();
        if(expired())return;
        if(!trial.trim()||trial===text||trial.length>64000||adapter.verify&&!adapter.verify(trial,[text]))continue;
        if(expired())return;
        const before=text.split("\n").length,after=trial.split("\n").length;
        if(cap.output==="chart"&&after<3)continue;
        // A frequency table with one entry per input item just duplicates
        // an already unique list. Only suggest it when it groups real data.
        if(cap.id==="local.frequency"&&!trial.split("\n").slice(1).some(row=>Number(row.split("\t").at(-1))>1))continue;
        if(cap.output==="lines"&&before<2&&goal!=="immediate")continue;
        if(cap.output==="metrics"&&after===1)continue;
        if(cap.input==="text"&&goal!=="immediate"&&!history?.accepted)continue;
        // Don't offer an arbitrary case/order change simply because it runs.
        if(cap.output===source.output&&after===before&&trial.length>=text.length&&
           !history?.accepted&&goal!=="immediate")continue;
        gain=after<before&&source.output===cap.output?7:cap.output==="chart"?4:1;
        detail="已用「"+source.label+"」的结果在本机试算，得到 "+after+" 行。原结果会保留。";
      }catch{signal.throwIfAborted();continue}
      finally{comparison?.measured(started)}
    }
    if(expired())return;
    const rank=base+gain+bonus;
    if(base+gain<minimum||best&&rank<=best.rank)continue;
    const next=structuredClone(d);
    const key=()=>("n"+crypto.randomUUID().replaceAll("-","").slice(0,12));
    const id=key();
    next.steps.push({id,op:cap.id,label:cap.label,from:[from]});
    next.views.push({id:key(),label:cap.label,type:display(cap.output),from:id});
    next.summary=next.steps.map(s=>s.label).join(" → ").slice(0,380);
    let proposal:Design;
    try{proposal=definition(next,catalog,d.version+1)}catch{continue}
    if(expired())return;
    const mode=profile.level<3?"prepare":state.runs>=2?"create":goal==="discovery"?"hint":"collaborate";
    best={cap,proposal,rank,assessment,suggestion:{id:crypto.randomUUID(),label:"增加「"+cap.label+"」",detail,goal,mode}};
  }
  signal.throwIfAborted();
  return expired()?undefined:best;
}
