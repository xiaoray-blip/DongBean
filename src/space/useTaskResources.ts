import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import type {Kind} from "../lib/living";
import type {WorldTask} from "../lib/worldNeeds";
import {applyWebProxyConfig} from "../lib/hostBridge";
import {subscribeProfileAccess,type ProfileAccess} from "../lib/profileAccess";
import {loadState} from "../lib/store";
import type {Allocation} from "../platform/adaptive/evidence";
import {invokeBackendEngine} from "../platform/engineGateway";
import {currentScope,startDiscovery} from "./discoverySession";
import {bridgeCeiling,resourceLease} from "../lib/service/resourceTiming";
import {waitUntil} from "../lib/service/cycle/limits";
import {canVisit,insideApp,type Session} from "./insideApps";
import {cleanPage} from "./workDiscovery";
import {workTopic} from "./workTopics";
import {matchesBatch,type ResourceFeedback} from "./resourceFeedback";

export type ResourceKind = WorldTask | Kind | "draw";
export type Resource = {
  id:string;
  preview?:boolean;
  source:"index"|"public"|"network"|"app";
  title:string;
  detail:string;
  reason:string;
  url?:string;
  appId?:string;
  observed?:boolean;
  learned?:boolean;
  useful?:boolean;
  kept?:boolean;
  dismissed?:boolean;
};
export type Plan = {
  allocation?:Allocation;
  ok:boolean;
  session?:string;
  preview?:boolean;
  topic:string;
  reason:string;
  scope:"session"|"local";
  items:Resource[];
  networkError?:string;
};
export type Outcome = "open"|"leave"|"used"|"keep"|"useful"|"dismiss"|"undo"|"forget";
export type Access = {apps:boolean;network:boolean};
type Input = {
  profile:ProfileAccess;
  active:boolean;
  kind:ResourceKind;
  text?:string;
  refresh:number;
  access:Access;
};

// Never derive a guest URL from a goal, document, selection or station draft.
// Installed tools are resolved through the same fixed adapters as manual opens.
export function resolveResource(item:Resource,access:Access):Session|undefined {
  if(item.source==="app"){
    const id=item.appId;
    const place=access.apps && id ? insideApp(id) : undefined;
    if(!place || !id || place.kind==="web"&&!canVisit(place.web.url))return;
    return {id,place};
  }
  if(item.source==="network"&&!access.network)return;
  const url=item.url && cleanPage(item.url);
  if(!url || !canVisit(url))return;
  const web={url,title:item.title,detail:item.detail};
  return {id:url,place:{kind:"web",web,label:item.title}};
}

function blockedHosts(){
  const {hostBlockedAt,hostCooldownUntil}=loadState().homeBrowsePrefs;
  return Array.from(new Set([...Object.keys(hostBlockedAt),
    ...Object.keys(hostCooldownUntil).filter(h=>hostCooldownUntil[h]>Date.now())]));
}

export function useTaskResources({profile,active,kind,text,refresh,access}:Input) {
  const [plan,show]=useState<Plan>();
  const [status,say]=useState("");
  const [loading,wait]=useState(false);
  const {apps,network}=access;
  const session=plan?.session;
  const current=useRef<Plan>();
  useLayoutEffect(()=>{
    current.current=plan;
    return ()=>{current.current=undefined};
  },[plan]);

  useEffect(()=>{
    let closed=false;
    const controller=new AbortController();
    let cancelSearch:(()=>void)|undefined;
    let localKey:string|undefined,preparing:string|undefined;
    let unsubscribe:(()=>void)|undefined;
    const valid=()=>!closed && !document.hidden && currentScope(profile);
    const {call,leave}=resourceLease(controller.signal,async key=>window.dongBeanWork?.leave(key));
    function stop(){
      if(closed)return;
      closed=true;
      current.current=undefined;
      controller.abort();
      cancelSearch?.();
      unsubscribe?.();
      document.removeEventListener("visibilitychange",visibility);
      if(localKey)void leave(localKey).catch(()=>{});
      if(preparing)void leave(preparing).catch(()=>{});
    }
    function visibility(){if(document.hidden)stop()}
    function unavailable(message:string){say(message);wait(false)}
    async function prepare(){
      const within=(ms:number)=>AbortSignal.any([controller.signal,AbortSignal.timeout(ms)]);
      const state=await invokeBackendEngine<{safeStart:boolean}>("recovery36",{},{signal:within(160)});
      if(!valid())return;
      if(state?.safeStart!==false)return unavailable("安全启动或服务未连接，查找已暂停。");
      const excludeHosts=blockedHosts();
      // Never forward the caller's text. Only the catalog's public label is sent.
      const topic=text?workTopic(kind,text).query:undefined;
      // A checked public shelf can be used before a scan or consent dialog.
      // It has no feedback receipt. Keep the extended results independent.
      if(network||apps){
        preparing=crypto.randomUUID();
        const seed=await call(preparing,180,signal=>invokeBackendEngine<Plan>("serviceAgent",{
          action:"resources",kind,key:preparing,catalogOnly:true,
          text:topic,excludeHosts:excludeHosts.slice(0,64)
        },{signal}));
        if(!valid())return;
        preparing=undefined;
        if(seed?.ok&&seed.preview&&!seed.session&&Array.isArray(seed.items)&&seed.items.length&&
           seed.items.every(item=>item.preview&&item.source==="public"&&!!resolveResource(item,access)))show(seed);
      }
      const request=(key:string,online:boolean)=>call(key,bridgeCeiling(apps,online),signal=>invokeBackendEngine<Plan>("serviceAgent",{
        action:"resources",kind,key,apps,network:online,networkConsent:online && profile.online,refresh:refresh>0,
        text:topic,excludeHosts:excludeHosts.slice(0,64)
      },{signal}));
      function publish(data:Plan|null){
        if(!valid())return;
        if(!data?.ok||!Array.isArray(data.items))return unavailable("本次未找到资料，稍后可重试。");
        show(data);
        const added=data.items.filter(item=>item.source==="network").length;
        const problem=data.networkError;
        if(problem==="denied")unavailable("未授权联网，保留当前推荐。");
        else if(problem==="paused"||problem==="busy")unavailable("联网查找已暂停，保留当前推荐。");
        else if(problem)unavailable("联网查找失败，仍可使用本机资料。");
        else if(network)unavailable(added?"已联网补充 "+added+" 项资料":"未找到额外资料，保留当前推荐。");
        else unavailable(apps?"已查本机应用与索引":"仅查本机索引");
      }
      if(network && !profile.webProxyPrefs.enabled && excludeHosts.length<=64){
        cancelSearch=startDiscovery({
          profile,once:!profile.online,
          confirmProxy:()=>waitUntil(controller.signal,performance.now()+1_000,
            ()=>applyWebProxyConfig(profile.webProxyPrefs)).catch(()=>false),
          discover:key=>request(key,true),leave
        },publish,reason=>{
          if(!valid() || reason==="done")return;
          unavailable(reason==="offline"?"未能确认网络配置。":"本次联网已停止。");
        });
      }else{
        localKey=crypto.randomUUID();
        publish(await request(localKey,false));
        if(valid()&&network)say("无法安全应用当前设置，已限制为本机查找。");
      }
    }
    show(undefined);
    say("");
    wait(false);
    if(!active || !valid())return;
    wait(true);
    document.addEventListener("visibilitychange",visibility);
    unsubscribe=subscribeProfileAccess(profile,stop);
    if(!closed)void prepare().catch(()=>{if(valid())unavailable("未能准备资料，可稍后重试。")});
    return stop;
  },[profile,active,kind,text,apps,network,refresh]);

  const send=useCallback(async(item:Resource,event:Outcome,webContentsId?:number)=>{
    if(item.preview||!session||event!=="leave"&&(!currentScope(profile)||current.current?.session!==session||
      !current.current.items.some(row=>row.id===item.id&&!row.preview)))return null;
    if(event==="used" && current.current?.scope!=="local")return null;
    const result=await invokeBackendEngine<ResourceFeedback>("serviceAgent",{
      action:"resourceOutcome",session,id:item.id,event,...(webContentsId?{webContentsId}:{})
    });
    const active=current.current;
    if(!result?.ok || !active || !currentScope(profile) || active.session!==session)return null;
    if(event==="leave"||event==="open")return result;
    if(!matchesBatch(active,result))return null;
    // A preference change may produce a different ranking. Do not offer a
    // rating for the initial ranking while displaying a later ordering.
    show(previous=>previous?.session===session?{...previous,items:result.items!,
      allocation:result.recorded?undefined:previous.allocation}:previous);
    return result;
  },[session,profile]);
  return {plan,status,loading,send};
}
