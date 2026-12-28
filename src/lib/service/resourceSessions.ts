import {type Host,type ServiceAccess} from "./access";
import type {Kind as Cell} from "../living";
import type {WorldTask} from "../worldNeeds";
import type {ServiceScheduler} from "./cycle/scheduler";
import type {sceneTime} from "./cycle/sceneTime";
import {ResourcePreparation} from "./resourcePreparation";
import {forecastScope,type ForecastScope} from "./flowForecast";
import {resourceMemory, resourceSignals} from "./cycle/memory";
import {waitUntil,WaitExpired} from "./cycle/limits";
import {confirmedCall} from "./cycle/commit";
import {scanAllowance} from "./resourceTiming";
import type {Allocator} from "./adaptive/allocator";
import {acceptsResources,makeResourceRecipe,suite} from "./adaptive/resources";
import { check, type Payload } from "./protocol";
import { preparePublic, publicScope, rankResources, resourceCandidates, resourceInput, resourcePlan, type Observation, type CandidateRule, type Signal, type Signals } from "./resourcePlan";

type Active = { id: string; guest?: number; observation: Observation };
type Receipt = {
  key: string; cell: Cell; controller: AbortController; expires: number;
  items: Map<string, CandidateRule>; checkpoint: number; local: boolean; active?: Active; used: WeakSet<object>;
  undo?: { bucket: string; id: string; before?: Signal; version: number };
};
const day=()=>Math.floor(Date.now()/86400000);
function response(recorded:boolean,value?:Signal) {
  return {ok:true,recorded,kept:!!value?.kept,useful:!!value?.useful,dismissed:!!value?.dismissed,observed:!!value?.uses,learned:(value?.uses||0)>=2};
}

// Opaque tickets bind outcomes to candidates chosen in the main process.
// Explicit choices can be held in RAM. Quiet use needs encrypted consent.
// A renderer never supplies a URL, role, duration, counter or success flag.
export class ResourceSessions {
  private sessions=new Map<string,Receipt>();
  private pending=new Map<string,AbortController>();
  private choices:Signals={};
  private revision=0;
  private host?:Host["resources"];
  private readonly preview:ResourcePreparation;
  private previewOwner?:AbortController;

  constructor(scheduler:ServiceScheduler){
    this.preview=new ResourcePreparation(scheduler);
  }

  anticipate(host:Host,access:ServiceAccess,until:number){
    this.previewOwner=undefined;
    const ticket=this.preview.begin();
    return (priority?:WorldTask,forecast?:ForecastScope)=>{
      if(!priority)return;
      const scope=publicScope(priority);
      const path=forecast?.path.task===priority?forecast:undefined;
      this.preview.match(ticket,scope,host,access,path,true);
      if(!ticket.predicted)this.preview.stage(ticket,scope,host,access,until,undefined,path);
    };
  }

  reset() {
    this.previewOwner=undefined;
    this.preview.reset();
    for (const key of [...this.pending.keys()]) this.leave(key);
    this.host?.reset();
    this.choices={};
    this.revision++;
  }
  holds(session:string){
    const row=this.sessions.get(session);
    return !!row&&!row.controller.signal.aborted&&Date.now()<row.expires;
  }
  leave(key:string) {
    if(this.previewOwner&&this.pending.get(key)===this.previewOwner){
      this.previewOwner=undefined;
      this.preview.reset();
    }
    this.pending.get(key)?.abort();
    this.pending.delete(key);
    for (const [id,row] of this.sessions) if (row.key===key) {
      row.active?.observation.close();
      this.sessions.delete(id);
    }
  }
  private sessionMemory(cell:Cell,known=false) {
    return {local:false,signals:resourceSignals(this.choices,cell),version:this.revision,known};
  }
  private async memory(host:Host,cell:Cell) {
    try {
      const raw=await host.feedback({action:"resourceSignals"});
      const value=resourceMemory(raw,cell);
      if (value) return {local:true,signals:value.signals,version:value.version,known:true};
      // The host may explicitly disable resource history. A missing answer
      // must not be mistaken for proof that nothing was declined.
      if(raw&&typeof raw==="object"&&!Array.isArray(raw)&&Object.getOwnPropertyDescriptor(raw,"enabled")?.value===false)
        return this.sessionMemory(cell,true);
    } catch (error) {
      // Never reinterpret a timed-out persistent receipt as an in-memory vote.
      if(error instanceof WaitExpired)throw error;
    }
    return this.sessionMemory(cell);
  }
  async plan(req:Payload,host:Host,access:ServiceAccess,allocator:Allocator,entered:number,timing:ReturnType<typeof sceneTime>) {
    const deadline=timing.providerBy;
    const input=resourceInput(req);
    check(!access.restricted());
    check(!host.sensitive(input.text) && !/[\\/<>@]|\.[a-z0-9]{1,12}(?:\b|$)/i.test(input.text));
    this.host=host.resources;
    const controller=new AbortController();
    const only=req.catalogOnly===true;
    if(only)this.preview.withdrawForecast();
    if(!only)this.previewOwner=controller;
    const ticket=only?undefined:this.preview.begin();
    this.leave(input.key);
    this.pending.set(input.key,controller);
    const view=only?undefined:allocator.decisions.begin("resources",controller.signal);
    while (this.pending.size>20) this.leave([...this.pending.keys()][0]);
    const guard=()=>{
      access.guard();
      check(!access.restricted() && !controller.signal.aborted);
    };
    try {
      const {signal}=controller;
      const available=()=>Math.max(0,deadline-performance.now());
      // No public or local sources before the current quiet/privacy state
      // is known. An unavailable policy cannot be replaced with an old one.
      const snapshot=await waitUntil(signal,Math.min(deadline,performance.now()+85),
        token=>access.snapshot(token));
      guard();
      check(!snapshot.quiet);
      const memory=await access.suggestions({signal,until:performance.now()+Math.min(30,available()*0.20)});
      guard();
      const plan=resourcePlan(input,snapshot,memory);
      // The first shelf contains usable, checked public addresses only. No
      // guest, app scan, network, provider, learning or feedback lease. Item
      // IDs cannot be transferred into a subsequent expanded session.
      if(only){
        const rows=resourceCandidates(plan,{},input.text,preparePublic(plan));
        const recent=await waitUntil(signal,performance.now()+Math.min(24,available()*0.3),
          ()=>this.memory(host,plan.kind)).catch(()=>this.sessionMemory(plan.kind));
        guard();
        const pool=new Map(rows.filter(x=>x.item.source==="public").map(row=>[access.id(),row]));
        const items=rankResources(pool,recent.signals).filter(x=>!x.dismissed).map(x=>({...x,preview:true}));
        if(this.pending.get(input.key)===controller)this.pending.delete(input.key);
        return {ok:true,preview:true,topic:plan.request.query,reason:plan.reason,scope:"session",items};
      }
      check(view&&ticket!==undefined);
      // An explicit native permission dialog or app scan can outlive the
      // service target. It receives no extra model time or implicit consent.
      const extended=input.network||input.apps;
      const indexBy=Math.min(entered+(deadline-entered)*0.62,performance.now()+65);
      // Extended lookups have their own existing native scanner and web
      // transport limits. Never give these providers the user's dialog time.
      const until=extended?timing.finishBy+scanAllowance(input.apps,input.network):indexBy;
      const resource=host.resources;
      const readSignals=()=>waitUntil(signal,extended?performance.now()+55:indexBy,()=>this.memory(host,plan.kind))
        .catch(()=>this.sessionMemory(plan.kind));
      // An optional index and local history cannot each spend a fresh wait.
      // Do not hold a permission snapshot across a native confirmation.
      const preference=extended?undefined:readSignals();
      const sources=resource?await confirmedCall(signal,until,guard,(token,confirming)=>
        resource.collect(plan.request,token,input.network?confirming:undefined))
        .catch(error=>{
          if(!(error instanceof WaitExpired))throw error;
          return {networkError:"timeout"};
        }):{networkError:undefined};
      guard();
      // A native confirmation may outlive T6 and T7. Allow one short state
      // read, while the allocator still receives the original deadline.
      const {local,signals:previous,version,known}=await (preference??readSignals());
      guard();
      const predicted=known&&!extended&&input.cell===plan.kind&&!Object.values(previous).some(x=>x?.dismissed)?
        forecastScope(snapshot,memory):undefined;
      const warm=input.refresh?undefined:this.preview.match(ticket,plan,host,access,predicted);
      const seed=warm??preparePublic(plan);
      const candidates=resourceCandidates(plan,sources,input.text,seed).filter(({item})=>
        item.source==="app" || item.source==="public" ||
        (!host.sensitive(item.title) && !host.sensitive(item.detail) && !/\.(?:pdf|docx?|xlsx?|csv|txt|md)\b/i.test(item.title)));
      const pool=new Map(candidates.map(row=>[access.id(),row]));
      const adjusted=!view.signal.aborted&&acceptsResources(pool,previous)?await allocator.run("resources",suite,makeResourceRecipe(pool,previous),
        {host,guard,restricted:access.restricted,signal:controller.signal,ready:timing.ready,
          get deadline(){return timing.providerBy},get readyProviderBy(){return timing.readyProviderBy}}):undefined;
      guard();
      const ranked=adjusted?.value??rankResources(pool,previous);
      const items=new Map(ranked.map(({id},order)=>[id,{...pool.get(id)!,order}]));
      const session=access.id();
      const allocation=local&&adjusted?await allocator.decisions.offer(view,adjusted.allocation,host,access,timing,
        {session,version}):adjusted?.allocation;
      guard();
      if(!warm||ticket.predicted)this.preview.stage(ticket,plan,host,access,Math.min(timing.providerBy,timing.finishBy),seed);
      const preparedPublicCount=warm?ranked.filter(item=>item.source==="public").length:0;
      this.sessions.set(session,{items,key:input.key,cell:plan.kind,checkpoint:host.resources?.checkpoint()??0,local,controller,used:new WeakSet(),expires:Date.now()+30*60_000});
      return {ok:true,session,topic:plan.request.query,reason:plan.reason,scope:local?"local":"session",
        networkError:sources.networkError,items:ranked,...(allocation?{allocation}:{}),
        ...(preparedPublicCount?{preparedPublicCount,...(ticket.predicted?{predictedPublicCount:preparedPublicCount}:{})}:{})};
    } catch (error) {
      if (this.pending.get(input.key)===controller) this.leave(input.key);
      throw error;
    }
  }
  async outcome(req:Payload,host:Host,access:ServiceAccess) {
    const {session,id,event,webContentsId:guest}=req;
    check(typeof session==="string" && typeof id==="string");
    check(typeof event==="string" && ["open","leave","used","useful","keep","undo","dismiss","forget"].includes(event));
    check(guest===undefined || (Number.isSafeInteger(guest) && typeof guest==="number" && guest>0));
    const row=this.sessions.get(session);
    check(row && !access.restricted());
    const item=row.items.get(id);
    check(item);
    const {bucket}=item;
    const guard=()=>{
      access.guard();
      check(!access.restricted() && !row.controller.signal.aborted && Date.now()<row.expires);
    };
    guard();
    if (event==="leave") {
      if (row.active?.id===id) { row.active.observation.close(); row.active=undefined; }
      return response(false);
    }
    if (event==="open") {
      row.active?.observation.close();
      row.active=undefined;
      const observation=host.resources?.observe(item.item,guest,id,row.checkpoint,row.local);
      check(observation);
      row.active={id,guest,observation};
      return response(false);
    }
    const observation=row.active;
    const evidence=event==="useful" || event==="used";
    if (evidence) {
      check(observation?.id===id && (guest===undefined || guest===observation.guest));
      if (event==="used" && !row.local) return response(false);
    }
    const {local,signals,version}=await this.memory(host,row.cell);
    guard();
    check(row.local===local);
    const previous=signals[bucket], value=previous||{};
    const reply=(recorded:boolean,active:Signals=signals)=>{
      return {...response(recorded,active[bucket]),session,scope:local?"local":"session",items:rankResources(row.items,active)};
    };
    let next:Signal|null=null;
    const validEvidence=()=>observation && observation===row.active && observation.observation.valid(event==="used"?15000:0);
    if (evidence) {
      check(observation && validEvidence());
      if (value.dismissed || (event==="used" && (row.used.has(observation.observation.use) || value.useful)) ||
          (event==="useful" && value.useful)) return reply(false);
      next=event==="used"?{...value,uses:Math.min(8,(value.uses||0)+1),day:day()}:{...value,useful:true,day:day()};
    } else if (event==="undo") {
      if (row.undo?.id!==id || row.undo.version!==version) return reply(false);
      next=row.undo.before||null;
    } else if (event==="forget") {
      if (!previous) return reply(false);
    } else if (event==="keep") {
      if (value.kept && !value.dismissed) return reply(false);
      next={...value,kept:true,dismissed:false};
    } else {
      if (value.dismissed) return reply(false);
      next={...value,dismissed:true,day:day()};
    }
    let latest:Signals;
    if (local) {
      const saved=resourceMemory(await host.feedback({action:"resourceSignals",version,update:{bucket,value:next}},()=>{
        guard();
        if(evidence)check(validEvidence());
      }),row.cell);
      guard();
      // Some hosts acknowledge the submitted revision. Undo still requires
      // a fresh read proving that exactly one update was committed.
      check(saved?.changed && (saved.version===version || saved.version===version+1));
      latest=saved.signals;
    } else {
      check(version===this.revision);
      if (next) this.choices[bucket]=next;
      else delete this.choices[bucket];
      this.revision++;
      latest=resourceSignals(this.choices,row.cell);
    }
    if (evidence && observation) row.used.add(observation.observation.use);
    if (event==="dismiss" || event==="forget" || event==="undo") {
      this.preview.withdrawForecast();
      row.active?.observation.close(); row.active=undefined;
    }
    row.undo=(event==="undo" || event==="forget")?undefined:{id,bucket,before:previous,version:version+1};
    if (event==="forget") {
      for (const other of this.sessions.values()) {
        if (other.undo?.bucket===bucket) other.undo=undefined;
        if (other.active && other.items.get(other.active.id)?.bucket===bucket) {
          other.active.observation.close(); other.active=undefined;
        }
      }
    }
    return reply(true,latest);
  }
}
