import {TaskWebView} from "./TaskWebView";
import {useEffect, useMemo, useRef, useState, type PointerEvent as PenEvent} from "react";
import {type Cell,type Board} from "../lib/living";
import {err22} from "../lib/livingRun";
import {siteUrl} from "../lib/workflows";
import {importCsv22,recordsCsv22} from "../lib/records22";
import {emptyTrack,type Track} from "../lib/projectTrack";
import {drawStudio,initialAngles,parseStudio,studioExample} from "../lib/labStudio";
import {Terminal22,Chart22} from "../components/Data22";
import {Records22} from "../components/Records22";
import {Life22} from "../components/Life22";
import {DevBench22} from "../components/DevBench22";
import {ProjectTrack} from "../components/ProjectTrack";
import {LabBench} from "../components/LabBench";
import {LabPlay} from "../components/LabPlay";
import {MediaPlayer} from "../components/MediaPlayer";
import {VideoStation,type VideoEntry} from "./VideoStation";
import "./tools36.css";

type Props={
  cell:Cell;value:string;edit:(s:string)=>void;emit:(name:string,text:string)=>void;
  notice:(s:string)=>void;send:(op:string,args?:Record<string,unknown>)=>Promise<any>;
  input:string;active:boolean;board?:Board;privateMode?:boolean;video?:VideoEntry;
};

function ToolBody(p:Props){
  const {cell,value,edit,emit,input,active,notice,privateMode=true,board}=p;
  switch(cell.kind){
    case "terminal":return <Terminal22 b={board} {...{value,edit,input,emit}}/>;
    case "dev":return <DevBench22 onChange={edit} {...{value,input,emit}}/>;
    case "life":return <Calendar {...p} privateMode={privateMode}/>;
    case "records":return <Records22 onChange={edit} {...{value,input,emit}} goal={board?.design.goal||cell.title}
      ask={async text=>{const result=await p.send("ask",{text,private:true});return result.response}}/>;
    case "record":return <Trials {...p}/>;
    case "board":return <Studio {...p}/>;
    case "data":return <Table {...p}/>;
    case "web":return <Website address={value||cell.url||""} save={edit} {...{notice,privateMode,active}}/>;
    case "player":return p.video?<VideoStation entry={p.video} active={active} local={playing=><Player {...p} active={playing}/>}/>:<Player {...p}/>;
    case "game":return <Game {...p}/>;
    default:return null;
  }
}

export function Tools36(p:Props){
  return <div className={"dbTools36 dbTools36-"+p.cell.kind} key={p.cell.id}>
    <ToolBody {...p}/>
  </div>;
}

function Player({emit,active,value,edit}:Props){
  const [context,share]=useState("");
  return <>
    <MediaPlayer onContext={share} active={active} bookmark={value} mark={edit}/>
    {context&&!context.includes("尚未选择文件")&&<button className="t36-link" onClick={()=>emit("播放位置",context)}>共享当前播放位置与字幕</button>}
  </>;
}

function Game({emit,value,edit,active}:Props){
  const [context,share]=useState("");
  return <>
    <LabPlay onContext={share} {...{value,edit,active}}/>
    <button className="t36-link" disabled={!context} onClick={()=>emit("四子连珠复盘",context)}>共享棋局与建议</button>
  </>;
}

function Calendar(p:Props & {privateMode:boolean}){
  const [address,open]=useState("");
  if(address)return <>
    <button className="t36-link" onClick={()=>open("")}>‹ 日程</button>
    <Website address={address} active={p.active} notice={p.notice} privateMode={true}/>
  </>;
  return <Life22 active={p.active} value={p.value} onChange={p.edit} privateMode={p.privateMode}
    notice={p.notice} openSite={(_,url)=>open(url)}/>;
}

type Guest=HTMLElement & {setAudioMuted:(muted:boolean)=>void;goBack:()=>void;reload:()=>void;getURL:()=>string;canGoBack:()=>boolean};
function Website({address,save,active,notice}:{
  address:string;save?:(url:string)=>void;active:boolean;notice:(s:string)=>void;privateMode:boolean;
}){
  const [url,enter]=useState(address);
  const [target,open]=useState("");
  const [status,report]=useState("");
  const ref=useRef<HTMLElement>(null);
  useEffect(()=>{
    const el=ref.current as Guest|null;
    if(!el||!target)return;
    const mute=()=>{try{el.setAudioMuted(!active)}catch{/* not attached yet */}};
    mute();
    el.addEventListener("dom-ready",mute);
    return ()=>el.removeEventListener("dom-ready",mute);
  },[target,active]);
  useEffect(()=>{
    const el=ref.current as Guest|null;
    if(!el||!target)return;
    const update=()=>{
      try{
        const current=new URL(el.getURL());
        report(current.origin);
      }catch{report("正在载入")}
    };
    const fail=(e:Event)=>{
      const info=e as Event&{isMainFrame?:boolean;errorCode?:number};
      if(info.isMainFrame!==false&&info.errorCode!==-3)report("载入失败，请检查地址和网络");
    };
    const timer=window.setTimeout(()=>report(last=>last||"尚未载入，请检查地址或访问权限"),15000);
    el.addEventListener("did-navigate",update);
    el.addEventListener("did-fail-load",fail);
    return ()=>{clearTimeout(timer);el.removeEventListener("did-navigate",update);el.removeEventListener("did-fail-load",fail)};
  },[target]);
  function visit(){
    if(!window.dongBeanEngine)return notice("请在咚豆桌面版打开隔离网页");
    const raw=url.trim(), next=siteUrl(raw.includes(":")?raw:"https://"+raw);
    if(!next||!next.startsWith("https:"))return notice("请使用不含账号、密码或密钥的公开 HTTPS 地址");
    const host=new URL(next).hostname.toLowerCase().replace(/\.$/,"");
    if(!host.includes(".")||/^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[78]\d|9\d|1[01]\d|12[0-7]))\./.test(host)||/\.(?:local|localhost|internal|lan)$/.test(host))
      return notice("请使用公开站点地址");
    if(target===next){try{(ref.current as Guest)?.reload()}catch{notice("网页正在启动")}return}
    report("");open(next);
  }
  return <section className="t36-web">
    <form className="lv-line" onSubmit={e=>{e.preventDefault();visit()}}>
      {target&&<button type="button" onClick={()=>{
        try{const guest=ref.current as Guest;if(guest.canGoBack())guest.goBack();else open("")}
        catch{open("")}
      }}>后退</button>}
      <input className="lv-grow" aria-label="网页地址" value={url} placeholder="https://…" maxLength={2048} onChange={e=>enter(e.target.value)}/>
      <button disabled={!url.trim()||!active}>打开</button>
      {target&&save&&<button type="button" title="保存最初打开的地址，恢复时仍需手动打开" onClick={()=>{save(target);notice("已固定打开地址")}}>固定</button>}
      {target&&<button type="button" onClick={()=>open("")}>关闭</button>}
    </form>
    {target?<><small role="status">{status||"正在载入"}</small>
      <TaskWebView key={target} ref={ref} src={target} visible={active}/>
    </>:<small>仅在打开后联网，外部网页无法调用咚豆引擎。</small>}
  </section>;
}

function Trials({edit,emit,value,input,notice}:Props){
  const [lab,toggle]=useState(false);
  const [summary,setSummary]=useState("");
  const track:Track|null=useMemo(()=>{
    if(!value)return emptyTrack();
    try{
      const parsed=JSON.parse(value);
      return parsed?.draft&&Array.isArray(parsed.trials)?parsed:null;
    }catch{return null}
  },[value]);
  if(!track)return <div role="alert">实验记录格式错误。<button onClick={()=>emit("实验备份.txt",value)}>共享原文</button></div>;
  function save(t:Track){
    const packed=JSON.stringify(t);
    if(packed.length>240000)return notice("记录已满，请先导出并整理");
    edit(packed);
  }
  function append(text:string){
    if(!track)return;
    const observed=[track.draft.observed,text].filter(Boolean).join("\n");
    if(observed.length>1600)return notice("实测结果限 1600 字，请先提取摘要");
    save({...track,draft:{...track.draft,observed}});
    toggle(false);
  }
  return <>
    <div className="lv-line">
      <button aria-pressed={!lab} onClick={()=>toggle(false)}>实验记录</button>
      <button aria-pressed={lab} onClick={()=>toggle(true)}>物理与拟合</button>
      {lab?<button disabled={!summary} onClick={()=>append(summary)}>填入实测结果</button>:<>
        {input&&<button onClick={()=>append(input)}>加入共享内容</button>}
        <button disabled={!track.trials.length} onClick={()=>emit("实验记录.json",value)}>共享记录</button>
      </>}
    </div>
    <div hidden={!lab}>{lab&&<LabBench onContext={setSummary}/>}</div>
    {!lab&&<ProjectTrack value={track} onChange={save}/>}
  </>;
}

function Table({value,edit,emit,input,notice}:Props){
  const filePicker=useRef<HTMLInputElement>(null);
  const [page,go]=useState(0);
  const [raw,switchRaw]=useState(false);
  const [error,rows]=useMemo<[string,string[][]]>(()=>{
    if(!value.trim())return ["",[]];
    try{return ["",importCsv22(value)]}catch(e){return [err22(e),[]]}
  },[value]);
  const last=Math.max(0,Math.ceil((rows.length-1)/15)-1);
  const index=Math.min(page,last);
  const start=1+index*15;
  function update(next:string[][]){
    const text=next.map(row=>row.map(v=>/[,"\r\n\t]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v).join(",")).join("\n");
    if(text.length>200000)return notice("表格已达到 20 万字上限");
    edit(text);
  }
  function replace(text:string){
    if(text.length>200000)return notice("请先将数据缩减到 20 万字以内");
    if(!value.trim()||confirm("替换现有数据？")){edit(text);go(0);switchRaw(false)}
  }
  async function importFile(file?:File){
    if(!file)return;
    if(!/\.(csv|tsv|txt)$/i.test(file.name)||file.size>600000)return notice("请选择 600 KB 内的 CSV、TSV 或文本文件");
    try{
      const content=await file.text();
      if(content.includes("\0"))throw Error("请导入 UTF-8 文本");
      replace(content);
    }catch(e){notice(err22(e))}
  }
  return <div onDragOver={e=>e.preventDefault()} onDrop={e=>{
    const f=e.dataTransfer.files[0];if(!f)return;
    e.preventDefault();e.stopPropagation();void importFile(f);
  }}>
    <div className="lv-line">
      <input ref={filePicker} type="file" accept=".csv,.tsv,.txt" hidden onChange={e=>{void importFile(e.target.files?.[0]);e.target.value=""}}/>
      <button onClick={()=>filePicker.current?.click()}>打开 CSV</button>
      <button onClick={()=>replace("项目,数值\nA,0")}>新建表格</button>
      {input&&<button onClick={()=>replace(input)}>导入共享数据</button>}
      {rows.length>0&&<button onClick={()=>switchRaw(!raw)}>{raw?"编辑表格":"编辑源码"}</button>}
      <button disabled={!value.trim()} onClick={()=>{
        if(!rows.length)return emit("数据.txt",value);
        const fields=rows[0].map(name=>({name,type:"text" as const}));
        emit("数据.csv",recordsCsv22({name:"数据",version:1,fields,rows:rows.slice(1)}));
      }}>共享数据</button>
    </div>
    {(raw||!rows.length)?<>
      <textarea className="t36-csv" value={value} maxLength={200000} aria-label="数据文本"
        placeholder={"粘贴 CSV 或制表符分隔的数据，首行填列名\n轮次,时间\n1,32\n2,25"} onChange={e=>{switchRaw(true);edit(e.target.value);go(0)}}/>
      {error&&<small role="status">{error}</small>}
    </>:<>
      <div className="t36-grid"><table><thead><tr>{rows[0].map((field,i)=><th key={i}>{field}</th>)}</tr></thead>
      <tbody>{rows.slice(start,start+15).map((row,i)=><tr key={start+i}>{row.map((cell,j)=>
        <td key={j}><input value={cell} aria-label={rows[0][j]+" 第 "+(start+i)+" 行"} onChange={e=>{
          const copy=rows.map(r=>r.slice());copy[start+i][j]=e.target.value;
          if(!copy[start+i].some(x=>x.trim()))return notice("不能保留空行，可在源码里删除整行");
          update(copy);
        }}/></td>)}</tr>)}</tbody></table></div>
      <div className="lv-line">
        <button disabled={!index} onClick={()=>go(index-1)}>上一页</button>
        <small>{index+1} / {last+1} · {rows.length-1} 行</small>
        <button disabled={index>=last} onClick={()=>go(index+1)}>下一页</button>
        <button disabled={rows.length>2500} onClick={()=>{
          update([...rows,rows[0].map((_,i)=>i?"":String(rows.length))]);go(Math.floor((rows.length-1)/15));
        }}>添加一行</button>
      </div>
    </>}
    {rows.length>0&&<Chart22 table={rows} value={value}/>}
  </div>;
}

// Preserve the visual portion of previous studio examples. This canvas only accepts geometric primitives.
const drawing=(raw:string)=>raw.split(/\r?\n/).filter(line=>!/^\s*(速度|旋律)\s/.test(line)).join("\n");
const blank="底色 #f5f3ea";
const tools=["画笔","线","圆","矩形","立方体","旋转"] as const;
type Tool=typeof tools[number];
function Studio({value,edit,emit,notice}:Props){
  const canvas=useRef<HTMLCanvasElement>(null);
  const source=useMemo(()=>drawing(value),[value]);
  const [color,tint]=useState("#ee8e53");
  const [tool,choose]=useState<Tool>("画笔");
  const [angles,view]=useState(initialAngles);
  const [preview,setPreview]=useState("");
  const [before,history]=useState<string[]>([]);
  const key=useRef<{x:number;y:number;angles:typeof initialAngles;id:number;path:number[][]}|null>(null);
  const render=useMemo(()=>parseStudio(preview||source||blank),[source,preview]);
  useEffect(()=>{
    if(canvas.current)drawStudio(canvas.current,render.score,angles);
  },[render,angles]);
  function set(text:string){
    const {error}=parseStudio(text);
    if(error)return notice(error);
    history(old=>[...old.slice(-11),source]);
    edit(text);
  }
  function xy(e:PenEvent<HTMLCanvasElement>){
    const box=e.currentTarget.getBoundingClientRect();
    return {x:Math.round(Math.max(0,Math.min(640,640*(e.clientX-box.left)/box.width))),
      y:Math.round(Math.max(0,Math.min(400,400*(e.clientY-box.top)/box.height)))};
  }
  function move(e:PenEvent<HTMLCanvasElement>,commit:boolean){
    const point=key.current;
    if(!point||point.id!==e.pointerId)return;
    const {x,y}=point, to=xy(e),dx=to.x-x,dy=to.y-y;
    if(tool==="画笔"){
      const path=point.path;
      const [x0,y0]=path.at(-1)!;
      if(commit||Math.hypot(to.x-x0,to.y-y0)>=5)path.push([to.x,to.y]);
      const base=(source||blank).trimEnd();
      const max=Math.min(128-base.split("\n").length,Math.floor((6000-base.length)/30));
      if(max<=0){if(commit)notice("画稿已满，请先共享或整理");key.current=null;setPreview("");return}
      if(path.length>Math.max(10,max*4))point.path=path.filter((_,index)=>!(index%2));
      const count=Math.min(path.length-1,max);
      if(count){
        const commands=Array.from({length:count},(_,i)=>{
          const index=(j:number)=>Math.round((path.length-1)*j/count);
          const [x1,y1]=path[index(i)],[x2,y2]=path[index(i+1)];
          return "线 "+[x1,y1,x2,y2,4,color].join(" ");
        });
        const next=[base,...commands].join("\n");
        if(commit)set(next);else setPreview(next);
      }
    }
    else if(tool==="旋转")view({yaw:point.angles.yaw+dx/67,pitch:point.angles.pitch+dy/67});
    else{
      const args=tool==="线"?[x,y,to.x,to.y,4]:tool==="矩形"?[x,y,dx,dy]:
        [x,y,Math.min(420,Math.round(Math.hypot(dx,dy))||30)];
      const next=(source||blank).trimEnd()+"\n"+tool+" "+args.join(" ")+" "+color;
      if(commit)set(next);else setPreview(next);
    }
    if(commit){key.current=null;setPreview("")}
  }
  return <>
    <div className="lv-line">
      {tools.map(t=><button key={t} aria-pressed={tool===t} onClick={()=>choose(t)}>{t}</button>)}
      <input type="color" aria-label="绘图颜色" value={color} onChange={e=>tint(e.target.value)}/>
      <button title="撤回添加的图形" disabled={!before.length}
        onClick={()=>{edit(before.at(-1)!); history(before.slice(0,-1))}}>撤回</button>
    </div>
    <canvas width={1280} height={800} className="t36-art" ref={canvas} tabIndex={0} aria-label="拖动画图，选旋转或用方向键转动立方体"
      onPointerDown={e=>{
        if(e.button!==0||key.current)return;
        e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);
        const start=xy(e);
        key.current={...start,angles,id:e.pointerId,path:[[start.x,start.y]]};
      }} onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)}
      onLostPointerCapture={()=>{key.current=null;setPreview("")}}
      onKeyDown={e=>{
        if(!e.key.startsWith("Arrow"))return;
        e.preventDefault();e.stopPropagation();
        view({yaw:angles.yaw+(e.key==="ArrowRight" ? 0.1 : e.key==="ArrowLeft" ? -0.1 : 0),
          pitch:angles.pitch+(e.key==="ArrowDown" ? 0.1 : e.key==="ArrowUp" ? -0.1 : 0)});
      }}/>
    <small role="status">{render.error||"拖动画图，按方向键转动立方体。可在下方直接编辑图形。"}</small>
    <div className="lv-line">
      <button onClick={()=>set(blank)}>空白画布</button>
      <button onClick={()=>set(drawing(studioExample))}>山湖示例</button>
      <button disabled={!!render.error||!source} onClick={()=>emit("图形指令.txt",source)}>共享画稿</button>
    </div>
    <details><summary>图形指令</summary>
      <textarea className="t36-csv" value={source} aria-label="图形指令" maxLength={6000} onChange={e=>edit(e.target.value)}/>
      <small>640 × 400，最多 128 行。示例　立方体 320 200 80 #137860</small>
    </details>
  </>;
}
