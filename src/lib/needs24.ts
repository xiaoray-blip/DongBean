import { webResource } from "./workflows";
import {byId} from "./workspace";
import {predict} from "./patternsV3";
import {activeMoments,topics,volume} from "./dayV2";
import type {World} from "./living";
import type {Shelf} from "./workflows";

// Local checkpoint only. The journal never stores a URL, file name, selection,
// question, generated text or action payload. No event can contain executable ops.
type Kind="plan"|"design"|"study"|"tool";
type Verdict="helped"|"failed"|"later"|"dismiss";
type Visit={app:string;at:number;start:boolean};
const reasons=["layout","interrupt","missing","readability","other"] as const;
type Reason=typeof reasons[number];
type Decision={id:string;at:number;outcome:Verdict|"trial";target?:string;board?:string;reason?:Reason};
type Issue={id:string;board:string;plan:string;reason:Reason;at:number};
type Journal={version:1;visits:Visit[];decisions:Decision[]};
type Suggestion={
  id:string;kind:Kind;title:string;apps:string[];reason:string;confidence:number;
  ids?:string[];sources?:string[];retryBoard?:string;timing?:{at:string;day:number}
};
const DAY=86400000;
const cooldown={dismiss:90*DAY,later:DAY,failed:7*DAY,helped:28*DAY,trial:14*DAY};
const internal=(s:unknown):s is string=>typeof s==="string"&&/^[\w-]{1,86}$/.test(s)&&!Object.hasOwn(Object.prototype,s);
const validReason=(s:unknown):s is Reason=>reasons.some(value=>value===s);
const base=(id:string)=>id.split("@",1)[0];
// The first claim keeps the legacy wire ID. A second board never steals
// that ID or inherits its decision, even when its sequence prefix is identical.
function scoped(decisions:Decision[],id:string,board?:string){
  if(!board)return id;
  const name=base(id);
  const prior=decisions.find(d=>d.board===board&&base(d.id)===name);
  if(prior)return prior.id;
  return id!==name||decisions.some(d=>d.id===name)?name+"@"+board:name;
}
function blocked(decisions:Decision[],id:string,at:number,board?:string){
  return decisions.some(d=>d.id===id&&(!board||board===d.board)&&at-d.at<cooldown[d.outcome]);
}
// Derive local calendar support at read time, without adding data to checkpoint v1.
// A burst of visits cannot create a second calendar day or time-of-day match.
function support(times:number[],hour:number){
  const days=new Set<number>(),near=new Set<number>();
  for(const at of times){
    const local=new Date(at);
    const day=Math.floor((at-local.getTimezoneOffset()*60000)/DAY);
    const diff=Math.abs(hour-local.getHours());
    days.add(day);
    if(diff<=1||diff===23)near.add(day);
  }
  return {days:days.size,near:near.size};
}
// One vote per local date, using the start of the chain, never its last
// step. Keep irregular or mixed workday/weekend routines unscheduled.
function timing(starts:number[]){
  const dates=new Map<string,Date>();
  for(const t of starts){
    const d=new Date(t);
    if(!dates.has(d.toDateString()))dates.set(d.toDateString(),d);
  }
  if(dates.size<2)return;
  const days=Array.from(dates.values());
  const weekend=days.filter(d=>[0,6].includes(d.getDay())).length;
  if(weekend&&weekend!==days.length)return;
  const minutes=days.map(d=>d.getHours()*60+d.getMinutes()).sort((a,b)=>a-b);
  if(minutes.at(-1)!-minutes[0]>30)return;
  const mark=Math.min(1425,15*Math.round(minutes[Math.floor((minutes.length-1)/2)]/15));
  const at=[Math.floor(mark/60),mark%60].map(n=>String(n).padStart(2,"0")).join(":");
  return {at,day:weekend?2:1};
}
const fresh=():Journal=>({version:1,visits:[],decisions:[]});
const known=(x:unknown):x is string=>typeof x==="string"&&!!byId(x);
const key=(kind:Kind,apps:string[])=>[kind,...apps].join(":");
const kinds=["plan","design","study","tool"];
const verdicts=["helped","failed","later","dismiss"];
function unpack(id:string){
  const [name,tag,...extra]=id.split("@");
  const [kind,...apps]=name.split(":");
  if(extra.length||tag!==undefined&&!internal(tag)||name.length>64||
     !kinds.includes(kind)||apps.length<1||apps.length>4||!apps.every(known))throw Error("需求标识无效。");
  return {kind:kind as Kind,apps};
}
function validBinding(id:string,target?:string,board?:string){
  const {kind}=unpack(id);
  if(target!==undefined&&!internal(target))return false;
  if(board===undefined)return !id.includes("@");
  if(!internal(board)||!target||id.includes("@")&&!id.endsWith("@"+board))return false;
  return kind==="plan"||kind==="design"&&target===board;
}
const labels=(apps:string[])=>apps.map(id=>byId(id)!.name).join(" → ");
function title(kind:Kind,apps:string[]){
  if(kind==="plan")return labels(apps);
  if(kind==="tool")return "搭建实验数据对比空间";
  if(kind==="study")return "对照两份资料，找出仍需验证的问题";
  return apps.map(x=>byId(x)!.name).join(" + ")+"工作区";
}
function recent(j:Journal,now:number):Journal{
  return {version:1,visits:j.visits.filter(v=>v.at<=now&&now-v.at<28*DAY).slice(-160),
    decisions:j.decisions.filter(v=>v.at<=now&&now-v.at<(v.outcome==="trial"?14:90)*DAY).slice(-96)};
}
export function needsEngine(clock:()=>number){
  let journal:Journal|undefined;
  let cut=true;
  function set(on:boolean){
    journal=on?(journal??fresh()):undefined;
    cut=true;
  }
  function resume(raw:unknown){
    if(raw===undefined){set(false);return}
    const data=raw as Journal;
    if(data?.version!==1||!Array.isArray(data.visits)||data.visits.length>160||
        !Array.isArray(data.decisions)||data.decisions.length>96)throw Error("需求档案无效。");
    const visits=data.visits.map(v=>{
      if(!known(v?.app)||!Number.isSafeInteger(v.at)||typeof v.start!=="boolean")throw Error("活动记录无效。");
      return {app:v.app,at:v.at,start:v.start};
    });
    const active=new Set<string>();
    const decisions=data.decisions.map(d=>{
      if(typeof d?.id!=="string"||d.id.length>151||!Number.isSafeInteger(d.at)||
          ![...verdicts,"trial"].includes(d.outcome)||!validBinding(d.id,d.target,d.board)||
          d.reason!==undefined&&(d.outcome!=="failed"||!validReason(d.reason)))throw Error("需求记录无效。");
      if(d.outcome==="trial"){
        const scope=base(d.id)+"@"+(d.board??"");
        if(active.has(d.id)||active.has(scope))throw Error("试用记录重复。");
        active.add(d.id);active.add(scope);
      }
      return {id:d.id,at:d.at,outcome:d.outcome,target:d.target,
        ...(d.board?{board:d.board}:{}),...(d.reason?{reason:d.reason}:{})};
    });
    journal=recent({version:1,visits,decisions},clock());cut=true;
  }
  function visit(app:string){
    if(!journal||!known(app))return;
    const at=clock();
    journal=recent(journal,at);
    const prev=journal.visits.at(-1);
    const start=cut||!prev||at-prev.at>45*60000;
    if(!start&&prev.app===app&&at-prev.at<60000)return;
    journal.visits.push({app,at,start});cut=false;
    journal.visits=journal.visits.slice(-160);
  }
  function view(w:World,shelf:Shelf,hidden=false){
    const now=clock(),time=new Date(now),level=hidden?0:volume(w.personal,time);
    const data=!hidden&&shelf.workspace?.learn&&journal?recent(journal,now):undefined;
    const {visits,decisions}=data??fresh();
    const metrics={observations:visits.length,helped:0,failed:0,later:0,dismiss:0};
    for(const d of decisions)if(d.outcome!=="trial")metrics[d.outcome]++;
    const trials=decisions.filter(d=>d.outcome==="trial").map(d=>{
      const {kind,apps}=unpack(d.id);
      return {...d,kind,title:title(kind,apps),apps};
    });
    const suggestions:Suggestion[]=[];
    const issues:Issue[]=[];
    const latest=new Map<string,Decision>();
    // Snoozing only delays a prompt. Only a later real decision supersedes the issue.
    for(const d of decisions)if(d.board&&d.outcome!=="later")latest.set(d.board,d);
    for(const [board,d] of latest){
      if(d.outcome!=="failed"||!d.reason||now-d.at>=7*DAY)continue;
      const flow=shelf.flows.find(f=>f.board===board);
      if(!flow||d.target!==flow.id&&d.target!==board||!w.boards.some(b=>b.id===board))continue;
      issues.push({id:d.id,board,plan:flow.id,reason:d.reason,at:d.at});
    }
    const result={enabled:!!data,level,suggestions,trials,metrics,issues};
    if(!data||level<2)return result;
    // Use the confirmed plan's actual apps when available. A broad topic is
    // only a fallback for schedules made before board-linked plans existed.
    const slots=w.personal?activeMoments(w.personal,time):[];
    const priority=new Set(slots.flatMap(slot=>{
      const flow=slot.id&&shelf.flows.find(f=>f.board===slot.id);
      return flow?flow.steps.map(step=>step.app.id):topics[slot.topic].links;
    }));
    const forecast=w.patterns?predict(w.patterns,now):undefined;
    const muted=new Set(forecast?.muted);
    const repairs=new Set<string>();
    const rank=(kind:Kind,apps:string[],reason:string,base:number,times:number[],
      extras:Partial<Pick<Suggestion,"ids"|"sources"|"retryBoard"|"timing">>={},id=key(kind,apps))=>{
      if(apps.some(app=>muted.has(app))||blocked(decisions,id,now,extras.retryBoard)||suggestions.some(s=>s.id===id))return;
      const similar=decisions.filter(d=>d.board===extras.retryBoard&&d.id.startsWith(kind+":")&&now-d.at<28*DAY);
      const adjustment=similar.reduce((n,v)=>n+(v.outcome==="helped"?5:v.outcome==="failed"?-10:v.outcome==="dismiss"?-4:0),0);
      const scheduled=extras.retryBoard?slots.some(s=>s.id===extras.retryBoard):apps.some(app=>priority.has(app));
      const {days,near}=support(times,time.getHours());
      // Patterns can rank eligible candidates, but cannot introduce a candidate
      // from activity that predates consent to needs discovery.
      const match=forecast?.ranked.find(row=>apps.includes(row.id));
      const sequence=apps.length>1&&forecast?.sequence.join(":")===apps.join(":");
      const affinity=days>=2?(sequence?5:Math.round(5*(match?.confidence??0))):0;
      const recurrence=Math.min(10,Math.max(0,days-1)*5)+(near>=2?9:0);
      const score=Math.min(98,base+(scheduled?12:0)+affinity+recurrence+Math.max(-24,Math.min(12,adjustment)));
      if(score<50)return;
      const pattern=near>=2?"，有 "+near+" 天在相近时段使用":days>=2?"，跨 "+days+" 天使用":"";
      suggestions.push({id,kind,apps,title:title(kind,apps),confidence:score,
        reason:reason+pattern+(scheduled?"，符合你安排的这个时段":"")+(adjustment>0?"，类似建议曾有帮助":""),...extras});
    };
    // Failed confirmed plans are explicit feedback, even on a new profile. A
    // suggestion is inert; the existing preview and confirmation gate still applies.
    for(const d of decisions.slice().reverse()){
      if(d.outcome!=="failed"||!d.id.startsWith("plan:")||now-d.at>=7*DAY)continue;
      if(d.reason&&d.reason!=="layout"||d.board&&latest.get(d.board)!==d)continue;
      const {apps}=unpack(d.id);
      const flow=d.target?shelf.flows.find(f=>f.id===d.target):undefined;
      const retryBoard=flow?.board;
      if(d.board&&retryBoard!==d.board)continue;
      const id=scoped(decisions,d.id.replace(/^plan:/,"design:"),retryBoard);
      if(repairs.has(id))continue;
      repairs.add(id);
      if(retryBoard){
        if(w.scene36?.locked.includes(retryBoard)||!w.boards.some(b=>b.id===retryBoard)||
           !w.personal?.moments.some(m=>m.id===retryBoard)||
           flow.steps.slice(0,4).map(s=>s.app.id).join(":")!==apps.join(":"))continue;
        rank("design",apps,"保留原来的进度和内容，换一种排列方式",86,[],{retryBoard},id);
      }else rank("design",apps,apps.length>1?"上次工作流不合用，可以改试并排工作区":"上次工作流不合用，可以改试独立工作区",86,[]);
    }
    // Count non-overlapping recurrences within each session. Private activity,
    // restart or long inactivity starts a new chain.
    const chains=new Map<string,{apps:string[];times:number[];starts:number[];end:number}>();
    for(let i=0;i<visits.length;i++){
      const a=visits[i];
      for(let len=2;len<=4&&len<=i+1;len++){
        const span=visits.slice(i-len+1,i+1);
        if(span.slice(1).some(v=>v.start))break;
        const apps=span.map(v=>v.app);
        if(new Set(apps).size!==apps.length)break;
        const k=apps.join(":");
        const row=chains.get(k)??{apps,times:[],starts:[],end:-1};
        if(i-len>=row.end){row.times.push(a.at);row.starts.push(span[0].at);row.end=i;chains.set(k,row)}
      }
    }
    for(const {apps,times,starts} of chains.values()){
      const count=times.length,last=times.at(-1)!;
      if(count<2||now-last>7*DAY||repairs.has(key("design",apps)))continue;
      const reason="近期有 "+count+" 次按这个顺序使用应用";
      const exists=shelf.flows.some(f=>f.steps.map(s=>s.app.id).join(":")===apps.join(":"));
      const score=49+Math.min(count,4)*3+apps.length*3+Math.floor(5*(1-(now-last)/(7*DAY)));
      const slot=timing(starts);
      const params=slot?{timing:slot}:{};
      if(apps.includes(webResource.id))rank("design",apps,reason,score,times,params);
      else if(!exists)rank("plan",apps,reason,score,times,params);
    }
    const uses=new Map<string,number[]>();
    for(const v of visits)if(now-v.at<7*DAY){
      const times=uses.get(v.app)??[];
      times.push(v.at);uses.set(v.app,times);
    }
    const study=uses.get("study")??[];
    if(study.length>=2&&w.resources.length>=2){
      const sources=w.resources.slice(0,2);
      rank("study",["study"],"近期多次阅读，可在本机比较资料",72,study,
        {ids:sources.map(s=>s.id),sources:sources.map(s=>s.name)});
    }
    const lab=[...(uses.get("lab")??[]),...(uses.get("physics")??[])];
    if(lab.length>=3)
      rank("tool",["lab","physics"],"多次进行了实验或计算，可先组合数据表与工具组件",75,lab);
    for(const [app,times] of uses){
      if(times.length<3&&support(times,time.getHours()).near<2)continue;
      rank("design",[app],"近一周已使用 "+times.length+" 次",52+Math.min(4,times.length)*3,times);
    }
    // Explicit corrections take precedence over passive discoveries.
    suggestions.sort((a,b)=>Number(repairs.has(b.id))-Number(repairs.has(a.id))||b.confidence-a.confidence);
    // A routine should not occupy the whole list with its own substeps.
    result.suggestions=suggestions.filter(a=>{
      if(repairs.has(a.id))return true;
      if(a.kind==="design"&&a.apps.length===1)
        return !suggestions.some(b=>b.apps.length>1&&b.confidence>=a.confidence&&b.apps.includes(a.apps[0]));
      return a.kind!=="plan"||!suggestions.some(b=>b.kind==="plan"&&
        b.apps.length>a.apps.length&&(":"+b.apps.join(":")+":").includes(":"+a.apps.join(":")+":"));
    }).slice(0,3);
    return result;
  }
  // Drop invalid trial references after undo, deletion, sync or a changed
  // plan. Completion changes alone keep the trial and never imply success.
  function reconcile(w:World,shelf:Shelf){
    if(!journal)return;
    journal.decisions=journal.decisions.filter(d=>{
      if(d.board&&!w.boards.some(b=>b.id===d.board))return false;
      if(!d.target||!d.board&&d.outcome!=="trial"&&d.outcome!=="failed")return true;
      const {kind,apps}=unpack(d.id);
      if(kind==="plan"){
        const flow=shelf.flows.find(f=>f.id===d.target);
        if(!flow||d.board&&flow.board!==d.board||flow.steps.slice(0,4).map(s=>s.app.id).join(":")!==apps.join(":"))return false;
        // Existing v1 checkpoints recorded a plan ID but no board scope.
        // Only a verified link may migrate it into the new scoped journal.
        if(!d.board&&internal(flow.board)&&w.boards.some(b=>b.id===flow.board))d.board=flow.board;
        return true;
      }
      return kind==="study"?w.resources.some(r=>r.id===d.target):w.boards.some(b=>b.id===d.target);
    });
  }
  function register(id:string,target?:string,board?:string){
    if(!journal||typeof id!=="string"||!validBinding(id,target,board))return;
    const at=clock();
    const data=recent(journal,at);
    id=scoped(data.decisions,id,board);
    if(blocked(data.decisions,id,at,board))return;
    journal=recent({...data,decisions:[...data.decisions,{id,at,outcome:"trial",target,...(board?{board}:{})}]},at);
    return id;
  }
  // Trusted callers pass a confirmed local plan ID, never a title or text.
  function enroll(apps:string[],target:string,board?:string):string|undefined{
    if(!journal||!Array.isArray(apps)||!apps.length||!internal(target))return;
    for(const app of apps)if(!known(app))return;
    return register(key("plan",apps.slice(0,4)),target,board);
  }
  function feedback(w:World,shelf:Shelf,id:unknown,outcome:unknown,reason?:unknown){
    if(!journal||typeof id!=="string"||typeof outcome!=="string"||!verdicts.includes(outcome)||
       reason!==undefined&&(outcome!=="failed"||!validReason(reason)))throw Error("请检查需求反馈。");
    const state=view(w,shelf);
    const choices=outcome==="dismiss"?[...state.trials,...state.suggestions]:
      outcome==="failed"||outcome==="helped"?state.trials:state.suggestions;
    if(!choices.some(v=>v.id===id))throw Error("此项已处理或未试用。");
    const trial=state.trials.find(t=>t.id===id);
    const board=trial?.board??state.suggestions.find(s=>s.id===id)?.retryBoard;
    const target=board?(trial?.target??board):outcome==="failed"&&id.startsWith("plan:")?trial?.target:undefined;
    const at=clock();
    journal=recent({...journal,decisions:[...journal.decisions.filter(d=>d.id!==id||d.outcome!=="trial"),
      {id,at,outcome:outcome as Verdict,...(target?{target}:{}),...(board?{board}:{}),...(validReason(reason)?{reason}:{})}]},at);
  }
  return {view,set,visit,trial:register,enroll,feedback,resume,reconcile,interrupt:()=>{cut=true},enabled:()=>!!journal,
    checkpoint:()=>journal?recent(journal,clock()):undefined};
}

