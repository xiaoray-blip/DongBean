import "./monitor.css";
import "./polishStudio.css";
import {lazy,Suspense,useEffect,useState,useRef} from "react";
import {insideApp,requestInside} from "../space/insideApps";
import {useBus36} from "../space/bus36";
import {Mark} from "./Valley";
import type {Route,WorkMode} from "./Portal";
import {capabilities39} from "../lib/capabilities39";
import {FeedbackActions} from "../components/FeedbackActions";
import {feedbackHost} from "../lib/unifiedFeedback";
const Lab=lazy(()=>import("./LabBench").then(m=>({default:m.LabBench})));
const Admin=lazy(()=>import("./StudioAdmin").then(m=>({default:m.StudioAdmin})));
const Manager=lazy(()=>import("../components/ModelManager").then(m=>({default:m.ModelManager})));
export function Workroom({mode,onClose,navigate}:{mode:WorkMode;onClose:()=>void;navigate:(r:Route)=>void}){
 if(mode==="lab"||mode==="projects")return <Suspense fallback="加载实验室…"><Lab mode={mode} onClose={onClose}/></Suspense>;
 if(mode==="tools"||mode==="archives")return <Suspense fallback="加载管理工具…"><Admin mode={mode} onClose={onClose}/></Suspense>;
 return <ModelStudio onClose={onClose} navigate={navigate}/>
}
function ModelStudio({onClose,navigate}:{onClose:()=>void;navigate:(r:Route)=>void}){
 const [monitor,showMonitor]=useState(false);
 if(monitor)return <Monitor onClose={()=>showMonitor(false)} navigate={navigate}/>;
 return <main className="db-model-studio" data-studio="models">
   <div className="db-model-inner">
    <header className="db-model-head">
      <button type="button" onClick={onClose}><Mark name="back" n={16}/>返回</button>
      <h1>模型管理</h1>
      <span data-bean-anchor=""/>
      {window.dongBeanEngine&&<button type="button" data-open-feedback="" onClick={()=>navigate({to:"growth"})}>反馈与学习</button>}
      <button type="button" data-open-monitor="" onClick={()=>showMonitor(true)}><Mark name="cpu" n={16}/>引擎状态</button>
    </header>
    <div className="db-model-panel">
      <Suspense fallback={<p role="status">正在读取模型配置…</p>}>
        <Manager desktopOnly={!!window.dongBeanEngine}/>
      </Suspense>
    </div>
   </div>
 </main>;
}
type Data=Record<string,any>;
function Monitor({onClose,navigate}:{onClose:()=>void;navigate:(r:Route)=>void}){
 const [message,notice]=useState("");
 const {send,busy,stop,approval}=useBus36(notice);
 const [runtime,info]=useState<Data>(),[human,journal]=useState<Data>(),[work,task]=useState<Data>(),[machine,system]=useState<Data>();
 const [apps,list]=useState<Data[]>([]),[details,describe]=useState(""),[plan,draft]=useState("");
 const [prompt,question]=useState(""),[hints,stats]=useState<Data>();
 const [chat,say]=useState(""),[result,answer]=useState("");
 const [review,setReview]=useState<{id:string;prompt:string}>();
 const [loading,set]=useState(true);
 const serial=useRef(0);
 async function run(op?:string,action?:string){
   const tag=++serial.current;
   set(true);notice("");
   try{
     if(op==="machine")system(await send("machine"));
     else if(op==="native"){
       describe("");
       const output=await send("native",{action});
       if(!output)notice("操作未执行或已取消。");
       else if(action==="catalog")list(output);
       else if(action==="monitor")describe("CPU "+output.cpu+"%　内存 "+(output.ram.used/2**30).toFixed(1)+" / "+(output.ram.total/2**30).toFixed(1)+" GB　"+output.gpus.join(" · "));
       else if(action==="project")describe(output.label+" · "+output.count+" 个文件　"+(output.branch||"")+"　"+output.types.map(([t,n]:[string,number])=>t+" × "+n).join("　"));
       else describe(output);
     }
     else if(op==="guide"){
       const r=await send("guide",{text:plan.trim()});
       if(r.applied)draft("");
       notice(r.message||r.question||"已应用布置。");
     }
     else if(op==="ask"){
       answer("");setReview(undefined);
       const local=feedbackHost();
       const r=await send("ask",{text:chat.trim(),private:!local});
       if(local&&r.response)setReview({id:r.reviewId??crypto.randomUUID(),prompt:chat.trim()});
       answer(r.response||"当前模型没有返回可显示的答复。");
     }else if(op)await send(op);
     if(tag!==serial.current)return;
     info(await send("runtime"));journal(await send("humanStatus"));task(await send("continuity"));
     question((await send("greet")).question);
     stats(await send("needs"));
   }catch(e){if(tag===serial.current)notice(e instanceof Error?e.message:String(e))}
   finally{if(tag===serial.current)set(false)}
 }
 useEffect(()=>{void run();return()=>{serial.current++}},[]);
 const locked=loading||busy;
 const row=(label:string,value?:string)=> <p><span>{label}</span><b>{value||"暂无数据"}</b></p>;
 return <main className="db-monitor" data-studio="monitor">
  <header><button onClick={onClose} disabled={locked}><Mark name="back"/>返回</button><h1>本机引擎</h1><span data-bean-anchor=""/>
   <button disabled={locked} onClick={()=>void run()}><Mark name="refresh" n={15}/>刷新</button>
   <button onClick={async()=>{serial.current++;set(false);try{await stop();await run()}catch{notice("未能确认停止结果。")}}}>停止并撤权</button>
  </header>
  {message&&<div role="status">{message}</div>}
  <div className="db-insights">
  <section data-online={!!human&&Array.isArray(human.methods)}><h2><Mark name="cpu"/>运行状态</h2>
   {row("本机引擎",human&&Array.isArray(human.methods)?"已连接":locked?"正在连接…":"不可用")}
   {row("本机模型",runtime?(runtime.running?"运行中":"待命，按需载入"):"")}
   {row("安静时段",human?(human.quiet?"已开启":"当前未开启"):"")}
   {row("档案",work?(work.persistence?"本机加密":"仅本次会话"):"")}
   <details className="st-more"><summary>内置模型与设备详情</summary>
    {row("模型名称",runtime?.model||"首次运行后显示")}
    {row("推理设备",runtime?.device||machine?.inference?.backend)}
    <small>Human Runtime · 前端登记了 {Object.keys(capabilities39).length} 项操作，含内部调度、审批和需授权的操作。</small>
    <button disabled={locked} onClick={()=>navigate({to:"growth"})}>成长与评估</button>
   </details>
   <div><button disabled={locked} onClick={()=>navigate({to:"settings"})}>偏好与授权</button>
   <button disabled={locked} onClick={()=>void run(work?.paused?"resumeWork":"pauseWork")}>{work?.paused?"恢复调度":"暂停调度"}</button></div>
  </section>
  <section><h2><Mark name="chat"/>咚豆问答</h2>
   <textarea aria-label="向咚豆提问" placeholder="想问咚豆什么？" value={chat} maxLength={1200} onChange={e=>say(e.target.value)}
     onKeyDown={event=>{if(event.ctrlKey&&event.key==="Enter"&&!event.nativeEvent.isComposing&&!event.repeat&&!locked&&chat.trim()){event.preventDefault();void run("ask")}}}/>
   <div><button disabled={locked||!chat.trim()} onClick={()=>void run("ask")}>发送</button>
    <small>Ctrl + Enter 发送 · 使用咚豆问答的模型设置</small></div>
   {result&&<output>{result}</output>}
   {review&&<FeedbackActions key={review.id} engine="companion" itemId={review.id} prompt={review.prompt}/>}
  </section>
  <section><h2><Mark name="tune"/>设备与程序</h2>
   <small>查看设备和可用程序。访问其他软件需逐次授权。</small>
   <div><button disabled={locked} onClick={()=>void run("machine")}>检测设备</button>
   <button disabled={locked} onClick={()=>navigate({to:"programs"})}>外部程序</button></div>
   {machine&&<div data-machine={machine.detected}>
   {row("平台",machine.platform+" · "+machine.arch+" · "+machine.processors+" 线程")}
   {row("推理环境",machine.detected?machine.inference.backend+" · "+machine.inference.precision:"未检测到")}
   {row("可用内存",machine.availableMiB?machine.availableMiB+" MiB":"")}
   {row("可用显存",machine.freeVramMiB?machine.freeVramMiB+" MiB":"")}
   {row("已检测程序",machine.actions.filter((a:any)=>a.available).length+" / "+machine.actions.length)}
   </div>}
   <details className="st-more"><summary>设备负载、项目与应用</summary>
   <div className="st-actions">
    <button disabled={locked} onClick={()=>void run("native","monitor")}>查看负载</button>
    <button disabled={locked} onClick={()=>void run("native","project")}>检查项目目录</button>
    <button disabled={locked} onClick={()=>void run("native","catalog")}>检测可用应用</button>
   </div>
   {apps.length>0&&<><small>应用在此页打开。查询设备状态时会另行确认。</small><div className="st-actions">{apps.map(a=>
     <button disabled={locked||!a.available||!a.query&&!insideApp(a.id)} key={a.id} title={a.detail} onClick={()=>a.query?void run("native",a.id):requestInside(a.id)}>{a.label}{!a.available?" · 未安装":a.query?"":" · "+(insideApp(a.id)?.label||"暂不能内嵌")}</button>)}</div></>}
   </details>
   {details&&<output>{details}</output>}
  </section>
  <section><h2><Mark name="spark"/>快速布置</h2>
   <small>{prompt}</small>
   <textarea aria-label="快速布置" value={plan} maxLength={1000} onChange={e=>draft(e.target.value)} placeholder="例如，打开资料和笔记，放在一起查看。"/>
   <div><button disabled={locked||!plan.trim()} onClick={()=>void run("guide")}>预览安排</button>
   <button disabled={locked} onClick={()=>navigate({to:"needs"})}>分步引导</button></div>
   {!!(hints?.suggestions?.length||hints?.trials?.length)&&<small>工作流中有 {hints?.suggestions?.length||0} 条建议、{hints?.trials?.length||0} 项试用。</small>}
  </section>
  </div>
  {locked&&!approval&&<div role="status">正在请求本机引擎…</div>}{approval}
 </main>
}
