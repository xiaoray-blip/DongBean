import {readScene36} from './scenes36';
import {readPatterns} from "./patternsV3";
import {personal} from "./dayV2";
import {history22} from "./routine22";
import {cleanStart22} from "./start22";
import {cleanLife22} from "./life22";
import {cleanCanvas22} from "./canvas22";
import {cleanEdges22} from "./edges22";
import {cleanAutomation22} from "./workflow22";
import {profile22,cleanProfile22} from "./profile22";
import {emptyArchive, type Archive} from "./companion";
import {readIdentity} from "./identity";
import {validateMemory} from "./memory22";
import {emptyTrack,type Track} from "./projectTrack";
import {cleanRecords22} from "./records22";
import {cleanDev22} from "./dev22";
import {cleanTool22} from "./forge22";
import {blankWorld,kinds,types,type World,type Design,type Board,type Kind,type Resource} from "./living";
import {firstShelf,parseShelf,siteUrl} from "./workflows";
import {restoreWorkspace} from "./workspace";

function test(ok:unknown):asserts ok {if(!ok)throw Error("环境包含异常或不兼容的数据，已停止载入。")}
const str=(v:unknown,n=80000)=>{test(typeof v==="string"&&v.length<=n);return v};
const safeId=(v:string)=>{test(typeof v==="string"&&/^[\da-z_-]{1,86}$/i.test(v)&&!Object.hasOwn(Object.prototype,v));return v};
const stamp=(v:number)=>{test(Number.isSafeInteger(v)&&v>=0&&v<8640000000000000);return v};
function list<T>(v:T[],n=200){test(Array.isArray(v)&&v.length<=n);return v}
function uniqueIds(arr:{id:string}[]){test(new Set(arr.map(v=>v.id)).size===arr.length)}
function checkDesign(d:Design):Design{
  test(d&&["pine","ink","clay"].includes(d.style)&&d.cells?.length);
  const cells=list(d.cells,160).map(c=>{
    test(kinds.includes(c.kind)&&[4,6,8,12].includes(c.size)&&Number.isInteger(c.height)&&c.height>=240&&c.height<=960);
    const url=c.url?siteUrl(c.url):"";
    if(c.url)test(url&&c.kind==="web");
    return {id:safeId(c.id),kind:c.kind,size:c.size,height:c.height,title:str(c.title,60),...(url?{url}:{})};
  });
  uniqueIds(cells);
  const steps=list(d.steps,16).map(a=>{test(types.includes(a));return a});
  return {canvas:cleanCanvas22(d.canvas||""),automation:cleanAutomation22(d.automation||""),title:str(d.title,60),goal:str(d.goal,800),cells,steps,at:stamp(d.at),style:d.style,label:str(d.label,80)};
}
export function safeTrack(t:Track):Track{
  const entry=(s:Track["draft"])=>{
    const x=emptyTrack().draft;
    for(const k of Object.keys(x) as (keyof typeof x)[])x[k]=str(s[k]);
    return x;
  };
  return {draft:entry(t.draft),baseline:str(t.baseline,100),current:str(t.current,100),trials:list(t.trials,300).map(r=>({...entry(r),id:safeId(r.id),at:stamp(r.at)}))};
}
function board(b:Board){
  const design=checkDesign(b.design),past=list(b.past,24).map(checkDesign),future=list(b.future,24).map(checkDesign);
  const cells=new Map<string,Kind>();
  for(const d of [design,...past,...future])for(const c of d.cells){
    test(!cells.has(c.id)||cells.get(c.id)===c.kind);cells.set(c.id,c.kind);
  }
  const values:Record<string,string>={};
  for(const [id,kind] of cells){
    if(!Object.hasOwn(b.values,id))continue;
    const v=str(b.values[id],250000);
    values[id]=!v?"":kind==="life"?cleanLife22(v):kind==="records"?cleanRecords22(v):kind==="dev"?cleanDev22(v):kind==="forge"?cleanTool22(v):kind==="record"?JSON.stringify(safeTrack(JSON.parse(v))):v;
  }
  return {id:safeId(b.id),design,past,future,values,pinned:b.pinned===true,source:str(b.source,100),
    logs:list(b.logs,30).map(r=>({at:stamp(r.at),source:str(r.source,140),steps:str(r.steps,600),output:str(r.output,1600)}))};
}
export function readWorld(raw:unknown):World{
  if(raw==null)return blankWorld();
  const w=raw as World;
  test(w.version===22);
  const boards=list(w.boards,48).map(board);
  const resources=list(w.resources,320).map((r):Resource=>{
    test(["文档","源码","数据","网页摘录","笔记","结果","项目"].includes(r.type));
    return {id:safeId(r.id),type:r.type,text:str(r.text,120000),at:stamp(r.at),name:str(r.name,120),from:str(r.from,100)};
  });
  const skills=list(w.skills,60).map(s=>({id:safeId(s.id),name:str(s.name,80),value:cleanTool22(str(s.value,120000)),at:stamp(s.at)}));
  uniqueIds(boards);uniqueIds(resources);uniqueIds(skills);
  const heat:Record<string,number>={};
  for(const k of kinds)if(Number.isFinite(w.heat?.[k]))heat[k]=Math.max(0,Math.min(100,w.heat[k]));
  return {version:22,...(w.scene36?{scene36:readScene36(w.scene36)}:{}),...(w.patterns?{patterns:readPatterns(w.patterns)}:{}),personal:personal(w.personal),visits:history22(w.visits,boards.map(b=>b.id)),start:cleanStart22(w.start||""),edges:cleanEdges22(w.edges||""),profile:cleanProfile22(w.profile||""),boards,resources,skills,heat,launch:boards.find(b=>b.id===w.launch)?.id??"",last:boards.find(b=>b.id===w.last)?.id??"",
    adaptive:w.adaptive===true,keys:list(w.keys||[],9).map(k=>str(k,2100))};
}
export function safeArchive(a:Archive|null):Archive{
  if(!a)return emptyArchive();
  test(a.version===1);
  const area=(v:"learn"|"work"|"talk"|"life")=>{test(["learn","work","talk","life"].includes(v));return v};
  const style=(v:"probe"|"hint"|"direct")=>{test(["probe","hint","direct"].includes(v));return v};
  const projects=list(a.projects,500).map(p=>({
    key:safeId(p.key),updated:stamp(p.updated),name:str(p.name,200),area:area(p.area),code:str(p.code),notes:str(p.notes),
    source:{name:str(p.source.name,1024),text:str(p.source.text)},script:p.script===undefined?undefined:str(p.script),
    scriptInput:p.scriptInput===undefined?undefined:str(p.scriptInput),track:p.track?safeTrack(p.track):undefined,
    tasks:list(p.tasks,2000).map(t=>({text:str(t.text),done:t.done===true})),topic:str(p.topic),drafts:list(p.drafts,2000).map(x=>str(x)),
    turns:list(p.turns,4000).map(t=>{
      test(["user","assistant"].includes(t.role));
      return {role:t.role,text:str(t.text),at:stamp(t.at),area:t.area?area(t.area):undefined,style:t.style?style(t.style):undefined,
        stopped:t.stopped===true,tools:t.tools?.map(tool=>({name:str(tool.name,100),result:str(tool.result)}))};
    })
  }));
  return {version:1,projects,identity:readIdentity(a.portrait&&!a.identity?.rendering?{...a.identity,rendering:"portrait"}:a.identity),alias:str(a.alias||"",40),rules:str(a.rules,4000),
    portrait:a.portrait&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(a.portrait)?str(a.portrait,4000000):"",
    samples:list(a.samples||[],24).map(s=>({question:str(s.question,512),answer:str(s.answer,4096)})),
    votes:list(a.votes,500).map(v=>({area:area(v.area),style:style(v.style),good:v.good===true,at:stamp(v.at)}))};
}
export function inspectBundle(data:any,rollback=false){
  test(data&&data.format===22);
  const shelf=data.shelf?parseShelf(data.shelf):firstShelf();
  shelf.workspace=restoreWorkspace(shelf.workspace);
  const world=readWorld(data.world);
  const memory=validateMemory(data.memory);
  if(!rollback){
    // Imported environments cannot silently launch pages, enable learning or a floating character.
    if(world.personal)world.personal={...world.personal,timeStart:false,level:Math.min(2,world.personal.level)};
    if(world.scene36)world.scene36={...world.scene36,start:'desk',focus:''};
    world.start="";world.profile=JSON.stringify({...profile22(world.profile),global:false,model:"base",minimal:false});world.launch="";world.adaptive=false;world.edges="";shelf.workspace.start="desktop";shelf.workspace.learn=false;memory.enabled=false;
  }
  const archive=safeArchive(data.archive);
  if(!rollback&&archive.identity)archive.identity={...archive.identity,presence:false};
  return {format:22,world,shelf,archive,memory};
}
