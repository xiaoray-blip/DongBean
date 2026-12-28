import {createContext,lazy,Suspense,useContext,useEffect,useState,type ReactNode} from "react";
import {subscribeEngineInterrupt} from "../engineGateway";
import type {Preset} from "./intent";
import type {Composition} from "./recipe";

const StudioPanel=lazy(()=>import("./StudioPanel"));
type Context={
  applied?:Composition;
  opened:boolean;
  simple:boolean;
  setSimple:(simple:boolean)=>void;
  open:(preset?:Preset)=>void;
};
const StudioContext=createContext<Context|undefined>(undefined);
export function useWorldStudio(){
  return useContext(StudioContext)??{opened:false,open:()=>{},applied:undefined,simple:false,setSimple:(_value:boolean)=>{}};
}

export function WorldBuild({before}:{before?:()=>void}){
  const studio=useContext(StudioContext);
  if(!studio)return null;
  return <button type="button" data-world-build="" aria-haspopup="dialog"
    onClick={()=>{before?.();studio.open()}}>三维布景</button>;
}

// A personal session owns its own undo history. No derived geometry is written
// to the profile, and closing a preview does not change the applied scenery.
export function WorldStudio({quiet,children}:{quiet:boolean;children:ReactNode}){
  const [simple,setSimple]=useState(()=>{try{return localStorage.getItem("db.home.view")==="simple"}catch{return false}});
  const [request,set]=useState<{preset?:Preset}>();
  const [history,remember]=useState<Composition[]>([]);
  const applied=history.at(-1);
  const close=()=>set(undefined);
  useEffect(()=>subscribeEngineInterrupt(close),[]);
  return <StudioContext.Provider value={{applied,simple,setSimple,opened:!!request,open:preset=>set({preset})}}>
    {children}
    {request&&<Suspense fallback={<div className="db-load" role="status">正在准备三维工具…<button onClick={close}>取消</button></div>}>
      <StudioPanel simple={simple} preset={request.preset} applied={applied} quiet={quiet} close={close}
        apply={next=>remember(old=>[...old.slice(-11),next])}
        undo={()=>remember(old=>old.slice(0,-1))}/>
    </Suspense>}
  </StudioContext.Provider>;
}
