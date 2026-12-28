import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import type {Launch} from "./GeneratedHost";
import type {ModuleRef} from "../../lib/service/platform/contract";
import type {Route} from "../navigation";
import {Portal} from "../Portal";
import {perform} from "./data";
import {Workspace} from "./Workspace";
import "./studio.css";

export type Session=Launch&{id:string;title:string;moduleId?:string};
type Start=Launch&{moduleId?:string;title?:string};
type Props={request?:Launch;quiet:boolean;close:()=>void};

export default function Studio({request,quiet,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const opened=useRef<Launch>();
  const [sessions,set]=useState<Session[]>([]);
  const [active,select]=useState("");
  const [confirm,discard]=useState(false);
  const [route,navigate]=useState<Route>();
  const current=sessions.find(s=>s.id===active);
  const choose=(id:string)=>{discard(false);select(id)};
  const start=(item:Start)=>{
    const session={...item,id:crypto.randomUUID(),title:item.title||"新模块"};
    set(old=>[...old,session]);choose(session.id);
  };
  const end=()=>{
    const others=sessions.filter(s=>s.id!==active);
    set(others);choose(others.at(-1)?.id??"");
  };
  useLayoutEffect(()=>{
    if(!request){opened.current=undefined;return}
    if(opened.current!==request){
      opened.current=request;
      if(request.library)choose("");
      else start(request);
    }
    const box=dialog.current!;
    if(!box.open)box.showModal();
    return ()=>box.close();
  },[request]);
  const visible=!!request&&!route;
  return createPortal(<dialog ref={dialog} className="gm-shell" data-module-studio="" aria-label="我的工作模块"
    onCancel={e=>{e.preventDefault();if(!route)close()}} onKeyDown={e=>{if(e.key==="Escape")e.stopPropagation()}}>
    {route&&<div className="gm-authority" data-module-original={route.to}>
      <Portal route={route} state="ready" navigate={navigate} onClose={()=>navigate(undefined)} retry={()=>navigate(undefined)}/>
    </div>}
    <div className="gm-frame" hidden={!!route}>
      <header className="gm-bar">
        <button data-module-minimize="" onClick={close}>收起</button>
        <button data-module-saved="" aria-pressed={!active} onClick={()=>choose("")}>我的模块</button>
        <nav aria-label="本次打开的模块">
          {sessions.map(item=><button data-module-tab="" key={item.id} aria-pressed={item.id===active}
            onClick={()=>choose(item.id)} title={item.title}>{item.title}</button>)}
        </nav>
        <span data-bean-anchor="" data-bean-kind="generated" data-module-owner={active}/>
        <button data-module-new="" onClick={()=>start({goal:""})}>＋ 新建</button>
        {current&&<button aria-label="结束当前模块" data-module-close="" onClick={()=>discard(!confirm)}>结束</button>}
      </header>
      {confirm&&<div className="gm-confirm" role="alert">结束将清除本次输入与结果。已保留的结构仍可使用。
        <button onClick={()=>discard(false)}>继续编辑</button><button data-module-discard="" onClick={end}>确认结束</button>
      </div>}
      {visible&&!current&&<Library quiet={quiet} start={start}/>}
      {sessions.map(item=><Workspace key={item.id} session={item} active={visible&&active===item.id} quiet={quiet}
        rename={title=>set(old=>old.map(s=>s.id===item.id?{...s,title}:s))} navigate={to=>navigate({to})}
        continueWith={source=>start({goal:"",source})}/>)}
    </div>
  </dialog>,document.body);
}

function Library({start,quiet}:{start:(item:Start)=>void;quiet:boolean}){
  const [items,load]=useState<ModuleRef[]>([]);
  const [issue,note]=useState("正在读取已保留的模块…");
  const [pending,ask]=useState("");
  const [busy,wait]=useState(false);
  const current=useRef<{id:string;controller:AbortController;removing:boolean}>();
  useEffect(()=>{
    const view={id:crypto.randomUUID(),controller:new AbortController(),removing:false};
    current.current=view;
    const {signal}=view.controller;
    load([]);ask("");wait(false);note("正在读取已保留的模块…");
    void perform(view.id,{event:"list"},quiet,signal).then(reply=>{
      if(!signal.aborted){load(reply.modules??[]);note("")}
    }).catch(e=>{if(!signal.aborted)note(e.message)});
    return ()=>{
      current.current=undefined;
      view.controller.abort();
      // Detaching the renderer cannot cancel an IPC operation already in
      // flight. Revoke only this library view's outstanding native approval.
      if(view.removing)void perform(view.id,{event:"leave"},false).catch(()=>{});
    };
  },[quiet]);
  const forget=async(moduleId:string)=>{
    const view=current.current;
    if(!view||view.removing||quiet||view.controller.signal.aborted)return;
    const {signal}=view.controller;
    view.removing=true;wait(true);
    try{
      await perform(view.id,{event:"forget",moduleId},quiet,signal);
      if(signal.aborted)return;
      load(old=>old.filter(m=>m.id!==moduleId));ask("");note("已移除保存的结构。");
    }catch(e){if(!signal.aborted)note((e as Error).message)}
    finally{view.removing=false;if(!signal.aborted)wait(false)}
  };
  return <section className="gm-body" data-module-collection="">
    <h2>我的模块</h2><p>点上方名称，回到本次打开的任务。保留的模块只带结构，使用时重新填入材料。</p>
    {issue&&<p role="status">{issue}</p>}
    {!items.length&&!issue&&<p>还没有保留的模块。新建一个，说说要得到什么。</p>}
    <div className="gm-grid">{items.map(m=><section className="gm-card" key={m.id}>
      <h3>{m.title}</h3><p>{m.summary}</p>
      <button className="gm-primary" data-module-load="" disabled={busy} onClick={()=>start({goal:"",title:m.title,moduleId:m.id})}>使用</button>
      {pending===m.id?<><button disabled={busy} onClick={()=>ask("")}>取消</button>
        <button data-module-confirm-forget="" disabled={busy} onClick={()=>void forget(m.id)}>确认移除已保留的结构</button></>:
        <button data-module-forget="" onClick={()=>ask(m.id)}>移除</button>}
    </section>)}</div>
  </section>;
}
