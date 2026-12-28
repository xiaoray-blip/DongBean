import {confirmedCall} from "./commit";
import {interruptible,WaitExpired} from "./limits";
import type {Application} from "./ingress";

type Prompt=<U>(show:()=>Promise<U>)=>Promise<U>;
export type ApplicationCall<T>=(signal:AbortSignal,prompt:Prompt)=>Promise<T>;

// Long-running local actions are separate from an ordinary short answer.
// Voice already has three native phases (12 s, 9.2 s and 60 s). Limit
// their aggregate too. A native project has a picker AND a second prompt.
// No renderer field can start/extend a prompt or change a duration here.
const workMs:Record<Application,number>={
  readFiles:7_000,pickFolder:18_000,native:18_000,voice:82_000
};

export async function applicationCall<T>(family:Application,entered:number,owner:AbortSignal,
  live:()=>void,run:ApplicationCall<T>){
  const prompts=family==="native"?2:family==="readFiles"?0:1;
  try{
    return await confirmedCall(owner,entered+workMs[family],live,(signal,confirming)=>{
      const prompt:Prompt=async show=>{
        const done=confirming();
        try{return await interruptible(signal,show)}
        finally{done()}
      };
      return run(signal,prompt);
    },undefined,Infinity,prompts);
  }catch(error){
    if(error instanceof WaitExpired)throw Error("本机操作等待超时。请检查当前状态，没有自动重试。");
    throw error;
  }
}
