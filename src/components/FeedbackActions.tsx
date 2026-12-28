import {useEffect,useState} from "react";
import {feedback, type FeedbackEngine, type Vote} from "../lib/unifiedFeedback";
import {tr} from "../en/tr";
import "./Feedback.css";

type Props = {
  engine:FeedbackEngine;
  itemId?:string;
  prompt?:string;
  allowCorrection?:boolean;
  enabled?:boolean;
  changed?:()=>void;
};

// Render only next to an eligible, current-session answer, with a random
// itemId. Only an explicitly edited pair ever supplies text to the engine.
export function FeedbackActions({engine,itemId,prompt="",allowCorrection=true,enabled,changed}:Props) {
  const [allowed,allow]=useState(enabled===true);
  const [id]=useState(()=>itemId||crypto.randomUUID());
  const [vote,select]=useState<Vote>("undo");
  const [editing,edit]=useState(false), [saved,done]=useState(false), [busy,hold]=useState(false);
  const [question,ask]=useState(""), [answer,write]=useState(""), [error,report]=useState("");
  useEffect(()=>{
    let active=true;
    if(enabled===undefined)void feedback({action:"available"}).then(v=>{if(active)allow(v.enabled)}).catch(()=>{});
    const stop=window.dongBeanEngine?.onInterrupted?.(()=>{active=false;allow(false);ask("");write("")});
    return ()=>{active=false;stop?.()};
  },[enabled]);
  if(!allowed)return null;
  async function submit(next?:Vote){
    if(busy)return;
    hold(true);report("");
    try{
      if(next){
        const result=await feedback({action:"rate",engine,itemId:id,vote:next});
        if(!result.enabled){allow(false);return}
        select(next);
      }else{
        await feedback({action:"correct",engine,question:question.trim(),answer:answer.trim()});
        ask("");write("");edit(false);done(true);
      }
      changed?.();
    }catch(e){report(e instanceof Error ? e.message : tr("未保存。","Not saved."))}
    finally{hold(false)}
  }
  return <div className="db-feedback-actions" role="group" aria-label={tr("本机反馈","Local feedback")}>
    <div>
      {(["up","down"] as const).map(v=><button key={v} type="button" disabled={busy}
        title={tr("只提交评价，重复点按可撤销。","Only sends the rating. Click again to undo.")}
        aria-pressed={vote===v} onClick={()=>void submit(vote===v?"undo":v)}>
        {v==="up"?tr("有帮助","Helpful"):tr("没帮上忙","Not helpful")}
      </button>)}
      {allowCorrection&&!saved&&!editing&&<button type="button" disabled={busy} onClick={()=>{
        ask(prompt.length<=512?prompt:"");report("");edit(true);
      }}>{tr("补充正确答案","Add correction")}</button>}
      {saved&&<small role="status">{tr("已加入本机校对记录","Saved locally")}</small>}
    </div>
    {editing&&<>
      <small>{tr("请去除隐私信息。确认后，仅将下方问答加入本机学习，训练需另行授权。",
        "Remove private details. Only this pair is saved locally. Training requires separate permission.")}</small>
      <textarea aria-label={tr("独立问题","Question")} placeholder={tr("完整的问题","Self-contained question")}
        disabled={busy} autoComplete="off" spellCheck={false} rows={2} maxLength={512} value={question} onChange={e=>ask(e.target.value)}/>
      <textarea aria-label={tr("核实后的答案","Verified answer")} placeholder={tr("你核实过的答案","Verified answer")}
        disabled={busy} autoComplete="off" spellCheck={false} rows={3} maxLength={512} value={answer} onChange={e=>write(e.target.value)}/>
      <div>
        <button type="button" disabled={busy} onClick={()=>{ask("");write("");edit(false);report("")}}>{tr("取消","Cancel")}</button>
        <button type="button" disabled={busy||!question.trim()||!answer.trim()} onClick={()=>void submit()}>{tr("核对并保存","Review and save")}</button>
      </div>
    </>}
    {error&&<small role="alert">{error}</small>}
  </div>;
}
