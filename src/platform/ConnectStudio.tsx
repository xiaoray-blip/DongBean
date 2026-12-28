import { useCallback, useEffect, useRef, useState } from "react";
import { useBus36 } from "../space/bus36";
import { Icon } from "../space/Art36";
import "../space/desk36.css";
import "./connectStudio.css";
import "./polishStudio.css";
import { Mark } from "./Valley";

type Mode = "programs" | "desktop" | "sync" | "practice";
type Names = Record<string,string>;
type Run = (op:string, args?:Record<string,unknown>, done?:(value:any)=>void) => void;
type Named = {id:string;name:string};
type Program = {action:string;application:string;available:boolean;output:string;custom?:boolean};
type App = Named & {enabled:boolean;stateful:boolean;steps:string[]};
type WindowRow = {id:string;app:string;title:string;actions:string[];expires:number};
type Control = Named & {type:string;actions:string[]};
type Step = {key:string;action:string;window:string;control:string;label:string;value:string};
type Route = Named & {apps:string[];steps:{target:number;action:string;type:string;slot:string|null}[]};
type Snapshot = {
  safe:boolean; scheduler:boolean; paused:boolean; persistence:boolean; write:boolean; inputs:string[]; learn:boolean;
  resources:Named[]; programs:Program[]; apps:App[]; routes:Route[]; sync:any; practice:any;
};
type Props = {d:Snapshot; run:Run};
const headings: Record<Mode,[string,string,string]> = {
  programs:["本机程序","选好材料，再核对交给哪个程序处理。","apps"],
  desktop:["窗口流程","把常用的窗口操作排好顺序，在每一步执行前核对。","flows"],
  sync:["加密同步","只同步你选定的内容，收到的变更由你决定是否应用。","spaces"],
  practice:["方法练习","给出不同的输入与期望结果，再用新例子检验学到的方法。","forge"]
};
const programNames: Names = {
  syntax:"JS 语法检查",diff:"文本比较",archive:"ZIP 归档",sheet:"WPS 表格",document:"WPS 文字",
  slides:"演示文稿",chart:"数据图表",movie:"视频",audio:"音频",waveform:"波形图",
  table:"TSV 表格",markdown:"Markdown",calendar:"日历",csl:"CSL JSON",ris:"RIS 文献",bibtex:"BibTeX 文献"
};
const families: Names = {syntax:"node",diff:"git",archive:"sevenZip",chart:"ffmpeg",movie:"ffmpeg",audio:"ffmpeg",waveform:"ffmpeg"};
const familyNames: Names = {node:"Node.js",git:"Git",sevenZip:"7-Zip",ffmpeg:"FFmpeg"};
const groupNames: Names = {resources:"资料",boards:"工作空间",skills:"工具",plans:"工作流",memory:"记忆",patterns:"习惯",apps:"个人软件"};
const actionNames: Names = {
  read:"读取文本",readSelection:"读选区",readState:"读状态",readVisible:"读可见文本",readSelected:"读选中项",readValue:"读数值",readOptions:"读选项",
  readPage:"读分页",readMatches:"查找",readGrid:"读表格",write:"写入",invoke:"按下",toggle:"切换",select:"选择",
  scrollUp:"上滚",scrollDown:"下滚",scrollLeft:"左滚",scrollRight:"右滚",expand:"展开",collapse:"收起",setRange:"设置数值",
  scrollHorizontal:"水平滚动 %",scrollVertical:"垂直滚动 %",chooseOption:"选择选项",selectText:"选中文字",
  checkOn:"勾选",checkOff:"取消勾选",addSelection:"增加选择",removeSelection:"移除选择",maximize:"最大化",restore:"还原",
  layoutLeft:"靠左",layoutRight:"靠右",layoutCenter:"居中"
};
const slotFor: Names = {readPage:"page",readGrid:"grid",readMatches:"query",selectText:"query",chooseOption:"query",
  setRange:"value",scrollVertical:"value",scrollHorizontal:"value",write:"text"};
const slotLabels: Names = {page:"页码（从 0 开始）",grid:"起始行、列（从 0 开始），行数、列数",query:"匹配文字",value:"数值",text:"写入内容"};
const describe = (error:unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const dict = (values:Named[]) => Object.fromEntries(values.map(v=>[v.id,v.name]));
const toggle = (list:string[],key:string) => list.includes(key)?list.filter(x=>x!==key):[...list,key];

function Pick({title,options,value,change,empty="请选择"}:{title:string;options:Names;value:string;change:(v:string)=>void;empty?:string}) {
  return <label className="cs-field">{title}<select value={value} onChange={e=>change(e.target.value)}>
    <option value="">{empty}</option>
    {Object.entries(options).map(([key,name])=><option key={key} value={key}>{name}</option>)}
  </select></label>;
}
function Checks({options,values,change}:{options:Names;values:string[];change:(v:string[])=>void}) {
  return <div className="cs-options">{Object.entries(options).map(([key,name])=>
    <label key={key}><input type="checkbox" checked={values.includes(key)} onChange={()=>change(toggle(values,key))}/>{name}</label>)}</div>;
}
function Flag({title,value,change}:{title:string;value:boolean;change:(v:boolean)=>void}) {
  return <label className="cs-flag"><input type="checkbox" checked={value} onChange={e=>change(e.target.checked)}/>{title}</label>;
}
function Resume({d,run}:Props){
  if(!d.paused)return null;
  return <>
    <p>调度已暂停。恢复后，其他已批准的研究、训练或同步任务也可能继续。</p>
    <button onClick={()=>run("resumeWork")}>核对并恢复调度</button>
  </>;
}
function Session({d,run,mode}:Props & {mode:Mode}) {
  const [actions,setActions]=useState<string[]>([]);
  const [portable,setPortable]=useState<string[]>([]);
  const [desktop,setDesktop]=useState(false);
  const [documents,setDocs]=useState(false);
  const [write,setWrite]=useState(false);
  const secret=useRef<HTMLInputElement>(null);
  const choices=[...new Set(actions.map(k=>families[k]).filter(Boolean))];
  function grant(){
    if(mode==="sync"){
      const syncPassword=secret.current?.value;
      if(secret.current)secret.current.value="";
      if(!syncPassword||syncPassword.length<12)return;
      run("grantSession",{syncPassword});
    } else {
      run("grantSession",{programs:actions,portable:portable.filter(f=>choices.includes(f)),desktop,documents,write});
    }
  }
  return <section className="cs-session">
    <h2><Icon id="shield" n={17}/>会话授权</h2>
    {d.safe?<p>安全启动期间不能连接设备、新建档案或添加授权。</p>:!d.persistence?
      <><p>先启用本机加密档案，再申请本次会话需要的权限。</p>
      <button onClick={()=>run("enableContinuity")}>核对并启用档案</button></>:
      <details><summary>配置本次授权</summary>
        <p>重新授权会替换本次会话的原有权限，并可能恢复已批准的任务。只勾选需要的项目，文件位置由系统选择器指定。</p>
        {mode==="sync"?
          <form onSubmit={e=>{e.preventDefault();grant()}}>
            <label className="cs-field">同步专用口令（12 至 256 字符）
              <input type="password" ref={secret} autoComplete="new-password" required minLength={12} maxLength={256}/>
            </label>
            <button className="cs-primary">选择独立同步文件夹</button>
          </form>:
          <>
            <div className="cs-row">
              {mode==="desktop"&&<Flag title="允许列出桌面窗口" value={desktop} change={setDesktop}/>}
              <Flag title="读取指定文件" value={documents} change={setDocs}/>
              <Flag title="新建报告" value={write} change={setWrite}/>
            </div>
            <h3>允许使用的程序与格式</h3>
            <Checks options={programNames} values={actions} change={setActions}/>
            {!!choices.length&&<details className="st-more"><summary>自选程序版本{portable.length?" · 已选 "+portable.filter(f=>choices.includes(f)).length:""}</summary>
              <Checks options={Object.fromEntries(choices.map(id=>[id,familyNames[id]]))} values={portable} change={setPortable}/></details>}
            <button className="cs-primary" disabled={!actions.length&&!desktop&&!documents&&!write} onClick={grant}>向系统申请</button>
          </>}
      </details>}
    {mode==="sync"&&<Resume d={d} run={run}/>}
    {d.persistence&&<button className="cs-link" onClick={()=>run("revokeSession")}>撤销本次会话授权</button>}
  </section>;
}

function Programs({d,run}:Props){
  const [action,select]=useState("");
  const [files,pick]=useState<string[]>([]);
  const [ids,choose]=useState<string[]>([]);
  const [software,setSoftware]=useState("");
  const [write,save]=useState(false);
  const available=d.programs.find(p=>p.action===action)?.available;
  const enabled=d.apps.filter(a=>a.enabled&&a.steps.includes("js"));
  const count=files.length+ids.length+Number(!!software);
  const multi=["archive","table","markdown","calendar","csl","ris","bibtex"].includes(action);
  const enough=multi?count>0&&count<=12:count===(action==="diff"?2:1);
  return <>
    <section>
      <h2>已授权的程序</h2>
      {!d.programs.length&&<p>暂时没有可用程序。请先在「会话授权」中选择文件和程序权限。</p>}
      <div className="cs-tiles">{d.programs.map(p=>
        <button key={p.action} aria-pressed={action===p.action} disabled={!p.available}
          onClick={()=>{select(p.action);pick([]);choose([]);setSoftware("");}}>
          <b>{programNames[p.action]??p.action}</b><small>{p.application}{!p.available&&" · 当前版本不可用"}</small>
        </button>)}</div>
      {!!families[action]&&<button disabled={!available} onClick={()=>run("probeProgram",{action})}>用合成样例验证兼容性</button>}
    </section>
    {available&&<section>
      <h2>{programNames[action]} · 选择材料</h2>
      <p>{multi?"选择 1 至 12 份材料。":action==="diff"?"选择两份文本，先比较文件，再比较资料库中的内容。":"选择一份符合格式的材料。"}
        已选 {count} 份。{action==="syntax"&&"仅检查模块语法，不执行代码。"}{action==="archive"&&"ZIP 文件未加密。"}
        {action==="sheet"&&"使用纯值表格，每行列数一致，最多 100 行、12 列。"}
        {action==="slides"&&"用独占一行的 --- 分页，最多 12 页，每页不超过 600 字。"}
        {action==="waveform"&&"请选择 PCM WAV 文件。"}</p>
      {!!d.inputs.length&&<><h3>已授权文件</h3><Checks options={Object.fromEntries(d.inputs.map(n=>[n,n]))} values={files} change={pick}/></>}
      {action!=="waveform"&&!!d.resources.length&&<><h3>资料库</h3><Checks options={dict(d.resources)} values={ids} change={choose}/></>}
      {!!enabled.length&&["syntax","diff","archive"].includes(action)&&<Pick title="个人软件的函数源码" value={software} change={setSoftware} options={dict(enabled)} empty="不附加"/>}
      {!d.inputs.length&&(action==="waveform"||!d.resources.length&&!enabled.length)&&<p>暂无材料。请在会话授权中勾选读取指定文件。</p>}
      {d.write&&<Flag title="在授权文件夹中新建报告" value={write} change={save}/>}
      <button className="cs-primary" disabled={!enough} onClick={()=>run("program",{action,files,ids,write,...(software?{software}:{})})}>核对本次操作</button>
    </section>}
  </>;
}

function Sync({d,run}:Props) {
  const s=d.sync;
  const [groups,setGroups]=useState<string[]>(s.groups??[]);
  const [minutes,setMinutes]=useState(s.minutes??15);
  const [automatic,auto]=useState(!!s.automatic);
  const [previews,review]=useState<Record<string,string>>({});
  const pending:any[]=s.pending??[];
  useEffect(()=>{auto(!!s.automatic)},[s.automatic]);
  return <>
    <section>
      <h2>{s.linked?"已连接同步文件夹":"连接同步文件夹"}</h2>
      <p>请选择单独的同步文件夹。接收的软件需另行验证才能启用。</p>
      {!s.available?<p>请先在会话授权中指定独立文件夹和同步口令。</p>:<>
        {s.linked&&<>
          <p>版本 {s.revision} · {s.automatic?"自动同步，每 "+s.minutes+" 分钟":"手动同步"} · {s.last?new Date(s.last).toLocaleString():"尚未交换内容"}</p>
          <p>当前范围　{s.groups.map((g:string)=>groupNames[g]).join(" · ")}</p>
          {s.error&&<p role="alert">{s.error}{s.failures>=3&&" 连续失败，自动同步已停用。"}</p>}
          <div className="cs-row">
            <button className="cs-primary" onClick={()=>{if(window.confirm("将向已授权的同步文件夹发送所选范围内的新增、修改和删除，并获取待复核内容。继续同步？"))run("syncNow")}}>立即同步</button>
            <button onClick={()=>{if(window.confirm("断开连接并移除本机同步记录？文件夹中的内容将保留。"))run("syncUnlink",{},()=>{setGroups([]);auto(false)})}}>断开连接</button>
          </div>
        </>}
        <details className="st-more" open={!s.linked||undefined}><summary>{s.linked?"更改范围与自动同步":"同步范围"}</summary>
        <Checks options={groupNames} values={groups} change={setGroups}/>
        <Flag title="允许按间隔自动同步" value={automatic} change={auto}/>
        {automatic&&<label className="cs-field">间隔（1 至 1440 分钟）<input type="number" min={1} max={1440} value={minutes} onChange={e=>setMinutes(+e.target.value)}/></label>}
        <button disabled={!groups.length||!!pending.length||minutes<1||minutes>1440||!Number.isInteger(minutes)}
          onClick={()=>run("syncLink",{groups,automatic,minutes})}>核对同步设置</button>
        {!!pending.length&&<small>请先复核当前变更，再调整范围。</small>}
        </details>
      </>}
    </section>
    {s.linked&&<section><h2>待复核变更 · {pending.length}</h2>
      {pending.some(p=>!p.removed&&!p.conflict)&&<button onClick={()=>run("syncReview",{choice:"incoming"})}>核对无冲突的新增和修改</button>}
      {pending.map(p=><article key={p.key}>
        <b>{p.name}</b><p>{groupNames[p.key.split("/")[0]]} · {p.removed?"删除":p.conflict?"版本冲突":"新增或修改"}</p>
        <div className="cs-row">
          <Pick title="处理方式" value={previews[p.key]??""} change={choice=>review(v=>({...v,[p.key]:choice}))}
            options={{incoming:p.removed?"接受删除":"接收对方版本",local:"保留本机版本",
              ...(!p.removed&&p.local!=="-"&&/^(resources|apps|memory|boards|plans)\//.test(p.key)?{both:"两份都保留"}:{})}}/>
          <button disabled={!previews[p.key]} onClick={()=>run("syncReview",{key:p.key,choice:previews[p.key]})}>核对这个变更</button>
        </div></article>)}
      {!pending.length&&<p>当前没有需要复核的变更。</p>}
    </section>}
  </>;
}

const phases:Names={observing:"收集示范",queued:"等待调度",failed:"未通过",review:"等待验收"};
const methods:Names={local:"本机规则推导",model:"使用所选模型",auto:"先用所选模型，必要时用规则"};
type PracticeRow=Named & {source:string;status:string;count:number;method:string;passed?:number};
function Practice({d,run}:Props){
  const rows:PracticeRow[]=d.practice.items;
  const [id,select]=useState("");
  const item=rows.find(r=>r.id===id);
  const [name,setName]=useState("");
  const [hint,setHint]=useState("");
  const [method,setMethod]=useState("local");
  const [input,setInput]=useState("");
  const [expected,setExpected]=useState("");
  const [test,setTest]=useState("");
  const [receipt,setReceipt]=useState("");
  const [rounds,setRounds]=useState<number>(d.practice.budget||1);
  const additive=item?.source==="demonstration"&&["observing","failed"].includes(item.status)&&item.count<8;
  function reset(next=""){
    select(next);setName("");setHint("");setMethod("local");setReceipt("");setInput("");setExpected("");setTest("");
  }
  useEffect(()=>{
    if(!receipt)return;
    const timer=window.setTimeout(()=>setReceipt(""),180000);
    return ()=>window.clearTimeout(timer);
  },[receipt]);
  return <>
    {!!rows.length&&<section>
      <h2>我的方法 · {rows.length}</h2>
      <Pick title="选择已有方法或新建" value={item?.id??""} empty="新建示范" change={next=>reset(next)}
        options={dict(rows.map(r=>({...r,name:r.name+" · "+phases[r.status]})))}/>
      {item&&<>
        <p>{item.source==="demonstration"?methods[item.method]??"手动示范":item.source==="sequence"?"常用步骤":"常用组合"} · {item.count} 次
          {item.passed!=null&&" · 通过 "+item.passed+" 项测试"}</p>
        <div className="cs-row">
          <button onClick={()=>run("practiceInfo",{id})}>查看示范与验收记录</button>
          <button className="cs-link" onClick={()=>run("forgetPractice",{id},()=>reset())}>删除此方法</button>
        </div>
        {item.status==="queued"&&<>
          <p>最后一例留作验收。{d.paused?"本机调度已暂停。":d.scheduler?"等待本机调度后，刷新查看结果。":"可手动推进调度一次。"}</p>
          <button disabled={d.paused} onClick={()=>{if(window.confirm("调度器会优先推进其他已授权的到期任务，可能包括研究、训练和同步。本次不一定轮到这个方法。继续？"))run("tick")}}>推进一次调度</button>
        </>}
        {item.status==="review"&&<>
          <label className="cs-field">用新材料试一试<textarea maxLength={4000} value={test} onChange={e=>setTest(e.target.value)}/></label>
          <div className="cs-row">
            <button disabled={!test} onClick={()=>run("tryPractice",{id,text:test})}>试用方法</button>
            <button className="cs-primary" onClick={()=>run("adoptPractice",{id},()=>reset())}>核对并安装为个人软件</button>
          </div>
        </>}
      </>}
    </section>}
    {(!item||additive)&&<section>
      <h2>{item?"补充第 "+(item.count+1)+" 例":"示范一个新方法"}</h2>
      <p>提供 3 至 8 组不同输入，最后一组用于验收。示范保存在本机，请先删除敏感信息。</p>
      {!item&&<>
        <div className="cs-row">
          <label className="cs-field">名称<input value={name} maxLength={50} placeholder="例如，去掉每行两端的空格" onChange={e=>setName(e.target.value)}/></label>
        </div>
        <details className="st-more"><summary>推导方式与说明 · {methods[method]}</summary>
        <Pick title="推导方式" value={method} change={setMethod} options={methods}/>
        <label className="cs-field">说明（可选）<input value={hint} maxLength={240} onChange={e=>setHint(e.target.value)}/></label>
        </details>
      </>}
      <div className="cs-row">
        <label className="cs-field">原始输入<textarea maxLength={256} value={input} onChange={e=>{setInput(e.target.value);setReceipt("")}}/></label>
        <label className="cs-field">期望结果<textarea maxLength={256} value={expected} onChange={e=>setExpected(e.target.value)}/></label>
      </div>
      <small>{receipt?"已核对输入，请在三分钟内保存。":"先核对输入。不会读取窗口，也不会发给其他应用。"}</small>
      <div className="cs-row">
        <button disabled={!input} onClick={()=>run("desktopTransfer",{source:{text:input},steps:[],title:"核对示范输入"},r=>{
          setReceipt(r.ref??"");
          if(!r.ref)throw Error("本次输入无法作为示范。请更换为简短的已脱敏文本。");
        })}>核对输入</button>
        <button className="cs-primary" disabled={!receipt||(!item&&(!name.trim()||!method))} onClick={()=>run("showWork",
          {ref:receipt,expected,...(item?{id}:{name:name.trim(),hint,method})},r=>reset(r.id))}>核对并保存示范</button>
      </div>
    </section>}
    <section>
      <h2>从重复操作中学习</h2>
      <p>{d.practice.budget?"还可试制 "+d.practice.budget+" 次。":"当前没有剩余试制次数。"}只统计已确认的步骤和组合。</p>
      <details className="st-more"><summary>调整试制次数或清理草稿</summary>
      <p>关闭会清除统计和未安装的自动草稿，手动示范会保留。</p>
      {!d.learn&&<button onClick={()=>run("settings",{learn:true})}>先核对并启用习惯学习</button>}
      <div className="cs-row">
        <label className="cs-field">允许试制次数（1 至 8）
          <input type="number" min={1} max={8} step={1} value={rounds} onChange={e=>setRounds(+e.target.value)}/>
        </label>
        <button disabled={!d.learn||!Number.isInteger(rounds)||rounds<1||rounds>8} onClick={()=>run("practicePolicy",{enabled:true,rounds},()=>setReceipt(""))}>核对学习范围</button>
        <button onClick={()=>run("practicePolicy",{enabled:false,rounds:1},()=>{setReceipt("");if(item?.source!=="demonstration")select("")})}>关闭并清理自动草稿</button>
      </div>
      </details>
    </section>
  </>;
}

function slotValue(slot:string,raw:string,action:string){
  if(slot==="text")return raw.length>0&&raw.length<=4000?raw:undefined;
  if(!raw.trim())return;
  if(slot==="query")return raw.length<=128?raw:undefined;
  if(slot==="grid"){
    const cells=raw.trim().split(/[,，\s]+/).map(Number);
    const [row,column,rows,columns]=cells;
    if(cells.length===4&&cells.every(Number.isInteger)&&row>=0&&column>=0&&rows>=1&&rows<=8&&columns>=1&&columns<=8&&row+rows<=10000&&column+columns<=10000)return {row,column,rows,columns};
    return;
  }
  const n=Number(raw);
  if(slot==="page"&&Number.isInteger(n)&&n>=0&&n<=63)return n;
  if(slot==="value"&&Number.isFinite(n)&&(action==="setRange"||n>=0&&n<=100))return n;
}
function Argument({slot,value,change,action}:{slot:string;value:string;change:(v:string)=>void;action:string}){
  const invalid=!!value&&slotValue(slot,value,action)===undefined;
  return <label className="cs-field">{slotLabels[slot]}
    {slot==="text"?<textarea maxLength={4000} value={value} onChange={e=>change(e.target.value)}/>:
    <input value={value} aria-invalid={invalid} maxLength={128} onChange={e=>change(e.target.value)}
      placeholder={slot==="grid"?"0, 0, 2, 2":slot==="page"?"0 至 63":slot==="value"&&action!=="setRange"?"0 至 100":""}/>}
    {invalid&&<small role="alert">{slot==="grid"?"按行、列、行数、列数输入四个整数，最多 8 行 8 列。":"参数不在允许范围内。"}</small>}
  </label>;
}
const windowOptions=(rows:WindowRow[])=>Object.fromEntries(rows.map(r=>[r.id,r.app+" · "+r.title]));
const encoded=({window,control,action,value}:Step)=>{
  const slot=slotFor[action];
  return {window,control,action,...(slot?{[slot]:slotValue(slot,value,action)}:{})};
};
const readyStep=(s:Step)=>!slotFor[s.action]||slotValue(slotFor[s.action],s.value,s.action)!==undefined;
function Replay({run,route,grants}:{run:Run;route:Route;grants:WindowRow[]}){
  const [targets,bind]=useState<Names>({});
  const [raw,setRaw]=useState<Names>({});
  const eligible=(app:string,i:number)=>grants.filter(g=>g.app===app&&route.steps.every(s=>s.target!==i||g.actions.includes(s.action)));
  const windows=route.apps.map((app,i)=>eligible(app,i).find(g=>g.id===targets[i])?.id);
  const values=route.steps.flatMap((s,i)=>s.slot?[slotValue(s.slot,raw[i]??"",s.action)]:[]);
  const ok=windows.every(Boolean)&&new Set(windows).size===windows.length&&!values.includes(undefined);
  return <>
    <p>只显示程序名匹配、动作权限齐全的窗口。运行前会再次核对程序版本和控件。不同目标需各自绑定一个窗口。</p>
    {route.apps.map((app,i)=><Pick key={i} title={"目标 "+(i+1)+" · "+app}
      options={windowOptions(eligible(app,i))} value={targets[i]??""} change={id=>bind({...targets,[i]:id})}/>)}
    {route.steps.map((s,i)=><article key={i}>
      <b>{i+1}. {actionNames[s.action]} · 目标 {s.target+1} · {s.type}</b>
      {s.slot&&<Argument action={s.action} slot={s.slot} value={raw[i]??""} change={v=>setRaw({...raw,[i]:v})}/>}
    </article>)}
    <div className="cs-row">
      <button className="cs-primary" disabled={!ok} onClick={()=>run("runWindowRoute",{id:route.id,windows,values})}>逐步确认运行</button>
      <button onClick={()=>run("removeWindowRoute",{id:route.id})}>移除保存的流程</button>
    </div>
  </>;
}

function Assist({d,run,steps}:Props & {steps:Step[]}){
  const [goal,setGoal]=useState("");
  const [title,setTitle]=useState("协作结果");
  const [kind,setKind]=useState("text");
  const [input,setInput]=useState("");
  const [target,setTarget]=useState("");
  const [choices,pick]=useState<string[]>([]);
  const [outputs,setOutputs]=useState<string[]>([]);
  const [keep,setKeep]=useState(false);
  const [archive,setArchive]=useState(false);
  const [write,setWrite]=useState(false);
  const tools=d.apps.filter(a=>a.enabled&&!a.stateful);
  const formats=d.programs.filter(p=>p.available&&!["syntax","diff","archive"].includes(p.action));
  const readers=steps.filter(s=>s.action.startsWith("read")&&s.action!=="readState"&&readyStep(s));
  const writers=steps.filter(s=>s.action==="write");
  const options=(rows:Step[])=>Object.fromEntries(rows.map(s=>[s.key,s.label]));
  const from=readers.find(s=>s.key===input);
  const dest=writers.find(s=>s.key===target);
  const valid=kind==="window"?!!from:kind==="text"?!!input.trim():kind==="resource"?d.resources.some(r=>r.id===input):kind==="file"&&d.inputs.includes(input);
  const allowedOutputs=target?[]:outputs.filter(k=>formats.some(f=>f.action===k));
  const canZip=!target&&d.programs.some(p=>p.action==="archive"&&p.available);
  const canWrite=!target&&d.write&&(allowedOutputs.length>0||(canZip&&archive));
  const missingAudio=allowedOutputs.includes("waveform")&&!allowedOutputs.includes("audio");
  const enough=valid&&(!target||dest)&&goal.trim()&&title.trim()&&(choices.length||allowedOutputs.length)&&
    choices.length<=16&&choices.every(id=>tools.some(a=>a.id===id))&&!missingAudio;
  function propose(){
    if(!enough)return;
    run("assistTransfer",{
      goal,title,source:from&&kind==="window"?encoded(from):{[kind]:input},choices,outputs:allowedOutputs,
      keep:!target&&keep,write:canWrite&&write,archive:canZip&&archive,
      ...(dest?{to:{window:dest.window,control:dest.control}}:{})
    });
  }
  return <section>
    <p>模型只组合已授权的工具和格式。使用窗口时，请先将指定控件加入步骤。协作只用这些控件，不运行整条流程。</p>
    <label className="cs-field">目标<textarea maxLength={480} value={goal} placeholder="例如，按行去重后整理为表格" onChange={e=>setGoal(e.target.value)}/></label>
    <div className="cs-row">
      <label className="cs-field">标题<input maxLength={60} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <Pick title="来源" value={kind} change={v=>{setKind(v);setInput("")}}
        options={{text:"输入文字",resource:"资料库",file:"授权文件",window:"已选读取控件"}}/>
    </div>
    {kind==="text"?<label className="cs-field">输入文字<textarea value={input} maxLength={4000} onChange={e=>setInput(e.target.value)}/></label>:
      kind&&<Pick title="指定材料" value={input} change={setInput}
        options={kind==="window"?options(readers):kind==="resource"?dict(d.resources):Object.fromEntries(d.inputs.map(n=>[n,n]))}/>}
    <Pick title="结果去向" options={options(writers)} empty="在这里查看或导出" value={dest?.key??""} change={setTarget}/>
    {target&&!dest&&<button onClick={()=>setTarget("")}>原控件已移除，改为本页查看</button>}
    <h3>候选个人软件 · {choices.length} / 16</h3>
    {tools.length?<Checks options={dict(tools)} values={choices} change={pick}/>:<small>暂无已启用的无状态个人软件。</small>}
    {!target&&<>
      <h3>允许的输出格式</h3>
      {formats.length?<Checks options={Object.fromEntries(formats.map(p=>[p.action,programNames[p.action]]))} values={outputs} change={setOutputs}/>:
        <small>可在会话授权中添加输出格式。</small>}
      {missingAudio&&<small role="alert">从文字生成波形时，也需要勾选音频。</small>}
      <div className="cs-row">
        <Flag title="将文本存入资料库" value={keep} change={setKeep}/>
        {canZip&&<Flag title="另附未加密 ZIP" value={archive} change={setArchive}/>}
        {canWrite&&<Flag title="新建报告" value={write} change={setWrite}/>}
      </div>
    </>}
    {target&&<p>结果将替换目标控件的内容。写入前请仔细核对。</p>}
    <button className="cs-primary" disabled={!enough} onClick={propose}>核对协作方案</button>
  </section>;
}
type Inspection={id:string;controls:Control[];page:number;more:boolean;truncated:boolean};
function Desktop({d,run}:Props){
  const [windows,list]=useState<WindowRow[]>();
  const [id,pick]=useState("");
  const [actions,choose]=useState<string[]>([]);
  const [grants,setGrants]=useState<WindowRow[]>([]);
  const [current,select]=useState("");
  const [query,setQuery]=useState("");
  const [view,display]=useState<Inspection>();
  const [control,setControl]=useState("");
  const [action,setAction]=useState("");
  const [steps,setSteps]=useState<Step[]>([]);
  const [name,setName]=useState("");
  const [routeId,open]=useState("");
  const serial=useRef(0);
  const route=d.routes.find(r=>r.id===routeId);
  const active=grants.find(g=>g.id===current);
  const selected=view?.controls.find(c=>c.id===control);
  function resetView(){
    display(undefined);setControl("");setAction("");
  }
  function switchTo(window:string){
    select(window);setQuery("");resetView();
  }
  function inspect(page:number){
    resetView();
    run("windowInspect",{id:current,page,...(query.trim()?{query:query.trim()}:{})},display);
  }
  function grant(){
    run("windowGrant",{id,actions},(g:WindowRow)=>{
      setGrants(prev=>[...prev.filter(w=>w.id!==g.id&&w.expires>Date.now()),g]);
      list(windows?.filter(w=>w.id!==id));switchTo(g.id);pick("");choose([]);
    });
  }
  function add(){
    if(!active||!selected||!action||steps.length>=12)return;
    const label=active.app+" · "+selected.name+" · "+actionNames[action];
    setSteps([...steps,{key:String(++serial.current),label,window:active.id,control,action,value:""}]);
  }
  return <>
    <section>
      <h2>选择窗口</h2>
      <p>在「会话授权」中允许列出桌面窗口。点击后读取符合条件的窗口标题和应用名，列表有效两分钟。</p>
      <button onClick={()=>run("windowList",{},rows=>{list(rows);pick("");choose([])})}>列出可用窗口</button>
      {windows&&(!windows.length?<small>当前列表中没有可选窗口。</small>:<>
        <Pick title="目标窗口" options={windowOptions(windows)} value={id} change={v=>{pick(v);choose([])}}/>
        {id&&<>
          <h3>允许此窗口使用的动作</h3>
          <Checks options={actionNames} values={actions} change={choose}/>
          <button className="cs-primary" disabled={!actions.length} onClick={grant}>核对 15 分钟窗口授权</button>
        </>}
      </>)}
      {grants.length>0&&<>
        <Pick title="当前已授权窗口" value={current} change={switchTo} options={windowOptions(grants)}/>
        {active&&<>
          <small>有效至 {new Date(active.expires).toLocaleTimeString()} · {active.actions.map(a=>actionNames[a]).join("、")}</small>
          <div className="cs-row">
            <label className="cs-field">筛选控件（可选）<input value={query} maxLength={128} onChange={e=>{setQuery(e.target.value);resetView()}}/></label>
            <button onClick={()=>inspect(0)}>查看控件</button>
            <button onClick={()=>run("windowRevoke",{id:current},()=>{
              setGrants(grants.filter(g=>g.id!==current));setSteps(steps.filter(s=>s.window!==current));switchTo("");
            })}>撤销窗口授权</button>
          </div>
        </>}
      </>}
      {view&&view.id===active?.id&&<>
        <div className="cs-row">
          <button disabled={view.page===0} onClick={()=>inspect(view.page-1)}>上一页</button>
          <small>第 {view.page+1} 页 · {view.controls.length} 个控件{view.truncated?" · 列表不完整，请缩小范围":""}</small>
          <button disabled={!view.more} onClick={()=>inspect(view.page+1)}>下一页</button>
        </div>
        <div className="cs-row">
          <Pick title="控件" options={dict(view.controls.map(c=>({...c,name:c.type+" · "+c.name})))} value={control}
            change={v=>{setControl(v);setAction("")}}/>
          <Pick title="动作" options={Object.fromEntries((selected?.actions??[]).map(a=>[a,actionNames[a]]))} value={action} change={setAction}/>
          <button disabled={!selected||!action||steps.length>=12} onClick={add}><Icon id="add" n={17}/>加入步骤</button>
        </div>
      </>}
    </section>
    {(!!steps.length||!!grants.length)&&<section>
      <h2>本次步骤 · {steps.length} / 12</h2>
      {!steps.length?<p>选择控件和动作，按执行顺序添加。仅保存流程时可留空参数。</p>:<>
        <p>直接执行时请保持控件可见，翻页后可能需要重新选择。每一步都会单独核对，取消后续步骤不会撤回已执行的动作。</p>
        {steps.map((s,i)=><article key={s.key}>
          <div className="cs-row">
            <b>{i+1}. {s.label}</b>
            <button className="cs-link" onClick={()=>setSteps(steps.filter(v=>v.key!==s.key))}>移除</button>
          </div>
          {slotFor[s.action]&&<Argument action={s.action} slot={slotFor[s.action]} value={s.value} change={value=>setSteps(steps.map(v=>v===s?{...s,value}:v))}/>}
        </article>)}
        <button className="cs-primary" disabled={!steps.every(readyStep)} onClick={()=>run("windowSequence",{actions:steps.map(encoded)})}>逐步确认执行</button>
        <details className="st-more"><summary>保存为窗口流程</summary><div className="cs-row">
          <label className="cs-field">流程名称<input value={name} maxLength={60} onChange={e=>setName(e.target.value)}/></label>
          <button disabled={!name.trim()} onClick={()=>run("saveWindowRoute",{
            name:name.trim(),actions:steps.map(({window,control,action})=>({window,control,action}))
          },r=>{open(r.id);setName("")})}>保存窗口流程</button>
        </div>
        <small>只保存动作和匹配规则。每次运行都要重新核对窗口和填写参数。</small></details>
      </>}
    </section>}
    {!!d.routes.length&&<section>
      <h2>已保存的流程 · {d.routes.length}</h2>
      <Pick title="选择流程" value={route?.id??""} options={dict(d.routes)} change={open}/>
      {route&&<Replay key={route.id} run={run} route={route} grants={grants}/>}
    </section>}
    <details className="st-more st-card"><summary>跨应用协作与导出</summary>
      <Assist d={d} run={run} steps={steps}/>
    </details>
  </>;
}

type Result={op:string;data:any};
const resultNames:Names={
  program:"程序结果",probeProgram:"兼容性验证",windowSequence:"执行记录",runWindowRoute:"流程记录",
  assistTransfer:"交付结果",tryPractice:"试用结果",practiceInfo:"示范与验收记录",syncNow:"同步记录",tick:"本次调度"
};
const details=(data:unknown)=>JSON.stringify(data,(key,v)=>["base64","token","ref","ticket","syncPassword"].includes(key)?undefined:v,2);
function Output({result,clear}:{result:Result;clear:()=>void}){
  const {op,data}=result;
  const files:any[]=(data.base64?[data]:data.files??[]).filter((f:any)=>!!f.base64);
  const [error,fail]=useState("");
  function download(f:any){
    try{
      const a=document.createElement("a");
      const bytes=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0));
      a.href=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
      a.download=f.name||"report."+f.format;
      a.click();
      window.setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }catch(e){fail(describe(e))}
  }
  const text=data.text??data.result?.text;
  return <section>
    <div className="cs-row"><h2>{resultNames[op]}</h2><button className="cs-link" onClick={clear}>清除结果</button></div>
    {data.idle&&<p>当前没有推进任务，可能处于暂停或安静时段。</p>}
    {data.notice&&<p>{data.notice}</p>}
    {data.completed!=null&&<p>已完成 {data.completed} 步。</p>}
    {data.stopped&&<p role="alert">后续步骤已停止。</p>}
    {op==="probeProgram"&&data.passed&&<p>{data.application} 已通过兼容性验证。</p>}
    {op==="syncNow"&&<p>已发送 {data.sent?.length??0} 项，待复核 {data.pending?.length??0} 项。</p>}
    {text!=null&&<pre>{text||"（空白结果）"}</pre>}
    {op==="practiceInfo"&&data.samples?.map((s:any,i:number)=><article key={i}><b>第 {i+1} 例</b>
      <p>输入</p><pre>{s.input}</pre><p>期望结果</p><pre>{s.expected}</pre>
    </article>)}
    {!!files.length&&<div className="cs-row">{files.map((f,i)=><button key={i} onClick={()=>download(f)}>另存 {f.name??f.format}</button>)}</div>}
    {error&&<p role="alert">{error}</p>}
    <details open={text==null&&!files.length}><summary>查看详细记录</summary><pre>{details(data)}</pre></details>
  </section>;
}
export function ConnectStudio({onClose,mode}:{onClose:()=>void;mode:"programs"|"desktop"|"sync"|"practice"}){
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [d,setSnapshot]=useState<Snapshot>();
  const [result,setResult]=useState<Result>();
  const [version,reset]=useState(0);
  const ticket=useRef(0);
  const output=useRef<HTMLDivElement>(null);
  const interrupted=useCallback((message:string)=>{
    ticket.current++;setPending(false);setSnapshot(undefined);setResult(undefined);setError("");
    setNotice(message+" 刷新可重新查看本机状态。");reset(n=>n+1);
  },[]);
  const {send,busy,stop,approval}=useBus36(interrupted);
  const load=useCallback(async(serial:number)=>{
    if(!window.dongBeanEngine?.dispatch)throw Error("此处无法访问协作引擎。请在咚豆本机桌面主窗口打开。");
    const programs=mode==="desktop"||mode==="programs";
    const [status,recovery,c,actions,software,routes,sync,practice]=await Promise.all([
      send("status"),send("recovery36"),send("continuity"),
      programs?send("programs"):[],programs?send("software"):undefined,
      mode==="desktop"?send("windowRoutes"):[],mode==="sync"?send("syncStatus"):undefined,
      mode==="practice"?send("practice"):undefined
    ]);
    if(serial===ticket.current)setSnapshot({
      safe:!!recovery.safeStart,persistence:!!c.persistence,scheduler:!!c.scheduler,paused:!!c.paused,
      learn:!!status.learn,resources:status.resources??[],write:!!c.handoff?.write,inputs:c.handoff?.inputs??[],
      programs:actions,apps:software?.apps??[],routes,practice,sync
    });
  },[send,mode]);
  const refresh=useCallback(()=>{
    const serial=++ticket.current;
    setError("");setNotice("");setPending(true);
    void load(serial).catch(e=>{if(serial===ticket.current)setError(describe(e))})
      .finally(()=>{if(serial===ticket.current)setPending(false)});
  },[load]);
  useEffect(()=>{
    setSnapshot(undefined);setResult(undefined);refresh();
    return ()=>{ticket.current++};
  },[refresh]);
  const locked=pending||busy||!!approval;
  const run:Run=async(op,args={},done)=>{
    if(locked)return;
    const serial=++ticket.current;
    setPending(true);setNotice("");setError("");setResult(undefined);
    let completed=false;
    try{
      const r=await send(op,args);
      if(serial!==ticket.current)return;
      if(r?.canceled){setNotice("已取消。");return}
      done?.(r);
      completed=true;
      const replaces=["grantSession","revokeSession","enableContinuity"].includes(op);
      if(replaces){setSnapshot(undefined);reset(n=>n+1)}
      if(resultNames[op]&&r)setResult({op,data:r});
      setNotice(r?.stopped?"已停止，已完成的步骤仍然有效。":op==="desktopTransfer"?"已核对，请保存示范。":
        op==="showWork"?"已保存第 "+r.count+" 例。":op==="windowList"?"已读取 "+r.length+" 个窗口。":
        op==="saveWindowRoute"?"已保存，可在下方重新绑定窗口。":op==="grantSession"?"本次授权已生效。":"操作已完成。");
      if(!["windowList","windowGrant","windowInspect","windowRevoke","desktopTransfer","probeProgram","practiceInfo","tryPractice","windowSequence","runWindowRoute"].includes(op))await load(serial);
    }catch(e){
      if(!completed&&op==="syncNow"&&serial===ticket.current)await load(serial).catch(()=>{});
      if(serial===ticket.current){
        setError((completed?"操作已完成，刷新状态时出现问题。":"")+describe(e));
        if(!completed)setNotice("");
      }
    }finally{if(serial===ticket.current)setPending(false)}
  };
  const [title,sub,icon]=headings[mode];
  const Page={programs:Programs,desktop:Desktop,practice:Practice,sync:Sync}[mode];
  return <main className="desk36 connect-studio" data-studio="connect" data-connect-studio={mode}>
    <div className="cs-scroll">
      <div className="cs-shell">
        <header className="cs-head">
          <button data-return-platform onClick={onClose} disabled={locked}><span aria-hidden>←</span> 返回平台</button>
          <strong>本机协作</strong><span data-bean-anchor=""/>
          <button onClick={refresh} disabled={locked}><Mark name="refresh" n={16}/>刷新</button>
          {window.dongBeanEngine?.dispatch&&<button className="cs-stop" title="Ctrl + Shift + X" onClick={()=>void stop().catch(e=>setError(describe(e)))}><Icon id="stop" n={17}/>停止并撤权</button>}
        </header>
        <div className="cs-title"><span><Icon id={icon} n={29}/></span><div><h1>{title}</h1><p>{sub}</p></div></div>
        {(error||notice||locked)&&<div className={"cs-toast"+(error?" cs-error":"")} role={error?"alert":"status"}>
          <span>{error||(locked?"正在核对本机状态…":notice)}</span>
          {result&&<button onClick={()=>output.current?.scrollIntoView({block:"start"})}>查看结果 ↓</button>}
        </div>}
        {d&&<fieldset disabled={locked} className="cs-layout" key={mode+version}>
          <aside>
            {mode!=="practice"?<Session d={d} run={run} mode={mode}/>:<section className="cs-session">
              <h2><Icon id="lock" n={17}/>本机状态</h2>
              <p>{d.persistence?"加密档案已启用。":"当前为临时会话，关闭后可能丢失示范。"}</p>
              <p>习惯学习{d.learn?"已开启":"未开启"} · {d.paused?"调度已暂停":d.scheduler?"自动调度":"手动调度"}</p>
              <Resume d={d} run={run}/>
              {!d.persistence&&!d.safe&&<button onClick={()=>run("enableContinuity")}>核对并启用加密档案</button>}
            </section>}
            <small>临时授权只对本次会话有效。按 Ctrl + Shift + X 可紧急停止并撤权。</small>
          </aside>
          <div className="cs-content">
            {result&&<div ref={output} className="cs-result"><Output result={result} clear={()=>{setResult(undefined);setNotice("")}}/></div>}
            <Page d={d} run={run}/>
          </div>
        </fieldset>}
      </div>
    </div>
    {approval}
  </main>;
}
