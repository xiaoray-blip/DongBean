import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {useBus36,type Send36} from "../space/bus36";
import {localApps} from "../lib/workflows";
import {presets22} from "../lib/forge22presets";
import type {ToolFile22} from "../lib/forge22";
import type {Board} from "../lib/living";
import "./studioAdmin.css";
import "./polishStudio.css";

type Mode="tools"|"archives";
type Row={id:string;name:string};
type Studio={boards:(Row&{cells:string[]})[];skills:(Row&{tests:number})[];resources:Row[];learn:boolean};
type App=Row&{enabled:boolean;version:number;versions:number;tests:number;localOnly?:boolean;stateful:boolean};
type Shelf={apps:App[];drafts:Row[];policy:{enabled:boolean;remaining:number}};
type Report={id?:string;software:string;version:number;at:number;rounds:number;passed?:number;status?:string;issue?:string;trace:{advice?:unknown}[];probes?:number;checks?:number};
type Native=Row&{revision:number;passed:number;at:number;sha256:string;folder:string;open?:boolean;matchingSoftware:boolean;matchingDirectory:boolean;parts:(Row&{hash:string;version:number})[]};
type Data={studio:Studio;shelf?:Shelf;repairs?:{installed:Report[];pending:Report[]};native?:{compiler:{available:boolean};releases:Native[]}};
type Prompt={title:string;body:string;apply:()=>void};
type Command="share"|"review"|"bind"|"loadTool"|"rollbackTool"|"design"|"softwareInfo"|"acceptDraft"|"discardDraft"|"enableSoftware"|
  "disableSoftware"|"rollbackSoftware"|"removeSoftware"|"softwarePolicy"|"forgetRepairs"|"nativeForget"|"nativeClose"|
  "saveLocal"|"resumeLocal"|"undo"|"redo"|"template"|"loadTemplate"|"revision"|"board"|"preference"|"rate"|"settings";
type Run=(key:Command,args:Record<string,unknown>,success?:string,after?:(result:any)=>void)=>void;
type Controls={run:Run;confirm:(prompt:Prompt)=>void};
const pages={
  tools:[["tool","脚本工具","验证后可加入空间或分享。"],["app","个人软件","管理版本和待审核草稿。"],
    ["repair","修复记录","查看候选版本和安装报告。"],["native","程序交付","核对版本、来源和交付目录。"]],
  archives:[["save","本机快照","保存当前环境，或恢复上一次快照。"],["layout","布局与模板","切换版本，或从模板创建空间。"],
    ["adjust","使用偏好","设置默认布局和应用推荐。"]]
};
const glyphs:Record<string,string>={
  back:"M20 12H4m6 6-6-6 6-6",app:"M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",tool:"m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  repair:"M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m1 4 2 2 4-5",native:"M3 4h18v13H3zM8 21h8m-4-4v4M8 9l3 2-3 2m5 0h3",
  save:"M3 4h18v5H3zm2 5v11h14V9m-9 4h4",layout:"M3 4h18v16H3zM11 4v16m0-8h10",adjust:"M3 8h3m4 0h11M3 16h11m4 0h3M6 6h4v4H6zm8 8h4v4h-4z",
  stop:"M5 5h14v14H5z",refresh:"M20 5v5h-5m5 0a8.3 8.3 0 1 0-.7 6",copy:"M8 8h12v13H8zM4 16V3h11",
  close:"m6 6 12 12M6 18 18 6",warn:"M12 3 2 21h20zM12 10v4m0 3v.25",plus:"M4 12h16M12 4v16",check:"m4 12 5 5L20 6"
};
function Icon({name}:{name:string}){
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]}/></svg>;
}
const date=(stamp:number)=>new Date(stamp).toLocaleString("zh-CN",{year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
function Block({title,tag,children}:{title:string;tag?:string;children:ReactNode}){
  return <section className="sa-card"><div className="sa-heading"><h2>{title}</h2>{tag&&<span className="sa-chip">{tag}</span>}</div>{children}</section>;
}
function Choose({options,id,select,label}:{options:Row[];id:string;select:(id:string)=>void;label:string}){
  return <label className="sa-label">{label}<select value={id} onChange={e=>select(e.target.value)}>
    {!id&&<option value="">请选择</option>}{options.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
}
function Review({value,close}:{value:Prompt;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=ref.current!;node.showModal();return ()=>node.close()},[]);
  return <dialog className="sa-confirm" ref={ref} aria-labelledby="sa-title" onCancel={e=>{e.preventDefault();close()}}>
    <div className="sa-heading"><Icon name="warn"/><h2 id="sa-title">{value.title}</h2></div><p>{value.body}</p>
    <div className="sa-row"><button onClick={close}>取消</button><button className="sa-main" onClick={()=>{close();value.apply()}}>确认继续</button></div></dialog>;
}
function JsonText({text,title}:{text:string;title:string}){
  const [message,notice]=useState("");
  return <div className="sa-code"><textarea readOnly aria-label={title} value={text} rows={7} onFocus={e=>e.target.select()}/>
    <div className="sa-row"><button onClick={async()=>{
      try{await navigator.clipboard.writeText(text);notice("已复制到剪贴板。")}catch{notice("请点击上方文本，按 Ctrl + C 复制。")}
    }}><Icon name="copy"/>复制{title}</button><small role="status">{message}</small></div></div>;
}

function Scripts({studio,run,confirm}:Controls&{studio:Studio}){
  const [choice,pick]=useState(""),[target,place]=useState(""),[definition,setDefinition]=useState<ToolFile22>();
  const [source,show]=useState(""),[custom,type]=useState(""),[preset,setPreset]=useState("");
  const example=presets22[preset],json=example?JSON.stringify({format:"dongbean.tool/1",tool:example},null,2):custom;
  const selected=studio.skills.find(s=>s.id===choice)??studio.skills[0],skill=selected?.id;
  const boards=studio.boards.filter(b=>b.cells.includes("forge")),dest=boards.find(b=>b.id===target)??boards[0];
  function reset(){setDefinition(undefined);show("")}
  return <>
    {selected&&<Block title="空间中的工具" tag={studio.skills.length+" 件"}>
        <Choose label="已验证工具" options={studio.skills} id={skill} select={id=>{pick(id);reset()}}/>
        <details className="st-more" key={skill}><summary>定义、分享与历史版本</summary>
        <div className="sa-row"><button onClick={()=>run("review",{skill},"",setDefinition)}>查看定义 · {selected.tests} 项样例</button>
          <button onClick={()=>run("share",{skill},"",out=>show(out.json))}>生成分享文本</button>
          {!!definition?.versions.length&&<button onClick={()=>confirm({title:"回退工具版本",body:"将重新检验《"+selected.name+"》的上一版。通过后需要你确认安装。",apply:()=>run("rollbackTool",{skill},"已恢复工具版本。",reset)})}>回退一版</button>}</div>
        {definition&&<details open><summary>{definition.tool.name} · {definition.versions.length} 个历史版本</summary>
          <p>{definition.tool.description}</p><pre>{definition.tool.code}</pre>
          {definition.tool.tests.map((t,i)=><p key={i}>样例 {i+1}　{t.input} → {t.expected}</p>)}</details>}
        {source&&<><p>包含代码、字段默认值和验收样例。分享前请检查其中的个人信息。</p><JsonText key={source} text={source} title="工具定义"/></>}
        </details>
        {dest?<Choose label="目标空间" options={boards} id={dest.id} select={place}/>:<p>还没有带「创造工具」组件的空间。</p>}
        <div className="sa-row">{dest&&<button className="sa-main" onClick={()=>confirm({title:"将工具加入空间",body:"用《"+selected.name+"》替换「"+dest.name+"」的首个工具组件内容，原组件里未保存的修改会丢失。",apply:()=>run("bind",{skill,board:dest.id},"工具已加入「"+dest.name+"」。")})}>加入所选空间</button>}
          <button onClick={()=>run("design",{text:"创建一个实用工具"},"已创建工具空间。",out=>place(out.board))}><Icon name="plus"/>新建工具空间</button></div>
    </Block>}
    <Block title={selected?"添加工具":"选择第一个工具"}>
      <div className="st-presets">{Object.entries(presets22).map(([key,tool])=>
        <button key={key} aria-pressed={preset===key} onClick={()=>setPreset(key)}>{tool.name}</button>)}</div>
      {example&&<><p>{example.description}</p><div className="sa-row"><button className="sa-main" onClick={()=>run("loadTool",{json},"工具已通过验证并安装。",()=>{pick("");reset();setPreset("")})}>核对并检验</button>
        <small>{example.tests.length} 项验收样例 · 安装前会再次确认</small></div></>}
      <details className="st-more"><summary>{example?"查看或编辑工具定义":"粘贴工具定义"}</summary>
        {example&&<div className="sa-row"><button onClick={()=>{const edit=()=>{type(json);setPreset("")};if(custom.trim()&&custom!==json)confirm({title:"替换编辑内容",body:"会用当前工具定义替换此前粘贴的文本。",apply:edit});else edit()}}>复制到编辑区</button>
          <button onClick={()=>setPreset("")}>改用粘贴文本</button></div>}
        <textarea aria-label="工具定义" placeholder="粘贴工具 JSON 文本" value={json} readOnly={!!example} rows={5} onChange={e=>type(e.target.value)}/>
        {!example&&<div className="sa-row"><button className="sa-main" disabled={!json.trim()||json.length>100000} onClick={()=>run("loadTool",{json},"工具已通过验证并安装。",()=>{pick("");reset();type("")})}>检验并导入</button>
          <small>{json.length.toLocaleString()} / 100,000 字符</small></div>}
      </details>
    </Block>
  </>;
}
function Software({shelf,run,confirm}:Controls&{shelf:Shelf}){
  const [choice,pick]=useState(""),[detail,show]=useState<{id:string;app:unknown;history:number[]}>();
  const selected=shelf.apps.find(a=>a.id===choice)??shelf.apps[0],id=selected?.id;
  function change(key:"disableSoftware"|"removeSoftware"|"rollbackSoftware"){
    const [title,body]={disableSoftware:["停用软件","将停用当前版本并清理关联的待处理改进。要再次使用需重新验证。"],
      removeSoftware:["移除软件","将移除本机安装、历史版本及待处理的改进。此操作不能用空间撤销恢复。"],
      rollbackSoftware:["回退软件","将重新验证上一版本。通过后需要你确认替换当前版本。"]}[key];
    confirm({title,body:"《"+selected.name+"》 · "+body,apply:()=>run(key,{id},"已更新个人软件。",()=>show(undefined))});
  }
  return <>
    <Block title="已安装软件" tag={shelf.apps.length+" 件"}>
      {selected?<><Choose label="选择软件" options={shelf.apps} id={id} select={value=>{pick(value);show(undefined)}}/>
        <div className="sa-row"><span className="sa-chip">{selected.enabled?"使用中":"已停用"}</span>
          <span>v{selected.version}　{selected.tests} 项验收　{selected.versions} 个历史版本</span></div>
        <p>{selected.stateful?"保留上次运行状态":"每次独立运行"}{selected.localOnly?" · 仅本机":""}</p>
        <div className="sa-row"><button onClick={()=>run("softwareInfo",{id},"",show)}>版本详情</button>
          {selected.enabled?<button onClick={()=>change("disableSoftware")}>停用</button>:<button className="sa-main" onClick={()=>run("enableSoftware",{id},"已复验并启用。")}>复验并启用</button>}
          </div>
        {detail?.id===id&&<details open><summary>定义与验收记录{detail.history.length?" · 历史版本 "+detail.history.join("、"):""}</summary><pre>{JSON.stringify(detail.app,null,2)}</pre></details>}
        <details className="st-more" key={id}><summary>{selected.versions?"回退或移除软件":"移除软件"}</summary><div className="sa-row">
          {!!selected.versions&&<button onClick={()=>change("rollbackSoftware")}>回退一版</button>}
          <button className="sa-danger" onClick={()=>change("removeSoftware")}>移除软件</button></div></details>
      </>:<p>还没有安装个人软件。在工具工坊完成验收后，可以在这里管理版本。</p>}
    </Block>
    <Block title="自动草稿" tag={shelf.drafts.length+" 件"}>
      <p>{shelf.policy?.enabled?"本机草拟权限剩余 "+shelf.policy.remaining+" 次。":"可以允许本机模型根据重复操作起草一件工具。草稿需要单独审核。"}</p>
      <div className="sa-row"><button onClick={()=>run("softwarePolicy",{enabled:!shelf.policy?.enabled},"草稿权限已更新。")}>{shelf.policy?.enabled?"关闭自动草拟":"允许草拟一次"}</button></div>
      {shelf.drafts.map(d=><div className="sa-line" key={d.id}><b>{d.name}</b><div className="sa-row">
        <button onClick={()=>run("acceptDraft",{id:d.id},"草稿已审核安装。")}>审核安装</button>
        <button className="sa-danger" onClick={()=>confirm({title:"放弃草稿",body:"《"+d.name+"》将被移除，无法恢复。",apply:()=>run("discardDraft",{id:d.id},"已放弃草稿。")})}>放弃</button></div></div>)}
    </Block>
  </>;
}

const phases:Record<string,string>={ready:"等待审核",failed:"未通过",queued:"排队中",stale:"版本已变化",interrupted:"已中断",running:"修复中"};
function Reports({data,confirm,run}:Controls&{data:Data}){
  const [selected,choose]=useState("");
  const rows=data.repairs!,all=[...rows.pending,...rows.installed];
  const names=Array.from(new Set(all.map(r=>r.software))).map(id=>({id,name:data.shelf?.apps.find(a=>a.id===id)?.name??"已移除软件 · "+id.slice(0,6)}));
  const id=names.some(x=>x.id===selected)?selected:"";
  const pending=rows.pending.filter(r=>!id||r.software===id),installed=rows.installed.filter(r=>!id||r.software===id);
  function entry(r:Report,i:number){
    return <article className="sa-report" key={r.id??r.software+"-"+i}>
      <div className="sa-heading"><b>{names.find(x=>x.id===r.software)?.name} · v{r.version}</b><small>{date(r.at)}</small></div>
      <p>{r.status?(phases[r.status]||r.status):"已安装"} · {r.rounds} 轮{r.passed!==undefined?" · 通过 "+r.passed+" 项":""} · {r.probes??r.checks??0} 项探测</p>
      {r.issue&&<p>{r.issue}</p>}{!!r.trace?.length&&<details><summary>查看修复过程</summary><pre>{JSON.stringify(r.trace,null,2)}</pre></details>}
    </article>;
  }
  return <Block title="修复报告" tag={all.length+" 条"}>
    {!!all.length&&<Choose label="查看范围" options={[{id:"all",name:"全部软件"},...names]} id={id||"all"} select={value=>choose(value==="all"?"":value)}/>}
    {!all.length&&<p>暂无修复记录。软件提交过改进或完成诊断后，报告会出现在这里。</p>}
    {pending.length>0&&<><h3>待处理 · {pending.length}</h3>{pending.map(entry)}</>}
    {installed.length>0&&<><h3>已安装 · {installed.length}</h3>{installed.map(entry)}
      <div className="sa-row"><button className="sa-danger" onClick={()=>confirm({title:"清除已安装的修复记录",body:"将永久清除"+(id?"《"+names.find(x=>x.id===id)?.name+"》":"全部软件")+"的 "+installed.length+" 条安装报告。保留已安装版本和待处理的改进。",
        apply:()=>run("forgetRepairs",id?{id}:{},"已清除所选范围的修复记录。",()=>choose(""))})}>清除{id?"所选软件":"全部软件"}的安装报告</button></div></>}
  </Block>;
}
// A delivery may combine several tools. Run their verified source definitions
// in release order through the normal approval flow without executing an EXE.
type RunnerProps={release:Native;send:Send36;task:(work:()=>Promise<void>)=>void};
export function ReleaseRunner({release,send,task}:RunnerProps){
  const [input,edit]=useState(""),[result,show]=useState<string>();
  const active=useRef(false);
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[]);
  const parts=release.parts;
  if(!release.matchingSoftware||!parts?.length||parts.length>6)
    return <p>来源工具已变更或不可用，请在工坊核对后重新生成。</p>;
  const apply=()=>task(async()=>{
    show(undefined);
    let text=input;
    for(const part of parts){
      if(!active.current)return;
      const current=await send("nativeStatus");
      if(!active.current)return;
      const fresh:Native|undefined=current?.releases?.find((row:Native)=>row.id===release.id);
      if(!fresh?.matchingSoftware||fresh.parts?.length!==parts.length||
        parts.some((p,i)=>p.id!==fresh.parts[i]?.id||p.hash!==fresh.parts[i]?.hash))
        throw Error("来源工具已变更，请刷新后再试。");
      const out=await send("useSoftware",{id:part.id,text,keep:false});
      if(typeof out?.text!=="string")throw Error("未完成运行。");
      text=out.text;
    }
    if(active.current)show(text);
  });
  return <details className="st-more">
    <summary>在这里使用</summary>
    {parts.length>1&&<p>{parts.map(p=>p.name).join(" → ")} · 每一步由你确认</p>}
    <label className="sa-label">输入内容<textarea rows={3} maxLength={4000} value={input}
      onChange={e=>{edit(e.target.value);show(undefined)}}/></label>
    <button type="button" className="sa-main r36primary" onClick={apply}>在咚豆内运行</button>
    {result!==undefined&&<div role="status"><small>运行结果</small><pre>{result||"结果为空"}</pre></div>}
  </details>;
}
function Releases({native,confirm,run,send,task}:Controls&Pick<RunnerProps,"send"|"task">&{native:NonNullable<Data["native"]>}){
  return <Block title="本机交付" tag={native.compiler?.available?"编译环境就绪":"编译环境未就绪"}>
    {!native.releases.length&&<p>还没有独立程序的交付记录。</p>}
    {native.releases.map(row=><article key={row.id} className="sa-report">
      <div className="sa-heading"><b>{row.name} · v{row.revision}</b><small>{date(row.at)}</small></div>
      <p>已通过 {row.passed} 项验证 · {row.matchingSoftware?"来源一致":"来源已变更"} · {row.matchingDirectory?"目录一致":"目录已变更"}</p>
      <details><summary>交付目录与文件校验值</summary><pre>{row.folder}{"\nSHA-256  "}{row.sha256}</pre></details>
      <ReleaseRunner release={row} send={send} task={task}/>
      <div className="sa-row">
        {row.open&&<button onClick={()=>confirm({title:"关闭独立程序",body:"将关闭《"+row.name+"》。未保存的内容会丢失，请先保存。",apply:()=>run("nativeClose",{id:row.id},"程序已关闭。")})}>关闭程序</button>}
        <button className="sa-danger" disabled={row.open} onClick={()=>confirm({title:"移除交付记录",body:"将移除《"+row.name+"》的本机交付记录。程序文件和来源工具仍会保留。",apply:()=>run("nativeForget",{id:row.id},"已移除交付记录。")})}>移除记录</button>
      </div>
    </article>)}
  </Block>;
}

function Snapshots({studio,confirm,run}:Controls&{studio:Studio}){
  return <>
    <Block title="保存与恢复" tag="本机加密">
      <div className="sa-counts">{[[studio.boards.length,"空间"],[studio.resources.length,"资料"],[studio.skills.length,"脚本工具"]].map(([n,title])=>
        <div key={title}><b>{n}</b><small>{title}</small></div>)}</div>
      <p>上方为当前环境的内容数量。快照保存在本机，新的快照会覆盖上一次保存。</p>
      <div className="sa-row">
        <button className="sa-main" onClick={()=>confirm({title:"保存本机快照",body:"将当前空间、资料和设置写入本机加密快照。如有旧快照，将直接覆盖且无法恢复。",apply:()=>run("saveLocal",{},"本机快照已保存。")})}><Icon name="save"/>保存当前快照</button>
        <button onClick={()=>confirm({title:"恢复上一次快照",body:"请先保存当前工作。恢复会替换当前环境，未保存的内容可能丢失，学习权限需重新授权。接下来可以核对快照范围。",apply:()=>run("resumeLocal",{},"已恢复本机快照。")})}>恢复本机快照</button></div>
    </Block>
    <details className="st-more st-card"><summary>撤销或重做最近变更</summary><p>限本次会话，最多四次。操作会结束当前试用和引导。</p>
      <div className="sa-row">{(["undo","redo"] as const).map((key,i)=>{
        const title=i?"重做变更":"撤销变更";
        return <button key={key} onClick={()=>confirm({title,body:"此操作作用于整个本机环境，可能同时改变空间、资料和偏好。请确认当前工作已保存。",
          apply:()=>run(key,{},i?"已重做一次变更。":"已撤销一次变更。")})}>{title}</button>;
      })}</div>
    </details>
  </>;
}
function Layouts({studio,run,confirm}:Controls&{studio:Studio}){
  const [choice,pick]=useState(""),[detail,view]=useState<Board>(),[steps,include]=useState(false);
  const [text,write]=useState(""),[accept,allow]=useState(false),[exported,show]=useState("");
  const dest=studio.boards.find(b=>b.id===choice)??studio.boards[0],board=dest?.id;
  function reset(){view(undefined);show("")}
  return <>
    <Block title="空间布局" tag={studio.boards.length+" 个空间"}>
      {dest?<><Choose options={studio.boards} id={board} select={id=>{pick(id);reset()}} label="选择空间"/>
        {detail?.id===board&&<div className="sa-map">
          {detail.design.cells.map(c=><span key={c.id} style={{gridColumn:"span "+Math.max(1,Math.min(c.size,12))}}>{c.title}</span>)}
        </div>}
        <div className="sa-row"><button onClick={()=>run("board",{board},"",view)}>查看当前布局</button>
          {[false,true].map(redo=>{
            const title=redo?"下一版":"上一版",history=detail?.id===board?(redo?detail.future:detail.past):undefined;
            return <button key={title} disabled={history?.length===0} onClick={()=>confirm({title:"切换至"+title+"布局",body:"将替换「"+dest.name+"」的当前布局，部分组件可能不再显示。请先保存正在编辑的内容。",
              apply:()=>run("revision",{board,redo},"已切换至"+title+"布局。",reset)})}>{title}{history?" · "+history.length:""}</button>;
          })}</div>
        <details className="st-more"><summary>生成布局模板</summary><p>包含布局、样式和组件尺寸。资料与组件内容留在原空间。</p>
        <label><input type="checkbox" checked={steps} onChange={e=>{include(e.target.checked);show("")}}/> 附上流程步骤</label>
        <div className="sa-row"><button className="sa-main" onClick={()=>run("template",{board,steps},"",result=>show(result.json))}>生成模板</button></div>
        {exported&&<JsonText key={exported} text={exported} title="布局模板"/>}
        </details>
      </>:<p>还没有可用空间。可以在下方导入已有模板。</p>}
    </Block>
    <Block title="从模板新建空间"><textarea aria-label="布局模板" placeholder="粘贴咚豆布局模板 JSON 文本" value={text} onChange={e=>write(e.target.value)} rows={5}/>
      <label><input type="checkbox" checked={accept} onChange={e=>allow(e.target.checked)}/> 保留模板包含的流程步骤</label>
      <div className="sa-row"><button className="sa-main" disabled={!text.trim()||text.length>32000} onClick={()=>run("loadTemplate",{json:text,steps:accept},"已按模板新建空间。",()=>{
        write("");allow(false);pick("");reset();
      })}><Icon name="plus"/>核对并新建</button><small>最多 32,000 字符 · {text.length}</small></div>
    </Block>
  </>;
}
function Preferences({studio,confirm,run}:Controls&{studio:Studio}){
  const [choice,set]=useState(""),[app,choose]=useState<string>(localApps[0].id);
  const options=[{name:"阅读时在右侧放笔记",id:"以后阅读文档在右侧放笔记"},{name:"编程时在右侧放数据表",id:"以后编程时在右侧放数据表"},{name:"恢复手动布局",id:"取消默认布局"}];
  return <>
    <Block title="默认布局"><p>选择以后设计空间时的排列习惯，原有空间保持不变。</p>
      <div className="sa-list">{options.map(opt=><button key={opt.id} aria-pressed={choice===opt.id} onClick={()=>set(opt.id)}><Icon name="layout"/>{opt.name}{choice===opt.id&&<Icon name="check"/>}</button>)}</div>
      <div className="sa-row"><button className="sa-main" disabled={!choice} onClick={()=>confirm({title:"替换布局偏好",body:"以后设计空间将使用「"+options.find(o=>o.id===choice)?.name+"」规则，覆盖此前的布局偏好。",apply:()=>run("preference",{text:choice},"已更新布局偏好。")})}>应用所选偏好</button></div>
    </Block>
    <Block title="应用推荐" tag={studio.learn?"习惯学习已开启":"习惯学习未开启"}>
      <p>反馈会影响本机后续的应用推荐。如果选错，可在本机快照页撤销最近一次变更。</p>
      <Choose options={localApps} id={app} select={choose} label="选择应用"/>
      <div className="sa-row">{studio.learn?<><button className="sa-main" onClick={()=>run("rate",{app,positive:true},"已收到优先推荐的反馈。")}>优先推荐</button>
        <button onClick={()=>run("rate",{app,positive:false},"已收到减少推荐的反馈。")}>减少推荐</button></>:
        <button onClick={()=>run("settings",{learn:true},"已开启本机习惯学习。")}>核对并开启习惯学习</button>}</div>
    </Block>
  </>;
}

export function StudioAdmin({mode,onClose}:{mode:Mode;onClose:()=>void}){
  const menu=pages[mode],title=mode==="tools"?"工具管理":"空间与快照";
  const [tab,change]=useState(0),[data,setData]=useState<Data>(),[message,notice]=useState(""),[problem,flag]=useState(false);
  const [pending,setBusy]=useState(false),[prompt,confirm]=useState<Prompt>(),[generation,reset]=useState(0);
  const {send,stop,busy,approval}=useBus36(notice);
  const connected=!!window.dongBeanEngine,disabled=busy||pending;
  const epoch=useRef(0),lock=useRef(false);
  const active=menu[tab]??menu[0];
  const fail=useCallback((error:unknown)=>{flag(true);notice(error instanceof Error?error.message:String(error))},[]);
  const reload=useCallback(async(id:number)=>{
    if(id!==epoch.current)return;
    const studio=await send("status");
    if(id!==epoch.current)return;
    const snapshot:Data={studio};
    if(mode==="tools"){
      snapshot.shelf=await send("software");if(id!==epoch.current)return;
      snapshot.repairs=await send("repairReport");if(id!==epoch.current)return;
      snapshot.native=await send("nativeStatus");
    }
    if(id===epoch.current)setData(snapshot);
  },[mode,send]);
  // Only the controls below choose a command. Text and pasted JSON are
  // forwarded as individual data fields, never spread into a request.
  const execute=useCallback(async(task?:()=>Promise<void>,force=false)=>{
    if(!connected||lock.current&&!force)return;
    const id=++epoch.current;lock.current=true;setBusy(true);notice("");flag(false);
    try{if(task)await task()}catch(error){if(id===epoch.current)fail(error)}
    try{await reload(id)}
    catch(error){if(id===epoch.current){setData(undefined);fail(error)}}
    finally{if(id===epoch.current){lock.current=false;setBusy(false)}}
  },[connected,fail,reload]);
  const run:Run=(key,args,success,after)=>void execute(async()=>{
    const id=epoch.current,result=await send(key,args);
    if(epoch.current!==id)return;
    if(key==="resumeLocal"&&!result)throw Error("这台电脑还没有可恢复的快照。");
    if(key==="saveLocal"&&!result?.saved)throw Error("未收到快照保存结果，请核对后再试。");
    if(result?.kind==="failed"||result?.applied===false)throw Error("本次检验没有通过，未应用变更。");
    if(key==="resumeLocal"||key==="undo"||key==="redo")reset(n=>n+1);
    after?.(result);
    if(success)notice(success);
  });
  useEffect(()=>{change(0);setData(undefined);void execute();return ()=>{epoch.current++;lock.current=false}},[execute]);
  const controls={run,confirm};
  return <div className="pf-studio-admin" data-studio="admin">
    <header className="sa-bar"><div className="sa-row"><button className="sa-text" disabled={disabled} onClick={onClose}><Icon name="back"/>返回</button><b>{title}</b></div>
      {connected&&<div className="sa-row"><span data-bean-anchor=""/><button disabled={disabled} onClick={()=>{reset(n=>n+1);void execute()}}><Icon name="refresh"/>{disabled?"处理中":"刷新"}</button>
        <button className="sa-danger" onClick={()=>void execute(async()=>{await stop();reset(n=>n+1)},true)}><Icon name="stop"/>停止并撤权</button></div>}
    </header>
    <div className="sa-frame">
      <nav aria-label={title}><div className="sa-brand"><span><Icon name={mode==="tools"?"app":"save"}/></span>{title}</div>
        {menu.map(([icon,label],index)=><button aria-current={tab===index?"page":undefined} key={icon} disabled={disabled} onClick={()=>{change(index);notice("")}}><Icon name={icon}/>{label}</button>)}
      </nav>
      <main className="sa-body">
        <div className="sa-intro"><h1>{active[1]}</h1><p>{active[2]}</p></div>
        {message&&<div role="status" className={"sa-banner"+(problem?" sa-error":"")}><Icon name={problem?"warn":"check"}/>{message}<button className="sa-text" onClick={()=>notice("")} aria-label="关闭提示"><Icon name="close"/></button></div>}
        {!connected?<Block title="需要本机引擎"><p>请在咚豆桌面端打开此页面。</p></Block>:
          !data?<p>{disabled?"正在读取本机状态…":"未能读取数据，请刷新重试。"}</p>:
          <fieldset key={generation} disabled={disabled} className="sa-content">
            {active[0]==="tool"&&<Scripts studio={data.studio} {...controls}/>}
            {active[0]==="app"&&data.shelf&&<Software shelf={data.shelf} {...controls}/>}
            {active[0]==="repair"&&data.repairs&&<Reports data={data} {...controls}/>}
            {active[0]==="native"&&data.native&&<Releases native={data.native} {...controls} send={send} task={execute}/>}
            {active[0]==="save"&&<Snapshots studio={data.studio} {...controls}/>}
            {active[0]==="layout"&&<Layouts studio={data.studio} {...controls}/>}
            {active[0]==="adjust"&&<Preferences studio={data.studio} {...controls}/>}
          </fieldset>}
      </main>
    </div>
    {prompt&&<Review value={prompt} close={()=>confirm(undefined)}/>}{approval}
  </div>;
}
