import {useCallback,useEffect,useState,type ComponentProps,type ReactNode} from "react";
import {Surface} from "./WorkSources";
import {observeUse} from "./resourceFeedback";
import type {Outcome,Resource,Plan} from "./useTaskResources";

type Props=ComponentProps<typeof Surface>&{
  item:Resource;
  scope?:Plan["scope"];
  outcome:(item:Resource,event:Outcome,webContentsId?:number)=>Promise<boolean>;
  actions:(verified:boolean)=>ReactNode;
};

// Only a successfully loaded page or a visible native child can be evidence.
// A substitute editor, failed request or background tab never starts the clock.
export function ResourceGuest({item,scope,outcome,actions,...props}:Props) {
  const [guest,identify]=useState<{id?:number}>();
  const [verified,confirm]=useState(false);
  const ready=useCallback((id?:number)=>identify({id}),[]);
  const left=useCallback(()=>{identify(undefined);confirm(false)},[]);
  const resource=item.id;
  useEffect(()=>{
    if(!guest||!scope)return;
    let timer:number|undefined;
    let attempt=0;
    let present=false;
    function leave(){
      if(!present)return;
      present=false;
      attempt++;
      window.clearTimeout(timer);
      confirm(false);
      void outcome(item,"leave",guest?.id);
    }
    function check(){
      if(document.hidden || !document.hasFocus() ||
        document.querySelector("dialog[open]:not([data-task-dialog])"))return leave();
      if(present)return;
      present=true;
      const current=++attempt;
      void outcome(item,"open",guest?.id).then(ok=>{
        if(!ok||current!==attempt)return;
        confirm(true);
        timer=observeUse(scope,()=>{
          check();
          if(current===attempt)void outcome(item,"used",guest?.id);
        });
      });
    }
    check();
    const observer=new MutationObserver(check);
    observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:["open"]});
    document.addEventListener("visibilitychange",check);
    window.addEventListener("focus",check);
    window.addEventListener("blur",check);
    return ()=>{
      observer.disconnect();
      document.removeEventListener("visibilitychange",check);
      window.removeEventListener("focus",check);
      window.removeEventListener("blur",check);
      leave();
    };
  },[guest,resource,outcome,scope]);
  return <Surface {...props} ready={ready} left={left} controls={actions(verified)}/>;
}
