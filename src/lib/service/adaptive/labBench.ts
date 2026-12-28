import type {Program} from "./assessment";
import {decodeRecipe,transform,verifyRows} from "../listTool";
import {listProgram,makeServiceRecipe} from "./programs";
import {choose,signature} from "./selection";
import {complete,due,type Policy} from "./labRoutes";

export type Axis=keyof Policy;
export type Metric={cost:number;checks:number;failures:number;maxGap?:number};
export type Suite={lines:string[][];masks:number[];requests:Program[];traces:number[][]};

// Counts intermediate output-array slots. This is an allocation proxy, not a
// wall-clock benchmark. Independent row derivation and source immutability are
// mandatory for every selected rule set, including empty and repeated lines.
function allocation(samples:Suite,at:number):Metric{
  const meter={slots:0};
  let checks=0,failures=0;
  const before=JSON.stringify(samples.lines);
  for(const mask of samples.masks){
    const rules=decodeRecipe(mask)!;
    for(const prepare of [[["trim","compact","unique"]],[["right"],["left","compact"],["unique"]]]){
      const program:Program={prepare,...(rules.includes("number")?{finish:["sort","number"]}:{})};
      const stages=listProgram(program,rules,at,meter);
      for(const lines of samples.lines){
        checks++;
        try{verifyRows(lines,rules,transform(lines,rules,stages))}
        catch{failures++}
      }
    }
  }
  if(before!==JSON.stringify(samples.lines))failures++;
  return {cost:meter.slots,checks,failures};
}

// Replay fixed first answers without a provider. Count projected retry calls,
// never obtain a new answer. A shortcut must match the full reference program.
function inference(samples:Suite,mode:number):Metric{
  const recipe=makeServiceRecipe({kind:"create",rules:["trim","compact","unique","sort","number"]});
  const test={prepare:2,finish:2,total:2,ms:1};
  const evidence={test,source:"local" as const,calls:2,budget:3,generationMs:1,votes:{accepted:0,rejected:0}};
  const reference:Program={prepare:[["trim","compact","unique"]],finish:["sort","number"]};
  const control=recipe.benchmark!(reference);
  let cost=0,checks=0,failures=0;
  for(const raw of samples.requests){
    const first=choose(recipe,raw,["prepare","finish"],new Set(),evidence);
    checks++;
    if(!first){cost++;continue}
    if(first.program.prepare!==undefined&&first.program.finish!==undefined)continue;
    const candidate=complete(mode,recipe,first,["prepare","finish"],test,false,new Set());
    if(!candidate){cost++;continue}
    if(candidate.sample.quality!==control.quality||candidate.sample.work>control.work||
      !candidate.native||signature(candidate.program)!==signature(reference))failures++;
    for(const lines of samples.lines){
      checks++;
      const rules=decodeRecipe(31)!;
      const output=transform(lines,rules,listProgram(candidate.program,rules));
      try{verifyRows(lines,rules,output)}catch{failures++}
    }
    const denied=new Set([signature(reference)]);
    if(complete(mode,recipe,first,["prepare","finish"],test,false,denied))failures++;
  }
  return {cost,checks,failures};
}

// Positive entries are mandatory change events. Negative entries represent
// a newly observed winner requiring a fast follow-up, zero a quiet reuse.
function scheduling(samples:Suite,cadence:number):Metric{
  let cost=0,checks=0,failures=0,maxGap=0;
  for(const trace of samples.traces){
    let quiet=0,uses=0;
    for(const event of trace){
      checks++;
      uses++;
      const wake=event!==0;
      const run=due(uses,quiet,wake?0:60_000,1,cadence);
      if((wake||uses>=6||quiet<2&&uses>=3)&&!run)failures++;
      maxGap=Math.max(maxGap,uses);
      if(run){cost++;uses=0;quiet=event===0?quiet+1:0}
    }
  }
  return {cost,checks,failures,maxGap};
}

export function measure(axis:Axis,value:number,samples:Suite):Metric{
  switch(axis){
    case "packAt":return allocation(samples,value);
    case "completion":return inference(samples,value);
    case "cadence":return scheduling(samples,value);
  }
}
