import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {taskSignal} from "../engineGateway";
import {stepLabels} from "../serviceAgent";
import {request} from "./bridge";
import {usable,validId,type Kind,type Offer,type Reply,type Topic} from "./contract";
import "./help.css";

type Applied={message:string;undo?:()=>void};
type Proposal={id:string;reply:Reply;offer:Offer;applied?:Applied};
type Props={
  kind:Kind;
  assistId?:string;
  disabled?:boolean;
  suspended?:boolean;
  blocked?:{index:number}|{topic:"clip"};
  preview?:boolean;
  onReset?:()=>void;
  progress?:number;
  completed?:number;
  question?:number;
  apply:(offer:Offer,id:string)=>Applied|undefined;
};
const stages={silent:"",prepare:"已准备",hint:"提示",guide:"一起试试",collaborate:"一起完成",execute:"已核对",create:"可复用工具"};

// The local owner resolves indices against its own unmodified, verified
// receipt. Only this component knows about the separate assistance ticket.
export function TaskAssistant({kind,assistId,disabled,suspended,blocked,progress,apply,preview,onReset,question,completed}:Props){
  const anchor=useRef<HTMLSpanElement>(null);
  const panel=useRef<HTMLElement>(null);
  const ticket=useRef<string>();
  const pending=useRef<AbortController>();
  const [proposal,present]=useState<Proposal>();
  const [note,say]=useState("");
  const [busy,wait]=useState(false);
  const [retired,retire]=useState<string>();
  const resetOwner=useRef(onReset);
  resetOwner.current=onReset;
  const active=!disabled&&feedbackHost();
  const id=active&&validId(assistId)&&assistId!==retired?assistId:undefined;
  const latest=useRef(apply);
  latest.current=apply;

  function visible(){
    const owner=anchor.current?.closest("[data-service-desk]");
    return !!owner?.getClientRects().length&&!owner.closest("[hidden],[inert],[data-service-recording=true]")&&!document.hidden&&
      !document.querySelector("dialog[open]")&&feedbackHost();
  }
  function editing(){
    const field=document.activeElement;
    return !!field?.matches("textarea,input,select")||(field instanceof HTMLElement&&field.isContentEditable)||
      document.getSelection()?.isCollapsed===false;
  }
  function cancel(){
    pending.current?.abort();
    pending.current=undefined;
    wait(false);
  }
  function clear(){
    cancel();
    present(undefined);say("");
  }
  function start(){
    cancel();
    const controller=pending.current=new AbortController();
    return taskSignal(controller.signal);
  }
  function focus(){
    requestAnimationFrame(()=>{
      if(panel.current&&visible()&&!panel.current.contains(document.activeElement)){
        panel.current.focus({preventScroll:true});
        panel.current.scrollIntoView({block:"nearest"});
      }
    });
  }
  async function suggest(event:"inspect"|"ask"|"blocked",topic?:Topic,index?:number){
    if(!active||suspended||!visible()||event==="inspect"&&editing())return;
    const manual=event==="ask";
    const signal=start();
    if(manual){present(undefined);wait(true);say("正在查看这一步…")}
    const current=kind==="media"&&event==="blocked"?ticket.current:id;
    const initial=manual&&(!current||!!topic);
    const reply=await request(kind,initial?"start":event,{assistId:initial?undefined:current,topic,index},signal);
    if(signal.aborted)return;
    wait(false);say("");
    pending.current=undefined;
    if(!visible()||event==="inspect"&&editing())return;
    const nextId=reply?.assistId??(!initial?current:undefined);
    if(validId(nextId)&&(initial||!current||nextId===current))ticket.current=nextId;
    if(!reply||!validId(nextId)||!initial&&!!current&&nextId!==current||reply.paused||!usable(kind,reply.offer)||
       reply.mode==="silent"||reply.mode==="prepare"&&!manual){
      if(manual){
        present(undefined);
        say(reply?.paused?"帮助已暂停。可以在咚豆对话中恢复。":"这一步暂时没有可用建议，可以继续操作。");
        focus();
      }
      return;
    }
    present({id:nextId,reply,offer:reply.offer});
    if(manual)focus();
  }
  // Voluntary actions supersede pending advice. Never steal the cursor after
  // typing, switching tasks, opening another dialog, hiding or revoking.
  useLayoutEffect(()=>{
    const node=anchor.current;
    if(!node||!active)return;
    const area=node.closest("[data-service-desk]");
    function interrupt(){
      clear();
      resetOwner.current?.();
      ticket.current=undefined;
      retire(assistId);
    }
    function reset(event:Event){
      if((event as CustomEvent).detail==="forget"){interrupt();return}
      clear();
      resetOwner.current?.();
    }
    function changed(e:Event){
      if(panel.current?.contains(e.target as Node))return;
      if(pending.current){cancel();say("")}
    }
    function hide(){if(document.hidden){cancel();say("")}}
    const off=window.dongBeanEngine?.onInterrupted?.(interrupt);
    node.addEventListener("dongbean:assist-reset",reset);
    for(const name of ["keydown","pointerdown","input","change"])area?.addEventListener(name,changed,true);
    document.addEventListener("visibilitychange",hide);
    for(const name of ["dongbean:assist-permission","playmate:profile-reset"])window.addEventListener(name,interrupt);
    return ()=>{
      off?.();
      node.removeEventListener("dongbean:assist-reset",reset);
      for(const name of ["keydown","pointerdown","input","change"])area?.removeEventListener(name,changed,true);
      document.removeEventListener("visibilitychange",hide);
      for(const name of ["dongbean:assist-permission","playmate:profile-reset"])window.removeEventListener(name,interrupt);
    };
  },[active,suspended,assistId]);
  useLayoutEffect(()=>{
    clear();
    ticket.current=id;
    const lifetime=taskSignal();
    return ()=>{
      pending.current?.abort();
      if(ticket.current&&!lifetime.aborted)void request(kind,"leave",{assistId:ticket.current},lifetime);
    };
  },[kind,id,active]);
  useLayoutEffect(()=>{if(preview)clear()},[preview]);
  useLayoutEffect(()=>{if(suspended){cancel();say("")}},[suspended]);
  useEffect(()=>{
    const node=anchor.current;
    if(!node||!active)return;
    function ask(e:Event){
      const requested=(e as CustomEvent).detail;
      if(suspended||!visible())return;
      if(requested==="resources"){openResources();return}
      if(preview){
        node?.closest("[data-service-desk]")?.querySelector<HTMLElement>("[data-assist-preview]")?.focus();
        return;
      }
      if(requested==="ask")void suggest("ask",undefined,id?question:undefined);
      else if(["first","clip","subtitle","resources"].includes(requested))void suggest("ask",requested);
    }
    node.addEventListener("dongbean:assist-request",ask);
    return ()=>node.removeEventListener("dongbean:assist-request",ask);
  });
  useLayoutEffect(()=>{
    if(progress)clear();
  },[progress]);
  useEffect(()=>{
    if(completed&&ticket.current)void request(kind,"complete",{assistId:ticket.current});
  },[completed]);
  useEffect(()=>{if(id&&!suspended)void suggest("inspect")},[id]);
  useEffect(()=>{
    if(!blocked||suspended)return;
    if("topic" in blocked)void suggest("blocked",blocked.topic);
    else if(id)void suggest("blocked",undefined,blocked.index);
  },[blocked]);

  function openResources(){
    const entry=anchor.current?.closest("[data-service-desk]")?.querySelector<HTMLButtonElement>("[data-service-shelf]");
    if(entry&&!entry.disabled){entry.click();return true}
    return false;
  }
  async function accept(current:Proposal){
    if(!visible()||busy||suspended||!active)return;
    const signal=start();
    wait(true);
    const fields={assistId:current.id,offerId:current.offer.id};
    const reply=await request(kind,"apply",fields,signal);
    if(signal.aborted)return;
    wait(false);
    if(!visible())return;
    pending.current=undefined;
    if(!reply||reply.paused||reply.assistId!==current.id||!usable(kind,reply.offer)||
       reply.offer.id!==current.offer.id||reply.offer.action!==current.offer.action){
      present(undefined);say("这条建议已经过期，当前内容未变。");return;
    }
    const next=reply.offer.action==="resources"
      ? openResources()?{message:"可在资料中选择合适的来源。"}:undefined
      : latest.current(reply.offer,current.id);
    if(!next){
      void request(kind,"undo",fields);
      present(undefined);say("当前步骤已变化，未执行这条建议。");return;
    }
    present({...current,applied:next});
  }
  function close(item:Proposal|undefined,event:"dismiss"|"undo"|"pause"){
    clear();
    if(event==="pause")void request(kind,"pause");
    else if(item){
      if(event==="undo")item.applied?.undo?.();
      if(!item.applied||event==="undo")void request(kind,event,{assistId:item.id,offerId:item.offer.id});
    }
  }
  if(!active)return null;
  const offer=proposal?.offer;
  const applied=proposal?.applied;
  return <>
    <span ref={anchor} hidden data-assist-anchor={suspended?undefined:kind}/>
    {!suspended&&!preview&&(note||proposal)&&<aside ref={panel} aria-label="咚豆的下一步建议" tabIndex={-1}
      data-service-assist={kind} data-assist-mode={proposal?.reply.mode}>
      {offer&&proposal&&!applied&&<>
        <small>咚豆 · {stages[proposal.reply.mode]}</small>
        <strong>{offer.title}</strong>
        <p>{offer.detail}</p>
        {offer.rules&&<div className="sd-assist-rules">{offer.rules.map(rule=><span key={rule}>{stepLabels[rule]}</span>)}</div>}
      </>}
      {(note||applied)&&<p role="status">{note||applied?.message}</p>}
      <div className="sd-actions">
        {proposal&&offer&&!applied&&<button type="button" className="sd-primary" data-assist-action={offer.action}
          disabled={busy} onClick={()=>void accept(proposal)}>{offer.label}</button>}
        {applied?.undo&&<button type="button" className="sd-link" data-assist-undo="" onClick={()=>close(proposal,"undo")}>撤销这一步</button>}
        {!applied?.undo&&<button type="button" className="sd-link" data-assist-dismiss="" onClick={()=>close(proposal,"dismiss")}>{busy?"取消":"收起"}</button>}
        {!applied&&<button type="button" className="sd-link" data-assist-quiet="" onClick={()=>close(proposal,"pause")}>暂停这类帮助</button>}
      </div>
    </aside>}
  </>;
}
