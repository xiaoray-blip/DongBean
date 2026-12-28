import {useEffect,useRef,useState} from "react";
import {tr} from "../../en/tr";
import {capabilities,discardCandidate} from "./reports";
import {isCandidateId,type CapabilityKind,type Report} from "./evidence";
import {DecisionEvidence,modeLabel} from "./DecisionEvidence";

export function CapabilityHistory(){
  const [opened,toggle]=useState(false);
  const [version,refresh]=useState(0);
  const [reports,show]=useState<Report[]>([]);
  const [message,notify]=useState("");
  const [busy,wait]=useState(false);
  const request=useRef<AbortController>();
  useEffect(()=>{
    if(!opened)return;
    const controller=new AbortController();
    request.current=controller;
    wait(true);
    notify("");
    void capabilities(controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      show(result??[]);
      if(!result)notify(tr("当前无法读取评估记录。","Evaluation history is unavailable."));
      else if(!result.length)notify(tr("暂无任务记录，模型的分步能力尚未确定。","No task history. Step capabilities are unknown."));
      wait(false);
    });
    return ()=>request.current?.abort();
  },[opened,version]);
  async function discard(kind:CapabilityKind,candidateId?:string){
    if(!isCandidateId(candidateId))return;
    const controller=new AbortController();
    request.current=controller;
    wait(true);
    const removed=await discardCandidate(kind,candidateId,controller.signal);
    if(controller.signal.aborted)return;
    if(removed)show(current=>current.filter(r=>r.kind!==kind||r.allocation.candidateId!==candidateId));
    notify(removed?tr("已撤回候选，后续任务重新评估。","Candidate removed. Future tasks will be reassessed."):
      tr("没有撤回任何候选。请刷新记录。","Nothing was removed. Refresh the history."));
    wait(false);
  }
  const labels={plan:tr("需求识别","Planning"),resources:tr("资源发现","Resource discovery"),study:tr("阅读","Reading"),compare:tr("表格","Tables"),create:tr("工坊","Tools"),board:tr("三维布景","3D scenes")};
  return <details className="mm-card ae-history" data-capabilities="" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>{tr("自动分工与核验记录","Automatic allocation and verification")}</summary>
    {opened&&<>
      <div className="mm-line">
        <small>{tr("按任务步骤评估所用模型。查看记录不会调用模型。","Capabilities are assessed per step. Viewing history makes no model calls.")}</small>
        <button type="button" disabled={busy} onClick={()=>refresh(v=>v+1)}>{tr("刷新记录","Refresh")}</button>
      </div>
      {(busy||message)&&<span role="status">{busy?tr("正在更新…","Updating…"):message}</span>}
      {reports.map(({kind,allocation})=><details key={kind} data-capability-kind={kind}>
        <summary>{labels[kind]} · {modeLabel(allocation.mode)}{allocation.historyOnly&&tr(" · 历史记录"," · History")}</summary>
        {allocation.historyOnly&&<small>{tr("当前通道未通过复核。这条记录仅供查看和撤回。","This route could not be verified. You can still view or withdraw this past result.")}</small>}
        <DecisionEvidence value={allocation}/>
        {allocation.alternative&&<div className="mm-line">
          <small>{allocation.alternative}</small>
          <button type="button" data-discard-candidate={kind} disabled={busy||!isCandidateId(allocation.candidateId)}
            onClick={()=>void discard(kind,allocation.candidateId)}>{tr("撤回候选","Remove candidate")}</button>
        </div>}
      </details>)}
    </>}
  </details>;
}
