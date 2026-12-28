import {useState,useRef,type DragEvent} from "react";
import {actions,types,panels,type Board,type Kind,type Action} from "../lib/living";
import {localApps} from "../lib/workflows";
import {levels} from "../lib/dayV2";
import {err22} from "../lib/livingRun";
import type {Scene36} from "../lib/scenes36";
import type {Send36} from "./bus36";

type Common={send:Send36;status:any;notice:(s:string)=>void};
export const appKind:Record<string,Kind>={home:"pad",study:"library",code:"dev",lab:"record",physics:"data",studio:"board",room:"talk",media:"player",play:"game"};
export const activity:Partial<Record<Kind,string>>={pad:"home",todo:"home",records:"home",life:"home",dev:"code",terminal:"code",library:"study",data:"physics",board:"studio",game:"play",record:"lab",talk:"room",player:"media",forge:"code"};
export function bytes(file:File,max:number){
  if(!file.size||file.size>max)throw Error("请检查文件大小，限 "+max/1048576+" MiB。");
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]);
    reader.onerror=()=>reject(Error("未能读取这个文件。"));
    reader.readAsDataURL(file);
  });
}
function download(data:string){
  const a=document.createElement("a");
  const u=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),v=>v.charCodeAt(0))],{type:"application/octet-stream"}));
  a.href=u;a.download="DongBean-"+Date.now()+".db36";a.click();
  window.setTimeout(()=>URL.revokeObjectURL(u),30000);
}
export async function readFile36(file:File,send:Send36){
  const r=await send("document",{name:file.name,base64:await bytes(file,8*1048576)});
  return {name:file.name,text:r.text as string,truncated:!!r.truncated};
}
export function Library36({send,status,notice,pick,current="",edit,transfer,add}:Common&{
  pick:(text:string)=>void;current?:string;edit?:(text:string)=>void;transfer:(id:string)=>void;add:(k:Kind,s:string)=>void
}){
  const [hits,filter]=useState<Set<string>>();
  const [expanded,expand]=useState(false);
  const ticket=useRef(0);
  async function find(){
    const text=q.trim(),id=++ticket.current;
    if(!text){filter(undefined);return}
    try{
      const {results}=await send("search",{text});
      if(id===ticket.current)filter(new Set(results.map((row:{id:string})=>row.id)));
    }catch(e){if(id===ticket.current)notice(err22(e))}
  }
  const [name,title]=useState("摘录"),[text,type]=useState(current),[q,query]=useState(""),[cut,truncated]=useState(false);
  const set=(s:string,n:string,t=false)=>{title(n);type(s);pick(s);truncated(t)};
  async function file(f?:File){
    if(!f)return;
    try{const v=await readFile36(f,send);set(v.text,v.name,v.truncated)}
    catch(e){notice(err22(e))}
  }
  const rows=status.resources.filter((r:{id:string;name:string})=>hits?hits.has(r.id):r.name.includes(q));
  const preview=!expanded&&!q.trim()&&!hits&&rows.length>4;
  return <section className="d36-section d36-library" onDragOver={e=>e.preventDefault()} onDrop={e=>{
    if(e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();void file(e.dataTransfer.files[0])}
  }}>
    <div className="d36-row"><input aria-label="找资料" placeholder="按标题查找，回车检索正文" value={q} maxLength={200} type="search"
        onChange={e=>{ticket.current++;query(e.target.value);filter(undefined)}}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)void find()}}/>
      <button disabled={!q.trim()} onClick={()=>void find()}>全文检索</button></div>
    {hits&&<small role="status">找到 {hits.size} 份资料</small>}
    {!hits&&q.trim()&&!rows.length&&<small role="status">没有匹配的标题，可试试全文检索。</small>}
    <div className="d36-tags">{(preview?rows.slice(0,4):rows).map((r:{id:string;name:string})=>
      <button draggable onDragStart={e=>{transfer(r.id);e.dataTransfer.setData("application/x-dongbean","resource")}}
        key={r.id} onClick={()=>void send("read",{resource:r.id}).then(v=>set(v.text,r.name)).catch(e=>notice(err22(e)))}>{r.name}</button>)}
      {!hits&&!q.trim()&&rows.length>4&&<button className="s37-expand" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
        {expanded?"仅看最近 4 份":"查看全部 "+rows.length+" 份"}</button>}
    </div>
    <div className="d36-row s37-file-title">
      <input value={name} maxLength={120} placeholder="资料标题" aria-label="资料标题" onChange={e=>title(e.target.value)}/>
      <label className="d36-file">打开本地文件<input type="file" onChange={e=>{void file(e.target.files?.[0]);e.target.value=""}}/></label>
    </div>
    {cut&&<small>篇幅较长，只提取了部分内容。</small>}
    <textarea aria-label="阅读与摘录" className="d36-paper" placeholder="粘贴原文，或拖入 PDF、Office 文档或文本（最多 8 MiB）" maxLength={120000} value={text} onChange={e=>{type(e.target.value);pick(e.target.value)}}/>
    <div className="d36-row">
      {edit&&<button disabled={!text} onClick={()=>{edit(text);notice("已放到当前阅读面板。")}}>留在此页</button>}
      {text.trim()&&<>
        <button onClick={()=>add("pad",text)}>做笔记</button>
        <button onClick={()=>add("data",text)}>送至表格</button>
      </>}
      <span className="d36-spacer"/>
      <button disabled={!text.trim()||!name.trim()} className="d36-go" onClick={()=>void send("resource",{name,text}).then(()=>notice("已加入资料库。")).catch(e=>notice(err22(e)))}>存入资料库</button>
    </div>
  </section>
}
type Paths={open:(id:string,cell?:string)=>void;launch:(kind:Kind)=>void;run:(task:Promise<any>)=>void};
export function Needs36({status,send,open,run,choose}:Common&Paths&{choose:()=>void}){
  const n=status.needs;
  if(!n?.enabled)return <p>需求发现已关闭。<button onClick={choose}>设置参与程度</button></p>;
  const feedback=(id:string,outcome:string)=>run(send("needFeedback",{id,outcome}));
  return <>
    {n.trials.map((t:any)=><section className="d36-item" key={t.id}>
      <b>{t.title}</b><small>试过之后，感觉怎么样？</small>
      <div className="d36-row"><button onClick={()=>feedback(t.id,"helped")}>有帮助</button><button onClick={()=>feedback(t.id,"failed")}>不合用</button>
        <button onClick={()=>feedback(t.id,"dismiss")}>90 天内不建议</button></div></section>)}
    {n.suggestions.map((s:any)=><section className="d36-item" key={s.id}><b>{s.title}</b><small>{s.reason}{s.sources?.length?" · "+s.sources.join("、"):""}</small>
      <div className="d36-row"><button className="d36-go" onClick={()=>run(send("needTry",{id:s.id,ids:s.ids}).then(v=>{if(v.board)open(v.board)}))}>试一试</button>
      <button onClick={()=>feedback(s.id,"later")}>以后再说</button><button onClick={()=>feedback(s.id,"dismiss")}>90 天内不建议</button></div>
    </section>)}
    {!n.trials.length&&!n.suggestions.length&&<p>{n.level<2?"静默中，不主动建议。":"还没有把握的建议，照常使用就好。"}</p>}
  </>;
}
export function Flows36({board,selection,recording,record,setRecord,steps,setSteps,...p}:Common&Paths&{
  board?:Board;selection:string;recording:boolean;record:(v:boolean)=>void;setRecord:(v:string[])=>void;steps:string[];setSteps:()=>void;
}){
  const [recipe,setRecipe]=useState<Action[]>(board?.design.steps??[]),[input,type]=useState(selection),[name,title]=useState("");
  const {status,send,launch,open,run,notice}=p;
  return <div className="d36-section">
    <h3>我的计划</h3>
    {status.plans.map((f:any)=><div className="d36-item" key={f.id}><div className="d36-row">
      <b>{f.name}</b><small>{f.completed} / {f.total}</small>
      {f.next&&<><button className="d36-go" onClick={()=>f.board&&status.boards.some((b:any)=>b.id===f.board)?open(f.board,f.next.cell):launch(f.next.kind||appKind[f.next.app.id]||"pad")}>打开{f.next.label||f.next.app.name}</button>
      <button onClick={()=>run(send("finish",{plan:f.id,key:f.next.key}))}>完成这一步</button></>}{!f.next&&<button onClick={()=>run(send("restartPlan",{plan:f.id}))}>重新开始</button>}</div>
      <progress value={f.completed} max={f.total}/></div>)}
    <h3>用一次，教一次</h3><small>示范只记下你在这里打开的应用类别。随时可以去掉某一步。</small>
    <div className="d36-row">
      <button onClick={()=>{record(!recording);if(!recording)setSteps()}}>{recording?"停止示范":"开始示范"}</button>
      <input placeholder="给这条路线起个名字" value={name} maxLength={48} onChange={e=>title(e.target.value)}/>
      <button disabled={!steps.length} className="d36-go" onClick={()=>run(send("plan",{name:name||"我的工作流",apps:steps}).then(()=>{setRecord([]);record(false);notice("已加入计划。")}))}>保存计划</button>
    </div>
    <div className="d36-tags">{steps.map((s,i)=><button key={i} onClick={()=>setRecord(steps.filter((_,j)=>j!==i))}>{i+1} · {panels[appKind[s]||"pad"][0]} ×</button>)}</div>
    <div className="d36-tags">{localApps.map(a=><button key={a.id} onClick={()=>setRecord([...steps,a.id].slice(0,32))}>+ {a.name}</button>)}</div>
    {board&&<><h3>串联「{board.design.title}」里的工具</h3>
      <textarea value={input} maxLength={120000} onChange={e=>type(e.target.value)} placeholder="输入内容或先选中文字"/>
      <div className="d36-tags">{types.map(a=><button key={a} onClick={()=>setRecipe([...recipe,a].slice(0,16))}>+ {actions[a]}</button>)}</div>
      <div className="d36-row">{recipe.map((a,i)=><button key={i} onClick={()=>setRecipe(recipe.filter((_,j)=>j!==i))}>{i+1} · {actions[a]} ×</button>)}</div>
      <div className="d36-row"><button onClick={()=>setRecipe([])}>清空步骤</button>
      <button className="d36-go" disabled={!recipe.length} onClick={()=>run(send("flow",{board:board.id,text:input,steps:recipe}).then(()=>open(board.id)))}>预览并运行</button></div>
      {board.logs.map((l,i)=><details key={i}><summary>{new Date(l.at).toLocaleString()} · {l.source}</summary><pre>{l.output}</pre></details>)}</>}
  </div>
}
export function Preferences36({send,status,notice,pref,update,continuous,check,reset,guide,run}:Common&{
  pref:Scene36;update:(p:Partial<Scene36>)=>void;continuous:boolean;check:()=>Promise<void>;reset:()=>Promise<void>;guide:()=>void;run:Paths["run"]
}){
  const [pass,password]=useState("");
  const flag=(title:string,checked:boolean,f:(v:boolean)=>void)=><label className="d36-check"><input type="checkbox" checked={checked} onChange={e=>f(e.target.checked)}/>{title}</label>;
  const settings=(args:Record<string,unknown>)=>run(send("settings",args));
  const starts=[["last","继续上次"],["schedule","按我的安排"],["desk","自由桌面"],["room","咚豆的房间"]] as const;
  const tones=[["lake","青湖"],["linen","暖纸"],["ink","夜色"]] as const;
  return <div className="d36-section s37-prefs">
    <details className="s37-fold">
      <summary>启动与外观<small>{starts.find(([key])=>key===pref.start)?.[1]} · {tones.find(([key])=>key===pref.tone)?.[1]} · {Math.round(pref.scale*100)}%</small></summary>
      <div className="s37-options">
        <label>启动时<select value={pref.start} onChange={e=>update({start:e.target.value as Scene36["start"]})}>
          {starts.map(([start,n])=><option key={start} value={start}>{n}</option>)}</select></label>
        <label>主题<select value={pref.tone} onChange={e=>update({tone:e.target.value as Scene36["tone"]})}>
          {tones.map(([tone,n])=><option key={tone} value={tone}>{n}</option>)}</select></label>
        <label>界面字号<select aria-label="界面字号" value={pref.scale} onChange={e=>update({scale:Number(e.target.value)})}>{[.9,1,1.15,1.3].map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label>
      </div>
      <div className="d36-row">
        {flag("空间常驻底栏",pref.dock,dock=>update({dock}))}{flag("紧凑",pref.dense,dense=>update({dense}))}{flag("动态效果",pref.motion,motion=>update({motion}))}
      </div>
      <div className="d36-row"><button onClick={guide}>自定义流程与形象</button></div>
    </details>
    <h3>咚豆如何参与</h3>
    <div className="d36-row">{levels.map((s,level)=><button key={s} aria-pressed={level===(status.day?.level??status.level)} onClick={()=>settings({level})}>{s}</button>)}</div>
    {flag("学习应用使用习惯",status.learn,learn=>settings({learn,needs:learn&&status.needs.enabled}))}
    {flag("从使用顺序发现需求",status.needs.enabled,needs=>settings({needs,learn:needs||status.learn}))}
    <small>只在开启后使用。需求记录限应用类别、时间与选择结果，最多保留 28 天活动、90 天反馈。偏好样例与自动训练须在「成长与评估」另行授权和清理。</small>
    <details className="s37-fold"><summary>清理学习记录</summary>
      <div className="d36-row"><button onClick={()=>run(send("needForget"))}>关闭并删除需求记录</button><button onClick={()=>run(send("eraseHabits"))}>清除学习习惯</button></div>
    </details>
    <h3>数据留在哪里</h3>
    <p>{continuous?"本机加密档案 · 已开启。程序作品、导出文件和权重单独存放。":"本次空间仅在内存中。开启加密档案后，可以在重启咚豆时继续。"}</p>
    <div className="d36-row">
      <button className="d36-go" onClick={()=>run((async()=>{
        if(continuous&&!confirm("将关闭个人会话，保留已加密档案。确定继续？"))return;
        await send(continuous?"disableContinuity":"enableContinuity");await check();await reset()
      })())}>{continuous?"暂停本机档案":"启用本机加密档案"}</button>
      <button onClick={()=>run(send("revokeSession").then(()=>notice("已撤销本次会话权限。")))}>撤销本次授权</button>
    </div>
    <details className="s37-fold" onToggle={e=>{if(!e.currentTarget.open)password("")}}>
    <summary>迁移个人环境<small>加密导入与导出</small></summary>
    <small>加密导出包含空间、资料和个人工具。迁移不包含系统权限、训练权重、需求记录或定时任务。请妥善保管口令。</small>
    <input type="password" autoComplete="new-password" placeholder="迁移口令，至少 10 个字符" maxLength={256} value={pass} onChange={e=>password(e.target.value)}/>
    <div className="d36-row"><button disabled={pass.length<10} onClick={()=>run(send("export",{password:pass}).then(v=>{download(v.base64);password("")}))}>导出加密档案</button>
      <label className="d36-file">导入并预览<input disabled={pass.length<10} type="file" accept=".db36" onChange={e=>{
        const f=e.target.files?.[0];e.target.value="";if(!f)return;
        run((async()=>{await send("import",{base64:await bytes(f,36*1048576),password:pass});password("");await reset()})())
      }}/></label></div>
    </details>
  </div>
}
export function dragCell(e:DragEvent,id:string){
  e.dataTransfer.setData("application/x-dongbean",id);e.dataTransfer.effectAllowed="move";
}
