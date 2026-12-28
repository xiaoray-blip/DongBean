import type {Goal} from "../research/filter";
import {decode} from "./engines";
import {areas,canRetry,propose,replay,type Area,type Score} from "./trials";

type Round=0|1;
type Question={engine:Area;goal:Goal;round:Round};
type Ticket=Readonly<{dev:Readonly<Score>}>;
type Pending=Question&{signal:AbortSignal;candidate:unknown};
const pending=new WeakMap<Ticket,Pending>();

// Trusted, fixed local operations only. A ticket is bound to this idle turn.
// No host, design, caller-owned samples or policy record enters the search.
function data(object:object,name:string){
  const field=Object.getOwnPropertyDescriptor(object,name);
  return field?.enumerable&&"value" in field?field.value:undefined;
}
function question(raw:unknown):Question|undefined{
  if(!raw||typeof raw!=="object"||Object.getPrototypeOf(raw)!==Object.prototype||Reflect.ownKeys(raw).length!==3)return;
  const engine=data(raw,"engine"),goal=data(raw,"goal"),round=data(raw,"round");
  if(!areas.includes(engine)||!["intent","continuity","exact"].includes(goal)||
     (round!==0&&round!==1)||Object.is(round,-0)||round===1&&!canRetry(engine))return;
  return {engine,goal,round};
}

// Rebuild each allowed representation before it reaches an independent
// verifier. Unknown fields, accessors and callable values cannot be copied.
function copy({engine,round}:Question,raw:unknown){
  if(engine==="RE5"||engine==="RE9")return (raw===1||raw===0&&!Object.is(raw,-0))?raw:undefined;
  if(!raw||typeof raw!=="object"||Reflect.ownKeys(raw).length!==3)return;
  if(engine==="RE4"){
    if(!Array.isArray(raw)||Object.getPrototypeOf(raw)!==Array.prototype||raw.length!==2)return;
    const ops=[data(raw,"0"),data(raw,"1")];
    return ops.every(x=>["trim","compact","unique"].includes(x))?Object.freeze(ops):undefined;
  }
  if(engine==="RE7"){
    if(Object.getPrototypeOf(raw)!==Object.prototype)return;
    const policy={intent:data(raw,"intent"),exact:data(raw,"exact"),continuity:data(raw,"continuity")};
    return Object.values(policy).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=5&&!Object.is(n,-0))?
      Object.freeze(policy):undefined;
  }
  const decoded=decode(engine,raw);
  if(decoded?.round===round)return Object.freeze({engine,round,values:Object.freeze(decoded.values)});
}
function score(input:Score|undefined){
  if(!input)return;
  const {total,before,after}=input;
  if(![total,before,after].every(Number.isSafeInteger)||total<=0||total>1_000_000||
    before<0||after<0||before>total||after>total)return;
  return Object.freeze({before,after,total});
}

export function search(raw:unknown,signal:AbortSignal,training:boolean):Ticket|undefined{
  if(signal.aborted)return;
  const q=question(raw);
  if(!q||q.engine==="RE1"&&training!==true)return;
  const trial=propose(q.engine,q.goal,q.round,signal,q.engine==="RE1");
  if(!trial||signal.aborted)return;
  const dev=score(trial),candidate=copy(q,trial.candidate);
  if(!dev||candidate===undefined||signal.aborted)return;
  const ticket=Object.freeze({dev});
  pending.set(ticket,{...q,signal,candidate});
  return ticket;
}

// The private original is never passed to a verifier. Each holdout replay
// starts with a distinct, inert reconstruction, under the same cancellation
// token. Even failed and cancelled attempts spend their one-shot ticket.
export function holdout(ticket:Ticket,signal:AbortSignal,training:boolean,live:()=>boolean){
  const entry=pending.get(ticket);
  pending.delete(ticket);
  if(!entry||entry.signal!==signal||entry.engine==="RE1"&&training!==true)return;
  const active=()=>!signal.aborted&&live()&&!signal.aborted;
  if(!active())return;
  const run=()=>score(replay(entry.engine,entry.goal,copy(entry,entry.candidate),signal,entry.engine==="RE1"));
  const first=run();
  if(!active())return;
  const repeat=run();
  if(!active()||!first||!repeat)return;
  const stable=first.total===repeat.total&&first.before===repeat.before&&first.after===repeat.after;
  return {score:first,stable,candidate:entry.candidate};
}
