import {isTask,type Command,type Payload} from "../protocol";
import type {WorldTask} from "../../worldNeeds";
import type {Reply} from "../platform/contract";
import type {ServiceEvent,Application} from "./ingress";
import type {sceneTime} from "./sceneTime";

type Clock=Pick<ReturnType<ReturnType<typeof sceneTime>["report"]>,"firstMs"|"finishMs"|"elapsedMs">;
type Scene="ask"|"module"|"create"|"compare"|"study"|"resources"|"plan"|"board"|"canvas"|Application;
type Activity=Pick<ServiceEvent,"family"|"scope"|"phase"> & Partial<Clock> & {
  revision?:number;
  scene:Scene;goal:number;intent:"new"|"resume"|"revise"|"explore";
  action:"task"|"resources"|"conversation"|"explore"|"create";
  outcome:"unknown"|"met"|"unmet"|"stopped";
  execution:"observed"|"verified"|"partial"|"failed";
  attention:"observe"|"quiet"|"adjust"|"retry";
  experience:"unknown"|"kept"|"used"|"difficulty"|"dismissed"|"approved"|"adjusted"|"reverted";
  gap:"none"|"reported"|"verification"|"incomplete";
  effort?:import("../platform/contract").Effort;
  target?:WorldTask;
  verifiedRevision?:number;
};
// Only the trusted project reader creates these objects. They carry no
// directory handle or session key and cannot be submitted over IPC.
export type DirectoryDelivery=Readonly<{owner:Readonly<{current:boolean;revision:number}>;revision:number}>;
export type EditorVersion=Readonly<{goal:number;revision:number;verifiedRevision:number}>;
type Key=string|DirectoryDelivery["owner"];
type Layout=Readonly<Record<string,string>>;
type Slot={row:Activity;expires:number;ticket?:string;decision?:string;layout?:Layout;changedAt?:number};
const lifetime=30*60_000;

// Accept only the closed choices checked in detail.ts. This private tuple is
// for matching a late export. Never copy a submitted map into an activity.
function layout(kind:string,raw:unknown):Layout{
  if(!raw||typeof raw!=="object")return {};
  const {view,order,width,hints}=raw as Payload;
  if(kind==="compare")return {
    ...(view==="all"||view==="changes"?{view}:{}),
    ...(order==="original"||order==="name"||order==="difference"?{order}:{})
  };
  if(kind==="study")return {
    ...(width==="standard"||width==="narrow"||width==="wide"?{width}:{}),
    ...(hints==="shown"||hints==="hidden"?{hints}:{})
  };
  return {};
}

// Window-local projection only. Never attach request material, the environment,
// file names, feedback tokens or host objects to an exported activity. Opaque
// receipt ids stay in the private index and cannot authorize an operation.
export class Activities {
  private readonly slots=new Map<Key,Slot>();
  private readonly turns=new Map<string,symbol>();
  private serial=0;
  constructor(private readonly now=()=>performance.now()){}
  private prune(){
    const time=this.now();
    for(const [key,item] of this.slots)
      if(item.expires<=time||typeof key!=="string"&&!key.current)this.slots.delete(key);
  }
  reset(){this.slots.clear();this.turns.clear();this.serial=0}
  remove(key:Key){this.slots.delete(key);if(typeof key==="string")this.turns.delete(key)}
  snapshot(){
    this.prune();
    return Array.from(this.slots.values(),({row})=>({...row}));
  }
  quiet(scene:string,receipt:unknown){
    this.prune();
    const slot=this.slots.get(scene);
    return !!slot?.ticket&&slot.ticket===receipt&&slot.row.attention==="quiet";
  }
  editor(req:Command,reply:Payload):EditorVersion|undefined{
    if(req.action!=="execute"&&req.action!=="detail")return;
    if(req.action==="detail"&&(!reply.recorded||req.event!=="change"&&req.event!=="undo"))return;
    const ticket=req.action==="execute"?reply.session:req.session;
    const slot=this.slots.get(req.kind);
    if(!ticket||!slot?.layout||slot.ticket!==ticket)return;
    const {goal,revision,verifiedRevision}=slot.row;
    if(revision&&verifiedRevision)return {goal,revision,verifiedRevision};
  }
  // Each dispatch has a single completion right, ordered by request arrival.
  // Supersession may leave a valid local computation but never a later record.
  begin(key:string){
    const turn=Symbol();
    this.turns.set(key,turn);
    this.slots.delete(key);
    return ()=>{
      if(this.turns.get(key)!==turn)return false;
      this.turns.delete(key);
      return true;
    };
  }
  private open(scene:Scene,e:ServiceEvent,action:Activity["action"],clock?:Clock):Activity{
    const {family,scope,phase,revision}=e;
    return {family,scope,phase,revision,scene,action,goal:++this.serial,
      intent:action==="explore"?"explore":"new",execution:"observed",outcome:"unknown",
      attention:"observe",experience:"unknown",gap:"none",
      ...(clock?{firstMs:clock.firstMs,finishMs:clock.finishMs,elapsedMs:clock.elapsedMs}:{})};
  }
  private put(key:Key,row:Activity,ticket?:unknown,decision?:unknown,layout?:Layout,changedAt?:number){
    this.prune();
    const prior=this.slots.get(key);
    const expires=prior?.ticket&&prior.ticket===ticket?prior.expires:this.now()+lifetime;
    this.slots.delete(key);
    this.slots.set(key,{row,expires,ticket:typeof ticket==="string"?ticket:undefined,
      decision:typeof decision==="string"?decision:undefined,layout,changedAt});
    while(this.slots.size>48)this.slots.delete(this.slots.keys().next().value!);
  }
  application(scene:Application,e:ServiceEvent,directory?:DirectoryDelivery){
    if(e.restricted)return;
    this.prune();
    const row=this.open(scene,e,scene==="voice"?"conversation":scene==="native"?"task":"resources");
    row.elapsedMs=Math.max(0,Math.round(this.now()-e.entered));
    if(!directory){this.put(scene,row);return}
    const {owner,revision}=directory;
    if(!owner.current||owner.revision!==revision)return;
    const prior=this.slots.get(owner)?.row;
    row.revision=revision;
    if(prior){
      row.goal=prior.goal;
      row.intent=prior.scene==="pickFolder"||prior.revision===revision?"resume":"revise";
    }
    this.put(owner,row);
  }
  answer(clock:Clock,e:ServiceEvent){
    this.put("ask",this.open("ask",e,"conversation",clock));
  }
  forgetResources(holds:(token:string)=>boolean){
    for(const [key,{row,ticket}] of this.slots)
      if(row.scene==="resources"&&ticket&&!holds(ticket))this.remove(key);
  }
  private module(req:Extract<Command,{action:"platform"}>,e:ServiceEvent,value:Reply){
    const key="module/"+req.taskId,prior=this.slots.get(key)?.row;
    if(["leave","forget","pause"].includes(req.event)){this.remove(key);return}
    if(value.design&&value.ok){
      const row=this.open("module",{...e,revision:value.design.version},"create");
      row.intent=req.event==="load"?"resume":req.event==="design"?"new":prior?"revise":"new";
      // A user edit creates a new target. Accepting a suggestion retains
      // the target and undo reinstates it even across multiple revisions.
      row.goal=value.goalVersion??value.design.version;
      this.put(key,row);
      return;
    }
    const c=value.cycle;
    if(!c||req.version!==c.version)return;
    if(req.event==="satisfied"||req.event==="unsatisfied"){
      if(!value.ok||!prior||prior.revision!==c.version||!c.evaluation||c.runId!==req.runId)return;
      const {feedback,attention}=c.evaluation;
      if(feedback!=="met"&&feedback!=="unmet")return;
      this.put(key,{...prior,phase:e.phase,attention,outcome:feedback,
        experience:feedback==="met"?"used":"difficulty",gap:feedback==="met"?"none":"reported",
        ...(c.evaluation.effort?{effort:c.evaluation.effort}:{})});
    }else if(req.event==="run"&&c.evaluation){
      const row=this.open("module",e,"task",c);
      row.goal=c.evaluation.goalVersion;
      if(prior&&prior.revision===c.version&&prior.goal===row.goal)row.intent="resume";
      row.execution=c.evaluation?.execution??(value.verified?"verified":value.partial?"partial":"failed");
      row.attention=c.evaluation?.attention??"observe";
      row.gap=row.execution==="verified"?"none":row.execution==="partial"?"incomplete":"verification";
      this.put(key,row);
    }
  }
  // Only accept evidence after the owning subsystem checked its receipt.
  // Saving, using, opening or passing verification cannot prove satisfaction.
  private feedback(key:string,req:Command,e:ServiceEvent,reply:Payload){
    const slot=this.slots.get(key);
    if(!slot||reply.recorded!==true)return;
    if(req.event==="forget"&&req.action==="outcome"&&req.session===undefined){this.remove(key);return}
    if(slot.ticket!==req.session||!slot.ticket)return;
    if(req.event==="forget"){this.remove(key);return}
    if(req.action==="detail"&&!slot.layout)return;
    if(slot.changedAt!==undefined&&e.entered<slot.changedAt)return;
    if(req.action==="outcome"&&req.event==="export"&&slot.layout&&req.kind!=="create"){
      const snapshot=layout(req.kind,req.snapshot);
      const fields=Object.keys(snapshot);
      // A previous save may complete after the user has changed this view.
      // The underlying journal can still credit individual matching fields.
      if(fields.length===2?fields.some(k=>snapshot[k]!==slot.layout?.[k]):slot.row.revision!==1)return;
    }
    const row:Activity={...slot.row,family:e.family,phase:e.phase,intent:"resume"};
    if(req.action==="detail"&&(req.event==="change"||req.event==="undo")){
      // The original computation passed verification. A later layout edit or
      // rollback is an observed UI change, not a verification of the new view.
      row.revision=(row.revision??1)+1;
      row.intent="revise";
      row.execution="observed";
      row.experience=req.event==="undo"?"reverted":"adjusted";
      row.attention="observe";
      const change=layout(req.kind,req.choices);
      const next=req.event==="undo"&&Object.keys(change).length!==1?{}:{...slot.layout,...change};
      this.put(key,row,slot.ticket,slot.decision,next,e.entered);
      return;
    }
    if(req.action==="resourceOutcome"){
      // ResourceSessions returns the state after a committed change. Undo
      // can restore a kept item, a dismissal, or no earlier preference.
      if(reply.session!==slot.ticket)return;
      row.revision=(row.revision??1)+1;
      row.intent="revise";
      row.experience=reply.dismissed===true?"dismissed":reply.kept===true?"kept":
        reply.useful===true||reply.observed===true?"used":"unknown";
      row.attention=reply.dismissed===true||reply.kept===true||reply.useful===true?"quiet":"observe";
      this.put(key,row,slot.ticket,slot.decision,undefined,e.entered);
      return;
    }
    switch(req.event){
      case "failed":row.experience="difficulty";row.gap="reported";row.attention="adjust";break;
      case "undo":row.experience="reverted";row.attention="quiet";break;
      case "dismiss":row.experience="dismissed";row.attention="quiet";break;
      case "export":case "keep":row.experience="kept";row.attention="quiet";break;
      case "solved":case "useful":row.experience="used";row.attention="quiet";break;
      case "unkeep":row.experience="unknown";row.attention="observe";break;
      case "active":
        if(row.experience!=="unknown")return;
        row.experience="used";break;
      case "success":case "reuse":case "used":row.experience="used";break;
      default:return;
    }
    this.put(key,row,slot.ticket,slot.decision,slot.layout,req.event==="active"?slot.changedAt:e.entered);
  }
  receive(req:Command,e:ServiceEvent,reply:Payload,clock?:Clock){
    if(e.restricted)return;
    this.prune();
    const decision=(reply.allocation as Payload|undefined)?.feedbackId;
    switch(req.action){
      case "adaptiveOutcome":{
        if(reply.recorded!==true||e.phase!=="evidence"||e.restricted||
          reply.rating!=="accepted"&&reply.rating!=="rejected")return;
        for(const [key,slot] of this.slots){
          if(slot.row.scene!==req.kind||slot.decision!==req.receipt)continue;
          const approved=reply.rating==="accepted";
          // Review only this decision. The original goal remains unevaluated.
          this.put(key,{...slot.row,family:e.family,phase:e.phase,intent:"resume",
            attention:approved?"quiet":"adjust",experience:approved?"approved":"difficulty",
            gap:approved?"none":"reported"},slot.ticket,undefined,slot.layout,slot.changedAt);
          return;
        }
        return;
      }
      case "platform":return this.module(req,e,reply as Reply);
      case "outcome":case "detail":return this.feedback(req.kind,req,e,reply);
      case "resourceOutcome":return this.feedback("resource/"+req.session,req,e,reply);
      case "execute":
        if(reply.verified===true)this.put(req.kind,{...this.open(req.kind,e,"task",clock),
          revision:1,verifiedRevision:1,execution:"verified"},reply.session,undefined,
          reply.detail===true&&reply.session?layout(req.kind,req.choices):undefined);
        return;
      case "resources":
        if(reply.ok&&typeof reply.session==="string")
          this.put("resource/"+reply.session,{...this.open("resources",e,"resources",clock),revision:1},reply.session,decision);
        return;
      case "plan":{
        if(reply.ok!==true||!isTask(reply.kind))return;
        const action=reply.resourceTopic?"resources":reply.kind==="create"||reply.kind==="board"?"create":"task";
        this.put("plan",{...this.open("plan",e,action,clock),target:reply.kind},undefined,decision);
        return;
      }
      case "composeBoard":
        if(reply.verified===true)this.put("board",{...this.open("board",e,"create",clock),execution:"verified"},undefined,decision);
        return;
      case "canvas":
        if(reply.ok&&req.event==="finish")this.put("canvas",this.open("canvas",e,"create",reply.serviceTurn as Clock));
        return;
    }
  }
}
