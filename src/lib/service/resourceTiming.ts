import {waitUntil} from "./cycle/limits";
import {confirmationLimit} from "./cycle/commit";

// Only a requested native scan or discovery gets its existing transport
// ceiling. These values never extend model comparison, T6, or T7.
export const scanAllowance=(apps:boolean,network:boolean)=>
  (apps?18_000:0)+(network?19_400:0);

// Last resort for a lost IPC response. Includes the largest A2 finish
// target (680 ms) and transport margin. Only the network may prompt.
export const bridgeCeiling=(apps:boolean,network:boolean)=>
  1_000+scanAllowance(apps,network)+(network?confirmationLimit:0);

export function resourceLease(owner:AbortSignal,release:(key:string)=>Promise<unknown>){
  // One view owns at most one public preview and one extended lookup.
  const returned=new Set<string>();
  async function leave(key:string){
    if(returned.has(key))return;
    returned.add(key);
    await release(key);
  }
  async function call<T>(key:string,ms:number,operation:(signal:AbortSignal)=>Promise<T|null>){
    if(owner.aborted||returned.has(key))return null;
    try{
      const result=await waitUntil(owner,performance.now()+ms,operation);
      if(result!==null&&!returned.has(key))return result;
    }catch{
      // A disconnected renderer cannot know whether the host allocated a
      // session. Retire its original key without retrying or waiting for IPC.
    }
    void leave(key).catch(()=>{});
    return null;
  }
  return {call,leave};
}
