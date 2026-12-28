import type {ExecutionSteps} from "../execution";
import type {planService} from "../planner";
import type {CandidateRule,rankResources,Signals} from "../resourcePlan";
import type {Measurement,PublicRecipe,Stage} from "./assessment";
import type {Part} from "./geometry";
import {available,signature,type Checks,type Choice} from "./selection";

// Session-only, typed public artifacts. Neither business inputs nor a closure
// bound to the previous request may enter READY. These are not IPC values.
export type Prepared=
  |{kind:"service";steps:ExecutionSteps}
  |{kind:"plan";resolve:typeof planService}
  |{kind:"resources";rank:(pool:ReadonlyMap<string,CandidateRule>,signals:Signals)=>ReturnType<typeof rankResources>}
  |{kind:"board";presets:ReadonlyMap<string,Part[]>};

export type Ready={
  exam:Measurement;preferReuse:boolean;origin:"P3"|"P4";key:string;artifact:Prepared;
  compiler:NonNullable<Checks["compile"]>;
};

// Only public steps, labels and checks. No execution, inputs or host methods.
export function publicRecipe(recipe:PublicRecipe):PublicRecipe {
  const {key,instructions,trial,benchmark,compile,activeStages,candidateStages,stageLabels,toolOnly,capability}=recipe;
  return {key,instructions,trial,benchmark,compile,activeStages,candidateStages,stageLabels,toolOnly,capability};
}

export function scope(checks:Checks,enabled:readonly Stage[]) {
  // Bundled descriptors are JSON data. A conservative miss on reordered
  // metadata is safe here. Withdrawal matching uses canonical signatures.
  return JSON.stringify([checks.activeStages,checks.candidateStages,enabled,!!checks.toolOnly,
    checks.capability]);
}

// The owning slot already binds kind, public goal, recipe version and model
// identity. An unrelated native update must not invalidate model-only code.
function key(choice:Choice,packAt?:number) {
  return JSON.stringify([signature(choice.program),choice.native?.stage,choice.native?.revision,
    choice.program.prepare===undefined?0:packAt??0]);
}

export function prepare(checks:Checks,choices:Choice[],exam:Measurement,preferReuse:boolean,
  origin:Ready["origin"],live:()=>boolean,packAt?:number):Ready[]{
  const ready:Ready[]=[];
  if(!checks.compile)return ready;
  for(const choice of choices.slice(0,2)){
    if(!live()||!available(checks,choice))continue;
    try{
      const artifact=checks.compile(structuredClone(choice.program),choice.program.prepare===undefined?undefined:packAt);
      if(live())ready.push({exam,preferReuse,origin,key:key(choice,packAt),artifact,compiler:checks.compile});
    }catch{ /* An optional preparation failure leaves the regular validator in charge. */ }
  }
  return ready;
}

export function lookup(ready:Ready[]|undefined,checks:Checks,choice:Choice,exam:Measurement,
  preferReuse:boolean,packAt?:number) {
  if(!ready?.length||!checks.compile||!available(checks,choice))return;
  const exact=key(choice,packAt);
  return ready.find(r=>r.exam===exam&&r.preferReuse===preferReuse&&r.key===exact&&r.compiler===checks.compile);
}
