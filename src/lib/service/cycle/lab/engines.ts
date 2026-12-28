import type {Engine,Round} from "./development";
import {holdout} from "./holdout";
import {develop,evaluate,type Score} from "./methods";

type Result=Score&{candidate:unknown};
const engines:readonly Engine[]=["RE1","RE2","RE3","RE6","RE8"];

// The caller also schedules one bounded job per turn. A synchronous job
// checks the same deadline during search, scoring and before publication.
function budget(engine:Engine,signal:AbortSignal,trainAllowed:boolean){
  if(!engines.includes(engine)||!signal||signal.aborted||engine==="RE1"&&trainAllowed!==true)return;
  const deadline=performance.now()+25;
  return ()=>{
    if(signal.aborted||performance.now()>=deadline)throw Error("实验已停止");
  };
}

export function experiment(engine:Engine,round:Round,signal:AbortSignal,trainAllowed:boolean):Result|undefined{
  const check=budget(engine,signal,trainAllowed);
  if(!check||(round!==0&&round!==1)||Object.is(round,-0))return;
  try{
    check();
    const {score,values}=develop(engine,round,check);
    check();
    return {...score,candidate:{engine,round,values:values.slice()}};
  }catch{return}
}

// Reconstruct an inert numeric record. Never deserialize code or trust a
// caller's scores. Data accessors and extra properties are rejected.
function read(object:object,key:string){
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  return descriptor?.enumerable&&"value" in descriptor?descriptor.value:undefined;
}
export function decode(engine:Engine,input:unknown){
  if(!input||typeof input!=="object"||Object.getPrototypeOf(input)!==Object.prototype||
    Reflect.ownKeys(input).length!==3||read(input,"engine")!==engine)return;
  const round=read(input,"round"),values=read(input,"values");
  if((round!==0&&round!==1)||Object.is(round,-0)||!Array.isArray(values)||
    Object.getPrototypeOf(values)!==Array.prototype||!values.length||values.length>28||
    Reflect.ownKeys(values).length!==values.length+1)return;
  const clean:number[]=[];
  for(let i=0;i<values.length;i++){
    const n=read(values,String(i));
    if(!Number.isSafeInteger(n)||Object.is(n,-0)||Math.abs(n)>1_000_000)return;
    clean.push(n);
  }
  return {round:round as Round,values:clean};
}

export function verifyExperiment(engine:Engine,candidate:unknown,signal:AbortSignal,trainAllowed:boolean):Score|undefined{
  const check=budget(engine,signal,trainAllowed);
  if(!check)return;
  try{
    check();
    const parsed=decode(engine,candidate);
    if(!parsed)return;
    const {round,values}=parsed;
    // Reproduce provenance from development only. No holdout score can
    // change the submitted program, weights, table law or panel order.
    const replay=develop(engine,round,check).values;
    if(replay.length!==values.length||replay.some((n,i)=>n!==values[i]))return;
    const result=evaluate(engine,values,holdout[round],check);
    check();
    return result;
  }catch{return}
}
