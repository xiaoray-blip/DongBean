import {useLayoutEffect,useRef,useState} from "react";
import type {Choices} from "../../lib/serviceDetails";
import type {AgentRun} from "../serviceAgent";
import {useDetails} from "./useDetails";
import {selection} from "./layoutState";

export function useLayoutChoices<T extends Choices>(initial:T,run:AgentRun<unknown>|undefined,paused:boolean,requested:Choices={}){
  const details=useDetails(run,paused);
  const [value,set]=useState(()=>({...initial,...requested}));
  const [message,notify]=useState("");
  const [saving,wait]=useState(false);
  const state=useRef(selection<T>(value));
  const explicit=useRef(requested);
  explicit.current=requested;
  const latest=useRef(initial);
  latest.current=initial;
  const projection=useRef<Choices>({});
  const revision=useRef(0);
  const {changed,previous,touched}=state.current;

  function reset(next:T){
    state.current=selection(next);
    projection.current={};
    revision.current++;
    notify("");
    set(next);
  }
  function present(){
    const next={...latest.current,...projection.current,...explicit.current};
    set(state.current.start(next));
  }
  // The older method can arrive after the tables. Its view is a fallback
  // only if the person and the more specific projection have not chosen one.
  useLayoutEffect(present,[initial.view,requested.view,requested.order]);
  const permission=useRef(details.signal);
  useLayoutEffect(()=>{
    if(permission.current===details.signal)return;
    permission.current=details.signal;
    // Keep what is on screen; no pending action can follow a withdrawn grant.
    const manual=state.current.touched;
    reset(state.current.value);
    for(const key of manual)state.current.touched.add(key);
  },[details.signal]);
  function start(defaults?:Choices){
    projection.current=defaults??{};
    present();
    const submitted=state.current.submit();
    const fields=Object.keys(explicit.current) as (keyof Choices)[];
    return defaults?{...submitted,...(fields.length?{explicit:fields}:{})}:{};
  }
  // The document is already interactive while the host verifies a result.
  // Reconcile its actual final layout before any completion can be reported.
  useLayoutEffect(()=>{
    if(!details.ready)return;
    const choices=state.current.takePending();
    if(choices)void details.send("change",{choices});
  },[details.ready,run?.session]);
  function change(next:Choices,undo=false){
    revision.current++;
    set(state.current.adjust(next,undo));
    notify("");
    if(details.ready){
      state.current.sent();
      void details.send(undo?"undo":"change",{choices:next});
    }
  }
  async function keep(){
    if(!changed)return;
    const id=revision.current;
    wait(true);
    const ok=await details.send("keep",{choices:changed});
    wait(false);
    if(id===revision.current&&!details.signal.aborted)notify(ok?"已保留。可在反馈与偏好里忘记。":"此次未保留，当前显示不变。");
  }
  const dimension=changed?.width?"阅读宽度":changed?.hints?"侧栏状态":changed?.order?"排序方式":"筛选方式";
  return {value,area:details.area,start,change,reset,touched,signal:details.signal,version:details.version,projected:projection.current,ready:details.ready&&!!changed,dimension,
    undo:previous?()=>{const prior=state.current.previous;if(prior)change(prior,true)}:undefined,keep,saving,message};
}

type Actions=Pick<ReturnType<typeof useLayoutChoices>,"dimension"|"ready"|"undo"|"keep"|"saving"|"message">;
export function LayoutActions({layout,label}:{layout:Actions;label:string}){
  if(!layout.undo&&!layout.ready)return null;
  return <div className="sd-actions">
    {layout.undo&&<button type="button" data-detail-undo="" className="sd-link"
      onClick={layout.undo}>撤销调整</button>}
    {layout.ready&&<button type="button" data-detail-keep="" className="sd-link"
      disabled={layout.saving} title={label} onClick={()=>void layout.keep()}>下次沿用{layout.dimension}</button>}
    {layout.ready&&layout.message&&<small data-detail-notice="" role="status">{layout.message}</small>}
  </div>;
}
