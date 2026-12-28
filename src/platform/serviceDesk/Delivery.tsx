import {useEffect, useRef, useState, type ReactNode} from "react";
import type {Choices} from "../../lib/serviceDetails";
import type {DeskAction, DeskMethod} from "../../lib/serviceDesk";
import {Mark} from "../Valley";
import {DecisionEvidence} from "../adaptive/DecisionEvidence";
import {reportAgent, type AgentRun} from "../serviceAgent";
import {downloadLocal} from "../localDownload";
import type {Task} from "./contracts";
import {tr} from "../../en/tr";

export function Export({children,name,data,report,method,onSaved,type="text/plain;charset=utf-8",disabled=false,extra=false}:{
  children:ReactNode; name:string; data:string|Blob; report:(event:"export",method?:DeskMethod)=>void; type?:string; disabled?:boolean; extra?:boolean;
  method?:DeskMethod; onSaved?:()=>void;
}){
  const [status,notice]=useState("");
  const [pending,wait]=useState(false);
  const active=useRef(true);
  const latest = useRef(data);
  latest.current = data;
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[]);
  useEffect(()=>notice(""),[data]);
  function save(){
    const bridge=window.dongBeanEngine?.onLocalDownload;
    if(bridge){wait(true);notice("")}
    downloadLocal(data instanceof Blob?data:new Blob([data],{type}),name,state=>{
      if(state==="saved"){onSaved?.();report("export",method)}
      if(active.current){
        wait(false);
        // A previous download can finish while the user is editing a new result.
        if (latest.current !== data) return;
        notice(state==="saved"?"已保存":state==="cancelled"?"已取消保存":state==="failed"?"未能保存，请重试。":bridge?"请检查下载记录。":"");
      }
    });
  }
  return <><button type="button" className={extra?"":"sd-accent"} disabled={disabled||pending}
    data-service-export={name} onClick={save}><Mark name="down" n={16}/>{pending?"等待保存…":children}</button>
    {status&&<small role="status" data-export-status="">{status}</small>}</>;
}

export function MethodHint({children,reset}:{children:ReactNode;reset:()=>void}){
  return <div className="sd-line sd-preference" data-service-preference="">
    <span>{children}</span>
    <button className="sd-link" data-service-reset="" onClick={reset}>恢复初始设置</button>
  </div>;
}

export function Receipt({run,version}:{run?:AgentRun<unknown>;version?:AgentRun<unknown>["editorVersion"]}){
  if(!run)return null;
  return <details className="sd-receipt" data-agent-route={run.route} data-agent-verified={run.verified}>
    <summary><Mark name="check" n={15}/> {run.route==="reuse"?"沿用工具，已重新核对":run.route==="create"?"工具已通过测试":"已核对"} <Mark name="down" n={14}/></summary>
    <ol>{run.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
    {version&&<small data-agent-version="">{tr("本次目标 ","Goal ")}{version.goal}
      {tr(" · 已确认设置第 "," · Confirmed settings v")}{version.revision}
      {tr(" 版 · 计算结果核验于第 "," · Calculation verified on v")}{version.verifiedRevision}{tr(" 版","")}</small>}
    <DecisionEvidence value={run.allocation}/>
  </details>;
}
export function feedbackFor(run:AgentRun<unknown>|undefined,report:Task["report"],example=false,snapshot?:Choices,artifact?:"tool"):(event:DeskAction,method?:string)=>void{
  return (event,method)=>{
    if(example)return;
    if(run){
      if(run.detailSignal?.aborted)return;
      const saved=run.detailSignal?snapshot:undefined;
      void reportAgent(run,event,method as DeskMethod,saved,artifact);
      return;
    }
    report(event,method);
  };
}
