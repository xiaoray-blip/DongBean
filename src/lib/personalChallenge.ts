import {exam,suites, type Endpoint} from "./service/adaptive/assessment";
import {explore,type Evaluation} from "./service/adaptive/proposal";
import {makeServiceRecipe} from "./service/adaptive/programs";

const labels={create:"清单整理",study:"研读练习",compare:"逐行比对"};
type Domain=keyof typeof labels;
type Query=(system:string,user:string,signal:AbortSignal)=>Promise<string>;

// A temporary X12 simulation, disconnected from the live allocator and the
// user's task. Only bundled public specifications enter the two model calls.
function fixture(kind:Domain){
  const suite=suites[kind];
  const recipe=makeServiceRecipe(kind==="create"?{kind,rules:["trim","compact","unique","sort","number"]}:{kind});
  const row=([question,value]:[string,unknown])=>({question,answer:JSON.stringify(value)});
  const examples=[suite.prepare.easy,suite.prepare.hard,suite.finish.easy,suite.finish.hard].map(row);
  const composite=JSON.stringify({prepare:[suite.prepare.easy[1],suite.prepare.hard[1]],
    finish:[suite.finish.easy[1],suite.finish.hard[1]]});
  // Check individual and combined questions and labels against training and
  // review material. These labels are never interpolated into an ask.
  const cases=[...examples,{question:exam(kind,suite),answer:composite},
    {question:recipe.instructions,answer:composite},
    {question:JSON.stringify({version:1,phase:"program",kind,instructions:recipe.instructions}),answer:composite}];
  async function run(ask:Query,signal:AbortSignal,guard:()=>void){
    const cost={calls:0,budget:2};
    const evaluation:Evaluation={expires:0};
    const endpoint:Endpoint={source:"builtin",budget:cost.budget,identity:"isolated",ask,
      current:async token=>{token.throwIfAborted();guard();return true}};
    const measured=recipe.benchmark!({});
    let rejected=false;
    const start=performance.now();
    const current=()=>endpoint.current(signal);
    const choice=await explore({kind,suite,endpoint,cost,signal,current,
      live:()=>{signal.throwIfAborted();guard();return true},preferReuse:false,
      onRejected:()=>{rejected=true}},recipe,evaluation,
      {observed:{accepted:0,rejected:0},rejected:new Set<string>()});
    signal.throwIfAborted();
    guard();
    const test=evaluation.evaluated;
    if(!test?.total)throw Error("公开测验没有完整结果。");
    // A report contains no model reply, proposed program, task, prompt,
    // identity, receipt or choice which could be restored into PREF / READY.
    return {prepare:test.prepare,finish:test.finish,total:test.total,
      calls:cost.calls,ms:Math.round(performance.now()-start),
      outcome:choice?"qualified":rejected?"rejected":cost.calls===1?"exam":"retain",
      tool:measured,...(choice?{sample:choice.sample,trials:choice.trials}:{})};
  }
  return {kind,label:labels[kind],cases,run};
}
export function personalChallenges(){
  return (Object.keys(labels) as Domain[]).map(fixture);
}
