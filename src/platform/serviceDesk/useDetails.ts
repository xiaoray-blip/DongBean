import {useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import type {EditorVersion} from "../../lib/service/cycle/activity";
import {defaultsFor,interactionPulse,type Choices,type Defaults,type DetailKind} from "../../lib/serviceDetails";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {serviceMemory} from "../../lib/service/cycle/memory";
import {invokeBackendEngine,taskSignal} from "../engineGateway";
import type {AgentRun,CleanStep} from "../serviceAgent";

// A save acknowledgement may arrive after its editor has closed. The grant
// lifetime belongs to the renderer, so withdrawal also covers those callbacks.
let access=new AbortController();
const listeners=new Set<()=>void>();
const current=()=>access.signal;
function invalidate(){
  const previous=access;
  access=new AbortController();
  previous.abort();
  for(const listener of listeners)listener();
}
if(typeof window!=="undefined"){
  window.addEventListener("dongbean:detail-permission",invalidate);
  window.addEventListener("playmate:profile-reset",invalidate);
}
function subscribe(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener)};
}
type Projection={ok:boolean;feedback?:unknown};
type EventName="change"|"keep"|"undo"|"active"|"finish";
type Change={choices:Choices}|{rules:CleanStep[]};

function versionOf(value?:EditorVersion):EditorVersion|undefined{
  if(!value)return;
  const {goal,revision,verifiedRevision}=value;
  if([goal,revision,verifiedRevision].every(n=>Number.isSafeInteger(n)&&n>0)&&verifiedRevision<=revision)
    return {goal,revision,verifiedRevision};
}

export async function initialDetails(kind:DetailKind,signal:AbortSignal,skip?:boolean):Promise<Defaults|undefined>{
  if(skip||signal.aborted||!feedbackHost())return;
  // Defaults are optional. Release the caller on a slow profile, and reject a
  // late result even if the same permission was re-enabled in the meantime.
  const read=AbortSignal.any([signal,current(),AbortSignal.timeout(85)]);
  const result=await invokeBackendEngine<Projection>("feedbackCenter",{action:"suggestions"},{signal:read});
  if(read.aborted||result?.ok!==true||!feedbackHost())return;
  const data=serviceMemory(result.feedback,kind);
  if(!data.detailMemory)return;
  return defaultsFor(kind,data.items.find(row=>row.service===kind)?.defaults);
}

// A receipt exists only after final host validation. Closing a view, going
// idle or leaving the foreground is never reported as a successful task.
export function useDetails(run:AgentRun<unknown>|undefined,paused=false){
  const area=useRef<HTMLDivElement>(null);
  // Every receipt and outstanding projection belongs to one permission
  // lifetime. Reauthorizing enables new runs, never a previous session.
  const signal=useSyncExternalStore(subscribe,current,current);
  const session=run?.detail===true&&run.detailSignal===signal?run.session:"";
  const kind=run?.kind;
  const ready=!!session&&!paused&&!signal.aborted&&feedbackHost();
  const initial=ready?versionOf(run?.editorVersion):undefined;
  const owner=useRef(session);
  const [latest,update]=useState<{session:string;version:EditorVersion}>();
  useLayoutEffect(()=>{
    owner.current=session;
    return ()=>{owner.current=""};
  },[session]);
  const version=initial&&latest?.session===session&&latest.version.goal===initial.goal?latest.version:initial;
  async function send(event:EventName,change?:Change){
    if(!ready||!kind||signal.aborted||!feedbackHost())return false;
    const data=await invokeBackendEngine<{ok:boolean;recorded:boolean;editorVersion?:EditorVersion}>("serviceAgent",{
      action:"detail",kind,session,event,...change
    },{signal:taskSignal(signal)});
    if(!data?.ok||data.recorded!==true||signal.aborted||!feedbackHost()||owner.current!==session)return false;
    const next=versionOf(data.editorVersion);
    if(initial&&next&&initial.goal===next.goal&&next.verifiedRevision===initial.verifiedRevision&&next.revision>initial.revision)
      update(prior=>prior?.session===session&&prior.version.revision>=next.revision?prior:{session,version:next});
    return true;
  }
  useLayoutEffect(()=>{
    if(!ready)return;
    const lifetime=taskSignal();
    const node=area.current;
    const pulse=interactionPulse();
    let running=false;
    function reset(){
      if(running)void send("finish");
      running=false;
    }
    function active(event:Event){
      if(!event.isTrusted||document.hidden||!document.hasFocus()||!node?.isConnected||
         !node.getClientRects().length||node.closest("[hidden],[inert]")||document.querySelector("dialog[open]"))return;
      if(pulse(performance.now())){running=true;void send("active")}
    }
    const events=["pointerdown","wheel","keydown"] as const;
    for(const name of events)node?.addEventListener(name,active,{capture:true,passive:true});
    document.addEventListener("visibilitychange",reset);
    window.addEventListener("blur",reset);
    return ()=>{
      for(const name of events)node?.removeEventListener(name,active,true);
      document.removeEventListener("visibilitychange",reset);
      window.removeEventListener("blur",reset);
      if(!signal.aborted&&running&&feedbackHost()&&!lifetime.aborted){
        void invokeBackendEngine("serviceAgent",{action:"detail",kind,session,event:"finish"},{signal:taskSignal(signal)});
      }
    };
  },[ready,session,kind,signal]);
  return {area,ready,send,signal,version};
}
