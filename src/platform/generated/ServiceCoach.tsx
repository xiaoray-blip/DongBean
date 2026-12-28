import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {platformCategory} from "../../lib/platformCategory";
import {GuideVoice} from "../GuideVoice";
import {Mark} from "../Valley";
import type {CoachProps} from "./CoachProps";
import {appropriate,buildGuide,goals,startAt,type GuidePoint} from "./coachPlan";
import {locate,receptive} from "./coachFocus";
import "./coach.css";

type Props=CoachProps&{level:number;local:boolean;known:boolean;refresh:()=>void};
const reuse:GuidePoint={target:"save",title:"下次可以直接复用结构",
  text:"这套步骤已经核对过两次。保留字段和步骤后，下次可以直接填入新材料。不会自动保存。"};
const targets={field:"定位输入",row:"定位添加行",step:"查看这一步",run:"定位运行",result:"查看结果",
  edit:"定位调整入口",save:"定位保留结构",revise:"定位修改要求"};

export function ServiceCoach(props:Props){
  const {active,design,stage,reason,problemField,level,local,known,paused,busy,suggestion,taskId,act,refresh}=props;
  const owner=useRef<HTMLElement>(null);
  const [manual,choose]=useState<"guide"|"check">();
  const [muted,hush]=useState(false);
  const [applied,mark]=useState<number>();
  const [index,move]=useState<number>();
  const [note,say]=useState("");
  const [shown,allow]=useState(false);
  const [checking,wait]=useState(false);
  const revision=useRef(0);
  const version=design.version;
  const canUndo=applied===version;
  const verified=stage==="verified";
  const points=useMemo(()=>buildGuide(design,verified),[design,verified]);
  const first=startAt(points,stage,problemField);
  const current=Math.min(index??first,points.length-1);
  const focus=(selector="[data-module-guide-title]")=>{
    const token=revision.current;
    requestAnimationFrame(()=>{
      if(token===revision.current&&receptive(owner.current))owner.current?.querySelector<HTMLElement>(selector)?.focus();
    });
  };
  const title=local?platformCategory(props.domain)+"类帮助":"本次帮助";
  useLayoutEffect(()=>{
    if(!active){wait(false);choose(undefined);allow(false)}
    return ()=>{revision.current++};
  },[active]);
  useEffect(()=>{
    if(!checking)return;
    const stop=(e:Event)=>{
      if(owner.current?.contains(e.target as Node))return;
      revision.current++;
      wait(false);
    };
    for(const name of ["keydown","pointerdown","input"])document.addEventListener(name,stop,true);
    return ()=>{for(const name of ["keydown","pointerdown","input"])document.removeEventListener(name,stop,true)};
  },[checking]);
  useLayoutEffect(()=>{
    say("");
    if(stage!=="editing"){move(undefined);choose(undefined)}
  },[version,stage,props.attempts,props.completed]);
  // Do not wait for the user to stop typing, then interrupt after the fact.
  // A hint unavailable at delivery stays behind the manual help button.
  useLayoutEffect(()=>{
    if(!busy)allow(active&&known&&receptive(owner.current));
  },[active,known,stage,version,suggestion?.id,props.attempts,props.completed]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)allow(false)};
    document.addEventListener("visibilitychange",hide);
    return ()=>document.removeEventListener("visibilitychange",hide);
  },[]);
  const action=manual==="guide"&&!paused?"guide":appropriate(props,{
    manual:!!manual,paused,level,muted,available:shown&&known
  });
  const offer=action==="offer"?suggestion:undefined;
  const point=action==="reuse"?reuse:points[current];
  const guide=action==="guide";
  const open=action!=="none";
  const heading=offer?goals[offer.goal]:point.title;
  const message=offer?.detail??point.text;
  async function ask(){
    if(!known){refresh();return}
    if(verified){
      const token=++revision.current;
      wait(true);
      const reply=await act({event:"inspect"});
      if(token!==revision.current)return;
      wait(false);
      if(!reply?.ok||reply.taskId!==taskId||reply.paused)return;
    }
    move(undefined);choose("check");say("");focus();
  }
  async function control(event:"pause"|"resume"|"dismiss"|"next"|"undo"){
    const token=++revision.current;
    const keyboard=owner.current?.contains(document.activeElement);
    wait(false);
    if(event==="dismiss"){
      hush(true);choose(undefined);move(undefined);
      if(!offer){if(keyboard)focus("[data-module-help]");return}
    }
    if(event==="next"&&!offer)return;
    const receipt=await act({event,...(event==="dismiss"||event==="next"?{suggestionId:offer?.id}:{})});
    if(token!==revision.current)return;
    if(!receipt?.ok||receipt.taskId!==taskId){
      if(event==="pause"||event==="resume")say("这次帮助设置未确认，可以稍后再试。");
      return;
    }
    if(event==="next"&&receipt.design){
      mark(receipt.design.version);
      choose(undefined);
    }else if(event==="undo"&&receipt.design){
      mark(undefined);choose(undefined);
    }else if(event==="pause"||event==="resume"){
      choose(undefined);hush(event==="pause");say("");
    }
    if(keyboard)focus(event==="pause"?"[data-module-resume]":event==="next"?"[data-module-revert]":"[data-module-help]");
  }
  if(!active)return null;
  return <aside ref={owner} data-module-coach={action} className="gm-help" aria-label="咚豆的模块帮助"
    onKeyDown={event=>{
      if(open&&event.key==="Escape"){
        event.preventDefault();event.stopPropagation();void control("dismiss");
      }
    }}>
    {open&&<section className="gm-coach" data-module-suggestion={offer?.goal} data-module-mode={offer?.mode??action}>
      <div className="gm-coach-content">
        <strong data-module-guide-title="" tabIndex={-1}><Mark name="layers" n={17}/>{heading}</strong>
        <p>{message}</p>
        {!offer&&reason&&stage!=="editing"&&stage!=="verified"&&
          (stage!=="blocked"||!problemField)&&<small>{reason}</small>}
        {offer&&<small>只调整工作模块。确认后再运行，原结果可通过撤销恢复。</small>}
      </div>
      <div className="gm-actions">
        {offer?<button type="button" data-module-next="" className="gm-primary" disabled={busy}
          onClick={()=>void control("next")}>{offer.label}</button>:
          <button type="button" data-module-guide-target={point.target} className="gm-primary" disabled={busy}
            onClick={()=>{
              if(guide){move(current);choose("guide")}
              say(locate(owner.current,point)?"":"请先核对当前输入，再继续这一步。");
            }}>{targets[point.target]}</button>}
        {guide&&points.length>1&&<>
          <button type="button" disabled={!current} onClick={()=>{choose("guide");move(current-1)}}>上一步</button>
          <small aria-live="polite">{current+1} / {points.length}</small>
          <button type="button" data-module-guide-next="" disabled={current===points.length-1} onClick={()=>{choose("guide");move(current+1)}}>下一步</button>
        </>}
        {guide&&verified&&suggestion&&suggestion.mode!=="silent"&&
          <button type="button" onClick={()=>{choose("check");focus()}}>回到建议</button>}
        {!guide&&<button type="button" data-module-guide="" onClick={()=>{choose("guide");move(undefined);focus()}}>分步看</button>}
        <GuideVoice line={heading+"。"+message} muted={busy||paused}/>
        <button type="button" data-module-dismiss="" data-help-version={version} data-help-offer={offer?.id} disabled={busy} onClick={()=>void control("dismiss")}>
          {offer?"不需要":"收起"}</button>
      </div>
    </section>}
    <div className="gm-actions gm-coach-tools">
      {canUndo&&<>
        <small>{verified?"已核对调整后的结果。":"已加入建议步骤，核对后再使用。"}</small>
        <button type="button" data-module-revert="" disabled={busy} onClick={()=>void control("undo")}>撤销这次建议</button>
      </>}
      {!open&&!paused&&<button type="button" data-module-help="" disabled={busy||checking}
        onClick={()=>void ask()}>{checking?"正在核对…":known?"请咚豆带我做":"检查帮助状态"}</button>}
      {known&&(paused?<button type="button" disabled={busy} data-module-resume="" onClick={()=>void control("resume")}>恢复{title}</button>:
        <button type="button" disabled={busy} data-module-pause="" data-help-version={version} onClick={()=>void control("pause")}>暂停{title}</button>)}
      {!!note&&<small role="status">{note}</small>}
    </div>
  </aside>;
}
