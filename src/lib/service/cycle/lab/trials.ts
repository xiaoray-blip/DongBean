import {experiment,verifyExperiment} from "./engines";
import {distinct,inspectList} from "./algorithms";
import {runListTool} from "../../listTool";
import {baseline,experiment as tune,type Policy} from "../research/experiment";
import {verify} from "../research/verify";
import {admitRecipe,developRecipe} from "../research/workflow";
import type {Goal} from "../research/filter";

export const areas=["RE1","RE2","RE3","RE4","RE5","RE6","RE7","RE8","RE9"] as const;
export type Area=typeof areas[number];
export type Score={before:number;after:number;total:number};
type Round=0|1;
type Study=Score&{candidate:unknown};
const question=(goal:Goal)=>goal==="exact"?"exact":"continuity";
const scored=(x:{before:number;after:number;pairs:number})=>({before:x.before,after:x.after,total:x.pairs});

// The control and candidate exercise the same checks as the consumer, on
// disjoint synthetic lists. Measure rows actually normalized/deduplicated
// (RE5) or full tool invocations actually made (RE9), never elapsed speed.
const development=[" w   11\nw 11\nw 3","z\nz\na"," a   b\nb\nb","A\nA\nA","q\nr\nm",
  "  t   8\nt 8\nt 2","u  4\nu 4\nx"," a  2\na 2\na 10"];
const holdout=["  xy  4\nxy 4\nxy 1","甲\n乙\n甲","🍃\n🍃","a\nb\nc\nd",
  "  7   2\n7 2\n7 6"," A　　Z\nA Z\nA C","  B\nB\nC","  B  2\nB  2"];
function benchmark(engine:"RE5"|"RE9",mode:Round,test:boolean,signal:AbortSignal){
  let old=0,cost=0,visits=0;
  for(const text of test?holdout:development){
    const lines=text.split("\n");
    const run=(order:Round|undefined,reuse:boolean)=>inspectList(text,lines,order,reuse,
      rows=>distinct(rows,reuse?1:0).result,
      ()=>runListTool(text,["trim","compact","unique","sort"]).result.output,()=>signal.aborted);
    // Isolate RE5 against the original order. Then require RE9 to work
    // both with and without the separate reuse improvement.
    for(const reuse of engine==="RE5"?[false]:[false,true]){
      if(signal.aborted)return;
      const control=run(undefined,reuse);
      const candidate=engine==="RE5"?run(undefined,mode===1):run(mode,reuse);
      if(signal.aborted||control.output!==candidate.output||
         candidate.visits>control.visits||candidate.calls>control.calls)return;
      const metric=engine==="RE5"?"visits":"calls";
      old+=control[metric];cost+=candidate[metric];visits+=candidate.visits;
    }
  }
  return {before:0,after:old-cost,total:old,visits};
}

// Only these searches actually generate a different hypothesis on round 2.
export const canRetry=(engine:Area)=>engine!=="RE4"&&engine!=="RE5"&&engine!=="RE7"&&engine!=="RE9";

export function propose(engine:Area,goal:Goal,round:Round,signal:AbortSignal,train:boolean):Study|undefined{
  if(signal.aborted||round===1&&!canRetry(engine))return;
  switch(engine){
    case "RE4":{
      if(goal==="intent")return; // Dismissals never propose a larger workflow.
      const result=developRecipe(question(goal),signal);
      if(result)return {before:result.before,after:result.after,total:result.total,candidate:result.candidate};
      return;
    }
    case "RE5":case "RE9":{
      // Both algorithms share development inputs. Only the best is
      // examined on the independent set.
      const a=benchmark(engine,0,false,signal),b=benchmark(engine,1,false,signal);
      if(b&&(!a||b.after>a.after||b.after===a.after&&b.visits<a.visits))return {...b,candidate:1};
      if(a)return {...a,candidate:0};
      return;
    }
    case "RE7":{
      const result=tune(goal,baseline);
      if(result.candidate)return {...scored(result.result),candidate:result.candidate};
      return;
    }
    default:return experiment(engine,round,signal,train);
  }
}

export function replay(engine:Area,goal:Goal,candidate:unknown,signal:AbortSignal,train:boolean):Score|undefined{
  if(signal.aborted)return;
  switch(engine){
    case "RE4":{
      const recipe=goal==="intent"?undefined:admitRecipe(question(goal),candidate);
      if(recipe)return {before:recipe.before,after:recipe.after,total:recipe.checks};
      return;
    }
    case "RE5":case "RE9":
      return candidate===0||candidate===1?benchmark(engine,candidate,true,signal):undefined;
    case "RE7":{
      const gate=verify(baseline,candidate as Policy);
      if(gate?.policy)return scored(gate.control);
      return;
    }
    default:return verifyExperiment(engine,candidate,signal,train);
  }
}
