import {compatible,ports,supported,type Catalog} from "../platform/schema";
import type {CycleReceipt,DataType,Design} from "../platform/contract";
import {researchAllowed,type Signal} from "../platform/improve";
import {ResultCache} from "./cache";
import {ResearchProgram,type StudyOffer} from "./lab/program";
import type {StudyContext} from "./lab/lessons";
import {classify,type Goal} from "./research/filter";
import {DecisionEvidence} from "./research/decisionEvidence";
import {LocalResearch} from "./research";
import {WorkflowPreparation} from "../adaptive/workflowPreparation";
import {budgetFor,ServiceScheduler} from "./scheduler";
import {ComparisonWindow,ExecutionWindow} from "./window";

// Only the wait preference survives planning. The original wording and
// material never enter the scheduler or the background job queue.
export type Pace="now"|"quick"|"thorough";
export function preference(goal:string):Pace|undefined{
  if(/不要等|不用等|不需要等|无需等待|别等|别让我等|不想等|不能等|不等了|不(?:愿意|可以)(?:多)?等|立即给(?:我)?结果|直接给(?:我)?结果/.test(goal))return "now";
  if(/不赶时间|不着急|不急|不紧急|愿意(?:多)?等|可以(?:多)?等|慢慢来|质量优先|充分比较/.test(goal))return "thorough";
  if(/紧急|尽快|立刻|马上|赶时间|速度优先/.test(goal))return "quick";
}

type Option={priority:number;goal:string;text:string;cap:{permission:string}};
const limits={
  reuse:{ms:36,reads:7,trials:5},
  light:{ms:70,reads:12,trials:9},
  compare:{ms:110,reads:18,trials:10},
  deep:{ms:150,reads:24,trials:10}
};

export type PreparedEdges=ReadonlyMap<string,readonly string[]>;
type PortShape=readonly [string,DataType,DataType,number,string,boolean];

// Material, labels, adapter closures and permission grants must not enter the
// background index. Every consumer still goes through the live catalog.
function shape(catalog:Catalog):PortShape[]{
  return Array.from(catalog,([id,a])=>{
    const c=a.capability;
    return [id,c.input,c.output,ports(c).length,c.permission,supported(a)] as const;
  });
}
function signatureFor(rows:PortShape[]){
  // Directory order is a preference when building a new set of proposals.
  // Reordering alone does not invalidate an existing compatible edge.
  return JSON.stringify([...rows].sort(([a],[b])=>a<b?-1:a>b?1:0));
}
function compile(producers:Set<string>,rows:PortShape[],expired:()=>boolean):PreparedEdges|undefined{
  const index=new Map<string,string[]>();
  for(const [id,,out] of rows){
    if(!producers.has(id))continue;
    if(expired())return;
    index.set(id,rows.filter(([,input,output,arity,,available])=>
      available&&arity===1&&output!=="none"&&compatible(out,input)).map(([key])=>key));
  }
  return index;
}

// Scope = one task and one immutable design revision. There is no global
// cache shared between profiles, boards, windows or even adjacent revisions.
export class TaskCycle {
  readonly cache=new ResultCache();
  readonly gaps=new DecisionEvidence();
  readonly lab:ResearchProgram;
  readonly modules:WorkflowPreparation;
  private readonly research=new LocalResearch();
  private evidence?:number;
  private index?:{signature:string;edges:PreparedEdges};
  private correction?:{version:number;signature:string;producers:Set<string>;restricted:()=>boolean;expired:()=>boolean};
  private readonly prepareKey:string;
  private readonly researchKey:string;
  private readonly scheduler:ServiceScheduler;
  private readonly pace?:Pace;
  constructor(taskId:string,scheduler:ServiceScheduler,goal="",inherited?:Pace){
    this.scheduler=scheduler;
    this.lab=new ResearchProgram(scheduler,"lab:"+taskId,undefined,undefined,this.research);
    this.modules=new WorkflowPreparation(scheduler,taskId,()=>this.workflow());
    this.pace=preference(goal)??inherited;
    this.prepareKey="ports:"+taskId;
    this.researchKey="research:"+taskId;
  }
  decide(d:Design,start:number,adviceReady:boolean,urgent:boolean,failures:number,load=0,goal="",matched=0,limited=false){
    const pressure=Math.max(Number.isFinite(load)?load:0,this.scheduler.load());
    return decide(d,start,adviceReady?"advice":false,urgent,failures,pressure,preference(goal)??this.pace,matched,limited);
  }
  reset(){
    this.correction=undefined;
    this.scheduler.cancel(this.prepareKey);
    this.index=undefined;
    this.cache.reset();
    this.stopResearch();
  }
  prepare(design:Design,catalog:Catalog,restricted:()=>boolean,priority:2|3=3,expired:()=>boolean=()=>false){
    if(expired())return;
    const producers=new Set(design.steps.map(s=>s.op));
    const rows=shape(catalog);
    if(expired())return;
    // A correction may still be waiting for its first idle turn when the
    // next foreground run asks for the same ports. Keep the original job,
    // including its own restriction check and non-renewable deadline.
    const pending=this.correction;
    // A host without queue introspection cannot vouch for a live job.
    const waiting=()=>this.scheduler.waiting?.(this.prepareKey,2)===true;
    if(pending&&pending.version===design.version&&pending.producers.size===producers.size&&
       [...producers].every(id=>pending.producers.has(id))&&waiting()&&
       pending.signature===signatureFor(rows)){
      try{
        if(restricted()){
          if(this.correction===pending)this.scheduler.cancel(this.prepareKey);
          return;
        }
        const valid=!pending.expired()&&!pending.restricted();
        if(this.correction!==pending||valid&&waiting())return;
      }catch{
        // A stale optional guard may have lost its window. It cannot fail
        // the active user's delivery or supply a replacement permission.
        if(this.correction===pending)this.scheduler.cancel(this.prepareKey);
        return;
      }
    }
    const correction=this.correction=priority===2?
      {version:design.version,signature:signatureFor(rows),producers,restricted,expired}:undefined;
    const clear=()=>{if(this.correction===correction)this.correction=undefined};
    const queued=this.scheduler.defer(this.prepareKey,priority,(signal,current=()=>!signal.aborted)=>{
      const ended=()=>expired()||!current()||!!correction&&this.correction!==correction;
      try{
        if(signal.aborted||restricted()||ended())return;
        const edges=compile(producers,rows,ended);
        if(!edges||ended())return;
        const signature=correction?.signature??signatureFor(rows);
        if(!signal.aborted&&!restricted()&&!ended())this.index={signature,edges};
      }finally{clear()}
    },undefined,clear);
    if(!queued)clear();
  }
  prepared(catalog:Catalog){
    if(this.index&&this.index.signature!==signatureFor(shape(catalog))){
      // Catalog topology affects suggestions, not unrelated immutable pure
      // transforms. Their own implementation and parent identities govern reuse.
      this.index=undefined;
    }
    return this.index?.edges;
  }

  // The host returns a separate consent-window aggregate. A permission bit
  // alone must never convert old service history into research evidence.
  startStudy(goal:Goal,training:boolean,authorized:()=>boolean,context:StudyContext){
    const report=this.lab.start(goal,training,authorized,context);
    // A stop erased the old evidence. A new request on the same receipt
    // must pass the host's fresh consent checks and the lab's own admission
    // before binding a key again. Never replace an existing key on drift.
    if(this.evidence===undefined&&(report?.state==="running"||report?.state==="finished")&&
       context.execution==="verified"&&context.deliveredViews===context.expectedViews){
      const proof=classify(context.sample);
      if(proof?.goal===goal)this.evidence=proof.key;
    }
    return report;
  }

  beginRun(version:number,goalVersion:number){
    this.modules.interrupt();
    this.research.clearReturn();
    const offer=this.lab.take(version,goalVersion);
    this.lab.interrupt(offer);
    return offer;
  }

  inventory(profile:Signal|undefined,offer?:StudyOffer){
    const sample=researchAllowed(profile)?profile.researchSample:undefined;
    const proof=sample&&classify(sample);
    if(!proof||!this.currentEvidence(proof.key))return;
    return offer?this.lab.preview(offer,this.research,proof.key,proof.goal):this.research.runtime()?.inventory();
  }

  learn(profile:Signal|undefined,restricted:()=>boolean,offer?:StudyOffer){
    const sample=researchAllowed(profile)&&!restricted()?profile.researchSample:undefined;
    const eligible=sample&&classify(sample);
    if(!eligible||!sample){this.stopResearch();return}
    // Even a majority in the same direction can represent another window.
    if(this.evidence!==undefined&&eligible.key!==this.evidence){
      this.modules.reset();
      this.research.reset();
      this.gaps.clear();
    }
    this.evidence=eligible.key;
    this.research.observe(sample,true,offer,restricted);
    this.scheduler.defer(this.researchKey,4,(signal,current)=>{
      if(signal.aborted||restricted())return;
      this.research.run(signal,current);
    });
    return this.research.rank.bind(this.research);
  }
  workflow(){return this.research.workflow()}
  currentEvidence(key:number){return this.evidence===key}
  runtime(){return this.research.runtime()}
  stopResearch(){
    this.modules.reset();
    this.gaps.clear();
    this.evidence=undefined;
    this.scheduler.cancel(this.researchKey);
    this.lab.stop();
    this.research.reset();
  }
  report(){
    const {version,experiments,compositions}=this.research.report();
    const returned=this.research.returned();
    return {researchVersion:version,experiments,...(returned?{researchReturn:returned}:{}),
      workflowTrials:compositions.reduce((count,item)=>count+item.trials,0),
      workflowChecks:this.workflow()?.checks??0};
  }
}

export function decide(d:Design,start:number,ready:boolean|"advice",urgent:boolean,failures:number,load=0,pace?:Pace,matched=0,limited=false){
  const thorough=pace==="thorough";
  const fast=pace==="quick"||pace==="now"||(!thorough&&urgent);
  const pressure=Number.isFinite(load)?Math.max(0,Math.min(1,load)):0;
  const selection=matched===d.steps.length?"reuse":matched>0?"delta":"compute";
  const depthFor=(hits:number)=>failures>0||thorough?"deep":limited?"light":d.steps.length-hits>=5?"deep":
    d.steps.length-hits>1?"compare":"light";
  // Port indexes and trial costs accelerate optional advice. They do not
  // perform an outstanding step or shorten a sandbox operation's lease.
  const budget=budgetFor({steps:d.steps.length,ready:ready===true||selection==="reuse",urgent:fast,thorough,load:pressure,start});
  let progressAt:number|undefined,progressWall:number|undefined;
  const sent=()=>{
    progressWall??=performance.now();
    progressAt??=progressWall-window.confirmationMs;
  };
  function optional(reused:number,profile?:Signal){
    const limit=limits[reused===d.steps.length?"reuse":depthFor(reused)];
    const scale=(fast?0.5:1)*(1-pressure*0.65);
    const cap=pace==="now"||profile?.paused?0:limit.ms*scale;
    // Timers cannot interrupt a chain of synchronous trials and microtasks.
    // All reads and trials share one deadline on the same clock as the run.
    const now=performance.now();
    const ms=Math.max(0,Math.floor(Math.min(cap,budget.firstBy+window.confirmationMs-now)));
    const deadline=now+ms;
    const expired=()=>performance.now()>=deadline;

    // Estimate the extra wait before requesting preferences or running a
    // trial. These are conservative planning costs, never an admission score.
    // Current relevance buys more comparison time than speculative discovery.
    function select<T extends Option>(ranked:T[],runtime?:ReturnType<TaskCycle["runtime"]>):T[]{
      const result:T[]=[];
      let remaining=deadline-performance.now();
      const interest=thorough?1.5:(profile?.level??3)<3?0.8:1;
      const reads=Math.ceil(limit.reads*scale),trials=Math.ceil(limit.trials*scale);
      let local=0;
      for(const edge of ranked){
        if(expired()||result.length>=reads)break;
        const trial=edge.cap.permission==="local";
        if(trial&&local>=trials)continue;
        const cost=1+(trial?Math.floor(edge.text.length/6000)+(runtime?.cost(pressure,edge.text.length)??0):0);
        const benefit=(Math.max(0,edge.priority)+1)*(edge.goal==="immediate"?2:1)*interest;
        const wait=cost*(1+(1-remaining/ms))/scale;
        if(cost>remaining||benefit<=wait)continue;
        remaining-=cost;
        if(trial)local++;
        result.push(edge);
      }
      return expired()?[]:result;
    }
    const comparison=new ComparisonWindow(deadline,scale);
    return {ms,expired,select,comparison};
  }
  function receipt(outcome:CycleReceipt["outcome"],reused:number,cycle:TaskCycle,partial=false):CycleReceipt{
    const wall=performance.now(),human=window.confirmationMs,end=wall-human;
    const first=progressAt??(outcome==="unknown"||partial?end:undefined);
    const firstWall=progressWall??wall;
    return {outcome,version:d.version,selection,matched,...window.report(),finishWithinBudget:end<=budget.finishBy,
      ...(human>0?{confirmationMs:Math.round(human),wallMs:Math.round(wall-budget.start),
        wallFinishWithinBudget:wall<=budget.finishBy,
        ...(first===undefined?{}:{wallFirstMs:Math.round(firstWall-budget.start),wallFirstWithinBudget:firstWall<=budget.firstBy})}:{}),
      depth:reused===d.steps.length?"reuse":depthFor(reused),
      ...(first===undefined?{}:{firstResultMs:Math.max(0,Math.round(first-budget.start)),
        firstWithinBudget:first<=budget.firstBy,
        firstResultKind:progressAt!==undefined?"stage":partial?"partial":"complete"} as const),
      firstMs:Math.round(budget.firstBy-budget.start),finishMs:Math.round(budget.finishBy-budget.start),
      elapsedMs:Math.max(0,Math.round(end-budget.start)),reused,prepared:!!ready,...cycle.report()};
  }
  // Deferred port preparation may continue after the first response. If it
  // misses the finish deadline, the next run still has the live catalog.
  const finishExpired=()=>performance.now()>=budget.finishBy+window.confirmationMs;
  // A confirmed independent stage has already satisfied the first wait.
  // Otherwise acknowledgements and advisory work must also leave room for
  // copying the verified result, timer granularity and the last live guard.
  function journalBy(){
    const now=performance.now();
    const firstLeft=budget.firstBy+window.confirmationMs-now;
    // If execution itself crossed T6, still record its outcome once. Leave
    // the first deadline missed. This extra wait spends T7, never resets it.
    if(progressAt!==undefined||firstLeft<=0)
      return now+Math.min(progressAt!==undefined?100:32,Math.max(0,budget.finishBy+window.confirmationMs-now)*0.4);
    return now+Math.max(1,Math.min(100,Math.floor(firstLeft*0.4)));
  }
  function advisoryMs(ms:number){
    const left=budget.firstBy+window.confirmationMs-performance.now();
    return Math.max(0,Math.min(ms,Math.floor(left-18)));
  }
  const window=new ExecutionWindow(budget.firstBy,budget.finishBy,undefined,
    {fast,depth:selection==="reuse"?"reuse":depthFor(matched)});
  return {optional,finishExpired,journalBy,advisoryMs,receipt,window,sent,pressure,firstBy:budget.firstBy,finishBy:budget.finishBy};
}
