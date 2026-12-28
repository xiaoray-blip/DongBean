import {waitUntil,WaitExpired} from "../../lib/service/cycle/limits";

// Scheduling receipts cover one local build attempt. No prompts, generated
// code, test output or personal inputs cross this channel.
export async function withCanvasService<T>(signal:AbortSignal|undefined,build:(token:AbortSignal)=>Promise<T>,template:number):Promise<T>{
  const owner=signal??new AbortController().signal;
  owner.throwIfAborted();
  // The renderer spends one budget across admission, sandbox and final
  // acknowledgement, bounded by the same 30 s ceiling as ForegroundScenes.
  const until=performance.now()+30_000;
  const host=typeof window==="undefined"?undefined:window.dongBeanEngine;
  if(!host)return waitUntil(owner,until,build);
  const send=async(event:"begin"|"finish"|"cancel",operationId?:string)=>
    host.dispatch({op:"serviceAgent",action:"canvas",event,template,...(operationId?{operationId}:{})}) as
      Promise<{ok?:boolean;operationId?:string}|null>;
  let id:string|undefined;
  let settled=false;
  const cancel=()=>{
    if(!id||settled)return;
    settled=true;
    void send("cancel",id).catch(()=>undefined);
  };
  try{
    const result=await waitUntil(owner,until,async token=>{
      const check=()=>{
        token.throwIfAborted();
        if(performance.now()>=until)throw new WaitExpired();
      };
      const started=await send("begin");
      if(!started?.ok||typeof started.operationId!=="string"||!started.operationId)throw Error("当前会话不能创建工具。");
      id=started.operationId;
      // A delayed receipt may arrive after the outer finally has run.
      if(token.aborted)cancel();
      check();
      const value=await build(token);
      check();
      const finished=await send("finish",id);
      check();
      if(!finished?.ok||finished.operationId!==id)throw Error("工具验证已失效，请重试。");
      return value;
    });
    owner.throwIfAborted();
    settled=true;
    return result;
  }finally{
    cancel();
  }
}
