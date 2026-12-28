import {compare,edge,score,type Pair,type Policy} from "./experiment";

// Independent holdout. The search cannot tune against these examples.
// Cover consumed sources, ambiguous projections, and cases where an
// existing stronger continuation must keep its lead.
const holdout:Pair[]=[
  [edge(4,false,false,true),edge(6)],
  [edge(6,false,false,true),edge(6,false,true)],
  [edge(3,true),edge(6,false,true)],
  [edge(1,true),edge(3,true,true,false,false)],
  [edge(5,true,true),edge(8,false,true)],
  [edge(3,true,true),edge(6,false,true)],
  [edge(6,false,false,true),edge(5,true,true)],
  [edge(8,false,true),edge(3,true)],
  [edge(8,false,true),edge(3,true,true)],
  [edge(5,true,true),edge(3,true)],
  [edge(9,true,false,true),edge(6,false,false,true)]
];

function safe(p:Policy){
  if(!p||Object.getPrototypeOf(p)!==Object.prototype||Reflect.ownKeys(p).length!==3)return false;
  for(const name of ["intent","exact","continuity"] as const){
    const value=Object.getOwnPropertyDescriptor(p,name)?.value;
    if(!Number.isSafeInteger(value)||value<0||value>5)return false;
  }
  if(p.intent<p.continuity||p.continuity<p.exact)return false;
  // Exercise every feature mask at both supported bounds. The scorer may
  // only lift a local exact input or an explicit local next step.
  for(let mask=0;mask<16;mask++)for(const weight of [0,17]){
    const row=edge(weight,!!(mask&1),!!(mask&2),!!(mask&4),!!(mask&8));
    const value=score(p,row);
    if(!Number.isSafeInteger(value)||value<weight||value>weight+5||value!==score(p,row))return false;
    if((!row.local||!row.exact&&!row.next)&&value!==weight)return false;
  }
  return true;
}

// Never install a trial object or accept reported gains on trust. A failed
// gate leaves the previously admitted policy intact.
export function verify(current:Policy,proposal:Policy){
  if(!safe(proposal))return;
  const candidate=Object.freeze({intent:proposal.intent,exact:proposal.exact,continuity:proposal.continuity});
  const control=compare(holdout,current,candidate);
  return {control,policy:control.after>control.before&&!control.regressions?candidate:undefined};
}
