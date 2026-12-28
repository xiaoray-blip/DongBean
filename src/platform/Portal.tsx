import {lazy, Suspense, useState} from "react";
import type {Request} from "./WorldRequest";
import type {Destination,LinkState,Route} from "./navigation";
export type {Destination,LinkState,Route,WorkMode} from "./navigation";
import {capabilities39} from "../lib/capabilities39";
import {Mark, type MarkName, Sprout} from "./Valley";
import "../space/desk36.css";
import "./portal.css";
import "./catalog.css";
import {useGenerated} from "./generated/GeneratedHost";
import type {Identity} from "../lib/identity";

const Desktop=lazy(()=>import("../space/Desk36").then(m=>({default:m.Desk36})));
const Journey=lazy(()=>import("./HumanJourney").then(m=>({default:m.HumanJourney})));
const Guidance=lazy(()=>import("./NeedStudio").then(m=>({default:m.NeedStudio})));
const Connect=lazy(()=>import("./ConnectStudio").then(m=>({default:m.ConnectStudio})));
const Workroom=lazy(()=>import("./Workroom").then(m=>({default:m.Workroom})));
export function FirstConversation({identity,alias,onClose,navigate,onService,suspended,initialGoal}:{initialGoal?:string;suspended?:boolean;onService?:(request:Request)=>void;identity:Identity;alias:string;onClose:()=>void;navigate:(route:Route)=>void}){
 return <div className="db-portal db-first">
   <Suspense fallback={<div className="db-load"><Sprout/>正在连接本机需求引擎…</div>}>
    <Guidance mode="needs" onClose={onClose} welcome={{initialGoal,identity,alias,onService,suspended,enter:board=>navigate({to:"home",board,guided:true}),go:to=>navigate({to,guided:true})}}/>
   </Suspense>
 </div>
}
export function Portal({route,onClose,navigate,state,retry}:{
 route:Route; onClose:()=>void; navigate:(r:Route)=>void;state:LinkState;retry:()=>void;
}){
 const to=route.to;
 if(to==="welcome")return null;
 const all=()=>navigate({to:"all"});
 if(to==="all")return <Catalog {...{onClose,navigate,state,retry}}/>;
 return <div className="db-portal" data-target={to}>
  <Suspense fallback={<div className="db-load"><Sprout/>正在打开…<button onClick={onClose}>返回</button></div>}>
   {to==="journey"?<Journey onClose={onClose} onTools={all}/>:
    to==="needs"||to==="cycle"?<Guidance mode={to} onClose={onClose}/>:
    to==="sync"||to==="programs"||to==="desktop"||to==="practice"?<Connect mode={to} onClose={onClose}/>:
    to==="lab"||to==="projects"||to==="archives"||to==="tools"||to==="models"?<Workroom mode={to} onClose={onClose} navigate={navigate}/>:
    <Desktop initialPane={to} initialText={route.text} initialBoard={route.board} onReturn={onClose}/>}
  </Suspense>
 </div>;
}
type Item=[Destination,MarkName,string,string,string?];
const groups:[string,Item[]][]=[
 ["常用",[
  ["home","grid","应用与空间","打开本机应用，继续之前的工作"],
  ["needs","chat","安排日常","聊聊需求，确认后生成个人计划","guidance"],
  ["journey","leaf","一起做事","定下目标，比较做法并保留经验","human"],
  ["cycle","refresh","试用与反馈","对照资料、练习、布局与静默安排","experience"],
  ["partner","user","伙伴与记忆","模型问答、语音、纠正与长期记忆","companion memory"],
  ["flows","workflow","工作流","示范步骤，查看建议与执行进度","workflow"],
 ]],
 ["创作与研究",[
  ["design","spark","设计空间","按需求搭配应用，预览并选择布局","workspace"],
  ["files","folder","资料库","保存、阅读与检索文件"],
  ["projects","paper","项目与识图","选择文件夹、解析图片、转换资料","resources"],
  ["study","book","书房","用选定的材料开展研究，查看进度","research"],
  ["lab","cpu","实验与计算","公式、数据表、绘图和开发实验","lab life studio data games"],
 ]],
 ["工具与协作",[
  ["forge","art","工坊","创建、测试、修复和交付个人软件","software native repair"],
  ["tools","grid","工具管理","绑定与分享工具，管理软件记录","tools"],
  ["practice","leaf","练习方法","演示、试用、采纳或忘记步骤","practice"],
  ["desk","workflow","跨软件协作","授权窗口，规划与传递数据","handoff"],
  ["desktop","tune","窗口流程","保存和复用已授权的操作序列","desktop"],
  ["programs","cpu","外部程序","查看、测试与使用获准的程序","programs"],
 ]],
 ["本机与偏好",[
  ["growth","leaf","成长与评估","学习策略、模型版本与成效核验","model"],
  ["settings","tune","偏好与安全","授权、学习范围、加密档案与备份","preferences"],
  ["archives","folder","空间管理","快照、模板、布局版本与撤销","vault"],
  ["sync","refresh","同步","连接、复核与同步获准的内容","sync"],
  ["guide","spark","个性化引导","按日程和习惯布置工作台"],
  ["models","cpu","模型管理","全局切换、独立分配与引擎状态","session"],
 ]],
];
 const hostLinks:Record<string,Destination>={feedbackCenter:"growth",greet:"models",guide:"models",needs:"models",native:"models",train:"growth",selectModel:"growth",setup36:"guide",template:"archives",loadTemplate:"archives",revision:"archives",rate:"archives",preference:"archives",saveLocal:"archives",resumeLocal:"archives",ask:"partner",document:"files",undo:"archives",redo:"archives",windowList:"desktop",windowInspect:"desktop",windowGrant:"desktop",assistTransfer:"desktop",windowAction:"desk",assistWindow:"desk",relay:"desk",tool:"forge",use:"forge",softwareLessons:"forge",checkAnswer:"forge",answerPattern:"forge",answerPatterns:"forge",forgetPattern:"forge",identity:"partner",spaceRead:"home",spaceWrite:"home",board:"home",removeSpace:"home",visit:"home",nativeStatus:"tools",nativeOpen:"tools",nativeClose:"tools",pickFolder:"projects",search:"files",repairReport:"tools",nativeForget:"tools",forgetRepairs:"tools",removeSoftware:"tools",tick:"study",read:"files",editResource:"projects",grantSession:"desk",revokeSession:"settings",enableContinuity:"settings",disableContinuity:"settings",export:"settings",import:"settings",resource:"files"};

// Build one search index for both entry points. Indexing can only expose a page,
// never dispatch a capability or supply a permission token.
const synonyms:Partial<Record<Destination,string[]>>={
 home:["全部应用","应用库","应用","空间","工作台","笔记","写笔记","记事","手记","日历","待办","提醒","数据表","画板","写代码"],
 needs:["需求引导","计划","安排","规划日程","排日程","安排一天","制定计划"],journey:["本轮目标","我的方法","做任务","设定目标"],
 files:["我的文件","文件","搜文件","查文件","找文件","文档","全文搜索","全文检索","查资料","整理资料","资料"],
 models:["切换模型","模型管理","引擎状态","大模型","LLM","模型状态","本机引擎","本机模型","显卡","设备","GPU","硬件","检测设备"],
 partner:["问咚豆","聊天","对话","记忆","语音","伙伴","角色","换装"],settings:["设置","权限","偏好","字体","隐私","授权","加密"],
 lab:["实验","计算","算数","计算器","平均值","统计","算平均值","模拟","做实验","画图表","绘图","拟合","做个实验"],
 study:["读书","论文","阅读","做研究"],archives:["快照","恢复","模板","历史版本"],desktop:["窗口","自动化"],
 forge:["做工具","造工具","写程序"],growth:["成长","训练","训练策略","模型版本"],cycle:["试用","试用反馈","安静模式"],
 flows:["流程","工作流","录制","回放"],programs:["打开程序","外部软件"],projects:["项目","识图","识别图片","图片转文字","OCR","转换文件"],
 design:["布局","设计工作区"],sync:["同步","跨设备"],tools:["工具","工具箱"]
};
const entries=groups.flatMap(([group,items])=>items.map(item=>{
 const [id,,name,hint,domains]=item;
 const actions=Object.entries(capabilities39).filter(([op,a])=>!["unlock","backup","restore","train","selectModel"].includes(op)&&(hostLinks[op]?hostLinks[op]===id:domains?.split(" ").includes(a.domain))).flatMap(([op,a])=>[op,a.label]);
 const lower=(s:string)=>s.toLowerCase();
 return {group,item,primary:[name,id,...(synonyms[id]||[])].map(lower),extra:[hint,...actions].map(lower)};
}));
// Return an existing page, never a command or a token.
export function permissionPage(op:string,domain:string){
 const capability=Object.hasOwn(capabilities39,op)?capabilities39[op as keyof typeof capabilities39]:undefined;
 if(!capability||capability.domain!==domain)return;
 const id=Object.hasOwn(hostLinks,op)?hostLinks[op]:entries.find(({item})=>item[4]?.split(" ").includes(domain))?.item[0];
 return entries.find(({item})=>item[0]===id)?.item;
}
export function findTools(input:string) {
 const term=input.trim().toLowerCase();
 if(!term)return [];
 return entries.map(({item,primary,extra})=>{
   const score=primary.includes(term)?5:extra.includes(term)?4:primary.some(x=>x.startsWith(term))?3:primary.some(x=>x.includes(term))?2:extra.some(x=>x.includes(term))?1:0;
   return {item,score};
 }).filter(x=>x.score).sort((a,b)=>b.score-a.score);
}
const tabs:[string,MarkName][]=[["常用","spark"],["创作与研究","book"],["工具与协作","workflow"],["本机与偏好","tune"],["全部","grid"]];
const hints:Partial<Record<Destination,string>>={
 home:"打开应用，回到上次的空间",needs:"把一天的事排成计划",journey:"设定目标，记录有效做法",
 cycle:"先试一试，再决定是否保留",partner:"与咚豆对话、管理记忆",flows:"录制步骤，查看执行进度",
 files:"保存文件，查找原文",study:"选取资料，开展研究",projects:"识别图片，转换文件",design:"选择应用，预览布局",
 lab:"计算、拟合、绘图与实验",forge:"制作和测试个人软件",
 tools:"管理工具和分享记录",practice:"示范并试用操作步骤",desk:"在授权窗口间传递数据",desktop:"保存和复用窗口操作",programs:"检查并打开已授权的程序",
 growth:"管理学习策略和模型版本",settings:"权限、偏好与备份",archives:"管理快照、模板和布局",sync:"连接设备，核对同步内容",guide:"按使用习惯布置工作台",models:"选择全局模型或逐个设置引擎"
};
let lastGroup="常用";
function Catalog({onClose,navigate,state,retry}:{onClose:()=>void;navigate:(r:Route)=>void;state:LinkState;retry:()=>void}){
 const [query,setQuery]=useState("");
 const [tab,select]=useState(lastGroup);
 const online=state==="ready";
 const modules=useGenerated();
 const term=query.trim(),matches=findTools(term);
 const shown:[string,Item[]][]=term?(matches.length?[["搜索结果",matches.map(m=>m.item)]]:[]):groups.filter(([t])=>tab==="全部"||t===tab);
 const status=online?"本机引擎已连接":state==="checking"?"正在检查连接":state==="limited"?"需要更新引擎":"引擎未连接";
 const enabled=(to:Destination)=>online||to==="models";
 function openFirst(){
   const id=shown[0]?.[1][0]?.[0];
   if(id&&enabled(id))navigate({to:id});
 }
 return <main className="db-catalog" aria-label="本机工作台">
  <header>
   <button className="db-bare" data-exit-catalog="" onClick={onClose} title="返回首页（Esc）"><Mark name="back" n={18}/>返回首页</button>
   <div className="db-wordmark"><Sprout/><strong>工作台</strong></div>
   <nav aria-label="功能分类">{tabs.map(([name,icon])=><button key={name} data-category={name} onClick={()=>{lastGroup=name;select(name);setQuery("")}} aria-pressed={!term&&tab===name}><Mark name={icon} n={18}/>{name}</button>)}</nav>
   <span data-bean-anchor=""/>
   <button className="db-status" data-state={state} onClick={()=>online?navigate({to:"models"}):retry()} title={online?"查看引擎状态":"重新检测"}>{status}</button>
  </header>
  <div className="db-shelf">
   <div className="db-tools-head">
    <h1>{term?"查找工具":tab==="全部"?"全部功能":tab==="常用"?"常用功能":tab}</h1>
    <div className="db-find"><Mark name="search"/><input autoFocus value={query} onChange={e=>setQuery(e.target.value)}
     placeholder="搜索所有功能，如「查文件」" aria-label="查找应用、任务或能力" onKeyDown={e=>{
       if(e.nativeEvent.isComposing)return;
       if(e.key==="Escape"){e.stopPropagation();if(query)setQuery("");else onClose()}
       if(e.key==="Enter")openFirst()
     }}/>{query&&<button onClick={()=>setQuery("")} aria-label="清空"><Mark name="close" n={17}/></button>}</div>
   </div>
   {!online&&<div className="db-lost">{state==="checking"?"正在检查本机运行环境…":state==="limited"?"当前引擎缺少新版接口，请重新启动桌面版。":"无法访问本机引擎。请从咚豆桌面版打开，或检查隐私模式。"}<button onClick={retry}>重新检测</button></div>}
   {!shown.length&&<div className="db-missing" role="status"><Mark name="search" n={32}/><b>没有找到对应的工具</b>{online&&modules.allowed()&&<button data-module-design="" onClick={()=>modules.launch({goal:term})}>按这个需求组合工作模块</button>}<button onClick={()=>{setQuery("");select("全部")}}>浏览全部功能</button></div>}
   <div className="db-toolscroll" key={term?"search":tab}>
    {shown.map(([title,items])=><section key={title} aria-label={title}>
     {(term||tab==="全部")&&<h2>{title}<small>{items.length}</small></h2>}
     <div>{items.map(([to,icon,name])=>
      <button key={to} data-open-tool={to} onClick={()=>navigate({to})} disabled={!enabled(to)}>
       <i><Mark name={icon} n={24}/></i><span><b>{name}</b><small>{hints[to]}</small></span><Mark name="right" n={16}/>
      </button>)}</div>
    </section>)}
   </div>
  </div>
 </main>
}
