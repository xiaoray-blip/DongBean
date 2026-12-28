import {useEffect,useRef,useState} from "react";
import {isEnglishLocale} from "../../lib/appLocale";
import {invokeBackendEngine} from "../engineGateway";

type State="idle"|"confirming"|"queued"|"preparing"|"ready"|"deferred";
type Reply={ok:boolean;state:State;available?:boolean};
const call=(event:"queue"|"stop"|"status")=>
  invokeBackendEngine<Reply>("serviceAgent",{action:"prepareBase",event});

// Clicking prepares the unadapted base once. Merely opening this panel
// never starts a model, creates a session, reads a file or asks for consent.
export function BaseWarmup({disabled=false}:{disabled?:boolean}){
  const [state,set]=useState<State>("idle");
  const [unavailable,mark]=useState(false);
  const revision=useRef(0);
  const en=isEnglishLocale();
  const working=state==="queued"||state==="preparing"||state==="confirming";
  const apply=(result:Reply|null,version:number)=>{
    if(version!==revision.current)return;
    mark(!result?.ok||result.available===false);
    set(result?.ok?result.state:"idle");
  };
  useEffect(()=>()=>{revision.current++},[]);
  useEffect(()=>{
    if(state!=="queued"&&state!=="preparing"&&state!=="ready")return;
    let stopped=false;
    const version=revision.current;
    let timer:number;
    async function refresh(){
      const current=await call("status");
      if(stopped||version!==revision.current)return;
      apply(current,version);
      timer=window.setTimeout(refresh,state==="ready"?5000:1000);
    }
    timer=window.setTimeout(refresh,state==="ready"?5000:1000);
    return ()=>{stopped=true;window.clearTimeout(timer)};
  },[state]);
  if(typeof window==="undefined"||!window.dongBeanEngine)return null;
  const toggle=async()=>{
    const version=++revision.current;
    set(working?"idle":"confirming");
    mark(false);
    apply(await call(working?"stop":"queue"),version);
  };
  const note=unavailable?(en?"Local model unavailable":"本机模型暂不可用"):
    state==="deferred"?(en?"Load deferred":"本次预热已暂停"):
    state==="ready"?(en?"Local base ready":"本机基础模型已就绪"):"";
  return <div data-base-warmup={state}>
    {state!=="ready"&&<button type="button" disabled={disabled&&!working} onClick={()=>void toggle()}
      title={en?"No messages or personal adapters are loaded":"仅加载基础模型，不带入对话或个人适配器"}>
      {working?(en?"Stop loading":"停止预热"):(en?"Preload local model":"预热本机模型")}
    </button>}
    <small aria-live="polite">{note}</small>
  </div>;
}
