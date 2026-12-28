import {useEffect, useRef, useState} from "react";
import {
  createDev22, executeDev22, readDev22, saveDev22, validFile22,
  type DevAnswer22, type DevFile22, type DevStore22
} from "../lib/dev22";
import type {Wave22} from "../lib/rtl22";
import "./DevBench22.css";

type Props = {
  value:string;
  onChange:(value:string)=>void;
  input:string;
  emit:(name:string,text:string)=>void;
  compact?:boolean;
};
const errorText = (e:unknown) => String((e as Error)?.message||e).split("Error: ").pop() || "操作未完成。";
const runnable = (name:string) => /\.(js|rtl)$/.test(name);
const jobId = (p:DevStore22) => JSON.stringify([p.files,p.entry,p.data,p.params]);

function Scope({wave}:{wave:Wave22}) {
  const groups = [...new Set(wave.rows.map(r=>r[0]))];
  const [param,choose] = useState(groups[0]);
  const [sample,setSample] = useState(0);
  const rows = wave.rows.filter(r=>r[0]===param);
  const row = rows[sample] || rows[0];
  const step = 56, top = 30, track = 32;
  const width = step*rows.length, height = top + track*wave.names.length;
  const header = wave.checks ? (wave.checks-wave.failures.length)+" / "+wave.checks+" 项校验通过" : "未指定期望值";
  return <section className="d22-scope" aria-label="仿真波形">
    <div className="d22-row">
      <strong>{rows.length} 个周期</strong><span className={wave.failures.length?"d22-warn":""}>{header}</span>
      {groups.length>1 && <select aria-label="查看参数" value={param} onChange={e=>choose(Number(e.target.value))}>
        {groups.map(g=><option key={g} value={g}>param = {g}</option>)}
      </select>}
    </div>
    <div className="d22-wave">
      <div style={{paddingTop:top}}>
        {wave.names.map((name,i)=><div key={name} style={{height:track}} title={name}>
          <b>{name}</b><span>{row[i+2]}</span>
        </div>)}
      </div>
      <div className="d22-plot" tabIndex={0} aria-label="用左右方向键逐拍查看"
        onKeyDown={e=>{
          if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
            e.preventDefault();e.stopPropagation();
            const i=Math.max(0,Math.min(rows.length-1,sample+(e.key==="ArrowRight"?1:-1)));
            setSample(i);
            if (i*step<e.currentTarget.scrollLeft||(i+1)*step>e.currentTarget.scrollLeft+e.currentTarget.clientWidth)
              e.currentTarget.scrollLeft=i*step;
          }
        }}>
        <svg width={width} height={height} viewBox={"0 0 "+width+" "+height}
          onClick={e=>setSample(Math.max(0, Math.min(rows.length-1,Math.floor((e.clientX-e.currentTarget.getBoundingClientRect().left)/step))))}>
          <rect x={sample*step} y={0} width={step} height={height} fill="#1b504e"/>
          {rows.map((_,k)=><g key={k}>
            <path d={"M"+k*step+" 0V"+height} stroke="#31524d" strokeDasharray="3 3"/>
            <text x={(k+.5)*step} y={19} fill="#acd7ca">{k+1}</text>
          </g>)}
          {wave.names.map((name,i)=>{
            const y = top + track*i + 7;
            return wave.widths[i]===1 ? <path key={name}
              d={rows.map((r,k)=>(k?"V":"M0 ")+(y+(r[i+2]?0:17))+"h"+step).join("")}
              stroke="#6fe2c1" strokeWidth={2} fill="none"/> :
              <g key={name}>{rows.map((r,k)=>{
                const val=String(r[i+2]);
                return <g key={k} transform={"translate("+k*step+" "+y+")"}>
                  <path d="M0 9L4 0H52L56 9L52 18H4Z" stroke="#7db6c9" fill="#1a3d4a"/>
                  <text x={28} y={13} fontSize={val.length>7?8:11} fill="#eaf8ff">{val}</text>
                </g>;
              })}</g>;
          })}
        </svg>
      </div>
    </div>
    <small>第 {sample+1} 拍 · 上升沿之后采样，点波形或用左右键检查。</small>
  </section>;
}

function ImportFiles({files,add,close}:{files:DevFile22[];add:(files:DevFile22[])=>boolean;close:()=>void}) {
  const [error,warn]=useState(""),[busy,setBusy]=useState(false);
  const active=useRef(true);
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[]);
  async function read(selected:File[]) {
    if(!selected.length||busy)return;
    setBusy(true);warn("");
    try{
      if(selected.length + files.length>12)throw Error("每个项目最多 12 个文件。");
      const seen=new Set(files.map(f=>f.name));
      const items:DevFile22[]=[];
      for(const file of selected){
        if(!validFile22(file.name)||seen.has(file.name)||!/\.(js|json|txt|csv|md|rtl|v|sv)$/i.test(file.name)||file.size>120000)
          throw Error("请检查文件格式、大小或同名冲突。");
        const text=await file.text();
        if(!active.current)return;
        if(text.includes("\0")||text.length>40000)throw Error("请选择每份不超过四万字的文本文件。");
        seen.add(file.name);
        items.push({name:file.name,text});
      }
      if(add(items)) close();
    }catch(e){if(active.current)warn(errorText(e))}
    finally{if(active.current)setBusy(false)}
  }
  return <div className="d22-box">
    <small>导入文本副本，项目内脚本能读取这些副本。请勿加入密钥。</small>
    <div className="d22-row">
      <input type="file" multiple accept=".js,.json,.txt,.csv,.md,.rtl,.v,.sv" disabled={busy}
        aria-label="导入源文件" onChange={e=>{void read(Array.from(e.target.files||[]));e.target.value=""}}/>
      <button onClick={close}>取消</button>
    </div>
    {error&&<small role="alert">{error}</small>}
  </div>;
}

export function DevBench22({value,onChange,input,emit,compact}:Props) {
  const [tab,setTab]=useState("");
  const [batch,setBatch]=useState<"add"|"rename"|"pick"|"">("");
  const [name,rename]=useState("");
  const [error,warn]=useState("");
  const [busy,setBusy]=useState(false);
  const [answer,show]=useState<{result:DevAnswer22;source:string}|null>(null);
  const runRef=useRef<AbortController|null>(null);
  const latest=useRef(value);
  latest.current=value;
  const currentChange=useRef(onChange);
  currentChange.current=onChange;
  useEffect(()=>()=>runRef.current?.abort(),[]);
  let p:DevStore22;
  try{p=readDev22(value)}catch(e){
    return <section className="d22">
      <p role="alert">当前项目无法载入。{errorText(e)}</p>
      <button onClick={()=>{if(confirm("用新项目覆盖当前内容？"))onChange(createDev22())}}>新建空白副本</button>
    </section>;
  }
  const selected = p.files.find(f=>f.name===tab) || p.files.find(f=>f.name===p.entry)!;
  const rtl=p.entry.endsWith(".rtl");
  const active=jobId(p);
  const output=answer?.source===active ? answer.result : null;
  function update(patch:Partial<DevStore22>){
    if(busy)return false;
    try{onChange(saveDev22({...p,...patch}));warn("");return true}
    catch(e){warn(errorText(e));return false}
  }
  function updateCode(source:string) {
    return update({files:p.files.map(f=>f===selected?{...f,text:source}:f)});
  }
  function append(newFiles:DevFile22[]){
    if(update({files:[...p.files,...newFiles]})){
      setTab(newFiles[0].name);setBatch("");return true;
    }
    return false;
  }
  function changeName(){
    if(batch==="add"){append([{name,text:""}]);return}
    const isEntry=p.entry===selected.name;
    if(update({files:p.files.map(f=>f===selected?{...f,name}:f),entry:isEntry?name:p.entry})){
      setTab(name);setBatch("");
    }
  }
  function remove(){
    if(!confirm("删除项目副本中的 "+selected.name+"？"))return;
    const files=p.files.filter(f=>f!==selected);
    const entry=selected.name===p.entry?files.find(f=>runnable(f.name))?.name:p.entry;
    if(!entry){warn("请至少保留一个 .js 或 .rtl 入口。");return}
    if(update({files,entry})){setTab(entry);setBatch("")}
  }
  function replace(mode:"js"|"rtl"|"empty"){
    if(!confirm("替换当前项目文件和输入？已有运行快照会保留。"))return;
    const next=readDev22(createDev22(mode==="rtl"?"rtl":"js"));
    if(mode==="empty"){next.files=[{name:"main.js",text:""}];next.data="";next.params="1"}
    if(update({...next,history:p.history})){setTab(next.entry);setBatch("");show(null)}
  }
  async function run(){
    if(runRef.current||batch)return;
    const controller=new AbortController();
    runRef.current=controller;setBusy(true);show(null);warn("");
    let result:DevAnswer22;
    try{result=await executeDev22(p,"",controller.signal)}
    catch(e){result={ok:false,text:errorText(e)}}
    finally{runRef.current=null}
    if(controller.signal.aborted)return;
    setBusy(false);
    if(latest.current!==value){warn("项目已切换，不保留本次结果。");return}
    show({result,source:active});
    try{currentChange.current(saveDev22(p,result))}
    catch(e){warn(errorText(e))}
  }
  function paste(useData:boolean){
    if(!input)return;
    if((useData?p.data:selected.text)&&!confirm("用共享内容替换"+(useData?"当前输入":"当前文件副本")+"？"))return;
    if(useData)update({data:input});else updateCode(input);
  }
  const fileLocked=busy||!!batch;
  return <section className={"d22"+(compact?" d22-small":"")} aria-label="本地开发与仿真">
    <header className="d22-row">
      <strong>{rtl?"时序仿真":"JavaScript"}</strong>
      <select className="d22-entry" aria-label="运行入口" title="点击选择入口文件" value={p.entry} disabled={fileLocked}
        onChange={e=>{setTab(e.target.value);update({entry:e.target.value});show(null)}}>
        {p.files.filter(f=>runnable(f.name)).map(f=><option key={f.name}>{f.name}</option>)}
      </select>
      <span className="d22-space"/>
      <button className="d22-run" disabled={!!batch} onClick={()=>{
        if(busy){runRef.current?.abort();setBusy(false);warn("已停止。")}else void run();
      }}>{busy?"停止":rtl?"▶ 仿真":"▶ 运行"}</button>
    </header>
    <div className="d22-row d22-files">
      <div className="d22-tabs">
        {p.files.map(f=><button key={f.name} aria-pressed={selected.name===f.name} title={f.name} disabled={fileLocked}
          onClick={()=>setTab(f.name)}>{f.name}</button>)}
      </div>
      <button disabled={fileLocked||p.files.length>=12} aria-label="添加项目文件" title="添加项目文件" onClick={()=>{setBatch("add");rename("")}}>＋</button>
      <button disabled={fileLocked||p.files.length>=12} onClick={()=>setBatch("pick")}>导入</button>
    </div>
    {batch==="pick"?<ImportFiles files={p.files} add={append} close={()=>setBatch("")}/>:
      batch&&<div className="d22-row">
        <input aria-label="项目文件名" value={name} maxLength={128} onChange={e=>rename(e.target.value)}
          placeholder="例如 lib/stats.js" onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)changeName()}}/>
        <button disabled={!name.trim()} onClick={changeName}>确认</button>
        <button onClick={()=>{setBatch("");warn("")}}>取消</button>
      </div>}
    {error&&<div role="alert" className="d22-warn">{error}</div>}
    <div className="d22-editor">
      <textarea aria-label="项目源码" readOnly={fileLocked} rows={compact?8:12} value={selected.text} spellCheck={false}
        maxLength={40000} autoCapitalize="off" onChange={e=>updateCode(e.target.value)}
        onKeyDown={e=>{
          if(e.key==="Enter"&&e.ctrlKey&&!fileLocked){e.preventDefault();void run()}
          if(e.key==="Tab"&&!e.shiftKey&&!fileLocked&&!e.ctrlKey&&!e.altKey&&e.currentTarget.selectionStart!==e.currentTarget.selectionEnd){
            e.preventDefault();
            const area=e.currentTarget;
            area.setRangeText(area.value.slice(area.selectionStart,area.selectionEnd).replace(/^/gm,"  "),area.selectionStart,area.selectionEnd,"select");
            updateCode(area.value);
          }
        }}/>
      <div className="d22-row d22-file-actions">
        <small>{selected.text.split("\n").length} 行</small><span className="d22-space"/>
        {runnable(selected.name)&&selected.name!==p.entry&&<button disabled={fileLocked} onClick={()=>update({entry:selected.name})}>设为入口</button>}
        <button disabled={fileLocked} onClick={()=>{setBatch("rename");rename(selected.name)}}>改名</button>
        <button disabled={fileLocked||p.files.length===1} onClick={remove}>删除</button>
        {input&&<button disabled={fileLocked} onClick={()=>paste(false)}>取共享源码</button>}
        <button disabled={fileLocked||!selected.text} onClick={()=>emit(selected.name,selected.text)}>共享文件</button>
      </div>
    </div>
    <div className="d22-row">
      <label className="d22-param">参数 <input aria-label="扫描参数" title="最多 12 个数字，用逗号分隔" value={p.params}
        maxLength={120} onChange={e=>update({params:e.target.value})} disabled={fileLocked}/></label>
      <button disabled={fileLocked||!input} onClick={()=>paste(true)}>取共享输入</button>
    </div>
    <label className="d22-data">{rtl?"激励 CSV":"输入数据"}<small>{rtl?"每行推进一拍":"input"} · {p.data.length} 字</small>
      <textarea aria-label="运行输入" rows={compact?3:4} spellCheck={false} maxLength={24000} value={p.data}
        readOnly={fileLocked} onChange={e=>update({data:e.target.value})}/>
    </label>
    <div className="d22-row">
      <small>{rtl?"无符号 1–32 位 · 共 256 拍以内":"QuickJS · 每组 12 MiB / 250 ms"}</small>
      <span className="d22-space"/>
      <select disabled={fileLocked} aria-label="开发台示例" value="" onChange={e=>replace(e.target.value as "js"|"rtl"|"empty")}>
        <option value="" disabled>切换示例</option>
        <option value="js">统计与模块</option><option value="rtl">乘加器仿真</option><option value="empty">空白项目</option>
      </select>
    </div>
    {busy&&<small role="status">正在独立环境中运行…</small>}
    {output&&<div className="d22-result">
      <div className="d22-row">
        <strong className={output.ok?"":"d22-warn"}>{output.ok?"运行完成":"检查未通过"}</strong>
        <span className="d22-space"/>
        <button disabled={!output.text} onClick={()=>emit(output.ok?(rtl?"波形数据.csv":"运行结果.txt"):"运行报告.txt",output.text)}>
          {output.ok&&rtl?"共享 CSV":"共享结果"}
        </button>
      </div>
      {output.wave&&<Scope wave={output.wave}/>}
      <pre role="status">{output.text||"（空字符串）"}</pre>
    </div>}
    <details className="d22-guide">
      <summary>{rtl?"RTL 方程与波形说明":"多文件与参数扫描说明"}</summary>
      <p>按 Ctrl+Enter 运行选定入口。每个逗号分隔的参数会独立运行一次，最多 12 组。仅处理项目内数据，不联网、不读写磁盘。</p>
      {rtl?<p>这是同步 RTL 方程模拟器，不能编译 Verilog。每行声明一个 input、reg、wire、next 或 out，位宽写作 :8。组合线按声明顺序求值，寄存器同时更新。支持算术、比较、位运算、条件表达式和 param、cycle。CSV 可添加 expect_输出名 列校验预期值。模拟不包含物理时延与未知态。</p>:
        <p>使用同步 JavaScript。通过 require('./模块.js')、require('./数据.json') 或相对路径读取同目录下的文件。input 是上方输入，param 是本组参数。可用 assert(条件, '提示') 检查结论，用 print(值)、return 值或 module.exports = 值输出。仅支持项目内 CommonJS 模块。</p>}
    </details>
    <details className="d22-guide">
      <summary>运行快照 · {p.history.length}</summary>
      <small>运行时记录文件、输入、参数与结果摘要。最多 8 份，容量紧张时从最早的开始移除。</small>
      {p.history.map((h,i)=><article key={i}>
        <div className="d22-row"><b>{h.ok?"通过":"未通过"} · {h.project.entry}</b>
          <small>{new Date(h.at).toLocaleString("zh-CN")}</small>
          <button disabled={fileLocked} onClick={()=>{
            if(confirm("恢复此快照的全部文件、参数与输入？未运行的改动会被替换。")&&update(h.project)){
              setTab(h.project.entry);show(null);
            }
          }}>恢复</button>
          <button disabled={fileLocked} onClick={()=>update({history:p.history.filter((_,j)=>i!==j)})}>移除</button>
        </div>
        <pre>{h.excerpt}</pre>
      </article>)}
    </details>
  </section>;
}
