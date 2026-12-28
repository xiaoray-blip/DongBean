import type {inspectBundle} from "./environment22";
import {uid} from "./workflows";
import {canvasModes22,parseCanvas22,type CanvasKind22} from "./canvas22";
import {makePractice} from "./practiceCycle";
import {compareForCycle} from "./comparisonCycle";

type State=ReturnType<typeof inspectBundle>;
type Request=Record<string,unknown>;
type Confirm=(signal:AbortSignal,decision:Request)=>Promise<unknown>;
type Stage=(kind:string,preview:unknown,confirm:Confirm,active?:()=>boolean)=>unknown;

// These are composable methods, never mandatory startup modes or OS grants.
const paths={
  compare:["read","align","units"],
  learn:["hint","solo","transfer"],
  rest:["quiet","bookmark","choose"],
  layout:Object.keys(canvasModes22) as CanvasKind22[]
} as const;
type Aim=keyof typeof paths;
type Skill="ratio"|"average"|"percent";
type Scope={board:string;plan:string;steps:string[];aim:Aim;skill?:Skill};
type Bookmark={resource:string;offset:number;at:number};
type Repeat={days:number[];at:string;minutes:number};
type Saved=Scope&{versions:{method:string;at:number;mark?:Bookmark;repeat?:Repeat}[]};
type Trial={scope:Scope;id:string;until:number;method:string;verified:boolean;reuse:boolean;
  mark?:Bookmark;exercise?:ReturnType<typeof makePractice>;answered?:boolean};
const actions=["cycleStatus","cycleEnd","cyclePreview","cycleAnswer","cycleDecide","cycleUndo","cycleForget","cycleResume"];
export function isCycleOp(op:unknown){return typeof op==="string"&&actions.includes(op)}
function check(v:unknown,msg="请检查体验操作和参数。"):asserts v{if(!v)throw Error(msg)}
function allowed(r:Request,keys:string[]){
  check(Object.keys(r).every(k=>keys.includes(k)));
}
function only(r:Request,...keys:string[]){allowed(r,["op","request","private",...keys])}
const id=(v:unknown):v is string=>typeof v==="string"&&/^[a-zA-Z0-9_-]{1,86}$/.test(v)&&!Object.hasOwn(Object.prototype,v);
const skill=(v:unknown):v is Skill=>v==="average"||v==="percent"||v==="ratio";
const aim=(v:unknown):v is Aim=>typeof v==="string"&&Object.hasOwn(paths,v);
const millis=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
function scopeFor(state:State,board:unknown,goal:unknown,topic:unknown):Scope{
  check(id(board)&&aim(goal)&&state.world.boards.some(b=>b.id===board),"请先选择自己的工作空间。");
  check(goal==="learn"?skill(topic):topic===undefined,"请选择练习内容。");
  const flows=state.shelf.flows.filter(f=>f.board===board);
  check(flows.length<=1,"该空间有多个计划，请先分开。");
  const f=flows[0];
  const steps=f?f.steps.map(s=>s.key):state.world.boards.find(b=>b.id===board)!.design.cells.map(c=>c.id);
  return {board,plan:f?.id??board,steps,aim:goal,...(skill(topic)?{skill:topic}:{})};
}
function same(a:Scope,b:Scope){
  return a.board===b.board&&a.plan===b.plan&&a.aim===b.aim&&a.skill===b.skill&&
    a.steps.length===b.steps.length&&a.steps.every((v,i)=>v===b.steps[i]);
}
function stillValid(state:State,s:Scope){
  try{return same(s,scopeFor(state,s.board,s.aim,s.skill))}catch{return false}
}
function validMark(state:State,m:Bookmark){
  const resource=state.world.resources.find(r=>r.id===m.resource);
  return resource&&resource.at===m.at&&m.offset<=resource.text.length?resource:undefined;
}
function repeatOf(raw:unknown):Repeat{
  const r=raw as Repeat;
  check(r&&typeof r==="object"&&!Array.isArray(r));
  allowed(r,["days","at","minutes"]);
  check(["days","at","minutes"].every(k=>Object.hasOwn(r,k)));
  check(Array.isArray(r.days)&&r.days.length>0&&r.days.length<=7&&new Set(r.days).size===r.days.length&&
    Array.from(r.days).every(day=>Number.isInteger(day)&&day>=0&&day<=6));
  check(typeof r.at==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(r.at));
  check(Number.isInteger(r.minutes)&&r.minutes>=1&&r.minutes<=240);
  return {days:[...r.days].sort((a,b)=>a-b),at:r.at,minutes:r.minutes};
}
// Days refer to the local start day, including intervals extending into the
// next day. Skip a nonexistent local time at a daylight-saving transition.
function occurrence(rule:Repeat,now:number,skipped:number){
  const date=new Date(now),[hour,minute]=rule.at.split(":").map(Number);
  for(let delta=-1;delta<=14;delta++){
    const begin=new Date(date.getFullYear(),date.getMonth(),date.getDate()+delta,hour,minute);
    if(begin.getHours()!==hour||begin.getMinutes()!==minute||!rule.days.includes(begin.getDay()))continue;
    const until=+begin+rule.minutes*60000;
    if(until<=now||+begin<skipped)continue;
    return +begin<=now?{until,boundary:until}:{boundary:+begin};
  }
}
function progress(row:Saved){
  return row.aim==="rest"?paths.rest.findIndex(method=>method===row.versions.at(-1)?.method)+1:row.versions.length;
}
function summary(row:Saved){
  const index=progress(row),latest=row.versions.at(-1)!;
  return {board:row.board,plan:row.plan,aim:row.aim,skill:row.skill,baseline:latest.method,at:latest.at,
    accepted:row.versions.map(v=>v.method),next:row.aim==="layout"?undefined:paths[row.aim][index],
    ...(latest.repeat?{repeat:structuredClone(latest.repeat)}:{}),...(latest.mark?{resumeAvailable:true}:{})};
}
function restore(raw:unknown,state:State):Saved[]{
  if(raw===undefined)return [];
  const data=raw as {version:number;records:Saved[]};
  check(data?.version===1&&Array.isArray(data.records)&&data.records.length<=96,"体验记录无效。");
  allowed(data,["version","records"]);
  const clean:Saved[]=[];
  for(const row of data.records){
    check(row&&aim(row.aim)&&id(row.board)&&id(row.plan)&&Array.isArray(row.steps)&&row.steps.length<=160&&row.steps.every(id));
    allowed(row,["board","plan","steps","aim","skill","versions"]);
    check(row.aim==="learn"?skill(row.skill):row.skill===undefined);
    check(Array.isArray(row.versions)&&row.versions.length>0&&row.versions.length<=(row.aim==="layout"||row.aim==="rest"?8:3));
    for(const [i,v] of row.versions.entries()){
      check(v&&millis(v.at)&&typeof v.method==="string");
      allowed(v,["method","at","mark","repeat"]);
      if(v.repeat!==undefined){check(row.aim==="rest");repeatOf(v.repeat)}
      if(row.aim==="rest"){
        const prev=i?paths.rest.findIndex(m=>m===row.versions[i-1].method):-1;
        check(v.method===paths.rest[prev+1]||i>0&&v.repeat!==undefined&&v.method===paths.rest[prev]);
      }else check(row.aim==="layout"?Object.hasOwn(canvasModes22,v.method):v.method===paths[row.aim][i]);
      if(v.mark!==undefined){
        check(row.aim==="rest"&&v.method!=="quiet"&&v.mark&&id(v.mark.resource)&&millis(v.mark.offset)&&millis(v.mark.at));
        allowed(v.mark,["resource","offset","at"]);
      }
    }
    if(!stillValid(state,row))continue;
    check(!clean.some(v=>same(row,v)));
    clean.push(structuredClone(row));
  }
  return clean;
}

// Only user-approved, scope-bound methods travel into the encrypted local
// checkpoint. Preview handles, exercise text, answers and quiet timers never do.
export function createHumanCycle(clock:()=>number){
  let saved:Saved[]=[],trial:Trial|undefined,epoch=0;
  let rest:{scope:Scope;until:number}|undefined;
  let restingBoard:string|undefined;
  const skipped=new Map<string,number>();
  function scheduled(now:number){
    if(!restingBoard)return;
    const latest=saved.find(s=>s.aim==="rest"&&s.board===restingBoard)?.versions.at(-1);
    if(latest?.repeat)return occurrence(latest.repeat,now,skipped.get(restingBoard)??0);
  }
  function reset(){trial=undefined;rest=undefined;epoch++}
  function clear(){
    const now=clock(),until=scheduled(now)?.until;
    if(until&&restingBoard)skipped.set(restingBoard,until);
    reset();
  }
  function timing(){
    const t=live(),now=clock(),regular=scheduled(now);
    const temporary=t?.scope.aim==="rest"?t.until:rest?.until;
    const active=temporary&&temporary>now?temporary:undefined;
    const until=Math.max(active??0,regular?.until??0)||undefined;
    const boundary=Math.min(active??Infinity,regular?.boundary??Infinity);
    return {until,boundary:Number.isFinite(boundary)?boundary:undefined};
  }
  function nextBoundary(){return timing().boundary}
  function end(preserveQuiet:boolean){
    if(preserveQuiet&&trial?.scope.aim==="rest")rest={scope:trial.scope,until:trial.until};
    trial=undefined;epoch++;
  }
  function forget(){reset();saved=[];skipped.clear()}
  function live(){
    if(trial&&clock()>=trial.until)end(false);
    return trial;
  }
  function quiet(){return timing().until!==undefined}
  function reconcile(state:State){
    const w=state.world,board=w.scene36?.current||w.last;
    const locked=(id:string)=>w.scene36?.locked.includes(id);
    // A deliberate switch away ends a temporary rest. A recurring interval
    // remains restricted to its own board and can resume on a later return.
    if(restingBoard&&restingBoard!==board){
      if(rest?.scope.board===restingBoard)rest=undefined;
      if(trial?.scope.aim==="rest"&&trial.scope.board===restingBoard)end(false);
    }
    restingBoard=board&&!locked(board)?board:undefined;
    if(rest&&(!stillValid(state,rest.scope)||locked(rest.scope.board)))rest=undefined;
    if(trial&&(!stillValid(state,trial.scope)||locked(trial.scope.board)||trial.mark&&!validMark(state,trial.mark)))reset();
    for(const [key,until] of skipped)if(until<=clock()||!w.boards.some(b=>b.id===key))skipped.delete(key);
    saved=saved.filter(row=>stillValid(state,row));
    for(const r of saved)for(const v of r.versions)if(v.mark&&!validMark(state,v.mark))delete v.mark;
  }
  function status(){
    const t=live(),{until}=timing();
    return {quiet:!!until,quietUntil:until,active:t?{board:t.scope.board,aim:t.scope.aim,method:t.method,verified:t.verified,until:t.until}:undefined,
      retained:saved.map(summary)};
  }
  function layout(board:string){
    const t=live();
    if(t&&t.scope.board===board&&t.scope.aim==="layout")return t.method as CanvasKind22;
    return saved.find(s=>s.board===board&&s.aim==="layout")?.versions.at(-1)?.method as CanvasKind22|undefined;
  }
  function verify(state:State,t:Trial){
    const s=t.scope;
    if(s.aim==="rest"){
      const until=timing().until,applied=quiet()&&!!until&&until>=t.until;
      t.verified=applied&&(!t.mark||!!validMark(state,t.mark));
      return {quiet:applied,quietUntil:until,deferBackground:applied,autoOpen:false,mark:t.mark&&{...t.mark}};
    }
    const board=state.world.boards.find(b=>b.id===s.board)!;
    const before=parseCanvas22(board.design.canvas??"");
    const mode=layout(s.board);
    const effective=parseCanvas22(JSON.stringify({...before,kind:mode}));
    const preserved=JSON.stringify(before)===JSON.stringify({...effective,kind:before.kind});
    t.verified=effective.kind===t.method&&preserved&&board.design.cells.length>0;
    return {board:s.board,mode:effective.kind,source:before.kind,preserved,cells:board.design.cells.length};
  }
  function route(req:Request,state:State,enabled:boolean,stage:Stage,revision:()=>number,touch:()=>void){
    check(req.private===undefined||req.private===false,"隐私模式不读写体验记录。");
    reconcile(state);
    const active=live();
    if(req.op==="cycleStatus"){only(req);return status()}
    if(req.op==="cycleEnd"){only(req);clear();return {ended:true}}
    const before=revision(),generation=epoch,expires=clock()+600000;
    const valid=()=>before===revision()&&generation===epoch&&clock()<expires;
    function preview(kind:string,value:unknown,run:()=>unknown,extra=()=>true){
      return stage(kind,value,async (signal,r)=>{
        signal.throwIfAborted();
        only(r,"token");
        check(valid()&&extra(),"本轮已失效，请重新核对。");
        return run();
      },()=>valid()&&extra());
    }
    if(req.op==="cycleAnswer"||req.op==="cycleDecide"){
      check(active&&active.id===req.trial,"试用已结束，请重新预览。");
      if(req.op==="cycleAnswer"){
        only(req,"trial","answer");
        check(active.exercise&&!active.answered&&typeof req.answer==="string");
        const result=active.exercise.check(req.answer);
        active.answered=true;active.verified=result.correct;
        return result;
      }
      only(req,"trial","decision","helped","repeat");
      check(req.repeat===undefined||active.scope.aim==="rest"&&req.decision==="keep");
      if(req.decision==="once"||req.decision==="reject"){
        check(req.helped===undefined);
        end(req.decision==="once");
        return {ended:true,applied:false,...status()};
      }
      check(req.decision==="keep"&&req.helped===true,"仅在你明确认可后保留。");
      check(enabled,"请先明确允许习惯学习与需求发现。");
      const repeat=req.repeat===undefined?undefined:repeatOf(req.repeat);
      if(active.scope.aim==="rest"||active.scope.aim==="layout")verify(state,active);
      check(active.verified&&(!active.reuse||!!repeat),"本轮还没有通过验证的新方法。");
      const target=saved.find(v=>same(v,active.scope));
      check(active.scope.aim!=="rest"||!target||target.versions.length<8,"请先撤销旧的休息设置。");
      check(target||saved.length<96,"体验记录已满。");
      check(!state.world.scene36?.locked.includes(active.scope.board),"这个空间已锁定。");
      return preview("cycleKeep",{board:active.scope.board,aim:active.scope.aim,skill:active.scope.skill,method:active.method,
        prior:target?.versions.at(-1)?.method,localOnly:true,savePosition:!!active.mark,
        ...(repeat?{repeat:structuredClone(repeat)}:{}),
        ...(!repeat&&target?.versions.at(-1)?.repeat?{removeRepeat:true}:{})},()=>{
        const record=target??{...active.scope,versions:[] as Saved["versions"]};
        record.versions.push({method:active.method,at:clock(),...(repeat?{repeat}:{}),...(active.mark?{mark:active.mark}:{})});
        record.versions=record.versions.slice(-8);
        if(!target)saved.push(record);
        end(true);touch();
        return {applied:true,retained:true,...summary(record)};
      },()=>live()===active);
    }
    const scope=scopeFor(state,req.board,req.aim,req.skill);
    const previous=saved.find(v=>same(v,scope));
    const latest=previous?.versions.at(-1);
    if(req.op==="cycleUndo"||req.op==="cycleForget"){
      only(req,"aim","board","skill");
      check(previous&&latest,"没有可恢复的体验记录。");
      return preview(String(req.op),{...summary(previous),removeAll:req.op==="cycleForget"},()=>{
        reset();
        if(req.op==="cycleForget"&&scope.aim==="rest")skipped.delete(scope.board);
        if(req.op==="cycleUndo")previous.versions.pop();
        if(!previous.versions.length||req.op==="cycleForget")saved=saved.filter(v=>v!==previous);
        touch();return {applied:true,...status()};
      });
    }
    if(req.op==="cycleResume"){
      only(req,"aim","board");
      const mark=latest?.mark;
      check(mark&&scope.aim==="rest","没有获准的阅读位置。");
      const resource=validMark(state,mark);
      check(resource,"原资料已有变化，请重新选择。");
      return preview("cycleResume",{board:scope.board,resource:resource.id,offset:mark.offset},()=>({
        resource:resource.id,offset:mark.offset,excerpt:resource.text.slice(mark.offset,mark.offset+600)
      }));
    }
    check(req.op==="cyclePreview"&&!active,"请先结束正在试用的方案。");
    check(!state.world.scene36?.locked.includes(scope.board),"这个空间已锁定。");
    const args=scope.aim==="compare"?["ids"]:scope.aim==="rest"?["minutes","resource","offset"]:scope.aim==="layout"?["mode"]:["skill"];
    only(req,"aim","board","advance",...args);
    check(req.advance===undefined||typeof req.advance==="boolean");
    const base=latest?.method;
    const reuse=!!base&&req.advance!==true;
    let method=reuse?base:paths[scope.aim][previous?progress(previous):0];
    if(scope.aim==="layout"){
      if(reuse)check(req.mode===undefined);
      else{
        check(typeof req.mode==="string"&&Object.hasOwn(canvasModes22,req.mode));
        const b=state.world.boards.find(v=>v.id===scope.board)!;
        check(req.mode!==(base??parseCanvas22(b.design.canvas??"").kind),"当前已使用此排列。");
        method=req.mode;
      }
    }
    check(method,"当前已是最后一个经过验证的步骤，无须继续升级。");
    const minutes=req.minutes??30;
    check(typeof minutes==="number"&&Number.isInteger(minutes)&&minutes>=1&&minutes<=240);
    const ids=req.ids;
    if(scope.aim==="compare")check(Array.isArray(ids)&&ids.length===2&&ids[0]!==ids[1]&&ids.every(k=>id(k)&&state.world.resources.some(r=>r.id===k)),"请选择两份本地资料。");
    let mark:Bookmark|undefined;
    if(scope.aim==="rest"&&method!=="quiet"){
      if(req.resource!==undefined||req.offset!==undefined){
        const resource=state.world.resources.find(r=>r.id===req.resource);
        check(resource&&millis(req.offset)&&req.offset<=resource.text.length);
        mark={resource:resource.id,at:resource.at,offset:req.offset};
      }else mark=latest?.mark;
      check(mark&&validMark(state,mark),"请指定本轮要保留的阅读位置。");
    }else check(req.resource===undefined&&req.offset===undefined);
    return preview("cycleTry",{board:scope.board,aim:scope.aim,skill:scope.skill,baseline:base,method,reuse,minutes,
      ids,mark:mark&&{...mark},localOnly:true,keepAllowed:enabled&&(!reuse||scope.aim==="rest")},()=>{
      const t:Trial={scope,id:uid(),method,reuse,verified:false,until:clock()+minutes*60000,mark};
      let evidence:unknown;
      if(scope.aim==="compare"&&Array.isArray(ids)){
        const [a,b]=ids.map(k=>state.world.resources.find(r=>r.id===k)!);
        const out=compareForCycle(a.text,b.text,method as "read"|"align"|"units");
        t.verified=method==="read"?out.rows.length>0:method==="align"?out.stats.matched>0:out.stats.equal+out.stats.different>0;
        evidence={...out,sourceIds:ids};
      }else if(scope.aim==="learn"&&scope.skill){
        const seed=Number.parseInt(t.id.slice(0,7),16);
        t.exercise=makePractice(method as "hint"|"solo"|"transfer",scope.skill,seed);
        evidence={prompt:t.exercise.prompt,hint:t.exercise.hint};
      }
      if(scope.aim==="rest")rest=undefined;
      trial=t;
      if(scope.aim==="rest"||scope.aim==="layout"){
        try{evidence=verify(state,t)}catch(e){end(false);throw e}
      }
      return {trial:t.id,board:scope.board,method,verified:t.verified,until:t.until,evidence};
    });
  }
  return {route,status,clear,forget,quiet,nextBoundary,layout,reconcile,
    checkpoint:()=>saved.length?structuredClone({version:1,records:saved}):undefined,
    resume(raw:unknown,state:State){const rows=restore(raw,state);reset();skipped.clear();saved=rows;reconcile(state)}
  };
}
