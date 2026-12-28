import type {Area} from "./labCoach";
import type {Kind} from "./living";

export type Surface={id:string;name:string;hint:string;url?:string;icon:string;color:string};
export type Step={key:string;app:Surface;goal:string;minutes:number;done:boolean;kind?:Kind;label?:string;cell?:string};
export type Flow={id:string;name:string;area:Area;steps:Step[];resume?:string;board?:string};
export type Shelf={version:1;workspace?:import("./workspace").Workspace;flows:Flow[];pinned:Surface[];focus:string};
const tool=(id:string,name:string,hint:string,icon:string,color:string):Surface=>({id,name,hint,icon,color});
export const localApps=[
  tool("home","笔记待办","写想法、拆任务、勾进度","note","#26796d"),
  tool("study","文档阅读","文档、源码与影音转写","book","#446da9"),
  tool("code","代码编辑器","用 JavaScript 处理数据","code","#3d567b"),
  tool("lab","实验记录","留存证据、比较多轮测量","chart","#946022"),
  tool("physics","物理与数据","调参数、试拟合、看曲线","wave","#0d7997"),
  tool("room","一起讨论","提出猜想，尝试并复核","star","#7360a7"),
  tool("studio","画板与音乐","画图、旋律与三维预览","draw","#a34c67"),
  tool("media","影音播放","本地播放列表与字幕","film","#6a5c9e"),
  tool("play","四子连珠","和咚豆一起下棋","game","#b05a32")
];
export function siteUrl(raw:string,fromBrowse=false){
  try {
    const u=new URL(raw.trim());
    if(u.username||u.password||u.href.length>2048)return "";
    if(u.protocol!=="https:"&&!(u.protocol==="http:"&&/^(localhost|127(\.\d+){3}|\[::1\])$/.test(u.hostname)))return "";
    if(fromBrowse) {
      u.hash="";
      for(const key of [...u.searchParams.keys()])if(!/^(id|p|page|v|q|article_id|bvid)$/i.test(key))u.searchParams.delete(key);
     }else if([...u.searchParams.keys(),...new URLSearchParams(u.hash.slice(1)).keys()].some(k=>/token|password|secret|signature|credential|api[-_]?key|^code$|auth|session/i.test(k)))return "";
    return u.href;
  } catch {return ""}
}
export function site(name:string,raw:string,fromBrowse=false):Surface|null{
  const url=siteUrl(raw,fromBrowse);
  if(!url)return null;
  const host=new URL(url).host;
  return {id:"site:"+url,url,name:(name.trim()||host).slice(0,48),hint:host,icon:"globe",color:"#346d80"};
}
export const websites=[
  site("VS Code","https://vscode.dev/")!,
  site("腾讯文档","https://docs.qq.com/")!,
  site("Excalidraw 白板","https://excalidraw.com/")!,
  site("GeoGebra","https://www.geogebra.org/calculator")!,
  site("国际象棋","https://lichess.org/")!
];
export const uid=()=>crypto.randomUUID();
export function step(app:Surface,goal="",minutes=0):Step{
  return {key:uid(),app,goal:goal.slice(0,100),minutes:Math.min(600,Math.max(0,Math.floor(minutes)||0)),done:false};
}
// A component step points at one concrete cell. The app identifier is only
// the coarse category used by M23 habits, never a URL or an execution grant.
export const stepCategories:Record<Kind,string>={
  terminal:"code",life:"home",records:"home",library:"study",pad:"home",todo:"home",web:"browse",
  dev:"code",data:"physics",record:"lab",forge:"code",board:"studio",game:"play",player:"media",talk:"room",launch:"home"
};
// Historical activity ID for a resource cell, never a standalone launcher.
export const webResource=tool("browse","网页资料","在工作空间中查看参考资料","globe","#28727f");
const internalId=(v:unknown)=>typeof v==="string"&&/^[\w-]{1,86}$/.test(v)&&!Object.hasOwn(Object.prototype,v);
export function componentStep(kind:Kind,label:string,cell:string):Step{
  if(!internalId(cell)||typeof kind!=="string"||!Object.hasOwn(stepCategories,kind)||typeof label!=="string"||
      !label.trim()||label.length>34||/[\p{Cc}\p{Cf}<>]/u.test(label))throw Error("组件步骤无效。");
  const id=stepCategories[kind];
  const category=localApps.find(x=>x.id===id)??webResource;
  return {...step({...category,name:label},label),kind,label,cell};
}
/** Empty plans retain an editable target for the first step. */
export function defaults():Shelf{
  return firstShelf();
}
export function parseShelf(data:unknown):Shelf{
  if(data===null)return defaults();
  const a=data as Shelf;
  if(!a||a.version!==1||!Array.isArray(a.flows)||!a.flows.length||!Array.isArray(a.pinned))throw Error("计划版本无法识别");
  const restore=(item:Surface)=>{
    const app=item.url?site(item.name,item.url):localApps.find(x=>x.id===item.id);
    if(!app)throw Error("计划包含不可用的应用");
    return app;
  };
  if(new Set(a.flows.map(f=>f.id)).size!==a.flows.length)throw Error("计划编号重复");
  const flows=a.flows.map(f=>{
    if(typeof f.name!=="string"||typeof f.id!=="string"||!["learn","work","life","talk"].includes(f.area)||!Array.isArray(f.steps))throw Error("无法读取计划");
    if(f.board!==undefined&&(!internalId(f.board)||!f.steps.length||f.steps.length>32))throw Error("工作流空间引用无效。");
    if(new Set(f.steps.map((s:Step)=>s.key)).size!==f.steps.length)throw Error("步骤编号重复");
    return {...f,steps:f.steps.map((s:Step)=>{
      if(typeof s.done!=="boolean"||typeof s.key!=="string"||typeof s.goal!=="string"||!Number.isFinite(s.minutes))throw Error("无法读取步骤");
      if(f.board!==undefined){
        if(!s.cell||!s.label||!s.kind||!internalId(s.key)||s.app?.url!==undefined)throw Error("工作流步骤不完整。");
        const linked=componentStep(s.kind,s.label,s.cell);
        if(linked.app.id!==s.app?.id||s.label!==s.goal)throw Error("工作流类型不匹配。");
        return {...linked,key:s.key,done:s.done};
      }
      return {...step(restore(s.app),s.goal,s.minutes),key:s.key,done:!!s.done};
    })};
  });
  return {version:1,...(a.workspace?{workspace:a.workspace}:{}),flows,focus:flows.some(f=>f.id===a.focus)?a.focus:flows[0].id,pinned:a.pinned.map(restore)};
}
export function firstShelf():Shelf{
  const flow:Flow={id:uid(),name:"我的计划",area:"talk",steps:[]};
  return {version:1,flows:[flow],focus:flow.id,pinned:[]};
}
export const unique=(items:(Surface|null)[])=>Array.from(new Map(items.filter((s):s is Surface=>!!s).map(s=>[s.id,s])).values());
export function moveStep(steps:Step[],i:number,delta:number){
  if(i<0||i>=steps.length||i+delta<0||i+delta>=steps.length)return steps;
  const next=steps.slice();
  next.splice(i+delta,0,...next.splice(i,1));
  return next;
}
export function resumeStep(flow:Flow){
  return flow.steps.find(s=>s.key===flow.resume&&!s.done)??flow.steps.find(s=>!s.done)??flow.steps[0];
}
export function finishStep(flow:Flow,key:string){
  const steps=flow.steps.map(s=>s.key===key?{...s,done:true}:s);
  const i=steps.findIndex(s=>s.key===key);
  const next=steps.slice(i+1).find(s=>!s.done)??steps.find(s=>!s.done);
  return {...flow,steps,resume:next?.key};
}
