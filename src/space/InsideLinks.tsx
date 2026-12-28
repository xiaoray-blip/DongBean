import {lazy, Suspense, useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {useProfileAccess} from "../lib/useProfileAccess";
import {currentScope} from "./discoverySession";
import {insideApp,canVisit,type Session} from "./insideApps";
import {cleanPage} from "./workDiscovery";
import "./workSources.css";

const Surface = lazy(() => import("./WorkSources").then(m => ({default: m.Surface})));

function InsideDialog({session,exit}:{session:Session;exit:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const editor=useRef<()=>void>();
 const close=()=>editor.current?editor.current():exit();
 useEffect(()=>{
   const node=ref.current!;
   node.showModal();
   return ()=>node.close();
 },[]);
 return createPortal(<dialog className="db-inside-dialog" data-inside-dialog="" aria-label={session.place.label}
   ref={ref} onCancel={e=>{e.preventDefault();close()}}>
   <Suspense fallback={<button onClick={exit}>正在打开，返回</button>}>
     <Surface session={session} board="monitor" exit={close} exitRef={editor} done={exit} backLabel="返回" help/>
   </Suspense>
 </dialog>,document.body)
}

export function InsideLinks(){
 const profile=useProfileAccess();
 const [current,open]=useState<Session>();
 const [error,report]=useState("");
 useEffect(()=>{
   open(undefined);
   const site=(address:unknown)=>{
     if(document.querySelector("[data-inside-dialog]"))return;
     if(!currentScope(profile)){report("当前隐私设置下无法访问网页。");return}
     const url=typeof address==="string"?cleanPage(address):"";
     if(!url||!canVisit(url)){report("地址不可用或已在偏好里屏蔽。");return}
     const title=new URL(url).hostname;
     open({id:url,place:{kind:"web",label:title,web:{title,url,detail:""}}});
   };
   const link=(e:Event)=>site((e as CustomEvent).detail);
   const app=(e:Event)=>{
     if(document.querySelector("[data-inside-dialog]"))return;
     const id=(e as CustomEvent).detail;
     const place=typeof id==="string"?insideApp(id):undefined;
     if(!place||place.kind==="charmap"||!currentScope(profile)||place.kind==="web"&&!canVisit(place.web.url)){
       report("当前设置下无法在咚豆内使用此应用。");return
     }
     open({id,place});
   };
   const off=window.dongBeanWork?.onLink(site);
   const stop=window.dongBeanEngine?.onInterrupted?.(()=>open(undefined));
   window.addEventListener("dongbean:inside-link",link);
   window.addEventListener("dongbean:inside-app",app);
   return ()=>{off?.();stop?.();window.removeEventListener("dongbean:inside-link",link);window.removeEventListener("dongbean:inside-app",app)};
 },[profile]);
 useEffect(()=>{if(error){const t=setTimeout(()=>report(""),3500);return ()=>clearTimeout(t)}},[error]);
 return <>{current&&!profile.privacyMode&&<InsideDialog key={current.id} session={current} exit={()=>open(undefined)}/>}{error&&<div role="status" className="db-link-error">{error}</div>}</>;
}
