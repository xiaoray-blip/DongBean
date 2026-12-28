import { acknowledgement } from "./service/cycle/acknowledgement";
import { serviceMemory } from "./service/cycle/memory";
import { Activities, type DirectoryDelivery } from "./service/cycle/activity";
import { bindTurn } from "./service/cycle/command";
import { applicationCall,type ApplicationCall } from "./service/cycle/application";
import { arrivalTime,type Application,type Arrival } from "./service/cycle/ingress";
import { savedTool, serviceAccess, type Host, type ServiceAccess } from "./service/access";
import { adjustment, baseline, validateInitial } from "./service/detail";
import { executeService } from "./service/execution";
import { homeOffer } from "./service/home";
import { planService } from "./service/planner";
import { check, isTask, validateRequest, type Command, type Payload } from "./service/protocol";
import { ServiceTickets } from "./service/tickets";
import { eventOf, acquire, type ServiceEvent } from "./service/cycle/ingress";
import { ServiceScheduler } from "./service/cycle/scheduler";
import { requestTime } from "./service/cycle/sceneTime";
import { ForegroundScenes } from "./service/cycle/foreground";
import { BasePreparation } from "./service/cycle/basePreparation";
import type { DeviceProbe } from "./service/cycle/device";
import { Allocator } from "./service/adaptive/allocator";
import { suites } from "./service/adaptive/assessment";
import { makeServiceRecipe } from "./service/adaptive/programs";
import { makeBoardRecipe, type BoardSpec } from "./service/adaptive/geometry";
import { acceptsPlan, makePlanRecipe, suite as planSuite } from "./service/adaptive/plan";
import { ResourceSessions } from "./service/resourceSessions";
import { PlatformService } from "./service/platform/platform";
import { OngoingService,experience } from "./service/ongoing/ongoing";

export { planService, executeService };
export { qualifyTrainingBatch,trainingLabels } from "./service/cycle/research/filter";

// Execution is independent of journaling. Passing verification and opening a
// receipt are separate steps, and a newer task can supersede either await.
async function runTask(
  req: Extract<Command, { action: "execute" }>,
  access: ServiceAccess,
  tickets: ServiceTickets,
  allocator: Allocator,
  help: OngoingService,
  host: Host,
  timing: NonNullable<ReturnType<typeof requestTime>>, signal:AbortSignal
) {
  validateInitial(req);
  const task = tickets.begin(req.kind);
  const pending=help.begin(req.kind,req.appliedOfferId);
  try {
    // Reserve most of T6 for the work itself, even on a pressured device.
    const now=performance.now();
    const memory = await access.suggestions({signal,until:now+Math.min(70,(timing.deadline-now)/5)});
    access.guard();
    const eligible = memory.enabled && !access.restricted() && tickets.current(task);
    const rules = eligible && req.kind === "create" ? savedTool(memory).rules : undefined;
    const prior=memory.items.find(item=>item.service===req.kind);
    const matches=!!rules&&(req.rules===undefined||
      (Array.isArray(req.rules)&&req.rules.length===rules.length&&req.rules.every(r=>rules.includes(r))));
    const preferReuse=req.kind==="create"?matches&&prior?.ruleSource==="kept":!!prior?.method;
    if(matches&&preferReuse&&!prior?.negative&&eligible)timing.ready();
    const {value,allocation}=await allocator.run(req.kind,suites[req.kind],makeServiceRecipe(req,rules),{
      host,get deadline(){return timing.providerBy},get readyProviderBy(){return timing.readyProviderBy},
      ready:timing.ready,shareExam:req.assist!==true,guard:access.guard,
      restricted:()=>access.restricted()||!tickets.current(task),
      negative:!!prior?.negative,preferReuse,reviewAllowed:()=>!access.restricted()
    });
    access.guard();
    const run = {...value,allocation};
    const deliver=(actual:typeof run,receipt?:string)=>{
      if(req.assist!==true||access.restricted())return actual;
      const assistId=help.issue(req,actual,experience(memory,req.kind),pending,receipt,host,timing.deadline);
      return assistId?{...actual,assistId}:actual;
    };
    if (!eligible || !tickets.current(task) || access.restricted()) return deliver(run);

    const session = access.id();
    const detail=memory.detailMemory?baseline(req,run,allocation.mode,memory,rules):undefined;
    const opened = await access.record({ event: "open", service: req.kind, session,detail },
      {signal,until:timing.acknowledgementBy(),current:()=>tickets.current(task)});
    access.guard();
    if (!opened.enabled || access.restricted() || !tickets.issue(task, session, run)) return deliver(run);
    allocator.issued(req.kind,session,allocation);
    return { ...deliver(run,session), session, ...(opened.detailMemory&&detail?{detail:true}:{}) };
  } finally {
    tickets.finish(task);
  }
}

// One coordinator per trusted window and profile. Invalidate every outstanding
// call on a profile switch even if the replacement profile also permits learning.
export function createServiceAgent(probe?: DeviceProbe, foregroundDemand?:()=>void) {
  const tickets = new ServiceTickets();
  const events=new Activities();
  const scheduler = new ServiceScheduler(undefined, probe);
  const scenes = new ForegroundScenes(scheduler);
  const preparation=new BasePreparation(scheduler);
  const allocator = new Allocator(scheduler);
  const resources = new ResourceSessions(scheduler);
  const help=new OngoingService(undefined,scheduler);
  const platform=new PlatformService(scheduler,(kind,host,signal,until)=>
    allocator.verifiedPreference(kind,host,signal,until),foregroundDemand);
  let epoch = 0;
  let lifetime=new AbortController();
  let preview:{id?:string;controller:AbortController}|undefined;

  function invalidate(keepDismissals=false) {
    epoch++;
    lifetime.abort(Error("服务已停止。"));
    lifetime=new AbortController();
    preparation.reset();
    events.reset();
    scheduler.reset();
    scenes.reset();
    preview?.controller.abort();preview=undefined;
    allocator.reset();
    help.reset();
    if(keepDismissals)tickets.revoke();else tickets.reset();
    resources.reset();
  }
  function resetFeedback(){invalidate();platform.resetFeedback()}
  function reset(){invalidate();platform.reset()}

  async function handle(input: Payload, host: Host,arrival?:Arrival) {
    const {entered,at}=arrivalTime(arrival);
    host.guard();
    validateRequest(input);
    // Take ownership before the first async boundary. A renderer or a
    // host adapter cannot replace the selected operation while it waits.
    const req=structuredClone(input);
    validateRequest(req);
    const blocked=host.blocked();
    const observed=eventOf(req,epoch,blocked,entered,at);
    // An isolated invocation may still use local tools. Revoke earlier
    // work before granting this request its own epoch, even if privacy
    // mode ends again while an old feedback read is in flight.
    // An embedded table comparison is an isolated *operation*. Switching
    // the actual window to private mode still revokes every generation.
    const embedded=req.action==="execute"&&req.quiet===true&&!req.private&&!blocked;
    if(observed.restricted&&!embedded){invalidate(true);platform.reset()}
    const active=observed.restricted?{...observed,epoch}:observed;
    const release=acquire(active,scheduler);
    const complete=req.action==="execute"?events.begin(req.kind):
      req.action==="composeBoard"?events.begin("board"):req.action==="plan"?events.begin("plan"):undefined;
    try {
      // A user-initiated local task may never call the model engine. Let
      // preemptible desktop training yield even then. Passive reads stay inert.
      if(req.action==="execute"||req.action==="plan"||req.action==="composeBoard"||req.action==="resources"||
         req.action==="canvas"&&req.event==="begin"&&!active.restricted&&host.foreground?.()===true)foregroundDemand?.();
      const timing=requestTime(req,active,scheduler);
      const journal=["outcome","resourceOutcome","detail","assist"].includes(req.action)
        ?acknowledgement(host,lifetime.signal,entered):undefined;
      const bound=journal?.scoped??host;
      const guard=()=>{
        host.guard();
        check(active.epoch===epoch,"服务已停止。");
      };
      const access=serviceAccess(req,bound,guard,active.restricted);
      const command=bindTurn(active,guard,()=>route(req,bound,active,timing,access));
      const reply=await command.invoke().catch(error=>{
        host.guard();
        check(active.epoch===epoch,"服务已停止。");
        if(journal?.expired())return {ok:false,recorded:false,feedbackUnconfirmed:true};
        throw error;
      });
      host.guard();
      check(active.epoch===epoch,"服务已停止。");
      if(journal?.expired())return {...reply,recorded:false,feedbackUnconfirmed:true};
      const clock=timing?.report();
      let editorVersion;
      if((!complete||complete())&&!access.restricted()){
        if(req.action==="composeBoard"&&timing&&clock&&"verified" in reply&&reply.verified===true&&
          "result" in reply&&"allocation" in reply){
          const parts=(reply.result as {parts?:unknown})?.parts;
          if(Array.isArray(parts))allocator.boardDelivered(req.preset as BoardSpec["preset"],timing.load,parts.length,
            clock,(reply.allocation as {feedbackId?:string})?.feedbackId);
        }
        if(req.action==="resources")events.forgetResources(id=>resources.holds(id));
        if(req.action!=="plan"||typeof req.text!=="string"||!host.sensitive(req.text))
          events.receive(req,active,reply,clock);
        editorVersion=events.editor(req,reply);
      }
      if(editorVersion)return {...reply,editorVersion,...(clock?{serviceTurn:clock}:{})};
      return clock?{...reply,serviceTurn:clock}:reply;
    } finally {complete?.();release?.()}
  }

  async function route(req: Command, host: Host, observed:ServiceEvent,timing:ReturnType<typeof requestTime>,access:ServiceAccess) {
    const {guard}=access;
    guard();
    // Keep the live getters through allocation. Spreading this object would
    // freeze the cold deadline before a verified READY hit shortens it.
    const context=(signal?:AbortSignal,boardGate?:()=>boolean)=>({
      host,guard,restricted:access.restricted,signal,boardGate,ready:timing?.ready,
      get deadline(){return timing?.providerBy},get readyProviderBy(){return timing?.readyProviderBy}
    });
    switch (req.action) {
      case "prepareBase":return preparation.handle(req.event,host,access);
      case "canvas": return scenes.canvas(req,observed,access,host);
      case "plan": {
        const view=allocator.decisions.begin("plan",lifetime.signal);
        // An explicit goal accepted by the original service is final. Only a
        // bounded, otherwise unresolved public phrase can use the classifier.
        try {return planService(req)}
        catch(error){
          if(access.restricted()||!acceptsPlan(req)||typeof req.text!=="string"||host.sensitive(req.text))throw error;
          // Planning reaches here only after the default router declined.
          // READY is announced after inspection, before a verified local
          // classifier executes. Keep its remaining T6 slice for delivery,
          // never for a new provider call or an optional feedback read.
          const clock=timing!,initialBy=clock.providerBy;
          let bound=false;
          const {value,allocation}=await allocator.run("plan",planSuite,makePlanRecipe(req),{
            host,guard,restricted:access.restricted,
            ready(){clock.ready();bound=true},
            get deadline(){return bound?Math.min(initialBy,clock.deadline):clock.providerBy},
            get readyProviderBy(){return clock.readyProviderBy}
          });
          return {...value,allocation:performance.now()>=clock.providerBy?allocation:
            await allocator.decisions.offer(view,allocation,host,access,clock)};
        }
      }
      case "resources": return resources.plan(req, host, access, allocator,observed.entered,timing!);
      case "capabilities": return {ok:true,reports:await allocator.reports(context())};
      case "discardCandidate": return {ok:true,discarded:!access.restricted()&&allocator.discard(req.kind,req.candidateId)};
      case "cancelBoard": {
        if(!preview||preview.id!==req.operationId)return {ok:true,cancelled:false};
        preview.controller.abort();preview=undefined;
        return {ok:true,cancelled:true};
      }
      case "composeBoard": {
        const spec={preset:req.preset,recipe:req.recipe} as BoardSpec;
        const recipe=makeBoardRecipe(spec);
        preview?.controller.abort();
        preview={id:req.operationId,controller:new AbortController()};
        const view=allocator.decisions.begin("board",preview.controller.signal);
        const boardGate=allocator.decisions.boardGate(view,spec.preset,timing!,host,access);
        const {value,allocation}=await allocator.run("board",suites.board,recipe,context(preview.controller.signal,boardGate));
        return {ok:true,verified:true,result:{parts:value},
          allocation:await allocator.decisions.offer(view,allocation,host,access,timing!)};
      }
      case "adaptiveOutcome":return allocator.decisions.rate(req.kind,req.receipt,host,access,id=>resources.holds(id));
      case "resourceOutcome": return resources.outcome(req, host, access);
      case "home": {
        const until=observed.entered+120;
        const prepare=resources.anticipate(host,access,until);
        return homeOffer(req,access,tickets.muted,{signal:lifetime.signal,until},prepare);
      }
      case "platform": return platform.handle(req,host,access,observed);
      case "assist": return help.handle(req,host,access,events.quiet(req.kind,help.receipt(req.kind,req.assistId)));
      case "execute": return runTask(req, access, tickets, allocator,help,host,timing!,lifetime.signal);
      case "detail": {
        const values=adjustment(req);
        const ignored={ok:true,recorded:false};
        const current=()=>!access.restricted()&&tickets.accepts(req.kind,req.session)&&
          (req.event!=="active"||host.foreground?.()===true);
        if(!current())return ignored;
        try{
          const reply=await host.feedback({action:"detail",agent:true,service:req.kind,event:req.event,
            session:req.session,...(values?{values}:{})},()=>{guard();check(current())});
          guard();
          const ack=serviceMemory(reply,"detail");
          return {ok:true,recorded:ack.detailMemory===true&&ack.changed===true&&
            !access.restricted()&&tickets.accepts(req.kind,req.session)};
        }catch{guard();return ignored}
      }
      case "outcome": {
        const recorded=await tickets.report(req, access);
        // An export can follow another export with the same legacy method.
        // Independent help attribution still needs an unused native proof.
        const confirmed=req.kind==="create"&&req.artifact==="tool"&&!access.restricted()&&tickets.accepts(req.kind,req.session);
        if((recorded||confirmed)&&(req.kind==="compare"||req.kind==="study"||req.kind==="create")){
          if(recorded)await allocator.verifiedOutcome(req.kind,req.session,req.event,host,lifetime.signal,observed.entered+45);
          await help.outcome(req.kind,req.session,req.event,host,req.artifact==="tool");
          guard();
        }
        return {ok:true,recorded};
      }
    }
  }

  // A non-agent tool or timer started in this category supersedes its
  // receipt (or pending computation), never another category's work.
  function supersede(kind: unknown) {
    if(isTask(kind))events.remove(kind);
    if (isTask(kind)) tickets.revoke(kind);
    if(kind==="study"||kind==="compare"||kind==="create")allocator.supersede(kind);
    if(kind==="study"||kind==="compare"||kind==="create"||kind==="media")help.leave(kind);
  }
  const answer=(run:(signal:AbortSignal)=>Promise<unknown>,guard:()=>void,restricted:boolean,
    mode?:"short"|"conversation",id?:string,arrival?:Arrival)=>
    scenes.answer(run,guard,epoch,restricted,mode,(t,e)=>events.answer(t,e),id,arrival);

  // This entry is available only to the host. It does not accept an IPC
  // operation, paths, permission flags, transcripts or callbacks from a page.
  async function application<T>(family:Application,run:ApplicationCall<T>,guard:()=>void,blocked:()=>boolean,
    directory?:()=>DirectoryDelivery|undefined,arrival?:Arrival){
    check(["native","voice","pickFolder","readFiles"].includes(family));
    const e:ServiceEvent=Object.freeze({family,scope:"scene",phase:"request",
      ...arrivalTime(arrival),epoch,restricted:blocked()});
    const {signal}=lifetime;
    const live=()=>{
      guard();
      check(!signal.aborted&&e.epoch===epoch&&!e.restricted&&!blocked(),"本机操作已停止。");
    };
    live();
    const release=acquire(e,scheduler);
    try{
      foregroundDemand?.();
      const value=await bindTurn(e,live,()=>applicationCall(family,e.entered,signal,live,run)).invoke();
      live();
      // Cancelled native dialogs and empty voice drafts are not deliveries.
      if(value!==null&&value!==undefined&&value!==""){
        const binding=directory?.();
        if(directory)check((family==="pickFolder"||family==="readFiles")&&binding?.owner.current,"本次目录授权已失效。");
        events.application(family,e,binding);
      }
      return value;
    }finally{release?.()}
  }
  const leaveResources=(key:string)=>{
    resources.leave(key);
    events.forgetResources(id=>resources.holds(id));
  };
  return {handle,answer,cancelAnswer:(id:string)=>scenes.cancelAnswer(id),application,activity:()=>events.snapshot(),reset,resetFeedback,supersede,
    canStartBackground:()=>scheduler.canStartBackground(),leaveResources};
}
