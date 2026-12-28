import {check,type Payload,type Runnable} from "../protocol";
import type {Host,Memory,ServiceAccess} from "../access";
import {assistanceMemory} from "../cycle/memory";
import {ServiceScheduler} from "../cycle/scheduler";
import {ListPreparation} from "./preparation";
import type {VerifiedRun} from "../execution";
import type {Allocation} from "../adaptive/assessment";
import {listProof,prepare,practice,starting,type Action,type Kind,type Offer,type Prepared,type Topic} from "./offers";
import {decide,neutral,type Experience,type Profile} from "./policy";

type Event="answered"|"inspect"|"ask"|"start"|"blocked"|"prepare"|"apply"|"dismiss"|"undo"|"complete"|"leave"|"pause"|"resume"|"status"|"forget";
export type Command=Payload&{action:"assist";kind:Kind;event:Event;topic?:Topic;assistId?:string;offerId?:string;index?:number};
type Delivery=VerifiedRun&{allocation:Allocation};
type Offered=Offer&{id:string};
type Window={
  id:string;kind:Kind;expires:number;revision:number;session?:string;
  afterDownload?:(tool:boolean)=>boolean;shownQuiz?:number;appliedQuiz?:number;
  experience:Experience;prepared:Prepared;list?:ListPreparation;shown?:Offered;applied?:Offered;
  // Generated exercise indices are local to one verified reading result.
  // Opening an exercise is not a hint and never owns an assisted answer.
  questions:Map<number,{attempts:number;answered:boolean}>;
  attempts:number;seen:boolean;executed?:boolean;accepted?:Offered;dismissed?:Offered;done:boolean;local:boolean;
};
type Changes="accepted"|"dismissed"|"pause"|"resume"|"undo"|"forget"|"read";
const lifetime=30*60_000;
const control=new Set<Event>(["status","pause","resume","forget"]);
const offerEvents=new Set<Event>(["prepare","apply","dismiss","undo"]);
const validId=(id:unknown)=>typeof id==="string"&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
function validate(req:Command){
  const {kind,event,assistId,offerId,topic,index}=req;
  check(["study","compare","create","media"].includes(kind));
  check(control.has(event)||offerEvents.has(event)||["start","inspect","ask","blocked","answered","complete","leave"].includes(event));
  const clip=kind==="media"&&event==="blocked";
  check(control.has(event)||event==="start"?assistId===undefined:clip&&assistId===undefined||validId(assistId));
  if(event==="answered")check(kind==="study"&&index!==undefined);
  check(offerEvents.has(event)?validId(offerId):offerId===undefined);
  check(topic===undefined||clip&&topic==="clip"||event==="start"&&(topic==="resources"||kind==="media"&&["first","clip","subtitle"].includes(topic)));
  check(index===undefined||(event==="blocked"||event==="answered"||event==="ask")&&kind==="study"&&Number.isSafeInteger(index)&&index>=0&&index<12);
}
const unknown:Profile={level:0,paused:false,persistent:false,actions:{}};
const silent=(kind:Kind,profile=unknown,reason="当前不需要额外帮助。",recorded=false)=>({
  ok:true,kind,mode:"silent" as const,paused:profile.paused,persistent:profile.persistent,reason,recorded
});

async function journal(host:Host,kind:Kind,event:Changes="read",offer?:Offered,current?:()=>boolean){
  try{
    const reply=await host.feedback({action:"assistSignals",agent:true,service:kind,event,
      ...(offer?{code:offer.action,token:offer.id}:{})},current?()=>check(current()):undefined);
    const memory=assistanceMemory(reply,kind);
    return {profile:memory?.profile??unknown,changed:memory?.changed===true,available:!!memory};
  }catch{return {profile:unknown,changed:false,available:false}}
}

export function experience(memory:Memory,kind:Runnable):Experience{
  if(!memory.enabled)return neutral;
  const row=memory.items.find(item=>item.service===kind);
  return row?{mastered:row.mastered===true,negative:row.negative>0,used:Math.min(5,row.positive),
    kept:row.ruleSource==="kept"}:neutral;
}

// The desk can signal intent and decline an offer. It cannot assert a model,
// a score, a verified result, a grant, a success or a duration.
export class OngoingService {
  private readonly active=new Map<Kind,Window>();
  private readonly generation=new Map<Kind,object>();
  private readonly paused=new Set<Kind>();
  private readonly controls=new Map<Kind,object>();
  private readonly ignored=new Map<Kind,Set<Action>>();
  private readonly lastHint=new Map<Kind,number>();
  private recentlyShown(kind:Kind){return this.now()-(this.lastHint.get(kind)??-Infinity)<60_000}
  constructor(private readonly now:()=>number=Date.now,private readonly scheduler=new ServiceScheduler()){}

  reset(){
    for(const slot of this.active.values())slot.list?.stop();
    this.active.clear();this.generation.clear();this.paused.clear();this.controls.clear();
    this.ignored.clear();this.lastHint.clear();
  }
  leave(kind:Kind){this.active.get(kind)?.list?.stop();this.active.delete(kind);this.generation.delete(kind)}
  private revoke(slot:Window){
    slot.revision++;
    slot.list?.stop();delete slot.list;
    delete slot.shown;delete slot.applied;delete slot.dismissed;
    delete slot.shownQuiz;delete slot.appliedQuiz;delete slot.afterDownload;
  }
  private lookup(kind:Kind){
    const current=this.active.get(kind);
    if(current&&current.expires<=this.now()){this.leave(kind);return}
    return current;
  }
  begin(kind:Runnable,appliedOfferId:unknown){
    const previous=this.lookup(kind);
    const applied=previous&&!previous.done&&previous.applied?.id===appliedOfferId?previous.applied:undefined;
    this.leave(kind);
    const owner={};
    if(!this.paused.has(kind))this.generation.set(kind,owner);
    return {owner,applied};
  }
  private open(kind:Kind,prepared:Prepared,history:Experience=neutral):Window{
    const slot:Window={kind,id:crypto.randomUUID(),prepared,experience:history,expires:this.now()+lifetime,
      attempts:0,questions:new Map(),seen:false,revision:0,done:false,local:true};
    this.active.set(kind,slot);
    return slot;
  }
  issue(req:Payload,run:Delivery,history:Experience,pending:ReturnType<OngoingService["begin"]>,receipt:string|undefined,host:Host,deadline:number){
    const {kind}=run;
    if(this.generation.get(kind)!==pending.owner||!run.verified)return;
    const slot=this.open(kind,prepare(run),history);
    slot.session=receipt;
    slot.local=run.allocation.source!=="cloud"||run.allocation.mode==="tool";
    const prior=pending.applied;
    if(prior?.action==="list"&&run.kind==="create"&&prior.rules?.join()===run.result.rules.join()){
      slot.applied=prior;slot.executed=true;slot.seen=true;
      if(slot.session)slot.afterDownload=host.afterDownload?.();
    }
    if(!this.paused.has(kind)&&performance.now()<deadline){
      const proof=listProof(run,req.text,req.explicit);
      if(proof){
        slot.list=new ListPreparation(this.scheduler);
        slot.list.stage(proof,host,deadline,!slot.seen&&!this.recentlyShown(kind)&&
          !history.negative&&!history.kept&&!this.ignored.get(kind)?.has("list"));
      }
    }
    return slot.id;
  }

  async outcome(kind:Runnable,session:unknown,event:unknown,host:Host,tool:boolean){
    if(event==="forget"){this.leave(kind);return}
    const slot=this.lookup(kind);
    if(!slot||!slot.session||slot.session!==session)return;
    if(event==="undo"||event==="failed"){
      this.leave(kind);
      if(slot.accepted)await journal(host,kind,"undo",slot.accepted);
      return;
    }
    // First-attempt mastery is a different signal from assisted completion.
    if(slot.done||!["export","keep"].includes(String(event)))return;
    const offer=slot.applied;
    if(offer?.action==="save"&&!tool)return;
    if(offer?.action==="list"&&!slot.executed)return;
    slot.done=true;slot.revision++;slot.list?.manual();
    if(!offer||!slot.local||this.paused.has(kind)||host.blocked())return;
    const supported=offer.action==="save"?event==="export"&&tool:
      offer.action==="list"?slot.executed:
      offer.action==="review"||offer.action==="changes"?event==="export":false;
    if(supported&&(event!=="export"||slot.afterDownload?.(tool))){
      slot.accepted=offer;
      await journal(host,kind,"accepted",offer,()=>this.lookup(kind)===slot&&slot.accepted===offer&&!this.paused.has(kind));
    }
  }

  receipt(kind:Kind,id:unknown){
    const slot=this.lookup(kind);
    return slot&&slot.id===id?slot.session:undefined;
  }
  async handle(req:Command,host:Host,access:ServiceAccess,quiet=false){
    validate(req);
    const {kind,event}=req;
    const unavailable={...silent(kind),ok:false,error:"暂时无法访问帮助设置，请稍后重试。"};
    if(access.restricted())return control.has(event)?unavailable:silent(kind);
    if(quiet&&event==="inspect")return silent(kind);
    const userEvent=event==="ask"||event==="start";
    const foreground=()=>!host.foreground||host.foreground();
    if(!control.has(event)&&!["leave","complete","undo","dismiss"].includes(event)&&!foreground())return silent(kind);

    if(event==="status"||event==="pause"||event==="resume"||event==="forget"){
      // Revocation is immediate. A lost ACK can make persistence uncertain
      // but cannot undo a local stop or release an older resume command.
      const command=event==="status"?undefined:{};
      if(command)this.controls.set(kind,command);
      if(event==="pause"){
        // A resume is permission for a new issue, never for an earlier
        // execution still waiting on its original memory or model read.
        this.generation.delete(kind);
        this.paused.add(kind);
        const slot=this.lookup(kind);
        if(slot)this.revoke(slot);
      }
      if(event==="forget"){
        this.leave(kind);this.ignored.delete(kind);this.lastHint.delete(kind);
      }
      const observed=this.lookup(kind),owner=this.controls.get(kind);
      const {profile,changed,available}=await journal(host,kind,event==="status"?"read":event,undefined,()=>{
        access.guard();
        return !access.restricted()&&this.controls.get(kind)===owner;
      });
      access.guard();
      if(command&&this.controls.get(kind)!==command||!available||access.restricted()||
        profile.persistent&&event!=="status"&&!changed)return {...unavailable,paused:this.paused.has(kind)};
      if(event!=="pause"&&profile.paused&&observed&&observed===this.lookup(kind)&&owner===this.controls.get(kind))this.revoke(observed);
      if((event==="resume"||event==="forget")&&!profile.paused)this.paused.delete(kind);
      return silent(kind,{...profile,paused:profile.paused||this.paused.has(kind)},
        event==="forget"?"已清除此类帮助的记录。":event==="pause"?"已暂停此类帮助。":"已检查当前帮助设置。",changed);
    }
    if(event==="start"){
      this.leave(kind);
      this.open(kind,starting(kind,req.topic));
    }
    const clip=kind==="media"&&event==="blocked";
    if(clip&&!req.assistId&&!this.lookup(kind))this.open(kind,starting(kind,"clip"));
    const slot=this.lookup(kind);
    if(!slot||event!=="start"&&!(clip&&!req.assistId)&&slot.id!==req.assistId)return silent(kind);
    if(event==="leave"){this.leave(kind);return silent(kind)}
    if(event==="complete"){slot.done=true;slot.revision++;slot.list?.manual();return silent(kind)}
    // Completion suppresses interruptions, not a fresh explicit request.
    if(slot.done&&userEvent){
      slot.done=false;slot.seen=true;
      delete slot.applied;delete slot.shown;delete slot.appliedQuiz;
    }
    if(slot.done||this.paused.has(kind))return silent(kind,{...unknown,paused:this.paused.has(kind)});
    const revision=++slot.revision;
    const current=()=>{
      access.guard();
      return !access.restricted()&&this.lookup(kind)===slot&&!slot.done&&slot.revision===revision&&!this.paused.has(kind);
    };
    const {profile,available}=await journal(host,kind);
    const prepared=slot.prepared;
    if(!available)return unavailable;
    if(!current())return silent(kind,profile);
    if(profile.paused){this.revoke(slot);return silent(kind,profile)}
    const state={ok:true,kind,assistId:slot.id,paused:false,persistent:profile.persistent};
    const muted=this.ignored.get(kind)??new Set<Action>();

    const question=kind==="study"&&(event==="blocked"||event==="answered"||event==="ask")
      ?req.index??(event==="blocked"?0:undefined):undefined;
    if(question!==undefined){
      const anchor=prepared.anchors[question];
      if(!Number.isInteger(anchor)||anchor<0||!foreground())return silent(kind,profile);
      const progress=slot.questions.get(question)??{attempts:0,answered:false};
      if(progress.answered)return silent(kind,profile);
      slot.questions.set(question,progress);
      if(event==="answered"){
        progress.answered=true;
        slot.seen=true;
        if(slot.shownQuiz===question||slot.shown?.action==="practice"&&slot.shown.index===question){
          delete slot.shown;delete slot.shownQuiz;
        }
        const offer=slot.applied;
        if(!offer||slot.appliedQuiz!==question)return silent(kind,profile);
        delete slot.applied;delete slot.appliedQuiz;
        if(!slot.local||!slot.session||!["practice","excerpt"].includes(offer.action))return silent(kind,profile);
        const saved=await journal(host,kind,"accepted",offer,current);
        access.guard();
        if(saved.changed)slot.accepted=offer;
        return silent(kind,profile,"这一题已完成。",saved.changed);
      }
    }

    if(offerEvents.has(event)){
      const offer=event==="undo"?slot.applied??slot.dismissed:slot.shown;
      if(!offer||offer.id!==req.offerId)return silent(kind,profile);
      if(event==="dismiss"||event==="undo"){
        const dismiss=event==="dismiss";
        const adjusting=dismiss||slot.dismissed?.id===offer.id;
        if(dismiss){muted.add(offer.action);slot.dismissed=offer}
        else{if(adjusting)muted.delete(offer.action);delete slot.dismissed;delete slot.applied}
        this.ignored.set(kind,muted);
        delete slot.shown;
        const saved=adjusting?await journal(host,kind,dismiss?"dismissed":"undo",offer,current):undefined;
        if(!current())return silent(kind);
        return {...silent(kind,profile,dismiss?"本次不再提示。":"已撤回这一步。",!!saved?.changed),...state};
      }
      if(!foreground())return silent(kind);
      if(event==="apply"){
        slot.applied=offer;slot.executed=false;delete slot.shown;delete slot.dismissed;
        slot.appliedQuiz=slot.shownQuiz;
        if(slot.session&&["save","review","changes"].includes(offer.action))slot.afterDownload=host.afterDownload?.();
        return {...state,mode:"execute",reason:"仅定位或预览这项操作，保留原内容。",offer:structuredClone(offer)};
      }
      return {...state,mode:"prepare",reason:"方案已在当前任务核验，等待你选择。",offer:structuredClone(offer)};
    }

    let options=prepared.candidates;
    if(clip){
      if(slot.attempts>=2||slot.dismissed)return silent(kind,profile);
      slot.attempts++;
      options=starting("media","clip").candidates.filter(item=>item.offer.action==="clip");
      if(slot.attempts===2){
        options[0].offer.title="先试一次短选段";
        options[0].offer.detail="先移到要保留的开头，设置起点。向后移动几秒再设置终点。终点要晚于起点，然后回放检查。";
      }
    }
    let attempts=clip?slot.attempts:0;
    if(question!==undefined){
      // Changing exercises retires the old ticket. Per-card limits survive
      // switching away and back, including when two cards share an excerpt.
      if(slot.shownQuiz!==question){delete slot.shown;delete slot.shownQuiz}
      if(slot.appliedQuiz!==question){delete slot.applied;delete slot.appliedQuiz}
      const progress=slot.questions.get(question)!;
      if(event==="blocked"){
        if(progress.attempts>=2||slot.dismissed)return silent(kind,profile);
        progress.attempts++;
      }
      attempts=Math.max(1,progress.attempts);
      const next=practice(prepared,question,attempts);
      options=next?[next]:[];
    }else if(kind==="study"&&slot.questions.size){
      const pending=prepared.anchors.findIndex((anchor,i)=>anchor>=0&&!slot.questions.get(i)?.answered);
      options=options.flatMap(item=>item.offer.action!=="practice"?[item]:pending<0?[]:
        [{...item,offer:{...item.offer,index:pending}}]);
    }
    if(!userEvent&&slot.applied&&event!=="blocked")return silent(kind,profile);
    const seen=event==="inspect"&&(slot.seen||this.recentlyShown(kind));
    if(slot.list&&foreground()){
      const extra=slot.list.take(userEvent,!seen&&profile.level>0&&!profile.actions.list?.dismissed&&
        !muted.has("list")&&!slot.experience.negative&&!slot.experience.kept);
      if(extra)options=[extra,...options];
    }
    const decision=decide(options,{kind,profile,experience:slot.experience,asked:userEvent,
      attempts,seen,localDismissed:muted});
    if(!decision||!foreground())return silent(kind,profile);
    const {mode,assessment,option}=decision;
    if(mode==="prepare")return {...state,mode,assessment,reason:"已在本机准备好，需要时可主动查看。"};
    const offer:Offered={id:crypto.randomUUID(),...option.offer};
    slot.shown=offer;slot.seen=true;
    slot.shownQuiz=question;
    if(!userEvent)this.lastHint.set(kind,this.now());
    return {...state,mode,assessment,offer:structuredClone(offer),goal:option.goal,reason:
      userEvent?"根据你这次的请求。":event==="blocked"?"按当前练习进度提供线索。":
      option.goal==="immediate"?"当前结果有需要核对的地方。":
      option.goal==="experience"?"可减少本次重复操作。":"已有可复用的本机步骤。"};
  }
}
