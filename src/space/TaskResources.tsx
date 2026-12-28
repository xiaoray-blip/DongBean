import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {useProfileAccess} from "../lib/useProfileAccess";
import {currentScope,discoveryScope} from "./discoverySession";
import {resolveResource,useTaskResources,type Access,type Outcome,type Resource,type ResourceKind} from "./useTaskResources";
import {DecisionReceipt} from "../platform/adaptive/DecisionEvidence";
import {ResourceGuest} from "./ResourceGuest";
import type {Session} from "./insideApps";
import type {RenderStation} from "./WorkSources";
import "./taskResources.css";

type Props={
  kind:ResourceKind;
  label:string;
  board:string;
  topic?:string;
  active?:boolean;
  quiet?:boolean;
  suspended?:(value:boolean)=>void;
  render?:RenderStation;
  menu?:ReactNode;
  compact?:boolean;
};
type Visit={item:Resource;session:Session;fromList:boolean};
const sourceNames={index:"本机索引",network:"联网",public:"精选",app:"本机应用"};
const unapproved={apps:false,network:false};
function accessFor(online:boolean):Access{return {apps:false,network:online}}

export function TaskResources({kind,label,board,topic,active=true,quiet=false,suspended,render,menu,compact}:Props){
  const profile=useProfileAccess();
  const scope=discoveryScope(profile);
  const previous=useRef(scope);
  const [permission,allow]=useState(()=>accessFor(profile.online));
  const access=previous.current===scope ? permission : unapproved;
  const [list,expand]=useState(false);
  const [guest,open]=useState<Visit>();
  const [notice,say]=useState("");
  const [refresh,retry]=useState(0);
  const [filter,find]=useState("");
  const [foreground,visible]=useState(!document.hidden);
  const [last,remember]=useState<Resource>();
  const [pending,wait]=useState(false);
  const shown=!!guest||list;
  const dialog=useRef<HTMLDialogElement>(null);
  const childExit=useRef<()=>void>();
  const trigger=useRef<HTMLButtonElement>(null);
  const origin=useRef<HTMLElement>();
  const touched=useRef<symbol>();
  const enabled=active&&foreground&&!profile.privacyMode&&(!quiet||shown);
  const {plan,status,loading,send}=useTaskResources({
    profile,active:enabled,kind,text:topic,refresh,access
  });

  function close(){
    if(childExit.current)return childExit.current();
    if(guest?.fromList){open(undefined);return}
    open(undefined);
    expand(false);
    find("");
  }
  function leaveGuest(){
    if(guest?.fromList)expand(true);
    open(undefined);
  }
  function showList(){
    if(!shown)origin.current=trigger.current??undefined;
    open(undefined);
    expand(true);
  }
  function revoke(){
    allow(unapproved);
    void window.dongBeanWork?.revoke?.().catch(()=>{});
  }
  useLayoutEffect(()=>{
    if(previous.current===scope)return;
    previous.current=scope;
    if(!profile.online)revoke();
    else allow(accessFor(true));
    if(guest)close();
    say("");
  },[scope]);
  useEffect(()=>{
    const change=()=>visible(!document.hidden);
    document.addEventListener("visibilitychange",change);
    return ()=>document.removeEventListener("visibilitychange",change);
  },[]);
  useEffect(()=>{
    if(!active||!foreground){
      allow(old=>({apps:false,network:old.network&&profile.online}));
      if(shown)close();
    }
  },[active,foreground]);
  useEffect(()=>{
    if(!shown)return;
    return window.dongBeanEngine?.onInterrupted?.(()=>close());
  },[shown,guest]);
  useLayoutEffect(()=>{
    if(!shown)return;
    suspended?.(true);
    const node=dialog.current!;
    if(!node.open)node.showModal();
    return ()=>{
      node.close();
      suspended?.(false);
      const target=origin.current;
      requestAnimationFrame(()=>{if(target?.isConnected)target.focus({preventScroll:true});else trigger.current?.focus()});
    };
  },[shown,suspended]);
  useLayoutEffect(()=>{
    if(!shown)return;
    dialog.current?.querySelector<HTMLButtonElement>(guest?"[data-back-editor]":"[data-return-desk]")?.focus();
  },[guest,shown]);
  useEffect(()=>{
    remember(undefined);
    say("");
    wait(false);
    touched.current=undefined;
  },[plan?.session]);
  useEffect(()=>{
    const changed=()=>retry(n=>n+1);
    window.addEventListener("dongbean:resource-permission",changed);
    return ()=>window.removeEventListener("dongbean:resource-permission",changed);
  },[]);

  const outcome=useCallback(async(item:Resource,event:Outcome,id?:number)=>{
    const automatic=event==="open"||event==="leave"||event==="used";
    const token=Symbol();
    if(!automatic){
      if(touched.current)return false;
      touched.current=token;
      wait(true);
    }
    const result=await send(item,event,id);
    if(automatic && event!=="used")return !!result?.ok;
    if(!automatic){
      if(touched.current!==token)return false;
      touched.current=undefined;
      wait(false);
    }
    if(!result?.ok){
      if(!automatic)say("这次没有记录，请稍后重试。");
      return false;
    }
    if(event==="used"&&!result.recorded)return true;
    if(!result.recorded){
      say(event==="undo"?"反馈已有变化，无法撤回这一步。":"偏好没有变化。");
      return false;
    }
    const revert=event==="undo"||event==="forget";
    remember(revert?undefined:item);
    const changed=result.items?.find(row=>row.id===item.id);
    const message={keep:"已保留这类资料",dismiss:"已减少这类推荐",forget:"已清除这类偏好",
      useful:"已标为有用",undo:"已撤回最近反馈",used:changed?.learned?"已按实际使用调整":"已记录使用，再次使用后才会调整",open:"",leave:""}[event];
    say(message+(plan?.scope==="session"?" · 仅本次":""));
    return true;
  },[send,plan?.scope]);

  function visit(item:Resource,target:HTMLElement){
    if(!enabled||!currentScope(profile))return;
    const session=resolveResource(item,access);
    if(!session){say("暂时无法嵌入这个来源，可选择其他资料。");return}
    if(!shown)origin.current=target;
    open({item,session,fromList:list});
  }
  const items=plan?.items??[];
  const matches=items.filter(item=>[item.title,item.detail,item.reason].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const picks=items.filter(item=>!item.dismissed&&resolveResource(item,access)).slice(0,compact?1:3);
  function card(item:Resource,brief:boolean) {
    const target=resolveResource(item,access);
    const place=target?.place;
    const caption=place?.kind==="web" ? new URL(place.web.url).hostname.replace(/^www\./,"") : place?.label;
    const detail=place?.kind==="web"?"点击后在这里连接 "+caption:caption;
    const reason=item.reason||item.detail||plan?.reason;
    return <button key={item.id} type="button" data-resource-open={item.id} data-resource-source={item.source}
      data-work-app={item.appId} data-source={sourceNames[item.source]} disabled={!target}
      title={[reason,detail].filter(Boolean).join(" · ")} onClick={e=>visit(item,e.currentTarget)}>
      <b>{item.kept?"已保留 · ":""}{item.title}</b>
      <small>{target?brief?(detail||reason):[sourceNames[item.source],reason,detail].filter(Boolean).join(" · "):"暂不支持内嵌，请选择其他资料"}</small>
    </button>;
  }
  function actions(item:Resource,verified:boolean){
    if(item.preview)return null;
    const current=items.find(row=>row.id===item.id)??item;
    return <div className="tr-feedback">
      {verified&&<button data-resource-useful="" disabled={pending||current.useful} onClick={()=>void outcome(item,"useful")}>{current.useful?"已标有用":"有用"}</button>}
      <button data-resource-keep="" disabled={pending||current.kept} onClick={()=>void outcome(item,"keep")}>{current.kept?"已保留":"保留这类"}</button>
      <button data-resource-dismiss="" disabled={pending||current.dismissed} onClick={()=>void outcome(item,"dismiss")}>{current.dismissed?"已减少":"少推荐"}</button>
      {(current.kept||current.dismissed||current.useful||current.observed)&&<button data-resource-forget="" disabled={pending} onClick={()=>void outcome(item,"forget")}>忘记偏好</button>}
    </div>;
  }
  const feedback=<div className="tr-receipt">
    {notice&&<span role="status">{notice}</span>}
    {last&&<button data-resource-undo="" disabled={pending} onClick={()=>void outcome(last,"undo")}>撤回</button>}
  </div>;
  const stopButton=(access.apps||access.network)&&<button type="button" data-resource-revoke="" onClick={()=>{revoke();if(guest)close()}}>停止扩展查找</button>;
  const summary=loading?(plan?.preview?"目录已就绪，正在扩展查找…":"正在匹配资料…"):status;
  const overlay=shown&&createPortal(<dialog ref={dialog} className="tr-window" aria-label={label+" · 任务资源"}
      data-task-dialog="" onCancel={e=>{e.preventDefault();close()}}>
    <div className="desk36 surface37 sd-shelf" data-resource-shelf="">
      {guest?<div className="db-task-split" data-resource-guest={guest.item.id}>
        <ResourceGuest scope={plan?.scope} session={guest.session} item={guest.item} outcome={outcome} actions={verified=><>
          {plan&&actions(guest.item,verified)}{feedback}{stopButton}
        </>} board={board} backLabel={guest.fromList?"返回来源":"回到任务"} help exit={close} alternatives={showList}
          render={render} exitRef={childExit} done={leaveGuest}/>
      </div>:<div className="tr-library">
        <header><button data-return-desk="" onClick={close}>‹ 回到任务</button>
          <h2>{label} · 任务资源</h2><span data-bean-anchor="" data-bean-kind="web"/>
        </header>
        <fieldset className="sd-access">
          <legend>本次查找范围</legend>
          <label><input type="checkbox" data-access-apps="" checked={access.apps}
            onChange={e=>allow({...access,apps:e.currentTarget.checked})}/>发现本机应用</label>
          <label><input type="checkbox" data-access-network="" checked={access.network} disabled={profile.webProxyPrefs.enabled}
            onChange={e=>{const network=e.currentTarget.checked;allow({...access,network});if(!network)void window.dongBeanWork?.revoke?.().catch(()=>{})}}/>
            {profile.online?"按授权联网":"仅本次联网"}</label>
          {stopButton}
          <small>{profile.webProxyPrefs.enabled?"已配置代理，联网补充已暂停。":"联网查找会按公共主题访问公开目录。"}不会发送文件、选段或问题原文。推荐网页只在你点选后打开。</small>
        </fieldset>
        <div className="tr-toolbar">
          <input type="search" maxLength={80} value={filter} placeholder="筛选本次结果" aria-label="筛选本次结果" onChange={e=>find(e.currentTarget.value)}/>
          <button disabled={loading} onClick={()=>retry(n=>n+1)}>重新查找</button>
          <small role="status">{summary}</small>
          {feedback}
        </div>
        {plan?.reason&&<p>{plan.reason} · {plan.preview?"可先打开目录中的资料，本次预览不记录反馈":plan.scope==="local"?"偏好留在本机":"反馈仅本次有效"}</p>}
        <DecisionReceipt key={plan?.session} kind="resources" value={plan?.allocation}/>
        <div className="tr-results">{matches.map(item=><article key={item.id}>
          {card(item,false)}{actions(item,false)}
        </article>)}</div>
        {!matches.length&&!loading&&<p>没有匹配的资料。可以调整查找范围或回到任务。</p>}
      </div>}
    </div>
  </dialog>,document.body);
  return <>
    <section data-task-resources={kind} aria-label={label+"的资源"} data-compact={!!compact} data-quiet={quiet}>
      <div className="tr-strip">
        {menu??<strong>{label}</strong>}
        {!quiet&&(picks.length?picks.map(item=>card(item,true)):<span role="status">{summary||"暂无匹配资料"}</span>)}
        <button type="button" ref={trigger} data-service-shelf="" data-work-toggle="" data-resource-more="" onClick={showList}
          aria-haspopup="dialog" aria-expanded={shown} disabled={!active}>{quiet?"查找资料":"更多资源"}</button>
      </div>
      {!quiet&&!shown&&(last||notice||access.network||access.apps)&&<div className="tr-state">
        {feedback}{stopButton}
      </div>}
    </section>
    {overlay}
  </>;
}
