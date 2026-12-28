import {confirmationLimit} from "../lib/service/cycle/commit";
import {waitUntil} from "../lib/service/cycle/limits";
import {bridgeCeiling} from "../lib/service/resourceTiming";
import {isServiceControl} from "../lib/service/cycle/ingress";
import type {Design} from "../lib/service/platform/contract";

// A lost transport reply is never evidence of a successful action. These
// limits cover the renderer only. The service still owns T6, T7 and consent.
const controlLimit=1_000;
const discoveryLimit=1_500;
const maximumServiceWait=10_000;
export const queueLimit=1_000;
// Renderer-side knowledge of the already accepted revision. No materials,
// deadline or permissions are sent to the host. A host step may ask once.
export function runPrompts(args:Record<string,unknown>,design?:Design){
  if(args.action!=="platform"||args.event!=="run"||!design||!Number.isSafeInteger(design.version)||
     design.version<1||args.version!==design.version||!Array.isArray(design.steps)||
     !design.steps.length||design.steps.length>12)return;
  return design.steps.filter(step=>typeof step?.op!=="string"||!step.op.startsWith("local.")).length;
}
export function replyLimit(op:string,args:Record<string,unknown>,prompts?:number){
  if(op==="recovery36"||op==="feedbackCenter"&&args.action==="suggestions"||
    ["status","spaceRead","humanStatus","continuity","windowList"].includes(op))return discoveryLimit;
  if(op!=="serviceAgent")return 210_500;
  const {action,event}=args;
  if(isServiceControl(action,event))return event==="forget"?confirmationLimit+discoveryLimit:controlLimit;
  if(action==="resources")return bridgeCeiling(args.apps===true,args.network===true);
  if(action==="platform"){
    // A module can have at most twelve host steps. The service itself can
    // exclude only actual native prompts, one per step, from working time.
    if(event==="run"){
      const count=typeof prompts==="number"&&Number.isInteger(prompts)&&prompts>=0&&prompts<=12?prompts:12;
      return maximumServiceWait+count*confirmationLimit;
    }
    if(event==="design"||event==="revise"||event==="save")return maximumServiceWait+confirmationLimit;
    if(event==="study"||event==="studyTrain")return maximumServiceWait+2*confirmationLimit;
    if(event==="next"||event==="inspect"||event==="load")return maximumServiceWait;
    return discoveryLimit;
  }
  if(action==="canvas")return 30_500;
  if(action==="adaptiveOutcome"||action==="prepareBase"&&event!=="status")
    return maximumServiceWait+confirmationLimit;
  // Optional model evaluations consume T6. They cannot pause the task
  // waiting for a second approval. A later rating has a separate request.
  if(action==="composeBoard"||action==="execute")return 3_000;
  return discoveryLimit;
}

type Send=(op:"stop"|"revokeSession")=>Promise<unknown>;
// Dispatch both messages in order, without waiting for the first reply.
// One failed call (even a synchronous throw) must not suppress the other.
export async function stopEngineSession(send:Send){
  const signal=new AbortController().signal;
  try{
    return await waitUntil(signal,performance.now()+controlLimit,async()=>{
      const dispatch=async(op:Parameters<Send>[0])=>send(op) as Promise<{stopped?:boolean;connected?:boolean}>;
      const [stop,revoke]=await Promise.allSettled([dispatch("stop"),dispatch("revokeSession")]);
      return stop.status==="fulfilled"&&stop.value?.stopped===true&&
        revoke.status==="fulfilled"&&revoke.value?.connected===false;
    });
  }catch{return false}
}

// Admission has a deadline of its own. An expired waiter must never join a
// later transaction. Once admitted, only the host or session retirement can
// release the real FIFO position, even if the originating view goes away.
export function bridgeRequest<T>(previous:Promise<unknown>|undefined,owner:AbortSignal,ms:number,
  operation:()=>Promise<T|null>){
  const admitBy=performance.now()+queueLimit;
  let live=true;
  let end:(value:T|null)=>void;
  const reply=new Promise<T|null>(resolve=>{end=resolve});
  const cancel=()=>finish(null);
  function finish(value:T|null){
    if(!live)return;
    live=false;
    clearTimeout(alarm);
    owner.removeEventListener("abort",cancel);
    end(value);
  }
  let alarm=setTimeout(cancel,queueLimit);
  owner.addEventListener("abort",cancel,{once:true});
  const run=async()=>{
    if(!live||owner.aborted||performance.now()>=admitBy){cancel();return}
    clearTimeout(alarm);
    const until=performance.now()+ms;
    alarm=setTimeout(cancel,ms);
    try{
      const value=await operation();
      finish(performance.now()<=until?value:null);
    }catch{cancel()}
  };
  const settled=previous?previous.then(run,run):run();
  if(owner.aborted)cancel();
  return {settled,reply};
}
