import {useEffect,useRef,useState} from "react";
import {perform} from "./data";
import type {StudyReport} from "../../lib/service/cycle/lab/program";
import type {Application} from "../../lib/service/cycle/research/runtime";
import {isEnglishLocale} from "../../lib/appLocale";

const topic={exact:"输入匹配与故障",intent:"建议干扰",continuity:"重复使用的步骤"};
const names={RE1:"小型分类器训练",RE2:"试算成本估算",RE3:"工具生成",RE4:"工作流组合",
  RE5:"去重算法",RE6:"技术规律",RE7:"交互策略",RE8:"面板布局",RE9:"实验检查顺序"};
const status={running:"研究中",finished:"本轮已结束",expired:"时间已到",stopped:"已停止"};
const verdict={passed:"样例验证通过",declined:"未通过验证","no-gain":"收益不足",blocked:"未授权",retry:"调整后再试",isolated:"同方案复核失配，已隔离"};
const en={
  topic:{exact:"Input and errors",intent:"Interruptions",continuity:"Repeated steps"},
  names:{RE1:"Small classifier",RE2:"Trial cost estimates",RE3:"List tool",RE4:"Workflow",RE5:"Deduplication",
    RE6:"Table sizing",RE7:"Suggestions",RE8:"Panel layout",RE9:"Check order"},
  status:{running:"Running",finished:"Finished",expired:"Time limit reached",stopped:"Stopped"},
  verdict:{passed:"Passed",declined:"Declined","no-gain":"No gain",blocked:"Permission required",retry:"Retry",isolated:"Isolated after a failed live check"}
};
type Props={hidden:boolean;taskId:string;runId:string;version:number;applied?:boolean;stopOnly?:boolean;onStop?:(remaining:boolean)=>void};

// A temporary layout is a local display option, never a stored preference.
// CSS checks the available container width again when the viewport changes.
export function ResearchUse({use}:{use:Application}){
  const english=isEnglishLocale(),{tsv,inference,layout}=use;
  return <div className="gm-applied" data-module-research-use="">
    {inference&&<small>{english?
      `The local trial cost model ran ${inference.calls} ${inference.calls===1?"time":"times"} using ${inference.units} hidden units per pass. The original model checked the first estimate using ${inference.referenceUnits} units.`:
      `本机用精简网络估算试算成本，共推理 ${inference.calls} 次，每次使用 ${inference.units} 个隐藏单元。首项另用原网络的 ${inference.referenceUnits} 个单元复核。`}</small>}
    {inference?.reused&&inference.avoidedUnits?<small>{english?
      `Reused verified estimates ${inference.reused} ${inference.reused===1?"time":"times"} in this run, saving ${inference.avoidedUnits} hidden unit calculations.`:
      `本轮另有 ${inference.reused} 次复用已核对的估算值，省去 ${inference.avoidedUnits} 次隐藏单元计算。`}</small>:null}
    {tsv&&<small>{english?
      `Verified ${tsv.count} TSV views, ${tsv.bytes} UTF-8 bytes before CSV export.`:
      `已复核 ${tsv.count} 份制表符分隔的数据，合计 ${tsv.bytes} 个 UTF-8 字节。导出 CSV 时大小会变化。`}</small>}
    {layout?.editor===4&&layout.results===8&&<label className="gm-pair-choice">
      <input type="checkbox" data-module-study-layout=""/>
      {english?"Give results two thirds of the space for this run. Clear to restore.":"本次并排核对时将结果区加宽至三分之二，取消勾选即可恢复。"}
    </label>}
  </div>;
}

function Evidence({report,english}:{report:StudyReport;english:boolean}){
  const {factors,comparison}=report;
  const signals=[
    factors?.includes("partial-retry")&&(english?"Retry after partial delivery":"部分交付后重试"),
    factors?.includes("failed-retry")&&(english?"Retry after no delivery":"未交付后重试"),
    factors?.includes("requested-change")&&(english?"Requested adjustments":"用户要求调整"),
    factors?.includes("higher-effort")&&(english?"Reported more effort":"用户反馈更费事"),
    factors?.includes("lower-effort")&&(english?"Reported less effort":"用户反馈更省事"),
    factors?.includes("same-effort")&&(english?"Reported similar effort":"用户反馈差不多"),
    factors?.includes("approval-delay")&&(english?"Time waiting for confirmation":"等待人工确认"),
    factors?.includes("combined-check")&&(english?"Prior comparison informs tool checks":"依据上轮对照优先检查清单工具")
  ].filter(Boolean);
  return <>
    {signals.length>0&&<p data-module-signals="">{signals.join(" · ")}</p>}
    {comparison&&report.state==="finished"&&<details data-module-comparison="">
      <summary>{english?"Four-way comparison on "+comparison.cases+" sample lists":
        comparison.cases+" 组内置清单的四项对照"}</summary>
      <table><thead><tr>
        <th>{english?"Method":"方法"}</th>
        <th>{english?"Row visits":"扫描行次"}</th>
        <th>{english?"Tool calls":"工具调用"}</th>
      </tr></thead><tbody>
        {(["control","reuse","order","both"] as const).map((id,i)=><tr key={id}>
          <th scope="row">{(english?["Original","Reuse","Reorder","Both"]:["原流程","仅复用","仅调整检查顺序","两者结合"])[i]}</th>
          <td>{comparison[id].visits}</td><td>{comparison[id].calls}</td>
        </tr>)}
      </tbody></table>
      <small>{english?"All four methods produced matching results. Counts measure work on samples only.":
        "四种方法结果一致。以上只统计内置样例的工作量，未测量实际节省时间。"}</small>
    </details>}
  </>;
}

export function ResearchPanel({hidden,taskId,runId,version,applied,stopOnly,onStop}:Props){
  const english=isEnglishLocale();
  const labels=english?en:{topic,names,status,verdict};
  const [result,set]=useState<StudyReport>();
  const [message,note]=useState("");
  const [busy,wait]=useState(false);
  const seq=useRef(0);
  const stopped=useRef(false);
  const pending=useRef<AbortController>();
  const ticket={version,runId};
  useEffect(()=>{
    return ()=>{
      pending.current?.abort();
      if(seq.current>0){
        seq.current++;
        if(!stopped.current)void perform(taskId,{event:"studyStop",version,runId},false).catch(()=>{});
      }
    };
  },[taskId,version,runId]);
  useEffect(()=>{
    if(result?.state!=="running")return;
    const serial=seq.current;
    const timer=setTimeout(async()=>{
      try{
        const reply=await perform(taskId,{event:"studyStatus",version,runId},false);
        if(seq.current===serial){
          set(reply.study);
          if(!reply.study)note(english?"Conditions changed. Study stopped.":"研究条件已变化，本轮已停止。");
        }
      }catch{
        if(seq.current===serial){set(undefined);note(english?"This study expired.":"当前研究已失效。")}
      }
    },350);
    return ()=>clearTimeout(timer);
  },[taskId,result,version,runId,english]);
  async function handle(event:"study"|"studyTrain"|"studyStop"){
    if(stopOnly&&event!=="studyStop")return;
    if(event!=="studyStop")stopped.current=false;
    pending.current?.abort();
    const controller=pending.current=new AbortController();
    const serial=++seq.current;
    wait(true);note("");
    try{
      const reply=await perform(taskId,{event,...ticket},false,event==="studyStop"?undefined:controller.signal);
      if(seq.current===serial){
        set(reply.study);
        if(event==="studyStop"){
          stopped.current=true;
          onStop?.(!!reply.suggestion);
          note(english?"Study stopped and proposals cleared.":"已停止并清除本轮候选。");
        }
      }
    }catch{
      if(seq.current===serial){set(undefined);note(english?"Missing permission or evidence.":"当前未取得研究所需的授权或有效证据。")}
    }finally{if(seq.current===serial)wait(false)}
  }
  if(stopOnly&&!applied&&!result&&!busy)return null;
  return <details hidden={hidden} className="gm-card" data-module-research="">
    <summary>{english?"Local experiments":"本机研究实验"}</summary>
    {stopOnly?<p>{english?"Input changed. Run and verify it before starting a new study.":
      "输入已改变。请重新运行并核对，再开始新的研究。"}</p>:<p>{english?
      "Experiments use built-in examples and authorized feedback trends. The next run can check approved tools, improve suggestions and offer a temporary layout. You choose whether to change the workflow. Synthetic training never updates your model.":
      "根据已授权的反馈、交付情况和设备负载安排实验。研究只用内置样例。下次运行时可在本机复核清单工具和表格、调整建议顺序或试用布局。只有采纳才会改变方案，合成训练不改变个人模型。"}</p>}
    <div className="gm-actions">
      {!stopOnly&&result?.state!=="running"&&<>
        <button type="button" disabled={busy} onClick={()=>void handle("study")}>{english?"Run comparisons":"运行对照实验"}</button>
        <button type="button" disabled={busy} onClick={()=>void handle("studyTrain")}>{english?"Include one synthetic training run…":"加入一次合成训练…"}</button>
      </>}
      {(applied||result||busy)&&<button type="button" onClick={()=>void handle("studyStop")}>{english?"Stop and clear":"停止并清除"}</button>}
    </div>
    <span role="status">{message}{result&&!stopOnly&&labels.topic[result.goal]+" · "+labels.status[result.state]+
      (english?" · Passed "+result.verified.length:" · 通过 "+result.verified.length+" 项")}</span>
    {!stopOnly&&result&&<Evidence report={result} english={english}/>}
    {!stopOnly&&result&&<ul>{result.findings.map(x=><li key={x.engine+"-"+x.round}>
      {labels.names[x.engine]} · {english?"Round "+x.round:"第 "+x.round+" 轮"} · {labels.verdict[x.verdict]}
      {x.test&&(english?" · Holdout ":" · 独立对照 ")+x.test.before+" → "+x.test.after+" / "+x.test.total}
    </li>)}</ul>}
    {!stopOnly&&result&&<small>{english?"Compare scores within each study. Deduplication counts row visits saved. Check order counts tool calls avoided. Real usage needs a separate check.":
      "分数用于同项比较。去重算法统计少扫描的行数，检查顺序统计省去的工具调用次数。真实使用效果需另行验证。"}</small>}
  </details>;
}
