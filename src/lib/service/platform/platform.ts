import type {Host,ServiceAccess} from "../access";
import {skipMaterial} from "../access";
import {check} from "../protocol";
import type {Capability,Design,Reply,Request,ModuleRef} from "./contract";
import {definition,request,values,versioned,type Catalog} from "./schema";
import {pureImplementation,registry} from "./registry";
import {plan,probe,prohibited} from "./planner";
import {acceptsPreference,designBudget,selectDesign,selectionTime,takeVerifiedCorrection,type DraftProvider} from "./selection";
import {decisionPreference} from "./decisionPreference";
import {bindContinuation} from "./comparison";
import {bindExecution,ViewMismatch,type Complete} from "./execute";
import {assess,defaultSignal,edges,improvements,record,researchAllowed,type Improvement,type Signal} from "./improve";
import {DeliveryPause} from "../cycle/window";
import {WaitExpired,waitUntil} from "../cycle/limits";
import {feedbackGuard} from "../cycle/acknowledgement";
import {commitWithin,confirmationLimit} from "../cycle/commit";
import {classify} from "../cycle/research/filter";
import {submitReview} from "../cycle/research/trainingReview";
import {benchmarkFor,qualifyStudy,inspectStudy,otherDomains,type Benchmark} from "./admission";
import {reportEffort} from "../cycle/lab/observation";
import {serviceInventory,strategy} from "../cycle/library";
import {refine} from "./refine";
import {TaskCycle,preference,type Pace} from "../cycle/decision";
import {precompute} from "../cycle/precompute";
import {bindGoal,EvaluationState} from "./evidence";
import {HostBinding,BindingChanged} from "./hostBinding";
import {budgetFor,ServiceScheduler} from "../cycle/scheduler";
import {bounded} from "../adaptive/proposal";

type Draft={design:Design;handoff:Reply["handoff"];blocked:Set<string>;adopted?:{id:string;token:string}[]};
type Plan=Draft&{pace?:Pace;target:ReturnType<typeof bindGoal>;binding:HostBinding};
type State={
  cycle:TaskCycle;last?:Reply["cycle"];urgent:boolean;domain:string;
  current:Plan;past:Plan[];review:EvaluationState;runs:number;ignored:Set<string>;paused:boolean;
  studyKey?:AbortController;control:Capability;next?:Improvement&{binding?:HostBinding};board?:string;until:number;domains:Set<string>;
  results:{cap:Capability;token:string}[];failures:number;shared?:boolean;
};
function invalidateStudy(state:State){
  const key=state.studyKey;
  delete state.studyKey;
  key?.abort(new Error("本次研究已取消。"));
}
// A newly discovered extension belongs to the offer, not yet to the
// installed plan. Its observed disappearance must also invalidate the
// old suggestion token when the same public identifier later returns.
function verifyOffer(state:State,catalog:Catalog){
  try{state.next?.binding?.verify(catalog)}
  catch{delete state.next}
}
const expires=()=>Date.now()+30*60_000;
// Apply the same boundary before cache lookup, inventory delays or optional
// reads. A field separator can be part of the sensitive pattern itself.
function isolatedInputs(design:Design,req:Request,host:Host){
  const parts=values(design,req).flatMap(row=>Object.values(row));
  const skip=(s:string)=>skipMaterial(s,text=>host.sensitive(text));
  try{return parts.some(skip)||parts.length>1&&skip(parts.join("\n"))}
  catch{return true}
}
const ref=(id:string,d:Design):ModuleRef=>({id,title:d.title,summary:d.summary});
const get=(catalog:Catalog,id:string)=>catalog.get(id)!.capability;
const asRecord=(raw:unknown):Record<string,unknown>=>
  raw&&typeof raw==="object"&&!Array.isArray(raw)?raw as Record<string,unknown>:{};

async function focus(host:Host){
  const value=await host.read("needContext").catch(()=>undefined);
  if(!value||typeof value!=="object"||Array.isArray(value))return {quiet:true};
  const view=asRecord(value);
  const journey=asRecord(view.journey),round=asRecord(journey.round);
  const next=asRecord(round.next).op,issue=asRecord(round.issue).op;
  return {quiet:!!(view.quiet||journey.quiet||asRecord(view.experience).quiet),
    next:typeof next==="string"?next:undefined,blocked:typeof issue==="string"?issue:undefined};
}

export class PlatformService{
  private readonly scheduler:ServiceScheduler;
  constructor(scheduler=new ServiceScheduler(),private readonly benchmark:Benchmark=()=>undefined,
    private readonly foregroundDemand?:()=>void){this.scheduler=scheduler}
  private readonly tasks=new Map<string,State>();
  private readonly pending=new Map<string,{controller:AbortController;passive:boolean}>();
  private readonly probes=new Map<string,AbortController>();
  private readonly modules=new Map<string,Design>();
  // A task id can return after expiry, eviction or reset. Never issue an old
  // revision again, and never retain the ids of closed tasks to achieve this.
  private revision=0;
  // Domains come exclusively from the finite host capability catalog. The
  // object identity also invalidates work across a pause followed by resume.
  private readonly domains=new Map<string,{paused:boolean}>();
  private readonly commands=new Map<string,{event:"pause"|"resume"}>();
  // A lost pause acknowledgement is not a resume. Hold the original
  // persistent scope even if a slow status poll returns the old state.
  private readonly pauseHolds=new Set<string>();
  private paused(state:State){
    return state.paused||[...state.domains].some(key=>this.domains.get(key)?.paused);
  }
  private silence(state:State){
    invalidateStudy(state);
    delete state.next;delete state.last;state.cycle.reset();state.review.reset();
  }
  private domainPause(domain:string,paused:boolean){
    if(!paused&&this.pauseHolds.has(domain))return;
    if((this.domains.get(domain)?.paused??false)===paused)return;
    this.domains.set(domain,{paused});
    if(!paused)return;
    for(const state of this.tasks.values()){
      if(state.domains.has(domain))this.silence(state);
      else if(state.next?.cap.domain===domain)delete state.next;
    }
  }
  private close(key:string){
    const state=this.tasks.get(key);
    if(state){invalidateStudy(state);state.cycle.reset()}
    this.probes.get(key)?.abort();this.probes.delete(key);
    this.pending.get(key)?.controller.abort();this.pending.delete(key);this.tasks.delete(key);
  }
  resetFeedback(){
    // A consent dialogue can be cancelled. Invalidate asynchronous results
    // and evidence, while retaining the edited schema and its undo history.
    for(const probe of this.probes.values())probe.abort();
    this.probes.clear();
    for(const job of this.pending.values())job.controller.abort();
    this.pending.clear();this.domains.clear();this.commands.clear();this.pauseHolds.clear();
    for(const state of this.tasks.values()){
      this.silence(state);
      state.results=[];state.failures=0;state.runs=0;
      for(const draft of [state.current,...state.past]){delete draft.adopted}
    }
  }
  reset(){
    this.resetFeedback();this.tasks.clear();this.modules.clear();
  }
  private async catalog(host:Host,signal:AbortSignal,board?:string){
    const rows=await registry(host,{signal,board});
    return new Map(rows.map(a=>[a.capability.id,a]));
  }
  async handle(req:Request,host:Host,access:ServiceAccess,observed?:import("../cycle/ingress").ServiceEvent):Promise<Reply>{
    const start=observed?.entered??performance.now(),startedAt=observed?.at??Date.now();
    request(req);
    const {taskId,event}=req;
    const ok={ok:true,taskId};
    if(event==="leave"){this.close(taskId);return ok}
    if(req.private||req.quiet||access.restricted()){
      this.tasks.get(taskId)?.cycle.gaps.clear();
      return {...ok,ok:false,mode:"silent",error:"隐私、静默或暂停时不读取工作模块。"};
    }
    const goal=req.goal?.trim()??"";
    if(goal&&host.sensitive(goal))return {...ok,accepted:false,clarify:"请移除凭据或个人信息，只描述操作和字段。"};
    // Read-only discovery never owns authority to run a module. Give it a
    // separate cancellation scope so a probe cannot cancel an active run.
    const discoveryBy=budgetFor({start,steps:1,ready:false,urgent:event==="probe"}).finishBy;
    if(event==="probe"){
      const probeJob=new AbortController();
      this.probes.get(taskId)?.abort();this.probes.set(taskId,probeJob);
      try{
        const catalog=await waitUntil(probeJob.signal,discoveryBy,s=>this.catalog(host,s,req.board));
        access.guard();probeJob.signal.throwIfAborted();
        return {...ok,accepted:!access.restricted()&&probe(goal,catalog)};
      }finally{if(this.probes.get(taskId)===probeJob)this.probes.delete(taskId)}
    }
    for(const [id,item] of this.tasks)if(item.until<=Date.now())this.close(id);
    let state=this.tasks.get(taskId);
    // A stale request must not interrupt the live revision's foreground call.
    if(versioned.has(event))check(state&&state.current.design.version===req.version&&(!observed||observed.revision===req.version),"模块已更改，请刷新。");
    // Several runs can share a design version. During inventory discovery
    // the previous receipt still exists, but no longer owns the foreground.
    // A current answer can still take priority over a passive status read.
    const answering=event==="satisfied"||event==="unsatisfied";
    const responding=event==="next"||event==="dismiss";
    if(answering||responding||event==="complete"){
      const job=this.pending.get(taskId);
      check(!job||job.passive,"当前操作尚未结束，请等待新的结果。");
      if(answering)check(state?.last?.outcome==="unknown"&&state.last.runId===req.runId&&
        state.last.evaluation?.feedback==="pending","这次运行已更新或已确认。");
      if(responding)check(state?.next?.suggestion.id===req.suggestionId,"该建议已过期。");
    }
    if(event==="run"||event==="design"||event==="revise"||event==="next"||event==="load")
      this.foregroundDemand?.();
    if(event.startsWith("study")){
      const active=state!,receipt=active.last,lab=active.cycle.lab;
      check(receipt?.canStudy&&receipt.runId===req.runId&&receipt.outcome==="unknown","该次研究邀请已失效。");
      if(event==="studyStop"){
        invalidateStudy(active);
        active.cycle.stopResearch();
        active.review.effort.clearHandoff();
        if(active.next?.recipe||active.next?.tool)delete active.next;
        delete receipt.researchUse;
        delete receipt.researchReturn;
        return {...ok,suggestion:structuredClone(active.next?.suggestion)};
      }
      if(event==="studyStatus")return {...ok,study:lab.status()};
      const ticket=new AbortController();
      const day=new Date().toDateString();
      const valid=()=>active.studyKey===ticket&&this.tasks.get(taskId)===active&&
        active.last===receipt&&receipt.canStudy===true&&receipt.outcome==="unknown"&&active.until>Date.now()&&new Date().toDateString()===day&&
        !active.review.quiet&&!this.paused(active)&&!access.restricted();
      const confirmed=()=>{access.guard();check(valid()&&host.foreground?.()===true,"本次研究已取消。")};
      check(!this.pending.has(taskId)&&host.foreground?.()===true&&lab.status()?.state!=="running",
        "请在本次服务结束后回到当前窗口。");
      invalidateStudy(active);
      active.studyKey=ticket;
      try{
        const train=event==="studyTrain";
        const qualify=(by:number)=>waitUntil(ticket.signal,by,token=>qualifyStudy(host,active.current.design,
          async()=>{
            const rows=await this.catalog(host,token,active.board);
            active.current.binding.verify(rows);
            if(valid())verifyOffer(active,rows);
            return rows;
          },receipt,()=>this.scheduler.load(),kind=>this.benchmark(kind,host,token,by),
          ()=>{token.throwIfAborted();confirmed()},profile=>active.cycle.inventory(profile)));
        let evidence=await qualify(discoveryBy);
        confirmed();
        const consent=evidence.context.goalVersion===evidence.context.version?host.confirmTrainingReview:undefined;
        if(train||consent){
          // A human decision is not compute time. Waiting for it must still
          // end on stop, session expiry or revision change. A new read after
          // consent never extends an execution or reuses pre-consent policy.
          const until=performance.now()+Math.max(0,active.until-Date.now());
          const promptBy=()=>Math.min(until,performance.now()+confirmationLimit);
          if(train)check(await waitUntil(ticket.signal,promptBy(),async signal=>host.confirmSyntheticTraining?.(signal))===true,
            "未授权本次合成训练。");
          confirmed();
          // This optional permission only shares a prior comparison. It
          // cannot run training, enable a candidate or grant studyTrain.
          const read=consent?await waitUntil(ticket.signal,promptBy(),consent).catch(()=>undefined):undefined;
          confirmed();
          const latest=await qualify(Math.min(until,budgetFor({steps:1,ready:false,urgent:false}).finishBy));
          confirmed();
          check(latest.topic===evidence.topic&&
            classify(latest.context.sample)?.key===classify(evidence.context.sample)?.key,"研究问题已更新。");
          evidence=latest;
          submitReview(evidence.context,read,confirmed);
        }
        active.cycle.gaps.submit(valid(),receipt,evidence.context);
        const proof=classify(evidence.context.sample);
        if(proof)reportEffort(evidence.context,active.review.effort.consume(receipt,proof.key));
        return {...ok,study:active.cycle.startStudy(evidence.topic,train,valid,evidence.context)};
      }catch(error){
        if(active.studyKey===ticket){invalidateStudy(active);active.cycle.gaps.clear();lab.stop()}
        throw error;
      }
    }
    if(event==="discard"){state!.cycle.cache.discardPreview();return ok}
    if(event==="precompute"){
      const active=state!;
      const restricted=()=>access.restricted()||this.tasks.get(taskId)!==active||this.paused(active)||
        active.review.quiet||active.until<=Date.now()||this.pending.has(taskId);
      active.cycle.cache.discardPreview();
      if(restricted()||host.foreground?.()!==true)return {...ok,accepted:false};
      return {...ok,accepted:precompute(this.scheduler,active.cycle.cache,active.current.design,req,host,restricted)};
    }
    // Passive inspection must not supersede an action or resurrect an old receipt.
    const passive=event==="inspect"||event==="status";
    if(passive&&this.pending.has(taskId))return {...ok,mode:"silent"};
    const bridge=host.platform;
    const controller=new AbortController(),signal=controller.signal;
    this.pending.get(taskId)?.controller.abort();
    this.pending.set(taskId,{controller,passive:passive&&!!state});
    const guard=()=>{
      access.guard();
      check(!signal.aborted&&!access.restricted()&&this.pending.get(taskId)?.controller===controller,"请求已经过期。");
      // An inventory, confirmation or adapter can return after the task's
      // lifetime. Revoke only the still-owned revision at the next boundary.
      if(state&&state.until<=Date.now()){
        if(this.tasks.get(taskId)===state)this.close(taskId);
        throw Error("请求已经过期。");
      }
    };
    const checkUser=()=>{guard();check(!host.foreground||host.foreground(),"请回到当前窗口确认。")};
    try{
      guard();
      if(event==="list"){
        const items=bridge?.list?await waitUntil(signal,discoveryBy,()=>bridge.list!()):[];
        guard();
        const modules=items.concat([...this.modules].map(([id,d])=>ref(id,d)));
        return {...ok,modules,scope:bridge?.list?"local":"session"};
      }
      if(event==="forget"){
        checkUser();
        const id=req.moduleId!;
        if(!this.modules.delete(id))check(bridge?.forget&&await commitWithin(signal,discoveryBy,guard,
          (token,confirming)=>bridge.forget!(id,token,confirming)),"没有删除模块。");
        guard();return ok;
      }
      const board=event==="design"||event==="catalog"?req.board:state?.board;
      // Confirm the user's current context before touching a host catalog
      // or a model. A failed read is not evidence that the room is active.
      const designing=event==="design"||event==="revise"||event==="inspect"&&!state;
      const context=designing?await waitUntil(signal,Math.min(discoveryBy,start+120),()=>focus(host)).catch(error=>{
        if(!(error instanceof WaitExpired))throw error;
      }):undefined;
      guard();
      if(designing&&!context)return {...ok,ok:false,mode:"silent",error:"未能及时确认当前交互状态。已有内容保持不变。"};
      if(context?.quiet)return {...ok,mode:"silent"};
      const paceHint=preference(goal);
      const catalogBy=designing?Math.min(discoveryBy,budgetFor({start,steps:1,ready:false,
        urgent:paceHint==="quick"||paceHint==="now",thorough:paceHint==="thorough",load:this.scheduler.load()}).firstBy-12):discoveryBy;
      // Before inventory returns we cannot assume any cached step is valid.
      // Bound discovery with the cold budget. Later planning may tighten the
      // deadline for a real hit, never extend it by restarting the clock.
      const initial=event==="run"&&state?state.cycle.decide(state.current.design,start,false,
        state.urgent,state.failures,Math.min(1,(this.pending.size-1)/4),goal):undefined;
      const isolated=event==="run"&&!!state&&isolatedInputs(state.current.design,req,host);
      if(isolated&&state)this.silence(state);
      let catalog:Catalog;
      const heldBeforePause=state&&this.pauseHolds.has(state.domain);
      try{
        // Pausing needs only the classification bound to this revision,
        // never the live execution registry. Invalidate before persistence.
        if(event==="pause"&&state){
          // An uncertain persistent write belongs to the whole domain.
          // A later confirmed resume from any view must release it once.
          state.paused=state.shared===false;
          this.silence(state);
          if(state.shared!==false){
            this.pauseHolds.add(state.domain);
            this.domainPause(state.domain,true);
          }
          catalog=new Map();
        }else catalog=await waitUntil(signal,initial?.finishBy??catalogBy,token=>this.catalog(host,token,board));
      }catch(error){
        guard();
        if(designing&&error instanceof WaitExpired)return {...ok,ok:false,mode:"guide",
          error:"未能及时确认当前能力目录，未生成新方案。已有内容保持不变。"};
        if(!initial||!state||!(error instanceof WaitExpired))throw error;
        state.cycle.reset();
        delete state.next;delete state.last;invalidateStudy(state);
        const receipt=initial.receipt("stopped",0,state.cycle);
        if(!isolated&&!this.paused(state)){
          receipt.evaluation=state.review.evaluate(state.current.target,req,startedAt,receipt,"failed");
          state.last=receipt;
        }
        return {...ok,ok:false,mode:"guide",verified:false,cycle:structuredClone(receipt),
          error:`未能在本轮时间内确认能力目录。未执行任何步骤，剩余 ${state.current.design.steps.length} 步，请稍后重试。`};
      }
      guard();
      const published=()=>[...catalog.values()].map(x=>structuredClone(x.capability));
      if(state&&board===state.board)verifyOffer(state,catalog);
      if(event==="catalog"){
        // Inspection may be the only observation of a removal before an
        // older version reappears. Still return the fresh directory.
        if(state&&board===state.board){
          try{state.current.binding.verify(catalog)}
          catch{this.silence(state)}
        }
        return {...ok,catalog:published()};
      }
      const prior=state?.current.design;
      // A design edit establishes a new binding. A control or undo must
      // remain possible even if a capability from the current plan is gone.
      if(state&&["run","save","next","resume","inspect"].includes(event)){
        try{state.current.binding.verify(catalog)}
        catch(error){this.silence(state);throw error}
      }
      if(event==="save"){
        checkUser();
        const design=definition(prior!,catalog,prior!.version);
        if(bridge?.save){
          const saved=await commitWithin(signal,discoveryBy,guard,(token,confirming)=>bridge.save!(design,token,confirming));
          guard();
          return {...ok,moduleId:saved.id,scope:"local"};
        }
        check(this.modules.size<50,"本次会话保存的模块已满。");
        const id=host.id();this.modules.set(id,design);
        return {...ok,moduleId:id,scope:"session"};
      }
      const switchTo=(draft:Draft&Partial<Pick<Plan,"target"|"pace">>,undo=false)=>{
        check(this.revision<Number.MAX_SAFE_INTEGER,"模块版本已用尽，请重新启动服务。");
        const design=definition(draft.design,catalog,this.revision+1);
        // A user edit establishes a new goal. An accepted extra step retains
        // the existing objective, and undo restores its historical binding.
        const pace=preference(goal)??(undo?draft.pace:
          (event==="revise"||event==="next")?state?.current.pace:undefined);
        const next={...draft,design,pace,target:draft.target??bindGoal(design),binding:new HostBinding(design,catalog)};
        this.revision=design.version;
        const control=structuredClone(get(catalog,next.design.steps[0].op));
        const domain=control.domain;
        const past=event==="design"||event==="load"?[]:undo?state!.past.slice(0,-1):
          [...(state?.past??[]),...(state?[state.current]:[])].slice(-12);
        const cycle=new TaskCycle(taskId,this.scheduler,"",pace);
        if(state){
          if(event==="next"&&next.target===state.current.target&&!this.paused(state)&&
             !state.review.quiet&&!access.restricted()&&host.foreground?.()===true&&
             design.steps.every(s=>!this.domains.get(get(catalog,s.op).domain)?.paused))
            state.cycle.cache.continueGoal(cycle.cache,taskId,state.current.design,design,catalog);
          invalidateStudy(state);
          state.cycle.reset();
        }
        const urgent=pace==="quick"||pace==="now";
        state={current:next,past,board,cycle,domain,urgent,control,domains:new Set(design.steps.map(s=>get(catalog,s.op).domain)),review:new EvaluationState(event),
          until:expires(),runs:0,paused:state?.paused??false,
          ignored:state?.ignored??new Set(),failures:0,
          results:state?.results.filter(r=>[...past,next].some(d=>d.adopted?.some(a=>a.id===r.cap.id)))??[]};
        this.tasks.set(taskId,state);
        // A newly opened design first checks the host's saved preference.
        // A load receives it through status or its first execution.
        if((event==="next"||event==="undo")&&!this.paused(state))cycle.prepare(next.design,catalog,access.restricted);
        if(this.tasks.size>24)this.close(this.tasks.keys().next().value!);
        return next;
      };
      if(event==="load"){
        const id=req.moduleId!;
        const design=this.modules.get(id)??await waitUntil(signal,discoveryBy,async()=>bridge?.load?.(id));
        guard();check(design,"找不到已保存的模块。");
        const draft=switchTo({design,blocked:new Set(),handoff:[]});
        return {...ok,design:structuredClone(draft.design),goalVersion:draft.target.version,mode:"prepare",catalog:published()};
      }
      if(designing&&context){
        const seed=goal||(!req.design&&context.next?"继续下一步":"");
        const priorDesign=event==="revise"?prior:undefined;
        const proposed=req.design?{design:req.design,handoff:state?.current.handoff}:
          plan(seed,catalog,{...context,active:req.active,cells:req.cells},priorDesign,req.source);
        const allow=req.allowLocalModel||/(?:用|请|让)(?:本机|内置)模型/.test(goal);
        let propose:DraftProvider|undefined;
        if(allow&&event!=="inspect"&&goal&&!req.design&&!prohibited(goal)&&bridge?.propose&&
           !/(?:不|禁止|别|取消|跳过|移除|排除|删除)/.test(goal)){
          checkUser();
          const local=published().filter(c=>c.available&&c.permission==="local");
          propose=(token,hint,confirming)=>bridge.propose!(goal,local,token,hint,confirming);
        }
        const demand={start,load:this.scheduler.load(),goal,propose};
        const baselineDesign=proposed.design;
        const principal=baselineDesign?.steps?.[0]&&catalog.get(baselineDesign.steps[0].op)?.capability;
        const stamp=principal&&this.domains.get(principal.domain);
        const live=()=>!!principal&&!stamp?.paused&&!this.commands.has(principal.domain)&&this.domains.get(principal.domain)===stamp&&
          (!state||!this.paused(state))&&!access.restricted()&&host.foreground?.()===true;
        let prefetched=false,reading:Awaited<ReturnType<typeof decisionPreference>>;
        if(principal&&baselineDesign&&!req.design&&event!=="inspect"&&!proposed.handoff?.length&&
          acceptsPreference(goal)&&live()&&baselineDesign.steps.every(step=>{
            const cap=catalog.get(step.op)?.capability;
            return cap?.id===step.op&&cap.domain===principal.domain&&cap.permission==="local"&&cap.available;
          })){
          // Move the existing primary read, never duplicate a slow read.
          // Bound it by both the original first-response time and 16 ms.
          const by=Math.min(designBudget(baselineDesign,demand).firstBy,performance.now()+16);
          if(performance.now()<by){
            prefetched=true;
            const current=state;
            const checkUse=current&&priorDesign&&!/改名|换名|重命名|更名|改称|换个名称|重新命名|别沿用|不要沿用/.test(goal)?
              (read:()=>import("../cycle/research/filter").Aggregate|undefined)=>
                current.review.effort.continuation(current.last,priorDesign,read):undefined;
            reading=await waitUntil(signal,by,token=>decisionPreference(host,principal,
              ()=>!token.aborted&&performance.now()<by&&live(),checkUse)).catch(()=>undefined);
            guard();
          }
        }
        if(baselineDesign&&priorDesign&&reading?.continuation)
          bindContinuation(baselineDesign,priorDesign,reading.continuation);
        const selected=await selectDesign(baselineDesign,priorDesign,catalog,
          {...demand,explicit:!!req.design,signal,guard,history:reading?.preference,historyLive:live,
            gap:"gap" in proposed?proposed.gap:undefined,handoff:!!proposed.handoff?.length});
        guard();
        const {selection}=selected;
        proposed.design=selected.design;
        const finish=()=>({...selection,...selectionTime(start,selection.firstMs,selection.finishMs)});
        if(!proposed.design)return {...ok,catalog:published(),clarify:selected.clarify??proposed.clarify,handoff:proposed.handoff,
          mode:event==="inspect"?"silent":"guide",selection:finish()};
        const blocked=new Set(state?.current.blocked??[]);
        for(const op of proposed.blocked??[])blocked.add(op);
        if(prior)for(const old of prior.steps)if(!proposed.design.steps.some(s=>s.op===old.op))blocked.add(old.op);
        const draft=switchTo({design:proposed.design,blocked,handoff:proposed.handoff});
        const cap=get(catalog,draft.design.steps[0].op);
        const before=this.domains.get(cap.domain);
        const readBy=Math.min(start+selection.firstMs-4,performance.now()+16);
        const profile=prefetched&&principal===cap?
          (stamp===before?reading?.profile:undefined):
          await waitUntil(signal,readBy,()=>decisionPreference(host,cap,()=>false))
            .then(result=>result?.profile).catch(()=>undefined);
        guard();
        if(profile?.persistent&&before===this.domains.get(cap.domain))this.domainPause(cap.domain,profile.paused);
        const created=this.tasks.get(taskId)!;
        created.shared=profile?.persistent;
        // Preserve just the correction category, never the design or its
        // name. A later research grant cannot cover an earlier decision.
        if(selection.repaired&&event!=="inspect"&&!proposed.handoff?.length&&
          researchAllowed(profile)&&!this.commands.has(cap.domain)&&before===this.domains.get(cap.domain)&&
          !this.paused(created)&&host.foreground?.()===true){
          let allowed=true;
          for(const other of otherDomains(draft.design,catalog,cap.domain)){
            const snapshot=this.domains.get(other.domain);
            const policy=await waitUntil(signal,Math.min(readBy,start+selection.firstMs),
              ()=>record(host,other,"read")).catch(()=>undefined);
            guard();
            if(!researchAllowed(policy)||this.commands.has(other.domain)||this.domains.get(other.domain)!==snapshot){
              allowed=false;break
            }
          }
          created.cycle.gaps.note(allowed&&!this.paused(created)&&host.foreground?.()===true,
            draft.design.version,()=>takeVerifiedCorrection(selected));
        }
        if(profile&&!this.paused(created)&&!profile.paused)created.cycle.prepare(draft.design,catalog,access.restricted);
        const guided=/教我|跟着学|一步步|带我/.test(goal);
        const basis=selection.repaired?"已根据上一步的输出核对列名，并在两组本机样例上复验。":
          selection.reason==="immediate"?"按本次要求直接选用已匹配的本机方案。":
          selection.reason==="cost"?"考虑当前负载和剩余时间，本次直接采用已匹配的本机方案。":
          selection.reason==="preparing"?"本机模型正在加载。本次沿用规则方案，未发送目标。":
          selection.reason==="agreed"?"内置模型独立选出的步骤与本机方案一致。":
          selection.reason==="contract"?"提案未保留原要求，沿用已核验的结构。":
          selection.reason==="deadline"?"提案超时，沿用本机方案。":
          selection.eligible===2?(selection.source==="model"?"比较两份方案后采用本机模型提案。":"比较两份方案后保留原设计。"):"";
        return {...ok,design:structuredClone(draft.design),goalVersion:draft.target.version,catalog:published(),handoff:draft.handoff,
          mode:event==="inspect"?"prepare":guided?"guide":"create",
          reason:basis+(guided?"先核对输入，再按依赖顺序运行。完成后可以逐步核对结果。":"先核对输入和步骤，运行只处理当次材料。"),
          assessment:assess(cap,profile??defaultSignal(),draft.design,true,"immediate"),selection:finish()};
      }
      check(state&&prior,"当前工作模块已结束。");
      const update=(draft:Plan)=>({...ok,mode:"collaborate" as const,design:structuredClone(draft.design),
        goalVersion:draft.target.version,handoff:draft.handoff});
      // Recording a correction must not hold the user's action hostage.
      // Share one small budget across all adopted parts. Never replay a
      // timed-out write or allow a late reply to override a newer revision.
      const feedbackBy=Math.min(discoveryBy,performance.now()+100);
      const correction=async(cap:Capability,kind:"undo"|"dismissed",token:string)=>{
        const confirmed=await waitUntil(signal,feedbackBy,owner=>
          record(host,cap,kind,feedbackGuard(owner,feedbackBy,guard),token))
          .then(()=>true,()=>false);
        guard();
        return confirmed;
      };
      if(event==="undo"){
        let unconfirmed=false;
        const old=state.past.at(-1);check(old,"没有更早的设计。");
        old.binding.verify(catalog);
        definition(old.design,catalog,old.design.version);
        for(const {id:adopted} of state.current.adopted??[]){
          state.ignored.add(adopted);
          const receipt=state.results.find(item=>item.cap.id===adopted);
          if(receipt&&!(await correction(receipt.cap,"undo",receipt.token)))unconfirmed=true;
        }
        return {...update(switchTo(old,true)),...(unconfirmed?{feedbackUnconfirmed:true as const}:{})};
      }
      const primary=event==="pause"?state.control:catalog.get(prior.steps[0].op)?.capability;
      check(primary,"原能力已移除，请重新设计。");
      if(event==="pause"||event==="resume"||event==="status"){
        const domain=state.domain,before=this.domains.get(domain);
        const pending=this.commands.get(domain);
        const command=event==="status"?undefined:{event};
        if(command)this.commands.set(domain,command);
        let profile:Signal|undefined;
        try{
          // Do not withdraw a confirmed setting merely because its view
          // closed. A missing acknowledgement cannot allow help to resume.
          const ackBy=Math.min(discoveryBy,performance.now()+100);
          const current=()=>{
            access.guard();
            check(!access.restricted()&&this.commands.get(domain)===command,"帮助设置已更新，请刷新。");
          };
          profile=await waitUntil(command?new AbortController().signal:signal,ackBy,owner=>
            event==="status"?record(host,primary,"read"):
            record(host,primary,event,feedbackGuard(owner,ackBy,current)));
          if(command&&!profile)throw new WaitExpired();
          // Closing the issuing view does not undo a host-confirmed preference.
          // A profile reset or a newer write, however, supersedes its reply.
          if(command&&profile?.persistent){
            current();
            if(pending?.event==="pause"&&!profile.paused)this.domainPause(domain,true);
            if(event==="pause"&&!profile.paused)throw new WaitExpired();
            if(event==="resume"&&profile.paused===false)this.pauseHolds.delete(domain);
            this.domainPause(domain,profile.paused);
          }else if(command&&profile?.persistent===false&&event==="pause"&&state.shared===undefined&&
            !pending&&!heldBeforePause&&this.commands.get(domain)===command){
            // A previously unknown setting proved to be task-local.
            state.paused=true;
            this.pauseHolds.delete(domain);
            this.domainPause(domain,false);
          }
        }catch(error){
          guard();
          if(event!=="pause"||this.commands.get(domain)!==command)throw error;
          return {...ok,paused:true,feedbackUnconfirmed:true,scope:state.shared?"local":"session"};
        }finally{
          if(command&&this.commands.get(domain)===command)this.commands.delete(domain);
        }
        guard();check(profile,"暂时无法读取帮助设置。");
        state.shared=profile.persistent;
        if(!command&&profile.persistent&&before===this.domains.get(domain))this.domainPause(domain,profile.paused);
        if(event!=="status")state.paused=!profile.persistent&&event==="pause";
        for(const cap of otherDomains(prior,catalog,domain)){
          const stamp=this.domains.get(cap.domain);
          const policy=await waitUntil(signal,discoveryBy,()=>record(host,cap,"read")).catch(()=>undefined);
          guard();
          if(policy?.persistent&&stamp===this.domains.get(cap.domain))this.domainPause(cap.domain,policy.paused);
        }
        const blockedDomains=[...state.domains].filter(key=>key!==domain&&this.domains.get(key)?.paused);
        const paused=state.paused||!!this.domains.get(domain)?.paused||(!profile.persistent&&profile.paused);
        if(paused||blockedDomains.length)this.silence(state);
        else if(!profile.research)state.cycle.learn(undefined,access.restricted);
        return {...ok,paused,...(blockedDomains.length?{blockedDomains}:{}),level:profile.level,scope:profile.persistent?"local":"session"};
      }
      if(event==="dismiss"||event==="next"){
        const next=state.next;
        check(next&&next.suggestion.id===req.suggestionId&&!this.paused(state)&&
          !this.domains.get(next.cap.domain)?.paused,"该建议已过期。");
        if(event==="next"){
          checkUser();
          if(next.recipe||next.tool){
            const live=()=>next.tool?state!.cycle.runtime()===next.tool:state!.cycle.workflow()===next.recipe;
            const requireLive=(valid:unknown,message:string,revoked=false)=>{
              if(valid)return;
              if(state?.next===next){
                delete state.next;
                if(revoked)state.cycle.stopResearch();
                else state.cycle.modules.reset();
              }
              check(false,message);
            };
            requireLive(live(),"研究候选已过期。");
            const source=await waitUntil(signal,discoveryBy,()=>record(host,primary,"read"));
            checkUser();
            const data=researchAllowed(source)&&source.researchSample
              ?classify(source.researchSample):undefined;
            requireLive(data&&data.goal===(next.recipe?.question??next.tool?.goal)&&
              state.cycle.currentEvidence(data.key)&&state.next===next&&live(),
              "研究依据已变化，请重新运行。",true);
            for(const cap of next.parts??[]){
              const adapter=catalog.get(cap.id);
              requireLive(adapter&&pureImplementation(adapter),"组合所需的能力已变化。");
              const policy=await waitUntil(signal,discoveryBy,()=>record(host,cap,"read"));
              checkUser();
              requireLive(researchAllowed(policy)&&policy.level>=3&&
                !policy.actions[cap.op]?.dismissed&&!policy.actions[cap.op]?.failed&&
                next===state.next&&!this.paused(state)&&live(),
                "组合所需的帮助设置已变化。",!researchAllowed(policy));
            }
          }
          return update(switchTo({...state.current,design:next.proposal,
            adopted:(next.parts??[next.cap]).map(cap=>({id:cap.id,token:host.id()}))}));
        }
        for(const part of next.parts??[next.cap])state.ignored.add(part.id);
        delete state.next;
        state.cycle.modules.reset();
        const confirmed=await correction(next.cap,"dismissed",next.suggestion.id);
        return {...ok,mode:"silent",...(!confirmed?{feedbackUnconfirmed:true as const}:{})};
      }
      if(event==="satisfied"||event==="unsatisfied"){
        checkUser();
        const last=state.last;
        check(!this.paused(state)&&last&&last.outcome==="unknown"&&last.runId===req.runId&&
          last.evaluation?.feedback==="pending","这次运行已更新或已确认。");
        const met=event==="satisfied";
        if(req.effort!==undefined){
          const current=state,until=Math.min(discoveryBy,performance.now()+100);
          const live=()=>{checkUser();check(host.foreground?.()===true&&current.last===last&&
            !this.paused(current)&&last.outcome==="unknown"&&last.canCompareEffort===true)};
          live();
          const allowed=await waitUntil(signal,until,token=>inspectStudy(host,prior,catalog,
            ()=>{token.throwIfAborted();live()},profile=>current.review.effort.eligible(last,profile))).catch(()=>false);
          live();
          check(allowed===true&&performance.now()<=until,"体验比较已失效，请重新运行或跳过比较。");
        }
        state.review.effort.answer(last,met,req.effort);
        last.evaluation=state.review.answer(last.evaluation,met,req.effort);
        if(state.current.adopted?.length&&state.past.length&&state.review.versionAdvice)
          last.versionAdvice="review-previous";
        last.outcome=met?"met":"unmet";
        delete state.next;
        invalidateStudy(state);delete last.canStudy;
        state.cycle.reset();
        if(!met)state.cycle.prepare(prior,catalog,access.restricted,2);
        return {...ok,mode:met?"silent":"guide",cycle:structuredClone(last)};
      }
      if(event==="complete"){
        if(state.next)for(const part of state.next.parts??[state.next.cap])state.ignored.add(part.id);
        delete state.next;
        state.cycle.modules.reset();
        // Hiding an offer is neither a rejection nor a confirmed outcome.
        return {...ok,mode:"silent",cycle:structuredClone(state.last)};
      }
      if(event==="inspect"){
        const suggestion=this.paused(state)?undefined:state.next?.suggestion;
        return {...ok,cycle:structuredClone(state.last),mode:suggestion?.mode??"silent",suggestion:structuredClone(suggestion)};
      }
      check(event==="run");
      checkUser();
      if(isolated&&prior.steps.some(step=>get(catalog,step.op).permission!=="local"))
        return {...ok,ok:false,mode:"silent",error:"当前材料仅可在本地处理。请移除敏感内容后再调用扩展。"};
      // A setting may have changed in another view after a preview or a
      // persisted run. Check all participating domains concurrently, before
      // looking up old material. No response is not permission to reuse it.
      let unresolved=false;
      let currentPolicy:Map<string,Signal|undefined>|undefined;
      if(!isolated&&!this.paused(state)&&state.cycle.cache.needsPolicy(state.shared===true)){
        const before=new Map(this.domains),stored=state.shared===true;
        // A late catalog misses T6, but it need not silently turn off an
        // authorized delivery. A fresh read still has at most 16 ms and
        // cannot consume the last 16 ms reserved for completing the run.
        const now=performance.now();
        const until=Math.min(now+16,now<initial!.firstBy?initial!.firstBy:initial!.finishBy-16);
        const checked=await Promise.all([primary,...otherDomains(prior,catalog,primary.domain)].map(
          async cap=>({domain:cap.domain,profile:await waitUntil(signal,until,
            ()=>record(host,cap,"read")).catch(()=>undefined)})));
        checkUser();
        currentPolicy=new Map(checked.map(({domain,profile})=>[domain,profile]));
        for(const {domain,profile} of checked){
          if(before.get(domain)!==this.domains.get(domain)||this.commands.has(domain))unresolved=true;
          else if(profile?.paused===true&&profile.persistent===true)this.domainPause(domain,true);
          else if(profile?.paused!==false||stored&&profile.persistent!==true)unresolved=true;
        }
        if(unresolved)this.silence(state);
      }
      const studyOffer=state.cycle.beginRun(prior.version,state.current.target.version);
      invalidateStudy(state);
      state.cycle.cache.cancelPreview();
      delete state.next;
      delete state.last;
      const current=state,cycle=current.cycle;
      const policies=new Map(this.domains);
      const enabled=(domain:string)=>!this.domains.get(domain)?.paused&&policies.get(domain)===this.domains.get(domain);
      const active=()=>!isolated&&!unresolved&&!current.paused&&[...current.domains].every(enabled);
      const readyForHelp=()=>active()&&!current.review.quiet;
      const pace=preference(goal)??state.current.pace;
      const inspectBy=Math.min(initial?.firstBy??discoveryBy,performance.now()+(pace==="quick"?15:45));
      // If the catalog arrived after T6, do not start a model probe or
      // another policy request. A same-turn, already authorized local study
      // may still be matched against the freshly verified snapshot in T7.
      const studyAt=performance.now();
      const studyBy=currentPolicy&&initial&&studyAt>=initial.firstBy?
        Math.min(initial.finishBy-16,studyAt+16):inspectBy;
      // Both optional reads spend one bounded interval. An absent or slow
      // study cannot hold the model review or reset the foreground clock.
      const [hint,preview]=await Promise.all([
        readyForHelp()&&pace!=="now"&&!state.failures&&!current.review.correcting?
          waitUntil(signal,inspectBy,async token=>benchmarkFor(prior,
            kind=>this.benchmark(kind,host,token,inspectBy))).catch(()=>undefined):undefined,
        studyOffer&&readyForHelp()&&pace!=="now"?
          waitUntil(signal,studyBy,token=>inspectStudy(host,prior,catalog,
            ()=>{token.throwIfAborted();checkUser();check(readyForHelp())},
            profile=>cycle.inventory(profile,studyOffer),currentPolicy)).catch(()=>undefined):undefined
      ]);
      checkUser();
      const prepared=readyForHelp()?cycle.prepared(catalog):undefined;
      // An explicit correction deserves another look but is not a failed run.
      const difficulty=Math.max(state.failures,Number(current.review.correcting),
        Number(readyForHelp()&&strategy(hint)==="rejected"));
      const cache=readyForHelp()?cycle.cache:undefined;
      const candidate=bindExecution(prior,req,catalog,cache);
      const view=serviceInventory(prior,catalog,candidate.matched,!!prepared,
        readyForHelp()?hint:undefined,readyForHelp()?preview:undefined);
      const decision=cycle.decide(prior,start,view.ports||view.costPrepared,state.urgent,difficulty,
        Math.max(initial?.pressure??0,Math.min(1,(this.pending.size-1)/4)),goal,view.matched,view.model?.timing==="limited");
      let reused=0;
      const observations:{cap:Capability;event:"complete"|"failed";token:string}[]=[];
      const seen=new Set<string>();
      const adoptions=new Map<string,string>();
      for(const draft of [...state.past,state.current])for(const part of draft.adopted??[])
        adoptions.set(part.id,part.token);
      // Journal writes are not execution grants. Share one short wait across
      // all observations. An unconfirmed write is never retried or used as
      // permission, evidence or a reason to hold a verified output hostage.
      let journalBy:number|undefined;
      let incomplete=false;
      const settle=async(item:typeof observations[number],adoption?:string)=>{
        const until=journalBy??=decision.journalBy();
        try{
          const response=await waitUntil(signal,until,owner=>record(host,item.cap,item.event,
            feedbackGuard(owner,until,()=>{guard();check(active())}),item.token,adoption));
          guard();
          if(performance.now()<=until)return response;
          incomplete=true;
        }catch{
          guard();incomplete=true;
        }
        return undefined;
      };
      let partial:Complete|undefined;
      const executeChosen=async()=>candidate.issue({signal,guard,window:decision.window,
        progress:req.allowPartial&&req.progressId&&host.progress?checked=>{
          if(readyForHelp()&&host.foreground?.()===true&&req.progressId){
            const sent=host.progress?.({taskId,version:prior.version,progressId:req.progressId,
              outputs:checked.outputs,checks:checked.checks});
            if(sent!==false)decision.sent();
          }
        }:undefined,
        partial:checked=>{partial=checked},cache,
        reused:()=>{reused++},observed(cap,success){
        const key=cap.id;
        if(!success||!seen.has(key))observations.push({cap,event:success?"complete":"failed",token:host.id()});
        seen.add(key);
      }}).invoke();
      const results=await executeChosen().catch(async e=>{
        guard();
        if(e instanceof BindingChanged){
          current.current.binding.revoke();
          this.silence(current);
          throw e;
        }
        if(e instanceof ViewMismatch){
          cycle.cache.discardPreview();
          const accepted=req.allowPartial===true&&active()?partial:undefined;
          const receipt=decision.receipt("unmet",reused,cycle,!!accepted);
          if(active()){
            receipt.evaluation=current.review.evaluate(current.current.target,req,startedAt,receipt,
              accepted?"partial":"failed",accepted);
            current.last=receipt;
          }
          return {ok:false,taskId,verified:false as const,cycle:structuredClone(receipt),
            ...(accepted?{partial:true,outputs:accepted.outputs,checks:accepted.checks}:{}),
            mode:"guide" as const,error:e.message};
        }
        if(e instanceof DeliveryPause){
          cycle.cache.discardPreview();
          const receipt=decision.receipt("stopped",reused,cycle,!!e.partial);
          if(active()){
            receipt.evaluation=current.review.evaluate(current.current.target,req,startedAt,receipt,
              e.partial?"partial":"failed",e.partial);
            current.last=receipt;
          }
          return {ok:false,taskId,verified:false as const,cycle:structuredClone(receipt),
            ...(req.allowPartial&&e.partial?{partial:true,outputs:e.partial.outputs,checks:e.partial.checks}:{}),
            mode:"guide" as const,error:e.message};
        }
        const failure=observations.find(x=>x.event==="failed");
        if(!failure)throw e;
        if(!active())return {...ok,ok:false,verified:false as const,mode:"silent" as const,
          error:"当前步骤未通过验证，请核对材料和格式。",cycle:decision.receipt("unmet",reused,cycle)};
        const failed=await settle(failure);
        guard();
        state!.failures++;
        cycle.reset();
        if(failed?.persistent&&failed.paused&&enabled(failure.cap.domain))this.domainPause(failure.cap.domain,true);
        if(!incomplete&&active()&&enabled(failure.cap.domain)&&!failed?.paused){
          cycle.prepare(prior,catalog,access.restricted,2,decision.finishExpired);
          cycle.learn(failed,access.restricted);
        }
        const receipt=decision.receipt("unmet",reused,cycle,!!partial);
        if(incomplete)receipt.journalIncomplete=true;
        if(active()&&!failed?.paused){
          receipt.evaluation=current.review.evaluate(current.current.target,req,startedAt,receipt,
            partial?"partial":"failed",partial);
          current.last=receipt;
        }
        const guide=state!.failures>1;
        return {ok:false,taskId,cycle:structuredClone(receipt),
          ...(req.allowPartial&&partial?{partial:true,outputs:partial.outputs,checks:partial.checks}:{}),
          mode:guide?"guide" as const:"hint" as const,verified:false as const,
          error:(e instanceof Error?e.message:"这一步没有通过验证。")+(guide?failure.cap.description:""),
          reason:failure.cap.description,assessment:assess(failure.cap,failed??defaultSignal(),prior,true,"immediate",state!.failures)};
      });
      guard();
      if(!results.verified)return results;
      if(!active())return {...ok,...results,mode:"execute",cycle:decision.receipt("unknown",reused,cycle)};
      state.failures=0;state.runs++;
      // Only a later observation of the same capability supersedes its
      // receipt. Editing that step out temporarily must not erase undo evidence.
      state.results=[...observations,...state.results.filter(r=>!seen.has(r.cap.id)&&adoptions.has(r.cap.id))];
      const profiles=new Map<string,Signal>();
      // Material and output values are never supplied to the journal.
      // Settle verified outcomes before starting the optional suggestion
      // budget. A slow read or trial cannot drop a later step's receipt.
      for(const item of observations){
        guard();
        if(!active())break;
        const response=await settle(item,adoptions.get(item.cap.id));
        guard();
        if(incomplete)break;
        if(response?.persistent&&response.paused&&enabled(item.cap.domain))this.domainPause(item.cap.domain,true);
        if(response)profiles.set(item.cap.id,response);
      }
      guard();
      const profile=incomplete?undefined:profiles.get(primary.id);
      if(profile&&active())current.shared=profile.persistent;
      const paused=incomplete||!readyForHelp()||profile?.paused;
      if(paused)cycle.reset();
      else if(!prepared)cycle.prepare(prior,catalog,access.restricted,3,decision.finishExpired);
      const allConsented=prior.steps.every(step=>researchAllowed(profiles.get(step.op)));
      const rank=cycle.learn(paused||!allConsented?undefined:profile,access.restricted,view.study?studyOffer:undefined);
      const {ms,expired,select,comparison}=decision.optional(reused,profile);
      const stopped=()=>expired()||!readyForHelp();
      const refresh=async(token:AbortSignal)=>{
        const ready=()=>{token.throwIfAborted();guard();return !stopped()};
        if(!ready()||host.foreground?.()===false)return;
        const context=await focus(host);
        if(!ready()||context.quiet)return;
        const runtime=cycle.runtime();
        if(runtime)for(const view of prior.views){
          if(!ready())return;
          const step=prior.steps.find(s=>s.id===view.from),adapter=step&&catalog.get(step.op);
          if((view.type==="table"||view.type==="chart")&&adapter&&pureImplementation(adapter)&&
            typeof results.outputs[view.from]==="string")runtime.table(results.outputs[view.from],stopped);
        }
        const ranked=edges(prior,catalog,results,current.current.blocked,current,context.next??context.blocked,prepared,rank,stopped)
          .filter(({cap,source})=>enabled(cap.domain)&&enabled(source.domain));
        const queue=select(runtime?.order(ranked)??ranked,runtime);
        for(const {cap} of queue){
          if(!ready())return;
          if(profiles.has(cap.id)||!enabled(cap.domain))continue;
          const response=await record(host,cap,"read").catch(()=>undefined);
          if(!ready())return;
          if(response&&enabled(cap.domain))profiles.set(cap.id,response);
        }
        if(!ready())return;
        let next=await improvements(prior,current,catalog,queue,profiles,token,stopped,comparison);
        const recipe=cycle.workflow();
        if(next&&(recipe||runtime)&&ready())next=await refine(next,recipe,prior,catalog,queue,profiles,token,stopped,runtime,cycle.modules);
        if(ready())return next;
      };
      const allowance=decision.advisoryMs(ms);
      const offer=allowance>0&&!paused?await bounded(signal,allowance,refresh).catch(()=>undefined):undefined;
      guard();
      state.next=offer&&!stopped()&&host.foreground?.()!==false&&enabled(offer.cap.domain)?offer:undefined;
      if(state.next?.cap.id.startsWith("host.")){
        try{state.next.binding=new HostBinding(state.next.proposal,catalog)}
        catch{delete state.next}
      }
      const preferences=profile??defaultSignal();
      const receipt=decision.receipt("unknown",reused,cycle);
      // A displayed receipt is a historical observation. Do not show
      // withdrawn research metadata even when the primary task succeeded.
      if(!paused&&readyForHelp())receipt.inventory=serviceInventory(prior,catalog,view.matched,view.ports,
        view.model,view.study&&allConsented?cycle.inventory(profile):undefined);
      const use=!stopped()&&host.foreground?.()!==false&&cycle.runtime()?.application();
      if(use)receipt.researchUse=use;
      if(incomplete)receipt.journalIncomplete=true;
      if(active()&&!profile?.paused){
        receipt.runId=host.id();
        if(!paused&&allConsented&&profile?.researchSample&&classify(profile.researchSample))
          receipt.canStudy=true;
        receipt.evaluation=current.review.evaluate(current.current.target,req,startedAt,receipt,"verified",results);
        current.review.effort.complete(receipt,profile,host.foreground?.()===true);
        cycle.gaps.deliver(receipt.canStudy===true&&host.foreground?.()===true,receipt,profile?.researchSample);
        current.last=receipt;
      }
      cycle.modules.stage(state.next,prior,signal,access.restricted,host.foreground,decision.finishBy);
      return {...ok,...results,cycle:structuredClone(receipt),mode:"execute",handoff:state.current.handoff,
        assessment:state.next?.assessment??assess(primary,preferences,prior,true,"immediate"),
        suggestion:structuredClone(state.next?.suggestion)};
    }finally{
      if(this.pending.get(taskId)?.controller===controller)this.pending.delete(taskId);
    }
  }
}
