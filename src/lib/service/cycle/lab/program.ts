import type {ServiceScheduler} from "../scheduler";
import {Lessons,type Factor,type Finding,type StudyContext} from "./lessons";
import {classify,qualifyCheck,type CheckResult,type Goal} from "../research/filter";
import {project,type Release} from "../research/admission";
import {competePressure,discardPressure} from "../research/pressure";
import {canRetry,replay,type Area,type Score} from "./trials";
import {search,holdout} from "./isolated";
import type {Comparison} from "./paired";
import {Isolation,type Allowed} from "../research/isolation";

export type StudyOffer=Readonly<{goal:Goal;day:string}>;
type Transfer={owner:object;key:number;releases:readonly Release[];record:(result:CheckResult)=>void;allows:Allowed};
const offers=new WeakMap<StudyOffer,Transfer>();

// One-shot, process-local authority. A renderer copy, another task, a
// second read or a change to the journal window cannot import the study.
export function claimStudy(offer:StudyOffer,owner:object,key:number,goal:Goal,day:string){
  const transfer=offers.get(offer);
  if(!transfer||transfer.owner!==owner)return;
  offers.delete(offer);
  if(transfer.key===key&&offer.goal===goal&&offer.day===day)
    return {releases:transfer.releases,record:transfer.record,allows:transfer.allows};
}
type State="running"|"finished"|"expired"|"stopped";
export type StudyReport={state:State;goal:Goal;findings:Finding[];remaining:number;verified:Area[];
  support?:"limited"|"repeated";revisions?:Partial<Record<Area,number>>;
  priority?:Area[];factors?:Factor[];comparison?:Comparison};

const order:Record<Goal,readonly Area[]>={
  exact:["RE3","RE5","RE4","RE6","RE2","RE1","RE7","RE8","RE9"],
  continuity:["RE4","RE7","RE8","RE5","RE2","RE3","RE6","RE9","RE1"],
  intent:["RE7","RE9","RE6","RE8","RE2","RE5","RE3","RE4","RE1"]
};
function clean(x:Score|undefined):Score|undefined{
  if(!x||![x.total,x.before,x.after].every(Number.isFinite)||x.total<=0||
     x.before<0||x.after<0||x.before>x.total||x.after>x.total)return;
  return {before:x.before,after:x.after,total:x.total};
}
function better(x?:Score){
  return !!x&&x.after>x.before&&(x.after-x.before)/x.total>=0.05;
}

// Experimental material stays here. Only inert projections can be bound
// to this task's next service run. They never authorize execution.
export class ResearchProgram{
  private readonly library=new Map<Area,{candidate:unknown;release:Release}>();
  private pressure?:Release;
  private dropPressure(){
    if(this.pressure)discardPressure(this.pressure);
    this.pressure=undefined;
  }
  private pending?:StudyOffer;
  private readonly lessons=new Lessons();
  private quarantine?:{key:number;version:number;goalVersion:number;day:string;block:Isolation};
  private revision=0;
  private scope?:{version:number;goalVersion:number;day:string;key:number};
  private run?:{report:StudyReport;until:number;valid:()=>boolean};
  constructor(private readonly scheduler:ServiceScheduler,private readonly key:string,
    private readonly now=()=>performance.now(),private readonly today=()=>new Date().toDateString(),
    private readonly recipient?:object){}

  stop(){
    this.interrupt();
    this.quarantine=undefined;
    this.lessons.clear();
  }

  // A foreground run can carry exactly its own newly claimed offer.
  interrupt(transfer?:StudyOffer){
    if(!transfer||this.pending!==transfer)this.dropPressure();
    if(this.pending&&this.pending!==transfer){offers.delete(this.pending);this.pending=undefined}
    this.scheduler.cancel(this.key);
    this.library.clear();
    this.run=undefined;
    this.scope=undefined;
  }

  private expire(report:StudyReport){
    this.dropPressure();
    this.scheduler.cancel(this.key);
    this.library.clear();
    this.lessons.clear();
    report.state="expired";
    report.verified=[];
    delete report.revisions;
  }

  status():StudyReport|undefined{
    const state=this.run;
    if(!state)return;
    try{if(!state.valid()){this.stop();return}}catch{this.stop();return}
    if(state.report.state==="running"&&this.now()>=state.until){
      this.expire(state.report);
    }
    return structuredClone(state.report);
  }

  start(goal:Goal,training:boolean,authorized:()=>boolean,context?:StudyContext):StudyReport|undefined{
    this.interrupt();
    const day=this.today();
    const valid=()=>{
      try{return authorized()===true&&day===this.today()}catch{return false}
    };
    if(!valid()||!Object.hasOwn(order,goal)){this.stop();return}
    const plan=context===undefined?undefined:this.lessons.plan(goal,context,order[goal],day);
    if(!plan){
      this.lessons.clear();
      if(context!==undefined)return;
    }
    const data=context&&plan&&classify(context.sample);
    if(context&&data){
      const {version,goalVersion}=context,prior=this.quarantine;
      if(!prior||prior.day!==day||prior.version!==version||prior.goalVersion!==goalVersion||prior.key!==data.key)
        this.quarantine={version,goalVersion,day,key:data.key,block:new Isolation()};
      if(context.execution==="verified"&&context.expectedViews===context.deliveredViews)
        this.scope={version,goalVersion,day,key:data.key};
    }
    const block=context&&this.quarantine?.block;
    const queue=(plan?.priority??order[goal]).map(engine=>({engine,round:0 as 0|1}));
    const report:StudyReport={state:"running",goal,findings:[],verified:[],remaining:queue.length,...plan};
    let extra=plan?.factors.includes("list-comparison")===true;
    if(data)report.support=data.strength;
    const now=this.now,until=now()+12_000;
    const run=this.run={report,until,valid};
    const schedule=()=>{
      if(this.run!==run)return;
      report.remaining=queue.length+Number(extra);
      if(!valid()){this.stop();return}
      if(now()>=until){this.expire(report);return}
      if(!queue.length&&!extra){
        if(plan)this.lessons.settle(report.findings,report.comparison);
        report.revisions=Object.fromEntries([...this.library].map(([id,entry])=>[id,entry.release.version]));
        report.state="finished";
        return;
      }
      const discarded=()=>{
        if(this.run!==run||report.state!=="running")return;
        this.dropPressure();
        this.library.clear();
        this.lessons.clear();
        report.verified=[];
        report.state=now()>=until?"expired":"stopped";
      };
      const accepted=this.scheduler.defer(this.key,4,(signal,current=()=>!signal.aborted)=>{
        const live=()=>{
          if(this.run!==run)return false;
          if(!current()){discarded();return false}
          try{if(!valid()){this.stop();return false}}catch{this.stop();return false}
          if(!current()||this.run!==run){discarded();return false}
          if(now()>=until){this.expire(report);return false}
          return true;
        };
        if(!live())return;
        if(!queue.length){
          // One more idle slot inside the original deadline, only for
          // independent methods that passed the full admission process.
          extra=false;
          const reuse=this.library.get("RE5")?.release.method;
          const order=this.library.get("RE9")?.release.method;
          if(reuse?.engine==="RE5"&&order?.engine==="RE9"){
            const by=Math.min(until,now()+32);
            const active=()=>live()&&now()<by;
            try{
              const proof=this.lessons.compare(reuse.mode,order.mode,active);
              if(proof&&active())report.comparison=proof;
            }catch{ /* An interrupted comparison is not technical evidence. */ }
          }
          if(live())schedule();
          return;
        }
        const {engine,round}=queue.shift()!;
        const start=now();
        const item:Finding={engine,round:round===0?1:2,verdict:"declined",ms:0};
        const train=training===true&&engine==="RE1";
        try{
          if(engine==="RE1"&&!train)item.verdict="blocked";
          else{
            const trial=search({engine,goal,round},signal,train);
            if(!live())return;
            item.dev=trial?.dev;
            // A tool that fails some of its development contracts may be
            // useful to study, but must not be submitted for adoption.
            const complete=engine!=="RE3"&&engine!=="RE4"||item.dev?.after===item.dev?.total;
            if(trial&&complete&&better(item.dev)){
              const checked=holdout(trial,signal,train,live);
              const candidate=checked?.candidate;
              item.test=checked?.score;
              if(!live())return;
              const stable=checked?.stable&&better(item.test);
              const method=stable&&project(engine,goal,candidate,train);
              if(!live())return;
              if(method&&block&&!block.allows(method)){
                // No fresh vote or version for an already failed method.
                item.verdict="isolated";
              }else if(method&&now()-start<=32){
                const release=Object.freeze({version:this.revision+1,method});
                if(method.engine==="RE2"){
                  const proof=competePressure(release,goal,live);
                  if(!live()){discardPressure(release);return}
                  if(!proof||now()-start>32){discardPressure(release);throw Error("计价复验未通过。")}
                  this.pressure=release;
                }
                this.revision=release.version;
                this.library.set(engine,{candidate,release});
                report.verified.push(engine);
                item.verdict="passed";
              }
            }else if(item.dev){
              item.verdict="no-gain";
              // Only development results may lead to a new hypothesis.
              // Never tune against the independent verification sample.
              if(round===0&&canRetry(engine)&&now()-start<16&&now()+100<until){
                queue.push({engine,round:1});
                item.verdict="retry";
              }
            }
          }
        }catch{item.verdict="declined"}
        if(!live())return;
        item.ms=Math.max(0,Math.ceil(now()-start));
        report.findings.push(item);
        schedule();
      },until,discarded);
      if(accepted===false)discarded();
    };
    schedule();
    return this.status();
  }

  // No credential, trained weights, user records or executor is exported.
  preview(offer:StudyOffer,owner:object,key:number,goal:Goal){
    if(this.pending!==offer||offer.day!==this.today()||offer.goal!==goal)return;
    const transfer=offers.get(offer);
    if(!transfer||transfer.owner!==owner||transfer.key!==key)return;
    const revisions:Partial<Record<Area,number>>={};
    for(const release of transfer.releases)revisions[release.method.engine]=release.version;
    return Object.freeze({revisions:Object.freeze(revisions)});
  }
  take(version:number,goalVersion:number):StudyOffer|undefined{
    const scope=this.scope;
    if(!scope||scope.version!==version||scope.goalVersion!==goalVersion||scope.day!==this.today())return;
    const status=this.status();
    if(!status||status.state!=="finished"||this.scope!==scope)return;
    this.scope=undefined;
    const block=this.quarantine?.block;
    if(!this.recipient||!this.library.size||!block)return;
    const offer=Object.freeze({goal:status.goal,day:scope.day});
    const releases=Object.freeze([...this.library.values()].map(entry=>entry.release));
    const record=(input:CheckResult)=>{
      const row=qualifyCheck(this.pending===offer&&this.quarantine?.block===block&&scope.day===this.today(),input);
      if(!row)return;
      const entry=releases.find(item=>item.version===row.version&&item.method.engine===row.engine);
      if(!entry)return;
      block.reject(entry.method,row);
      this.lessons.review(row);
    };
    offers.set(offer,{owner:this.recipient,key:scope.key,releases,record,allows:block.allows});
    this.pending=offer;
    return offer;
  }

  // Recheck the installed candidate on demand, retaining no data beyond this
  // revision. A copied score or renderer-supplied artifact cannot pass here.
  recheck(signal:AbortSignal,training:boolean){
    const snapshot=this.status();
    if(snapshot?.state!=="finished")return [];
    const evidence=[];
    for(const [engine,entry] of this.library){
      if(signal.aborted)return [];
      if(engine==="RE1"&&training!==true)continue;
      const score=clean(replay(engine,snapshot.goal,structuredClone(entry.candidate),signal,training&&engine==="RE1"));
      if(signal.aborted||this.status()?.state!=="finished")return [];
      if(better(score))evidence.push({engine,version:entry.release.version,score});
      else{
        if(engine==="RE2")this.dropPressure();
        this.library.delete(engine);
        if(this.pending)offers.delete(this.pending);
        // An unavailable score can also mean cancellation or a time limit.
        // Retire this release, but do not manufacture a live failure.
        const failed=qualifyCheck(!!score&&!!this.quarantine,{engine,version:entry.release.version,result:"failed"});
        if(failed){
          this.quarantine?.block.reject(entry.release.method,failed);
          this.lessons.review(failed);
        }
        if(this.run?.report.revisions)delete this.run.report.revisions[engine];
        if(this.run)this.run.report.verified=this.run.report.verified.filter(item=>item!==engine);
      }
    }
    return evidence;
  }
}
