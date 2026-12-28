import {useCallback, useEffect, useRef, useState, type ReactNode} from "react";
import {useBus36} from "../space/bus36";
import {canvasModes22,parseCanvas22} from "../lib/canvas22";
import "./journey.css";
import "./polishStudio.css";

type Aim="learn"|"compare"|"rest"|"layout";
type Item={id:string;name:string};
type Step={op:string;label:string;ticket?:string;inputs?:{resource?:string;ids?:string[]}};
type Method={key:string;version:number;benefit:string;steps:Step[];at:number};
type Round={id:string;until:number;source:string;explicit:boolean;completed:Step[];next?:Step;before?:Step[];
  unresolved:Step[];pendingResearch:boolean;proposed:Step[];modelFocus?:Step[];canKeep:boolean;
  review?:{stepDifference?:number;blocked:boolean;alternatives:Step[]};
  idea?:{why:string;aim?:Aim;skill?:string;minutes?:number}};
type Journey={board?:string;methods:Method[];round?:Round;quiet:boolean};
type Repeat={days:number[];at:string;minutes:number};
type Retained={board:string;aim:Aim;baseline:string;next?:string;skill?:string;repeat?:Repeat;resumeAvailable?:boolean};
type Cycle={quietUntil?:number;active?:{board:string;until:number;aim:Aim;method:string;verified:boolean};retained:Retained[]};
type Pair={left:{raw:string}[];right:{raw:string}[];status:string;normalized?:{left:string;right:string;delta:string;unit:string}};
type Trial={trial:string;board:string;until:number;round:string;aim:Aim;method:string;reuse:boolean;repeat?:Repeat;
  answer?:{correct:boolean;explanation:string};evidence:{prompt?:string;hint?:string;mode?:string;source?:string;cells?:number;
    preserved?:boolean;quietUntil?:number;mark?:{offset:number;resource:string};rows?:Pair[];headers?:{left:{raw:string};right:{raw:string}};
    stats?:{matched:number;different:number;review:number;equal:number;converted:number}}};
type Execute=(op:string,args?:Record<string,unknown>,done?:(v:any)=>void)=>void;

// The engine deliberately omits the answer and trial token from status. Keep only
// this renderer's live receipt, never put it in a scene, URL, or browser storage.
let receipt:Trial|undefined;
let expiry:number|undefined;
function remember(value?:Trial){
  receipt=value;window.clearTimeout(expiry);
  if(value)expiry=window.setTimeout(()=>{receipt=undefined},Math.max(0,value.until-Date.now()));
}
const benefits:Record<string,string>={easier:"更省力",clearer:"更容易理解","fewer-interruptions":"打扰更少",quality:"结果更好",independence:"能独立完成"};
const methods:Record<string,string>={...canvasModes22,quiet:"安静一会儿",bookmark:"安静并留书签",choose:"休息后自主续读",
  read:"并排阅读",align:"按项目对齐",units:"核对数值与单位",hint:"提示练习",solo:"独立练习",transfer:"换个情境练习"};
const aims={learn:"随堂练习",compare:"资料对照",rest:"安静时段",layout:"空间布局"};
const ideas=[["book","练习百分比"],["compare","对照两份资料"],["grid","调整布局"],["moon","安静 30 分钟"]];
const sources:Record<string,string>={local:"本机建议",approved:"沿用我的方法",model:"模型辅助",feedback:"根据反馈调整"};
const labels:Record<string,string>={read:"原文",matched:"已对齐",missing:"缺项",duplicate:"重复项",review:"待核对",equal:"相等",different:"有差异"};
const days="日一二三四五六";
const time=(at:number)=>new Date(at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false});
const formatRule=(rule:Repeat)=>"每周"+rule.days.map(i=>days[i]).join("、")+" "+rule.at+" 起，"+rule.minutes+" 分钟";
const paths:Record<string,string>={
  back:"M19 12H5m6 6-6-6 6-6",next:"M5 12h14m-6 6 6-6-6-6",refresh:"M20 5v5h-5m5 0a8.3 8.3 0 1 0-.7 6",
  book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",grid:"M3 4h18v16H3zM10 4v16m0-9h11",
  compare:"M3 5h7v14H3zM14 5h7v14h-7zM5.5 9h2m9 4h2",moon:"M20.8 14.6A9 9 0 0 1 9.4 3.2a9 9 0 1 0 11.4 11.4Z",
  leaf:"M5 17C2 8 12 7 20 3c0 11-4 18-13 16M3 22l11-11",check:"m5 12 5 5L20 7",
  flag:"M5 21V4c4-3 10 3 15 0v10c-5 3-11-3-15 0",stop:"M5 5h14v14H5z",plus:"M12 5v14M5 12h14",
  save:"M6 4h12v17l-6-4-6 4z",clock:"M12 3a9 9 0 1 0 .001 0M12 7v5l3 2",close:"m6 6 12 12M6 18 18 6"
};
function Icon({name}:{name:string}){
  return <svg className="hj-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
function Steps({list}:{list:Step[]}){
  return <div className="hj-steps">{list.map((s,i)=><span key={i}>{i>0&&<Icon name="next"/>}{s.label}</span>)}</div>;
}
function Pick({items,value,change,caption,exclude}:{items:Item[];value:string;change:(s:string)=>void;caption:string;exclude?:string}){
  return <select aria-label={caption} value={value} onChange={e=>change(e.target.value)}>
    <option value="">{caption}</option>{items.map(x=><option disabled={exclude===x.id} key={x.id} value={x.id}>{x.name}</option>)}
  </select>;
}
function AddMaterial({run,expanded=false}:{run:Execute;expanded?:boolean}){
  const [name,title]=useState(""),[text,write]=useState("");
  return <details className="hj-detail" open={expanded||undefined}><summary>添加文本或表格</summary>
    <input aria-label="资料名称" maxLength={120} value={name} placeholder="资料名称" onChange={e=>title(e.target.value)}/>
    <textarea rows={4} aria-label="资料内容" maxLength={65536} value={text} placeholder={"粘贴正文，或输入表格，例如\n项目,数值,单位\n功率,1,W"} onChange={e=>write(e.target.value)}/>
    <button disabled={!name.trim()||!text.trim()} onClick={()=>run("resource",{name:name.trim(),text},()=>{title("");write("")})}><Icon name="plus"/>存入资料库</button>
  </details>;
}

function TryPanel({round,board,retained,items,layout,run}:{round:Round;board:string;retained:Retained[];items:Item[];layout:string;run:Execute}){
  const aim=round.idea!.aim!;
  const [skill,setSkill]=useState(round.idea?.skill||"ratio"),[minutes,duration]=useState(String(round.idea?.minutes??30));
  const [a,left]=useState(""),[b,right]=useState(""),[offset,position]=useState("0");
  const [mode,setMode]=useState(layout==="single"?"cards":"single"),[advance,next]=useState(false);
  const prior=retained.find(x=>x.board===board&&x.aim===aim&&(aim!=="learn"||x.skill===skill));
  const reuse=!!prior&&!advance,mark=aim==="rest"&&!!prior&&(advance||prior.baseline!=="quiet");
  const changeMode=aim==="layout"&&!reuse;
  const args:Record<string,unknown>={board,round:round.id};
  if(prior)args.advance=advance;
  if(aim==="learn")args.skill=skill;
  if(aim==="compare")args.ids=[a,b];
  if(changeMode)args.mode=mode;
  if(aim==="rest"){
    args.minutes=Number(minutes);
    if(mark&&a){args.resource=a;args.offset=Number(offset)}
  }
  const allowed=aim==="compare"?!!a&&!!b&&a!==b:aim==="rest"?Number.isInteger(+minutes)&&+minutes>0&&+minutes<=240&&
    (!mark||(a?!!offset&&Number.isInteger(+offset)&&+offset>=0:prior?.resumeAvailable)):!changeMode||mode!==layout;
  return <div className="hj-block">
    <h3><Icon name={{learn:"book",compare:"compare",rest:"moon",layout:"grid"}[aim]}/>{aims[aim]}</h3>
    {aim==="learn"&&<div className="hj-row">{Object.entries({ratio:"比例",average:"平均数",percent:"百分比"}).map(([key,title])=>
      <button key={key} aria-pressed={skill===key} onClick={()=>{setSkill(key);next(false)}}>{title}</button>)}</div>}
    {prior&&<div className="hj-row">
      <button aria-pressed={!advance} onClick={()=>next(false)}>沿用 · {methods[prior.baseline]}</button>
      {(prior.next||aim==="layout")&&<button aria-pressed={advance} onClick={()=>next(true)}>尝试{prior.next?methods[prior.next]:"新布局"}</button>}
    </div>}
    {changeMode&&<div className="hj-grid">{Object.entries(canvasModes22).map(([key,title])=>
      <button key={key} disabled={key===layout} aria-pressed={key===mode&&key!==layout} onClick={()=>setMode(key)}>{title}{key===layout?" · 当前":""}</button>)}</div>}
    {aim==="compare"&&<>
      <p>选择两份带表头的资料，每份最多 256 行。</p>
      <details className="st-more"><summary>表格格式</summary><p>依次写项目、数值和可选的单位，用逗号或制表符分隔。</p></details>
      <div className="hj-pair"><Pick items={items} caption="左侧资料" value={a} change={left} exclude={b}/><Pick items={items} caption="右侧资料" value={b} change={right} exclude={a}/></div>
      <AddMaterial run={run}/>
    </>}
    {aim==="rest"&&<>
      <p>暂停建议与后台研究，保留已设提醒。试用后可以设置每周重复。</p>
      <div className="hj-row"><label>本次 <input type="number" min="1" max="240" value={minutes} onChange={e=>duration(e.target.value)}/> 分钟</label>
        {[15,30,60].map(m=><button key={m} aria-pressed={m===+minutes} onClick={()=>duration(String(m))}>{m} 分钟</button>)}</div>
      {mark&&<><Pick items={items} value={a} change={left} caption={prior.resumeAvailable?"沿用上次阅读位置":"请选择阅读资料"}/>
        {a&&<label>已读字符数 <input type="number" min="0" value={offset} onChange={e=>position(e.target.value)}/></label>}<AddMaterial run={run}/></>}
    </>}
    <div className="hj-row"><button className="hj-primary" disabled={!allowed} onClick={()=>run("humanTry",args,out=>{
      remember({...out,round:round.id,aim,reuse,repeat:prior?.repeat});
    })}>核对并试用<Icon name="next"/></button></div>
  </div>;
}

function Evidence({trial,run,items}:{trial:Trial;run:Execute;items:Item[]}){
  const e=trial.evidence,s=e.stats,[answer,type]=useState("");
  return <div className="hj-block"><h3>{methods[trial.method]}<small>试用至 {time(trial.until)}</small></h3>
    {e.prompt&&<><p className="hj-question">{e.prompt}</p>
      {e.hint&&<details className="hj-detail"><summary>看提示</summary>{e.hint}</details>}
      {trial.answer?<p role="status"><b>{trial.answer.correct?"回答正确":"再看一下思路"}</b>　{trial.answer.explanation}</p>:
        <div className="hj-row"><input aria-label="答案" inputMode="decimal" placeholder="填写数字" maxLength={14} value={answer} onChange={ev=>type(ev.target.value)}/>
          <button className="hj-primary" disabled={!answer.trim()} onClick={()=>run("cycleAnswer",{trial:trial.trial,answer:answer.trim()},result=>remember({...trial,answer:result}))}>核对答案</button></div>}
    </>}
    {e.mode&&<><p>{methods[e.source!]||"原布局"} → {methods[e.mode]} · {e.cells} 个组件{e.preserved?"，保留原有设置":""}</p>
      <p>返回工作空间查看试用效果，再回来决定是否保留。</p></>}
    {e.quietUntil&&<p>已开启安静时段，至 {time(e.quietUntil)}。{e.mark&&"已标记《"+items.find(i=>i.id===e.mark?.resource)?.name+"》第 "+e.mark.offset+" 个字符后的位置。"}</p>}
    {e.rows&&s&&<>
      <p>{e.rows.length} 行{trial.method!=="read"&&" · 对齐 "+s.matched+" 项 · 待核对 "+s.review+" 项"}{trial.method==="units"&&" · 换算 "+s.converted+" 项 · 差异 "+s.different+" 项"}</p>
      <div className="hj-table"><table><thead><tr><th>{e.headers?.left.raw}</th><th>{e.headers?.right.raw}</th><th>核对</th></tr></thead>
        <tbody>{e.rows.map((row,i)=><tr key={i}><td>{row.left.map(v=>v.raw).join("\n")||"—"}</td><td>{row.right.map(v=>v.raw).join("\n")||"—"}</td>
          <td>{labels[row.status]}{row.normalized&&<div>差值 {row.normalized.delta} {row.normalized.unit}</div>}</td></tr>)}</tbody></table></div>
    </>}
  </div>;
}

function Actions({items,round,run}:{items:Item[];round:Round;run:Execute}){
  const [op,choose]=useState(""),[query,write]=useState(""),[item,select]=useState("");
  const [out,show]=useState<ReactNode>();
  const choices:Record<string,string>={read:"阅读资料",search:"搜索资料",ask:"向伙伴提问",study:"分析资料",resource:"添加资料"};
  const next=round.next,action=op||(next&&Object.hasOwn(choices,next.op)?next.op:items.length?"read":"resource");
  const needsItem=action==="read"||action==="study";
  const resource=item||next?.inputs?.resource||next?.inputs?.ids?.[0]||"";
  function submit(){
    const args:Record<string,unknown>=next?.op===action?{step39:next.ticket}:{};
    if(action==="read")args.resource=resource;
    else args.text=query.trim();
    if(action==="study")args.ids=[resource];
    run(action,args,outcome=>{
      if(action==="search"){
        const hits:Item[]=outcome.results.map((r:{id:string})=>items.find(i=>i.id===r.id)).filter(Boolean);
        show(hits.length?<div className="hj-row">{hits.map(hit=><button key={hit.id} onClick={()=>{select(hit.id);choose("read");show(null)}}>{hit.name}</button>)}</div>:"没有找到匹配资料。");
      }else show(action==="read"?outcome.text:action==="ask"?outcome.response:"分析笔记已存入资料库。");
      choose("");select("");write("");
    });
  }
  return <div className="hj-block">
    <div className="hj-between"><h3>{next?"建议下一步 · "+next.label:"下一步"}</h3>
      <select className="st-pick" aria-label="选择本轮操作" value={action} onChange={e=>{choose(e.target.value);write("");show(null)}}>
        {Object.entries(choices).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
    </div>
    {next&&!Object.hasOwn(choices,next.op)&&<p>可在「全部工具」中{next.label}，也可以在这里继续处理资料。</p>}
    {action==="resource"||needsItem&&!items.length?<>{needsItem&&<p>资料库还是空的，先添加一份资料。</p>}<AddMaterial run={run} expanded/></>:<>
      {needsItem&&<Pick items={items} value={resource} change={select} caption="选择资料"/>}
      {action!=="read"&&<input aria-label={choices[action]} value={query} maxLength={action==="search"?200:action==="study"?300:4000}
        placeholder={action==="ask"?"向伙伴提问":action==="search"?"输入本机检索关键词":"希望重点分析什么（可选）"} onChange={e=>write(e.target.value)}/>}
      <button className="hj-primary" disabled={needsItem?!resource:!query.trim()} onClick={submit}>{action==="ask"?"发送":choices[action]}</button>
    </>}
    {out&&<div className="hj-output">{out}</div>}
  </div>;
}

function Feedback({board,round,trial,verified,enabled,run}:{board:string;round:Round;trial?:Trial;verified:boolean;enabled:boolean;run:Execute}){
  const [benefit,choose]=useState(""),[reason,explain]=useState(""),[reject,revise]=useState(false);
  const [repeat,toggle]=useState(!!trial?.repeat),[rule,update]=useState<Repeat>(trial?.repeat??{days:[],at:"",minutes:round.idea?.minutes??30});
  const scheduled=trial?.aim==="rest"&&repeat;
  const valid=!scheduled||!!rule.days.length&&!!rule.at&&Number.isInteger(rule.minutes)&&rule.minutes>=1&&rule.minutes<=240;
  const allowed=trial?verified&&(!trial.reuse||scheduled)&&valid:round.canKeep&&!!benefit;
  function decide(decision:string){
    const args:Record<string,unknown>={board,round:round.id,decision};
    if(trial)args.trial=trial.trial;
    if(decision==="keep"){
      args.helped=true;
      if(!trial)args.benefit=benefit;
      if(scheduled)args.repeat=rule;
    }else if(decision==="reject"&&!trial&&reason.trim())args.reason=reason.trim();
    run("humanReview",args);
  }
  return <div className="hj-feedback">
    <h3>这次对你有帮助吗？</h3>
    {!trial&&<>
      {round.review?.stepDifference!==undefined&&<p>与上次结束在同一操作，{round.review.stepDifference===0?"步骤数相同":(round.review.stepDifference>0?"多":"少")+Math.abs(round.review.stepDifference)+" 步"}。实际效果由你判断。</p>}
      {round.completed.length>0&&<select aria-label="有帮助的地方" value={benefit} onChange={e=>choose(e.target.value)}>
        <option value="">选择有帮助的地方</option>
        {Object.entries(benefits).map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>}
      {!round.canKeep&&enabled&&<p>{round.review?.blocked?"本轮仍有待处理的步骤，暂时无法保留。":"完成一项操作后，可以保留这次的方法。"}</p>}
      {reject&&<input aria-label="不合适的原因" value={reason} maxLength={240} placeholder="哪里不合适？（可选）" onChange={e=>explain(e.target.value)}/>}
    </>}
    {trial?.aim==="rest"&&<>
      <label><input type="checkbox" checked={repeat} onChange={e=>toggle(e.target.checked)}/> 每周在这个空间重复</label>
      {scheduled?<div className="hj-schedule">
        <div className="hj-row">{[1,2,3,4,5,6,0].map(d=><button key={d} aria-label={"星期"+days[d]} aria-pressed={rule.days.includes(d)}
          onClick={()=>update({...rule,days:rule.days.includes(d)?rule.days.filter(n=>n!==d):[...rule.days,d]})}>{days[d]}</button>)}</div>
        <div className="hj-row"><label>开始 <input type="time" value={rule.at} onChange={e=>update({...rule,at:e.target.value})}/></label>
          <label>持续 <input type="number" value={rule.minutes||""} min="1" max="240" onChange={e=>update({...rule,minutes:Number(e.target.value)})}/> 分钟</label></div>
        {!valid&&<p>选择至少一天，填写开始时间和 1 至 240 分钟的时长。</p>}
      </div>:trial.repeat&&!trial.reuse&&<p>保留新方案会取消原有的每周安排。</p>}
    </>}
    {trial&&!verified&&<p>{trial.aim==="learn"&&!trial.answer?"答对这道题后可以保留方法。":"本次未通过验证，可以只用这次，或结束后再试。"}</p>}
    {trial?.reuse&&!scheduled&&<p>这套方法已经保留。{trial.aim==="rest"?"勾选每周重复后可更新时段。":""}</p>}
    {!enabled&&<p>保留方法需要开启习惯学习与需求发现。<button className="hj-link" onClick={()=>run("settings",{learn:true,needs:true})}>核对设置</button></p>}
    <div className="hj-row">
      <button className="hj-primary" disabled={!enabled||!allowed} onClick={()=>decide("keep")}><Icon name="save"/>有帮助，保留</button>
      <button onClick={()=>decide("once")}>只用这次</button>
      <button className="hj-link" onClick={()=>!trial&&!reject?revise(true):decide("reject")}>{reject?"确认不保留":"不合适"}</button>
    </div>
  </div>;
}

export function HumanJourney({onClose,onTools}:{onClose:()=>void;onTools?:()=>void}){
  const [message,notice]=useState(""),[journey,setJourney]=useState<Journey>(),[cycle,setCycle]=useState<Cycle>();
  const [board,select]=useState(""),[layout,arrange]=useState(""),[pending,wait]=useState(false);
  const [goal,type]=useState(""),[model,assist]=useState(false),[fresh,rethink]=useState(false);
  const {send,status,busy,approval,stop}=useBus36(notice);
  const epoch=useRef(0),locked=useRef(false),connected=!!window.dongBeanEngine;
  const boards:Item[]=status?.boards??[],items:Item[]=status?.resources??[];
  const round=journey?.round,active=cycle?.active,trial=active&&receipt?.round===round?.id&&receipt?.until===active.until&&receipt?.board===board?receipt:undefined;
  const disabled=busy||pending,enabled=status?.learn&&status?.needs?.enabled;
  const reload=useCallback(async(target:string,id:number)=>{
    const valid=()=>{if(epoch.current!==id)throw Error("操作已停止。")};
    const state=await send("status");valid();
    const data:Journey=await send("humanStatus",target?{board:target}:{});valid();
    const current:Cycle=await send("cycleStatus");valid();
    const chosen=data.board||target||"";
    let mode="";
    if(data.board&&data.round?.idea?.aim==="layout"){
      const detail=await send("board",{board:chosen});valid();
      mode=detail.preferredLayout||parseCanvas22(detail.design.canvas??"").kind;
    }
    if(receipt&&(!current.active||receipt.round!==data.round?.id||receipt.board!==current.active.board||
      receipt.until!==current.active.until||receipt.method!==current.active.method||receipt.aim!==current.active.aim))remember();
    select(state.boards.some((b:Item)=>b.id===chosen)?chosen:"");setJourney(data);setCycle(current);arrange(mode);
  },[send]);
  const run:Execute=useCallback(async(op,args={},done)=>{
    if(locked.current||!connected)return;
    locked.current=true;
    const id=++epoch.current;wait(true);notice("");
    let target=op==="select"?String(args.board||""):board;
    try{
      if(op!=="select"){
        const out=await send(op,args);
        if(epoch.current!==id)return;
        done?.(out);
        if(op==="design")target=out.board;
        if(op==="humanStart"){type("");assist(false);rethink(false)}
        if(op==="humanReview")notice(out.retained?"方法已保留。":out.alternative?.why||"本轮已结束，没有新增方法。");
        if(op==="humanEnd")notice("本轮已结束。");
        if(op==="humanUndo"||op==="humanForget")notice("已更新本机方法。");
        if(op==="resource")notice("资料已存入本机资料库。");
      }
    }catch(error){if(epoch.current===id)notice(error instanceof Error?error.message:String(error))}
    if(epoch.current!==id)return;
    try{await reload(target,id)}
    catch(error){if(epoch.current===id)notice(error instanceof Error?error.message:String(error))}
    finally{if(epoch.current===id){wait(false);locked.current=false}}
  },[board,connected,send,reload]);
  const init=useRef(run);
  useEffect(()=>{
    init.current("select");
    return ()=>{epoch.current++;locked.current=false};
  },[]);
  async function halt(){
    const id=++epoch.current;locked.current=true;wait(true);
    try{await stop();remember();await reload("",id)}
    catch(error){if(id===epoch.current)notice(error instanceof Error?error.message:String(error))}
    finally{if(id===epoch.current){locked.current=false;wait(false)}}
  }
  useEffect(()=>{
    if(disabled)return;
    const due=Math.min(round?.until??Infinity,active?.until??Infinity,cycle?.quietUntil??Infinity);
    if(!Number.isFinite(due))return;
    const timer=window.setTimeout(()=>run("select",{board}),Math.max(300,due-Date.now()+100));
    return ()=>window.clearTimeout(timer);
  },[disabled,round,active,cycle,run,board]);
  const records=(cycle?.retained??[]).filter(row=>row.board===board&&row.repeat);
  const canStart=!!journey?.board&&!round&&!active;
  const showSide=!!journey?.board&&(!!journey.methods.length||canStart||!!records.length);
  const feedback=round&&(!active||trial)?<Feedback key={trial?.trial??round.id} board={board} round={round} trial={trial} verified={!!active?.verified} enabled={enabled} run={run}/>:null;
  return <div className="pf-journey" data-studio="journey">
    <header className="hj-bar"><div className="hj-row">
      <button className="hj-link" onClick={onClose} disabled={disabled}><Icon name="back"/>返回</button><span className="hj-rule"/><b>我的方法</b>
    </div><div className="hj-row">
      {connected&&<><span data-bean-anchor=""/><button aria-label="刷新本轮状态" disabled={disabled} onClick={()=>run("select",{board})}><Icon name="refresh"/>{disabled?"同步中":"刷新"}</button>
        <button className="hj-stop" onClick={halt}><Icon name="stop"/>停止并撤权</button></>}
    </div></header>
    <main className="hj-page">
      <div className="hj-heading"><span className="hj-symbol"><Icon name="leaf"/></span><div>
        <h1>{round?"继续这次安排":"今天想做什么？"}</h1>
        <p>{round?"本轮有效至 "+time(round.until)+"。可以先返回，切换空间可能结束本轮。":"说说目标，完成后再决定要不要保留方法。"}</p>
      </div></div>
      {message&&<div role="status" className="hj-note">{message}<button className="hj-link" aria-label="收起消息" onClick={()=>notice("")}><Icon name="close"/></button></div>}
      {!connected?<div className="hj-card"><h2>需要本机引擎</h2><p>请在咚豆桌面端打开此页，读取你的空间与方法。</p></div>:
      <fieldset disabled={disabled} className="hj-columns" data-single={!showSide}>
        <section className="hj-card">
          <div className="hj-between"><h2><Icon name="flag"/>{round?"本轮行动":"开始新一轮"}</h2>
            {boards.length>0&&<div className="hj-picker"><select aria-label="工作空间" disabled={!!round||!!active} value={board} onChange={e=>run("select",{board:e.target.value})}>
              {!board&&<option value="">选择工作空间</option>}{boards.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
            </select></div>}</div>
          {cycle?.quietUntil&&<div className="hj-note"><Icon name="moon"/>安静至 {time(cycle.quietUntil)}
            {!active&&<button className="hj-link" onClick={()=>run("cycleEnd")}>提前结束本次安静</button>}</div>}
          {!journey?<p>{disabled?"正在读取本机工作空间…":"未能读取本机状态，请刷新重试。"}</p>:!boards.length?
            <><p>先创建一个工作空间，放下你的资料、工具和常用方法。</p><button className="hj-primary" onClick={()=>run("design",{text:"阅读资料、做笔记、整理项目"})}><Icon name="plus"/>创建工作空间</button></>:
            !journey.board?<p>请选择一个未锁定且最多关联一条工作流的空间。</p>:null}
          {canStart&&<><textarea className="hj-goal" aria-label="本轮目标" placeholder="例如，先读一份资料，再整理成笔记…" value={goal} maxLength={480} rows={3} onChange={e=>type(e.target.value)}/>
            <div className="hj-row">{ideas.map(([icon,title])=><button key={icon} aria-pressed={goal===title} onClick={()=>type(title)}><Icon name={icon}/>{title}</button>)}</div>
            <details className="st-more"><summary>规划选项{fresh?" · 从头规划":""}{model?" · 模型辅助":""}</summary><div className="hj-options">
              <label><input type="checkbox" checked={fresh} onChange={e=>rethink(e.target.checked)}/> 从头规划</label>
              <label><input type="checkbox" checked={model} onChange={e=>assist(e.target.checked)}/> 允许模型标出重点</label>
            </div></details>
            <button className="hj-primary" disabled={!goal.trim()||journey?.quiet} onClick={()=>run("humanStart",{board,goal:goal.trim(),model,fresh})}>开始这一轮<Icon name="next"/></button>
          </>}
          {round&&<>
            <div className="hj-guide"><small>{sources[round.source]||"本轮记录"}</small>
              {round.idea?.why&&(!round.proposed.length?<p>{round.idea.why}</p>:<details className="st-more st-inline"><summary>为什么这样安排？</summary><p>{round.idea.why}</p></details>)}
              {!!round.proposed.length&&<Steps list={round.proposed}/>}
              {!!round.modelFocus?.length&&<p>模型标出的重点 · {round.modelFocus.map(s=>s.label).join("、")}</p>}
            </div>
            {!!round.completed.length&&<div className="hj-trace"><small>已完成 {round.completed.length} 步</small><Steps list={round.completed}/></div>}
            {!!round.unresolved.length&&<p>待解决 · {round.unresolved.map(s=>s.label).join("、")}</p>}
            {!!round.review?.alternatives.length&&<p>也可以试试 · {round.review.alternatives.map(s=>s.label).join("、")}</p>}
            {round.pendingResearch&&<p>研究仍在进行中，完成后请刷新。</p>}
            {trial?<Evidence key={trial.trial} trial={trial} run={run} items={items}/>:!active&&round.idea?.aim?
              <TryPanel key={round.id} board={board} round={round} items={items} retained={cycle?.retained??[]} layout={layout} run={run}/>:
              !active&&!journey?.quiet&&<Actions key={round.id} round={round} run={run} items={items}/>}
            {feedback&&(trial||round.completed.length?feedback:<details className="st-more"><summary>反馈或换一种做法</summary>{feedback}</details>)}
          </>}
          {active&&!trial&&<div className="hj-note">有一项{aims[active.aim]}正在试用。请回到发起试用的页面决定，或结束本轮。</div>}
          {!showSide&&onTools&&<button className="hj-link" onClick={onTools}><Icon name="grid"/>全部工具<Icon name="next"/></button>}
          {(round||active)&&<div className="hj-tail"><button className="hj-link" onClick={onClose}>返回继续操作<Icon name="next"/></button>
            <button onClick={()=>run("humanEnd")}>{journey?.quiet?"结束本轮与本次安静":"结束本轮"}</button></div>}
        </section>
        {showSide&&<aside className="hj-side">
          <div className="hj-card"><h2><Icon name="save"/>已保留的方法</h2>
            {journey?.methods.length?journey.methods.map(m=><div className="hj-method" key={m.key}>
              <div className="hj-between"><b>{benefits[m.benefit]}</b><small>第 {m.version} 版</small></div><Steps list={m.steps}/>
              {canStart&&<div className="hj-row"><button disabled={journey.quiet} onClick={()=>run("humanUse",{board,key:m.key})}>沿用</button>
                <details className="st-more st-inline"><summary>管理</summary>
                  <button className="hj-link" onClick={()=>run("humanUndo",{board,key:m.key})}>撤销一版</button>
                  <button className="hj-link" onClick={()=>run("humanForget",{board,key:m.key})}>忘记</button>
                </details></div>}
            </div>):<p>完成后，可以把顺手的步骤保存在这里。</p>}
            <div className="hj-foot"><Icon name="leaf"/>只记步骤和评价，不保存输入，也不会自动执行。</div>
          </div>
          {(!!records.length||canStart)&&<div className="hj-card"><h2><Icon name="moon"/>每周安静时段</h2>
            {records.length?records.map(row=><div key={row.board}><p>{formatRule(row.repeat!)}</p>
              <div className="hj-row"><button disabled={!canStart} onClick={()=>run("cycleUndo",{board,aim:"rest"})}>撤销一版</button>
                <button className="hj-link" disabled={!canStart} onClick={()=>run("cycleForget",{board,aim:"rest"})}>忘记休息设置</button></div></div>):
              <button disabled={journey?.quiet} onClick={()=>run("humanStart",{board,goal:"安静 30 分钟",fresh:true})}><Icon name="clock"/>安排休息时间</button>}
          </div>}
          {onTools&&<button className="hj-tools" onClick={onTools}><Icon name="grid"/>全部工具<Icon name="next"/></button>}
        </aside>}
      </fieldset>}
    </main>{approval}
  </div>;
}
