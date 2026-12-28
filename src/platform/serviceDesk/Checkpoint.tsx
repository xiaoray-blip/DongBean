import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {deskAllowed, forgetDesk, lastDesk, saveDesk} from "../../lib/deskContinuity";
import type {DeskMode} from "../../lib/serviceDesk";
import {Mark} from "../Valley";
import {modes, errorMessage, type Capture, type Drafts} from "./contracts";

export function useCheckpoint(ref: Capture, capture: NonNullable<Capture["current"]>) {
  useLayoutEffect(() => {
    ref.current = capture;
    return () => { ref.current = undefined; };
  });
}

export function Checkpoint({capture,mode,drafts}:{capture:Capture;mode:DeskMode;drafts:Drafts}){
  const modal=useRef<HTMLDialogElement>(null);
  const [stored,set]=useState<DeskMode>();
  const [busy,doing]=useState(false),[message,say]=useState(""),[problem,fail]=useState("");
  const [erase,confirm]=useState(false);
  useEffect(()=>{
    if(!message)return;
    const id=setTimeout(()=>say(""),4500);return ()=>clearTimeout(id);
  },[message]);
  async function ask(){
    set(await lastDesk());confirm(false);fail("");modal.current?.showModal();
  }
  async function commit(){
    if(busy)return;
    doing(true);fail("");
    try{
      if(erase)await forgetDesk();
      else{
        if(!capture.current)throw Error("请先打开一份资料。");
        const markSaved=drafts.savedVersion();
        const snapshot=await capture.current();
        if(!modal.current?.open)return;
        await saveDesk(snapshot);
        markSaved();
        if (snapshot.mode === "media") drafts.savedNote(snapshot.note);
        if (snapshot.mode === "study") drafts.savedNote(snapshot.notes);
      }
      modal.current?.close();say(erase?"已删除本机现场":"已保留这一刻，下次可从小岛继续");
    }catch(e){fail(errorMessage(e))}
    finally{doing(false)}
  }
  if(!deskAllowed())return null;
  return <>
    {message&&<small role="status">{message}</small>}
    <button className="sd-link" data-desk-save="" onClick={()=>void ask()}><Mark name="pin" n={16}/>保留现场</button>
    <dialog className="sd-checkpoint" ref={modal} aria-labelledby="sd-checkpoint-title"
      onCancel={e=>{if(busy)e.preventDefault()}}>
      <h2 id="sd-checkpoint-title">{erase?"删除上次保留的现场？":"下次从这里继续"}</h2>
      <p>{erase?"本次打开的内容会留在桌面上，删除后无法恢复旧副本。":modes[mode].disclosure}</p>
      {!erase&&<p className="sd-tip">只在当前应用档案中加密保留一份。同一档案的使用者可以查看。后续改动需再次保留。
        {stored&&<strong> 将替换「{modes[stored].title}」的现场。</strong>}</p>}
      {problem&&<p role="alert">{problem}</p>}
      <div className="sd-actions">
        {stored&&!erase&&<button className="sd-link" data-desk-forget="" disabled={busy} onClick={()=>confirm(true)}>删除旧现场</button>}
        <button className="sd-link" disabled={busy} onClick={()=>modal.current?.close()}>取消</button>
        <button className="sd-primary" data-desk-confirm="" disabled={busy} onClick={()=>void commit()}>
          {busy?"处理中…":erase?"确认删除":stored?"替换并保留":"仅在本机保留"}
        </button>
      </div>
    </dialog>
  </>;
}
