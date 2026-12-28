import {createContext,lazy,Suspense,useContext,useEffect,useState,type ReactNode} from "react";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {subscribeEngineInterrupt} from "../engineGateway";

export type Launch={goal:string;source?:string;files?:File[];library?:boolean;active?:string};
type API={quiet:boolean;allowed:()=>boolean;launch:(request:Launch)=>void};
const Context=createContext<API>({quiet:true,allowed:()=>false,launch:()=>{}});
export const useGenerated=()=>useContext(Context);
const Studio=lazy(()=>import("./Studio"));

// The session lives above the island, canvas and all nested surfaces. A
// minimised module stays in memory only and never owns the underlying draft.
export function GeneratedHost({children,enabled,quiet}:{children:ReactNode;enabled:boolean;quiet:boolean}){
  const [request,launch]=useState<Launch>();
  const [version,reset]=useState(0);
  const [started,start]=useState(false);
  const allowed=()=>enabled&&!quiet&&feedbackHost()&&!document.querySelector(
    "[data-haven-resting],[data-service-recording=true],[data-guard-draft][open],[data-private-start]");
  useEffect(()=>{
    const stop=()=>{launch(undefined);start(false);reset(v=>v+1)};
    const off=subscribeEngineInterrupt(stop);
    window.addEventListener("playmate:profile-reset",stop);
    return ()=>{off();window.removeEventListener("playmate:profile-reset",stop)};
  },[]);
  return <Context.Provider value={{allowed,quiet,launch:value=>{
    if(allowed()){launch(value);start(true)}
  }}}>
    {children}
    {started&&enabled&&<Suspense fallback={<div className="db-load" role="status">正在准备工作模块…</div>}>
      <Studio key={version} request={request} quiet={quiet} close={()=>launch(undefined)}/>
    </Suspense>}
  </Context.Provider>;
}
