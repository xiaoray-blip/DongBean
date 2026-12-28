// A host may ignore AbortSignal. Stop waiting, revoke its temporary
// authority and discard late answers. Do not replay a write that timed out.
export class WaitExpired extends Error {
  constructor(){super("本轮等待已到期。")}
}

export async function waitUntil<T>(parent:AbortSignal,until:number,
  operation:(signal:AbortSignal)=>Promise<T>):Promise<T>{
  parent.throwIfAborted();
  const remaining=Math.ceil(until-performance.now());
  if(!Number.isFinite(remaining)||remaining<=0)throw new WaitExpired();
  const timer=new AbortController();
  const signal=AbortSignal.any([parent,timer.signal]);
  const cancel=setTimeout(()=>timer.abort(new WaitExpired()),remaining);
  try{
    const value=await interruptible(signal,()=>operation(signal));
    // A blocking host can finish after the deadline but before setTimeout
    // runs. Read the original clock again before accepting any late grant.
    if(performance.now()>until){
      const error=new WaitExpired();
      timer.abort(error);
      throw error;
    }
    return value;
  }
  finally{clearTimeout(cancel)}
}

// A host with its own runtime limit may still be waiting for a user decision.
// Release the caller on cancellation even when the host ignores its signal.
export async function interruptible<T>(signal:AbortSignal,operation:()=>Promise<T>):Promise<T>{
  signal.throwIfAborted();
  let reject!:()=>void;
  const cutoff=new Promise<never>((_,fail)=>{
    reject=()=>fail(signal.reason);
    signal.addEventListener("abort",reject,{once:true});
  });
  try{
    const value=await Promise.race([cutoff,operation()]);
    signal.throwIfAborted();
    return value;
  }finally{signal.removeEventListener("abort",reject)}
}
