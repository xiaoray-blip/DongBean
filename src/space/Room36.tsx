import {TaskResources} from "./TaskResources";
import { useEffect, useRef, useState } from "react";
import { presets22 } from "../lib/forge22presets";
import type { ToolField22 } from "../lib/forge22";
import { RoomDesk, RoomGrowth, transforms } from "./RoomAccess36";
import { FeedbackActions } from "../components/FeedbackActions";
import { RoomGarden } from "./RoomGarden";
import { ReleaseRunner } from "../platform/StudioAdmin";
import "./room36.css";

const tabs = {
  room: ["房间","M3 10L12 2L21 10V21H15V14H9V21H3Z"],
  study: ["书房", "M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20"],
  forge: ["工坊", "M3 21L14 10M11 4L14 1L23 10L20 13L11 4M4 6L8 10M14 16L19 21L22 18L17 13"],
  growth: ["成长", "M12 22V12Q12 3 22 3Q22 13 12 13M12 17Q2 17 2 7Q12 7 12 17"],
  desk: ["协作", "M3 4H21V17H3ZM8 21H16M12 17V21M8 8L11 11L8 14M13 14H16"]
};
type Tab = keyof typeof tabs;
type Props = {
  send: (op:string,args?:Record<string,unknown>)=>Promise<any>;
  notice: (s:string)=>void;
  status:any;
  start?:Tab;
  initialGoal?:string;
  inline?:boolean;
  onBoard:(id:string)=>void;
};
type Row = {id:string;name:string};
export type RoomPanelProps = Props & {
  data: Record<string,any>;
  task:(doIt:()=>Promise<void>,reload?:boolean)=>void;
  go:(op:string,args?:Record<string,unknown>,message?:string)=>void;
};
const sections:Record<Tab,string[]> = {
  room:["continuity","software","growth"],
  study:["continuity"], forge:["software","softwareChanges","nativeStatus","answerPatterns"],
  growth:["growth","versions","continuity"], desk:["continuity","software","deskRecipes"]
};
const fmt=(v:number)=>new Date(v).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const phases:Record<string,string>={paused:"暂停",running:"进行中",scheduled:"已排期",done:"已完成",failed:"未通过",ready:"可试用",stale:"已失效",draft:"草拟中",queued:"等待中"};

export function Room36(props:Props){
  const {start="room",send,notice}=props;
  const [tab,setTab]=useState<Tab>(start);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [data,setData]=useState<Record<string,any>>({});
  const running=useRef(false);
  const alive=useRef(true);
  const panel=useRef<HTMLDivElement>(null);
  const load=async()=>{
    const next:Record<string,any>={};
    for(const op of sections[tab]){
      if(!alive.current)return;
      next[op]=await send(op);
    }
    setData(next);
  };
  async function task(doIt:()=>Promise<void>,reload=true){
    if(running.current)return;
    running.current=true;
    setBusy(true);setError("");
    try{
      await doIt();
      if(reload&&alive.current)await load();
    }catch(e){
      setError(e instanceof Error?e.message:String(e));
      if(panel.current)panel.current.scrollTop=0;
    }finally{setBusy(false);running.current=false}
  }
  const go:RoomPanelProps["go"]=(op,args,message)=>void task(async()=>{
    const out=await send(op,args);
    if(out?.canceled)return;
    if(message)notice(message);
  });
  useEffect(()=>{if(!running.current)setTab(start)},[start]);
  useEffect(()=>{
    alive.current=true;
    if(panel.current)panel.current.scrollTop=0;
    const tick=setTimeout(()=>void task(load,false),30);
    return ()=>{alive.current=false;clearTimeout(tick)};
    // The host's send function can be rebound after each dispatch.
    // Re-fetch on tab entry and completed writes only.
  },[tab]);
  const shared={...props,data,task,go};
  return <section className="room36" aria-label="咚豆的房间" aria-busy={busy}>
    <nav aria-label="房间分区">
      {(Object.keys(tabs) as Tab[]).map(t=><button key={t} aria-pressed={tab===t} disabled={busy} onClick={()=>setTab(t)}>
        <svg viewBox="0 0 24 24" aria-hidden><path d={tabs[t][1]}/></svg>{tabs[t][0]}
      </button>)}
      <button className="r36reload" aria-label="刷新房间" title="刷新" onClick={()=>void task(load,false)} disabled={busy}>
        <svg viewBox="0 0 24 24" aria-hidden><path d="M20 10A8 8 0 1 0 20 15M20 4V10H14"/></svg>
      </button>
    </nav>
    <div ref={panel} className="r36body">
      {!props.inline&&(tab==="study"||tab==="forge")&&<TaskResources key={tab} kind={tab} label={tabs[tab][0]} board={"room:"+tab}/>}
      {error&&<p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {tab==="room"?<RoomGarden {...shared} open={setTab}/>:tab==="study"?<Study {...shared}/>:tab==="forge"?<Forge {...shared}/>:tab==="growth"?<RoomGrowth {...shared}/>:<RoomDesk {...shared}/>}
      </fieldset>
    </div>
  </section>;
}

function Study({status,data,send,go,task,notice,onBoard}:RoomPanelProps){
  const c=data.continuity;
  const [ids,setIds]=useState<string[]>([]);
  const [question,setQuestion]=useState("");
  const [board,setBoard]=useState("");
  const [rounds,setRounds]=useState(1);
  const [minutes,setMinutes]=useState(60);
  const [model,setModel]=useState(false);
  const [attach,setAttach]=useState(false);
  const [note,setNote]=useState<{name:string;text:string;review?:string}>();
  const [source,setSource]=useState("");
  const [title,setTitle]=useState("");
  const [history,setHistory]=useState<any>();
  const [feedback,setFeedback]=useState("");
  const resources:Row[]=status?.resources??[];
  const valid=ids.filter(id=>resources.some(r=>r.id===id));
  const open=(resource:string)=>task(async()=>{setNote(await send("read",{resource}))},false);
  async function start(){
    const mission=await send("mission",{ids:valid,text:question,rounds,minutes,model,...(board?{board}:{}),...(attach?{formats:["pdf"]}:{})});
    if(mission?.id)notice(c?.scheduler?"课题已排期，咚豆运行时会自动执行。":"已加入研究，请点「运行一轮」。");
  }
  return <>
    <h3>一起研究</h3>
    <div className="r36group">
      <details open={!resources.length}>
        <summary>加入一份材料</summary>
        <input aria-label="材料名" placeholder="材料名" value={title} onChange={e=>setTitle(e.target.value)} maxLength={120}/>
        <textarea aria-label="材料正文" placeholder="粘贴摘录、问题或实验记录" rows={4} value={source} onChange={e=>setSource(e.target.value)} maxLength={120000}/>
        <button disabled={!title.trim()||!source.trim()} onClick={()=>task(async()=>{
          await send("resource",{name:title,text:source});
          setTitle("");setSource("");notice("已收入书架。");
        })}>收入书架</button>
      </details>
      {resources.length>0&&<div className="r36items" role="group" aria-label="研究材料">
        {resources.map(r=><div key={r.id} className="r36line">
          <label><input type="checkbox" checked={valid.includes(r.id)} disabled={valid.length>=8&&!valid.includes(r.id)}
            onChange={e=>setIds(e.target.checked?[...valid,r.id]:valid.filter(id=>id!==r.id))}/>{r.name}</label>
          <button onClick={()=>open(r.id)}>阅读</button>
        </div>)}
      </div>}
      {note&&<article><div className="r36line"><strong>{note.name}</strong><button onClick={()=>setNote(undefined)}>收起</button></div><pre>{note.text}</pre>
        {note.review&&<FeedbackActions key={note.review} itemId={note.review} engine="study"/>}</article>}
      <textarea aria-label="研究问题" maxLength={300} rows={2} value={question} placeholder="选好材料，可以指定问题，也可以让我先找线索" onChange={e=>setQuestion(e.target.value)}/>
      <div className="r36line">
        <button className="r36primary" disabled={!valid.length} onClick={()=>task(start)}>建立课题{valid.length?(" · "+valid.length):""}</button>
        <button disabled={!valid.length||valid.length>3} onClick={()=>task(async()=>{
          const saved=await send("study",{ids:valid,text:question});
          if(saved?.resource)setNote({...await send("read",{resource:saved.resource}),review:crypto.randomUUID()});
        })}>与模型共读</button>
      </div>
      <small>课题最多 8 份材料，共读最多 3 份。默认离线复核，生成的笔记也会回到书架。</small>
      <details>
        <summary>周期、关联空间与报告</summary>
        <div className="r36pair">
          <label>轮数<input type="number" min={1} max={12} value={rounds} onChange={e=>setRounds(+e.target.value)}/></label>
          <label>间隔（分钟）<input type="number" min={1} max={43200} value={minutes} onChange={e=>setMinutes(+e.target.value)}/></label>
        </div>
        <select aria-label="关联空间" value={board} onChange={e=>setBoard(e.target.value)}><option value="">不关联空间</option>
          {status?.boards?.map((b:Row)=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <label><input type="checkbox" checked={model} onChange={e=>setModel(e.target.checked)}/>让所选模型参与选题与复核</label>
        {c?.handoff?.write&&<label><input type="checkbox" checked={attach} onChange={e=>setAttach(e.target.checked)}/>在授权目录新建 PDF 报告</label>}
      </details>
    </div>
    <div className="r36line"><h3>研究进度</h3>
      {c&&!c.persistence&&<button onClick={()=>go("enableContinuity")}>启用加密档案和调度</button>}
      {c?.paused&&<button onClick={()=>go("resumeWork")}>恢复调度</button>}
    </div>
    {!c?.missions?.length&&<p>建立课题后，可以在这里检查每轮结论、补充意见或暂停。</p>}
    {c?.missions?.map((m:any)=><article key={m.id}>
      <strong>{m.goal}</strong>
      <small>{phases[m.status]??m.status} · {m.completed} / {m.rounds} 轮 {m.status==="scheduled"&&" · "+fmt(m.due)}</small>
      {m.problem&&<p role="alert">{m.problem}</p>}
      {m.last&&<p>{m.last.needsReview?"待复核 · ":""}{m.last.next}</p>}
      <div className="r36line">
        {m.status==="scheduled"&&<button onClick={()=>task(async()=>{
          const r=await send("tick",{id:m.id});
          if(r.idle)notice("暂未到下一轮，或任务已在处理中。");
          else if(r.last?.resource)setNote(await send("read",{resource:r.last.resource}));
        })}>运行一轮</button>}
        {m.status!=="done"&&<button onClick={()=>go(m.status==="paused"?"resumeMission":"pauseMission",{id:m.id})}>{m.status==="paused"?"恢复":"暂停"}</button>}
        {!!m.completed&&<button onClick={()=>task(async()=>{setHistory(await send("missionStatus",{id:m.id}));setFeedback("")},false)}>查看记录</button>}
        <button onClick={()=>go("removeMission",{id:m.id})}>移除</button>
      </div>
      {history?.id===m.id&&<>
        {history.history.map((h:any)=><details key={h.resource}><summary>{fmt(h.at)} · {h.question}</summary>
          <p>{h.next}</p><button onClick={()=>task(async()=>setHistory({...history,report:await send("read",{resource:h.resource})}),false)}>展开报告</button>
          {history.report?.id===h.resource&&<><pre>{history.report.text}</pre><FeedbackActions engine="research"/></>}
        </details>)}
        {m.status!=="done"&&<><input aria-label="复核意见" maxLength={300} value={feedback} onChange={e=>setFeedback(e.target.value)} placeholder="下一轮要留意什么？"/>
          <button disabled={!feedback.trim()} onClick={()=>go("reviewMission",{id:m.id,text:feedback},"已交给下一轮。")}>补充意见</button></>}
      </>}
    </article>)}
    {!!status?.boards?.length&&<><h3>一起布置的空间</h3><div className="r36line">
      {status.boards.map((b:Row)=><button key={b.id} onClick={()=>onBoard(b.id)}>{b.name}</button>)}
    </div></>}
  </>;
}


type Example={input:string;expected:string};
const empty:Example={input:"",expected:""};
function Examples({rows,setRows}:{rows:Example[];setRows:(r:Example[])=>void}){
  return <div>
    <small>用脱敏样例约定结果，保留换行和空格。只填写输入也可核验空输出。</small>
    {rows.map((r,i)=><div className="r36pair" key={i}>
      {(["input","expected"] as const).map(k=><textarea key={k} rows={2} maxLength={512}
        aria-label={(k==="input"?"样例输入":"预期输出")+(i+1)} placeholder={k==="input"?"样例输入":"预期输出"}
        value={r[k]} onChange={e=>setRows(rows.map((v,n)=>i===n?{...v,[k]:e.target.value}:v))}/>)}
    </div>)}
    <div className="r36line">
      {rows.length<5&&<button onClick={()=>setRows([...rows,empty])}>再加一例</button>}
      <button onClick={()=>setRows([empty,empty])}>清空样例</button>
    </div>
  </div>
}
function Forge({status,data,send,task,go,notice,initialGoal}:RoomPanelProps){
  const [title,setTitle]=useState("");
  const [goal,setGoal]=useState(()=>initialGoal?.slice(0,800)??"");
  const [rows,setRows]=useState([empty,empty]);
  const [steps,setSteps]=useState<string[]>([]);
  const [kind,setKind]=useState("auto");
  const [input,setInput]=useState("");
  const [target,setTarget]=useState("");
  const [fields,setFields]=useState<ToolField22[]>([]);
  const [output,setOutput]=useState("");
  const [review,setReview]=useState<{id:string;engine:"tools"|"software"|"refine"}>();
  const [detail,setDetail]=useState("");
  const [improve,setImprove]=useState("");
  const [extra,setExtra]=useState([empty]);
  const tests=rows.filter(v=>v.input||v.expected);
  const apps=data.software?.apps??[];
  const app=apps.find((v:Row)=>v.id===target);
  const changes=data.softwareChanges;
  const pending=changes?.changes?.find((v:any)=>v.software===target);
  const watched=changes?.watches?.some((v:any)=>v.software===target&&v.active);
  const skills=status?.skills??[];
  const selected=skills.find((s:Row)=>s.id===target);
  const native=data.nativeStatus;
  const supportsNative=native?.compiler?.available;
  const resetForm=(id:string)=>{
    setTarget(id);setInput("");setFields([]);setOutput("");setDetail("");setImprove("");setExtra([empty]);
  };
  const select=async(id:string)=>{
    resetForm(id);
    if(id&&!apps.some((v:Row)=>v.id===id)){
      const def=(await send("review",{skill:id})).tool;
      setFields(def.fields);setInput(def.fields[0].value);
    }
  };
  const installed=async(r:any)=>{
    if(r?.kind==="failed")throw Error("样例未通过，未安装。请核对预期结果并修改需求。");
    if(r?.id){
      resetForm(r.id);
    }else{
      const skill=(await send("status")).skills[0];
      if(skill)await select(skill.id);
    }
    notice("已通过验收并加入作品。");
  };
  const create=()=>task(async()=>{
    const spec={name:title.trim(),text:goal.trim(),tests};
    if(kind==="manual"){
      await installed(await send("importSoftware",{app:{v:1,version:1,name:spec.name,stateful:false,steps:steps.map(k=>({kind:k})),tests}}));
    }else if(kind==="quick"){
      await installed(await send("tool",{text:spec.text,tests}));
    }else if(kind==="native"){
      const release=await send("inventNative",{text:spec.text,...(spec.name?{name:spec.name}:{}),...(tests.length?{tests}:{}),gui:"auto"});
      notice("已交付到 "+release.folder);
    }else if(tests.length){
      await installed(await send("invent",spec));
    }else{
      await installed(await send("softwareBrief",{text:spec.text}));
    }
  });
  const refine=()=>task(async()=>{
    const checks=extra.filter(v=>v.input||v.expected);
    if(selected){
      const r=await send("tool",{skill:target,text:improve,tests:checks});
      if(r.kind==="failed")throw Error("修复后未通过，仍使用原版本。");
      notice("已保留原工具版本。");
    }else{
      await send(pending?"challengeChange":"softwareFeedback",{id:pending?.id??target,text:improve,...(checks.length?{tests:checks}:{}),...(!pending?{rounds:3}:{})});
      notice("已提交改进，旧版本仍可用。");
    }
  });
  const blocked=kind==="manual"?(!title.trim()||!steps.length||!tests.length):
    !goal.trim()||(kind==="auto"&&!!tests.length&&!title.trim())||(kind==="native"&&!supportsNative);
  return <>
    <h3>做一个工具</h3>
    {initialGoal&&<p className="r36hint" data-forge-draft="">从咚豆带来的目标只填入了草稿。请检查内容，并用样例说明预期结果。选择模型生成时，需求将交给当前配置的模型。</p>}
    <div className="r36group">
      <select aria-label="创作方式" value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="auto">描述需求 · 所选模型生成</option>
        <option value="manual">自己组合 · 无需模型</option>
        <option value="quick">隔离脚本 · 支持自动修复</option>
        <option value="native">Windows 窗口程序 · EXE</option>
      </select>
      {kind==="native"&&!supportsNative&&<small>请在协作页授权「程序交付」，并检查本机构建环境。</small>}
      {kind!=="quick"&&(kind!=="auto"||tests.length>0)&&<input aria-label="软件名称" maxLength={56} value={title} placeholder="软件名称" onChange={e=>setTitle(e.target.value)}/>}
      {kind==="manual"?<>
        <div className="r36line">{Object.entries(transforms).map(([k,n])=><button key={k} disabled={steps.length>=8} onClick={()=>setSteps([...steps,k])}>{n}</button>)}</div>
        <div className="r36line">
          <strong>{steps.map(k=>transforms[k]).join(" → ")||"按顺序选择处理步骤"}</strong>
          {!!steps.length&&<button onClick={()=>setSteps(steps.slice(0,-1))}>退一步</button>}
        </div>
      </>:<textarea value={goal} onChange={e=>setGoal(e.target.value)} maxLength={800} rows={3} aria-label="工具需求" placeholder="希望它做什么？例如把秒换算成毫秒，只保留数值。"/>}
      <details open={kind==="manual"||undefined}>
        <summary>验收样例{tests.length?(" · "+tests.length):kind==="manual"?"":"（可选）"}</summary>
        <Examples rows={rows} setRows={setRows}/>
      </details>
      <div className="r36line">
        <button className="r36primary" disabled={blocked} onClick={create}>{kind==="manual"?"检查并预览":"生成并验收"}</button>
        <button onClick={()=>{setKind("manual");setTitle("名单整理");setSteps(["clean","unique","sort"]);setRows([{input:" B\nA\n B ",expected:"A\nB"},{input:" 2\n\n1\n1 ",expected:"1\n2"}])}}>试填名单整理</button>
      </div>
      <details><summary>从现成工具开始</summary>
        <div className="r36line">{Object.entries(presets22).map(([key,tool])=><button key={key} onClick={()=>task(async()=>{
          await installed(await send("loadTool",{json:JSON.stringify({format:"dongbean.tool/1",tool})}));
        })}>{tool.name}</button>)}</div>
      </details>
    </div>
    <h3>作品架</h3>
    {apps.length+skills.length>0?
      <select aria-label="选择作品" value={target} onChange={e=>{const id=e.target.value;task(()=>select(id),false)}}>
        <option value="">选择要使用的作品</option>
        {apps.map((a:any)=><option value={a.id} key={a.id}>{a.name} · v{a.version}{a.enabled?"":" · 停用"}</option>)}
        {skills.map((s:Row)=><option value={s.id} key={s.id}>{s.name} · 脚本</option>)}
      </select>:<p>经过验收并确认的工具会放在这里。</p>}
    {(selected||app)&&<article>
      <small>{(selected||app).tests} 项样例 · 在本机隔离计算。结果经确认后收入书架。</small>
      {selected?fields.map((f,i)=>{
        const attrs={"aria-label":f.label,maxLength:12000,value:f.value,onChange:(e:{target:{value:string}})=>{
          setFields(fields.map((v,j)=>j===i?{...v,value:e.target.value}:v));setOutput("");
        }};
        return <div key={i}><small>{f.label}</small>{f.kind==="lines"?<textarea {...attrs} rows={4}/>:<input {...attrs} inputMode={f.kind==="number"?"decimal":"text"}/>}</div>
      }):<textarea aria-label="作品输入" rows={4} maxLength={4000} value={input} placeholder="输入待处理的内容" onChange={e=>{setInput(e.target.value);setOutput("")}}/>}
      <div className="r36line">
        {app&&!app.enabled?<button onClick={()=>go("enableSoftware",{id:target})}>复验启用</button>:<button className="r36primary" onClick={()=>task(async()=>{
          if(selected){
            await send("use",{skill:target,fields:fields.map(f=>f.value)});
            const latest=(await send("status")).resources[0];
            if(latest?.from==="隔离工具"){
              setOutput((await send("read",{resource:latest.id})).text);
              setReview({engine:"tools",id:crypto.randomUUID()});
            }
          }else{
            setOutput((await send("useSoftware",{id:target,text:input,keep:true})).text);
            setReview({engine:"software",id:crypto.randomUUID()});
          }
        })}>运行</button>}
        <button onClick={()=>task(async()=>{
          const v=await send(selected?"review":"softwareInfo",selected?{skill:target}:{id:target});
          const source=v.tool??v.app;
          setDetail(JSON.stringify(source,null,2));setFields(source.fields??[]);setInput(source.tests[0]?.input??input);setOutput("");
        },false)}>查看定义并填入样例</button>
        {selected&&<button onClick={()=>go("rollbackTool",{skill:target})}>回退</button>}
        {app?.versions>0&&<button onClick={()=>go("rollbackSoftware",{id:target})}>回退</button>}
        {app?.enabled&&supportsNative&&<button onClick={()=>go("nativeBuild",{software:[target],gui:"auto"},"已生成 EXE，可在下方交付记录中使用。")}>生成 EXE</button>}
        {app?.enabled&&<button onClick={()=>go("disableSoftware",{id:target})}>停用</button>}
      </div>
      {output&&<><pre>{output}</pre>{review&&<FeedbackActions engine={review.engine} key={review.id} itemId={review.id}/>}</>}
      {detail&&<details open><summary>定义与验收样例</summary><pre>{detail}</pre></details>}
      {app?.enabled&&!app.stateful&&<Teach key={target} id={target} send={send} task={task} go={go} rules={data.answerPatterns??[]}/>}
      {(selected||app?.enabled)&&<details>
        <summary>提出改进或补充反例</summary>
        <input aria-label="作品改进需求" placeholder="遇到了什么问题？" value={improve} maxLength={480} onChange={e=>setImprove(e.target.value)}/>
        <Examples rows={extra} setRows={setExtra}/>
        <div className="r36line">
          <button disabled={!improve.trim()} onClick={refine}>提交改进</button>
          {app&&<button aria-pressed={!!watched} onClick={()=>go("softwareWatch",{id:target,enabled:!watched})}>{watched?"停止故障诊断":"授权故障诊断"}</button>}
        </div>
      </details>}
      {pending&&<><p>候选版本 · {phases[pending.status]??pending.status} · 已跑 {pending.runs} 轮</p>
        <div className="r36line">
          {pending.status==="ready"&&<>
            <button onClick={()=>task(async()=>{
              setOutput((await send("trialChange",{id:pending.id,text:input})).text);
              setReview({engine:"refine",id:crypto.randomUUID()});
            },false)}>试用</button>
            <button onClick={()=>go("acceptChange",{id:pending.id})}>复验安装</button>
          </>}
          {pending.status==="failed"&&<button onClick={()=>go("retryChange",{id:pending.id})}>再试一次</button>}
          <button onClick={()=>go("rejectChange",{id:pending.id})}>放弃候选</button>
        </div>
      </>}
    </article>}
    <details><summary>独立创作与交付</summary>
      <button onClick={()=>go("softwarePolicy",{enabled:!data.software?.policy?.enabled})}>{data.software?.policy?.enabled?"停止草拟":"允许针对重复需求草拟一个工具"}</button>
      {data.software?.drafts?.map((v:Row)=><div className="r36line" key={v.id}><strong>{v.name}</strong><button onClick={()=>go("acceptDraft",{id:v.id})}>审核草稿</button><button onClick={()=>go("discardDraft",{id:v.id})}>放弃</button></div>)}
      {native?.releases?.map((r:any)=><article key={r.id}><strong>{r.name} · v{r.revision}</strong>
        <small>{r.folder} · 通过 {r.passed} 项</small>
        <ReleaseRunner release={r} send={send} task={task}/>
        {r.open&&<button onClick={()=>go("nativeClose",{id:r.id})}>关闭程序</button>}
      </article>)}
    </details>
  </>;
}

function Teach({id,send,task,go,rules}:Pick<RoomPanelProps,"send"|"task"|"go">&{id:string;rules:any[]}){
  const [question,setQuestion]=useState("");
  const [examples,setExamples]=useState("");
  const [message,setMessage]=useState("");
  const inputs=examples.split(/\r?\n/).filter(x=>x.trim());
  const match=question.split("{input}").length===2;
  function submit(check:boolean,holdout=false){
    task(async()=>{
      setMessage("");
      const answer=check?await send("checkAnswer",{id,question,input:inputs[0]}):
        await send("softwareLessons",{id,question,inputs,holdout});
      setMessage(answer.matched?"模型回答与独立复算结果一致。":"已核对并收录 "+answer.accepted+" 条样例。");
    });
  }
  return <details>
    <summary>让工具教咚豆</summary>
    <small>先在协作页授权训练。用新的合成数据，勿用私密内容或原验收题。核对过的回答才会入库。</small>
    <input aria-label="问题模板" placeholder="例如把 {input} 秒换成毫秒" maxLength={200} value={question} onChange={e=>setQuestion(e.target.value)}/>
    <textarea aria-label="教学输入" placeholder="每行一个新的合成输入" rows={3} value={examples} onChange={e=>setExamples(e.target.value)}/>
    <div className="r36line">
      <button disabled={!match||inputs.length!==1} onClick={()=>submit(true)}>实答一题</button>
      <button disabled={!match||!inputs.length} onClick={()=>submit(false)}>生成纠正</button>
      <button disabled={!match||inputs.length<2} onClick={()=>submit(false,true)}>生成回归题</button>
    </div>
    {message&&<p>{message}</p>}
    <p>至少两条纠正核验一致后，可以让工具直接回答同类问题。需开启学习且整句唯一匹配。</p>
    <button disabled={!match} onClick={()=>go("answerPattern",{id,question},"已绑定回答格式。")}>绑定问题模板</button>
    {rules.filter(r=>r.software===id).map(r=><div className="r36line" key={r.id}>
      <strong>{r.question} · {r.valid?"生效":"停用"}</strong><button onClick={()=>go("forgetPattern",{id:r.id})}>解除绑定</button>
    </div>)}
  </details>;
}
