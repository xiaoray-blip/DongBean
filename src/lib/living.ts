import {initialCanvas22} from "./canvas22";
import {uid,websites,localApps,type Surface,type Flow} from "./workflows";
import type {Workspace} from "./workspace";
import {recommend,suggestFlow} from "./habits";
export const panels={
  terminal:["沙箱终端","code"],life:["日程与提醒","list"],records:["自定义数据库","list"],library:["资料与文件","book"],pad:["手记","note"],todo:["行动清单","list"],web:["网页资料","globe"],
  dev:["开发与仿真","code"],data:["数据表","chart"],record:["实验记录","wave"],forge:["创造工具","tune"],
  board:["画板与三维","draw"],game:["四子连珠","game"],player:["影音","film"],talk:["一起讨论","star"],launch:["应用与计划","grid"]
} as const;
export const actions={
  trim:"整理空行",unique:"逐行去重",todos:"提取待办",numbers:"数值统计",csv:"统一表格分隔符",
  summarize:"本机模型提炼",dev:"运行开发台",forge:"运行已保存工具",data:"送至数据表",
  pad:"追加到手记",record:"记录实验结果",publish:"发布新资源"
} as const;
export type Kind=keyof typeof panels;
export type Action=keyof typeof actions;
export type Cell={id:string;kind:Kind;title:string;size:number;height:number;url?:string};
export type Design={canvas?:string;automation?:string;title:string;goal:string;cells:Cell[];style:"pine"|"ink"|"clay";steps:Action[];at:number;label:string};
export type Log={at:number;source:string;steps:string;output:string};
export type Board={id:string;design:Design;past:Design[];future:Design[];values:Record<string,string>;source:string;logs:Log[];pinned:boolean};
export type Resource={id:string;name:string;type:"文档"|"源码"|"数据"|"网页摘录"|"笔记"|"结果"|"项目";text:string;at:number;from:string};
export type Skill={id:string;name:string;value:string;at:number};
export type World={scene36?:import('./scenes36').Scene36;patterns?:import("./patternsV3").Patterns;personal?:import("./dayV2").Personal;visits?:import("./routine22").Visit22[];start?:string;edges?:string;profile?:string;version:22;boards:Board[];resources:Resource[];skills:Skill[];launch:string;last:string;heat:Record<string,number>;adaptive:boolean;keys:string[]};
export type Request22={auto?:boolean;skill?:string;drops?:{name:string;text:string}[];rule?:string;resource?:string;q?:string;id?:string;flow?:Flow;tab?:string;item?:{name:string;text:string};current?:Surface[]};
export const blankWorld=():World=>({version:22,boards:[],resources:[],skills:[],launch:"",last:"",heat:{},adaptive:false,keys:[]});
export const kinds=Object.keys(panels) as Kind[];
export const types=Object.keys(actions) as Action[];
export const signal22=(detail:Request22={})=>window.dispatchEvent(new CustomEvent("dongbean:create",{detail}));
export function offerCreation(q:string,force=false){
  if(!window.dongBeanLab||!q.trim())return false;
  if(/以后|每次|默认/.test(q)&&/笔记|手记|右侧|数据表|布局/.test(q)){signal22({rule:q});return true}
  const match=/^(?:\/设计|\/创建)|(?:创建|设计|生成|做个|做一个|做一款|搭建|建[个立]|需要|想要|重做|不方便|改[造成下]|重新|帮我|换|增加|加[一上]|调整|移到|放在|改进|删除|去掉).*(?:桌面|工作区|工作空间|空间|布局|环境|应用|界面|程序|软件|工具|自动化|计算器|工作台|面板|组件)|(?:桌面|空间|界面|布局|写代码|工作区).*(?:改造|重新设计|不方便|调整|重排|放到|放在|换成)|(?:设计|创建|搭建|制作|构建|生成|开发).*(?:助手|转换器|追踪器|管理器|统计器|分析器|模拟器|记账本|整理器)/;
  if(!force&&(!match.test(q)||/^(不要|别|怎么|为什么|如何|请解释|如果)/.test(q.trim())))return false;
  signal22({q:q.trim().slice(0,800)});return true;
}
export const catalog:Surface[]=[...websites];
export const categories:[Kind,RegExp][]=[
  ["terminal",/终端|命令行|控制台/],["life",/生活|日历|天气|日程|提醒|每日/],["records",/库存|记账|账本|收支|表单|档案|追踪|管理|书库|数据库|通讯录|客户|打卡|数据应用/],["library",/资料|文件|文献|论文|阅读|书|学习|原文/],["dev",/程序|开发|仿真|代码|编程|脚本|调试/i],
  ["data",/数据|表格|曲线|CSV|指标|财务|统计|记账/i],["record",/实验|测量记录|记录结果/],
  ["pad",/笔记|记录|写作|创作|手记|日记|写稿/],["todo",/清单|日程|计划|管理|任务|生活|待办|提醒/],
  ["web",/网页|网站|搜索|查找|在线|浏览/],["board",/创作|画|音乐|绘图|作曲/],["game",/玩|棋|游戏|娱乐|四子连珠/],
  ["player",/视频|播放|电影|追剧|影音/],["talk",/聊天|讨论|问答|伙伴|陪伴|推演/],["launch",/快捷|常用|启动|应用/],
  ["forge",/工具|计算|转换|处理|自[定义动]|对比|比较|提取|整理|器|统计|软件/]
];
const mapped:Record<string,Kind>={home:"pad",study:"library",code:"dev",lab:"record",physics:"dev",room:"talk",studio:"board",media:"player",play:"game",browse:"web"};
export function newCell(kind:Kind,title="",url?:string):Cell{
  return {kind,id:uid(),title:title.trim().slice(0,34)||panels[kind][0],size:["dev","forge","board","record","player"].includes(kind)?8:4,
    height:["dev","forge","board","record","player"].includes(kind)?520:380,...(kind==="web"&&url?{url}:{})};
}
export function arrange(cells:Cell[],variant:number){
  return cells.map((c,i)=>{
    const alone=cells.length===1||i===cells.length-1&&i%2===0;
    const wide=variant===0?8:variant===1?6:4;
    return {...c,size:alone?12:i%2?12-wide:wide,height:variant===1?460: i<2?540:420};
  });
}
export function addRevision(board:Board,d:Design,label:string):Board{
  return {...board,past:[board.design,...board.past].slice(0,24),future:[],design:{...d,label,at:Date.now()}};
}
export function back(board:Board,redo=false):Board{
  const from=redo?"future":"past",to=redo?"past":"future";
  if(!board[from].length)return board;
  return {...board,design:board[from][0],[from]:board[from].slice(1),[to]:[board.design,...board[to]].slice(0,24)};
}
export const toolGoal=(q:string)=>/工具|计算器|小程序|软件|转换器|生成器|统计器|整理器|管理器|记账本|分析器|模拟器|跟踪器/.test(q)&&!/(工作空间|工作区|环境|布局|界面)/.test(q);
const distinct=<T,>(x:T[])=>Array.from(new Set(x));
export function prefer(w:Workspace){
  if(!w.learn)return [];
  return distinct([...suggestFlow(w.habits),...recommend(w.habits,"").map(x=>x.id)]).map(id=>mapped[id]||"web");
}
export function recipe(cells:Cell[]):Action[]{
  const has=(kind:Kind)=>cells.some(c=>c.kind===kind);
  const end:Action[]=has("record")?["record"]:has("pad")?["pad"]:[];
  if(has("dev"))return ["dev",...(has("data")?["data" as const]:[]),...end,"publish"];
  if(has("forge"))return ["forge",...end,"publish"];
  if(has("data"))return ["csv","data","numbers",...end,"publish"];
  return ["trim",has("todo")?"todos":"unique",...end,"publish"];
}
export function proposals(q:string,w:Workspace,old?:Design,attached:Surface[]=[],heat:Record<string,number>={}):Design[]{
  const custom=toolGoal(q);
  const detected=categories.filter(([,re])=>re.test(q)).map(([kind])=>kind);
  const preferred=prefer(w);
  const source=attached.map(a=>a.url?"web" as const:mapped[a.id]).filter(Boolean);
  const coding=detected.includes("dev");
  const title=old?.title|| (coding?"编程工作台":custom?q.replace(/^.*?(一个|一款|做个|创建)/,"").split(/[，。；,]/)[0].slice(0,18):q.slice(0,20))||"自由空间";
  const needed:Kind[]=custom?["forge"]:[];
  const drop=categories.filter(([,re])=>q.split(/去掉|移除|不要|删除|关掉/).slice(1).some(t=>re.test(t.split(/[，。；,]/)[0]))).map(([k])=>k);
  const resolved=distinct([...(old?.cells.map(c=>c.kind)??[]),...needed,...detected,...source]);
  const all=distinct(resolved).filter(k=>!drop.includes(k)).slice(0,40);
  if(!all.length)all.push("pad");
  const primary=coding?"dev":detected.includes("records")?"records":custom?"forge":detected[0]||source[0]||all[0];
  const favor=distinct([primary,...preferred,...all]);
  const rank=(k:Kind)=>(k===primary?100:0)+(w.learn?Math.min(10,heat[k]||0):0)-favor.indexOf(k);
  const order=[...all].sort((a,b)=>rank(b)-rank(a));
  const web=attached.find(a=>a.url);
  const fresh=order.map(k=>old?.cells.find(c=>c.kind===k)??newCell(k,k==="web"?web?.name:"",web?.url));
  for(const c of old?.cells??[])if(!drop.includes(c.kind)&&!fresh.includes(c)&&fresh.length<160)fresh.push(c);
  for(const a of attached.filter(a=>a.url))if(!fresh.some(c=>c.url===a.url)&&fresh.length<160)fresh.push(newCell("web",a.name,a.url));
  const reorder=(a:Cell[])=>a.length<2?a:[a[1],a[0],...a.slice(2)];
  return [0,1,2].map(i=>{
    const cells=arrange(i===2?reorder(fresh):fresh,i);
    const style:Design["style"]=/深色|夜晚|黑色/.test(q)?"ink":/暖|砂|浅棕/.test(q)?"clay":old?.style??"pine";
    return {title,goal:q.slice(0,800),canvas:initialCanvas22(q)||(/分屏/.test(q)?"":old?.canvas||""),style,at:Date.now(),cells,steps:old?.steps??recipe(cells),label:["主次分明","左右对照","资料在左"][i]};
  });
}
export function boardFrom(d:Design):Board{return {id:uid(),design:d,source:"",values:{},logs:[],past:[],future:[],pinned:true}}
export function surfaceFor(k:Kind){
  return localApps.find(a=>mapped[a.id]===k);
}
export function fromModel(text:string,base:Design):Design{
  const start=text.indexOf("{"),end=text.lastIndexOf("}");
  if(start<0||end<=start||text.length>12000)throw Error("未获得有效布局。");
  const raw=JSON.parse(text.slice(start,end+1));
  if(!Array.isArray(raw.cells)||!raw.cells.length||raw.cells.length>12)throw Error("组件数量不合适。");
  const allowed=new Set(["title","cells","style","steps"]);
  if(Object.keys(raw).some(k=>!allowed.has(k)))throw Error("忽略超出组件范围的模型提议。");
  const used=new Set<string>();
  const cells:Cell[]=raw.cells.map((row:unknown)=>{
    const r=(typeof row==="string"?{kind:row}:row) as {kind:Kind;title?:string;size?:number};
    if(!r||typeof r.kind!=="string"||!Object.hasOwn(panels,r.kind)||Object.keys(r).some(k=>!["title","kind","size"].includes(k)))throw Error("忽略无法识别的组件。");
    const prev=base.cells.find(c=>c.kind===r.kind&&!used.has(c.id));
    const cell=prev||newCell(r.kind as Kind);
    used.add(cell.id);
    return {...cell,title:typeof r.title==="string"&&r.title.trim()?r.title.slice(0,28):cell.title,size:[4,6,8,12].includes(Number(r.size))?Number(r.size):cell.size};
  });
  if(!cells.some(c=>c.kind===base.cells[0].kind))cells.unshift(base.cells[0]);
  if(cells.length>12)throw Error("组件超出上限");
  const steps=Array.isArray(raw.steps)&&raw.steps.length&&raw.steps.length<=12&&raw.steps.every((s:Action)=>types.includes(s))?raw.steps:recipe(cells);
  return {...base,cells,steps,at:Date.now(),title:typeof raw.title==="string"&&raw.title.trim()?raw.title.slice(0,32):base.title,
    style:["pine","ink","clay"].includes(raw.style)?raw.style:base.style,label:"本机模型方案"};
}
