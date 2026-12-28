import {runListTool} from "../../listTool";
import {distinct,inspectList} from "./algorithms";

// These synthetic interaction cases are separate from the per-engine
// development, holdout and admission fixtures. Never feed them into search.
const samples=[
  "  j29  w\nj29 w\nj12", " 桃  7\n桃 7\n梨  2", "蓝\n绿\n青",
  " xq  6\nxq 6\nxq 6", "  y 13\ny 13\ny  2", "🍐\n🌰\n🌰",
  "fa\nfa\nfz", "  29　　v\n29 v\n12 v\n1 v", "mz\nkp\nmz", "dc\nxc"
] as const;
type Cost={visits:number;calls:number};
export type Comparison=Readonly<{cases:number;control:Cost;reuse:Cost;order:Cost;both:Cost}>;

// Four executions per input hold the tool and predicates fixed. Count
// actual work in its own units, never sum visits with calls or infer time.
function measure(mode:0|1,current:()=>boolean):Comparison|undefined{
  const zero=()=>({visits:0,calls:0});
  const totals={control:zero(),reuse:zero(),order:zero(),both:zero()};
  for(const text of samples){
    const lines=text.split("\n");
    const run=(reuse:boolean,ordered:boolean,cost:Cost)=>{
      const out=inspectList(text,lines,ordered?mode:undefined,reuse,
        rows=>distinct(rows,reuse?1:0).result,
        ()=>runListTool(text,["trim","compact","unique","sort"]).result.output,
        ()=>!current());
      cost.visits+=out.visits;
      cost.calls+=out.calls;
      return out;
    };
    if(!current())return;
    const base=run(false,false,totals.control);
    for(const item of [run(true,false,totals.reuse),run(false,true,totals.order),run(true,true,totals.both)]){
      if(!current()||item.output!==base.output||item.visits>base.visits||item.calls>base.calls)return;
    }
  }
  for(const cost of Object.values(totals))Object.freeze(cost);
  return Object.freeze({cases:samples.length,...totals});
}

// Confirm distinct contributions with each other switch held fixed and
// require a stable independent repeat. A null effect cannot become TECH.
export function compareChecks(reuse:unknown,mode:unknown,current:()=>boolean){
  if(reuse!==1||(mode!==0&&mode!==1)||Object.is(mode,-0)||!current())return;
  const x=measure(mode,current);
  if(!x||!current())return;
  const y=measure(mode,current);
  if(!y||!current()||JSON.stringify(x)!==JSON.stringify(y))return;
  const {control,reuse:alone,order,both}=x;
  if(alone.visits>=control.visits||order.calls>=control.calls||
     both.visits>=order.visits||both.calls>=alone.calls||
     both.visits>alone.visits||both.calls>order.calls)return;
  return x;
}
