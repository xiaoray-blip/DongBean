import type { Kind } from "../living";
import type { WorldSnapshot, WorldTask } from "../worldNeeds";
import { safeHttpsUrl } from "../safeUrl";
import type { Memory } from "./access";
import { check, isTask, type Payload } from "./protocol";
import { catalogTopic, publicSites, type CatalogTopic } from "./resourceCatalog";

type Site = { title: string; url: string; detail?: string };
type Application = { id: string; label: string; kinds: string[] };
type Sources = { index?: Site[]; network?: Site[]; apps?: Application[]; networkError?: string };
export type Observation = { use: object; valid: (duration: number) => boolean; close: () => void };
export type ResourceHost = {
  collect: (plan: { key: string; theme: string; query: string; excludeHosts: string[];
    network: boolean; networkConsent: boolean; apps: boolean; refresh: boolean }, signal: AbortSignal,
    confirming?:import("./cycle/commit").Confirming) => Promise<Sources>;
  checkpoint: () => number;
  observe: (item: Pick<Candidate, "url" | "appId">, guest: number | undefined, receipt: string, after:number,
    allowTiming:boolean) => Observation | undefined;
  reset: () => void;
};
export type Signal = { kept?: boolean; dismissed?: boolean; useful?: boolean; uses?: number; day?: number };
export type Signals = Record<string, Signal>;

const actions: Record<WorldTask | "draw", Kind> = {
  study:"library", compare:"data", media:"player", focus:"todo", draw:"board", board:"board", create:"forge"
};
const themes: Record<Kind,string> = {
  library:"read", dev:"dev", terminal:"dev", forge:"dev", data:"tool", record:"science", records:"tool",
  talk:"social", player:"video", game:"game", board:"design", pad:"tool", life:"life", todo:"tool",
  web:"encyclopedia", launch:"tool"
};
function theme(kind:Kind, query:string) {
  if (/学术|科研|实验|论文|文献|科学/.test(query)) return "science";
  if (/开源|代码|编程|前端|python|命令行|数据库/i.test(query)) return "dev";
  if (/视频剪辑/.test(query)) return "video";
  if (/学习|英语|公开课|大学|讲义/.test(query)) return "learn";
  if (/人工智能|大模型/.test(query)) return "ai";
  if (/绘图|设计|建模/.test(query)) return "design";
  return themes[kind];
}
const bare = (h:string) => h.toLowerCase().replace(/^www\./,"").replace(/\.$/,"");
export function resourceInput(req:Payload) {
  const {kind,key,text="",excludeHosts=[]}=req;
  check(typeof key==="string" && /^[a-z0-9-]{1,64}$/i.test(key));
  check(typeof text==="string" && text.length<=650 && !/[\p{Cs}\p{Cc}\p{Cf}]/u.test(text));
  check(typeof kind==="string" && (Object.hasOwn(actions,kind) || Object.hasOwn(themes,kind)));
  check(Array.isArray(excludeHosts) && excludeHosts.length<=64 &&
    excludeHosts.every(h=>typeof h==="string" && /^[a-z0-9.-]{1,253}$/i.test(h)));
  for (const flag of ["apps","network","networkConsent","refresh","catalogOnly"]) check(req[flag]===undefined || typeof req[flag]==="boolean");
  check(!req.catalogOnly||!req.apps&&!req.network&&!req.networkConsent);
  const cell=isTask(kind)||kind==="draw"?actions[kind]:kind as Kind;
  return {key,cell,text,excludeHosts:excludeHosts.map(bare),network:req.network===true,networkConsent:req.networkConsent===true,apps:req.apps===true,refresh:req.refresh===true};
}

// The query and every outbound anchor come exclusively from the public catalog.
// The task label can select one of these subjects but never supplies network text.
export function resourcePlan(input:ReturnType<typeof resourceInput>, snapshot:WorldSnapshot, memory:Memory) {
  const {cell,text,key,excludeHosts,network,networkConsent,apps,refresh}=input;
  const explicit=catalogTopic(cell,text);
  const fallback=catalogTopic(cell,"");
  const background=snapshot.plan?.[0] ?? snapshot.suggestion ?? memory.preferredService ?? memory.resume;
  const generic=(cell==="web"||cell==="launch") && explicit[0]===fallback[0] &&
    (text===fallback[0] || !text.replace(/网页资料|资料搜索|网页|启动器|应用|资料|资源|\s/g,""));
  const inherited=generic && isTask(background) && !memory.items.some(m=>m.service===background && m.negative>0);
  const kind=inherited?actions[background]:cell;
  const topic=inherited?catalogTopic(kind,""):explicit;
  const query=topic[0];
  const appKind:Kind=/Python|编程|开发工具/.test(query)?"dev":/图表|数据分析/.test(query)?"data":
    /建模|绘图/.test(query)?"board":/视频剪辑/.test(query)?"player":kind;
  const learned=memory.items.find(m=>actions[m.service]===kind && m.method && !m.negative);
  const reason=inherited?(snapshot.plan?.[0]?"接着当前工作空间的任务查找":"根据已授权的需求偏好匹配"):
    query!==fallback[0]?"按本次明确提出的主题匹配":"按当前任务类型匹配";
  return {
    kind, appKind, topic, reason, method:learned?.method,
    request:{key,theme:theme(kind,query),query,excludeHosts,network,networkConsent,apps,refresh}
  };
}

type Source = "public" | "network" | "index" | "app";
export type Candidate = {
  source:Source; title:string; detail:string; reason:string; url?:string; appId?:string;
  kept?:boolean; useful?:boolean; dismissed?:boolean; observed?:boolean; learned?:boolean;
};
export type CandidateRule = {
  item:Candidate; bucket:string; base:number; exact:boolean; fit:boolean; order:number
};
function safePage(raw:string,blocked:string[]) {
  const safe=safeHttpsUrl(raw);
  if (!safe || safe.length>2048) return;
  return admissiblePage(safe,blocked);
}
function admissiblePage(safe:string,blocked:string[]) {
  const url=new URL(safe), host=bare(url.hostname);
  if (url.protocol!=="https:"||safe.length>2048||url.port||url.username||url.password||!/\.[a-z]{2,}$/i.test(host)||
      /\.(local|internal|lan|onion|localdomain|corp|home|private|invalid|localhost|intranet|test)$/i.test(host)||
      blocked.some(h=>host===h || host.endsWith("."+h))||
      /\.(?:exe|msi|bat|apk|dmg|js|vbs|scr|zip|rar|7z|gz)$/i.test(url.pathname)) return;
  url.hash="";
  return url.href;
}
const short=(s:string|undefined,max:number)=>typeof s==="string"?s.replace(/[\p{C}<>]/gu," ").replace(/\s+/g," ").trim().slice(0,max):"";
function role(text:string) {
  if (/练习|测验|训练|习题|复习|背词|答题/.test(text)) return "practice";
  if (/表格读写|分组和清洗|公开数据|研究资料|统计数据/.test(text)) return "data";
  if (/手册|文档|教程|指南|入门|帮助|规范|参考|课程|讲义|manual|tutorial/i.test(text)) return "guide";
  if (/视频|影片|音乐|歌手|播客|剪辑|影评|电台|听力/.test(text)) return "media";
  if (/示例|案例|实践|开源项目|演示|example/i.test(text)) return "example";
  if (/整理|编辑|试读|清单|体验|转换|工具|绘制|设计|工作台|勾画|规划/.test(text)) return "tool";
  if (/数据|图表|实验|统计|指标/.test(text)) return "data";
  return "reference";
}
function methodFit(method:string|undefined, type:string) {
  if (method==="recall") return type==="practice" || type==="guide";
  if (method==="excerpt") return type==="reference";
  if (method==="list" || method==="changes") return type==="tool" || type==="example";
  return method==="all" && type==="data";
}
function matches(text:string,query:string) {
  const hay=text.toLowerCase();
  return query.toLowerCase().split(/\s+/).some(w=>hay.includes(w) ||
    Array.from(w).some((_,i)=>i && /^[\p{Script=Han}]{2}$/u.test(w.slice(i-1,i+1)) && hay.includes(w.slice(i-1,i+1))));
}

export type PublicScope=Readonly<{kind:Kind;topic:CatalogTopic}>;
export function publicScope(task:WorldTask):PublicScope {
  const kind=actions[task];
  return {kind,topic:catalogTopic(kind,"")};
}
type Seed=Readonly<{title:string;detail:string;url:string;type:string}>;
export type PreparedPublic=PublicScope & Readonly<{rows:readonly Seed[]}>;
const verified=new WeakSet<PreparedPublic>();

// Resolve, normalize and classify only built-in public descriptors. Personal
// fit, text matches, exclusions and all mutable sources belong to the next call.
export function preparePublic({kind,topic}:PublicScope):PreparedPublic {
  const rows:Seed[]=[];
  for(const site of publicSites(topic).slice(0,16)){
    const title=short(site.title,90),detail=short(site.detail,144);
    // publicSites just applied safeHttpsUrl. The request independently runs
    // the full check again, including exclusions that may have changed.
    const url=admissiblePage(site.url,[]);
    if(title&&url)rows.push(Object.freeze({title,detail,url,type:role(title+" "+detail)}));
  }
  const seed=Object.freeze({kind,topic,rows:Object.freeze(rows)});
  if(rows.length)verified.add(seed);
  return seed;
}
export function matchesPublic(scope:PublicScope,value?:PreparedPublic):value is PreparedPublic {
  return !!value&&verified.has(value)&&scope.kind===value.kind&&scope.topic===value.topic;
}

// Keep only the public candidate and the finite ranking factors in a receipt.
// A later vote can refresh every sibling without retaining the request text.
export function resourceCandidates(plan:ReturnType<typeof resourcePlan>, sources:Sources, text:string, prepared?:PreparedPublic) {
  const {kind,request:{query,excludeHosts}}=plan;
  const rows:CandidateRule[]=[],seen=new Set<string>();
  function add(item:Candidate, base:number, classification?:string) {
    const identity=item.url || item.appId;
    if (!identity || !item.title || seen.has(identity)) return;
    seen.add(identity);
    const type=classification??(item.source==="app"?"tool":role(item.title+" "+item.detail));
    const bucket=[kind,item.source,type].join("/");
    const fit=methodFit(plan.method,type);
    const exact=item.title.length>=2 && text.toLowerCase().includes(item.title.toLowerCase());
    rows.push({bucket,item,base,fit,exact,order:rows.length});
  }
  const seed=matchesPublic(plan,prepared)?prepared:preparePublic(plan);
  for(const {title,detail,url,type} of seed.rows){
    if(safePage(url,excludeHosts)===url)
      add({source:"public",title,detail,reason:"公共目录与当前主题相符",url},7,type);
  }
  for (const [source,list] of [["index",sources.index],["network",sources.network]] as const) {
    for (const row of (list||[]).slice(0,16)) {
      const url=safePage(row.url,excludeHosts);
      if (!url || new URL(url).search) continue;
      const title=short(row.title,90);
      if (source==="index" && !matches(title+" "+row.detail,query)) continue;
      const detail=source==="index"?"在本机索引中找到的相关资料":short(row.detail,144);
      const reason=source==="index"?"本机索引与主题相符":"经授权从公开目录发现";
      add({source,title,detail,reason,url},source==="index"?10:9);
    }
  }
  for (const app of (sources.apps||[]).slice(0,96)) {
    const title=short(app.label,64);
    if (!title || !/^[a-z0-9_-]{1,64}$/i.test(app.id)) continue;
    if (!app.kinds.includes(plan.appKind) && !text.toLowerCase().includes(title.toLowerCase())) continue;
    add({source:"app",title,appId:app.id,detail:"本机可用的应用",reason:"本机应用支持当前任务"},8);
  }
  return rows;
}

export function rankResources(candidates:ReadonlyMap<string,CandidateRule>, signals:Signals) {
  const rows=Array.from(candidates,([id,{item,bucket,base,exact,fit,order}])=>{
    const s=signals[bucket]||{};
    const repeat=(s.uses||0)>=2;
    const reason=s.dismissed?"已降低这类资源的优先级":exact?"本次明确指定":s.kept?"已保留这类资源":
      s.useful?"上次确认此类资源有用":repeat?"多次使用过这类资源":fit?"符合之前有效的方法":item.reason;
    const score=(s.dismissed?-250:0)+(exact?100:0)+(s.kept?46:0)+(s.useful?24:repeat?16:0)+(fit?8:0)+base;
    return {score,order,item:{id,...item,reason,kept:!!s.kept,useful:!!s.useful,dismissed:!!s.dismissed,observed:!!s.uses,learned:repeat}};
  });
  return rows.sort((a,b)=>b.score-a.score||a.order-b.order).slice(0,32).map(row=>row.item);
}
