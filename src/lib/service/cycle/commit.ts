import {interruptible,WaitExpired} from "./limits";

export type Confirming = () => () => void;
export const confirmationLimit=120_000;

// Only the privileged host can announce its one native confirmation dialog.
// Pause the remaining write budget, never the cancellation signal or the
// task lifetime. No replacement budget is issued when the dialog closes.
export async function commitWithin<T>(parent:AbortSignal,until:number,guard:()=>void,
  operation:(signal:AbortSignal,confirming:Confirming)=>Promise<T>):Promise<T>{
  try{return await confirmedCall(parent,until,guard,operation)}
  catch(error){
    if(error instanceof WaitExpired)throw Error("未确认操作结果。请先查看保留的模块，避免重复操作。");
    throw error;
  }
}

export async function confirmedCall<T>(parent:AbortSignal,until:number,guard:()=>void,
  operation:(signal:AbortSignal,confirming:Confirming)=>Promise<T>,waited?:(ms:number)=>void,
  hardBy=Infinity,promptLimit:0|1|2=1):Promise<T>{
  const timer=new AbortController();
  const signal=AbortSignal.any([parent,timer.signal]);
  let due=Math.min(until,hardBy),prompted=0,waiting=false,closed=false,promptAt=0;
  let alarm:ReturnType<typeof setTimeout>|undefined;
  const expire=()=>timer.abort(new WaitExpired());
  const check=()=>{
    guard();
    if(performance.now()>=due)expire();
    signal.throwIfAborted();
  };
  const arm=()=>{
    clearTimeout(alarm);
    alarm=setTimeout(expire,Math.max(0,Math.ceil(due-performance.now())));
  };
  const confirming=()=>{
    if(prompted>=promptLimit||waiting||closed)throw Error("确认已失效。");
    check();
    prompted++;
    waiting=true;
    let resumed=false;
    promptAt=performance.now();
    const left=due-promptAt;
    due=Math.min(hardBy,promptAt+confirmationLimit);
    arm();
    return ()=>{
      if(resumed||closed||!waiting)return;
      resumed=true;
      waiting=false;
      const end=performance.now();
      waited?.(Math.max(0,end-promptAt));
      check();
      due=Math.min(hardBy,end+left);
      arm();
    };
  };
  try{
    check();
    arm();
    const value=await interruptible(signal,()=>operation(signal,confirming));
    check();
    if(waiting)throw Error("未确认操作，请先检查保留的模块。");
    return value;
  }finally{
    closed=true;
    clearTimeout(alarm);
    if(waiting){waited?.(Math.max(0,performance.now()-promptAt));timer.abort()}
  }
}
