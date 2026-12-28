import {TaskWebView} from "./TaskWebView";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {files,rememberSource,type Choices,type Source} from "./videoSources";
import "./videoStation.css";

export type VideoEntry={choices:Choices;key:string};
type Guest=HTMLElement&{canGoBack():boolean;goBack():void;reload():void;setAudioMuted(muted:boolean):void;getURL():string};
type Request={source:Source;seq:number};
type Status="waiting"|"web"|"local"|"failed";
export function VideoStation({entry,active,local}:{entry:VideoEntry;active:boolean;local:(active:boolean)=>ReactNode}){
 const {choices:{pending,sources},key}=entry;
 const best=sources[0];
 const [request,load]=useState<Request>(),[stage,set]=useState<Status>("waiting");
 const [problem,report]=useState(""),[ready,show]=useState(false),[back,canBack]=useState(false);
 const [visited,keep]=useState(false),[menu,expand]=useState(false);
 const sequence=useRef(0),guest=useRef<HTMLElement>(null);
 const live=useRef(active);live.current=active;
 const allowed=!request||sources.some(s=>s.id===request.source.id&&s.url===request.source.url);
 const source=allowed&&request?request.source:best;
 const panel=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   if(allowed)return;
   sequence.current++;expand(false);load(undefined);report("");set("waiting");
 },[allowed]);
 useEffect(()=>window.dongBeanEngine?.onInterrupted?.(()=>{
   sequence.current++;expand(false);load(undefined);report("");set("waiting");keep(false);
 }),[]);
 useEffect(()=>{
   if(!menu)return;
   const close=(e:Event)=>{if(!panel.current?.contains(e.target as Node))expand(false)};
   document.addEventListener("pointerdown",close,true);
   return ()=>document.removeEventListener("pointerdown",close,true);
 },[menu]);
 function start(item:Source){
   if(!active)return;
   const seq=++sequence.current;
   expand(false);load({source:item,seq});report("");show(false);canBack(false);
   if(item.mode==="local"){keep(true);set("local");return}
   set("web");
 }
 // Choosing a room does not authorize a site. Load only via the source
 // chooser or the named play button, never on entry or background resume.
 useEffect(()=>{
   if(active)return;
   expand(false);
   if(stage!=="local"){sequence.current++;load(undefined);report("");set("waiting")}
 },[active,stage]);
 useLayoutEffect(()=>{
   const el=guest.current as Guest|null;
   if(!active||!allowed||stage!=="web"||!el||!request)return;
   show(false);canBack(false);
   let settled=false,closed=false;
   const current=()=>!closed&&live.current&&sequence.current===request.seq;
   const update=()=>{if(current())try{canBack(el.canGoBack())}catch{}};
   const loaded=()=>{
     if(!current())return;
     try{if(!el.getURL().startsWith("https://"))return;el.setAudioMuted(false)}catch{return}
     settled=true;show(true);update();
   };
   const fail=(e?:Event)=>{
     const info=e as Event&{isMainFrame?:boolean;errorCode?:number};
     if(!current()||info?.isMainFrame===false||info?.errorCode===-3)return;
     closed=true;
     set("failed");report(info?.errorCode===-106?"网络已断开":"网页暂时无法打开");
   };
   const navigated=(e:Event)=>{
     const code=(e as Event&{httpResponseCode?:number}).httpResponseCode;
     if(code===404||(code??0)>=500)fail(e);else update();
   };
   const timer=window.setTimeout(()=>{if(!settled)fail()},18000);
   el.addEventListener("dom-ready",loaded);
   el.addEventListener("did-navigate",navigated);
   el.addEventListener("did-navigate-in-page",update);
   el.addEventListener("did-fail-load",fail);
   el.addEventListener("render-process-gone",fail);
   return ()=>{
     closed=true;clearTimeout(timer);
     el.removeEventListener("dom-ready",loaded);el.removeEventListener("did-navigate",navigated);
     el.removeEventListener("did-navigate-in-page",update);el.removeEventListener("did-fail-load",fail);
     el.removeEventListener("render-process-gone",fail);
     try{el.setAudioMuted(true)}catch{}
   };
 },[active,allowed,stage,request]);
 const select=(s:Source)=>{
   if(!active)return;
   rememberSource(key,s.id);
   if(s.id===source?.id&&(stage==="web"||stage==="local")){expand(false);return}
   start(s);
 };
 const alt=sources.find(s=>s.id!==source?.id&&s.mode!=="local");
 const waiting=stage==="waiting";
 return <section className="db-theater" data-video-stage={stage} data-provider={source?.id} aria-label="影音">
   <div className="db-theater-bar" ref={panel} onKeyDown={e=>{if(menu&&e.key==="Escape"){e.stopPropagation();expand(false)}}}>
     {back&&stage==="web"&&<button title="网页后退" aria-label="网页后退" onClick={()=>{try{(guest.current as Guest)?.goBack()}catch{}}}>←</button>}
     <button className="db-current-service" data-video-menu="" aria-expanded={menu} disabled={pending||!active} onClick={()=>expand(!menu)} title="切换来源">
       <i/>{source?.name||"正在匹配"}<svg width="12" height="8" viewBox="0 0 12 8"><path d="M1 1L6 6L11 1" stroke="currentColor" fill="none" strokeWidth="1.6"/></svg>
     </button>
     <span className="db-match-note" role="status">{problem||(source?.mode==="web"?"网页版 · "+source.reason:source?.reason)}</span>
     {stage==="web"&&ready&&source&&<button title="刷新当前页面" aria-label="刷新当前页面" onClick={()=>{try{(guest.current as Guest).reload()}catch{start(source)}}}>
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6"/></svg>
     </button>}
     {menu&&<div className="db-source-list" role="group" aria-label="切换影音来源">
       {[...sources].sort((a,b)=>Number(b.id==="local")-Number(a.id==="local")).map(s=><button key={s.id} disabled={!active} data-service={s.id} aria-pressed={s.id===source?.id} onClick={()=>select(s)}>
         <span>{s.name}</span><small>{s.mode==="local"?"内置播放":"网页版"}</small></button>)}
     </div>}
   </div>
   {visited&&<div className="db-local-media" hidden={stage!=="local"}>{local(active&&stage==="local")}</div>}
   {active&&allowed&&stage==="web"&&request&&<TaskWebView ref={guest} key={request.seq} src={request.source.url} visible={ready}/>}
   {stage!=="local"&&!(stage==="web"&&ready)&&<div className="db-watch">
     <div className="db-mini-tv"><svg width="67" height="56" viewBox="0 0 67 56" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M21 4l12 10L46 3M20 51v2M46 51v2"/><rect x="4" y="14" width="59" height="36" rx="9"/><path d="M29 25l12 7-12 7z" fill="currentColor" strokeLinejoin="round"/></svg></div>
     {waiting&&(!best||pending)?<strong>正在匹配影音来源…</strong>:waiting&&best?<button className="db-play-here" data-start-video="" onClick={()=>start(best)}>打开{best.name}</button>:
      stage==="failed"&&source?<><strong>{source.name} 暂时无法载入</strong><div>
       <button className="db-play-here" onClick={()=>start(source)}>重试</button>
       {alt&&<button onClick={()=>select(alt)}>换到{alt.name}</button>}<button onClick={()=>select(files)}>本地影音</button>
      </div></>:
       <strong>正在打开{source?.name}…</strong>}
    </div>}
 </section>;
}
