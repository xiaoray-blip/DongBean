import {ResourceEditor} from "../platform/ResourceEditor";
import {TaskWebView} from "./TaskWebView";
import {useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {openSessionDraft} from "../lib/sessionDrafts";
import {useProfileAccess} from "../lib/useProfileAccess";
import {MediaPlayer} from "../components/MediaPlayer";
import {PocketTools} from "./PocketTools";
import {NativePane,VmStatus} from "./NativePane";
import {canVisit,type Session,type Station} from "./insideApps";
import {cleanPage,type WebChoice} from "./workDiscovery";
import "./workSources.css";

const strokes={
  reload:"M20 10a8 8 0 1 0-.8 6 M20 4v6h-6",
  close:"m6 6 12 12 M6 18 18 6",
  find:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  visit:"M5 19 19 5 M6 5h13v13",right:"m9 6 6 6-6 6",left:"m15 6-6 6 6 6",
  site:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
  desktop:"M3 4h18v13H3ZM12 17v4M8 21h8",
  up:"m6 15 6-6 6 6",down:"m6 9 6 6 6-6"
};
function Mark({id,n=16}:{id:keyof typeof strokes;n?:number}){
 return <svg width={n} height={n} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={strokes[id]}/></svg>
}
export type GuestControls={
  ready?:(webContentsId?:number)=>void;
  left?:()=>void;
  alternatives?:()=>void;
  controls?:ReactNode;
};
type Guest=HTMLElement&{canGoBack():boolean;goBack():void;getURL():string;getWebContentsId():number};
function TaskBrowser({web,exit,backLabel="回到工作区",help=false,ready:loaded,left,alternatives,controls}:GuestControls&{web:WebChoice;exit:()=>void;backLabel?:string;help?:boolean}){
 const ref=useRef<HTMLElement>(null),[rev,retry]=useState(0),[url,location]=useState(web.url);
 const [back,canBack]=useState(false),[status,change]=useState("loading");
 useLayoutEffect(()=>{
   const el=ref.current as Guest;
   let timer=0;
   function update(){
     try{
       const next=cleanPage(el.getURL());
       if(next)location(next);
       canBack(el.canGoBack());
     }catch{}
   }
   let failed=false;
   function ready(){
     if(failed)return;
     window.clearTimeout(timer);
     update();
     change("ready");
     try{loaded?.(el.getWebContentsId())}catch{left?.()}
   }
   function navigate(e:Event){
     left?.();update();
     const code=(e as Event&{httpResponseCode?:number}).httpResponseCode;
     if(code&&code>=400)fail(e);
   }
   function fail(e:Event){
     const info=e as Event&{isMainFrame?:boolean;errorCode?:number};
     if(info.isMainFrame===false)return;
     failed=true;left?.();window.clearTimeout(timer);change("error");
   }
   timer=window.setTimeout(()=>fail(new Event("timeout")),22000);
   el.addEventListener("did-finish-load",ready);
   el.addEventListener("did-navigate",navigate);
   el.addEventListener("did-navigate-in-page",update);
   el.addEventListener("did-fail-load",fail);
   el.addEventListener("render-process-gone",fail);
   return ()=>{
     left?.();window.clearTimeout(timer);
     el.removeEventListener("did-finish-load",ready);
     el.removeEventListener("did-navigate",navigate);
     el.removeEventListener("did-navigate-in-page",update);
     el.removeEventListener("did-fail-load",fail);
     el.removeEventListener("render-process-gone",fail);
   };
 },[rev,loaded,left]);
 return <div className="db-task-web">
   <div className="db-web-actions">
     <button data-back-editor="" onClick={exit}><Mark id="left"/>{backLabel}</button>
     {back&&<button aria-label="网页后退" onClick={()=>{try{(ref.current as Guest)?.goBack()}catch{}}}><Mark id="left"/></button>}
     <small title={url}>{web.title===new URL(url).hostname?"":web.title+" · "}{new URL(url).hostname}</small>
     <button aria-label="重新载入" onClick={()=>{change("loading");location(web.url);retry(r=>r+1)}}><Mark id="reload"/></button>
     {controls}
     {help&&<span data-bean-anchor="" data-bean-kind="web"/>}
   </div>
   {web.detail&&!web.from&&<div className="db-site-info">{web.detail}</div>}
   {status!=="ready"&&<p role="status">{status==="loading"?"正在连接 "+web.title+"…":<>此页暂时无法嵌入。可重新载入或返回任务。{alternatives&&<button type="button" data-resource-alternative="" onClick={alternatives}>换一个来源</button>}</>}</p>}
   <TaskWebView key={rev} ref={ref} src={web.url} visible={status==="ready"}/>
 </div>
}

function InnerBrowser(){
 const [value,edit]=useState(""),[url,go]=useState(""),[error,say]=useState("");
 if(url)return <TaskBrowser web={{url,title:new URL(url).hostname,detail:""}} exit={()=>go("")} backLabel="更换地址"/>;
 return <form className="db-vms" onSubmit={e=>{
   e.preventDefault();
   const raw=value.trim(),target=cleanPage(raw.includes(":")?raw:"https://"+raw);
   if(!target||!canVisit(target)){say("请填写允许访问的公开 HTTPS 地址。");return}
   say("");go(target);
 }}>
   <label htmlFor="db-inside-web">在咚豆里浏览网页</label>
   <div><input autoFocus id="db-inside-web" placeholder="https://…" value={value} maxLength={2048} onChange={e=>edit(e.target.value)}/>
   <button disabled={!value.trim()}>打开</button></div>
   <small>{error||"使用咚豆的浏览器，不读取你其他浏览器的账号和历史。"}</small>
 </form>
}

export type RenderStation=(kind:Station,value:string,edit:(t:string)=>void)=>ReactNode;
type DraftProps = {kind:Station;storage:string;render:RenderStation};

function StationDraft(props:DraftProps) {
 const {profileEpoch, privacyMode} = useProfileAccess();
 return <StationEditor key={[profileEpoch, privacyMode, props.storage].join(":")} {...props}/>;
}

function StationEditor({kind,storage,render}:DraftProps) {
 const [draft]=useState(()=>openSessionDraft("station",storage));
 const [value,change]=useState(()=>draft.read() ?? "");
 const [error,warn]=useState("");
 function edit(text:string) {
   change(text);
   if(!draft.enabled)return;
   warn(draft.write(text || null) ? "" : "未能保存临时草稿，请先存入资料库。");
 }
 return <div className="d36-body" data-canvas-scroll="" data-inside-tool={kind}>
   {error&&<small role="status">{error}</small>}
   {render(kind,value,edit)}
 </div>
}
const checklist:RenderStation=(_,value,edit)=><label className="sd-list-notes">临时清单
  <textarea aria-label="临时清单" rows={14} maxLength={12000} value={value} onChange={e=>edit(e.target.value)}/>
</label>;

type SurfaceProps=GuestControls&{
 session:Session;
 board:string;
 exit:()=>void;
 exitRef:{current:(()=>void)|undefined};
 done:()=>void;
 render?:RenderStation;
 backLabel?:string;
 help?:boolean;
};

export function Surface({session,board,exit,exitRef,done,backLabel="回到工作区",help=false,render,...guest}:SurfaceProps){
 const {place,id}=session;
 if(place.kind==="web")return <TaskBrowser web={place.web} exit={exit} backLabel={backLabel} help={help} {...guest}/>;
 return <div className="db-task-web db-task-app" data-inside-app={id}>
   <div className="db-web-actions">
     <button data-back-editor="" onClick={exit}><Mark id="left"/>{backLabel}</button>
     <small>{place.kind==="charmap"?"字符映射表 · ":""}{place.label}</small>
     {guest.controls}
     {help&&<span data-bean-anchor="" data-bean-kind="workspace"/>}
   </div>
   {place.kind==="charmap"?<NativePane opened={guest.ready} closed={guest.left}/>:place.kind==="vms"?<VmStatus/>:place.kind==="media"?<div className="d36-body"><MediaPlayer onContext={()=>{}} active/></div>:
     place.kind==="browser"?<InnerBrowser/>:place.kind==="calc"||place.kind==="note"||place.kind==="code"?
       <PocketTools kind={place.kind} board={board+":"+id}/>:
       place.kind==="todo"||render
         ? <StationDraft kind={place.kind} storage={board+":"+id} render={render??checklist}/>
         : place.kind==="board"||place.kind==="library"||place.kind==="data"
           ? <div className="d36-body" data-canvas-scroll="" data-inside-tool={place.kind}>
               <ResourceEditor station={place.kind} exitRef={exitRef} onClose={done}/>
             </div>
           : <p role="status">暂不支持此工具，请返回选择其他来源。</p>}
 </div>
}
