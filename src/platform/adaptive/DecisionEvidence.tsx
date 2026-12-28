import {useEffect,useRef,useState} from "react";
import type {DecisionKind} from "../../lib/service/adaptive/effects";
import {tr} from "../../en/tr";
import {isAllocation,isCandidateId,type Mode} from "./evidence";
import {rateDecision} from "./reports";
import "./evidence.css";

export function modeLabel(mode:Mode){
  if(mode==="tool")return tr("工具主导","Tool-led");
  if(mode==="hybrid")return tr("工具与模型协同","Tool and model");
  return tr("模型自主","Model-led");
}

function Rating({kind,receipt}:{kind:DecisionKind;receipt:string}){
  const [status,setStatus]=useState<"ready"|"waiting"|"recorded"|"expired">("ready");
  const current=useRef<AbortController>();
  useEffect(()=>()=>current.current?.abort(),[]);
  const rate=async()=>{
    if(current.current)return;
    const owner=current.current=new AbortController();
    setStatus("waiting");
    const result=await rateDecision(kind,receipt,owner.signal).catch(()=>undefined);
    if(owner.signal.aborted)return;
    current.current=undefined;
    setStatus(result==="recorded"?"recorded":result==="cancelled"?"ready":"expired");
  };
  const title=kind==="board"?tr("评价初始布景","Rate initial layout"):
    kind==="resources"?tr("评价这次排序","Rate ranking"):tr("评价任务分工","Rate task suggestion");
  return <div className="ae-rating" role="status">
    {status==="recorded"?tr("已记录评价，仅用于本次会话。","Feedback recorded for this session."):
      status==="expired"?tr("这次评价未记录。","Feedback was not recorded."):
      <button type="button" disabled={status==="waiting"} onClick={()=>void rate()}>{title}</button>}
  </div>;
}

export function DecisionEvidence({value,kind}:{value:unknown;kind?:DecisionKind}){
  if(!isAllocation(value))return null;
  const source={
    none:tr("无模型参与","No model involved"),builtin:tr("内置模型","Built-in model"),
    local:tr("本地模型","Local model"),cloud:tr("云端模型","Cloud model")
  }[value.source];
  const batch=value.steps.find(step=>step.total>0);
  return <section className="db-evidence" data-allocation={value.mode} data-model-source={value.source}>
    <header><strong>{modeLabel(value.mode)}</strong><span>{source}</span></header>
    <p>{value.reason}</p>
    <div className="ae-stats">
      <span>{tr("本次调用","Calls")} {value.calls} / {value.budget}</span>
      {batch&&<span>{value.reused?tr("沿用已有评估","Previous evaluation"):tr("本批评估","Batch evaluation")} · {Math.round(batch.ms)} ms</span>}
    </div>
    {value.steps.map((step,i)=><div className="ae-step" data-allocation-step={step.mode} key={i}>
      <div><b>{step.name}</b><span>{modeLabel(step.mode)}</span></div>
      <div className="ae-stats">
        <span>{step.total?tr("合成题通过 ","Probe passes ")+step.passed+" / "+step.total:tr("模型能力未知","Model capability unknown")}</span>
        {step.observed&&(step.observed.accepted+step.observed.rejected>0)&&
          <span>{tr("近期采纳 ","Recent accepts ")}{step.observed.accepted}{tr("，拒绝 ",", rejects ")}{step.observed.rejected}</span>}
        <span>{step.verified?tr("本次核验通过","Verified this run"):tr("本次未通过核验","Not verified")}</span>
      </div>
      {step.fallback&&<p data-allocation-fallback="">{tr("回退原因 · ","Fallback · ")}{step.fallback}</p>}
    </div>)}
    {kind&&value.mode!=="tool"&&isCandidateId(value.feedbackId)&&
      <Rating key={value.feedbackId} kind={kind} receipt={value.feedbackId}/>}
  </section>;
}

export function DecisionReceipt({kind,value}:{kind:"plan"|"resources";value:unknown}) {
  if(!isAllocation(value))return null;
  const title=kind==="plan"?tr("任务分工","Task allocation"):tr("资源排序","Resource ranking");
  return <details className="ae-receipt" data-decision={kind}>
    <summary>{title} · {modeLabel(value.mode)}</summary>
    <DecisionEvidence value={value} kind={kind}/>
  </details>;
}
