import {stages,unmeasured,type AdaptiveKind,type Allocation,type Endpoint,type Measurement,type PublicRecipe,
  type Observation,type Recipe,type Stage,type Suite} from "./assessment";
import type {Host} from "../access";
import {ServiceScheduler} from "../cycle/scheduler";
import {WaitExpired} from "../cycle/limits";
import {readyChoices} from "../cycle/choices";
import {DecisionReceipts} from "./effects";
import {BoardComparison,type BoardClock,type Burden} from "./boardComparison";
import type {BoardSpec} from "./geometry";
import {studySynthetic,type LabReport} from "./lab";
import {due,supported} from "./labRoutes";
import {challenge,fallbacks,install,preferred,regress,renew,review} from "./competition";
import {clearFailures,ExecutionTrace,receiptKind,recentFailures,recoveredByTool} from "./delivery";
import {bindTiming,clearTiming,deferForTime,executionPath,observeTiming,preparedPath,timingHint} from "./latency";
import {activeSteps,available,refused,signature,type Choice} from "./selection";
import {lookup,prepare,publicRecipe,scope,type Ready} from "./preparation";
import {bounded,explore,opportunity,type Candidate,type Counter,type Evaluation,type LocalExam} from "./proposal";

type Request={host:Host;guard:()=>void;restricted:()=>boolean;reviewAllowed?:()=>boolean;negative?:boolean;preferReuse?:boolean;signal?:AbortSignal;deadline?:number;readyProviderBy?:number;shareExam?:boolean;ready?:()=>void;boardGate?:()=>boolean};
type Entry=Evaluation&{
  identity:string;source:Endpoint["source"];engine:Suite["engine"];slots:Map<string,Candidate>;
  last?:Candidate;report?:Allocation;reportKey?:string;
  published?:Measurement;inspection?:symbol;authority?:symbol;suiteKey?:string;base?:Endpoint["base"];
  preference?:{exam:Measurement;candidate?:string;conditions?:string;preferReuse?:boolean;release:number};
  result?:{exam:Measurement;label:"rejected"|"opportunity"};
  refusals:Map<string,Map<string,Set<string>>>;
};
type Ticket={controller:AbortController;exam?:LocalExam&{entry:Entry;key:string};warmed?:boolean};
type Decision={entry:Entry;slot:Candidate;receipt:string;candidateId:string;authority:symbol;priorLosses:number;vote?:"accepted"|"rejected"};
const windowMs=5*60_000;
// Scheduler expiry uses a monotonic clock. Wall-clock validity is checked
// again inside the job, including after any asynchronous route inspection.
function backgroundLimit(entry:Entry){
  const remaining=entry.expires-Date.now();
  return remaining>0?performance.now()+remaining:0;
}
const invalid="方案未通过核验或没有足够收益，已交回本机工具。";
const inactive="当前没有已核验可用的模型，使用本机工具。";
const unauthorized="未授权额外推理请求，使用本机工具。";

function empty(identity:string,engine:Suite["engine"],source:Endpoint["source"],prior?:Entry,preserve=true):Entry{
  prior?.slots.forEach(clearTiming);
  const slots=new Map<string,Candidate>();
  // A withdrawal belongs to the route and rule that were shown. Preserve it
  // across outages and round trips without retaining old endpoints or inputs.
  const refusals=prior?.engine===engine?prior.refusals:new Map<string,Map<string,Set<string>>>();
  if(prior?.engine===engine){
    const denied=new Map<string,Set<string>>();
    for(const [key,slot] of prior.slots){
      if(slot.rejected.size)denied.set(key,slot.rejected);
      if(preserve&&prior.source===source)slots.set(key,renew(slot,prior.identity===identity));
    }
    if(denied.size)refusals.set(JSON.stringify([prior.source,prior.identity]),denied);
  }
  for(const [key,rejected] of refusals.get(JSON.stringify([source,identity]))??[]){
    const slot=slots.get(key)??{rejected,observed:{accepted:0,rejected:0}};
    slot.rejected=rejected;
    slots.set(key,slot);
  }
  return {identity,engine,source,slots,refusals,expires:Date.now()+windowMs};
}

// A temporary outage withdraws the external signal and any unconfirmed
// promotion. Keep the installed recipes, outcomes and explicit refusals
// scoped to their original route for a later, independently checked use.
function withdrawSignal(entry?:Entry,changed=false){
  if(!entry)return;
  // A confirmed change of identity, source or grant requires a new exam,
  // even if the previous setting is restored before the next execution.
  // A transient outage can retain its exam but never the voting authority.
  if(changed)entry.expires=0;
  delete entry.authority;
  delete entry.published;
  delete entry.preference;
  delete entry.result;
  delete entry.inspection;
  if(entry.report?.execution){
    entry.report={...entry.report};
    delete entry.report.execution;
  }
  for(const slot of entry.slots.values()){
    clearFailures(slot);
    clearTiming(slot);
    delete slot.ready;
    const cycle=slot.cycle;
    if(cycle)slot.cycle={...cycle,leader:undefined,prepared:false,review:undefined,conditional:undefined,due:0,quiet:0};
  }
}

function sameRoute(entry:Entry,endpoint?:Endpoint){
  return !!endpoint&&Number.isSafeInteger(endpoint.budget)&&endpoint.budget>0&&
    entry.identity===endpoint.identity&&entry.source===endpoint.source;
}

function readableRoute(entry:Entry,endpoint:Endpoint){
  if(endpoint.source!=="cloud"||!endpoint.mayRead)return sameRoute(entry,endpoint);
  return entry.source==="cloud"&&entry.identity===endpoint.identity&&
    Number.isSafeInteger(endpoint.budget)&&endpoint.budget>=0&&endpoint.mayRead()===true;
}

// An installed, delivered version can remain current without generating a
// research event. Never expose a proposed challenger as the user's incumbent.
function installed(entry:Entry,exam:Measurement) {
  const slot=entry.last;
  if(entry.authority && slot?.stable && slot.candidateId && slot.candidateId===entry.report?.candidateId &&
     slot.cycle?.exam===exam && !slot.cycle.losses && !slot.refresh && !slot.rollback &&
     entry.reportKey!==undefined && entry.slots.get(entry.reportKey)===slot)return slot;
}

async function confirmRoute(entry:Entry,endpoint:Endpoint,signal:AbortSignal,ms:number,live:()=>boolean){
  if(!live())return false;
  const current=await bounded(signal,ms,s=>endpoint.current(s)).catch(()=>false);
  // Superseded requests cannot invalidate the route of a newer request.
  if(!live())return false;
  if(!current){withdrawSignal(entry);return false}
  delete entry.inspection;
  entry.published=entry.evaluated;
  return true;
}

function report(suite:Suite,recipe:PublicRecipe,source:Allocation["source"],test:Measurement,cost:Counter,
  reason:string,choice?:Choice,reused=false,observed?:Observation):Allocation{
  const enabled=recipe.activeStages??stages;
  const byModel=(key:Stage)=>choice?.program[key]!==undefined&&choice.native?.stage!==key;
  const count=enabled.filter(byModel).length;
  const mode=count===2?"model":count?"hybrid":"tool";
  return {mode,source,reason,...cost,reused,
    ...(choice?.value?{valueEvidence:{...choice.value}}:{}),
    ...(choice?{alternative:"通过 "+choice.trials+" 项核验，合成质量 "+Math.round(choice.sample.quality)+
      "/100，工具 "+Math.round(choice.tool.quality)+"/100，工作量 "+choice.sample.work+"/"+choice.tool.work}:{}),
    steps:enabled.map(key=>({
      name:recipe.stageLabels?.[key]??suite[key].name,mode:byModel(key)?"model":"tool",
      passed:test[key],total:test.total,ms:test.ms,verified:true,
      ...(choice?.program[key]===undefined&&source!=="none"?{fallback:reason}:{}),
      ...(observed?{observed:{...observed}}:{})
    }))};
}

function decline(slot:Candidate){
  clearFailures(slot);
  clearTiming(slot);
  if(slot.stable)slot.rejected.add(signature(slot.stable.program));
  delete slot.stable;
  delete slot.proposedFor;
  delete slot.baseline;
  delete slot.history;
  delete slot.candidateId;
  delete slot.attempted;
  delete slot.cycle;
  delete slot.ready;
  delete slot.rollback;
}

export class Allocator{
  readonly decisions=new DecisionReceipts(this);
  readonly board=new BoardComparison();
  private readonly entries=new Map<AdaptiveKind,Entry>();
  private readonly preparedIncumbents=new WeakSet<Ready>();
  private sequence=0;
  private readonly receipts=new Map<AdaptiveKind,Decision>();
  // Resource views cancel pending work on leave. Retain only the provider's
  // short retry window, independently of any discarded test or candidate.
  private readonly retryAfter=new Map<AdaptiveKind,{identity:string;source:Endpoint["source"];until:number}>();
  private lifetime=new AbortController();
  private experiment?:LabReport;
  private readonly latest=new Map<AdaptiveKind,Ticket>();

  constructor(private readonly scheduler:Pick<ServiceScheduler,"defer"|"cancel">=new ServiceScheduler()){}

  // A physical base can back several service routes. Retire their prepared
  // artifacts, tentative wins, receipts and scores as one version, leaving
  // unrelated bases and API routes untouched. Only public control parameters
  // can return for a fresh head-to-head trial after independent admission.
  private retireBase(base:NonNullable<Endpoint["base"]>){
    for(const [kind,entry] of this.entries){
      if(entry.base?.slot!==base.slot||entry.base.version!==base.version)continue;
      const dormant=empty(entry.identity,entry.engine,entry.source,entry);
      dormant.expires=0;
      this.entries.set(kind,dormant);
      this.decisions.revoke(kind,this.receipts.get(kind)?.receipt);
      this.receipts.delete(kind);
      this.scheduler.cancel("warm:"+kind);
      this.scheduler.cancel("compete:"+kind);
    }
  }

  private baseCurrent(entry:Entry){
    if(!entry.base)return true;
    try{if(entry.base.read()===entry.base.version)return true}catch{ /* inaccessible */ }
    this.retireBase(entry.base);
    return false;
  }

  supersede(kind:AdaptiveKind){
    const ticket=this.latest.get(kind);
    this.latest.delete(kind);
    ticket?.controller.abort();
    ticket?.exam?.controller.abort();
    this.scheduler.cancel("warm:"+kind);
    this.scheduler.cancel("compete:"+kind);
  }

  reset(){
    this.decisions.reset();
    this.board.reset();
    for(const kind of this.latest.keys())this.supersede(kind);
    this.lifetime.abort();
    this.lifetime=new AbortController();
    for(const entry of this.entries.values())entry.slots.forEach(clearTiming);
    this.entries.clear();
    this.receipts.clear();
    this.retryAfter.clear();
    this.experiment=undefined;
  }

  // A synthetic benchmark can signal a quality gap or a promising
  // combination. Never export model identities, user votes or request data.
  benchmark(kind:AdaptiveKind):"rejected"|"opportunity"|undefined{
    const entry=this.entries.get(kind);
    const exam=entry?.evaluated;
    if(!entry||Date.now()>=entry.expires||!exam||entry.published!==exam||exam.total<=0||!this.baseCurrent(entry))return;
    if(exam.prepare===0||exam.finish===0)return "rejected";
    const cycle=entry.last?.cycle;
    if(cycle?.exam===exam&&(cycle.leader||cycle.conditional?.length))return "opportunity";
    if(entry.result?.exam===exam)return entry.result.label;
  }

  // A consumer cannot rely on a capabilities page having been opened.
  // Re-read only a relevant channel, without authorizing or running a model.
  private async inspect(kind:AdaptiveKind,entry:Entry,host:Host,parent:AbortSignal,until:number){
    const exam=entry.published,ms=Math.min(45,until-performance.now());
    if(!exam||parent.aborted||host.blocked()||ms<=0||!this.baseCurrent(entry))return false;
    const inspection=entry.inspection=Symbol();
    const owner=AbortSignal.any([parent,this.lifetime.signal]);
    const status=await bounded(owner,ms,async signal=>{
      const endpoint=await host.assess?.(entry.engine,signal);
      signal.throwIfAborted();
      if(!endpoint||host.blocked())return false;
      if(!readableRoute(entry,endpoint))return "changed";
      const current=await endpoint.current(signal);
      return readableRoute(entry,endpoint)?current===true:"changed";
    }).catch(()=>undefined);
    if(owner.aborted||host.blocked()||this.entries.get(kind)!==entry||entry.inspection!==inspection||
      entry.published!==exam||Date.now()>=entry.expires||!this.baseCurrent(entry))return false;
    // A timeout yields no hint. Only an observed route change invalidates
    // queued comparisons. An old inspection cannot withdraw a newer result.
    if(status===false||status==="changed")this.withdraw(kind,entry,status==="changed");
    return status===true&&performance.now()<=until;
  }

  async verifiedBenchmark(kind:AdaptiveKind,host:Host,signal:AbortSignal,until:number){
    const entry=this.entries.get(kind);
    if(!entry||!this.benchmark(kind)||!await this.inspect(kind,entry,host,signal,until))return;
    if(entry===this.entries.get(kind)&&!signal.aborted&&!host.blocked())return this.benchmark(kind);
  }

  private withdraw(kind:AdaptiveKind,entry:Entry,changed:boolean){
    if(kind==="board")this.board.reset();
    withdrawSignal(entry,changed);
    this.decisions.revoke(kind,this.receipts.get(kind)?.receipt);
    this.scheduler.cancel("warm:"+kind);
    this.scheduler.cancel("compete:"+kind);
  }

  // A scene hint has no task input, compiler or execution authority. The
  // caller must still match every branch on its own live design and data.
  async verifiedPreference(kind:AdaptiveKind,host:Host,signal:AbortSignal,until:number){
    const entry=this.entries.get(kind),exam=entry?.published;
    if(!entry||!exam||exam!==entry.evaluated||!exam.total||Date.now()>=entry.expires)return;
    const before=installed(entry,exam)?.candidateId;
    const timed=()=>{
      if(kind!=="create"||!entry.authority||!entry.reportKey||
        (!installed(entry,exam)&&entry.report?.execution?.timing!=="deferred"))return;
      const slot=entry.slots.get(entry.reportKey);
      return slot&&timingHint(slot,exam);
    };
    const priorTiming=timed();
    // A current tool fallback can carry a failed exam. A withdrawn receipt
    // cannot republish an old stage failure as another version.
    if(!before&&!priorTiming&&(!entry.report||entry.last||!this.benchmark(kind)))return;
    if(!await this.inspect(kind,entry,host,signal,until))return;
    if(this.entries.get(kind)!==entry||entry.published!==exam||entry.evaluated!==exam||
       signal.aborted||host.blocked()||performance.now()>until||Date.now()>=entry.expires||!this.baseCurrent(entry))return;
    const label=this.benchmark(kind);
    const active=installed(entry,exam),candidate=active?.candidateId;
    if(before!==candidate||priorTiming!==timed()||!candidate&&!label&&!priorTiming)return;
    const conditions=active?.cycle?.conditions,preferReuse=active?.cycle?.preferReuse;
    const prior=entry.preference;
    const current=prior?.exam===exam&&prior.candidate===candidate&&prior.conditions===conditions&&prior.preferReuse===preferReuse?
      prior:{exam,candidate,conditions,preferReuse,release:++this.sequence};
    entry.preference=current;
    const ready=!!active?.ready?.some(item=>item.exam===exam&&item.preferReuse===preferReuse&&this.preparedIncumbents.has(item));
    const hint=Object.freeze({scope:"scene" as const,...(label?{label}:{}),release:current.release,
      preferred:active&&entry.report?entry.report.mode:"tool" as const,ready});
    const slot=priorTiming&&entry.reportKey?entry.slots.get(entry.reportKey):undefined;
    if(slot)bindTiming(hint,slot,exam);
    return hint;
  }

  discard(kind:AdaptiveKind,id?:string){
    const entry=this.entries.get(kind);
    if(!entry)return false;
    let slot=id?[...entry.slots.values()].find(x=>x.candidateId===id):entry.last;
    if(!slot&&kind==="board"&&id){
      for(const candidate of entry.slots.values()){
        const prior=candidate.history?.program;
        if(prior&&this.board.identifies(prior,id)){
          candidate.rejected.add(signature(prior));
          delete candidate.history;
          delete candidate.ready;
          if(candidate.cycle)candidate.cycle={...candidate.cycle,leader:undefined,prepared:false,
            review:undefined,conditional:undefined,due:0,quiet:0};
          this.scheduler.cancel("compete:board");
          this.board.reset();
          return true;
        }
        if(candidate.rollback&&candidate.stable&&this.board.identifies(candidate.stable.program,id)){
          slot=candidate;
          break;
        }
      }
    }
    if(!slot?.stable||!slot.candidateId&&!(id&&kind==="board"&&slot.rollback))return false;
    if(kind==="board")this.board.reset();
    if(entry.last===slot)this.scheduler.cancel("compete:"+kind);
    decline(slot);
    // A fresh assessment may qualify *another* solution. Other combinations
    // keep their programs and receipts, subject to the same fresh score.
    slot.refresh=true;
    if(entry.last===slot){delete entry.report;delete entry.last;delete entry.result}
    const receipt=this.receipts.get(kind);
    if(receipt?.slot===slot){
      this.decisions.revoke(kind,receipt.receipt);
      this.receipts.delete(kind);
    }
    return true;
  }

  async reports(context:Request){
    if(context.restricted())return [];
    const result=[];
    // Up to six independent passive route checks. Pay for a single bounded
    // wait, never a chain of per-model timeouts. Keep the original order.
    const until=performance.now()+100;
    const owner=this.lifetime.signal;
    const rows=await Promise.all([...this.entries].map(async([kind,entry])=>{
      if((!entry.report&&!entry.published)||Date.now()>=entry.expires)return;
      const inspection=entry.inspection=Symbol();
      const current=await bounded(owner,Math.max(0,until-performance.now()),async signal=>{
        const endpoint=await context.host.assess?.(entry.engine,signal);
        signal.throwIfAborted();
        if(!endpoint||context.restricted())return false;
        if(!readableRoute(entry,endpoint))return "changed";
        const live=await endpoint.current(signal);
        if(!readableRoute(entry,endpoint))return "changed";
        return live===true?"current":"historical";
      }).catch(()=>undefined);
      context.guard();
      if(owner.aborted||context.restricted()||entry.inspection!==inspection||
        entry!==this.entries.get(kind)||Date.now()>=entry.expires)return;
      if(!current||current==="changed"){
        if(current!==undefined&&this.baseCurrent(entry))this.withdraw(kind,entry,current==="changed");
        return;
      }
      if(current==="historical")this.withdraw(kind,entry,false);
      return {kind,entry,inspection:entry.inspection,historical:current==="historical"||!!entry.last&&!entry.authority};
    }));
    context.guard();
    if(owner.aborted||context.restricted())return [];
    for(const row of rows){
      if(!row)continue;
      const {kind,entry,inspection}=row;
      if(this.entries.get(kind)!==entry||entry.inspection!==inspection||Date.now()>=entry.expires||
         !this.baseCurrent(entry))continue;
      if(!entry.report)continue;
      const allocation=structuredClone(entry.report);
      // This scoped comparison belongs to the returned preview only.
      delete allocation.boardComparison;
      if(row.historical){
        // This is the user's prior receipt for withdrawal only. It cannot
        // advertise a pending promotion, accept a vote, or enter D2/P0.
        delete allocation.review;
        delete allocation.feedbackId;
        delete allocation.experiment;
        delete allocation.precomputed;
        delete allocation.execution;
        allocation.historyOnly=true;
        result.push({kind,allocation});
        continue;
      }
      // Keep the last delivery record available for withdrawal. Only a live
      // route can advertise a pending comparison or act on its evidence.
      if(!entry.published)delete allocation.review;
      if(entry.last?.cycle?.review)allocation.review=structuredClone(entry.last.cycle.review);
      if(kind==="create"&&this.experiment&&allocation.source!=="none"){
        allocation.experiment=structuredClone(this.experiment);
        const passed=this.experiment.results.filter(r=>r.status==="admitted").length;
        allocation.reason+=" 本机合成实验通过 "+passed+"/3 项。";
        if(this.experiment.packedDisabled)allocation.reason+=" 缓冲区写回已停用。";
      }
      result.push({kind,allocation});
    }
    return result;
  }

  // Only a verified execution with an accepted consent-aware receipt may
  // update its own installed candidate. Merely viewing a preview cannot vote.
  issued(kind:AdaptiveKind,receipt:string,allocation:Allocation){
    const entry=this.entries.get(kind),slot=entry?.last;
    if(!entry||!entry.authority||entry.report!==allocation||!this.baseCurrent(entry)||Date.now()>=entry.expires)return;
    this.receipts.delete(kind);
    if(slot?.candidateId&&slot.candidateId===allocation.candidateId){
      this.receipts.set(kind,{entry,slot,receipt,authority:entry.authority,candidateId:slot.candidateId,priorLosses:slot.cycle?.losses??0});
      return Math.min(windowMs,entry.expires-Date.now());
    }
  }

  async currentDecision(kind:AdaptiveKind,token:unknown,host:Host,signal:AbortSignal,until:number){
    const ref=this.receipts.get(kind);
    if(!ref||ref.receipt!==token)return false;
    const {entry,slot,candidateId}=ref;
    const matches=()=>this.receipts.get(kind)===ref&&this.entries.get(kind)===entry&&entry.authority===ref.authority&&
      entry.last===slot&&slot.candidateId===candidateId&&entry.report?.candidateId===candidateId&&
      !!slot.cycle&&entry.published===slot.cycle.exam&&Date.now()<entry.expires;
    return matches()&&await this.inspect(kind,entry,host,signal,until)&&matches();
  }

  boardDelivered(preset:BoardSpec["preset"],load:number,count:number,clock:BoardClock,receipt?:string){
    const ref=this.receipts.get("board");
    if(!receipt||ref?.receipt!==receipt||ref.entry!==this.entries.get("board"))return;
    const {entry,slot,authority}=ref,run=entry.report,exam=entry.published;
    if(entry.last!==slot||entry.authority!==authority||!exam||entry.evaluated!==exam||
      !run?.reused||run.calls||run.precomputed!=="P4"||run.candidateId!==slot.candidateId||
      run.execution?.candidateAttempts!==1||run.execution.candidateFailures||
      run.execution.preparedRetries||run.execution.controlAttempts||run.execution.previousFailures)return;
    this.board.delivered(preset,load,count,clock,slot,authority,exam,entry.expires,run.budget);
  }

  boardComparable(token:string){
    const ref=this.receipts.get("board");
    return !!ref&&ref.receipt===token&&ref.entry===this.entries.get("board")&&
      (ref.priorLosses>=1||ref.slot.observed.rejected>=ref.slot.observed.accepted)&&
      ref.entry.authority===ref.authority&&ref.entry.last===ref.slot&&this.board.comparable(ref.slot);
  }

  // A factual task receipt can be valid after its model changed. Only the
  // model attribution needs a passive check. Withdrawal never waits on it.
  async verifiedOutcome(kind:AdaptiveKind,receipt:unknown,event:unknown,host:Host,signal:AbortSignal,until:number){
    if(event==="keep"||event==="export"||event==="solved"||event==="reuse"||event==="failed"){
      if(!await this.currentDecision(kind,receipt,host,signal,until)||
        performance.now()>until||signal.aborted||host.blocked())return;
      host.guard();
      return this.outcome(kind,receipt,event,until);
    }
    return this.outcome(kind,receipt,event);
  }

  outcome(kind:AdaptiveKind,receipt:unknown,event:unknown,until=Infinity,effort?:Burden){
    if(event==="forget"||event==="resetMethod"||event==="resetHints"){
      const active=this.receipts.get(kind);
      if(receipt!==undefined&&active&&active.receipt!==receipt)return;
      this.supersede(kind);
      if(kind==="board")this.board.reset();
      if(kind==="create")this.experiment=undefined;
      this.entries.get(kind)?.slots.forEach(clearTiming);
      this.entries.delete(kind);this.receipts.delete(kind);return;
    }
    const reference=this.receipts.get(kind);
    if(!reference||reference.receipt!==receipt||this.entries.get(kind)!==reference.entry)return;
    const {entry,slot}=reference;
    if(!this.baseCurrent(entry)||slot.candidateId!==reference.candidateId||entry.last!==slot||event!=="unkeep"&&
      (entry.authority!==reference.authority||entry.published!==slot.cycle?.exam||
        Date.now()>=entry.expires||performance.now()>until))return;
    const vote=event==="failed"||event==="unkeep"?"rejected":
      event==="export"||event==="reuse"||event==="solved"||event==="keep"?"accepted":event==="undo"?"undo":undefined;
    if(!vote||vote===reference.vote)return;
    // A positive receipt strengthens the incumbent. It does not change the
    // route or the rule. A queued review reads the latest votes and the final
    // comparison checks the margin again. Withdrawal still cancels the job.
    if(vote!=="accepted"){
      clearTiming(slot);
      this.scheduler.cancel("compete:"+kind);
      delete entry.result;
    }
    if(reference.vote)slot.observed[reference.vote]--;
    if(vote==="undo")delete reference.vote;
    else{
      slot.observed[vote]++;
      reference.vote=vote;
    }
    const losses=vote==="undo"?reference.priorLosses:vote==="rejected"?reference.priorLosses+1:0;
    if(slot.cycle){
      const update={losses,due:0,quiet:0};
      if(vote==="accepted")Object.assign(slot.cycle,update);
      else {
        delete slot.ready;
        slot.cycle={...slot.cycle,...update,leader:undefined,prepared:false,review:undefined,conditional:undefined};
      }
    }
    const observed={...slot.observed};
    const declining=vote==="rejected"&&(losses>=2||observed.rejected>observed.accepted);
    if(kind==="board")this.board.answer(slot,vote==="accepted",declining&&event==="failed",effort);
    if(event==="unkeep")decline(slot);
    else if(declining)regress(slot);
    if(entry.last===slot&&entry.report){
      // Do not mutate the allocation captured by an already delivered task.
      entry.report=structuredClone(entry.report);
      if(entry.report.execution){
        const fact=receiptKind(kind,event);
        if(fact)entry.report.execution.receipt=fact;
        else delete entry.report.execution.receipt;
      }
      for(const step of entry.report.steps)step.observed={...observed};
      if(!slot.candidateId){
        delete entry.report.alternative;
        delete entry.report.candidateId;
        entry.report.reason=event==="unkeep"?"已撤回此方案。":"实际效果下降，下一次将重新核验备选方案。";
      }
    }
    return true;
  }

  private bind(kind:AdaptiveKind,engine:Suite["engine"],endpoint:Endpoint,suiteKey:string){
    const {identity,source}=endpoint;
    if(source==="builtin"&&endpoint.base){
      for(const prior of this.entries.values()){
        if(prior.base?.slot===endpoint.base.slot&&prior.base.version!==endpoint.base.version)
          this.retireBase(prior.base);
      }
    }
    let entry=this.entries.get(kind);
    if(!entry||entry.identity!==identity||entry.source!==source||entry.engine!==engine||
      entry.suiteKey!==suiteKey||Date.now()>=entry.expires){
      if(kind==="board")this.board.reset();
      entry=empty(identity,engine,source,entry);
      entry.suiteKey=suiteKey;
      if(source==="builtin")entry.base=endpoint.base;
      this.entries.set(kind,entry);
      this.receipts.delete(kind);
    }
    return entry;
  }

  private compete(kind:AdaptiveKind,entry:Entry,slot:Candidate,checks:PublicRecipe,enabled:Stage[],
    endpoint:Endpoint,ctx:Request,ticket:Ticket){
    const cycle=slot.cycle;
    const research=kind==="create"&&checks.capability?.revision===supported;
    const cadence=research?this.experiment?.policy.cadence:undefined;
    if(!cycle||!due(cycle.uses,cycle.quiet??0,cycle.due,Date.now(),cadence)||Date.now()>=entry.expires)return;
    const {guard,restricted,reviewAllowed,host,signal}=ctx;
    // Route inspection only. No inference, consent request, actual execution
    // or receipt is available to the comparison.
    const deadline=Math.min(backgroundLimit(entry),performance.now()+60_000);
    return this.scheduler.defer("compete:"+kind,4,async (token,within=()=>!token.aborted)=>{
      const live=()=>{
        if(!within()||signal?.aborted||this.latest.get(kind)!==ticket||slot.cycle!==cycle||
          this.entries.get(kind)!==entry||entry.evaluated!==cycle.exam||performance.now()>=deadline||
          cycle.conditions!==scope(checks,enabled)||
          entry.published!==cycle.exam||Date.now()>=entry.expires)return false;
        if(!sameRoute(entry,endpoint)){withdrawSignal(entry,true);return false}
        guard();
        if(host.blocked()||!(reviewAllowed?reviewAllowed():!restricted())){
          withdrawSignal(entry);
          return false;
        }
        return within()&&!signal?.aborted;
      };
      if(!this.baseCurrent(entry)||!await confirmRoute(entry,endpoint,token,600,live)||!live())return;
      // The lab sees only a signal. Its own fixtures are disjoint from the
      // review and the request. Recheck the route after yielding to P1.
      const lab=research&&!this.experiment?await studySynthetic(token):undefined;
      if(lab&&!await confirmRoute(entry,endpoint,token,600,live)||!live())return;
      const result=await review(slot,checks,enabled,cycle,live);
      if(!live()||!this.baseCurrent(entry))return;
      const reviewed=result.cycle;
      const candidates=result.previous?[result.previous]:[];
      if(reviewed.prepared&&reviewed.leader)candidates.push(reviewed.leader);
      const policy=research?(lab??this.experiment)?.policy:undefined;
      const ready=prepare(checks,candidates,cycle.exam,cycle.preferReuse,"P4",live,policy?.packAt);
      // A yielding trial may outlive an authorization or route revision.
      // Commit the comparison and its compiled artifacts together, or neither.
      if(await confirmRoute(entry,endpoint,token,600,live)&&this.baseCurrent(entry)&&live()){
        const incumbent=slot.stable&&lookup(ready,checks,slot.stable,cycle.exam,cycle.preferReuse,policy?.packAt);
        if(!live())return;
        if(lab)this.experiment=lab;
        delete entry.result;
        reviewed.review.prepared=ready.length;
        if(incumbent)this.preparedIncumbents.add(incumbent);
        slot.ready=ready;
        slot.cycle=reviewed;
        preparedPath(slot,cycle.exam,!!incumbent,slot.stable?.program.prepare===undefined?undefined:policy?.packAt);
      }
    },deadline);
  }

  // This function cannot capture the execution closure, actual materials,
  // receipt, selected workspace or request context. Only the public exam,
  // current rule, approved channel and revocable checks enter the idle job.
  private warm(kind:AdaptiveKind,suite:Suite,task:PublicRecipe,entry:Entry,slot:Candidate,
    ticket:Ticket,signal:AbortSignal,endpoint:Endpoint,cost:Counter,preferReuse:boolean,
    {guard,restricted,reviewAllowed,host:{blocked}}:Request,packAt?:number){
    const until=Math.min(backgroundLimit(entry),performance.now()+30_000);
    const conditions=scope(task,[]);
    return this.scheduler.defer("warm:"+kind,3,async (token,within=()=>!token.aborted)=>{
      const owner=AbortSignal.any([signal,token]);
      const live=()=>{
        if(!within()||owner.aborted||performance.now()>=until||Date.now()>=entry.expires||
          this.latest.get(kind)!==ticket||this.entries.get(kind)!==entry||entry.slots.get(task.key)!==slot||
          slot.goal!==task.instructions||conditions!==scope(task,[])||entry.suiteKey!==JSON.stringify(suite))return false;
        guard();
        if(!sameRoute(entry,endpoint)||cost.budget>endpoint.budget){withdrawSignal(entry,true);return false}
        if(blocked()||!(reviewAllowed?reviewAllowed():!restricted())){withdrawSignal(entry);return false}
        return !owner.aborted&&performance.now()<until&&within();
      };
      const current=async()=>await confirmRoute(entry,endpoint,owner,Math.min(700,until-performance.now()),live)&&
        this.baseCurrent(entry)&&live();
      // The original inspection may now be seconds old. Never send even the
      // first public challenge to a replaced file or a withdrawn channel.
      if(!await current())return;
      let rejected=false;
      const proposal=await explore({kind,suite,endpoint,cost,preferReuse,signal:owner,current,live,
        onRejected:()=>{rejected=true}},task,entry,slot);
      if(!live()||!this.baseCurrent(entry))return;
      const test=entry.evaluated??unmeasured();
      const enabled=opportunity(test,endpoint,task);
      const candidate=proposal&&!refused(proposal.program,slot.rejected)?
        challenge(slot,proposal,task,enabled,preferReuse,test):undefined;
      const ready=prepare(task,candidate?[candidate]:[],test,preferReuse,"P3",live,packAt);
      if(!await current()||!live())return;
      slot.attempted=true;
      slot.stable=candidate;
      slot.proposedFor=test;
      slot.ready=ready;
      if(rejected&&!candidate)entry.result={exam:test,label:"rejected"};
      const reason=candidate?"后台评测与方案核验完成，下次执行时核对实际结果。":
        !test.total?"在预算内未完成评测，已转回本机工具。":
        !enabled.length?"实测正确率、耗时或调用预算不足，使用本机工具。":invalid;
      if(entry.reportKey===task.key)entry.report=report(suite,task,endpoint.source,test,cost,reason);
      ticket.warmed=true;
    },until);
  }

  async run<T>(kind:AdaptiveKind,suite:Suite,recipe:Recipe<T>,ctx:Request):Promise<{value:T;allocation:Allocation}>{
    const started=performance.now();
    let execution:ExecutionTrace|undefined;
    // Superseded requests may still deliver a tool result. View cancellation
    // and shutdown invalidate the entire request, including tool delivery.
    const owner=ctx.signal?AbortSignal.any([ctx.signal,this.lifetime.signal]):this.lifetime.signal;
    const ticket:Ticket={controller:new AbortController()};
    const signal=AbortSignal.any([owner,ticket.controller.signal]);
    const latest=()=>this.latest.get(kind)===ticket;
    const cost:Counter={calls:0,budget:0};
    // A public objective can evolve without changing the feature's base key.
    // Keep rule variants separate and bind the exam to the actual question set.
    const key=recipe.key;
    const suiteKey=JSON.stringify(suite);
    const guard=()=>{ctx.guard();if(owner.aborted)throw Error("任务已取消。")};
    const {execute,instructions,trial,benchmark,compile}=recipe;
    const binding=()=>{
      guard();
      if(recipe.execute!==execute||recipe.key!==key||recipe.instructions!==instructions||
         recipe.trial!==trial||recipe.benchmark!==benchmark||recipe.compile!==compile)
        throw Error("任务或能力已变更，请重新选择。");
    };
    const tools=(reason:string,endpoint?:Endpoint,entry?:Entry)=>{
      binding();
      ticket.exam?.controller.abort();
      delete ticket.exam;
      const value=execution?execution.measure(false,()=>execute({})):execute({});
      binding();
      const measured=endpoint&&entry?.published;
      const allocation=report(suite,recipe,endpoint?.source??"none",measured??unmeasured(),cost,reason);
      if(entry&&latest()&&entry===this.entries.get(kind)&&!ctx.restricted()){
        entry.report=allocation;
        entry.reportKey=key;
        delete entry.last;
        delete entry.result;
      }
      return {value,allocation};
    };
    // A superseded request can arrive late after an asynchronous memory read.
    // It may still receive a tool result but cannot cancel the newer ticket.
    guard();
    if(ctx.restricted()||ctx.host.blocked())return tools(inactive);
    const toolOnly=recipe.toolOnly||!activeSteps(recipe).length;
    // A shareable exam only contains public questions. Each foreground
    // waits within its own deadline and keeps its own proposal and result.
    const share=!ctx.signal&&(ctx.deadline===undefined||ctx.shareExam===true)&&!ctx.negative&&!toolOnly&&!!ctx.host.assess;
    const prior=this.latest.get(kind);
    if(share&&prior?.exam&&prior.exam.key===key&&prior.exam.entry.suiteKey===suiteKey){
      ticket.exam=prior.exam;
      delete prior.exam;
    }
    this.supersede(kind);
    this.latest.set(kind,ticket);
    if(toolOnly)
      return tools("当前操作可由本机工具直接完成。",undefined,this.entries.get(kind));
    if(!ctx.host.assess){withdrawSignal(this.entries.get(kind));return tools(inactive)}
    // A foreground task gets one total provider budget, including discovery,
    // queueing and every retry. Consent is not a provider call but waiting
    // for it still consumes the original service window.
    const timeLeft=()=>ctx.deadline===undefined?Infinity:Math.max(0,Math.ceil(ctx.deadline-performance.now()));
    const exhausted="未在首轮时间内完成核验，已由本机工具交付。";
    if(!timeLeft())return tools(exhausted);
    const endpoint=await bounded(signal,Math.min(timeLeft(),750),token=>ctx.host.assess!(suite.engine,token)).catch(()=>undefined);
    if(!timeLeft())return tools(exhausted);
    guard();
    if(!latest()||ctx.restricted())return tools(inactive);
    // Failed discovery supplies no new identity. Keep explicit refusals.
    if(!endpoint){withdrawSignal(this.entries.get(kind));return tools(inactive)}
    const entry=this.bind(kind,suite.engine,endpoint,suiteKey);
    if(ticket.exam&&ticket.exam.entry!==entry){
      ticket.exam.controller.abort();
      delete ticket.exam;
    }
    cost.budget=sameRoute(entry,endpoint)?Math.min(endpoint.source==="local"?3:2,endpoint.budget):0;
    if(!cost.budget){withdrawSignal(entry,true);return tools(unauthorized,endpoint,entry)}
    if(ctx.negative){
      const denied=entry.slots.get(key);
      if(denied){
        clearTiming(denied);
        // A negative service preference silences every proposal. A pending
        // rollback has already lost its ID, READY and promotion evidence.
        // Preserve only that fallback (not a later P3 proposal) and the
        // fresh-exam requirement of an explicit withdrawal.
        const pending=denied.rollback&&!denied.attempted&&denied.goal===recipe.instructions&&
          !!denied.proposedFor&&denied.proposedFor===entry.evaluated;
        if(!denied.refresh&&!pending)entry.slots.set(key,renew(denied));
      }
      return tools("尊重已撤回的方案或反馈，使用本机工具。",endpoint,entry);
    }

    const preferReuse=!!ctx.preferReuse;
    const task=publicRecipe(recipe);
    const initialScope=scope(task,[]);
    let slot:Candidate=entry.slots.get(key)??{rejected:new Set(),observed:{accepted:0,rejected:0}};
    if(slot.refresh){entry.slots.forEach(clearTiming);delete entry.evaluated;delete entry.published;delete slot.refresh}
    // No transfer of proofs between objectives. Explicit withdrawals remain
    // binding for the same route and rule even after a specification edit.
    if(slot.goal!==undefined&&slot.goal!==recipe.instructions){
      clearTiming(slot);
      slot={rejected:slot.rejected,observed:{accepted:0,rejected:0}};
    }
    slot.goal=recipe.instructions;
    // A different rule can force a fresh exam on the shared channel. Generate
    // an independent proposal for this rule before admitting the old method.
    const examined=slot.cycle?.exam??slot.proposedFor;
    if(examined&&examined!==entry.evaluated){clearTiming(slot);slot=renew(slot)}
    if(slot.cycle&&slot.cycle.preferReuse!==preferReuse)delete slot.ready;
    entry.slots.set(key,slot);
    // Only native background work may outlive the foreground ticket. A newer
    // request immediately removes permission for another provider call.
    let inference=signal,warming=false;
    const live=()=>{
      guard();
      if(inference.aborted||!latest()||Date.now()>=entry.expires||this.entries.get(kind)!==entry||
        entry.slots.get(key)!==slot)return false;
      if(!sameRoute(entry,endpoint)||cost.budget>endpoint.budget){withdrawSignal(entry,true);return false}
      if(ctx.host.blocked()||ctx.restricted()){
        withdrawSignal(entry);
        return false;
      }
      return true;
    };
    const probing=()=>live()&&timeLeft()>0&&initialScope===scope(task,[]);
    const current=()=>confirmRoute(entry,endpoint,inference,700,probing);
    const explain=(test:Measurement)=>!test.total?"在预算内未完成评测，已转回本机工具。":
      !opportunity(test,endpoint,task).length?"实测正确率、耗时或调用预算不足，使用本机工具。":invalid;
    let completed=false;
    const cooldown=(ms:number)=>{
      if(!latest()||ctx.deadline===undefined||!cost.calls||endpoint.source==="builtin"||
          this.entries.get(kind)!==entry||this.lifetime.signal.aborted||ctx.host.blocked())return;
      this.retryAfter.set(kind,{identity:entry.identity,source:endpoint.source,until:performance.now()+ms});
    };
    if(ctx.signal){
      ctx.signal.addEventListener("abort",()=>{
        // Rapid view changes must not relaunch a request still winding down.
        // A preemption is not a failed exam and never changes capability.
        if(kind==="resources"&&!completed)cooldown(timeLeft()?5_000:45_000);
        if(latest()&&this.entries.get(kind)===entry&&!completed&&!ticket.warmed&&(warming||!entry.report||entry.reportKey===key||slot.proposing)){
          this.scheduler.cancel("warm:"+kind);
          this.entries.set(kind,empty(entry.identity,entry.engine,entry.source,entry,false));
        }
      },{once:true});
    }

    const policy=kind==="create"&&recipe.capability?.revision===supported?this.experiment?.policy:undefined;
    let rejected=false;
    const probe={kind,suite,endpoint,cost,signal,current,live:probing,preferReuse,completion:policy?.completion,
      onRejected:()=>{rejected=true}};
    const qualify=(fresh?:Choice)=>{
      const test=entry.evaluated;
      return test?challenge(slot,fresh,task,opportunity(test,endpoint,task),preferReuse,test):undefined;
    };
    const reused=!!slot.stable&&!!entry.evaluated;
    const permitted=!entry.evaluated||opportunity(entry.evaluated,endpoint,recipe).length>0;
    const needsWork=!reused&&permitted;
    // A foreground timeout is a short-lived responsiveness observation,
    // not a low test score. No extra request and no repeat consent prompt
    // during the cooldown. Identity changes rebind a fresh entry above.
    const retry=this.retryAfter.get(kind);
    if(retry&&(retry.identity!==entry.identity||retry.source!==endpoint.source||performance.now()>=retry.until))
      this.retryAfter.delete(kind);
    else if(retry&&ctx.deadline!==undefined&&endpoint.source!=="builtin"&&needsWork)
      return tools("此模型刚才未能及时完成，本次直接使用本机工具。",endpoint,entry);
    if(endpoint.source==="cloud"&&needsWork){
      // Native consent is a prerequisite, not a provider call or a failed exam.
      const allowed=await bounded(signal,Math.min(timeLeft(),120000),async s=>endpoint.authorize?.(s)).catch(()=>false);
      if(!live()||ctx.restricted())return tools(inactive);
      if(!allowed){cost.budget=0;return tools(unauthorized,endpoint)}
      if(!timeLeft())return tools(exhausted,endpoint);
    }
    if(endpoint.source==="builtin"&&needsWork&&(!slot.attempted||!entry.evaluated)){
      // The scheduler owns the only running P3 slot. A queued or evicted
      // job cannot reserve capacity or block a later warm-up.
      warming=true;
      const admitted=this.warm(kind,suite,task,entry,slot,ticket,signal,endpoint,cost,preferReuse,ctx,policy?.packAt);
      if(admitted===false){
        warming=false;
        completed=true;
        return tools("本次未安排内置模型评测，已使用本机工具。",endpoint,entry);
      }
      return tools("内置模型已排队等待后台评测，本次使用本机工具。",endpoint,entry);
    }

    const foreground=async(token:AbortSignal)=>{
      inference=token;
      const exam=share&&endpoint.source==="local"&&!entry.evaluated&&needsWork?
        ticket.exam??={entry,key,controller:new AbortController()}:undefined;
      const fresh=needsWork&&endpoint.source!=="builtin"?await explore({...probe,signal:token,exam},task,entry,slot):undefined;
      delete ticket.exam;
      return await current()?{fresh}:undefined;
    };
    const delivery=ctx.deadline===undefined?await foreground(signal):
      timeLeft()?await bounded(signal,timeLeft(),foreground).catch(()=>undefined):undefined;
    if(!delivery||!timeLeft()||!live()||ctx.restricted()){
      if(latest()&&(inference.aborted||!timeLeft())){
        if(!signal.aborted&&!ctx.restricted()){
          cooldown(45_000);
          completed=true;
        }
        return tools(exhausted,endpoint);
      }
      return tools(inactive);
    }
    completed=true;
    const {fresh}=delivery;
    const test=entry.evaluated??unmeasured();
    const enabled=opportunity(test,endpoint,task);
    const trace=execution=new ExecutionTrace(started,recentFailures(slot,test,initialScope));
    const held=trace.suspended&&slot.stable?signature(slot.stable.program):undefined;
    const best=held?fallbacks(slot,task,enabled,preferReuse,test,new Set([held])):
      reused?preferred(slot,task,enabled,preferReuse,test):qualify(fresh);
    let failedInstalled=false;
    const recover=(reason:string)=>{
      const fallback=tools(reason,endpoint,entry);
      if(probing()&&entry.published===test&&this.baseCurrent(entry)&&entry.report===fallback.allocation&&
         !ctx.restricted()&&timeLeft()){
        if(failedInstalled)recoveredByTool(slot,test,initialScope);
        fallback.allocation.execution=trace.report(true);
        entry.result={exam:test,label:"rejected"};
      }
      return fallback;
    };
    if(!best){
      if(held)return recover("该版本连续两次未通过实际执行核验，暂用已验证的本机工具。");
      // The previous recipe may have lost its only usable step. Let the
      // next authorised request explore again instead of sticking to it.
      clearTiming(slot);
      if(reused&&permitted)entry.slots.set(key,renew(slot));
      const fallback=tools(explain(test),endpoint,entry);
      if(rejected&&probing()&&entry.published===test)entry.result={exam:test,label:"rejected"};
      return fallback;
    }

    const restore=kind==="board"&&slot.rollback&&best.program===slot.stable?.program&&
      !held&&!cost.calls&&ctx.boardGate?.()&&probing()&&this.baseCurrent(entry)?
      this.board.take(slot,entry.authority,test,scope(task,enabled),cost.budget,compile):undefined;
    if(restore?.selection==="tool"){
      const result=tools("在这个预设下，前一版未体现足够收益，本次使用本机工具。",endpoint,entry);
      if(live()&&entry.report===result.allocation&&this.baseCurrent(entry)){
        result.allocation.boardComparison=restore;
        result.allocation.execution=trace.report(true);
      }
      return result;
    }

    // Only pure execution is retried. Actual exports and consent-aware
    // success events belong to the separate receipt layer.
    const tried=new Set<string>(held?[held]:[]);
    // The competition already supplies preference order. A withdrawn or
    // expired implementation is removed before its turn, even if the
    // preceding artifact became unusable during evaluation.
    const offers=(first:Choice)=>readyChoices([first,...(first.alternatives??[])],
      x=>signature(x.program),x=>!tried.has(signature(x.program))&&!slot.degraded?.has(signature(x.program))&&
      !refused(x.program,slot.rejected)&&available(task,x));
    let pending=offers(best);
    let retryPure:Choice|undefined;
    let retried=false,announced=false;
    for(;;){
      let choice=retryPure??pending.take();
      retryPure=undefined;
      if(!choice&&retried&&reused){
        const next=fallbacks(slot,task,enabled,preferReuse,test,tried);
        if(next){pending=offers(next);choice=pending.take()}
      }
      if(!choice)break;
      const id=signature(choice.program);
      if(tried.has(id)||slot.degraded?.has(id)||refused(choice.program,slot.rejected))continue;
      if(!timeLeft())return tools(exhausted,endpoint,entry);
      if(!probing()||initialScope!==scope(recipe,[])||recipe.instructions!==slot.goal||
        !available(task,choice)||ctx.restricted())return tools(inactive);
      tried.add(id);
      let value:T;
      const packAt=choice.program.prepare!==undefined?policy?.packAt:undefined;
      const ready=lookup(slot.ready,task,choice,test,preferReuse,packAt);
      const by=ctx.deadline;
      const path=by!==undefined&&Number.isFinite(by)&&reused&&entry.authority&&slot.candidateId&&
        !slot.rollback&&!preferReuse&&!held&&!retried&&!trace.retries&&!trace.previousFailures&&!cost.calls&&
        slot.stable?.program===choice.program&&slot.cycle?.exam===test&&!slot.cycle.losses&&
        slot.cycle.preferReuse===preferReuse&&slot.cycle.conditions===scope(task,enabled)&&
        entry.published===test&&this.baseCurrent(entry)?
        executionPath(test,choice.program,initialScope,compile,!!ready,packAt):undefined;
      if(path&&deferForTime(slot,path,Math.min(by!,ctx.readyProviderBy??Infinity)-performance.now())){
        const fallback=tools("此前两次执行耗时都超过本轮剩余时间，直接使用本机工具。",endpoint,entry);
        if(live()&&entry.published===test&&this.baseCurrent(entry)&&entry.report===fallback.allocation)
          fallback.allocation.execution={...trace.report(true),timing:"deferred"};
        return fallback;
      }
      // Only a currently applicable, previously checked recipe can shorten
      // the clock. Tool fallback, cold discovery and challengers cannot.
      if(ctx.ready&&!announced&&!retried&&reused&&!slot.rollback&&slot.stable?.program===choice.program&&
        !cost.calls&&entry.published===test&&this.baseCurrent(entry)&&timeLeft()){
        announced=true;
        ctx.ready?.();
        if(!probing()||ctx.restricted())return tools(inactive);
      }
      binding();
      if(!timeLeft())return tools(exhausted,endpoint,entry);
      const program=choice.program;
      // A confirmed READY hit can only tighten the original optional
      // window. Measure the runner itself, excluding inspection and setup.
      const limit=path?Math.min(by!,ctx.deadline??Infinity):Infinity;
      const began=path?performance.now():0;
      try{value=trace.measure(true,()=>execute(structuredClone(program),packAt,ready?.artifact))}
      catch(error){
        binding();
        clearTiming(slot);
        if(error instanceof WaitExpired||error instanceof Error&&
           (error.name==="AbortError"||error.name==="TimeoutError"))return tools(inactive,endpoint,entry);
        // A broken prepared artifact cannot poison the regular runner or
        // force a model call. Retry once using the original pure executor.
        if(ready&&!packAt){
          trace.retries++;
          delete slot.ready;
          tried.delete(id);
          retryPure=choice;
          continue;
        }
        if(packAt&&this.experiment){
          trace.retries++;
          // Retry just the pure runner once. No inputs, output or exception
          // enter the experiment. Keep the baseline for the session.
          this.experiment.policy.packAt=0;
          this.experiment.packedDisabled=true;
          delete slot.ready;
          tried.delete(id);
          retryPure=choice;
          continue;
        }
        trace.failures++;
        if(slot.stable?.program===program&&slot.candidateId)failedInstalled=true;
        retried=true;
        continue;
      }
      const finished=path?performance.now():0;
      binding();
      if(!live()||!this.baseCurrent(entry)||initialScope!==scope(recipe,[])||recipe.instructions!==slot.goal||
        !available(task,choice)||ctx.restricted())return tools(inactive);
      const previous=slot.cycle;
      const review=previous?.exam===test&&previous.preferReuse===preferReuse&&
        previous.conditions===scope(task,enabled)?previous.review:undefined;
      const {upgraded,rollback,renewed}=install(slot,choice,preferReuse,test,task,enabled);
      if(kind==="board")this.board.identify(slot);
      clearFailures(slot);
      const overrun=path&&began<limit&&finished>=limit;
      if(overrun)observeTiming(slot,path,task,finished-began,entry.expires);
      else clearTiming(slot);
      // Once the final comparison is over only the artifact actually used
      // remains ready. A failed or stale challenger must qualify from scratch.
      if(slot.ready?.length)slot.ready=ready?[ready]:undefined;
      if(previous?.prepared&&!upgraded&&slot.cycle)delete slot.cycle.review;
      const reason=held?"原版本两次执行核验失败，已改用通过当前核验的备选组合。":
        retried?"执行核验未通过，改用通过检查的另一组合。":
        rollback?(reused?"实际效果下降，已恢复通过本次核验的备选组合。":"实际效果下降，已重新生成并核验新方案。"):
        upgraded?"连续两轮本机对照显示稳定收益，本次核验后已改用更优组合。":
        renewed?"已按最新评测和任务约束重新核验原方案，本次继续使用。":
        reused?"复用此前验证通过的组合。":
        choice.program.prepare!==undefined&&choice.program.finish!==undefined?
        "两个步骤均通过基础和进阶实测，本机核验了模型方案。":"只采用通过实测和独立核验的步骤，其余由本机工具完成。";
      const detail=reason+(choice.native?"其中一步由本机工具提供。":"")+
        (cost.avoidedRetry?"本机补齐方案，省去一次本地模型重试。":"")+
        (packAt?"清理步骤复用了本机行缓冲区。":"");
      const allocation=report(suite,recipe,endpoint.source,test,cost,detail,choice,reused,slot.observed);
      allocation.execution=trace.report(false);
      if(restore&&rollback&&program===best.program&&!retried)allocation.boardComparison=restore;
      if(overrun)allocation.execution.timing="overrun";
      if(ready){
        this.preparedIncumbents.add(ready);
        allocation.precomputed=ready.origin;
      }
      if(review&&(!previous?.prepared||upgraded))allocation.review=structuredClone(review);
      allocation.candidateId=slot.candidateId;
      completed=true;
      entry.authority??=Symbol();
      entry.last=slot;
      entry.reportKey=key;
      entry.report=allocation;
      entry.result=retried?{exam:test,label:"rejected"}:upgraded?{exam:test,label:"opportunity"}:undefined;
      // Only a completed review advances the cycle. Rejected work remains
      // due on the next active use and cannot count towards a promotion.
      if(this.compete(kind,entry,slot,task,enabled,endpoint,ctx,ticket)===false)
        allocation.reason+=" 本次未安排后台复评。";
      return {value,allocation};
    }
    return retried?recover(invalid):tools(invalid,endpoint,entry);
  }
}
