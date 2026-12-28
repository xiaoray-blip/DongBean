import {useEffect,useLayoutEffect,useRef,useState,type DragEvent,type MutableRefObject} from "react";
import {createPortal} from "react-dom";
import {tr} from "../en/tr";
import {loadState} from "../lib/store";
import {FeedbackActions} from "../components/FeedbackActions";
import {feedbackHost} from "../lib/unifiedFeedback";
import {acceptWorldFiles,deliver,fileTask,focusToday,planRequest,RequestIssue,restRequest,scheduleRequest,unsupportedFiles,wordingRequest,type Request} from "./WorldRequest";
import {useDictation} from "./useDictation";
import {dictated,intake} from "./help/intake";
import {Mark} from "./Valley";
import type {Identity} from "../lib/identity";
import {Companion3D} from "./Companion3D";
import {selection,useHelpLocation,type Spot} from "./help/useHelpLocation";
import {askHere} from "./assistance/bridge";
import {guidanceRequest} from "./assistance/contract";
import {AskForHelp} from "./assistance/AskForHelp";
import {askQuestion,type Turn,hints} from "./help/conversation";
import {useAnswerWait} from "./help/useAnswerWait";
import {QuestionStopped} from "./answerQueue";
import {BaseWarmup} from "./help/BaseWarmup";
import {useGenerated} from "./generated/GeneratedHost";
import {perform} from "./generated/data";
import {moduleIntent,moduleFollowup,moduleControl} from "./generated/intent";
import {moduleChoice,applyModuleChoice,type ControlChoice} from "./generated/control";
import {usePerch,type Perch} from "./beanPerch";
import "./beanHelp.css";

type Props={identity:Identity;alias:string;route:string;concealed:boolean;tucked:boolean;tuck:(compact:boolean)=>void};
export function BeanHelp(props:Props){
 const perch=useRef<Perch>();
 const place=useHelpLocation(props.route);
 return <HelpSession key={place.owner} {...props} perch={perch} place={place}/>;
}

type SessionProps=Props&{place:Spot;perch:MutableRefObject<Perch|undefined>};
function HelpSession({alias,identity,concealed,place,perch,tucked,tuck}:SessionProps){
 const answerWait=useAnswerWait();
 const hidden=concealed||identity.frame==="hidden";
 const floating=!place.host&&!place.blocked;
 const [hovered,hover]=useState(false),[quiet,retreat]=useState(false);
 const [dropping,highlight]=useState("");
 const compact=hidden||tucked||place.kind==="haven";
 const pin=usePerch(perch,floating,compact);
 const [open,show]=useState(false),[busy,thinking]=useState(false),[unread,mark]=useState(false);
 const [draft,type]=useState(""),[messages,write]=useState<Turn[]>([]),[error,report]=useState("");
 const [available,offer]=useState(""),[excerpt,attach]=useState("");
 const [explanation,explain]=useState(false),[dateChoice,chooseDate]=useState(false);
 const [immediate,setImmediate]=useState<Request>();
 const [forgeGoal,setForgeGoal]=useState("");
 const [control,chooseControl]=useState<ControlChoice>();
 const requested=place.kind==="generated"?moduleControl(draft):undefined;
 const choice=control?.kind===requested?control:undefined;
 const modal=useRef<HTMLDialogElement>(null),input=useRef<HTMLTextAreaElement>(null),scroll=useRef<HTMLDivElement>(null);
 const sender=useRef(false),epoch=useRef(0),shown=useRef(false),from=useRef<HTMLElement|null>(null);
 const clipped=useRef<string|undefined>(undefined),last=useRef<Turn[]>([]);
 const name=alias||"咚豆";
 const modules=useGenerated();
 const home=place.kind==="haven";
 const [files,hold]=useState<File[]>([]);
 const picker=useRef<HTMLInputElement>(null);
 const voice=useDictation(open&&!place.blocked,text=>{
   const next=dictated(input.current?.value??draft,text);
   if(next===undefined){report("语音加入后超过 4000 字，已保留原草稿。请分段输入。");return}
   chooseDate(false);type(next);requestAnimationFrame(()=>input.current?.focus());
 },report);
 const held=busy||!!voice.label;
 useEffect(()=>{
   setImmediate(undefined);
   if(!open||!dateChoice||!feedbackHost())return;
   let live=true;
   void focusToday(draft.trim()).then(plan=>{if(live)setImmediate(plan)}).catch(()=>{});
   return ()=>{live=false};
 },[open,dateChoice,draft]);
 function prepare(list:File[]){
   if(!list.length||held||!home||place.blocked||!shown.current)return;
   if(!fileTask(list)){report(unsupportedFiles);return}
   hold(list);report("");offer("");attach("");chooseDate(false);explain(false);input.current?.focus();
 }
 function build(goal:string,library=false){
   if(held||place.blocked||!modules.allowed())return false;
   modules.launch({goal,files:library?undefined:files,source:library?undefined:excerpt||undefined,library,active:place.kind});
   hide();report("");chooseDate(false);
   if(!library){hold([]);type("");attach("");offer("");explain(false)}
   return true;
 }
 function revise(goal:string){
   if(place.kind!=="generated"||!goal||goal.length>1000||excerpt||!modules.allowed())return false;
   const done=!window.dispatchEvent(new CustomEvent("dongbean:module-revise",{detail:goal,cancelable:true}));
   if(done){hide();type("");report("");offer("")}
   return done;
 }
 function schedule(){
   if(held||!home||!feedbackHost()||files.length||excerpt)return;
   if(draft.trim().length>650){report("日程最多可填写 650 字。");return}
   hide();
   window.dispatchEvent(new CustomEvent("dongbean:schedule",{detail:draft.trim()}));
 }
 const canForge=home&&!!forgeGoal&&!!error&&forgeGoal===draft.trim()&&!held&&!files.length&&!excerpt&&!available&&feedbackHost();
 function toForge(){
   if(!canForge||!feedbackHost())return;
   hide();
   window.dispatchEvent(new CustomEvent("dongbean:forge",{detail:forgeGoal}));
 }
 useEffect(()=>{
   const clear=()=>highlight("");
   const settle=()=>retreat(place.kind==="focus"||!!document.querySelector("input:focus,textarea:focus,[contenteditable=true]:focus")||
     Array.from(document.querySelectorAll("video[controls],audio[controls]")).some(el=>el instanceof HTMLMediaElement&&!el.paused));
   const events=["focusin","focusout","play","pause","ended"];
   settle();
   for(const type of events)document.addEventListener(type,settle,true);
   window.addEventListener("dragend",clear);window.addEventListener("blur",clear);
   return ()=>{
     for(const type of events)document.removeEventListener(type,settle,true);
     window.removeEventListener("dragend",clear);window.removeEventListener("blur",clear);
   };
 },[place.kind]);
 function over(e:DragEvent<HTMLButtonElement>){
   e.preventDefault();e.stopPropagation();
   const file=e.dataTransfer.types.includes("Files"),plain=e.dataTransfer.types.includes("text/plain");
   const welcome=file?place.kind==="haven":plain&&!sender.current;
   e.dataTransfer.dropEffect=welcome?"copy":"none";
   highlight(file?(welcome?"松手打开本地文件":"请回小岛带入文件"):welcome?"松手预览选段":"暂时无法接收");
 }
 function drop(e:DragEvent<HTMLButtonElement>){
   e.preventDefault();e.stopPropagation();highlight("");
   if(place.blocked)return;
   const files=e.dataTransfer.files;
   if(files.length||e.dataTransfer.types.includes("Files")){
     if(files.length&&place.kind==="haven"&&document.querySelector("[data-haven]")&&!document.querySelector("dialog[open]")){
       window.dispatchEvent(new CustomEvent<File[]>("dongbean:files",{detail:Array.from(files)}));
     }
     return;
   }
   if(sender.current||!e.dataTransfer.types.includes("text/plain"))return;
   const preview=e.dataTransfer.getData("text/plain").slice(0,2400).trim();
   if(!preview||/^file:\/\//i.test(preview))return;
   attach("");report("");reveal(preview);
 }
 function hide(){
   voice.cancel();shown.current=false;show(false);chooseControl(undefined);
   const target=from.current;
   requestAnimationFrame(()=>{if(!shown.current&&target?.isConnected&&!document.querySelector("dialog[open][data-bean-panel]"))target.focus({preventScroll:true})});
 }
 function reveal(selectionText?:string,explainWord=false){
   if(place.blocked)return;
   if(shown.current){hide();return}
   tuck(false);
   from.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
   const preview=files.length?"":selectionText??selection();
   if(preview&&preview!==excerpt){
     attach("");chooseDate(false);report("");
   }
   if(explainWord&&selectionText&&!held&&!files.length){
     attach("");offer(selectionText);explain(true);chooseDate(false);report("");
     if(!draft.trim())type("请用通俗的话解释选中的内容，并举一个例子。");
   }else if(!explanation||preview){
     explain(false);offer(preview);
   }
   clipped.current=undefined;
   shown.current=true;show(true);mark(false);
 }
 const trigger=useRef(reveal);trigger.current=reveal;
 function reset(){
   answerWait.cancel();epoch.current++;sender.current=false;last.current=[];clipped.current=undefined;
   chooseControl(undefined);
   voice.cancel();hold([]);thinking(false);write([]);report("");type("");attach("");offer("");mark(false);chooseDate(false);explain(false);setForgeGoal("");
 }
 useEffect(()=>{
   const key=(e:KeyboardEvent)=>{
     if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.shiftKey||e.altKey)return;
     if((e.ctrlKey||e.metaKey)&&e.code==="KeyJ"){
       e.preventDefault();e.stopImmediatePropagation();
       if(!e.repeat)trigger.current();
     }else if(shown.current&&e.code==="Escape"&&!e.ctrlKey&&!e.metaKey){
       e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)hide();
     }
   };
   const request=(event:Event)=>{
     const s=(event as CustomEvent<unknown>).detail;
     if(s&&typeof s==="object"&&"explain" in s&&typeof s.explain==="string"){
       trigger.current(s.explain.trim().slice(0,2400),true);
     }else trigger.current(typeof s==="string"?s.slice(0,2400):undefined);
   };
   const off=window.dongBeanWork?.onHelp(()=>trigger.current(""));
   const interrupt=window.dongBeanEngine?.onInterrupted?.(()=>{reset();shown.current=false;show(false)});
   window.addEventListener("keydown",key,true);window.addEventListener("dongbean-request-help",request);
   return ()=>{epoch.current++;off?.();interrupt?.();window.removeEventListener("keydown",key,true);window.removeEventListener("dongbean-request-help",request)};
 },[]);
 useLayoutEffect(()=>{
   if(!open||place.blocked){if(place.blocked&&shown.current){shown.current=false;show(false)}return}
   const box=modal.current!;
   box.showModal();input.current?.focus({preventScroll:true});
   return ()=>box.close();
 },[open,place.blocked]);
 useLayoutEffect(()=>{if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight},[open,messages,busy,error,available,dateChoice,choice]);
 function confirmControl(){
   if(!choice||held||!shown.current||place.blocked)return;
   chooseControl(undefined);
   if(!modules.allowed()||!applyModuleChoice(place.host,choice)){
     report(tr("模块状态已变化，请回到当前模块重新核对。","The module has changed. Return to it to review this action."));
     return;
   }
   type("");report("");attach("");offer("");explain(false);hide();
 }
 async function send(now=false){
   const submitted=intake(shown.current&&!held&&!sender.current&&!place.blocked,home,()=>({draft,files,excerpt}));
   if(!submitted)return;
   if("issue" in submitted){
     report(submitted.issue==="files"?unsupportedFiles:"请将正文控制在 4000 字以内，选段不超过 2400 字。");
     return;
   }
   const {text,clip,source}=submitted;
   // A local refusal takes precedence over routing and model calls. Merely
   // sending the request cannot change help settings or end the session.
   if(requested){
     const target=modules.allowed()?moduleChoice(place.host,requested):
       tr("请回到当前模块核对这个操作。","Return to the active module to review this action.");
     chooseControl(typeof target==="string"?undefined:target);
     report(typeof target==="string"?target:"");
     return;
   }
   if(explanation&&available&&!excerpt){
     modal.current?.querySelector<HTMLButtonElement>("[data-bean-attach]")?.focus();return;
   }
   const writing=!clip&&!files.length&&wordingRequest(text);
   const canRoute=!explanation&&!now&&!writing&&modules.allowed();
   const intent=canRoute?moduleIntent(text):undefined;
   if(intent==="library"&&build("",true))return;
   if(place.kind==="generated"&&canRoute&&!excerpt&&!available&&!files.length&&moduleFollowup(text)){
     if(!revise(text))report("请先完成当前编辑，再调整模块。");
     return;
   }
   if(!writing&&!excerpt&&!files.length){
     if((home||document.querySelector(".hv-service:not([hidden])"))&&restRequest(text)){
       if(document.querySelector("[data-resource-shelf]")){
         report("请先返回工作台，再休息。");return;
       }
       if(document.querySelector("[data-service-recording=true]")){
         report("正在录制片段。请先结束录制，再休息。");return;
       }
       hide();type("");report("");chooseDate(false);window.dispatchEvent(new Event("dongbean:rest"));return;
     }
     const request=!home&&!available&&guidanceRequest(place.kind,text);
     if(request&&askHere(place.kind,request,hide)){
       type("");report("");chooseDate(false);return;
     }
     if(!now&&home&&feedbackHost()){
       const intent=scheduleRequest(text);
       if(intent==="schedule"){schedule();return}
       if(intent==="choose"){chooseDate(true);report("");return}
     }
   }
   chooseDate(false);explain(false);setForgeGoal("");
   const token=++epoch.current,previous=last.current;
   const query:Turn={role:"user",content:text,attached:!!clip};
   sender.current=true;thinking(true);report("");type("");attach("");offer("");write([...previous,query]);
   try{
     // Start the visible wait at submission. Cancellation during discovery
     // must not turn into a late revision, question or file handoff.
     const next=await answerWait.run(async signal=>{
       if(intent==="probe"){
         const probe=await perform(crypto.randomUUID(),{event:"probe",goal:text},modules.quiet,signal).catch(()=>undefined);
         signal.throwIfAborted();
         if(token!==epoch.current)return;
         if(!shown.current){type(text);write(previous);attach(clip);return}
         if(probe?.accepted&&(revise(text)||build(text))){write(previous);return}
       }
       if(home&&!clip){
         const planned=now||writing?undefined:await planRequest(text,source,signal);
         signal.throwIfAborted();
         if(token!==epoch.current)return;
         if(planned){
           if(!shown.current){type(text);write(previous);return}
           hide();deliver({...planned,files});return;
         }
         if(!window.dongBeanEngine){
           type(text);write(previous);report("我还不确定你想做什么。可以说“对比表格”或“我想学视频剪辑”，也可以直接拖入文件。");return;
         }
       }
       return askQuestion(place.kind,previous,query,clip,signal);
     });
     if(!next||token!==epoch.current)return;
     write(next);last.current=next;
   }catch(err){
     if(token!==epoch.current)return;
     type(text);attach(clip);write(previous);
     if(err instanceof RequestIssue&&err.tool&&!files.length&&!clip)setForgeGoal(text);
     report(err instanceof RequestIssue||err instanceof QuestionStopped?err.message:"暂时没有收到回答。问题已保留，请在「模型管理」检查咚豆的模型设置。");
   }finally{
     if(token===epoch.current){
       sender.current=false;thinking(false);mark(!shown.current);
       if(shown.current)requestAnimationFrame(()=>input.current?.focus());
     }
   }
 }
 const reviewId=messages.at(-1)?.reviewId;
 const question=messages.at(-2);
 const hint=hints[place.kind]||("你正在使用「"+place.label+"」。告诉我卡在哪一步，我可以帮你理清接下来怎么做。");
 const action=document.querySelector<HTMLButtonElement>('[data-station="true"] [data-cell-kind="'+place.kind+'"] [data-work-toggle][aria-expanded=false]');
 const label=tucked?"唤回"+name:busy?"思考中":unread?error?"请重试":"有回复":"问"+name;
 const button=<button type="button" data-bean-help="" className={"bean-signal"+(floating?" bean-at-edge":"")} data-busy={busy}
   data-unread={unread} aria-label={label} title={label+" · Ctrl + J"+(floating?" · 拖动换位置":"")}
   aria-haspopup="dialog" aria-expanded={open} aria-keyshortcuts="Control+J"
   data-compact={compact} data-tucked={tucked} data-retreat={quiet&&!hovered&&!unread} data-drop={!!dropping}
   {...pin.handlers} onPointerEnter={()=>hover(true)} onPointerLeave={()=>hover(false)}
   onDragOver={over} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))highlight("")}} onDrop={drop}
   onPointerDown={e=>{if(e.button===0){pin.start(e);clipped.current=selection();e.preventDefault()}}}
   onClick={e=>{if(e.detail&&pin.skipClick.current){pin.skipClick.current=false;return}reveal(e.detail?clipped.current:undefined)}}>
   {!compact&&<span className="bean-face"><Companion3D identity={identity} faceRight mode={busy?"think":hovered||dropping?"greet":quiet?"rest":"idle"}/></span>}
   {compact&&floating&&<svg aria-hidden="true" className="bean-recall" width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
     <path d="M19 16a8 8 0 1 0-14 0l-1 4 5-1a8 8 0 0 0 10-3Z"/><path d="M9 11h.1m3 0h.1m3 0h.1"/>
   </svg>}
   <span className="bean-tag">{dropping||label}</span>
 </button>;
 if(place.blocked)return null;
 return <>
   {createPortal(button,place.host||document.body)}
   {open&&createPortal(<dialog ref={modal} data-bean-panel="" className="bean-panel" data-world-dialog={home}
    onDragOver={e=>{if(home&&e.dataTransfer.types.includes("Files"))e.preventDefault()}}
    onDrop={e=>{if(home&&e.dataTransfer.types.includes("Files")){e.preventDefault();e.stopPropagation();prepare([...e.dataTransfer.files])}}} aria-label={"问"+name}
    onCancel={e=>{e.preventDefault();hide()}} onClick={e=>{if(e.target===modal.current)hide()}}>
    <div className="bean-card">
      <header>
       {!hidden&&<span className="bean-face"><Companion3D identity={identity} faceRight mode={busy?"think":messages.length?"idle":"greet"}/></span>}
       <div><strong>{name}</strong><small>{place.label} · {loadState().privacyMode?"私密 · 本机问答":"咚豆问答"}</small></div>
       {!hidden&&<button type="button" data-bean-tuck="" title="暂时隐身，点气泡或按 Ctrl + J 唤回" aria-label="暂时隐身" onClick={()=>{tuck(true);hide()}}>
        <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.5 14a8.7 8.7 0 1 1-10-10 7 7 0 0 0 10 10Z"/></svg>
       </button>}
       <button type="button" data-bean-hide="" title="收起 · Esc" aria-label="收起咚豆" onClick={hide}>
        <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 4l10 10M4 14 14 4"/></svg>
       </button>
      </header>
      <div className="bean-chat" ref={scroll} aria-live="polite">
       {!messages.length&&!error&&<div className="bean-intro"><strong>{home?"今天想一起做什么？":"需要我搭把手吗？"}</strong><p>{hint}</p>
        {action&&!document.querySelector(".db-finder")&&<button type="button" onClick={()=>{hide();if(action.isConnected&&action.getAttribute("aria-expanded")==="false")action.click()}}>找本机应用和网页 →</button>}
        {!loadState().privacyMode&&<BaseWarmup disabled={held}/>}
       </div>}
       {!busy&&!requested&&(!available||!!excerpt)&&!explanation&&!dateChoice&&modules.allowed()&&
         <div className="bean-hints">
           {place.kind==="generated"&&draft.trim()&&!excerpt&&<button type="button" data-module-ask="" disabled={held} onClick={()=>{
             if(!revise(draft.trim()))report("请先回到要调整的模块，或完成当前编辑。");
           }}>调整当前模块</button>}
           <button type="button" className="bean-add" data-module-launch="" disabled={held} onClick={()=>build(draft.trim())}>
             {draft.trim()?"按这次需求搭建":"按需求搭建工作模块"}
           </button>
           <button type="button" data-module-library="" disabled={held} onClick={()=>build("",true)}>我的模块</button>
         </div>}
       {!home&&!busy&&!available&&!excerpt&&!dateChoice&&<AskForHelp place={place.kind} hide={hide}/>}
       {messages.map((m,i)=><div key={i} className={"bean-turn bean-"+m.role} data-bean-reply={m.role==="assistant"?"":undefined}>
        {m.attached&&<small>已附选段</small>}{m.content}{m.memory&&<small data-bean-memory="">{m.memory}</small>}</div>)}
       {!busy&&available&&!excerpt&&<div className="bean-preview" data-bean-preview="">
          <strong>选段预览 · 尚未发送</strong><p>{available}</p>
          <small>最多预览 2400 字。附上并发送后，选段才会交给当前模型。</small>
       </div>}
       {reviewId&&!busy&&<FeedbackActions key={reviewId} engine="companion" itemId={reviewId}
         prompt={question?.role==="user"&&!question.attached?question.content:""}/>}
       {busy&&<p role="status" className="bean-note">{answerWait.message||"正在思考，可以先收起继续工作。"}
         {answerWait.message&&<button type="button" data-cancel-answer="" onClick={answerWait.cancel}>停止本次问答</button>}</p>}
       {choice&&<div className="bean-preview" data-module-control={choice.kind}>
         <strong>{choice.note}</strong>
         <div className="bean-compose">
           <button type="button" disabled={held} onClick={confirmControl}>{choice.label}</button>
           <button type="button" disabled={held} onClick={()=>chooseControl(undefined)}>{tr("先不操作","Leave unchanged")}</button>
         </div>
       </div>}
       {dateChoice&&<div className="bean-preview" data-bean-date-choice="">
          <strong>{immediate?"要现在专注，还是先安排时间？":"想把这件事排进日程，还是只聊一聊？"}</strong>
         <div className="bean-compose">
           {immediate&&<button type="button" data-bean-focus-now="" disabled={held} onClick={()=>{
             if(!home||immediate.goal!==draft.trim()||files.length||excerpt)return;
             hide();deliver(immediate);
           }}>现在专注 {immediate.minutes} 分钟</button>}
           <button type="button" disabled={held} onClick={schedule}>安排日常</button>
           <button type="button" disabled={held} onClick={()=>void send(true)}>只问咚豆</button>
         </div>
       </div>}
       {error&&<p data-bean-error="" role="alert" className="bean-note">{error}</p>}
       {canForge&&<div className="bean-preview">
          <button type="button" className="bean-add" data-bean-forge="" onClick={toForge}>带着目标去工坊</button>
          <small>只填入草稿。由你核对后再执行。</small>
       </div>}
      </div>
      <footer>
       {!busy&&excerpt&&<div className="bean-clip"><span>{excerpt.slice(0,66)}</span><button type="button" onClick={()=>attach("")} aria-label="移除选段">×</button></div>}
       {!busy&&available&&!excerpt&&<div className="bean-hints"><button type="button" className="bean-add" data-bean-attach="" onClick={()=>{attach(available);chooseDate(false);input.current?.focus()}}>＋ 附上选中文字 · {available.length} 字</button><button type="button" onClick={()=>{offer("");explain(false);input.current?.focus()}}>忽略</button></div>}
       {home&&files.length>0&&<div className="bean-clip" data-bean-material=""><span>{files.map(f=>f.name).join("、")}</span>
         <button type="button" disabled={held} onClick={()=>hold([])} aria-label="移除文件">×</button></div>}
       <form onSubmit={e=>{e.preventDefault();void send()}}>
        <textarea ref={input} data-bean-input="" rows={3} maxLength={4000} value={draft} disabled={held} onChange={e=>{type(e.target.value);chooseControl(undefined);chooseDate(false);report("")}} aria-label={"向"+name+"提问"} placeholder="想让我帮你做什么？"
         onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();void send()}}}/>
        <div className="bean-compose">
         {home&&!excerpt&&!voice.label&&<>
           <input type="file" hidden multiple data-bean-file="" ref={picker} accept={acceptWorldFiles}
             onChange={e=>{prepare([...(e.target.files||[])]);e.target.value=""}}/>
           <button type="button" disabled={held} title="带入本机文件" aria-label="带入本机文件" onClick={()=>picker.current?.click()}><Mark name="clip"/></button>
         </>}
         {voice.label?<><small role="status">{voice.label}</small>
           {voice.recording&&<button type="button" onClick={voice.stop}>结束录音</button>}
           <button type="button" onClick={voice.cancel}>取消</button></>:<>
           {feedbackHost()&&<button type="button" data-bean-voice="" title="本机识别，仅加入草稿" disabled={held} onClick={()=>void voice.start()}>
             <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="7" y="1" width="6" height="11" rx="3"/><path d="M4 9v1a6 6 0 0 0 12 0V9M10 16v3M7 19h6"/></svg>语音</button>}
           {home&&!files.length&&!excerpt&&!dateChoice&&feedbackHost()&&<button data-bean-schedule="" type="button" disabled={held} onClick={schedule}>安排日常</button>}
           <button data-bean-send="" type="submit" disabled={held||dateChoice||explanation&&!!available&&!excerpt||(!draft.trim()&&!files.length)}>{files.length?"开始":"发送"}</button>
         </>}
        </div>
       </form>
       <div className="bean-hints"><small>Ctrl + J 唤起或收起</small>
        {!held&&(messages.length>0||error||files.length>0||draft.length>0)&&<button type="button" onClick={reset}>清空对话</button>}</div>
      </footer>
    </div>
   </dialog>,document.body)}
 </>
}
