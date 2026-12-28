"use strict";
// Real service entry, scheduler, verified list tool, allocator and routes.
// Only bounded synthetic text and in-memory host capabilities are supplied.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const path=require("node:path");
const code=require("esbuild").buildSync({stdin:{resolveDir:path.resolve("src/lib/service"),
  contents:'export {createServiceAgent} from "../serviceAgent";export {ServiceScheduler} from "./cycle/scheduler";export {Allocator} from "./adaptive/allocator";export {suites} from "./adaptive/assessment";export {makeServiceRecipe} from "./adaptive/programs";'},
  bundle:true,write:false,format:"cjs",platform:"node",external:["*?worker&inline"]}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","exports","require",code)(mod,mod.exports,require);
const api=mod.exports;
const material="OE_TRIAL  A\nOE_TRIAL  A\nz";
function fixture(t){
  const state={visible:true,blocked:false,paused:false,dismissed:0,negative:0,level:4,pressure:0};
  const jobs=[],signals=[];
  let scans=0;
  const split=String.prototype.split;
  t.mock.method(String.prototype,"split",function(...args){
    if(this===material&&String(args[0])===String(/\r\n?|\n/))scans++;
    return Reflect.apply(split,this,args);
  });
  const defer=api.ServiceScheduler.prototype.defer;
  t.mock.method(api.ServiceScheduler.prototype,"defer",function(key,priority,work,expires,drop){
    jobs.push({key,priority,expires});
    return defer.call(this,key,priority,work,expires,drop);
  });
  const agent=api.createServiceAgent(()=>({idle:1,total:1,free:1-state.pressure,capacity:1}));
  t.after(()=>agent.reset());
  const host={id:randomUUID,read:async()=>({}),sensitive:()=>false,guard(){},
    blocked:()=>state.blocked,foreground:()=>state.visible,
    async feedback(req){
      if(req.action==="suggestions"&&state.inputs){
        state.arrived.resolve();
        await state.inputs.promise;
      }
      if(req.action==="assistSignals"){
        signals.push(req);
        if(req.event==="pause")state.paused=true;
        if(req.event==="resume")state.paused=false;
        if(state.stalled&&req.event==="read")await state.stalled;
        return {enabled:true,changed:true,assistance:{level:state.level,paused:state.paused,persistent:true,
          actions:{list:{accepted:0,dismissed:state.dismissed}}}};
      }
      return {enabled:true,items:state.negative?[{service:"create",positive:0,negative:state.negative,confidence:1}]:[]};
    }};
  const run=(more={})=>agent.handle({action:"execute",kind:"create",text:material,rules:["trim"],assist:true,...more},host);
  const help=(event,run,offerId)=>agent.handle({action:"assist",kind:"create",event,...(run?{assistId:run.assistId}:{}),
    ...(offerId?{offerId}:{})},host);
  function hold(){
    const pending=Promise.withResolvers();
    const task=agent.application("readFiles",()=>pending.promise,()=>{},()=>false);
    return async()=>{pending.resolve();await task};
  }
  return {agent,state,signals,jobs,run,help,hold,scans:()=>scans};
}

test("OE queues one opaque P3 unit, checks the real input once per variant and reuses its verified result",async t=>{
  const f=fixture(t),entered=performance.now();
  const run=await f.run(),first=f.scans();
  assert.ok(first>0);
  assert.equal(f.jobs.length,1);
  assert.equal(f.jobs[0].priority,3);
  assert.ok(f.jobs[0].expires<=entered+390);
  await wait(110);
  const prepared=f.scans();
  assert.ok(prepared>first&&prepared<=first+4);
  const ask=await f.help("ask",run);
  assert.equal(ask.offer.action,"list");
  assert.ok(ask.offer.rules.includes("unique")&&ask.offer.verified&&ask.offer.checks>=4);
  assert.equal(f.scans(),prepared);
  assert.ok(f.signals.every(s=>s.event==="read"));
  assert.doesNotMatch(JSON.stringify([f.jobs,f.signals,ask]),/OE_TRIAL/);
});

test("P1 holds stop automatic trials while explicit help can claim the still-live candidate",async t=>{
  const f=fixture(t),release=f.hold();
  try{
    const run=await f.run(),n=f.scans();
    await wait(55);
    assert.equal(f.scans(),n);
    const ask=await f.help("ask",run);
    assert.equal(ask.offer.action,"list");
    assert.ok(f.scans()>n);
  }finally{await release()}
  const after=f.scans();
  await wait(85);
  assert.equal(f.scans(),after);
});

for(const condition of ["pause","persisted pause","muted","negative","level","hidden","blocked","leave","complete","supersede","reset","pressure"]){
  test("OE skips pending material after "+condition,async t=>{
    const f=fixture(t);
    if(condition==="pressure")f.state.pressure=1;
    if(condition==="negative")f.state.negative=1;
    const run=await f.run(),n=f.scans();
    if(condition==="pause")await f.help("pause");
    if(condition==="persisted pause")f.state.paused=true;
    if(condition==="muted")f.state.dismissed=1;
    if(condition==="level")f.state.level=0;
    if(condition==="hidden")f.state.visible=false;
    if(condition==="blocked")f.state.blocked=true;
    if(condition==="leave"||condition==="complete")await f.help(condition,run);
    if(condition==="supersede")f.agent.supersede("create");
    if(condition==="reset")f.agent.resetFeedback();
    await wait(100);
    assert.equal(f.scans(),n);
    if(condition==="pressure")assert.equal(f.jobs.length,0);
    if(condition==="complete"||condition==="pressure"||condition==="negative"){
      assert.equal((await f.help("ask",run)).offer.action,"list");
    }
  });
}

test("A stale offer cannot be applied after pause and resume",async t=>{
  const f=fixture(t),run=await f.run(),ask=await f.help("ask",run);
  assert.equal(ask.offer.action,"list");
  await f.help("pause");
  await f.help("resume");
  assert.equal((await f.help("apply",run,ask.offer.id)).mode,"silent");
});

test("Pause then resume cannot authorize an earlier in-flight help request",async t=>{
  const f=fixture(t);
  f.state.inputs=Promise.withResolvers();
  f.state.arrived=Promise.withResolvers();
  const inflight=f.run();
  await f.state.arrived.promise;
  await f.help("pause");
  await f.help("resume");
  f.state.inputs.resolve();
  const result=await inflight;
  assert.equal(result.verified,true);
  assert.equal(result.assistId,undefined);
  assert.equal(f.jobs.length,0);
  assert.ok((await f.run()).assistId);
});

test("A blocked P3 never gets a fresh time budget on dequeue or explicit inspection",async t=>{
  const f=fixture(t),release=f.hold();
  const run=await f.run(),n=f.scans();
  try{await wait(420)}finally{await release()}
  await wait(60);
  assert.notEqual((await f.help("ask",run)).offer.action,"list");
  assert.equal(f.scans(),n);
});

test("A stalled settings read cannot hold the scheduler or publish after revocation",async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.state.stalled=gate.promise;
  const run=await f.run(),n=f.scans();
  await wait(95);
  assert.ok(f.signals.some(s=>s.event==="read"));
  assert.ok(f.agent.canStartBackground());
  await f.help("leave",run);
  gate.resolve();
  await wait(35);
  assert.equal(f.scans(),n);
});

function queue(){
  const pending=new Map();
  const scheduler={cancel(key){pending.delete(key)},defer(key,priority,run,expires){
    pending.set(key,{priority,run,expires});return true;
  }};
  const idle=async()=>{
    const job=pending.get("warm:create");
    assert.equal(job?.priority,3);
    pending.delete("warm:create");
    await job.run(new AbortController().signal);
  };
  return {scheduler,idle,pending};
}
for(const change of ["offline","identity","source","base","during check","permission","goal"]){
  test("OB checks "+change+" again before the first queued inference",async t=>{
    const q=queue(),f=model(t,q.scheduler),start=performance.now();
    let version="a",allowed=true;
    f.state.source="builtin";
    f.state.base={slot:"shared",version,read:()=>version};
    if(change==="during check"){
      const assess=f.host.assess;
      f.host.assess=async name=>({...await assess(name),current:async()=>{version="b";return true}});
    }
    const task=api.makeServiceRecipe(f.request);
    const ctx={host:f.host,guard:f.host.guard,restricted:f.host.blocked,reviewAllowed:()=>allowed};
    assert.equal((await f.allocator.run("create",api.suites.create,task,ctx)).allocation.mode,"tool");
    assert.ok(q.pending.get("warm:create").expires<=start+30100);
    if(change==="offline")f.state.current=false;
    if(change==="identity")f.state.identity="edition-b";
    if(change==="source")f.state.source="local";
    if(change==="base")version="b";
    if(change==="permission")allowed=false;
    if(change==="goal")task.activeStages?.splice(0);
    if(change==="goal")task.capability.steps.splice(0);
    await q.idle();
    assert.equal(f.state.asks,0);
    assert.equal(f.allocator.benchmark("create"),undefined);
  });
}
test("V7 an unrelated native revision keeps a model-only READY item but changing its compiler invalidates the item alone",async t=>{
  const q=queue(),f=model(t,q.scheduler);
  f.state.source="builtin";
  const task=api.makeServiceRecipe(f.request);
  const run=recipe=>f.allocator.run("create",api.suites.create,recipe,{host:f.host,guard:f.host.guard,restricted:f.host.blocked});
  await run(task);
  await q.idle();
  const unaffected={...task,capability:{...task.capability,revision:"different-native-module"}};
  const prepared=await run(unaffected);
  assert.equal(prepared.allocation.mode,"model");
  assert.equal(prepared.allocation.precomputed,"P3");
  const changed=await run({...unaffected,compile:(...args)=>task.compile(...args)});
  assert.equal(changed.allocation.precomputed,undefined);
  assert.equal((await run(unaffected)).allocation.precomputed,undefined);
  assert.deepEqual(changed.value.result,prepared.value.result);
  assert.equal(f.state.asks,2);
});

function model(t,scheduler) {
  const agent=api.createServiceAgent(),allocator=new api.Allocator(scheduler);
  t.after(()=>{agent.reset();allocator.reset()});
  const rules=["trim","compact","unique","sort","number"];
  const request={action:"execute",kind:"create",rules,text:material};
  const state={identity:"edition-a",source:"local",budget:2,current:true,checks:0,asks:0,delay:0};
  const host={guard(){},blocked:()=>false,foreground:()=>true,sensitive:()=>false,id:randomUUID,read:async()=>({}),
    feedback:async req=>{
      if(req.event==="keep"&&state.delay)await wait(state.delay);
      return {enabled:true,changed:true,items:[]};
    },
    assess:async name=>{
      assert.equal(name,"tools");
      state.checks++;
      const {identity,budget,source}=state;
      return {identity,budget,source,base:state.base,current:async()=>state.current&&state.identity===identity&&state.source===source,
        ask:async(_,raw)=>{
          state.asks++;
          assert.doesNotMatch(raw,/OE_TRIAL/);
          if(JSON.parse(raw).phase==="program")return JSON.stringify({prepare:[rules.slice(0,3)],finish:rules.slice(3)});
          return JSON.stringify(Object.fromEntries(["prepare","finish"].map(k=>
            [k,[api.suites.create[k].easy[1],api.suites.create[k].hard[1]]])));
        }};
    }};
  const ctx={guard:host.guard,host,restricted:host.blocked};
  const run=()=>allocator.run("create",api.suites.create,api.makeServiceRecipe(request),ctx);
  const reports=()=>allocator.reports(ctx);
  const send=req=>agent.handle(req,host);
  return {state,host,allocator,run,reports,send,request};
}
for(const cause of ["identity","source","budget","offline"]){
  test("V1/V2 observed "+cause+" round trip cannot revive the previous report, READY or a pending receipt",async t=>{
    const f=model(t);
    const first=await f.run(),token=randomUUID();
    assert.equal(first.allocation.mode,"model");
    assert.ok(f.allocator.issued("create",token,first.allocation)>0);
    const firstCalls=f.state.asks;
    if(cause==="identity")f.state.identity="edition-b";
    if(cause==="source")f.state.source="cloud";
    if(cause==="budget")f.state.budget=0;
    if(cause==="offline")f.state.current=false;
    await f.reports();
    Object.assign(f.state,{identity:"edition-a",source:"local",budget:2,current:true});
    const after=await f.reports();
    assert.ok(after.length===0||after[0].allocation.historyOnly===true);
    assert.equal(f.state.asks,firstCalls);
    const resumed=await f.run();
    assert.equal(resumed.allocation.mode,"model");
    assert.equal(resumed.allocation.precomputed,undefined);
    assert.equal(f.state.asks,cause==="offline"?firstCalls:firstCalls+2);
    assert.equal(f.allocator.outcome("create",token,"keep"),undefined);
    const fresh=randomUUID();
    assert.ok(f.allocator.issued("create",fresh,resumed.allocation)>0);
    assert.equal(f.allocator.outcome("create",fresh,"keep"),true);
  });
}
for(const state of ["identity","budget","offline","unchanged","ack"]){
  test("service outcome keeps the real task receipt separate from a current model vote after "+state,async t=>{
    const f=model(t),first=await f.send(f.request);
    assert.ok(first.session&&first.allocation.candidateId);
    const before=f.state.asks,checks=f.state.checks;
    if(state==="identity")f.state.identity="edition-b";
    if(state==="budget")f.state.budget=0;
    if(state==="offline")f.state.current=false;
    if(state==="ack")f.state.delay=60;
    const outcome=event=>f.send({action:"outcome",kind:"create",session:first.session,event});
    assert.equal((await outcome("keep")).recorded,true);
    if(state==="ack")assert.equal(f.state.checks,checks);
    if(state==="unchanged")assert.equal(f.state.checks,checks+1);
    Object.assign(f.state,{identity:"edition-a",budget:2,current:true});
    const after=await f.send({action:"capabilities"});
    for(const {allocation} of after.reports){
      assert.ok(allocation.steps.every(step=>step.observed.accepted===(state==="unchanged"?1:0)));
    }
    assert.equal(f.state.asks,before);
    const now=f.state.checks;
    assert.equal((await outcome("unkeep")).recorded,true);
    assert.equal(f.state.checks,now,"withdrawals never wait for a model port");
  });
}
