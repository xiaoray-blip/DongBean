import {decodeRecipe,runListTool} from "../../listTool";
import {table} from "../../platform/tabular";
import {distinct,inspect} from "../lab/algorithms";
import {decode} from "../lab/engines";
import {boardFor,classifyOperations,tableBytes} from "../lab/methods";
import {admitPressure} from "./pressure";
import type {Area} from "../lab/trials";
import {baseline,type Policy} from "./experiment";
import type {Goal} from "./filter";
import {verify} from "./verify";
import {admitRecipe} from "./workflow";

// Q2-Q5. Only a proposal that has already beaten development and twice
// replayed on holdout reaches this adapter. Exercise the consumer's own
// boundary before minting an immutable, data-only projection. No strings
// supplied by a task, imported functions or filesystem handles here.
export function project(engine:Area,goal:Goal,raw:unknown,training:boolean){
  switch(engine){
    case "RE1":{
      if(!training)return;
      const proposal=decode(engine,raw);
      if(!proposal)return;
      const groups=classifyOperations(proposal.values);
      if(groups)return Object.freeze({engine,groups});
      return;
    }
    case "RE2":{
      const nodes=decode(engine,raw)?.values;
      return nodes&&admitPressure(nodes);
    }
    case "RE3":{
      const values=decode(engine,raw)?.values;
      const steps=values?.length===1&&decodeRecipe(values[0]);
      if(!steps||!steps.includes("unique")||!steps.includes("sort")||steps.includes("number"))return;
      // Duplicate normalization, case, natural order and idempotence on
      // inputs disjoint from search and holdout. Run the actual list tool.
      for(const [text,expected] of [[" w19  a \nw19 a\n w4  z ","w4 z\nw19 a"],[" 先　 1\n先 1","先 1"]]){
        if(runListTool(text,steps).result.output!==expected||runListTool(expected,steps).result.output!==expected)return;
      }
      return Object.freeze({engine,steps:Object.freeze(steps)});
    }
    case "RE4":{
      const recipe=goal!=="intent"&&admitRecipe(goal,raw);
      if(recipe)return Object.freeze({engine,steps:recipe.program});
      return;
    }
    case "RE5":{
      if(raw!==1)return; // Only a single-call reuse proof can change serving.
      const rows=["007","7","007","🍃","7","X","x"];
      const unique=distinct(rows,raw);
      if(unique.result.join("\n")!=="007\n7\n🍃\nX\nx"||unique.cost>2*rows.length)return;
      return Object.freeze({engine,mode:raw});
    }
    case "RE6":{
      const law=decode(engine,raw)?.values;
      if(!law||law.length!==3)return;
      for(const [r,c] of [[1,1],[3,11],[13,9],[16,16]]){
        const cells=Array.from({length:r},()=>Array(c).fill("UV"));
        if(tableBytes(law,r,c)!==new TextEncoder().encode(table(cells)).length)return;
      }
      return Object.freeze({engine,law:Object.freeze(law)});
    }
    case "RE7":{
      const policy=verify(baseline,raw as Policy)?.policy;
      if(policy)return Object.freeze({engine,policy});
      return;
    }
    case "RE8":{
      const plan=decode(engine,raw)?.values;
      if(!plan||plan.length!==5||plan.slice(1).sort().join()!=="0,1,2,3")return;
      const [pad,data]=boardFor(plan);
      // Project only a compatible input/output pair. Never reorder fields,
      // move a button or write a new workspace revision.
      if(pad.kind!=="pad"||data.kind!=="data"||pad.size!==4||data.size!==8||
         pad.height!==data.height||data.height>540)return;
      return Object.freeze({engine,editor:pad.size,results:data.size});
    }
    case "RE9":{
      if(raw!==0&&raw!==1)return;
      for(const reuse of [false,true])for(let mask=0;mask<8;mask++){
        const check=(bit:number)=>!!(bit&mask);
        if(inspect(raw,check,reuse).ok!==inspect(undefined,check).ok||inspect(raw,check,reuse).ok!==(mask===7))return;
      }
      return Object.freeze({engine,mode:raw});
    }
  }
}
export type Projection=NonNullable<ReturnType<typeof project>>;
export type Release=Readonly<{version:number;method:Projection}>;
