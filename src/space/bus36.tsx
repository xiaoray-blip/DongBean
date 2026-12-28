import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {canvasModes22} from "../lib/canvas22";
import {capabilities39} from "../lib/capabilities39";
import type {Board,Design} from "../lib/living";
import type {Scene36} from "../lib/scenes36";
import {err22} from "../lib/livingRun";
import {interruptible} from "../lib/service/cycle/limits";
import {stopEngineSession} from "../platform/bridgeWait";
import {queueQuestion} from "../platform/answerQueue";

export type Send36=(op:string,args?:Record<string,unknown>,owner?:AbortSignal)=>Promise<any>;
type Prompt={kind:string;token:string;preview:any;resolve:(answer:Record<string,unknown>|null)=>void};
const verbs:Record<string,string>={
  editResource:"更新资料",agenda:"核对日程",table:"核对数据表",pauseWork:"暂停调度",
  humanKeep:"保留这次认可的方法",humanReview:"确认本轮反馈",humanUndo:"回退到上一个方法",humanForget:"忘记指定方法",
  cycleTry:"试用本次方案",cycleKeep:"保留此做法",cycleDecide:"确认本次试用",cycleUndo:"撤销改善",cycleForget:"清除已选方法",
  needApply:"按本次安排创建工作流",needFeedback:"确认这次反馈",needTry:"确认本次试用",resumeWork:"恢复后台调度",
  practicePolicy:"更改练习范围",adoptPractice:"采纳练习方法",forgetPractice:"忘记练习",syncReview:"核对同步变更",

  setup36:"确认这次布置",restartPlan:"重新开始工作流",removeSpace:"删除工作空间",settings:"更新学习与陪伴偏好",guide:"一起布置",design:"挑一个顺手的布局",plan:"保存这条工作流",finish:"完成当前步骤",
  enableContinuity:"启用本机加密档案",restore:"用此档案替换当前环境",identity:"更新伙伴",memory:"记住这件事",forget:"删除这条记忆",
  needForget:"清除需求记录并关闭发现",eraseHabits:"清除习惯记录",resource:"加入资料库",publish:"保存到资料库",results:"保存本次运行结果",
  decision:"这一步需要你决定",flow:"运行这条流程",study:"对照资料",mission:"开始研究",use:"运行这件工具",install:"保存验证后的工具",
  check:"在隔离环境中测试",repair:"重新测试修改方案",learningPolicy:"设置训练范围",nativeBuild:"构建独立应用",desktopTransfer:"在软件之间传递数据"
};
export function Modal36({children,close,label,wide=false}:{children:ReactNode;close:()=>void;label:string;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=ref.current!;node.showModal();return ()=>node.close()},[]);
  return <dialog ref={ref} className={"d36-modal"+(wide?" d36-wide":"")} aria-label={label} onCancel={e=>{e.preventDefault();close()}}>
    <div className="d36-modal-head"><strong>{label}</strong><span data-bean-anchor=""/><button aria-label="关闭" onClick={close}>×</button></div>{children}
  </dialog>;
}
const methods:Record<string,string>={...canvasModes22,quiet:"暂停主动打扰",bookmark:"安静并保留书签",choose:"自行选择继续阅读的时间",hint:"提示练习",solo:"独立作答",transfer:"应用练习",read:"逐行查看",align:"按字段对齐",units:"统一单位"};
const benefits:Record<string,string>={easier:"操作更容易",clearer:"更清楚","fewer-interruptions":"打扰更少",quality:"结果更好",independence:"可以独立完成"};
function Review({p,status}:{p:Prompt;status:any}){
  const [index,choose]=useState(0),[text,type]=useState("");
  const v=p.preview??{},close=()=>p.resolve(null),options:Design[]=p.kind==="design"&&Array.isArray(v.options)?v.options:[];
  const method=["cycleTry","cycleKeep","cycleResume","humanKeep"].includes(p.kind);
  const name=status?.boards?.find((item:any)=>item.id===v.board)?.name;
  const simple=method||["setup36","guide","settings","plan","enableContinuity","finish","resource","publish","needForget","eraseHabits","restore","design"].includes(p.kind);
  const title=verbs[p.kind]||capabilities39[p.kind]?.label||"核对本次操作 · "+p.kind;
  return <Modal36 close={close} label={title} wide={options.length>0}>
    <section className="d36-review">
      {method&&<>
        {name&&<small>工作区　{name}</small>}
        {v.method&&<b>{methods[v.method]||v.method}{v.minutes?"　·　"+v.minutes+" 分钟":""}</b>}
        {p.kind==="cycleTry"&&<p>先体验这次变化，可以随时退回。{v.keepAllowed?"体验后再决定是否保留。":"仅本次试用。"}</p>}
        {p.kind==="cycleKeep"&&<p>以后在这个工作区沿用此方法。{v.savePosition?"将一同保存阅读位置。":""}</p>}
        {v.repeat&&<b>每周{v.repeat.days.map((n:number)=>"日一二三四五六"[n]).join("、")}　{v.repeat.at}　{v.repeat.minutes} 分钟</b>}
        {v.removeRepeat&&<b>这也会取消之前的重复安排。</b>}
        {p.kind==="cycleResume"&&<p>继续阅读所选资料，从第 {v.offset} 个字符后开始。</p>}
        {p.kind==="humanKeep"&&<>
          <b>{v.steps?.map((step:any)=>step.label||step.op).join(" → ")}</b>
          <p>改善原因　{benefits[v.benefit]||v.benefit}</p>
          <small>仅保留步骤和反馈，不存放资料内容，也不会自动重放操作。</small>
        </>}
      </>}
      {p.kind==="setup36"&&<>
        <p>{v.alias||"咚豆"} · {v.flows?.length??0} 条流程 · {v.favorites?.length??0} 个固定入口</p>
        {v.flows?.map((f:any,i:number)=><p key={i}><b>{f.board?"更新 · ":""}{f.title}</b>　{f.at}　{f.steps.map((s:any)=>s.label).join(" → ")}</p>)}
        <small>只应用你确认的流程与空间，不直接执行。{v.learn?"开启本机应用习惯学习和需求发现。":"不新增学习授权。"}</small>
      </>}
      {v.notice&&<p>{v.notice}</p>}
      {v.reason&&<p>{v.reason}</p>}
      {p.kind==="guide"&&<><p>{v.personal?.moments?.map((m:any)=>[m.at,m.title].filter(Boolean).join(" ")).join("　")||"保留自由空间"}</p>
        {v.added.map((d:Design,i:number)=><p key={i}><b>{d.title}</b>　{d.cells.map(c=>c.title).join(" · ")}</p>)}
        <small>本次只调整空间与偏好。习惯学习和电脑权限需要另外开启。</small></>}
      {p.kind==="settings"&&<p>习惯学习 {v.learn?"开":"关"}　需求发现 {v.needs?"开":"关"}　长期记忆 {v.memory?"开":"关"}　陪伴等级 {v.level}</p>}
      {p.kind==="restore"&&<p>将替换当前环境与任务，含 {v.boards} 个空间、{v.resources} 份资料。原有学习权限不会继承。</p>}
      {p.kind==="plan"&&<p>{v.steps.map((s:any)=>s.app.name).join(" → ")}</p>}
      {p.kind==="finish"&&<p>{v.name} · {v.steps.filter((s:any)=>s.done).length} / {v.steps.length}</p>}
      {["publish","resource"].includes(p.kind)&&<><b>{v.name}</b><pre>{v.text?.slice(0,1000)}</pre></>}
      {options.length>0&&<div className="d36-variants">{options.map((d,i)=><button key={i} aria-pressed={index===i} onClick={()=>choose(i)}>
        <b>{d.label}</b><span>{d.title}</span><div>{d.cells.map(c=><i key={c.id} style={{gridColumn:"span "+c.size}}>{c.title}</i>)}</div>
      </button>)}</div>}
      {simple?<details><summary>查看完整变更</summary><pre>{JSON.stringify(v,null,2)}</pre></details>:<pre>{JSON.stringify(v,null,2)}</pre>}
      {p.kind==="decision"&&<textarea placeholder="输入这一步的结果" value={text} onChange={e=>type(e.target.value)}/>}
    </section>
    <footer className="d36-row"><button onClick={close}>取消</button><button className="d36-go" onClick={()=>p.resolve(p.kind==="design"?{index}:p.kind==="decision"?{text}:{})}>{p.kind==="design"?"应用此布局":p.kind==="guide"?"就这样布置":"确认本次操作"}</button></footer>
  </Modal36>
}

// One transaction owns the engine from proposal through all nested reviews.
// Visits and autosaves wait behind it; emergency stop bypasses the queue.
export function useBus36(notice:(s:string)=>void){
  const [status,setStatus]=useState<any>(),[busy,working]=useState(false),[prompt,show]=useState<Prompt>();
  const tail=useRef<Promise<any>>(Promise.resolve()),epoch=useRef(0),pending=useRef<Prompt>();
  const [saved,mark]=useState<"ready"|"dirty"|"error">("ready");
  const draft=useRef<{space:Scene36;boardData?:Board}>(),timer=useRef(0);
  const lifetime=useRef(new AbortController());
  const stopping=useRef<Promise<boolean>>();
  const retire=useCallback(()=>{
    const old=lifetime.current;
    epoch.current++;
    clearTimeout(timer.current);
    lifetime.current=new AbortController();
    tail.current=Promise.resolve();
    old.abort(Error("操作已停止。"));
    pending.current?.resolve(null);
    pending.current=undefined;
    // Do not auto-submit a pending draft to a new session. The editor
    // still owns the actual document; the next explicit edit starts a draft.
    if(draft.current){draft.current=undefined;mark("error")}
    show(undefined);
    working(false);
  },[]);
  const direct:Send36=useCallback(async(op,args={})=>window.dongBeanEngine!.dispatch({...args,op}),[]);
  const dequeue=useCallback((task:()=>Promise<any>)=>{
    const ticket=epoch.current,owner=lifetime.current.signal;
    if(stopping.current)return Promise.reject(Error("正在停止任务，暂不提交新操作。"));
    const run=tail.current.then(()=>{if(ticket!==epoch.current)throw Error("操作已停止。");return task()});
    tail.current=run.catch(()=>{});
    return interruptible(owner,()=>run);
  },[]);
  const persist=useCallback(async()=>{
    const snapshot=draft.current;
    if(!snapshot)return;
    try{
      await direct("spaceWrite",snapshot);
      if(draft.current===snapshot){draft.current=undefined;mark("ready")}
    }catch(e){if(draft.current===snapshot)mark("error");throw e}
  },[direct]);
  const flush=useCallback(()=>dequeue(persist),[dequeue,persist]);
  const write=useCallback((space:Scene36,boardData?:Board)=>{
    if(boardData&&draft.current?.boardData&&draft.current.boardData.id!==boardData.id)throw Error("请等待当前空间保存。");
    draft.current={space,boardData:boardData??draft.current?.boardData};
    mark("dirty");clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>void flush().catch(e=>notice(err22(e))),320);
  },[flush,notice]);
  const send:Send36=useCallback((op,args={},owner)=>{
    if(op==="ask"){
      const ticket=epoch.current;
      return queueQuestion((admit,waiting)=>dequeue(async()=>{
        waiting.throwIfAborted();
        await persist();
        if(epoch.current!==ticket)throw Error("操作已停止。");
        return admit();
      }),async answerId=>{
        const response=await direct("ask",{...args,answerId});
        if(epoch.current!==ticket)throw Error("操作已停止。");
        return response;
      },answerId=>epoch.current===ticket?direct("cancelAnswer",{answerId}):Promise.resolve({cancelled:false}),
        owner?AbortSignal.any([lifetime.current.signal,owner]):lifetime.current.signal);
    }
    return dequeue(async()=>{
    const generation=epoch.current;
    const guard=()=>{if(generation!==epoch.current)throw Error("操作已停止。")};
    const quiet=["status","spaceRead","continuity","board","visit","needs","growth","read","review","missionStatus","software","nativeStatus"].includes(op);
    if(!quiet)working(true);
    try{
      await persist();guard();
      let result=await direct(op,args);guard();
      while(result?.token&&result.kind){
        const answer=await new Promise<Record<string,unknown>|null>(resolve=>{
          const p={...result,resolve};pending.current=p;show(p);
        });
        guard();pending.current=undefined;show(undefined);
        if(!answer){await direct("discard");throw Error("已取消。")}
        const preview=result.preview;
        result=await direct("confirm",{...answer,token:result.token});guard();
        if(op==="guide"&&result?.applied)result={...result,...preview};
      }
      if(op==="status")setStatus(result);
      else if(!quiet||op==="visit"||op==="needs"){const s=await direct("status");guard();setStatus(s)}
      return result;
    }finally{if(!quiet&&generation===epoch.current)working(false)}
    });
  },[dequeue,direct,persist]);
  const stop=useCallback(async()=>{
    if(stopping.current){
      if(!await stopping.current)throw Error("未能确认桌面引擎停止及撤权状态。");
      return;
    }
    retire();
    const stoppingNow=stopping.current=stopEngineSession(op=>direct(op));
    try{
      if(!await stoppingNow)throw Error("未能确认桌面引擎停止及撤权状态。");
      notice("已停止任务并撤销本次会话授权。");
    }finally{if(stopping.current===stoppingNow)stopping.current=undefined}
  },[direct,notice,retire]);
  useEffect(()=>{
    function interrupt(e:KeyboardEvent){
      if(!e.ctrlKey||!e.shiftKey||e.code!=="KeyX"||e.defaultPrevented)return;
      e.preventDefault();void stop().catch(()=>notice("未能确认停止结果。"));
    }
    window.addEventListener("keydown",interrupt,true);
    return ()=>window.removeEventListener("keydown",interrupt,true);
  },[stop,notice]);
  useEffect(()=>window.dongBeanEngine?.onInterrupted?.(()=>{retire();notice("已请求紧急停止并撤权。")}),[notice,retire]);
  useEffect(()=>()=>{
    clearTimeout(timer.current);pending.current?.resolve(null);epoch.current++;
    const old=lifetime.current;
    lifetime.current=new AbortController();
    old.abort(Error("已退出工作区。"));
  },[]);
  return {send,status,busy,stop,save:write,flush,saved,approval:prompt?<Review key={prompt.token} p={prompt} status={status}/>:null};
}
