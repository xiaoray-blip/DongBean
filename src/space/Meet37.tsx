import {useEffect,useRef,useState} from "react";
import {acceptHint37,answer37,begin37,continue37,hintRequest37,proposal37,question37,type Dialogue37} from "../lib/dialogue37";
import {listen37} from "../lib/listen37";
import {levels} from "../lib/dayV2";
import type {Scene36} from "../lib/scenes36";
import type {Identity} from "../lib/identity";
import {Bean,Icon,Lake} from "./Art36";
import {Preview37} from "./Preview37";
import {FirstLook36} from "./FirstLook36";
import {LiveCompanion} from "../components/LiveCompanion";
import {Modal36,type Send36} from "./bus36";
import "./Meet37.css";

type Props={
 active:boolean;send:Send36;busy:boolean;stop:()=>Promise<void>;cancel:()=>void;
 alias:string;rename:(name:string)=>void;identity:Identity;change:(next:Identity)=>void;
 fresh:boolean;pref:Scene36;
 proceed:(design:ReturnType<typeof proposal37>&{tone:Scene36["tone"]},target:"review"|"flows")=>void;
};
type Frame={state:Dialogue37;start?:Scene36["start"];dock?:boolean;tone?:Scene36["tone"]};
type History={before:Frame;question:string;reply:string};
const describes={desk:"先从个人桌面选一件事",last:"下次接着上次做",schedule:"打开时跟着时段走",room:"打开时先去房间"};
export function Meet37({active,send,busy,stop,cancel,identity,change,alias,rename,pref,fresh,proceed}:Props){
 const [frame,set]=useState<Frame>(()=>({state:begin37()}));
 const [history,keep]=useState<History[]>([]),[input,type]=useState(""),[note,explain]=useState("");
 const [appearance,show]=useState(false),[folded,fold]=useState(false),[expanded,expand]=useState(false);
 const resume=useRef<HTMLButtonElement>(null);
 const log=useRef<HTMLDivElement>(null),field=useRef<HTMLTextAreaElement>(null);
 const s=frame.state,p=question37(s),intro=!history.length&&!s.groups.length;
 const values=proposal37(s);
 const designed={...values,start:frame.start??values.start,tone:frame.tone??pref.tone,dock:frame.dock??values.dock};
 const proposal=s.ready,idx=s.focus,current=s.groups[idx];
 const name=alias.trim()||"咚豆";
 const title=proposal&&current?("我试着排了 "+s.groups.length+" 个空间，"+describes[designed.start]+"。"):p.text;
 useEffect(()=>{
   const node=log.current;
   if(node)node.scrollTop=node.scrollHeight;
   if(active&&folded)resume.current?.focus({preventScroll:true});
   else if(active&&!appearance&&!busy)field.current?.focus({preventScroll:true});
 },[history,proposal,appearance,active,busy,folded]);
 useEffect(()=>{if(expanded&&log.current)log.current.scrollTop=log.current.scrollHeight},[expanded]);
 if(!active)return null;
 function push(next:Frame,reply:string){
   keep(h=>[...h.slice(-31),{before:frame,question:title,reply}]);set(next);type("");explain("");
 }
 function undo(){
   const prior=history.at(-1);
   if(prior){set(prior.before);keep(history.slice(0,-1));type("");explain("")}
 }
 function receive(text:string){
   const line=text.trim();if(!line||busy)return;
   const parsed=listen37(line);
   if(parsed.sensitive){
     type("");explain("这段话可能含有私人信息，我没把它放进对话或安排里。只说平时做的事就够了。");return;
   }
   const next=answer37(s,line);
   if(next.ready&&!s.ready&&!s.edit)next.focus=0;
   const changed={...frame,state:next};
   if(parsed.layout==="last"||parsed.layout==="timed")delete changed.start;
   push(changed,parsed.decline?"先聊到这儿":line);
 }
 function propose(){
   if(input.trim()){receive(input);return}
   push({...frame,state:{...s,ready:true,focus:0,note:""}},"先看看你的想法");
 }
 function revise(index:number,update:Partial<NonNullable<typeof current>>){
   const groups=s.groups.map((g,i)=>i===index?{...g,...update}:g);
   set({...frame,state:{...s,groups}});explain("");
 }
 function remove(index:number){
   const groups=s.groups.filter((_,i)=>i!==index);
   push({...frame,state:{...s,groups,focus:Math.max(0,Math.min(index,groups.length-1))}},"先不安排「"+s.groups[index].title+"」");
 }
 function accept(target:"flows"|"review"){
   if(input.trim()){receive(input);return}
   if(!fresh){
     designed.start=frame.start??pref.start;designed.dock=frame.dock??pref.dock;
   }
   proceed(designed,target);
 }
 async function hint(){
   if(!current||busy)return;
   explain("我正在本机考虑还能省掉哪一步。");
   try{
     const r=await send("ask",{private:true,text:hintRequest37(current,current.problem??s.problem)});
     const extra=acceptHint37(current,String(r.response??""));
     if(extra){revise(idx,{hint:extra,omitHint:false});explain("试着加了「"+extra.label+"」，原来的步骤都在。")}
     else explain("还没找到更合适的补充，我先保留原来的安排。");
   }catch{explain("这次没能得到本机建议，原来的安排没有变化。")}
 }
 function leave(){
   if(!fresh||!input.trim()&&!s.groups.length||window.confirm("放下还没确认的安排，先用空白桌面？"))cancel();
 }
 const badge=identity.frame!=="hidden"&&s.hidden!==true;
 const portrait=badge?<LiveCompanion identity={identity} busy={busy} happy={intro&&!folded}/>:<Bean/>;
 return <div className="desk36 meet37" data-tone={designed.tone} data-motion={designed.motion}>
  <Lake/>
  <header className="meet37-top">
   <strong><Bean/> 咚豆</strong>
   <div><button onClick={()=>show(true)} disabled={busy} data-do="look"><Icon id="partner" n={17}/> 定制伙伴</button>
    <button disabled={busy} className="f36-skip" onClick={leave}>{fresh?"先用空白桌面":"返回"}</button></div>
  </header>
  {folded?<button ref={resume} className="meet37-resume" data-do="resume37" aria-label={"继续和"+name+"聊天"} title="继续聊天" onClick={()=>fold(false)}>{portrait}</button>:<>
  <div className={"meet37-viewport"+(proposal?" proposed":"")}>
   <div className="meet37-rail">
    <section className={"meet37-chat"+(intro?" new":"")} aria-label="与咚豆聊聊日常">
     <div className="meet37-identity">
      <button className="meet37-avatar" disabled={busy} title="定制伙伴形象" aria-label="定制伙伴形象" onClick={()=>show(true)}>
       {portrait}
      </button>
      <strong>{intro?"嗨，我是"+name:name}</strong>
      <span className="d36-spacer"/>
      {intro?<small title="对话只在本次引导期间保留"><Icon id="lock" n={12}/>仅本次</small>:
        <button className="meet37-log-toggle" aria-expanded={expanded} aria-controls="meet37-log" onClick={()=>expand(!expanded)}>{expanded?"收起记录":"刚才聊的"}</button>}
      <button className="meet37-fold" data-do="fold37" aria-label="暂时收起对话" title="暂时收起" onClick={()=>fold(true)}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3 8H13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
      </button>
     </div>
     {!intro&&<div id="meet37-log" data-expanded={expanded} className="meet37-history" ref={log} role="log" aria-label="本次对话">
       {history.map((row,i)=><div key={i} data-turn37="">
         <p>{row.question}</p><span>{row.reply}</span></div>)}
     </div>}
     <p id="meet37-question" aria-live="polite">{title}</p>
     {!proposal&&<div className="meet37-answers">
      {p.choices.map(answer=><button key={answer} disabled={!!input.trim()||busy} onClick={()=>receive(answer)}>{answer}</button>)}
     </div>}
     {proposal&&current&&<p className="meet37-summary">{s.note||"想改哪儿？比如说「改到下午三点」。"}
      <small>陪伴方式 · {levels[designed.level]}{s.hidden?" · 隐藏形象":""}</small></p>}
     <form className="meet37-composer" onSubmit={e=>{e.preventDefault();receive(input)}}>
       <textarea id="first36-story" ref={field} aria-label="回复咚豆" maxLength={650} rows={1} disabled={busy} value={input} onChange={e=>type(e.target.value)}
        placeholder={proposal?"有哪里不合你的习惯？":intro?"随便聊两句…":"回复"+name+"…"}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();receive(input)}}}/>
       <button data-do="interpret" type="submit" className="d36-go" disabled={busy||!input.trim()} aria-label="发送"><Icon id="send" n={21}/></button>
     </form>
     {note&&<div className="meet37-status" role="status">{note}</div>}
     <div className="meet37-links">
      {!!history.length&&<button disabled={busy} data-do="undo-turn" onClick={undo}>↶ 撤回上一句</button>}
      {!intro&&!proposal&&!s.edit&&<button disabled={busy||!!input.trim()} onClick={()=>receive("先跳过")}>跳过这句</button>}
      {!proposal&&!s.edit&&!!s.groups.length&&<button disabled={busy||!!input.trim()} className="meet37-plan" data-do="propose" onClick={propose}>先看看你的想法 <Icon id="go" n={15}/></button>}
      {proposal&&current&&!busy&&<button onClick={()=>void hint()} title="只把组件类型和困难类别交给本机模型">在本机再想一步</button>}
      {proposal&&current&&(current.hint||designed.flows[idx]?.steps.length>current.steps.length)&&
       <button disabled={busy} onClick={()=>revise(idx,{hint:undefined,omitHint:true})}>不加这一步</button>}
      {busy&&<button onClick={()=>void stop()}>停止</button>}
     </div>
    </section>
    {proposal&&<aside className="meet37-right" aria-label="咚豆的布置建议">
      <Preview37 {...designed} selected={idx} select={i=>{set({...frame,state:{...s,focus:i,note:""}});explain("")}}
        onRemove={remove} onMode={mode=>revise(idx,{mode})} onStart={start=>set({...frame,start})}
        onTone={tone=>set({...frame,tone})} onDock={dock=>set({...frame,dock})}/>
    </aside>}
   </div>
  </div>
  {proposal&&<footer className="meet37-bottom">
    <button disabled={busy} onClick={()=>push({...frame,state:continue37(s)},"再聊聊")}>再聊聊</button>
    <span className="d36-spacer"/>
    <button disabled={busy||!!input.trim()} data-do="customize" onClick={()=>accept("flows")}>调整细节</button>
    <button disabled={busy||!!input.trim()} data-do="review37" className="d36-go" onClick={()=>accept("review")}>核对这份安排 <Icon id="go" n={17}/></button>
   </footer>}
  </>}
  {appearance&&<Modal36 label="我们怎么相处" wide close={()=>{show(false)}}>
    <div className="meet37-look"><FirstLook36 {...{alias,rename,identity,change}}/></div>
    <footer><button className="d36-go" onClick={()=>{show(false)}}>继续聊天</button></footer>
  </Modal36>}
 </div>
}
