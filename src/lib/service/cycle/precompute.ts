import {bounded} from "../adaptive/proposal";
import {record} from "../platform/improve";
import type {Host} from "../access";
import type {Design,Request} from "../platform/contract";
import {localTransforms} from "../platform/registry";
import {definition,values} from "../platform/schema";
import {execute} from "../platform/execute";
import type {ResultCache} from "./cache";
import type {ServiceScheduler} from "./scheduler";

// A queued job can expire without starting. Keep its input and host out of
// the cancellation closure retained by the cache in that case.
function cancellation(scheduler:ServiceScheduler,key:string){
  return ()=>scheduler.cancel(key);
}

// A foreground opt-in covers just the current task revision. No speculative
// tool access, feedback writes, suggestions, model calls or partial publications.
// Keeping preparation cheaper than a normal call also bounds main-thread work.
export function precompute(scheduler:ServiceScheduler, cache:ResultCache, design:Design,
  request:Request,host:Host,restricted:()=>boolean) {
  cache.discardPreview();
  if (request.event!=="precompute" || request.version!==design.version || request.quiet || request.private ||
      !request.inputs || request.rows!==undefined || design.repeat || design.steps.length>6 ||
      restricted() || host.blocked() || host.foreground?.()!==true) return false;
  const catalog=localTransforms();
  let draft:Design;
  let job:Request;
  try {
    // Validate with the closed registry first. Even a host claiming local
    // permissions cannot cause inventory reads or supply a callback here.
    draft=definition(design,catalog,design.version);
    const [input]=values(draft,request);
    const parts=Object.values(input);
    const size=parts.reduce((n,x)=>n+x.length,0);
    if (!size || size>8192 || parts.some(x=>host.sensitive(x)) || host.sensitive(parts.join("\n")))return false;
    job={action:"platform",event:"precompute",taskId:request.taskId,version:draft.version,inputs:input};
  } catch { return false; }

  const key="preview:"+job.taskId;
  const expires=performance.now()+2500;
  const ticket=cache.trackPreview(cancellation(scheduler,key));
  const accepted=scheduler.defer(key,3,async (signal,current=()=>!signal.aborted)=>{
    const deadline=Math.min(expires,performance.now()+18);
    function guard(){
      signal.throwIfAborted();
      host.guard();
      if (!ticket.current() || restricted() || host.foreground?.()!==true || host.blocked() || performance.now()>=deadline || !current())
        throw Error("预计算已失效。");
    }
    ticket.verify(guard);
    try{
      guard();
      // Loading a saved module or resetting permissions can leave the in-memory
      // pause map empty. Read the current host setting for every involved domain.
      const checked=new Set<string>();
      for(const step of draft.steps){
        const cap=catalog.get(step.op)!.capability;
        if(checked.has(cap.domain))continue;
        const profile=await bounded(signal,Math.max(1,Math.floor(deadline-performance.now())),()=>record(host,cap,"read"));
        guard();
        if(profile?.paused!==false)return;
        checked.add(cap.domain);
      }
      await execute(draft,job,catalog,{signal,guard,cache,observed(){}});
    }finally{
      ticket.finish();
    }
  },expires,ticket.finish);
  // A full queue of P2 work may refuse this preview before it can run.
  if(accepted===false){ticket.finish();return false}
  return true;
}
