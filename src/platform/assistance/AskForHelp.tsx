import {useEffect,useState} from "react";
import {anchor,askHere,request} from "./bridge";
import {isKind,labels,type Control,type Kind,type Reply} from "./contract";
import "./help.css";

// This only appears inside an explicitly opened companion dialogue on the
// active task. It contributes no permanent controls to the home or desk.
export function AskForHelp({place,hide}:{place:string;hide:()=>void}){
  if(!isKind(place)||!anchor(place))return null;
  return <TaskHelp kind={place} hide={hide}/>;
}

function TaskHelp({kind,hide}:{kind:Kind;hide:()=>void}){
  const [status,show]=useState<Reply>();
  const [busy,wait]=useState(false);
  const [note,say]=useState("");
  const [confirm,forget]=useState(false);
  useEffect(()=>{
    const lifetime=new AbortController();
    void request(kind,"status",{},lifetime.signal).then(r=>{if(!lifetime.signal.aborted)show(r)});
    return ()=>lifetime.abort();
  },[kind]);
  async function control(event:Control){
    if(busy)return;
    wait(true);
    const reply=await request(kind,event);
    wait(false);
    forget(false);
    if(!reply?.ok||event==="pause"&&!reply.paused||event==="resume"&&reply.paused){
      say("这次更改未确认，请稍后重试。");return;
    }
    show(reply);
    anchor(kind)?.dispatchEvent(new CustomEvent("dongbean:assist-reset",{detail:event}));
    say(event==="forget"?"已忘记这类帮助记录，当前任务保留。":reply.paused?"已暂停。":"已恢复帮助。");
  }
  return <div className="db-ask-task">
    {!status?.paused&&<>
      <button type="button" className="bean-add" data-assist-ask="" disabled={busy}
        onClick={()=>askHere(kind,kind==="media"?"first":"ask",hide)}>
        {kind==="media"?"带我剪第一段作品":"帮我看看下一步"}</button>
      {kind==="media"&&<>
        <button type="button" className="bean-add" data-assist-topic="subtitle" disabled={busy}
          onClick={()=>askHere(kind,"subtitle",hide)}>找字幕功能</button>
        <button type="button" className="bean-add" data-assist-topic="clip" disabled={busy}
          onClick={()=>askHere(kind,"clip",hide)}>找选段工具</button>
      </>}
      <button type="button" className="bean-add" data-assist-topic="resources" disabled={busy}
        onClick={()=>askHere(kind,"resources",hide)}>找相关资料</button>
    </>}
    {status&&<details>
      <summary>{labels[kind]}帮助 · {status.paused?"已暂停":status.persistent?"本机记忆":"仅本次"}</summary>
      <button type="button" className="bean-add" disabled={busy} data-assist-toggle={status.paused?"resume":"pause"}
        onClick={()=>void control(status.paused?"resume":"pause")}>{status.paused?"恢复":"暂停"}{labels[kind]}帮助</button>
      {!confirm?<button type="button" className="bean-add" disabled={busy} onClick={()=>forget(true)}>忘记这类帮助记录</button>:<>
        <button type="button" className="bean-add" onClick={()=>forget(false)}>取消</button>
        <button type="button" className="bean-add" disabled={busy} data-assist-forget="" onClick={()=>void control("forget")}>确认忘记</button>
      </>}
    </details>}
    {note&&<small role="status">{note}</small>}
  </div>;
}
