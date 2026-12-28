import {useEffect,useMemo,useRef,useState} from "react";
import {feedbackHost} from "../../lib/unifiedFeedback";
import type {CoachProps} from "./CoachProps";
import {ServiceCoach} from "./ServiceCoach";

type Access={key:string;level:number;local:boolean};

// Recheck only on activation, a different primary capability or a permission
// change. Passive reads have no task data and may lose to a user action.
export function CoachSlot(props:CoachProps&{blocked?:boolean}){
  const {taskId,active,quiet,busy,domain,act}=props;
  const [revision,refresh]=useState(0);
  const [access,update]=useState<Access>();
  const request=useRef(act);
  request.current=act;
  const permitted=useMemo(()=>!quiet&&feedbackHost(),[active,quiet,revision]);
  const enabled=active&&permitted;
  const key=JSON.stringify([taskId,domain,props.design.version,revision]);
  const known=access?.key===key;
  useEffect(()=>{
    function invalidate(){
      update(undefined);
      refresh(n=>n+1);
    }
    window.addEventListener("dongbean:platform-permission",invalidate);
    window.addEventListener("playmate:profile-reset",invalidate);
    return ()=>{
      window.removeEventListener("dongbean:platform-permission",invalidate);
      window.removeEventListener("playmate:profile-reset",invalidate);
    };
  },[]);
  useEffect(()=>{
    if(!enabled){update(undefined);return}
    if(busy||known)return;
    let live=true;
    queueMicrotask(async()=>{
      if(!live)return;
      const reply=await request.current({event:"status"});
      if(!live||!feedbackHost())return;
      // A failed read cannot enable a proactive suggestion.
      if(reply?.ok&&reply.taskId===taskId&&typeof reply.paused==="boolean")
        update({key,level:reply.level??0,local:reply.scope==="local"});
    });
    return ()=>{live=false};
  },[key,enabled,busy,known,taskId]);
  if(!permitted||props.blocked)return null;
  return <ServiceCoach key={JSON.stringify([taskId,domain,revision])} {...props} level={known?access.level:0} local={known&&access.local}
    known={known} refresh={()=>refresh(n=>n+1)}/>;
}
